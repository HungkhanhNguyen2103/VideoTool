import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadRunFolder } from './run-folder';

const roots: string[] = [];

async function createRun(cueWord = '40') {
  const runDir = await mkdtemp(path.join(os.tmpdir(), 'business-explainer-run-'));
  roots.push(runDir);
  await mkdir(path.join(runDir, '04-pack'), { recursive: true });
  await mkdir(path.join(runDir, 'voice'), { recursive: true });
  await mkdir(path.join(runDir, 'assets', 'stickers'), { recursive: true });
  await writeFile(path.join(runDir, 'voice', 'voiceover.wav'), 'test audio');
  await writeFile(path.join(runDir, 'voice', 'word-timings.json'), JSON.stringify({
    wordTimings: [{ text: '40', startSec: 0.4, endSec: 0.8 }],
  }));
  await writeFile(path.join(runDir, 'assets', 'stickers', 'pc.png'), 'test asset');
  await writeFile(path.join(runDir, '04-pack', 'assets-rights.md'), [
    '| File | Source | License | Author | Retrieved | Attribution | Status |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    '| `stickers/pc.png` | local test asset | test-only | QA | 2026-10-24 | no | CLEARED |',
  ].join('\n'));
  await writeFile(path.join(runDir, '04-pack', 'scenes.json'), JSON.stringify({
    schemaVersion: 1, title: 'Test data', fps: 30, width: 1920, height: 1080,
    inputs: { audio: 'voice/voiceover.wav', wordTimings: 'voice/word-timings.json' },
    rights: '04-pack/assets-rights.md',
    scenes: [{
      id: 's1', type: 'sticker-row', start: { atSec: 0 }, title: 'TEST', subtitle: 'TEST DATA',
      items: [{ asset: 'stickers/pc.png', label: '40', accent: '#ffd56b', cue: { word: cueWord } }],
    }],
  }));
  return runDir;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('loadRunFolder', () => {
  it('loads the run pack, resolves cues, probes duration, and validates assets before render', async () => {
    const runDir = await createRun();
    const loaded = await loadRunFolder(runDir, 'draft', { probeAudioDuration: async () => 2 });
    expect(loaded.audioDurationSec).toBe(2);
    expect(loaded.document.title).toBe('Test data');
    expect(loaded.cues).toMatchObject([{ elementId: 's1.start', appearSec: 0 }, { elementId: 's1.items.0.label', word: '40', inWindow: true }]);
    expect(loaded.assetPaths).toEqual(['stickers/pc.png']);
  });

  it('returns a validation error when a cue is absent from the run timings', async () => {
    const runDir = await createRun('not-in-timings');
    await expect(loadRunFolder(runDir, 'draft', { probeAudioDuration: async () => 2 }))
      .rejects.toThrow(/04-pack\/scenes\.json.*scene s1.*items\.0\.cue.*not-in-timings/i);
  });
});
