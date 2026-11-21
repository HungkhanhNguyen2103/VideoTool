import { copyFile, mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';
import type { RenderMediaOptions } from '@remotion/renderer';
import type { LoadedRunFolder } from './run-folder';
import { loadRunFolder } from './run-folder';
import { CliArgumentError, parseRenderArgs, type RenderCliOptions } from './cli';
import { RightsRefusalError } from './rights';
import { buildRenderReport, type FfprobeSummary } from './render-report';
import { ScenesValidationError } from './validation';
import type { BusinessExplainerProps } from './BusinessExplainer';
import { REMOTION_CHROMIUM_OPTIONS } from '../remotion-options';

const MODULE_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(MODULE_DIRECTORY, '../../..');
const BUSINESS_EXPLAINER_DRAFT_VIDEO_BITRATE = '8M';

type FfprobeStream = {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  duration?: string | number;
};

type FfprobeOutput = {
  streams?: FfprobeStream[];
  format?: { duration?: string | number };
};

export type RenderDependencies = {
  probeAudioDuration?: (audioPath: string) => Promise<number>;
  probeRenderedVideo?: (outputPath: string) => Promise<FfprobeSummary>;
  bundle?: typeof bundle;
  selectComposition?: typeof selectComposition;
  renderMedia?: typeof renderMedia;
  renderMediaOptions?: Partial<Pick<RenderMediaOptions, 'crf' | 'videoBitrate' | 'hardwareAcceleration' | 'logLevel'>>;
  writeLog?: (line: string) => void;
  now?: () => number;
};

function capture(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
    child.once('error', (error) => reject(new Error(`ffprobe failed: ${error.message}`)));
    child.once('close', (code) => {
      if (code === 0) resolve(Buffer.concat(stdout).toString('utf8'));
      else reject(new Error(`ffprobe failed: ${Buffer.concat(stderr).toString('utf8').trim() || `exited with ${code}`}`));
    });
  });
}

function finiteDuration(value: string | number | undefined): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function frameRate(value: string | undefined): number | null {
  if (!value) return null;
  const [numeratorText, denominatorText] = value.split('/');
  const numerator = Number(numeratorText);
  const denominator = denominatorText === undefined ? 1 : Number(denominatorText);
  const result = numerator / denominator;
  return Number.isFinite(result) && result > 0 ? Number(result.toFixed(3)) : null;
}

export async function probeRenderedVideo(outputPath: string, ffprobePath = process.env.FFPROBE_PATH ?? 'ffprobe'): Promise<FfprobeSummary> {
  const raw = await capture(ffprobePath, [
    '-v', 'error',
    '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate,duration',
    '-of', 'json', outputPath,
  ]);
  let parsed: FfprobeOutput;
  try {
    parsed = JSON.parse(raw) as FfprobeOutput;
  } catch {
    throw new Error('ffprobe returned invalid JSON for the rendered video.');
  }
  const streams = parsed.streams ?? [];
  const video = streams.find((stream) => stream.codec_type === 'video');
  const audio = streams.find((stream) => stream.codec_type === 'audio');
  if (!video || !audio) throw new Error('ffprobe did not find both video and audio streams in the rendered MP4.');
  return {
    videoCodec: video.codec_name ?? null,
    audioCodec: audio.codec_name ?? null,
    width: Number.isFinite(video.width) ? video.width! : null,
    height: Number.isFinite(video.height) ? video.height! : null,
    fps: frameRate(video.avg_frame_rate ?? video.r_frame_rate),
    videoDurationSec: finiteDuration(video.duration) ?? finiteDuration(parsed.format?.duration),
    audioDurationSec: finiteDuration(audio.duration) ?? finiteDuration(parsed.format?.duration),
    containerDurationSec: finiteDuration(parsed.format?.duration),
  };
}

async function copyToPublic(sourcePath: string, publicDir: string, relativePath: string): Promise<void> {
  const destination = path.resolve(publicDir, ...relativePath.split('/'));
  const relative = path.relative(publicDir, destination);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`Staged file path must remain inside the temporary public folder: ${relativePath}`);
  }
  await mkdir(path.dirname(destination), { recursive: true });
  await copyFile(sourcePath, destination);
}

export async function stageRunAssets(loaded: LoadedRunFolder, publicDir: string): Promise<string[]> {
  const staged: string[] = [];
  for (const [assetPath, absolutePath] of loaded.absoluteAssets) {
    const publicPath = `assets/${assetPath}`;
    await copyToPublic(absolutePath, publicDir, publicPath);
    staged.push(publicPath);
  }
  await copyToPublic(loaded.audioPath, publicDir, loaded.audioPathRelative);
  staged.push(loaded.audioPathRelative);

  const fontFolder = path.join(REPO_ROOT, 'src', 'remotion', 'style-spike', 'assets', 'fonts');
  for (const supportFile of ['BeVietnamPro-Bold.ttf', 'OFL.txt']) {
    const publicPath = `assets/fonts/${supportFile}`;
    const sourcePath = path.join(fontFolder, supportFile);
    try {
      await stat(sourcePath);
    } catch (error) {
      throw new Error(`Required font support file is missing: ${sourcePath} (${error instanceof Error ? error.message : String(error)})`);
    }
    await copyToPublic(sourcePath, publicDir, publicPath);
    staged.push(publicPath);
  }
  return staged;
}

/** May khong tai duoc trinh duyet cua Remotion (mang chan): dung Chrome co san qua REMOTION_BROWSER_EXECUTABLE. */
function browserExecutableOption(): { browserExecutable?: string } {
  const executable = process.env.REMOTION_BROWSER_EXECUTABLE?.trim();
  return executable ? { browserExecutable: executable } : {};
}

function getOutputPath(options: RenderCliOptions, runDir: string): string {
  return options.outPath
    ? path.resolve(options.outPath)
    : path.join(runDir, 'render', 'business-explainer.mp4');
}

function memorySnapshot(): { nodeRssBytes: number; systemUsedBytes: number } {
  return {
    nodeRssBytes: process.memoryUsage().rss,
    systemUsedBytes: os.totalmem() - os.freemem(),
  };
}

function megabytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(2);
}

function videoEncoderFromFfmpegArgs(args: ReadonlyArray<string>): string | null {
  let encoder: string | null = null;
  for (let index = 0; index < args.length - 1; index += 1) {
    if (args[index] === '-c:v' || args[index] === '-codec:v' || args[index] === '-vcodec') {
      encoder = args[index + 1] ?? null;
    }
  }
  return encoder;
}

function errorResult(error: unknown): { exitCode: 1 | 2 | 3; message: string } {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof RightsRefusalError) return { exitCode: 3, message };
  if (error instanceof ScenesValidationError || error instanceof CliArgumentError) return { exitCode: 2, message };
  return { exitCode: 1, message };
}

export async function executeRender(args: ReadonlyArray<string>, dependencies: RenderDependencies = {}): Promise<{
  exitCode: 0 | 1 | 2 | 3;
  message: string;
  reportPath?: string;
  outputPath?: string;
  stagedFiles?: string[];
}> {
  let temporaryRoot: string | undefined;
  let memoryTimer: NodeJS.Timeout | undefined;
  let progressTimer: NodeJS.Timeout | undefined;
  const startedAt = performance.now();
  const now = dependencies.now ?? (() => performance.now());
  const writeLog = dependencies.writeLog ?? ((line: string) => process.stdout.write(`${line}\n`));
  let peakNodeRssBytes = process.memoryUsage().rss;
  let peakSystemUsedBytes = os.totalmem() - os.freemem();
  const recordMemory = () => {
    const snapshot = memorySnapshot();
    peakNodeRssBytes = Math.max(peakNodeRssBytes, snapshot.nodeRssBytes);
    peakSystemUsedBytes = Math.max(peakSystemUsedBytes, snapshot.systemUsedBytes);
  };
  try {
    const options = parseRenderArgs(args);
    const loaded = await loadRunFolder(options.runDir, options.mode, {
      ...(dependencies.probeAudioDuration ? { probeAudioDuration: dependencies.probeAudioDuration } : {}),
    });
    const outputPath = getOutputPath(options, loaded.runDir);
    const reportPath = path.join(loaded.runDir, 'render', 'render-report.json');
    await mkdir(path.dirname(outputPath), { recursive: true });
    await mkdir(path.dirname(reportPath), { recursive: true });
    await rm(reportPath, { force: true });
    temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'business-explainer-render-'));
    const bundleDir = path.join(temporaryRoot, 'bundle');
    const publicDir = path.join(temporaryRoot, 'public');
    const stagedFiles = await stageRunAssets(loaded, publicDir);
    const serveUrl = await (dependencies.bundle ?? bundle)({
      entryPoint: path.join(MODULE_DIRECTORY, 'index.tsx'),
      outDir: bundleDir,
      publicDir,
      rootDir: REPO_ROOT,
    });
    const inputProps: BusinessExplainerProps = {
      document: loaded.document,
      wordTimings: loaded.wordTimings,
      audioPath: loaded.audioPathRelative,
      audioDurationSec: loaded.audioDurationSec,
      resolvedScenes: loaded.resolvedScenes,
      draft: options.mode === 'draft',
    };
    const composition = await (dependencies.selectComposition ?? selectComposition)({
      serveUrl,
      id: 'BusinessExplainer',
      inputProps,
      logLevel: 'error',
      chromiumOptions: REMOTION_CHROMIUM_OPTIONS,
      ...browserExecutableOption(),
    });

    const totalCompositionFrames = composition.durationInFrames;
    let frameCount = totalCompositionFrames;
    let frameRange: [number, number] | undefined;
    let effectiveDurationSec = loaded.audioDurationSec;
    if (options.maxSeconds !== undefined) {
      frameCount = Math.min(
        totalCompositionFrames,
        Math.floor((options.maxSeconds * composition.fps) + 1e-8),
      );
      if (frameCount < 1) {
        throw new CliArgumentError(`--max-seconds is shorter than one frame at ${composition.fps} fps.`);
      }
      frameRange = [0, frameCount - 1];
      effectiveDurationSec = Math.min(loaded.audioDurationSec, frameCount / composition.fps);
    }

    const modeEncodingOptions: Pick<RenderMediaOptions, 'crf' | 'videoBitrate'> = options.mode === 'draft'
      ? { videoBitrate: BUSINESS_EXPLAINER_DRAFT_VIDEO_BITRATE }
      : { crf: 22 };
    const observedVideoEncoders = new Set<string>();
    const observeFfmpegArgs: NonNullable<RenderMediaOptions['ffmpegOverride']> = ({ args }) => {
      const encoder = videoEncoderFromFfmpegArgs(args);
      if (encoder && encoder.toLowerCase() !== 'copy') observedVideoEncoders.add(encoder);
      return args;
    };
    const renderMediaOptions: RenderMediaOptions = {
      serveUrl,
      composition,
      inputProps,
      codec: 'h264',
      audioCodec: 'aac',
      audioBitrate: '192k',
      ...modeEncodingOptions,
      ...(frameRange ? { frameRange } : {}),
      ...(options.concurrency === undefined ? {} : { concurrency: options.concurrency }),
      outputLocation: outputPath,
      chromiumOptions: REMOTION_CHROMIUM_OPTIONS,
      ...browserExecutableOption(),
      hardwareAcceleration: 'if-possible',
      ...dependencies.renderMediaOptions,
      ffmpegOverride: observeFfmpegArgs,
    };
    const concurrencySetting = options.concurrency === undefined ? 'default' : String(options.concurrency);
    const frameRangeSetting = frameRange ? `${frameRange[0]}-${frameRange[1]}` : 'full';
    const hardwareAcceleration = renderMediaOptions.hardwareAcceleration ?? 'if-possible';
    const crf = renderMediaOptions.crf;
    const videoBitrate = renderMediaOptions.videoBitrate;
    const encoderPolicy = options.mode === 'draft'
      ? 'NVENC preferred; software fallback allowed.'
      : 'CRF disables hardware acceleration in Remotion.';
    writeLog(`Render settings: gl=${REMOTION_CHROMIUM_OPTIONS.gl}, concurrency=${concurrencySetting}, hardwareAcceleration=${hardwareAcceleration}, scale=1, frameRange=${frameRangeSetting}.`);
    writeLog(`Encoder policy: mode=${options.mode}, videoBitrate=${videoBitrate ?? 'none'}, crf=${crf ?? 'none'}, hardwareAcceleration=${hardwareAcceleration}; ${encoderPolicy}`);
    writeLog('Peak RSS metric: Node process RSS sampled every 500 ms; Chromium and FFmpeg child-process RSS is excluded.');

    const renderStartedAt = performance.now();
    recordMemory();
    memoryTimer = setInterval(recordMemory, 500);
    const progressStartedAt = now();
    let lastProgressLogAt = progressStartedAt;
    let lastProgressBucket = -1;
    let latestProgress = 0;
    let latestRenderedFrames = 0;
    const logProgress = (): void => {
      recordMemory();
      const currentTime = now();
      const elapsedSeconds = Math.max(0, (currentTime - progressStartedAt) / 1000);
      const percent = Math.max(0, Math.min(100, latestProgress * 100));
      const bucket = Math.floor(percent / 5);
      const heartbeatDue = currentTime - lastProgressLogAt >= 30_000;
      if (bucket <= lastProgressBucket && !heartbeatDue) return;

      const framesPerSecond = elapsedSeconds > 0 ? latestRenderedFrames / elapsedSeconds : 0;
      const etaSeconds = latestProgress > 0
        ? elapsedSeconds * ((1 - latestProgress) / latestProgress)
        : null;
      const eta = etaSeconds === null || !Number.isFinite(etaSeconds) ? 'unknown' : `${etaSeconds.toFixed(2)}s`;
      writeLog(`Progress ${percent.toFixed(1)}% (${latestRenderedFrames}/${frameCount} frames; elapsed ${elapsedSeconds.toFixed(2)}s; ${framesPerSecond.toFixed(2)} frames/s; ETA ${eta}; peak Node RSS ${megabytes(peakNodeRssBytes)} MB).`);
      lastProgressBucket = Math.max(lastProgressBucket, bucket);
      lastProgressLogAt = currentTime;
    };
    renderMediaOptions.onProgress = (progress) => {
      const renderedFrames = Number.isFinite(progress.renderedFrames) ? Math.max(0, progress.renderedFrames) : 0;
      latestRenderedFrames = Math.min(frameCount, Math.max(latestRenderedFrames, renderedFrames));
      latestProgress = Number.isFinite(progress.progress)
        ? Math.max(0, Math.min(1, progress.progress))
        : latestRenderedFrames / frameCount;
      logProgress();
    };
    progressTimer = setInterval(logProgress, 1000);
    try {
      await (dependencies.renderMedia ?? renderMedia)(renderMediaOptions);
    } catch (renderError) {
      const attemptedEncoders = [...observedVideoEncoders];
      if (attemptedEncoders.length === 0) {
        writeLog('Encoder attempted: UNKNOWN (Remotion did not expose a video encoder argument through ffmpegOverride before the render failed).');
      } else {
        writeLog('Encoder attempted: ' + attemptedEncoders.join(', '));
      }
      throw renderError;
    }
    const usedEncoders = [...observedVideoEncoders];
    if (usedEncoders.length === 0) {
      writeLog('Encoder used: UNKNOWN (Remotion did not expose a video encoder argument through ffmpegOverride).');
    } else {
      writeLog(`Encoder used: ${usedEncoders.join(', ')}`);
    }
    if (options.mode === 'draft' && usedEncoders.includes('libx264') && !usedEncoders.includes('h264_nvenc')) {
      writeLog('Draft software fallback: Remotion selected libx264 because h264_nvenc was unavailable to its encoder probe.');
    }
    recordMemory();
    clearInterval(memoryTimer);
    memoryTimer = undefined;
    clearInterval(progressTimer);
    progressTimer = undefined;
    const renderWallMs = Math.round(performance.now() - renderStartedAt);
    const probe = await (dependencies.probeRenderedVideo ?? probeRenderedVideo)(outputPath);
    const file = await stat(outputPath);
    const report = buildRenderReport({
      title: loaded.document.title,
      outputPath,
      durationSec: effectiveDurationSec,
      cues: loaded.cues,
      wallClockMs: Math.round(performance.now() - startedAt),
      renderWallMs,
      peakNodeRssBytes,
      peakSystemUsedBytes,
      ffprobe: probe,
    });
    await writeFile(reportPath, `${JSON.stringify({ ...report, outputSizeBytes: file.size, stagedFiles }, null, 2)}\n`, 'utf8');
    return {
      exitCode: 0,
      message: `Rendered ${outputPath}; report ${reportPath}`,
      reportPath,
      outputPath,
      stagedFiles,
    };
  } catch (error) {
    return { ...errorResult(error) };
  } finally {
    if (memoryTimer) clearInterval(memoryTimer);
    if (progressTimer) clearInterval(progressTimer);
    if (temporaryRoot) await rm(temporaryRoot, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const result = await executeRender(process.argv.slice(2));
  const stream = result.exitCode === 0 ? process.stdout : process.stderr;
  stream.write(`${result.message}\n`);
  process.exitCode = result.exitCode;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
