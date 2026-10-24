import { spawn } from 'node:child_process';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { validateSceneAssetsAndRights } from './rights';
import { parseScenesDocument, parseWordTimingsFile, ScenesValidationError, validateScenesDocument } from './validation';
import type { CueReportEntry, ResolvedScene } from './validation';
import type { ScenesDocument } from './schema';

type FfprobeJson = {
  format?: { duration?: string | number };
  streams?: Array<{ codec_type?: string; duration?: string | number }>;
};

export type LoadedRunFolder = {
  runDir: string;
  scenesFile: string;
  audioPath: string;
  timingsPath: string;
  audioPathRelative: string;
  document: ScenesDocument;
  wordTimings: ReturnType<typeof parseWordTimingsFile>['wordTimings'];
  audioDurationSec: number;
  resolvedScenes: ResolvedScene[];
  cues: CueReportEntry[];
  assetPaths: string[];
  absoluteAssets: Map<string, string>;
  rights: Awaited<ReturnType<typeof validateSceneAssetsAndRights>>['rights'];
};

export type LoadRunOptions = {
  probeAudioDuration?: (audioPath: string) => Promise<number>;
};

async function capture(command: string, args: string[]): Promise<string> {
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

export async function probeAudioDuration(audioPath: string, ffprobePath = process.env.FFPROBE_PATH ?? 'ffprobe'): Promise<number> {
  const raw = await capture(ffprobePath, [
    '-v', 'error', '-show_entries', 'format=duration:stream=codec_type,duration', '-of', 'json', audioPath,
  ]);
  let parsed: FfprobeJson;
  try {
    parsed = JSON.parse(raw) as FfprobeJson;
  } catch {
    throw new Error('ffprobe returned invalid JSON while reading audio duration.');
  }
  const audioStream = parsed.streams?.find((stream) => stream.codec_type === 'audio');
  const duration = Number(audioStream?.duration ?? parsed.format?.duration);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('ffprobe returned an invalid audio duration.');
  return duration;
}

async function resolveRunFile(runDir: string, relativePath: string, scenesFile: string, field: string): Promise<string> {
  if (!relativePath || path.isAbsolute(relativePath) || relativePath.includes('\\')
    || relativePath.split('/').some((part) => part === '' || part === '.' || part === '..')) {
    throw new ScenesValidationError([`${scenesFile}: field ${field}: path must be a relative file inside the run folder.`]);
  }
  const runRoot = await realpath(runDir);
  const target = path.resolve(runRoot, ...relativePath.split('/'));
  const lexicalRelative = path.relative(runRoot, target);
  if (!lexicalRelative || lexicalRelative === '..' || lexicalRelative.startsWith(`..${path.sep}`) || path.isAbsolute(lexicalRelative)) {
    throw new ScenesValidationError([`${scenesFile}: field ${field}: path must remain inside the run folder.`]);
  }
  try {
    const actual = await realpath(target);
    const actualRelative = path.relative(runRoot, actual);
    if (!actualRelative || actualRelative === '..' || actualRelative.startsWith(`..${path.sep}`) || path.isAbsolute(actualRelative)) {
      throw new Error('resolves outside the run folder');
    }
    if (!(await stat(actual)).isFile()) throw new Error('is not a file');
    return actual;
  } catch (error) {
    throw new ScenesValidationError([`${scenesFile}: field ${field}: cannot read ${relativePath}: ${error instanceof Error ? error.message : String(error)}.`]);
  }
}

async function readJson(filePath: string, relativePath: string): Promise<unknown> {
  let raw: string;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch (error) {
    throw new ScenesValidationError([`${relativePath}: cannot read file: ${error instanceof Error ? error.message : String(error)}`]);
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch (error) {
    throw new ScenesValidationError([`${relativePath}: invalid JSON: ${error instanceof Error ? error.message : String(error)}`]);
  }
}

export async function loadRunFolder(
  inputRunDir: string,
  mode: 'draft' | 'final',
  options: LoadRunOptions = {},
): Promise<LoadedRunFolder> {
  const runDir = path.resolve(inputRunDir);
  let runRoot: string;
  try {
    runRoot = await realpath(runDir);
  } catch (error) {
    throw new ScenesValidationError([`run folder ${runDir}: cannot access directory: ${error instanceof Error ? error.message : String(error)}`]);
  }
  const scenesFile = '04-pack/scenes.json';
  const scenesPath = await resolveRunFile(runRoot, scenesFile, scenesFile, 'scenes.json');
  const rawDocument = await readJson(scenesPath, scenesFile);
  const document = parseScenesDocument(rawDocument, scenesFile);

  const audioPath = await resolveRunFile(runRoot, document.inputs.audio, scenesFile, 'inputs.audio');
  const timingsPath = await resolveRunFile(runRoot, document.inputs.wordTimings, scenesFile, 'inputs.wordTimings');
  const rawTimings = await readJson(timingsPath, document.inputs.wordTimings);
  const timingDocument = parseWordTimingsFile(rawTimings, document.inputs.wordTimings);
  const durationSec = await (options.probeAudioDuration ?? probeAudioDuration)(audioPath);
  const validated = validateScenesDocument(rawDocument, {
    file: scenesFile,
    wordTimings: timingDocument.wordTimings,
    audioDurationSec: durationSec,
  });
  const assets = await validateSceneAssetsAndRights(runRoot, validated.document, scenesFile, mode);
  return {
    runDir: runRoot,
    scenesFile,
    audioPath,
    timingsPath,
    audioPathRelative: validated.document.inputs.audio,
    document: validated.document,
    wordTimings: timingDocument.wordTimings,
    audioDurationSec: durationSec,
    resolvedScenes: validated.resolvedScenes,
    cues: validated.cues,
    assetPaths: assets.assetPaths,
    absoluteAssets: assets.absoluteAssets,
    rights: assets.rights,
  };
}
