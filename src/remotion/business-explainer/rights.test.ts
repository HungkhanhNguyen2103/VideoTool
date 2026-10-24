import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { RightsRefusalError, validateSceneAssetsAndRights } from './rights';
import { ScenesDocumentSchema, type ScenesDocument } from './schema';

const roots: string[] = [];

async function makeRun(scenes: ScenesDocument, rightsRows: string[]) {
  const runDir = await mkdtemp(path.join(os.tmpdir(), 'business-explainer-rights-'));
  roots.push(runDir);
  await mkdir(path.join(runDir, 'assets', 'stickers'), { recursive: true });
  await mkdir(path.join(runDir, 'assets', 'photos'), { recursive: true });
  await mkdir(path.join(runDir, 'assets', 'mascot'), { recursive: true });
  await mkdir(path.join(runDir, '04-pack'), { recursive: true });
  await writeFile(path.join(runDir, 'assets', 'stickers', 'pc.png'), 'test asset');
  await writeFile(path.join(runDir, 'assets', 'photos', 'cafe.png'), 'test asset');
  await writeFile(path.join(runDir, 'assets', 'mascot', 'rua-so_pointing.png'), 'test pose');
  await writeFile(path.join(runDir, '04-pack', 'assets-rights.md'), [
    '| File | Source | License | Author | Retrieved | Attribution | Status |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...rightsRows,
  ].join('\n'));
  return { runDir, scenes };
}

function oneStickerScene(asset = 'stickers/pc.png') {
  return {
    schemaVersion: 1,
    title: 'Test data', fps: 30, width: 1920, height: 1080,
    inputs: { audio: 'voice/voiceover.wav', wordTimings: 'voice/word-timings.json' },
    rights: '04-pack/assets-rights.md',
    scenes: [{
      id: 's1', type: 'sticker-row', start: { atSec: 0 }, title: 'TEST', subtitle: 'TEST DATA',
      items: [{ asset, label: '40', accent: '#ffd56b' }],
    }],
  };
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('validateSceneAssetsAndRights', () => {
  it('accepts existing assets with a matching CLEARED rights row', async () => {
    const { runDir, scenes } = await makeRun(ScenesDocumentSchema.parse(oneStickerScene()), ['| `assets/stickers/pc.png` | local test asset | test-only | QA | 2026-10-24 | no | CLEARED |']);
    await expect(validateSceneAssetsAndRights(runDir, scenes, '04-pack/scenes.json', 'final')).resolves.toMatchObject({
      assetPaths: ['stickers/pc.png'],
      rights: [{ assetPath: 'stickers/pc.png', status: 'CLEARED' }],
    });
  });

  it('requires every referenced asset to exist', async () => {
    const { runDir, scenes } = await makeRun(ScenesDocumentSchema.parse(oneStickerScene('stickers/missing.png')), ['| `stickers/missing.png` | local test asset | test-only | QA | 2026-10-24 | no | CLEARED |']);
    await expect(validateSceneAssetsAndRights(runDir, scenes, '04-pack/scenes.json', 'draft'))
      .rejects.toThrow(/04-pack\/scenes\.json.*scene s1.*items\.0\.asset.*missing/i);
  });

  it('requires a rights row even in draft mode', async () => {
    const { runDir, scenes } = await makeRun(ScenesDocumentSchema.parse(oneStickerScene()), []);
    await expect(validateSceneAssetsAndRights(runDir, scenes, '04-pack/scenes.json', 'draft'))
      .rejects.toThrow(/04-pack\/scenes\.json.*scene s1.*items\.0\.asset.*rights/i);
  });

  it('rejects PLACEHOLDER rights in final mode and reports the asset paths', async () => {
    const { runDir, scenes } = await makeRun(ScenesDocumentSchema.parse(oneStickerScene()), ['| `stickers/pc.png` | local test asset | unknown | QA | 2026-10-24 | unknown | PLACEHOLDER |']);
    await expect(validateSceneAssetsAndRights(runDir, scenes, '04-pack/scenes.json', 'final')).rejects.toMatchObject({
      name: 'RightsRefusalError',
      assetPaths: ['stickers/pc.png'],
    } satisfies Partial<RightsRefusalError>);
  });

  it.each(['NOT CLEARED', 'cleared', 'Not cleared yet'])('does not treat %j as CLEARED', async (status) => {
    const row = `| stickers/pc.png | local test asset | test-only | QA | 2026-10-24 | unknown | ${status} |`;
    const { runDir, scenes } = await makeRun(ScenesDocumentSchema.parse(oneStickerScene()), [row]);
    await expect(validateSceneAssetsAndRights(runDir, scenes, '04-pack/scenes.json', 'final')).rejects.toMatchObject({
      name: 'RightsRefusalError',
      assetPaths: ['stickers/pc.png'],
    } satisfies Partial<RightsRefusalError>);
  });

  it('treats a row with an empty status cell as uncleared in final mode', async () => {
    const row = '| stickers/pc.png | local test asset | test-only | QA | 2026-10-24 | unknown | |';
    const { runDir, scenes } = await makeRun(ScenesDocumentSchema.parse(oneStickerScene()), [row]);
    await expect(validateSceneAssetsAndRights(runDir, scenes, '04-pack/scenes.json', 'final')).rejects.toMatchObject({
      name: 'RightsRefusalError',
      assetPaths: ['stickers/pc.png'],
    } satisfies Partial<RightsRefusalError>);
  });

  it('accepts the approved internal-spike CLEARED note when CLEARED starts the status cell', async () => {
    const row = '| stickers/pc.png | local test asset | test-only | QA | 2026-10-24 | unknown | CLEARED for this internal spike per D8; internal only |';
    const { runDir, scenes } = await makeRun(ScenesDocumentSchema.parse(oneStickerScene()), [row]);
    await expect(validateSceneAssetsAndRights(runDir, scenes, '04-pack/scenes.json', 'final')).resolves.toMatchObject({
      rights: [{ assetPath: 'stickers/pc.png', status: 'CLEARED' }],
    });
  });

  it('requires a rights row for an implied mascot pose asset', async () => {
    const photoScene = {
      schemaVersion: 1,
      title: 'Illustrative test data', fps: 30, width: 1920, height: 1080,
      inputs: { audio: 'voice/voiceover.wav', wordTimings: 'voice/word-timings.json' },
      rights: '04-pack/assets-rights.md',
      scenes: [{
        id: 's1', type: 'photo', start: { atSec: 0 },
        photo: { asset: 'photos/cafe.png', motion: 'slow-zoom' },
        headline: 'TEST', note1: 'TEST DATA', chips: [],
        mascot: { align: 'right', poses: [{ pose: 'pointing' }] },
      }],
    } as const;
    const { runDir, scenes } = await makeRun(ScenesDocumentSchema.parse(photoScene), [
      '| photos/cafe.png | local test asset | test-only | QA | 2026-10-24 | no | CLEARED |',
    ]);
    await expect(validateSceneAssetsAndRights(runDir, scenes, '04-pack/scenes.json', 'final')).rejects.toMatchObject({
      name: 'RightsRefusalError',
      assetPaths: ['mascot/rua-so_pointing.png'],
    } satisfies Partial<RightsRefusalError>);
  });

  it('blocks paths that escape the run folder assets directory', async () => {
    const { runDir, scenes } = await makeRun(ScenesDocumentSchema.parse(oneStickerScene('../private.png')), []);
    await expect(validateSceneAssetsAndRights(runDir, scenes, '04-pack/scenes.json', 'draft'))
      .rejects.toThrow(/04-pack\/scenes\.json.*scene s1.*items\.0\.asset/i);
  });
});
