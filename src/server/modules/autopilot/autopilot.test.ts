import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash, createHmac } from 'node:crypto';
import { getCollection } from '../../db/client';
import { closeTestMongo, startTestMongo } from '../../../test-utils/mongo';
import { AutoProduceSettingsSchema, ResearchRequestSchema, VcaPollSchema } from '../../../contracts/autopilot';
import { buildClaudeCliArgs } from '../../shared/claude-cli/cli-runner';
import { createVcaCall, handleVcaPoll, researchIdeas, startVcaLink, startAutoProduce, vcaSignature, type VcaCall } from './index';

beforeAll(() => startTestMongo());
beforeEach(async () => { for (const name of ['projects', 'jobs']) await getCollection(name).deleteMany({}); });
afterAll(() => closeTestMongo());

const settings = AutoProduceSettingsSchema.parse({ targetDurationSec: 90, aspect: '9:16', outputDir: 'E:\\Videos\\Lo1' });

function recorder() {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  const call: VcaCall = async (path, body) => { calls.push({ path, body }); return { ok: true }; };
  return { calls, call };
}

describe('research', () => {
  const request = ResearchRequestSchema.parse({ topic: 'Các trận thủy chiến Việt Nam', count: 3, targetDurationSec: 120, avoidTitles: ['Trận Bạch Đằng 938'] });

  it('dedupes against avoid titles and earlier ideas, asking again when short', async () => {
    const replies = [
      'Đây là kết quả:\n{"ideas":[{"title":"Trận Bạch Đằng 938!","brief":"Ngô Quyền cắm cọc gỗ ở cửa sông."},{"title":"Trận Rạch Gầm – Xoài Mút","brief":"Nguyễn Huệ phục kích quân Xiêm năm 1785."},{"title":"x","brief":"ngắn"}]}',
      '{"ideas":[{"title":"Trận Rạch Gầm Xoài Mút","brief":"Lặp lại ý trước đó, không được lấy."},{"title":"Trận Như Nguyệt","brief":"Lý Thường Kiệt chặn quân Tống bên sông Như Nguyệt."}]}',
    ];
    const prompts: string[] = [];
    const ideas = await researchIdeas(request, async (messages) => { prompts.push(messages.map((m) => m.content).join('\n')); return replies.shift() ?? ''; });
    expect(ideas.map((idea) => idea.title)).toEqual(['Trận Rạch Gầm – Xoài Mút', 'Trận Như Nguyệt']);
    expect(prompts).toHaveLength(3);
    expect(prompts[1]).toContain('Số ý tưởng cần: 2');
    expect(prompts[1]).toContain('Trận Rạch Gầm – Xoài Mút');
  });

  it('fails when nothing usable comes back', async () => {
    await expect(researchIdeas(request, async () => 'không phải JSON')).rejects.toThrow('không ra ý tưởng');
  });

  it('enables only read-only web tools when asked', () => {
    expect(buildClaudeCliArgs()).toContain('');
    const args = buildClaudeCliArgs(undefined, undefined, ['WebSearch', 'WebFetch']);
    expect(args.slice(args.indexOf('--tools'), args.indexOf('--tools') + 4)).toEqual(['--tools', 'WebSearch,WebFetch', '--allowedTools', 'WebSearch,WebFetch']);
  });
});

describe('VCA link', () => {
  it('signs exactly like the VCA agent verifier', async () => {
    const sha = createHash('sha256').update('{"a":1}').digest('hex');
    expect(vcaSignature('s3cret', '1700000000000', '/app/agent/video/poll', '{"a":1}')).toBe(createHmac('sha256', 's3cret').update(`1700000000000\nPOST\n/app/agent/video/poll\n${sha}`).digest('hex'));
    const seen: { url: string; headers: Record<string, string>; body: string }[] = [];
    const call = createVcaCall({ url: 'https://vca.example/', secret: 's3cret', now: () => 1_700_000_000_000, fetchImpl: (async (url: string, init: RequestInit) => {
      seen.push({ url, headers: init.headers as Record<string, string>, body: String(init.body) });
      return new Response('{"ok":true}', { status: 200 });
    }) as unknown as typeof fetch });
    await call('poll', { a: 1 });
    expect(seen[0]!.url).toBe('https://vca.example/app/agent/video/poll');
    expect(seen[0]!.headers['x-vo-sig']).toBe(vcaSignature('s3cret', '1700000000000', '/app/agent/video/poll', '{"a":1}'));
  });

  it('queues research and videos, acknowledges them, cancels and reconciles', async () => {
    const running = await startAutoProduce({ ...settings, title: 'Đang chạy', brief: 'Một video đã giao trước đó.', referencesText: '', externalId: 'item-old' });
    await getCollection<{ _id: string }>('jobs').updateOne({ _id: running.jobId }, { $set: { status: 'running', progress: 42 } });
    const toCancel = await startAutoProduce({ ...settings, title: 'Huỷ tôi', brief: 'Video owner muốn huỷ.', referencesText: '', externalId: 'item-x' });

    const { calls, call } = recorder();
    await handleVcaPoll(call, VcaPollSchema.parse({
      research: [{ id: 'batch-1', topic: 'Thủy chiến', count: 5, avoidTitles: ['A'], settings }],
      items: [{ id: 'item-1', title: 'Trận Bạch Đằng', brief: 'Kể lại trận Bạch Đằng 938.', settings }, { id: 'item-bad', title: '', brief: 'x', settings }],
      tracked: [{ id: 'item-old', job_id: running.jobId }, { id: 'item-x', job_id: toCancel.jobId }],
      cancel: [{ id: 'item-x', job_id: toCancel.jobId }],
    }));

    const ack = calls.find((c) => c.path === 'ack')!.body as { research: { id: string; job_id: string }[]; items: { id: string; job_id: string; project_id: string }[] };
    expect(ack.research.map((r) => r.id)).toEqual(['batch-1']);
    expect(ack.items.map((r) => r.id)).toEqual(['item-1']);
    const research = await getCollection<{ _id: string; type: string; payload: Record<string, unknown> }>('jobs').findOne({ _id: ack.research[0]!.job_id });
    expect(research).toMatchObject({ type: 'autopilot-research', payload: { batchId: 'batch-1', research: { topic: 'Thủy chiến', count: 5, targetDurationSec: 90, avoidTitles: ['A'] } } });
    expect((research!.payload.research as Record<string, unknown>).radar).toBeUndefined();
    const video = await getCollection<{ _id: string; payload: { request: Record<string, unknown> } }>('jobs').findOne({ _id: ack.items[0]!.job_id });
    expect(video!.payload.request).toMatchObject({ title: 'Trận Bạch Đằng', externalId: 'item-1', aspect: '9:16', outputDir: 'E:\\Videos\\Lo1' });

    const reports = (calls.find((c) => c.path === 'report')!.body as { items: { id: string; state: string; progress?: number; error?: string }[] }).items;
    expect(reports.find((r) => r.id === 'item-bad')).toMatchObject({ state: 'failed' });
    expect(reports.find((r) => r.id === 'item-x')).toMatchObject({ state: 'cancelled' });
    expect(reports.find((r) => r.id === 'item-old')).toMatchObject({ state: 'running', progress: 42 });
    expect(reports.filter((r) => r.id === 'item-x')).toHaveLength(1);
    const cancelled = await getCollection<{ _id: string; cancelRequested?: boolean; status: string }>('jobs').findOne({ _id: toCancel.jobId });
    expect(cancelled!.cancelRequested === true || cancelled!.status === 'cancelled').toBe(true);
  });

  it('resumes a Flow video on the same project and reports waiting runs as waiting', async () => {
    const flowSettings = AutoProduceSettingsSchema.parse({ targetDurationSec: 60, images: { provider: 'flow-manual', model: 'google-flow' } });
    const first = await startAutoProduce({ ...flowSettings, title: 'Flow', brief: 'Video làm ảnh tay trên Flow.', referencesText: '', externalId: 'item-f' });
    const waiting = { projectId: first.projectId, renderPath: null, outputPath: null, sceneCount: 3, imageUsdEstimate: 0, waitingFlow: { dir: 'E:\\V\\_Flow cho anh\\Flow', missing: [1] } };
    await getCollection<{ _id: string }>('jobs').updateOne({ _id: first.jobId }, { $set: { status: 'done', progress: 30, result: waiting } });
    const { calls, call } = recorder();
    await handleVcaPoll(call, VcaPollSchema.parse({
      tracked: [{ id: 'item-f', job_id: first.jobId }],
      resume: [{ id: 'item-f', project_id: first.projectId, title: 'Flow', brief: 'Video làm ảnh tay trên Flow.', settings: flowSettings }],
    }));
    const ack = calls.find((c) => c.path === 'ack')!.body as { items: { id: string; job_id: string; project_id: string }[] };
    expect(ack.items).toEqual([{ id: 'item-f', job_id: expect.any(String), project_id: first.projectId }]);
    expect(ack.items[0]!.job_id).not.toBe(first.jobId);
    // Video vừa được làm tiếp: không gửi lại trạng thái "chờ" của job cũ.
    expect(calls.find((c) => c.path === 'report')).toBeUndefined();
    const { calls: later, call: call2 } = recorder();
    await handleVcaPoll(call2, VcaPollSchema.parse({ tracked: [{ id: 'item-f', job_id: first.jobId }] }));
    const reports = (later.find((c) => c.path === 'report')!.body as { items: { id: string; state: string; flow_dir?: string }[] }).items;
    expect(reports[0]).toMatchObject({ id: 'item-f', state: 'waiting', flow_dir: 'E:\\V\\_Flow cho anh\\Flow' });
  });

  it('passes radar batches through to the research job', async () => {
    const { calls, call } = recorder();
    await handleVcaPoll(call, VcaPollSchema.parse({
      research: [{ id: 'radar-1', topic: 'Sử Việt', count: 4, avoidTitles: [], settings, radar: { channel: 'Kênh A', competitors: ['@doithu'] } }],
    }));
    const ack = calls.find((c) => c.path === 'ack')!.body as { research: { id: string; job_id: string }[] };
    const job = await getCollection<{ _id: string; payload: { research: Record<string, unknown> } }>('jobs').findOne({ _id: ack.research[0]!.job_id });
    expect(job!.payload.research).toMatchObject({ topic: 'Sử Việt', count: 4, radar: { channel: 'Kênh A', competitors: ['@doithu'] } });
  });

  it('waits for news between polls and reconnects after an error', async () => {
    const order: string[] = [];
    let waits = 0;
    let handle: { stop: () => Promise<void> } | null = null;
    const call: VcaCall = async (path) => {
      order.push(path);
      if (path === 'poll') return {};
      waits += 1;
      if (waits === 1) return { timeout: true, boot: 'b1', seq: 0 };
      if (waits === 2) return { timeout: true, boot: 'b1', seq: 0 };
      if (waits === 3) throw new Error('network down');
      if (waits === 4) return { timeout: false, boot: 'b1', seq: 7 };
      void handle!.stop();
      return { timeout: true, boot: 'b1', seq: 7 };
    };
    const logs: string[] = [];
    handle = startVcaLink({ call, log: (m) => logs.push(m), sleep: async () => undefined });
    await new Promise((resolve) => setTimeout(resolve, 50));
    // poll lần đầu; boot mới -> poll; timeout cùng boot -> chỉ chờ; lỗi -> poll lại; có tin -> poll.
    expect(order).toEqual(['poll', 'wait', 'poll', 'wait', 'wait', 'poll', 'wait', 'poll', 'wait']);
    expect(logs.some((m) => m.includes('mất kết nối'))).toBe(true);
  });
});
