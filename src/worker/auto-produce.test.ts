import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getCollection } from '../server/db/client';
import { closeTestMongo, startTestMongo } from '../test-utils/mongo';
import { configureAssetModule, uploadSceneAssets } from '../server/modules/asset';
import { insertFile } from '../server/modules/file-store';
import { getProject, patchProjectScene, setProjectRenderFile } from '../server/modules/project';
import { listAutopilotRuns, startAutoProduce } from '../server/modules/autopilot';
import type { JobDoc, JobHandler } from '../server/modules/job';
import { AutoProduceRequestSchema, overallProgress, stepFromLogs } from '../contracts/autopilot';
import AdmZip from 'adm-zip';
import { readdir } from 'node:fs/promises';
import { createAutoProduceHandler, flowDirFor, safeFileName } from './auto-produce';
import { flowCode } from './flow-inbox';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 5)]);
let filesDir = '';
let renders = 0;
let outDir = '';

beforeAll(() => startTestMongo());
beforeAll(async () => {
  filesDir = await mkdtemp(path.join(os.tmpdir(), 'vt-auto-files-'));
  outDir = await mkdtemp(path.join(os.tmpdir(), 'vt-auto-out-'));
});
beforeEach(async () => {
  configureAssetModule(filesDir);
  for (const name of ['projects', 'files', 'jobs']) await getCollection(name).deleteMany({});
});
afterAll(async () => {
  await closeTestMongo();
  await rm(filesDir, { recursive: true, force: true });
  await rm(outDir, { recursive: true, force: true });
});

function chapter(no: number, paragraphs: string[]) {
  return {
    id: `chapter-${no}`, no, title: `Chương ${no}`, paragraphs, status: 'pending', scenesCount: null, durationSec: null, role: null, beat: '',
    targetWords: null, endsOnTension: false, chapterSummary: null, avoidRepeating: [], persistentFacts: [], reviewStatus: 'clean',
  };
}

function context() {
  const logs: string[] = [];
  const progress: number[] = [];
  let result: unknown = null;
  return {
    logs, progress, get result() { return result; },
    appendLog: async (message: string) => { logs.push(message); },
    reportProgress: async (pct: number, value?: unknown) => { progress.push(pct); if (value !== undefined) result = value; },
    isCancelled: async () => false,
  };
}

function fakeHandlers(calls: string[], overrides: Partial<Record<string, JobHandler>> = {}): Record<string, JobHandler> {
  const projectIdOf = (job: JobDoc) => (job.payload as { projectId: string }).projectId;
  const base: Record<string, JobHandler> = {
    'generate-script': async (job) => {
      calls.push('script');
      await getCollection<{ _id: string }>('projects').updateOne({ _id: projectIdOf(job) }, { $set: { chapters: [chapter(1, ['Mở đầu câu chuyện.', 'Diễn biến chính.']), chapter(2, ['Kết thúc.'])] } });
    },
    'generate-visual-prompts': async (job) => {
      calls.push('visual-prompts');
      const project = await getProject(projectIdOf(job));
      // Bỏ trống scene cuối để kiểm tra lời dẫn thay thế.
      for (const scene of project.scenes.slice(0, -1)) await patchProjectScene(project.id, scene.id, { visualPrompt: `Prompt ${scene.narration}` });
    },
    'generate-images': async (job, ctx) => {
      calls.push(`images:${(job.payload as { provider: string }).provider}`);
      const project = await getProject(projectIdOf(job));
      for (const scene of project.scenes) {
        if (!scene.assetFileId) await uploadSceneAssets(project.id, scene.id, [{ originalname: 'a.png', mimetype: 'image/png', buffer: PNG }]);
      }
      await ctx.reportProgress(100);
      return { generated: project.scenes.length, failed: 0, skipped: 0, stoppedEarly: false, usdEstimate: 0.15 };
    },
    'generate-voiceover': async (job) => {
      calls.push('voiceover');
      const project = await getProject(projectIdOf(job));
      for (const scene of project.scenes) await patchProjectScene(project.id, scene.id, { audioFileId: `audio-${scene.id}` });
    },
    'align-word-timings': async () => { calls.push('align'); },
    'render-full-video': async (job) => {
      calls.push('render');
      const projectId = projectIdOf(job);
      renders += 1;
      const id = `render-${renders}`;
      await writeFile(path.join(filesDir, `${id}.mp4`), 'mp4-bytes');
      await insertFile({ _id: id, projectId, originalName: 'render.mp4', mimeType: 'video/mp4', ext: 'mp4', sizeBytes: 9, purpose: 'render', storedPath: `${id}.mp4`, createdAt: new Date() });
      await setProjectRenderFile(projectId, id);
    },
  };
  return { ...base, ...overrides } as Record<string, JobHandler>;
}

const request = AutoProduceRequestSchema.parse({
  title: 'Trận Bạch Đằng: bí mật cọc gỗ?',
  brief: 'Kể lại trận Bạch Đằng năm 938 cho người mới.',
  targetDurationSec: 60,
  aspect: '9:16',
  images: { provider: 'gemini', model: 'gemini-nano-banana-2.1' },
  externalId: 'vca-item-1',
});

async function jobFor(jobId: string): Promise<JobDoc> {
  return (await getCollection<JobDoc>('jobs').findOne({ _id: jobId }))!;
}

describe('autopilot', () => {
  it('creates a project and queues one auto-produce job', async () => {
    const { projectId, jobId } = await startAutoProduce({ ...request, outputDir: outDir });
    const project = await getProject(projectId);
    expect(project.renderSettings).toMatchObject({ aspect: '9:16', width: 1080, height: 1920 });
    expect(project.targetDurationSec).toBe(60);
    const job = await jobFor(jobId);
    expect(job).toMatchObject({ type: 'auto-produce', status: 'queued', maxAttempts: 2, payload: { projectId, request: { externalId: 'vca-item-1' } } });
    const runs = await listAutopilotRuns();
    expect(runs[0]).toMatchObject({ jobId, projectId, externalId: 'vca-item-1', status: 'queued', step: null, result: null });
  });

  it('runs every step, approves the script, fills a missing prompt and copies the video', async () => {
    const { projectId, jobId } = await startAutoProduce({ ...request, outputDir: outDir });
    const calls: string[] = [];
    const ctx = context();
    let awake = 0;
    const handler = createAutoProduceHandler({ handlers: () => fakeHandlers(calls), filesDir: () => filesDir, keepAwake: () => { awake += 1; return () => { awake -= 1; }; } });
    const result = await handler(await jobFor(jobId), ctx) as { outputPath: string; sceneCount: number; imageUsdEstimate: number };
    expect(calls).toEqual(['script', 'visual-prompts', 'visual-prompts', 'images:gemini', 'voiceover', 'align', 'render']);
    expect(awake).toBe(0);
    const project = await getProject(projectId);
    expect(project.chapters.every((c) => c.status === 'approved')).toBe(true);
    expect(project.scenes).toHaveLength(3);
    expect(project.scenes[2]!.visualPrompt).toContain('Kết thúc.');
    expect(result.sceneCount).toBe(3);
    expect(result.imageUsdEstimate).toBe(0.15);
    expect(path.basename(result.outputPath)).toBe('Trận Bạch Đằng bí mật cọc gỗ.mp4');
    expect(await readFile(result.outputPath, 'utf8')).toBe('mp4-bytes');
    expect(stepFromLogs(ctx.logs)).toBe('deliver');
    expect(ctx.progress.at(-1)).toBe(100);
    expect(ctx.progress.every((value, index) => index === 0 || value >= ctx.progress[index - 1]!)).toBe(true);

    // Lần chạy thứ hai không ghi đè tệp cũ.
    const again = await createAutoProduceHandler({ handlers: () => fakeHandlers([]), filesDir: () => filesDir })(await jobFor(jobId), context()) as { outputPath: string };
    expect(path.basename(again.outputPath)).toBe('Trận Bạch Đằng bí mật cọc gỗ (2).mp4');
  });

  it('resumes after a restart without rewriting the script', async () => {
    const { projectId, jobId } = await startAutoProduce(request);
    const first: string[] = [];
    const failingVoice: JobHandler = async () => { first.push('voiceover'); throw new Error('TTS server offline'); };
    await expect(createAutoProduceHandler({ handlers: () => fakeHandlers(first, { 'generate-voiceover': failingVoice }), filesDir: () => filesDir })(await jobFor(jobId), context())).rejects.toThrow('TTS server offline');
    expect(first).toEqual(['script', 'visual-prompts', 'visual-prompts', 'images:gemini', 'voiceover']);

    const second: string[] = [];
    const ctx = context();
    const result = await createAutoProduceHandler({ handlers: () => fakeHandlers(second), filesDir: () => filesDir })(await jobFor(jobId), ctx) as { outputPath: string | null; renderPath: string };
    expect(second).toEqual(['voiceover', 'align', 'render']);
    expect(result.outputPath).toBeNull();
    expect(result.renderPath).toBe(path.resolve(filesDir, `render-${renders}.mp4`));
    expect((await getProject(projectId)).scenes).toHaveLength(3);
  });

  it('fails clearly when images are still missing after two passes', async () => {
    const { jobId } = await startAutoProduce(request);
    const noImages: JobHandler = async () => ({ generated: 0, failed: 3, skipped: 0, stoppedEarly: false, usdEstimate: 0 });
    const calls: string[] = [];
    await expect(createAutoProduceHandler({ handlers: () => fakeHandlers(calls, { 'generate-images': noImages }), filesDir: () => filesDir })(await jobFor(jobId), context()))
      .rejects.toThrow('Chưa tạo được ảnh cho scene 1, 2, 3');
    expect(calls).not.toContain('voiceover');
  });

  it('Google Flow by hand: stops at images with prompts.json, then imports the ZIP and finishes', async () => {
    const flowReq = { ...request, images: { provider: 'flow-manual' as const, model: 'google-flow' }, outputDir: outDir, externalId: 'vca-flow' };
    const { projectId, jobId } = await startAutoProduce(flowReq);
    const calls: string[] = [];
    const reports: { state: string; flow_dir?: string | null; flow_prompts?: string | null; flow_missing?: number[]; flow_have?: number }[] = [];
    const handler = createAutoProduceHandler({ handlers: () => fakeHandlers(calls), filesDir: () => filesDir, report: async (r) => { reports.push(r); } });
    const first = await handler(await jobFor(jobId), context()) as { waitingFlow: { dir: string; missing: number[] }; renderPath: string | null };
    const dir = flowDirFor(AutoProduceRequestSchema.parse(flowReq), filesDir);
    expect(first.waitingFlow).toEqual({ dir, missing: [1, 2, 3] });
    expect(first.renderPath).toBeNull();
    expect(calls).toEqual(['script', 'visual-prompts', 'visual-prompts']);
    expect((await readdir(dir)).sort()).toEqual(['HUONG-DAN.txt', 'prompts.json']);
    expect(reports.at(-1)).toMatchObject({ state: 'waiting', flow_dir: dir });
    expect(JSON.parse(reports.at(-1)!.flow_prompts!)).toHaveLength(3);
    expect(JSON.parse(reports.at(-1)!.flow_prompts!)[0].title.startsWith(flowCode(projectId) + '_')).toBe(true);
    expect(reports.at(-1)).toMatchObject({ flow_missing: [1, 2, 3], flow_have: 0 });

    // Owner bỏ ZIP ảnh Flow vào thư mục rồi bấm làm tiếp.
    const zip = new AdmZip();
    for (const n of ['001', '002', '003']) zip.addFile(`SCENE_${n}_canh.png`, PNG);
    await writeFile(path.join(dir, 'flow-anh.zip'), zip.toBuffer());
    const done = await handler(await jobFor(jobId), context()) as { outputPath: string; waitingFlow: unknown };
    expect(done.waitingFlow).toBeNull();
    expect(calls.slice(3)).toEqual(['voiceover', 'align', 'render']);
    expect((await readdir(dir)).sort()).toEqual(['HUONG-DAN.txt', 'flow-anh.da-nhap.zip', 'prompts.json']);
    expect((await getProject(projectId)).scenes.every((scene) => scene.assetFileId)).toBe(true);
    expect(reports.at(-1)).toMatchObject({ state: 'done' });
  });

  it('AI build mode replaces the picture, and keeps the standard render when it fails', async () => {
    const aiReq = { ...request, build: { mode: 'ai' as const, style: 'case-file-explainer', worker: 'codex' as const }, outputDir: outDir, title: 'AI dựng thử' };
    const { jobId } = await startAutoProduce(aiReq);
    const aiFile = path.join(filesDir, 'ai-final.mp4');
    await writeFile(aiFile, 'ai-bytes');
    const seen: string[] = [];
    const ok = await createAutoProduceHandler({ handlers: () => fakeHandlers([]), filesDir: () => filesDir, aiReel: async (_p, standardRender, build) => { seen.push(path.basename(standardRender), build.style); return { output: aiFile, aiSegments: 3, fallbackSegments: 1 }; } })(await jobFor(jobId), context()) as { outputPath: string; aiReel: unknown };
    expect(seen[1]).toBe('case-file-explainer');
    expect(await readFile(ok.outputPath, 'utf8')).toBe('ai-bytes');
    expect(ok.aiReel).toEqual({ aiSegments: 3, fallbackSegments: 1 });
    const ctx = context();
    const bad = await createAutoProduceHandler({ handlers: () => fakeHandlers([]), filesDir: () => filesDir, aiReel: async () => { throw new Error('codex not found'); } })(await jobFor(jobId), ctx) as { outputPath: string; aiReel: unknown };
    expect(await readFile(bad.outputPath, 'utf8')).toBe('mp4-bytes');
    expect(bad.aiReel).toBeNull();
    expect(ctx.logs.some((l) => l.includes('dùng bản dựng thường'))).toBe(true);
  });

  it('prepares a YouTube publish package next to the video', async () => {
    const { jobId } = await startAutoProduce({ ...request, outputDir: outDir, title: 'Gói đăng thử' });
    const reports: { state: string; publish?: unknown }[] = [];
    const seoHandler: JobHandler = async (job) => {
      const id = (job.payload as { projectId: string }).projectId;
      await getCollection<{ _id: string }>('projects').updateOne({ _id: id }, { $set: { seo: {
        titles: [{ id: 't1', text: 'Bí mật cọc gỗ Bạch Đằng', angle: 'curiosity' }, { id: 't2', text: 'Ngô Quyền và trận 938', angle: 'stakes' }],
        chosenTitleId: 't2', descriptionIntro: 'Câu chuyện trận Bạch Đằng.', descriptionKeywords: '', tags: ['bạch đằng', 'lịch sử'], hashtags: ['#VietNam'], pinnedComment: 'Bạn biết chưa?',
        thumbnail: { ideas: [{ id: 'i1', overlayText: 'CỌC GỖ', concept: 'x', imagePrompt: 'wooden stakes river' }], chosenIdeaId: null, fileId: null }, shorts: [], longVideoUrl: '', generatedBy: null,
      } } });
    };
    const pctx = context();
    const res = await createAutoProduceHandler({ handlers: () => fakeHandlers([], { 'generate-seo': seoHandler }), filesDir: () => filesDir, report: async (r) => { reports.push(r); } })(await jobFor(jobId), pctx) as { outputPath: string; publish: { titles: string[]; description: string; tags: string[] } };
    expect(res.publish.titles).toEqual(['Ngô Quyền và trận 938', 'Bí mật cọc gỗ Bạch Đằng']);
    expect(res.publish.description).toContain('Câu chuyện trận Bạch Đằng.');
    expect(res.publish.tags).toEqual(['bạch đằng', 'lịch sử']);
    const txt = await readFile(res.outputPath.replace(/\.mp4$/u, ' - goi dang.txt'), 'utf8');
    expect(txt).toContain('TIÊU ĐỀ (chọn 1):');
    expect(txt).toContain('Prompt ảnh: wooden stakes river');
    expect(reports.at(-1)).toMatchObject({ state: 'done', publish: { titles: ['Ngô Quyền và trận 938', 'Bí mật cọc gỗ Bạch Đằng'] } });
  });

  it('helpers: progress is monotonic across steps, file names are safe', () => {
    expect(overallProgress('script', 0)).toBe(0);
    expect(overallProgress('images', 0)).toBe(30);
    expect(overallProgress('deliver', 100)).toBe(99);
    expect(safeFileName('a/b:c*?.. ')).toBe('a b c');
    expect(safeFileName('   ')).toBe('video');
  });
});
