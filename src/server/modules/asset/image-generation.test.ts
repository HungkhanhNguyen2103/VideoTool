import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { getCollection } from '../../db/client';
import { closeTestMongo, startTestMongo } from '../../../test-utils/mongo';
import { createApp } from '../../app';
import { createProject, getProject, replaceProjectScenes, setProjectSceneActive } from '../project';
import { ImageGenerationError, type GenerateImageInput } from '../../shared/ai-clients/generate-image';
import { configureAssetModule, uploadSceneAssets } from './index';
import { buildScenePrompt, generateProjectImages, imageTargets } from './image-generation';
import { estimateImageGeneration } from './image-job';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 3)]);
const projectInput = {
  title: 'AI image project',
  brief: 'A valid brief for AI image generation tests.',
  language: 'vi' as const,
  referencesText: '',
  scriptPresetId: 'documentary' as const,
  targetDurationSec: 60,
  chapterCount: 1,
  voiceId: null,
  renderSettings: { aspect: '9:16' as const, width: 1080, height: 1920, fps: 30 as const },
};
const base = { durationSec: 5, assetFileId: null, audioFileId: null, sfxPrompt: '', motionPrompt: '', sfxFileId: null };

async function seed() {
  const project = await createProject(projectInput);
  await replaceProjectScenes(project.id, [
    { id: 's1', narration: 'One', visualPrompt: 'A door', assetType: 'image', ...base },
    { id: 's2', narration: 'Two', visualPrompt: '', assetType: 'image', ...base },
    { id: 's3', narration: 'Three', visualPrompt: 'A river', assetType: 'video', ...base },
    { id: 's4', narration: 'Four', visualPrompt: 'A tower', assetType: 'image', ...base },
    { id: 's5', narration: 'Five', visualPrompt: 'A field', assetType: 'image', ...base },
  ]);
  return getProject(project.id);
}

function context(cancelAfter = Infinity) {
  const logs: string[] = [];
  const progress: number[] = [];
  let checks = 0;
  return {
    logs, progress,
    appendLog: async (message: string) => { logs.push(message); },
    reportProgress: async (pct: number) => { progress.push(pct); },
    isCancelled: async () => { checks += 1; return checks > cancelAfter; },
  };
}

const noSleep = async () => undefined;

beforeAll(() => startTestMongo());
let filesDir = '';
let server: Server | null = null;
beforeAll(async () => { filesDir = await mkdtemp(path.join(os.tmpdir(), 'video-tool-aiimg-')); });
beforeEach(async () => {
  configureAssetModule(filesDir);
  await getCollection('projects').deleteMany({});
  await getCollection('files').deleteMany({});
  await getCollection('jobs').deleteMany({});
});
afterEach(async () => {
  const current = server;
  server = null;
  if (current) await new Promise<void>((resolve) => current.close(() => resolve()));
});
afterAll(async () => {
  await closeTestMongo();
  if (filesDir) await rm(filesDir, { recursive: true, force: true });
});

describe('AI image generation', () => {
  it('targets active image scenes with prompts and respects the scope', async () => {
    const project = await seed();
    await setProjectSceneActive(project.id, 's5', false);
    const fresh = await getProject(project.id);
    expect(imageTargets(fresh, 'missing').targets.map((t) => [t.scene.id, t.number])).toEqual([['s1', 1], ['s4', 4]]);
    expect(imageTargets(fresh, 'missing').missingPrompt).toBe(1);
    await uploadSceneAssets(project.id, 's1', [{ originalname: 'a.png', mimetype: 'image/png', buffer: PNG }]);
    const withAsset = await getProject(project.id);
    expect(imageTargets(withAsset, 'missing').targets.map((t) => t.scene.id)).toEqual(['s4']);
    expect(imageTargets(withAsset, 'all').targets.map((t) => t.scene.id)).toEqual(['s1', 's4']);
    expect(estimateImageGeneration(withAsset, { provider: 'gemini', model: 'gemini-3-pro-image', scope: 'all' }, { 'codex-cli': true, gemini: true, openai: false, xai: false }))
      .toMatchObject({ sceneCount: 2, missingPromptCount: 1, usdEstimate: 0.27, configured: { gemini: true, openai: false } });
  });

  it('builds a prompt with the style block, scene prompt and no-text rule', async () => {
    const project = await seed();
    const prompt = buildScenePrompt(project, project.scenes[0]!, 1);
    expect(prompt).toContain('A door');
    expect(prompt).toContain('reference images');
    expect(prompt).toMatch(/No text/u);
  });

  it('generates and stores images, retrying a transient failure', async () => {
    const project = await seed();
    const calls: GenerateImageInput[] = [];
    let failedOnce = false;
    const ctx = context();
    const result = await generateProjectImages(project.id, { provider: 'gemini', model: 'gemini-nano-banana-2.1', scope: 'missing', useStyleReferences: true }, ctx, {
      generate: async (input) => {
        calls.push(input);
        if (input.prompt.includes('A tower') && !failedOnce) { failedOnce = true; throw new ImageGenerationError('busy', 'other'); }
        return { buffer: PNG, mimeType: 'image/png' };
      },
      loadReferences: async (_style, slots) => slots.map((slotId) => ({ slotId, mimeType: 'image/png', buffer: PNG })),
      sleep: noSleep,
    });
    expect(result).toMatchObject({ generated: 3, failed: 0, skipped: 1, stoppedEarly: false });
    expect(result.usdEstimate).toBeCloseTo(0.1512, 4);
    expect(calls).toHaveLength(4);
    expect(calls.every((call) => call.aspectRatio === '9:16')).toBe(true);
    const saved = await getProject(project.id);
    expect(saved.scenes.filter((scene) => scene.assetFileId).map((scene) => scene.id)).toEqual(['s1', 's4', 's5']);
    expect(ctx.progress.at(-1)).toBe(100);
  });

  it('stops the whole batch on an auth error', async () => {
    const project = await seed();
    let calls = 0;
    const result = await generateProjectImages(project.id, { provider: 'openai', model: 'gpt-image-2.6-flare', scope: 'missing', useStyleReferences: true }, context(), {
      generate: async () => { calls += 1; throw new ImageGenerationError('bad key', 'auth'); },
      sleep: noSleep,
    });
    expect(result.stoppedEarly).toBe(true);
    expect(result.generated).toBe(0);
    expect(calls).toBeLessThanOrEqual(2);
  });

  it('stops after repeated rate limits and keeps already generated images', async () => {
    const project = await seed();
    let calls = 0;
    const result = await generateProjectImages(project.id, { provider: 'codex-cli', model: 'gpt-image-2', scope: 'missing', useStyleReferences: false }, context(), {
      generate: async () => {
        calls += 1;
        if (calls === 1) return { buffer: PNG, mimeType: 'image/png' };
        throw new ImageGenerationError('quota', 'rate', 1);
      },
      sleep: noSleep,
    });
    expect(result).toMatchObject({ generated: 1, stoppedEarly: true });
    expect(calls).toBe(4);
  });

  it('keeps an image the user uploaded while the batch was running', async () => {
    const project = await seed();
    const result = await generateProjectImages(project.id, { provider: 'xai', model: 'grok-imagine-image-2.0', scope: 'missing', useStyleReferences: true }, context(), {
      generate: async (input) => {
        if (input.prompt.includes('A door')) await uploadSceneAssets(project.id, 's1', [{ originalname: 'manual.png', mimetype: 'image/png', buffer: PNG }]);
        return { buffer: PNG, mimeType: 'image/png' };
      },
      sleep: noSleep,
    });
    expect(result.generated).toBe(2);
    expect(result.skipped).toBe(2);
    const files = await getCollection<{ originalName: string }>('files').find({}).toArray();
    expect(files.map((file) => file.originalName).sort()).toEqual(['AI_SCENE_004.png', 'AI_SCENE_005.png', 'manual.png']);
  });

  it('enqueues one job, dedupes it and refuses unconfigured API providers', async () => {
    const project = await seed();
    const app = createApp({ filesDir, clientDir: null });
    await new Promise<void>((resolve) => { server = app.listen(0, () => resolve()); });
    const url = `http://127.0.0.1:${(server!.address() as AddressInfo).port}/api/project/${project.id}/scenes/generate-images`;
    const post = (body: unknown) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

    const savedKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const refused = await post({ provider: 'gemini', model: 'gemini-nano-banana-2.1' });
      expect(refused.status).toBe(422);
      expect(await refused.json()).toMatchObject({ error: { code: 'IMAGE_PROVIDER_NOT_CONFIGURED' } });
    } finally {
      if (savedKey !== undefined) process.env.GEMINI_API_KEY = savedKey;
    }
    expect((await post({ provider: 'gemini', model: 'gpt-image-2' })).status).toBe(422);

    const first = await post({ provider: 'codex-cli', model: 'gpt-image-2', scope: 'all' });
    expect(first.status).toBe(201);
    const { jobId } = await first.json() as { jobId: string };
    const again = await post({ provider: 'codex-cli', model: 'gpt-image-2' });
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ jobId });
    const job = await getCollection<{ type: string; payload: Record<string, unknown> }>('jobs').findOne({});
    expect(job).toMatchObject({ type: 'generate-images', payload: { projectId: project.id, provider: 'codex-cli', scope: 'all', useStyleReferences: true } });

    const estimate = await fetch(`${url}/estimate?provider=codex-cli&model=gpt-image-2&scope=missing`);
    expect(await estimate.json()).toMatchObject({ sceneCount: 3, missingPromptCount: 1, usdEstimate: 0, configured: { 'codex-cli': true } });
  });
});
