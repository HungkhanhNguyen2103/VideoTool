import { spawn } from 'node:child_process';
import { copyFile, mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { ProjectDetail } from '../../contracts/project';
import { parseJsonWithLeadingText } from '../../server/shared/claude-cli/json-output';
import { runAgent, type AgentRunOptions, type AgentRunResult, type AiReelEngine } from './agent';
import { blackSeconds, concatWithAudio, cutFallback, type FfmpegRun } from './media';
import { planReelTimeline, type ReelSegment, type ReelTimeline } from './segments';

/**
 * Chế độ "AI tự dựng": 1 đạo diễn (Claude, đọc kỹ năng phong cách, gọi 1 lần) + nhiều thợ (Codex/Claude) viết code
 * Remotion song song cho từng đoạn. Máy render từng đoạn (GPU, lần lượt), soi khung đen, đoạn lỗi cho thợ sửa tối đa
 * 2 lần; vẫn lỗi thì lấy đúng đoạn đó từ bản dựng thường. Cuối cùng ghép lại và lấy tiếng của bản dựng thường.
 */
export type AiReelSettings = { style: string; worker: AiReelEngine; director?: AiReelEngine; /** Model của đạo diễn (mặc định Opus khi đạo diễn là Claude; Hưng 18/11). */ directorModel?: string; workers?: number; /** Độ dài mục tiêu mỗi đoạn (giây), mặc định 25 (tối đa 40). */ segmentSec?: number };
export type AiReelContext = { appendLog: (m: string) => Promise<void>; reportProgress: (pct: number) => Promise<void>; isCancelled: () => Promise<boolean> };
export type AiReelDeps = {
  /** Thư mục ai-reel/ (có node_modules, render.mjs, vendor/). */
  workspace: string;
  ffmpeg: FfmpegRun;
  /** Đường dẫn tuyệt đối của ảnh cảnh (null: cảnh không có ảnh). */
  sceneImage: (sceneId: string) => Promise<string | null>;
  agentTimeoutMs?: number;
  runAgentImpl?: (options: AgentRunOptions) => Promise<AgentRunResult>;
  /** Render một đoạn: mặc định gọi `node render.mjs`. */
  renderSegment?: (input: { entry: string; comp: string; out: string; publicDir: string }) => Promise<{ ok: boolean; error?: string }>;
  executable?: { codex?: string; claude?: string };
  now?: () => number;
};
export type AiReelResult = { output: string; runDir: string; aiSegments: number; fallbackSegments: number };

const MAX_FIXES = 2;
const DirectorSchema = z.object({
  look: z.string().max(4000).default(''),
  segments: z.array(z.object({ index: z.number().int().positive(), brief: z.string().max(4000) })).default([]),
});

export async function findStyle(workspace: string, style: string): Promise<{ name: string; dir: string; skillMd: string }> {
  if (!/^[a-z0-9][a-z0-9-]{1,60}$/u.test(style)) throw new Error(`Tên phong cách không hợp lệ: ${style}`);
  const candidates = [
    path.join(workspace, 'vendor', 'animation-skills', 'skills', style),
    path.join(workspace, 'vendor', style),
  ];
  for (const dir of candidates) {
    try { await stat(path.join(dir, 'SKILL.md')); return { name: style, dir, skillMd: path.join(dir, 'SKILL.md') }; } catch { /* thử chỗ khác */ }
  }
  throw new Error(`Chưa có phong cách "${style}". Chạy: node ai-reel/setup.mjs`);
}

export async function listStyles(workspace: string): Promise<string[]> {
  const out: string[] = [];
  try { for (const d of await readdir(path.join(workspace, 'vendor', 'animation-skills', 'skills'))) out.push(d); } catch { /* chưa cài */ }
  for (const d of ['video-shotcraft', 'remotion-templates']) { try { await stat(path.join(workspace, 'vendor', d, 'SKILL.md')); out.push(d); } catch { /* chưa cài */ } }
  return out.sort();
}

function segmentBrief(seg: ReelSegment): string {
  return seg.scenes.map((s) => `  - Cảnh ${s.number} (${s.durationInFrames} khung): ${s.narration.replace(/\s+/gu, ' ').slice(0, 400)}`).join('\n');
}

export function directorPrompt(input: { style: { skillMd: string; dir: string }; timeline: ReelTimeline; title: string }): string {
  const t = input.timeline;
  return [
    'Bạn là ĐẠO DIỄN hình ảnh cho một video tiếng Việt dựng bằng Remotion. Bạn KHÔNG viết code; các thợ sẽ viết code từng đoạn song song theo chỉ dẫn của bạn.',
    `Đọc kỹ năng phong cách: ${input.style.skillMd} (và các tệp tham khảo cạnh nó nếu cần).`,
    `Video: "${input.title}" · ${t.width}x${t.height} · ${t.fps} fps · ${t.segments.length} đoạn. Tiếng đọc đã có sẵn; ảnh từng cảnh đã có.`,
    '',
    ...t.segments.map((seg) => `Đoạn ${seg.index} (${(seg.durationInFrames / t.fps).toFixed(1)} giây):\n${segmentBrief(seg)}`),
    '',
    'Trả về đúng MỘT JSON: {"look":"chỉ dẫn mỹ thuật chung cho mọi đoạn (màu, font có dấu tiếng Việt, mô-típ, cách chuyển động, cách hiện chữ) để các đoạn ghép lại liền mạch","segments":[{"index":1,"brief":"đoạn này dựng gì: từng nhịp theo lời dẫn, khung nào, chữ nào hiện lúc nào, camera ra sao"}]}',
    'Mỗi brief cụ thể, dựng được trong 1 tệp React. Chỉ dùng chữ có trong lời dẫn (không bịa số liệu). Không có người dẫn trên hình.',
  ].join('\n');
}

export function workerPrompt(input: { segment: ReelSegment; style: { skillMd: string; dir: string }; look: string; brief: string; file: string; fix?: string; vendor?: string }): string {
  return [
    `Đọc AGENTS.md trong thư mục này (luật bắt buộc). Kỹ năng phong cách: ${input.style.skillMd} (đọc thêm reference/ và template/ cạnh nó; được copy code kit vào thư mục seg${input.segment.index}/).`,
    `Dữ liệu đoạn: segment-${input.segment.index}.json (khung, cảnh, ảnh trong public/img, thời gian từng chữ).`,
    ...(input.vendor ? [
      `Tài liệu tham khảo (chỉ đọc, được copy vào seg${input.segment.index}/): quy ước Remotion chính thức ${input.vendor}/remotion-skills/skills/*/SKILL.md (captions, maps, transitions...);`,
      `  thư viện mẫu ${input.vendor}/remotion-templates/SKILL.md và src/families/*.tsx (tiêu đề, chú thích, biểu đồ, chuyển cảnh); chuyển động camera ${input.vendor}/video-shotcraft/references/shots.`,
    ] : []),
    `Viết tệp ${input.file}: export default function Segment() dựng đoạn ${input.segment.index}, dài đúng ${input.segment.durationInFrames} khung.`,
    `Mỹ thuật chung (giữ nhất quán với các đoạn khác): ${input.look || 'theo kỹ năng phong cách.'}`,
    `Chỉ dẫn của đạo diễn cho đoạn này: ${input.brief || 'dựng theo lời dẫn, mỗi nhịp một hình, chữ khóa hiện đúng lúc được đọc.'}`,
    ...(input.fix ? ['', `LẦN DỰNG TRƯỚC LỖI, hãy sửa ${input.file} (và tệp phụ) cho hết lỗi:`, input.fix.slice(0, 5000)] : []),
    '',
    'Không chạy lệnh. Viết xong thì trả lời ngắn: XONG.',
  ].join('\n');
}

function defaultRender(workspace: string) {
  return (input: { entry: string; comp: string; out: string; publicDir: string }) => new Promise<{ ok: boolean; error?: string }>((resolve) => {
    const child = spawn(process.execPath, [path.join(workspace, 'render.mjs'), '--entry', input.entry, '--comp', input.comp, '--out', input.out, '--public', input.publicDir], { cwd: workspace, windowsHide: true });
    let out = '';
    child.stdout.on('data', (d: Buffer) => { out += d.toString('utf8'); });
    child.stderr.on('data', (d: Buffer) => { if (out.length < 200_000) out += d.toString('utf8'); });
    const timer = setTimeout(() => child.kill(), 30 * 60_000);
    child.on('close', () => {
      clearTimeout(timer);
      const line = out.trim().split(/\r?\n/u).reverse().find((l) => l.startsWith('{'));
      try { const j = JSON.parse(line ?? '{}') as { ok?: boolean; stage?: string; error?: string }; resolve(j.ok ? { ok: true } : { ok: false, error: `${j.stage ?? 'render'}: ${j.error ?? out.slice(-3000)}` }); }
      catch { resolve({ ok: false, error: out.slice(-3000) || 'render.mjs không trả kết quả' }); }
    });
    child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, error: e.message }); });
  });
}

export async function buildAiReel(project: ProjectDetail, standardRender: string, settings: AiReelSettings, ctx: AiReelContext, deps: AiReelDeps): Promise<AiReelResult> {
  const workspace = path.resolve(deps.workspace);
  const style = await findStyle(workspace, settings.style);
  const runDir = path.join(workspace, 'runs', `${project.id}-${(deps.now ?? Date.now)()}`);
  const publicDir = path.join(runDir, 'public');
  await mkdir(path.join(publicDir, 'img'), { recursive: true });
  await copyFile(path.join(workspace, 'AGENTS.md'), path.join(runDir, 'AGENTS.md')).catch(() => undefined);
  await writeFile(path.join(runDir, 'CLAUDE.md'), 'Đọc và làm theo AGENTS.md.\n', 'utf8');
  const agent = deps.runAgentImpl ?? runAgent;
  const render = deps.renderSegment ?? defaultRender(workspace);
  const timeoutMs = deps.agentTimeoutMs ?? 20 * 60_000;
  const controller = new AbortController();

  // Ảnh cảnh -> public/img (giữ nguyên ảnh của dây chuyền).
  const images = new Map<string, string>();
  for (const [i, scene] of project.scenes.entries()) {
    const src = await deps.sceneImage(scene.id);
    if (!src) continue;
    const rel = `img/scene-${String(i + 1).padStart(3, '0')}${path.extname(src) || '.png'}`;
    await copyFile(src, path.join(publicDir, rel));
    images.set(scene.id, rel);
  }
  const timeline = planReelTimeline(project, (id) => images.get(id) ?? null, settings.segmentSec ? { targetSec: settings.segmentSec, maxSec: settings.segmentSec } : {});
  for (const seg of timeline.segments) {
    await writeFile(path.join(runDir, `segment-${seg.index}.json`), JSON.stringify({ fps: timeline.fps, width: timeline.width, height: timeline.height, ...seg }, null, 2), 'utf8');
  }
  await ctx.appendLog(`AI tự dựng: phong cách ${style.name}, ${timeline.segments.length} đoạn, thợ ${settings.worker}. Thư mục: ${runDir}`);

  // 1. Đạo diễn.
  let plan: z.infer<typeof DirectorSchema> = { look: '', segments: [] };
  const director = settings.director ?? 'claude';
  // Đạo diễn quyết định bố cục và nhịp cả video, mỗi video gọi 1 lần: cố định Opus thay vì model mặc định của máy (Hưng 18/11).
  const directorModel = settings.directorModel ?? (director === 'claude' ? 'opus' : undefined);
  const d = await agent({ engine: director, cwd: runDir, prompt: directorPrompt({ style, timeline, title: project.title }), readDirs: [path.join(workspace, 'vendor')], timeoutMs, readOnly: true, ...(directorModel ? { model: directorModel } : {}), executable: deps.executable, signal: controller.signal });
  try { plan = DirectorSchema.parse(parseJsonWithLeadingText(d.output.slice(d.output.indexOf('{')), () => undefined)); }
  catch { await ctx.appendLog(`Đạo diễn (${director}) không trả kế hoạch dùng được${d.error ? `: ${d.error}` : ''}; thợ tự dựng theo lời dẫn.`); }
  await writeFile(path.join(runDir, 'plan.json'), JSON.stringify(plan, null, 2), 'utf8');

  // 2. Thợ song song; render lần lượt (GPU).
  let renderQueue: Promise<unknown> = Promise.resolve();
  const renderOne = (seg: ReelSegment) => {
    const task = renderQueue.then(async () => {
      const comp = `Seg${seg.index}`;
      const entry = path.join(runDir, `entry-${seg.index}.tsx`);
      await writeFile(entry, [
        "import React from 'react';",
        "import { Composition, registerRoot } from 'remotion';",
        `import Segment from './Segment${seg.index}';`,
        `const Root = () => <Composition id="${comp}" component={Segment} durationInFrames={${seg.durationInFrames}} fps={${timeline.fps}} width={${timeline.width}} height={${timeline.height}} />;`,
        'registerRoot(Root);', '',
      ].join('\n'), 'utf8');
      const out = path.join(runDir, `seg-${seg.index}.mp4`);
      const r = await render({ entry, comp, out, publicDir });
      if (!r.ok) return { ok: false, error: r.error ?? 'Render lỗi.' };
      const black = await blackSeconds(deps.ffmpeg, out);
      if (black > 0.5) return { ok: false, error: `Video đoạn có ${black} giây khung đen (cho phép tối đa 0,5 giây). Khung 0 phải có hình, không để nền đen trống.` };
      return { ok: true, file: out };
    });
    renderQueue = task.catch(() => undefined);
    return task;
  };

  const results = new Map<number, string>();
  let done = 0;
  let aiOk = 0;
  const queue = [...timeline.segments];
  const workerCount = Math.max(1, Math.min(settings.workers ?? (settings.worker === 'codex' ? 3 : 2), queue.length));
  async function work(): Promise<void> {
    while (queue.length) {
      if (await ctx.isCancelled()) { controller.abort(); return; }
      const seg = queue.shift()!;
      const file = `Segment${seg.index}.tsx`;
      const brief = plan.segments.find((s) => s.index === seg.index)?.brief ?? '';
      let fix: string | undefined;
      let ok = false;
      for (let attempt = 0; attempt <= MAX_FIXES && !ok; attempt += 1) {
        await ctx.appendLog(`Đoạn ${seg.index}/${timeline.segments.length}: thợ ${settings.worker} đang viết${attempt ? ` (sửa lần ${attempt})` : ''}…`);
        const a = await agent({ engine: settings.worker, cwd: runDir, prompt: workerPrompt({ segment: seg, style, look: plan.look, brief, file, vendor: path.join(workspace, 'vendor'), ...(fix ? { fix } : {}) }), readDirs: [path.join(workspace, 'vendor')], timeoutMs, executable: deps.executable, signal: controller.signal });
        if (a.error) { fix = a.error; await ctx.appendLog(`Đoạn ${seg.index}: thợ ${settings.worker} lỗi: ${a.error}`); break; }
        try { await stat(path.join(runDir, file)); } catch { fix = `Chưa có tệp ${file}.`; await ctx.appendLog(`Đoạn ${seg.index}: thợ chưa viết ${file}${a.timedOut ? ' (quá giờ)' : ''}.`); continue; }
        await ctx.appendLog(`Đoạn ${seg.index}/${timeline.segments.length}: đang render…`);
        const r = await renderOne(seg);
        if (r.ok) { results.set(seg.index, r.file!); ok = true; aiOk += 1; await ctx.appendLog(`Đoạn ${seg.index}/${timeline.segments.length}: AI dựng xong${attempt ? ` sau ${attempt} lần sửa` : ''}.`); }
        else { fix = r.error; await ctx.appendLog(`Đoạn ${seg.index}: lỗi lần ${attempt + 1}: ${String(r.error).split('\n')[0]!.slice(0, 300)}`); }
      }
      if (!ok) {
        const out = path.join(runDir, `seg-${seg.index}-fallback.mp4`);
        await cutFallback(deps.ffmpeg, standardRender, out, { startFrame: seg.startFrame, frames: seg.durationInFrames, fps: timeline.fps, width: timeline.width, height: timeline.height });
        results.set(seg.index, out);
        await ctx.appendLog(`Đoạn ${seg.index}: dùng bản dựng thường cho đoạn này.`);
      }
      done += 1;
      await ctx.reportProgress(Math.round(done / timeline.segments.length * 95));
    }
  }
  await Promise.all(Array.from({ length: workerCount }, () => work()));
  if (await ctx.isCancelled()) throw new Error('Đã hủy.');

  // 3. Ghép.
  const output = path.join(runDir, 'final.mp4');
  await concatWithAudio(deps.ffmpeg, timeline.segments.map((s) => results.get(s.index)!), standardRender, output, timeline);
  await ctx.reportProgress(100);
  const fallbackSegments = timeline.segments.length - aiOk;
  await ctx.appendLog(`AI tự dựng xong: ${aiOk}/${timeline.segments.length} đoạn do AI dựng${fallbackSegments ? `, ${fallbackSegments} đoạn dùng bản thường` : ''}.`);
  return { output, runDir, aiSegments: aiOk, fallbackSegments };
}
