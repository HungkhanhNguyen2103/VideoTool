import { copyFile, mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';
import type { LoadedRunFolder } from './run-folder';
import { loadRunFolder } from './run-folder';
import { CliArgumentError, parseRenderArgs, type RenderCliOptions } from './cli';
import { RightsRefusalError } from './rights';
import { buildRenderReport, type FfprobeSummary } from './render-report';
import { ScenesValidationError } from './validation';
import type { BusinessExplainerProps } from './BusinessExplainer';

const MODULE_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(MODULE_DIRECTORY, '../../..');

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
  const startedAt = performance.now();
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
    });
    const renderStartedAt = performance.now();
    recordMemory();
    memoryTimer = setInterval(recordMemory, 500);
    await (dependencies.renderMedia ?? renderMedia)({
      serveUrl,
      composition,
      inputProps,
      codec: 'h264',
      audioCodec: 'aac',
      audioBitrate: '192k',
      crf: 22,
      concurrency: 1,
      outputLocation: outputPath,
    });
    recordMemory();
    clearInterval(memoryTimer);
    memoryTimer = undefined;
    const renderWallMs = Math.round(performance.now() - renderStartedAt);
    const probe = await (dependencies.probeRenderedVideo ?? probeRenderedVideo)(outputPath);
    const file = await stat(outputPath);
    const report = buildRenderReport({
      title: loaded.document.title,
      outputPath,
      durationSec: loaded.audioDurationSec,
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
