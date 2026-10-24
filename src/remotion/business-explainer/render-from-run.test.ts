import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeRender, stageRunAssets, type RenderDependencies } from './render-from-run';
import { loadRunFolder } from './run-folder';

const roots: string[] = [];

async function createRun(status: 'CLEARED' | 'PLACEHOLDER', cueWord = '40') {
  const runDir = await mkdtemp(path.join(os.tmpdir(), 'business-explainer-cli-'));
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
    `| stickers/pc.png | local test asset | test-only | QA | 2026-10-24 | no | ${status} |`,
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

describe('executeRender', () => {
  it('returns rights exit code 3 before writing any MP4 for a final PLACEHOLDER asset', async () => {
    const runDir = await createRun('PLACEHOLDER');
    const outputPath = path.join(runDir, 'render', 'business-explainer.mp4');
    const reportPath = path.join(runDir, 'render', 'render-report.json');
    await mkdir(path.dirname(outputPath), { recursive: true });
    await writeFile(outputPath, 'existing test output');
    await writeFile(reportPath, 'existing test report');
    const bundle = vi.fn();
    const result = await executeRender(['--run-dir', runDir, '--final'], {
      probeAudioDuration: async () => 2,
      bundle,
    });
    await expect(readFile(outputPath, 'utf8')).resolves.toBe('existing test output');
    await expect(readFile(reportPath, 'utf8')).resolves.toBe('existing test report');
    expect(bundle).not.toHaveBeenCalled();
    expect(result).toMatchObject({ exitCode: 3 });
    expect(result.message).toMatch(/stickers\/pc\.png/i);
  });

  it('returns validation exit code 2 for a missing cue before invoking the renderer', async () => {
    const runDir = await createRun('CLEARED', 'not-in-timings');
    const bundle = vi.fn();
    const result = await executeRender(['--run-dir', runDir, '--draft'], {
      probeAudioDuration: async () => 2,
      bundle,
    });
    expect(bundle).not.toHaveBeenCalled();
    expect(result.exitCode).toBe(2);
    expect(result.message).toMatch(/04-pack\/scenes\.json.*scene s1.*not-in-timings/i);
  });

  it('removes a stale report after validation succeeds even when bundling fails', async () => {
    const runDir = await createRun('CLEARED');
    const reportPath = path.join(runDir, 'render', 'render-report.json');
    await mkdir(path.dirname(reportPath), { recursive: true });
    await writeFile(reportPath, 'stale report');
    const bundle = vi.fn(async () => { throw new Error('mock bundle failure'); });
    const result = await executeRender(['--run-dir', runDir, '--draft'], {
      probeAudioDuration: async () => 2,
      bundle,
    });
    expect(result.exitCode).toBe(1);
    expect(result.message).toMatch(/mock bundle failure/);
    await expect(stat(reportPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('stages scene assets, audio, and font support files in a direct staging call', async () => {
    const runDir = await createRun('CLEARED');
    const loaded = await loadRunFolder(runDir, 'draft', { probeAudioDuration: async () => 2 });
    const stagingDir = await mkdtemp(path.join(os.tmpdir(), 'business-explainer-stage-'));
    roots.push(stagingDir);
    const staged = await stageRunAssets(loaded, stagingDir);
    expect(staged).toEqual(expect.arrayContaining([
      'assets/stickers/pc.png',
      'voice/voiceover.wav',
      'assets/fonts/BeVietnamPro-Bold.ttf',
      'assets/fonts/OFL.txt',
    ]));
    await expect(readFile(path.join(stagingDir, 'assets', 'stickers', 'pc.png'), 'utf8')).resolves.toBe('test asset');
    await expect(readFile(path.join(stagingDir, 'voice', 'voiceover.wav'), 'utf8')).resolves.toBe('test audio');
    await expect(stat(path.join(stagingDir, 'assets', 'fonts', 'BeVietnamPro-Bold.ttf'))).resolves.toBeDefined();
  });

  it('runs the mocked success path, writes the report, and cleans the temporary staging tree', async () => {
    const runDir = await createRun('CLEARED');
    const reportPath = path.join(runDir, 'render', 'render-report.json');
    await mkdir(path.dirname(reportPath), { recursive: true });
    await writeFile(reportPath, 'stale report');
    let publicDir = '';
    let bundleDir = '';
    const bundle = vi.fn(async (options: { publicDir: string; outDir: string }) => {
      publicDir = options.publicDir;
      bundleDir = options.outDir;
      await expect(readFile(path.join(publicDir, 'assets', 'stickers', 'pc.png'), 'utf8')).resolves.toBe('test asset');
      await expect(readFile(path.join(publicDir, 'voice', 'voiceover.wav'), 'utf8')).resolves.toBe('test audio');
      await expect(stat(reportPath)).rejects.toMatchObject({ code: 'ENOENT' });
      return 'mock-serve-url';
    });
    const selectComposition = vi.fn(async () => ({ id: 'BusinessExplainer' } as never));
    const renderMedia = vi.fn(async (options: { outputLocation: string }) => {
      await mkdir(path.dirname(options.outputLocation), { recursive: true });
      await writeFile(options.outputLocation, 'mock rendered video');
      return {} as never;
    });
    const result = await executeRender(['--run-dir', runDir, '--draft'], {
      probeAudioDuration: async () => 2,
      probeRenderedVideo: async () => ({
        videoCodec: 'h264', audioCodec: 'aac', width: 1920, height: 1080, fps: 30,
        videoDurationSec: 2, audioDurationSec: 2, containerDurationSec: 2,
      }),
      bundle: bundle as unknown as NonNullable<RenderDependencies['bundle']>,
      selectComposition: selectComposition as unknown as NonNullable<RenderDependencies['selectComposition']>,
      renderMedia: renderMedia as unknown as NonNullable<RenderDependencies['renderMedia']>,
    });
    expect(result).toMatchObject({ exitCode: 0, outputPath: path.join(runDir, 'render', 'business-explainer.mp4'), reportPath });
    expect(bundle).toHaveBeenCalledTimes(1);
    expect(selectComposition).toHaveBeenCalledTimes(1);
    expect(renderMedia).toHaveBeenCalledTimes(1);
    await expect(readFile(result.outputPath!, 'utf8')).resolves.toBe('mock rendered video');
    const report = JSON.parse(await readFile(reportPath, 'utf8')) as { outputSizeBytes: number; stagedFiles: string[]; ffprobe: { videoCodec: string | null } };
    expect(report).toMatchObject({ outputSizeBytes: Buffer.byteLength('mock rendered video'), ffprobe: { videoCodec: 'h264' } });
    expect(report.stagedFiles).toEqual(expect.arrayContaining(['assets/stickers/pc.png', 'voice/voiceover.wav']));
    await expect(stat(publicDir)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(stat(bundleDir)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
