import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RenderMediaOptions } from '@remotion/renderer';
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

  it('uses Remotion default concurrency and the full frame range when no performance flags are set', async () => {
    const runDir = await createRun('CLEARED');
    let renderedOptions: RenderMediaOptions | undefined;
    const renderMedia = vi.fn(async (options: RenderMediaOptions) => {
      renderedOptions = options;
      await mkdir(path.dirname(options.outputLocation!), { recursive: true });
      await writeFile(options.outputLocation!, 'default mock video');
      return {} as never;
    });
    const result = await executeRender(['--run-dir', runDir, '--draft'], {
      probeAudioDuration: async () => 2,
      probeRenderedVideo: async () => ({
        videoCodec: 'h264', audioCodec: 'aac', width: 1920, height: 1080, fps: 30,
        videoDurationSec: 2, audioDurationSec: 2, containerDurationSec: 2,
      }),
      bundle: async () => 'mock-serve-url',
      selectComposition: async () => ({
        id: 'BusinessExplainer', width: 1920, height: 1080, fps: 30, durationInFrames: 60,
      } as never),
      renderMedia: renderMedia as unknown as NonNullable<RenderDependencies['renderMedia']>,
      writeLog: () => undefined,
    });

    expect(result.exitCode).toBe(0);
    expect(renderedOptions).not.toHaveProperty('concurrency');
    expect(renderedOptions).not.toHaveProperty('frameRange');
  });

  it('clears progress timers and stops heartbeat logs after renderMedia rejects', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const runDir = await createRun('CLEARED');
      const logs: string[] = [];
      let nowMs = 0;
      const renderMedia = vi.fn(async (renderOptions: RenderMediaOptions) => {
        renderOptions.ffmpegOverride?.({ type: 'pre-stitcher', args: ['-c:v', 'h264_nvenc'] });
        nowMs = 30_000;
        await vi.advanceTimersByTimeAsync(1_000);
        throw new Error('mock render rejection');
      });
      const result = await executeRender(['--run-dir', runDir, '--draft'], {
        probeAudioDuration: async () => 2,
        bundle: async () => 'mock-serve-url',
        selectComposition: async () => ({
          id: 'BusinessExplainer', width: 1920, height: 1080, fps: 30, durationInFrames: 60,
        } as never),
        renderMedia: renderMedia as unknown as NonNullable<RenderDependencies['renderMedia']>,
        writeLog: (line: string) => logs.push(line),
        now: () => nowMs,
      });

      expect(result).toMatchObject({ exitCode: 1, message: 'mock render rejection' });
      expect(logs).toContain('Encoder attempted: h264_nvenc');
      expect(vi.getTimerCount()).toBe(0);
      const logCountAfterFailure = logs.length;
      nowMs += 30_000;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(logs).toHaveLength(logCountAfterFailure);
    } finally {
      vi.useRealTimers();
    }
  });

  it('returns validation exit code 2 when the draft limit is shorter than one frame', async () => {
    const runDir = await createRun('CLEARED');
    const renderMedia = vi.fn();
    const result = await executeRender([
      '--run-dir', runDir, '--draft', '--max-seconds', '0.01',
    ], {
      probeAudioDuration: async () => 2,
      bundle: async () => 'mock-serve-url',
      selectComposition: async () => ({
        id: 'BusinessExplainer', width: 1920, height: 1080, fps: 30, durationInFrames: 60,
      } as never),
      renderMedia: renderMedia as unknown as NonNullable<RenderDependencies['renderMedia']>,
      writeLog: () => undefined,
    });

    expect(result.exitCode).toBe(2);
    expect(result.message).toBe('--max-seconds is shorter than one frame at 30 fps.');
    expect(renderMedia).not.toHaveBeenCalled();
  });

  it('uses the draft bitrate without CRF and logs the draft encoder policy', async () => {
    const runDir = await createRun('CLEARED');
    const logs: string[] = [];
    let renderedOptions: RenderMediaOptions | undefined;
    const renderMedia = vi.fn(async (options: RenderMediaOptions) => {
      renderedOptions = options;
      await mkdir(path.dirname(options.outputLocation!), { recursive: true });
      await writeFile(options.outputLocation!, 'draft bitrate mock video');
      return {} as never;
    });
    const result = await executeRender(['--run-dir', runDir, '--draft'], {
      probeAudioDuration: async () => 2,
      probeRenderedVideo: async () => ({
        videoCodec: 'h264', audioCodec: 'aac', width: 1920, height: 1080, fps: 30,
        videoDurationSec: 2, audioDurationSec: 2, containerDurationSec: 2,
      }),
      bundle: async () => 'mock-serve-url',
      selectComposition: async () => ({
        id: 'BusinessExplainer', width: 1920, height: 1080, fps: 30, durationInFrames: 60,
      } as never),
      renderMedia: renderMedia as unknown as NonNullable<RenderDependencies['renderMedia']>,
      writeLog: (line: string) => logs.push(line),
    });

    expect(result.exitCode).toBe(0);
    expect(renderedOptions).toMatchObject({ videoBitrate: '8M', hardwareAcceleration: 'if-possible' });
    expect(renderedOptions).not.toHaveProperty('crf');
    expect(logs.some((line) => line.includes('Encoder policy: mode=draft')
      && line.includes('videoBitrate=8M') && line.includes('NVENC preferred'))).toBe(true);
    expect(logs.some((line) => line.startsWith('Encoder used: UNKNOWN (') && line.endsWith(').'))).toBe(true);
  });

  it('keeps CRF 22 without video bitrate for final mode', async () => {
    const runDir = await createRun('CLEARED');
    const logs: string[] = [];
    let renderedOptions: RenderMediaOptions | undefined;
    const renderMedia = vi.fn(async (options: RenderMediaOptions) => {
      renderedOptions = options;
      await mkdir(path.dirname(options.outputLocation!), { recursive: true });
      await writeFile(options.outputLocation!, 'final crf mock video');
      return {} as never;
    });
    const result = await executeRender(['--run-dir', runDir, '--final'], {
      probeAudioDuration: async () => 2,
      probeRenderedVideo: async () => ({
        videoCodec: 'h264', audioCodec: 'aac', width: 1920, height: 1080, fps: 30,
        videoDurationSec: 2, audioDurationSec: 2, containerDurationSec: 2,
      }),
      bundle: async () => 'mock-serve-url',
      selectComposition: async () => ({
        id: 'BusinessExplainer', width: 1920, height: 1080, fps: 30, durationInFrames: 60,
      } as never),
      renderMedia: renderMedia as unknown as NonNullable<RenderDependencies['renderMedia']>,
      writeLog: (line: string) => logs.push(line),
    });

    expect(result.exitCode).toBe(0);
    expect(renderedOptions).toMatchObject({ crf: 22, hardwareAcceleration: 'if-possible' });
    expect(renderedOptions).not.toHaveProperty('videoBitrate');
    expect(logs.some((line) => line.includes('Encoder policy: mode=final')
      && line.includes('crf=22') && line.includes('CRF disables hardware acceleration'))).toBe(true);
  });

  it('logs the actual FFmpeg encoder from a pure pass-through observer', async () => {
    const runDir = await createRun('CLEARED');
    const logs: string[] = [];
    const encodedArgs = ['-c:v', 'h264_nvenc'];
    const muxArgs = ['-c:v', 'copy'];
    const renderMedia = vi.fn(async (options: RenderMediaOptions) => {
      expect(options.ffmpegOverride).toBeDefined();
      expect(options.ffmpegOverride!({ type: 'pre-stitcher', args: encodedArgs })).toBe(encodedArgs);
      expect(options.ffmpegOverride!({ type: 'stitcher', args: muxArgs })).toBe(muxArgs);
      await mkdir(path.dirname(options.outputLocation!), { recursive: true });
      await writeFile(options.outputLocation!, 'encoder observer mock video');
      return {} as never;
    });
    const result = await executeRender(['--run-dir', runDir, '--draft'], {
      probeAudioDuration: async () => 2,
      probeRenderedVideo: async () => ({
        videoCodec: 'h264', audioCodec: 'aac', width: 1920, height: 1080, fps: 30,
        videoDurationSec: 2, audioDurationSec: 2, containerDurationSec: 2,
      }),
      bundle: async () => 'mock-serve-url',
      selectComposition: async () => ({
        id: 'BusinessExplainer', width: 1920, height: 1080, fps: 30, durationInFrames: 60,
      } as never),
      renderMedia: renderMedia as unknown as NonNullable<RenderDependencies['renderMedia']>,
      writeLog: (line: string) => logs.push(line),
    });

    expect(result.exitCode).toBe(0);
    expect(logs).toContain('Encoder used: h264_nvenc');
    expect(logs.some((line) => line.includes('Draft software fallback'))).toBe(false);
  });

  it('selects the last video encoder option when FFmpeg args contain multiple codec options', async () => {
    const runDir = await createRun('CLEARED');
    const logs: string[] = [];
    const encodedArgs = ['-vcodec', 'png', '-c:v', 'h264_nvenc'];
    const renderMedia = vi.fn(async (options: RenderMediaOptions) => {
      expect(options.ffmpegOverride?.({ type: 'pre-stitcher', args: encodedArgs })).toBe(encodedArgs);
      await mkdir(path.dirname(options.outputLocation!), { recursive: true });
      await writeFile(options.outputLocation!, 'multiple encoder options mock video');
      return {} as never;
    });
    const result = await executeRender(['--run-dir', runDir, '--draft'], {
      probeAudioDuration: async () => 2,
      probeRenderedVideo: async () => ({
        videoCodec: 'h264', audioCodec: 'aac', width: 1920, height: 1080, fps: 30,
        videoDurationSec: 2, audioDurationSec: 2, containerDurationSec: 2,
      }),
      bundle: async () => 'mock-serve-url',
      selectComposition: async () => ({
        id: 'BusinessExplainer', width: 1920, height: 1080, fps: 30, durationInFrames: 60,
      } as never),
      renderMedia: renderMedia as unknown as NonNullable<RenderDependencies['renderMedia']>,
      writeLog: (line: string) => logs.push(line),
    });

    expect(result.exitCode).toBe(0);
    expect(logs).toContain('Encoder used: h264_nvenc');
    expect(logs).not.toContain('Encoder used: png');
  });

  it('reports the software fallback when Remotion selects libx264 for draft', async () => {
    const runDir = await createRun('CLEARED');
    const logs: string[] = [];
    const encoderArgs = ['-c:v', 'libx264'];
    const renderMedia = vi.fn(async (options: RenderMediaOptions) => {
      expect(options.ffmpegOverride?.({ type: 'stitcher', args: encoderArgs })).toBe(encoderArgs);
      await mkdir(path.dirname(options.outputLocation!), { recursive: true });
      await writeFile(options.outputLocation!, 'software fallback mock video');
      return {} as never;
    });
    const result = await executeRender(['--run-dir', runDir, '--draft'], {
      probeAudioDuration: async () => 2,
      probeRenderedVideo: async () => ({
        videoCodec: 'h264', audioCodec: 'aac', width: 1920, height: 1080, fps: 30,
        videoDurationSec: 2, audioDurationSec: 2, containerDurationSec: 2,
      }),
      bundle: async () => 'mock-serve-url',
      selectComposition: async () => ({
        id: 'BusinessExplainer', width: 1920, height: 1080, fps: 30, durationInFrames: 60,
      } as never),
      renderMedia: renderMedia as unknown as NonNullable<RenderDependencies['renderMedia']>,
      writeLog: (line: string) => logs.push(line),
    });

    expect(result.exitCode).toBe(0);
    expect(logs).toContain('Encoder used: libx264');
    expect(logs).toContain('Draft software fallback: Remotion selected libx264 because h264_nvenc was unavailable to its encoder probe.');
  });

  it('bounds draft video and audio frames, passes GPU options, and logs progress from renderMedia', async () => {
    const runDir = await createRun('CLEARED');
    const logs: string[] = [];
    let selectedOptions: { chromiumOptions?: { gl?: string } } | undefined;
    let renderedOptions: RenderMediaOptions | undefined;
    const selectComposition = vi.fn(async (options: { chromiumOptions?: { gl?: string } }) => {
      selectedOptions = options;
      return { id: 'BusinessExplainer', width: 1920, height: 1080, fps: 30, durationInFrames: 60 } as never;
    });
    const renderMedia = vi.fn(async (options: RenderMediaOptions) => {
      renderedOptions = options;
      for (let tick = 0; tick < 20; tick += 1) {
        const bucketProgress = 0.001 + (tick * 0.05);
        for (const progress of [bucketProgress, bucketProgress + 0.02]) {
          const renderedFrames = Math.ceil(30 * progress);
          options.onProgress?.({
            progress,
            renderedFrames,
            encodedFrames: renderedFrames,
            encodedDoneIn: 0,
            renderedDoneIn: 0,
            renderEstimatedTime: 0,
            stitchStage: 'encoding',
          });
        }
      }
      await mkdir(path.dirname(options.outputLocation!), { recursive: true });
      await writeFile(options.outputLocation!, 'bounded mock video');
      return {} as never;
    });
    const result = await executeRender([
      '--run-dir', runDir, '--draft', '--max-seconds', '1', '--concurrency', '3',
    ], {
      probeAudioDuration: async () => 2,
      probeRenderedVideo: async () => ({
        videoCodec: 'h264', audioCodec: 'aac', width: 1920, height: 1080, fps: 30,
        videoDurationSec: 1, audioDurationSec: 1, containerDurationSec: 1,
      }),
      bundle: async () => 'mock-serve-url',
      selectComposition: selectComposition as unknown as NonNullable<RenderDependencies['selectComposition']>,
      renderMedia: renderMedia as unknown as NonNullable<RenderDependencies['renderMedia']>,
      writeLog: (line: string) => logs.push(line),
    });

    expect(result).toMatchObject({ exitCode: 0 });
    expect(selectedOptions).toMatchObject({ chromiumOptions: { gl: 'angle' } });
    expect(renderedOptions).toMatchObject({
      frameRange: [0, 29],
      concurrency: 3,
      videoBitrate: '8M',
      hardwareAcceleration: 'if-possible',
      chromiumOptions: { gl: 'angle' },
    });
    expect(logs.some((line) => line.includes('Render settings: gl=angle')
      && line.includes('concurrency=3') && line.includes('frameRange=0-29'))).toBe(true);
    expect(logs.some((line) => /Progress 5\.1%.*2\/30 frames.*elapsed .*frames\/s.*ETA .*peak Node RSS/.test(line))).toBe(true);
    const progressLogs = logs.filter((line) => line.startsWith('Progress '));
    const progressBuckets = progressLogs.map((line) => Math.floor(Number(line.match(/^Progress ([\d.]+)%/)?.[1]) / 5));
    expect(progressLogs).toHaveLength(20);
    expect(new Set(progressBuckets).size).toBe(progressLogs.length);
    expect(progressBuckets).toEqual(Array.from({ length: 20 }, (_, index) => index));
    const report = JSON.parse(await readFile(result.reportPath!, 'utf8')) as { durationSec: number };
    expect(report.durationSec).toBe(1);
  });

  it('emits a 30-second heartbeat if renderMedia never calls onProgress', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const runDir = await createRun('CLEARED');
      const logs: string[] = [];
      let nowMs = 0;
      const renderMedia = vi.fn(async (options: RenderMediaOptions) => {
        nowMs = 30_000;
        await vi.advanceTimersByTimeAsync(1_000);
        await mkdir(path.dirname(options.outputLocation!), { recursive: true });
        await writeFile(options.outputLocation!, 'heartbeat mock video');
        return {} as never;
      });
      const result = await executeRender(['--run-dir', runDir, '--draft'], {
        probeAudioDuration: async () => 2,
        probeRenderedVideo: async () => ({
          videoCodec: 'h264', audioCodec: 'aac', width: 1920, height: 1080, fps: 30,
          videoDurationSec: 2, audioDurationSec: 2, containerDurationSec: 2,
        }),
        bundle: async () => 'mock-serve-url',
        selectComposition: async () => ({
          id: 'BusinessExplainer', width: 1920, height: 1080, fps: 30, durationInFrames: 60,
        } as never),
        renderMedia: renderMedia as unknown as NonNullable<RenderDependencies['renderMedia']>,
        writeLog: (line: string) => logs.push(line),
        now: () => nowMs,
      });

      expect(result.exitCode).toBe(0);
      expect(renderMedia.mock.calls[0]?.[0].onProgress).toBeDefined();
      expect(logs.some((line) => /Progress 0\.0%.*0\/60 frames.*elapsed 30\.00s.*ETA unknown.*peak Node RSS/.test(line))).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
