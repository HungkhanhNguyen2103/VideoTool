import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ProjectDetail } from '../../contracts/project';
import { agentCommand, type AgentRunOptions } from './agent';
import { buildAiReel, directorPrompt, workerPrompt } from './build';
import { createFfmpeg, parseBlackSeconds } from './media';
import { planReelTimeline } from './segments';

const FPS = 30;
let tmp = '';
let workspace = '';
let standard = '';
let image = '';

function scene(id: string, durationSec: number, extra: Record<string, unknown> = {}) {
  return { id, durationSec, narration: `Lời dẫn ${id}`, visualPrompt: `Hình ${id}`, active: true, assetType: 'image', assetFileId: `f-${id}`, audioFileId: `a-${id}`, wordTimings: { audioFileId: `a-${id}`, words: [{ text: 'Một', startSec: 0.1, endSec: 0.4 }, { text: 'hai', startSec: 0.5, endSec: 0.9 }] }, ...extra };
}
function project(scenes: unknown[]): ProjectDetail {
  return { id: 'proj1', title: 'Trận Bạch Đằng', renderSettings: { aspect: '16:9', width: 320, height: 180, fps: FPS }, scenes } as unknown as ProjectDetail;
}
const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
const frames = (file: string) => Number(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', file]).toString().trim());
const hasAudio = (file: string) => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', file]).toString().includes('audio');

beforeAll(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), 'ai-reel-'));
  workspace = path.join(tmp, 'ai-reel');
  const style = path.join(workspace, 'vendor', 'animation-skills', 'skills', 'case-file-explainer');
  await import('node:fs/promises').then((fs) => fs.mkdir(style, { recursive: true }));
  await writeFile(path.join(style, 'SKILL.md'), '# case file');
  await writeFile(path.join(workspace, 'AGENTS.md'), '# luật');
  standard = path.join(tmp, 'standard.mp4');
  ff(['-f', 'lavfi', '-i', `testsrc=size=320x180:rate=${FPS}`, '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '9', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', standard]);
  image = path.join(tmp, 'img.png');
  ff(['-f', 'lavfi', '-i', 'color=c=red:s=64x64', '-frames:v', '1', image]);
});
afterAll(async () => { if (tmp) await rm(tmp, { recursive: true, force: true }); });

describe('AI tự dựng', () => {
  it('splits on scene boundaries with frame-exact timings and relative word frames', () => {
    const p = project([scene('s1', 10), scene('s2', 20), scene('s3', 15, { active: false }), scene('s4', 30), scene('s5', 50), scene('s6', 3)]);
    const t = planReelTimeline(p, (id) => `img/${id}.png`, { targetSec: 25, maxSec: 40 });
    expect(t.segments.map((s) => [s.startFrame, s.durationInFrames, s.scenes.map((c) => c.number)])).toEqual([
      [0, 900, [1, 2]], [900, 900, [4]], [1800, 1500, [5]], [3300, 90, [6]],
    ]);
    expect(t.totalFrames).toBe(3390);
    expect(t.segments[0]!.scenes[1]).toMatchObject({ fromFrame: 300, image: 'img/s2.png', words: [{ text: 'Một', fromFrame: 303, toFrame: 312 }, { text: 'hai', fromFrame: 315, toFrame: 327 }] });
  });

  it('builds agent commands: codex sandboxed to the run folder, claude without shell or web', () => {
    const base: AgentRunOptions = { engine: 'codex', cwd: '/run', prompt: 'x', timeoutMs: 1000, readDirs: ['/skills'] };
    expect(agentCommand(base)).toEqual({ command: 'codex', args: ['exec', '--skip-git-repo-check', '--sandbox', 'workspace-write', '--cd', '/run', '-'] });
    expect(agentCommand({ ...base, readOnly: true }).args).toContain('read-only');
    const c = agentCommand({ ...base, engine: 'claude', model: 'claude-opus-5-5' });
    expect(c.args).toEqual(expect.arrayContaining(['-p', 'acceptEdits', 'Read,Write,Edit,Glob,Grep', 'Bash,WebFetch,WebSearch,NotebookEdit', '--add-dir', '/skills', '--model', 'claude-opus-5-5']));
  });

  it('prompts carry the style, the segment data and the previous error', () => {
    const t = planReelTimeline(project([scene('s1', 4)]), () => null);
    const style = { skillMd: '/v/case/SKILL.md', dir: '/v/case' };
    expect(directorPrompt({ style, timeline: t, title: 'X' })).toContain('/v/case/SKILL.md');
    const w = workerPrompt({ segment: t.segments[0]!, style, look: 'đỏ đen', brief: 'mở bằng tem ngày', file: 'Segment1.tsx', fix: 'bundle: Cannot find module' });
    expect(w).toContain('segment-1.json');
    expect(w).toContain('đúng 120 khung');
    expect(w).toContain('LẦN DỰNG TRƯỚC LỖI');
  });

  it('parses blackdetect output', () => {
    expect(parseBlackSeconds('[blackdetect] black_start:0 black_end:0.6 black_duration:0.6\n[blackdetect] black_start:2 black_end:2.5 black_duration:0.5')).toBe(1.1);
  });

  it('director + parallel workers: fixes a black segment, falls back on a broken one, joins with the standard audio', async () => {
    const p = project([scene('s1', 3), scene('s2', 3), scene('s3', 3)]);
    const prompts: { engine: string; cwd: string; readOnly?: boolean; model?: string; prompt: string }[] = [];
    const logs: string[] = [];
    const renders: Record<number, number> = {};
    const result = await buildAiReel(p, standard, { style: 'case-file-explainer', worker: 'codex', workers: 3, segmentSec: 3 }, {
      appendLog: async (m) => { logs.push(m); }, reportProgress: async () => undefined, isCancelled: async () => false,
    }, {
      workspace,
      ffmpeg: createFfmpeg('ffmpeg'),
      sceneImage: async () => image,
      now: () => 1,
      runAgentImpl: async (o) => {
        prompts.push({ engine: o.engine, cwd: o.cwd, readOnly: o.readOnly, model: o.model, prompt: o.prompt });
        if (o.readOnly) return { ok: true, output: 'Kế hoạch:\n{"look":"đen đỏ","segments":[{"index":1,"brief":"tem ngày 938"}]}', exitCode: 0, timedOut: false };
        const n = Number(/Segment(\d+)\.tsx/u.exec(o.prompt)![1]);
        await writeFile(path.join(o.cwd, `Segment${n}.tsx`), 'export default function Segment() { return null; }');
        return { ok: true, output: 'XONG', exitCode: 0, timedOut: false };
      },
      renderSegment: async ({ out, comp }) => {
        const n = Number(comp.replace('Seg', ''));
        renders[n] = (renders[n] ?? 0) + 1;
        if (n === 3) return { ok: false, error: 'bundle: Cannot find module "three-stdlib"' };
        // Đoạn 2: lần đầu toàn đen -> phải sửa; lần sau có hình.
        const color = n === 2 && renders[n] === 1 ? 'black' : 'blue';
        ff(['-f', 'lavfi', '-i', `color=c=${color}:s=320x180:rate=${FPS}`, '-frames:v', '90', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', out]);
        return { ok: true };
      },
    });
    expect(result).toMatchObject({ aiSegments: 2, fallbackSegments: 1 });
    expect(renders).toEqual({ 1: 1, 2: 2, 3: 3 });
    const seg2Fix = prompts.filter((x) => x.prompt.includes('Segment2.tsx'))[1]!.prompt;
    expect(seg2Fix).toContain('khung đen');
    expect(prompts.filter((x) => x.prompt.includes('Segment3.tsx')).at(-1)!.prompt).toContain('three-stdlib');
    expect(prompts.find((x) => x.prompt.includes('Segment1.tsx'))!.prompt).toContain('tem ngày 938');
    expect(prompts[0]).toMatchObject({ engine: 'claude', readOnly: true, model: 'opus' });
    expect(prompts.slice(1).every((x) => x.model === undefined)).toBe(true); // tho giu model mac dinh
    expect(frames(result.output)).toBe(270);
    expect(hasAudio(result.output)).toBe(true);
    expect(JSON.parse(await readFile(path.join(result.runDir, 'plan.json'), 'utf8')).look).toBe('đen đỏ');
    expect(JSON.parse(await readFile(path.join(result.runDir, 'segment-1.json'), 'utf8')).scenes[0].image).toBe('img/scene-001.png');
    expect(logs.join('\n')).toContain('AI tự dựng xong');
  }, 120_000);
});
