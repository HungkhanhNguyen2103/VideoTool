import { createHash, createHmac } from 'node:crypto';
import {
  AUTOPILOT_RESEARCH_JOB_TYPE,
  AUTOPILOT_STATS_JOB_TYPE,
  AUTOPILOT_RESEARCH_PROJECT_ID,
  VcaPollSchema,
  VcaWaitSchema,
  type AutopilotRun,
  type ResearchIdea,
  type ResearchInsights,
  type VcaChannelStats,
  type VcaItemReport,
  type VcaPoll,
} from '../../../contracts/autopilot';
import { cancelJob, enqueueJob, getActiveJobByType } from '../job';
import { listAutopilotRuns, resumeAutoProduce, startAutoProduce } from './service';

/**
 * Kết nối video-tool → VCA AI (Phòng Video). Máy này luôn gọi RA (không mở cổng), ký HMAC giống tác tử nhà máy.
 * Không hỏi định kỳ: giữ một lời gọi "wait" chờ tin từ VCA; có tin (lô mới, huỷ...) mới lấy việc.
 */
export type VcaCall = (path: string, body: Record<string, unknown>) => Promise<unknown>;

const sha = (value: string) => createHash('sha256').update(value).digest('hex');

export function vcaSignature(secret: string, ts: string, path: string, body: string): string {
  return createHmac('sha256', secret).update(`${ts}\nPOST\n${path}\n${sha(body)}`).digest('hex');
}

export function createVcaCall(options: { url: string; secret: string; fetchImpl?: typeof fetch; now?: () => number }): VcaCall {
  const base = options.url.replace(/\/+$/u, '');
  const fetchImpl = options.fetchImpl ?? fetch;
  return async (name, body) => {
    const raw = JSON.stringify(body);
    const ts = String((options.now ?? Date.now)());
    const path = `/app/agent/video/${name}`;
    const response = await fetchImpl(base + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-vo-ts': ts, 'x-vo-sig': vcaSignature(options.secret, ts, path, raw) },
      body: raw,
      signal: AbortSignal.timeout(name === 'wait' ? 70_000 : 30_000),
    });
    const json = await response.json().catch(() => ({})) as { error?: string };
    if (!response.ok) throw new Error(`VCA ${name}: ${response.status} ${json.error ?? ''}`.trim());
    return json;
  };
}

// Báo cáo từ các job (chạy trong worker). Chưa kết nối VCA thì bỏ qua.
let reporter: VcaCall | null = null;
export function setVcaReporter(call: VcaCall | null): void { reporter = call; }
export async function reportVcaItem(report: VcaItemReport): Promise<void> {
  if (!reporter) return;
  await reporter('report', { items: [report] }).catch(() => undefined);
}
export async function reportVcaResearch(batchId: string, result: { ideas?: ResearchIdea[]; insights?: ResearchInsights | null; error?: string }): Promise<void> {
  if (!reporter) return;
  await reporter('research', { batch_id: batchId, ...result });
}

/** Nhật ký ngắn của lô nghiên cứu (VCA hiện trên thẻ lô). Không chặn job nếu gửi lỗi. */
export async function reportVcaResearchNote(batchId: string, note: string): Promise<void> {
  if (!reporter || !batchId || !note.trim()) return;
  await reporter('report', { items: [], research: [{ id: batchId, note: note.slice(0, 300) }] }).catch(() => undefined);
}

/** Số liệu YouTube các kênh (job autopilot-stats). Lỗi gửi thì ném ra để job ghi lỗi. */
/** Một dòng nhật ký của video gửi về thẻ video trên VCA (Hưng 18/11: thấy máy đang làm gì). */
export async function reportVcaItemNote(id: string, note: string): Promise<void> {
  if (!reporter || !id || !note.trim()) return;
  await reporter('report', { items: [], notes: [{ id, note: note.slice(0, 300) }] }).catch(() => undefined);
}

export async function reportVcaStats(result: { channels: VcaChannelStats[]; skipped?: number; error?: string }): Promise<void> {
  if (!reporter) return;
  await reporter('stats', result);
}

function runReport(run: AutopilotRun, id: string): VcaItemReport {
  if (run.status === 'done' && run.result?.waitingFlow) return { id, state: 'waiting', step: 'images', progress: run.progress, flow_dir: run.result.waitingFlow.dir };
  if (run.status === 'done') return { id, state: 'done', step: 'deliver', progress: 100, output_path: run.result?.outputPath ?? null, render_path: run.result?.renderPath ?? null, publish: run.result?.publish ?? null };
  if (run.status === 'failed') return { id, state: 'failed', step: run.step, progress: run.progress, error: run.error ?? 'Lỗi không rõ.' };
  if (run.status === 'cancelled') return { id, state: 'cancelled', step: run.step, progress: run.progress };
  // Job còn trong hàng đợi (máy làm từng video một, hoặc vừa khởi động lại): VCA hiện "chờ lượt".
  if (run.status === 'queued') return { id, state: 'queued', step: run.step, progress: run.progress };
  return { id, state: 'running', step: run.step, progress: run.progress };
}

/** Một lượt xử lý thư từ VCA: nhận lô nghiên cứu, nhận video, huỷ, và đối chiếu trạng thái. */
export async function handleVcaPoll(call: VcaCall, poll: VcaPoll, log: (message: string) => void = () => undefined): Promise<void> {
  const ack: { research: { id: string; job_id: string }[]; items: { id: string; job_id: string; project_id: string }[]; stats?: string } = { research: [], items: [] };
  const reports: VcaItemReport[] = [];

  for (const batch of poll.research) {
    const job = await enqueueJob({
      type: AUTOPILOT_RESEARCH_JOB_TYPE,
      projectId: AUTOPILOT_RESEARCH_PROJECT_ID,
      maxAttempts: 1,
      payload: {
        projectId: AUTOPILOT_RESEARCH_PROJECT_ID,
        batchId: batch.id,
        research: {
          topic: batch.topic, count: batch.count, language: batch.settings.language, targetDurationSec: batch.settings.targetDurationSec, avoidTitles: batch.avoidTitles,
          ...(batch.settings.script.cliModel ? { cliModel: batch.settings.script.cliModel } : {}),
          ...(batch.radar ? { radar: batch.radar } : {}),
        },
      },
    });
    ack.research.push({ id: batch.id, job_id: job.id });
    log(`VCA: nhận lô ${batch.radar ? 'radar đối thủ' : 'nghiên cứu'} ${batch.id} (${batch.count} video).`);
  }

  for (const item of poll.items) {
    try {
      const started = await startAutoProduce({ ...item.settings, title: item.title, brief: item.brief, referencesText: '', externalId: item.id });
      ack.items.push({ id: item.id, job_id: started.jobId, project_id: started.projectId });
    } catch (error) {
      reports.push({ id: item.id, state: 'failed', error: error instanceof Error ? error.message.slice(0, 500) : 'Không tạo được dự án.' });
    }
  }

  for (const item of poll.resume) {
    try {
      const started = await resumeAutoProduce(item.project_id, { ...item.settings, title: item.title, brief: item.brief, referencesText: '', externalId: item.id });
      ack.items.push({ id: item.id, job_id: started.jobId, project_id: started.projectId });
    } catch (error) {
      reports.push({ id: item.id, state: 'failed', error: error instanceof Error ? error.message.slice(0, 500) : 'Không chạy tiếp được dự án.' });
    }
  }

  for (const target of poll.cancel) {
    await cancelJob(target.job_id).catch(() => undefined);
    reports.push({ id: target.id, state: 'cancelled' });
  }

  // Đối chiếu: VCA có thể lỡ một báo cáo (mạng rớt, máy tắt) -> gửi lại trạng thái thật của job.
  if (poll.tracked.length) {
    const runs = new Map((await listAutopilotRuns(500)).map((run) => [run.jobId, run]));
    for (const target of poll.tracked) {
      const run = runs.get(target.job_id);
      if (run && !poll.cancel.some((c) => c.id === target.id) && !poll.resume.some((r) => r.id === target.id)) reports.push(runReport(run, target.id));
    }
  }

  // Số liệu YouTube: một job gom tất cả kênh; đang có job chạy thì báo lại mã job đó (không xếp trùng).
  if (poll.stats) {
    const active = await getActiveJobByType(AUTOPILOT_RESEARCH_PROJECT_ID, AUTOPILOT_STATS_JOB_TYPE);
    const job = active ?? await enqueueJob({ type: AUTOPILOT_STATS_JOB_TYPE, projectId: AUTOPILOT_RESEARCH_PROJECT_ID, maxAttempts: 1, payload: { projectId: AUTOPILOT_RESEARCH_PROJECT_ID } });
    ack.stats = job.id;
    if (!active) log('VCA: nhận yêu cầu cập nhật số liệu YouTube.');
  }

  if (ack.research.length || ack.items.length || ack.stats) await call('ack', ack);
  if (reports.length) await call('report', { items: reports });
}

export type VcaLinkHandle = { stop: () => Promise<void> };

/** Vòng kết nối: lấy việc → chờ tin (tối đa 50 giây) → có tin thì lấy việc tiếp. Lỗi mạng thì chờ 15 giây rồi nối lại. */
export function startVcaLink(options: { call: VcaCall; log: (message: string) => void; sleep?: (ms: number) => Promise<void> }): VcaLinkHandle {
  const sleep = options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  let stopped = false;
  setVcaReporter(options.call);
  const loop = (async () => {
    let since = 0;
    let boot = '';
    let fetchWork = true;
    while (!stopped) {
      try {
        if (fetchWork) await handleVcaPoll(options.call, VcaPollSchema.parse(await options.call('poll', {})), options.log);
        const waited = VcaWaitSchema.parse(await options.call('wait', { since, boot, timeout: 50 }));
        fetchWork = !waited.timeout || waited.boot !== boot;
        since = waited.seq;
        boot = waited.boot;
      } catch (error) {
        if (stopped) break;
        options.log(`VCA: mất kết nối (${error instanceof Error ? error.message : String(error)}), nối lại sau 15 giây.`);
        await sleep(15_000);
        fetchWork = true;
      }
    }
  })();
  return {
    stop: async () => { stopped = true; setVcaReporter(null); await Promise.race([loop, sleep(100)]); },
  };
}
