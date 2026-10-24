import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  buildVoiceExportArtifact,
  getVoiceExportSources,
  VoiceExportRefusalError,
  writeVoiceExportArtifact,
  type VoiceExportSummary,
} from './voice-export';

const DEFAULT_API_BASE = 'http://127.0.0.1:3000';
const API_REQUEST_TIMEOUT_MS = 60_000;

export type ExportRunVoiceOptions = {
  projectId: string;
  runDir: string;
  apiBase?: string;
  fetchImpl?: typeof fetch;
  onStep?: (message: string) => void;
};

export type ExportRunVoiceResult = VoiceExportSummary & { outputPaths: string[] };
type TimedResponse = { response: Response; pathname: string; signal: AbortSignal };

function absoluteApiBase(value: string | undefined): string {
  const raw = (value ?? DEFAULT_API_BASE).replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new VoiceExportRefusalError('API base must be an absolute HTTP(S) URL.');
  }
  if (raw.includes('?') || raw.includes('#')) {
    throw new VoiceExportRefusalError('API base must not include a query or fragment');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new VoiceExportRefusalError('API base must use HTTP or HTTPS.');
  }
  if (parsed.username || parsed.password) {
    throw new VoiceExportRefusalError('API base must not include credentials.');
  }
  return raw;
}

function requestFailure(pathname: string, signal: AbortSignal, error: unknown): Error {
  const isTimeout = signal.aborted || (error instanceof Error && error.name === 'TimeoutError');
  if (isTimeout) return new Error(`GET ${pathname} timed out after 60 seconds.`);
  return new Error(`GET ${pathname} failed due to a network error.`);
}

async function fetchWithTimeout(fetchImpl: typeof fetch, url: string): Promise<TimedResponse> {
  const pathname = new URL(url).pathname;
  const signal = AbortSignal.timeout(API_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, { signal });
    return { response, pathname, signal };
  } catch (error) {
    throw requestFailure(pathname, signal, error);
  }
}

async function responseJson(timed: TimedResponse, label: string): Promise<unknown> {
  const { response } = timed;
  if (!response.ok) {
    const message = `${label} returned HTTP ${response.status}.`;
    if (response.status >= 400 && response.status < 500) throw new VoiceExportRefusalError(message);
    throw new Error(message);
  }
  try {
    return await response.json() as unknown;
  } catch (error) {
    if (timed.signal.aborted || (error instanceof Error && error.name === 'TimeoutError')) {
      throw requestFailure(timed.pathname, timed.signal, error);
    }
    if (!(error instanceof SyntaxError)) throw requestFailure(timed.pathname, timed.signal, error);
    throw new VoiceExportRefusalError(`${label} returned invalid JSON.`);
  }
}

export async function exportRunVoice(options: ExportRunVoiceOptions): Promise<ExportRunVoiceResult> {
  const projectId = options.projectId.trim();
  if (!projectId) throw new VoiceExportRefusalError('Project id is required.');
  if (!options.runDir.trim()) throw new VoiceExportRefusalError('Run directory is required.');
  const apiBase = absoluteApiBase(options.apiBase);
  const fetchImpl = options.fetchImpl ?? fetch;
  const projectUrl = `${apiBase}/api/project/${encodeURIComponent(projectId)}`;
  const filesUrl = `${projectUrl}/files`;

  options.onStep?.(`Fetching project ${projectId}.`);
  const projectResponse = await fetchWithTimeout(fetchImpl, projectUrl);
  const project = await responseJson(projectResponse, `Project ${projectId}`);

  options.onStep?.('Loading project-owned voiceover file records.');
  const filesResponse = await fetchWithTimeout(fetchImpl, filesUrl);
  const files = await responseJson(filesResponse, `Project ${projectId} file list`);
  const sources = getVoiceExportSources(project, files);

  options.onStep?.(`Downloading ${sources.length} active-scene voiceover file${sources.length === 1 ? '' : 's'}.`);
  const audioByFileId = new Map<string, Uint8Array>();
  for (const source of sources) {
    const url = `${apiBase}/files/${encodeURIComponent(source.storedPath)}`;
    const timed = await fetchWithTimeout(fetchImpl, url);
    const response = timed.response;
    if (!response.ok) {
      const message = `Scene ${source.sceneId} voiceover download returned HTTP ${response.status}.`;
      if (response.status >= 400 && response.status < 500) throw new VoiceExportRefusalError(message);
      throw new Error(message);
    }
    try {
      audioByFileId.set(source.fileId, new Uint8Array(await response.arrayBuffer()));
    } catch (error) {
      throw requestFailure(timed.pathname, timed.signal, error);
    }
  }

  options.onStep?.('Validating PCM audio and assembling sample-accurate timings.');
  const artifact = buildVoiceExportArtifact(project, files, audioByFileId);

  options.onStep?.('Writing voiceover.wav, word-timings.json, and scene-offsets.json.');
  const outputPaths = await writeVoiceExportArtifact(path.resolve(options.runDir), artifact);
  return { ...artifact.summary, outputPaths };
}

type CliDependencies = {
  fetchImpl?: typeof fetch;
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
  now?: () => Date;
};

type CliOptions = { projectId: string; runDir: string; apiBase?: string };

function parseArgs(argv: string[]): CliOptions {
  let projectId: string | undefined;
  let runDir: string | undefined;
  let apiBase: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index]!;
    const value = argv[index + 1];
    if (option === '--project' || option === '--run-dir' || option === '--api-base') {
      if (value === undefined || value.startsWith('--')) throw new VoiceExportRefusalError(`Missing value for ${option}.`);
      if (option === '--project') {
        if (projectId !== undefined) throw new VoiceExportRefusalError('--project may be specified only once.');
        projectId = value;
      } else if (option === '--run-dir') {
        if (runDir !== undefined) throw new VoiceExportRefusalError('--run-dir may be specified only once.');
        runDir = value;
      } else {
        if (apiBase !== undefined) throw new VoiceExportRefusalError('--api-base may be specified only once.');
        apiBase = value;
      }
      index += 1;
    } else {
      const equalsIndex = option.indexOf('=');
      if (equalsIndex !== -1) {
        throw new VoiceExportRefusalError(`Use a space after ${option.slice(0, equalsIndex)} instead of '='.`);
      }
      throw new VoiceExportRefusalError(`Unknown option ${option}.`);
    }
  }
  if (!projectId) throw new VoiceExportRefusalError('Usage: export-run-voice.ts --project <id> --run-dir <path> [--api-base <url>].');
  if (!runDir) throw new VoiceExportRefusalError('Usage: export-run-voice.ts --project <id> --run-dir <path> [--api-base <url>].');
  return { projectId, runDir, apiBase };
}

export async function runExportRunVoiceCli(argv: string[], dependencies: CliDependencies = {}): Promise<number> {
  const stdout = dependencies.stdout ?? ((line: string) => process.stdout.write(`${line}\n`));
  const stderr = dependencies.stderr ?? ((line: string) => process.stderr.write(`${line}\n`));
  const now = dependencies.now ?? (() => new Date());
  const log = (stream: (line: string) => void, message: string): void => stream(`[${now().toISOString()}] ${message}`);
  let parsed: CliOptions;
  try {
    parsed = parseArgs(argv);
  } catch (error) {
    log(stderr, `Refused: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
  try {
    const result = await exportRunVoice({
      ...parsed,
      fetchImpl: dependencies.fetchImpl,
      onStep: (message) => log(stdout, message),
    });
    const seamLabel = result.largestSeam
      ? `${result.largestSeam.fromSceneId}→${result.largestSeam.toSceneId}`
      : 'none';
    log(stdout,
      `Complete: ${result.totalDurationSec.toFixed(6)} s; ${result.activeSceneCount} scenes; ${result.wordCount} words; `
      + `largest seam step ${result.largestSeamStepPcm} PCM counts (${result.largestSeamStepFullScale.toFixed(6)} full-scale, ${seamLabel}); `
      + `largest timing overshoot ${result.largestTimingOvershootSec.toFixed(6)} s. Existing export files are overwritten. `
      + `Outputs: ${result.outputPaths.join(', ')}`);
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof VoiceExportRefusalError) {
      log(stderr, `Refused: ${message}`);
      return 2;
    }
    log(stderr, `Failed: ${message}`);
    return 1;
  }
}

async function main(): Promise<void> {
  process.exitCode = await runExportRunVoiceCli(process.argv.slice(2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
