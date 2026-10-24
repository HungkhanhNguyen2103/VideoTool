import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { exportRunVoice, runExportRunVoiceCli } from './export-run-voice';

const directories: string[] = [];

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'voice-bridge-test-'));
  directories.push(directory);
  return directory;
}

function response(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
}

function makeTestWav(frameCount: number, sampleValue: number): Buffer {
  const data = Buffer.alloc(frameCount * 2);
  for (let offset = 0; offset < data.length; offset += 2) data.writeInt16LE(sampleValue, offset);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii'); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii'); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(48_000, 24); header.writeUInt32LE(96_000, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii'); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

function twoSceneProject() {
  return {
    id: 'test-project', voiceoverVoice: 'Test voice', voiceSpeed: 1, sentencePauseSec: 0, commaPauseSec: 0,
    scenes: [
      {
        id: 's1', narration: 'Narration one.', active: true, audioFileId: 'audio-1',
        voiceoverInput: { voice: 'Test voice', speed: 1, sentencePauseSec: 0, commaPauseSec: 0, narrationHash: 'fnv1a64:ec091b28b5facc55' },
        wordTimings: { audioFileId: 'audio-1', words: [{ text: 'one', startSec: 0.1, endSec: 0.2 }] },
      },
      {
        id: 's2', narration: 'Narration two.', active: true, audioFileId: 'audio-2',
        voiceoverInput: { voice: 'Test voice', speed: 1, sentencePauseSec: 0, commaPauseSec: 0, narrationHash: 'fnv1a64:bc169d0b77a7a647' },
        wordTimings: { audioFileId: 'audio-2', words: [{ text: 'two', startSec: 0.1, endSec: 0.2 }] },
      },
    ],
  };
}

function twoSceneFiles() {
  return [1, 2].map((index) => ({
    id: `audio-${index}`, projectId: 'test-project', purpose: 'voiceover', mimeType: 'audio/wav', storedPath: `audio-${index}.wav`,
  }));
}

function projectWithEmptyActiveScene() {
  return {
    id: 'test-project', voiceoverVoice: 'Test voice', voiceSpeed: 1, sentencePauseSec: 0, commaPauseSec: 0,
    scenes: [{
      id: 'empty-scene', narration: '', active: true, audioFileId: null, voiceoverInput: null, wordTimings: null,
    }],
  };
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe('exportRunVoice', () => {
  it('leaves an existing voice folder byte-for-byte unchanged when validation refuses', async () => {
    const runDir = await temporaryDirectory();
    const voiceDir = path.join(runDir, 'voice');
    await mkdir(voiceDir);
    await writeFile(path.join(voiceDir, 'voiceover.wav'), 'prior export audio');
    await writeFile(path.join(voiceDir, 'word-timings.json'), 'prior export timings');
    await writeFile(path.join(voiceDir, 'scene-offsets.json'), 'prior export offsets');
    await writeFile(path.join(voiceDir, 'keep.txt'), 'preserve me');
    const beforeNames = (await readdir(voiceDir)).sort();
    const beforeContents = await Promise.all(beforeNames.map((name) => readFile(path.join(voiceDir, name))));
    const fetchImpl: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/project/test-project') return response(projectWithEmptyActiveScene());
      if (url.pathname === '/api/project/test-project/files') return response([]);
      throw new Error(`Unexpected request: ${url.pathname}`);
    };

    await expect(exportRunVoice({ projectId: 'test-project', runDir, fetchImpl })).rejects.toThrow(/empty-scene.*empty narration.*no voice/i);

    const afterNames = (await readdir(voiceDir)).sort();
    const afterContents = await Promise.all(afterNames.map((name) => readFile(path.join(voiceDir, name))));
    expect(afterNames).toEqual(beforeNames);
    expect(afterContents).toEqual(beforeContents);
  });

  it('leaves an existing voice folder unchanged when the second downloaded WAV is corrupt', async () => {
    const runDir = await temporaryDirectory();
    const voiceDir = path.join(runDir, 'voice');
    await mkdir(voiceDir);
    const priorFiles: Array<[string, string]> = [
      ['voiceover.wav', 'old audio'], ['word-timings.json', 'old timings'], ['scene-offsets.json', 'old offsets'], ['keep.txt', 'keep'],
    ];
    for (const [name, contents] of priorFiles) await writeFile(path.join(voiceDir, name), contents);
    const beforeNames = (await readdir(voiceDir)).sort();
    const beforeContents = await Promise.all(beforeNames.map((name) => readFile(path.join(voiceDir, name))));
    const project = twoSceneProject();
    const files = twoSceneFiles();
    const requestedPaths: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = new URL(String(input));
      requestedPaths.push(url.pathname);
      if (url.pathname === '/api/project/test-project') return response(project);
      if (url.pathname === '/api/project/test-project/files') return response(files);
      if (url.pathname === '/files/audio-1.wav') return new Response(new Uint8Array(makeTestWav(48_000, 100)));
      if (url.pathname === '/files/audio-2.wav') return new Response('corrupt wav');
      throw new Error(`Unexpected request: ${url.pathname}`);
    };

    await expect(exportRunVoice({ projectId: 'test-project', runDir, fetchImpl })).rejects.toThrow(/s2.*valid RIFF\/WAVE/i);

    expect(requestedPaths).toContain('/files/audio-1.wav');
    expect(requestedPaths).toContain('/files/audio-2.wav');
    const afterNames = (await readdir(voiceDir)).sort();
    const afterContents = await Promise.all(afterNames.map((name) => readFile(path.join(voiceDir, name))));
    expect(afterNames).toEqual(beforeNames);
    expect(afterContents).toEqual(beforeContents);
  });

  it('writes all three outputs and prints a timestamped success summary after validation succeeds', async () => {
    const runDir = await temporaryDirectory();
    const voiceDir = path.join(runDir, 'voice');
    await mkdir(voiceDir);
    await writeFile(path.join(voiceDir, 'voiceover.wav'), 'old audio');
    const narration = 'Hello.';
    const project = {
      id: 'test-project', voiceoverVoice: 'Test voice', voiceSpeed: 1, sentencePauseSec: 0, commaPauseSec: 0,
      scenes: [{
        id: 's1', narration, active: true, audioFileId: 'audio-1',
        voiceoverInput: { voice: 'Test voice', speed: 1, sentencePauseSec: 0, commaPauseSec: 0, narrationHash: 'fnv1a64:9224f7e07c59f23f' },
        wordTimings: { audioFileId: 'audio-1', words: [{ text: 'Hello', startSec: 0.1, endSec: 0.4 }] },
      }],
    };
    // Synthetic TEST DATA: one second of silent mono PCM gives the stated timing room.
    const audio = makeTestWav(48_000, 120);
    const fetchSignals: AbortSignal[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      if (init?.signal instanceof AbortSignal) fetchSignals.push(init.signal);
      const url = new URL(String(input));
      if (url.pathname === '/api/project/test-project') return response(project);
      if (url.pathname === '/api/project/test-project/files') return response([{
        id: 'audio-1', projectId: 'test-project', purpose: 'voiceover', mimeType: 'audio/wav', storedPath: 'audio-1.wav',
      }]);
      if (url.pathname === '/files/audio-1.wav') return new Response(new Uint8Array(audio), { status: 200, headers: { 'content-type': 'audio/wav' } });
      throw new Error(`Unexpected request: ${url.pathname}`);
    };
    const steps: string[] = [];

    const result = await exportRunVoice({ projectId: 'test-project', runDir, fetchImpl, onStep: (step) => steps.push(step) });

    expect(result).toMatchObject({ totalSampleCount: 48_000, totalDurationSec: 1, activeSceneCount: 1, wordCount: 1 });
    expect(fetchSignals).toHaveLength(3);
    expect(steps.length).toBeGreaterThan(0);
    expect(await readdir(voiceDir)).toEqual(expect.arrayContaining(['voiceover.wav', 'word-timings.json', 'scene-offsets.json']));
    expect((await readFile(path.join(voiceDir, 'voiceover.wav'))).toString('ascii', 0, 4)).toBe('RIFF');
    expect((await readFile(path.join(voiceDir, 'word-timings.json'), 'utf8')).trim()).toContain('Hello');
    expect(JSON.parse(await readFile(path.join(voiceDir, 'scene-offsets.json'), 'utf8'))).toMatchObject({
      totalSampleCount: 48_000, scenes: [{ sceneId: 's1', active: true, sampleCount: 48_000 }],
    });

    const cliLines: string[] = [];
    const exitCode = await runExportRunVoiceCli(
      ['--project', 'test-project', '--run-dir', runDir],
      { fetchImpl, stdout: (line) => cliLines.push(line), stderr: (line) => cliLines.push(line), now: () => new Date('2026-10-24T00:00:00.000Z') },
    );
    expect(exitCode).toBe(0);
    expect(cliLines.every((line) => /^\[2026-10-24T00:00:00\.000Z\]/.test(line))).toBe(true);
    expect(cliLines.join('\n')).toMatch(/Complete: 1\.000000 s; 1 scenes; 1 words; largest seam step 0 PCM counts/);
    expect(cliLines.join('\n')).toMatch(/Existing export files are overwritten\./);
  });
});

describe('runExportRunVoiceCli', () => {
  it('prints timestamped steps and a summary, and maps validation refusal to exit code 2', async () => {
    const output: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/project/test-project') return response(projectWithEmptyActiveScene());
      if (url.pathname === '/api/project/test-project/files') return response([]);
      throw new Error(`Unexpected request: ${url.pathname}`);
    };

    const exitCode = await runExportRunVoiceCli(
      ['--project', 'test-project', '--run-dir', 'test-run'],
      { fetchImpl, stdout: (line) => output.push(line), stderr: (line) => output.push(line), now: () => new Date('2026-10-24T00:00:00.000Z') },
    );

    expect(exitCode).toBe(2);
    expect(output.length).toBeGreaterThan(0);
    expect(output.every((line) => /^\[2026-10-24T00:00:00\.000Z\]/.test(line))).toBe(true);
    expect(output.join('\n')).toMatch(/empty-scene.*empty narration.*no voice/i);
  });

  it('maps unexpected API failures to exit code 1', async () => {
    const output: string[] = [];
    const fetchImpl: typeof fetch = async () => { throw new Error('test network failure'); };

    const exitCode = await runExportRunVoiceCli(
      ['--project', 'test-project', '--run-dir', 'test-run'],
      { fetchImpl, stdout: (line) => output.push(line), stderr: (line) => output.push(line), now: () => new Date('2026-10-24T00:00:00.000Z') },
    );

    expect(exitCode).toBe(1);
    expect(output.join('\n')).toContain('GET /api/project/test-project failed due to a network error.');
  });

  it('rejects API base credentials with exit code 2 without echoing them', async () => {
    const output: string[] = [];
    let requested = false;
    const fetchImpl: typeof fetch = async () => { requested = true; throw new Error('must not be called'); };

    const exitCode = await runExportRunVoiceCli(
      ['--project', 'test-project', '--run-dir', 'test-run', '--api-base', 'http://worker:SECRET-PASSWORD@127.0.0.1:3000'],
      { fetchImpl, stdout: (line) => output.push(line), stderr: (line) => output.push(line), now: () => new Date('2026-10-24T00:00:00.000Z') },
    );

    expect(exitCode).toBe(2);
    expect(requested).toBe(false);
    expect(output.join('\n')).toMatch(/credentials/i);
    expect(output.join('\n')).not.toContain('SECRET-PASSWORD');
  });

  it('rejects --option=value syntax without echoing the value', async () => {
    const output: string[] = [];
    const exitCode = await runExportRunVoiceCli(
      ['--project', 'test-project', '--run-dir', 'test-run', '--api-base=http://alice:hunter2@host'],
      { stdout: (line) => output.push(line), stderr: (line) => output.push(line), now: () => new Date('2026-10-24T00:00:00.000Z') },
    );

    expect(exitCode).toBe(2);
    expect(output.join('\n')).toContain('Use a space');
    expect(output.join('\n')).toContain('--api-base');
    expect(output.join('\n')).not.toContain('hunter2');
    expect(output.join('\n')).not.toContain('alice');
  });

  it.each([
    ['http://127.0.0.1:3000?token=secret', 'secret'],
    ['http://127.0.0.1:3000#secret', 'secret'],
  ])('rejects API base query or fragment without echoing it', async (apiBase, secret) => {
    const output: string[] = [];
    const exitCode = await runExportRunVoiceCli(
      ['--project', 'test-project', '--run-dir', 'test-run', '--api-base', apiBase],
      { stdout: (line) => output.push(line), stderr: (line) => output.push(line), now: () => new Date('2026-10-24T00:00:00.000Z') },
    );

    expect(exitCode).toBe(2);
    expect(output.join('\n')).toContain('API base must not include a query or fragment');
    expect(output.join('\n')).not.toContain(secret);
    expect(output.join('\n')).not.toContain(apiBase);
  });

  it('maps request timeouts to exit code 1 with only the URL path in the message', async () => {
    const output: string[] = [];
    let requestSignal: AbortSignal | undefined;
    const fetchImpl: typeof fetch = async (_input, init) => {
      requestSignal = init?.signal as AbortSignal | undefined;
      const error = new Error('timeout at http://127.0.0.1:3000/private');
      error.name = 'TimeoutError';
      throw error;
    };

    const exitCode = await runExportRunVoiceCli(
      ['--project', 'test-project', '--run-dir', 'test-run'],
      { fetchImpl, stdout: (line) => output.push(line), stderr: (line) => output.push(line), now: () => new Date('2026-10-24T00:00:00.000Z') },
    );

    expect(exitCode).toBe(1);
    expect(requestSignal).toBeInstanceOf(AbortSignal);
    expect(output.join('\n')).toContain('GET /api/project/test-project timed out after 60 seconds.');
    expect(output.join('\n')).not.toContain('http://127.0.0.1:3000');
  });

  it.each([[404, 2], [503, 1]])('maps HTTP %s to CLI exit code %s', async (status, expectedExitCode) => {
    const output: string[] = [];
    const fetchImpl: typeof fetch = async () => response({ error: 'test response' }, status);

    const exitCode = await runExportRunVoiceCli(
      ['--project', 'test-project', '--run-dir', 'test-run'],
      { fetchImpl, stdout: (line) => output.push(line), stderr: (line) => output.push(line), now: () => new Date('2026-10-24T00:00:00.000Z') },
    );

    expect(exitCode).toBe(expectedExitCode);
    expect(output.join('\n')).toContain(`HTTP ${status}`);
  });
});
