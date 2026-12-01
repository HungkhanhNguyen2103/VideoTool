import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { loadConfig } from '../../config';
import { logger } from '../logger';

export const AUDIO_MASTERING_FILTER = 'highpass=f=75,equalizer=f=100:width_type=h:width=50:g=2,equalizer=f=3200:width_type=h:width=1000:g=2,loudnorm=I=-16:TP=-1.5:LRA=11';
const AUDIO_PRE_LOUDNESS_FILTER = 'highpass=f=75,equalizer=f=100:width_type=h:width=50:g=2,equalizer=f=3200:width_type=h:width=1000:g=2';
const AUDIO_LOUDNESS_FILTER = 'loudnorm=I=-16:TP=-1.5:LRA=11';

export function atempoFilterChain(speed: number): string {
  if (!Number.isFinite(speed) || speed <= 0) throw new Error('Audio speed must be positive and finite.');
  const filters: string[] = [];
  let remaining = speed;
  while (remaining < 0.5) {
    filters.push('atempo=0.5');
    remaining /= 0.5;
  }
  while (remaining > 2) {
    filters.push('atempo=2');
    remaining /= 2;
  }
  filters.push(`atempo=${Number(remaining.toFixed(6))}`);
  return filters.join(',');
}

export function audioMasteringFilter(speed = 1): string {
  if (speed === 1) return AUDIO_MASTERING_FILTER;
  return `${AUDIO_PRE_LOUDNESS_FILTER},${atempoFilterChain(speed)},${AUDIO_LOUDNESS_FILTER}`;
}

function runProcess(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk: Buffer) => { stdout += chunk.toString(); });
    child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
    child.once('error', reject);
    child.once('close', (code) => code === 0 ? resolve(stdout) : reject(new Error(stderr || `${command} exited with ${code}.`)));
  });
}

export async function masterAudio(buffer: Buffer, speed = 1): Promise<Buffer> {
  const config = loadConfig();
  const directory = await mkdtemp(path.join(tmpdir(), 'video-tool-tts-'));
  const input = path.join(directory, 'input.wav');
  const output = path.join(directory, 'mastered.wav');
  try {
    await writeFile(input, buffer);
    await runProcess(config.FFMPEG_PATH, ['-y', '-i', input, '-af', audioMasteringFilter(speed), '-c:a', 'pcm_s16le', '-ar', '48000', output]);
    return await readFile(output);
  } catch (error) {
    logger.warn('Audio mastering failed; using unmastered audio.', error);
    if (speed !== 1) throw error;
    return buffer;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** Đổi âm thanh bất kỳ (mp3 từ VPS2...) sang WAV PCM 16-bit mono 48 kHz như máy đọc trên máy này trả về. */
export async function toPcmWav(buffer: Buffer): Promise<Buffer> {
  const config = loadConfig();
  const directory = await mkdtemp(path.join(tmpdir(), 'video-tool-wav-'));
  const input = path.join(directory, 'input.audio');
  const output = path.join(directory, 'out.wav');
  try {
    await writeFile(input, buffer);
    await runProcess(config.FFMPEG_PATH, ['-y', '-i', input, '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', output]);
    return await readFile(output);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** Applies only the requested tempo, leaving the one loudness pass for post-pause mastering. */
export async function applyTempoOnly(buffer: Buffer, speed: number): Promise<Buffer> {
  const config = loadConfig();
  const directory = await mkdtemp(path.join(tmpdir(), 'video-tool-tempo-'));
  const input = path.join(directory, 'input.wav');
  const output = path.join(directory, 'tempo.wav');
  try {
    await writeFile(input, buffer);
    await runProcess(config.FFMPEG_PATH, [
      '-y', '-i', input, '-af', atempoFilterChain(speed), '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', output,
    ]);
    return await readFile(output);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function probeAudioDuration(buffer: Buffer): Promise<number> {
  const config = loadConfig();
  const directory = await mkdtemp(path.join(tmpdir(), 'video-tool-probe-'));
  const input = path.join(directory, 'audio.wav');
  try {
    await writeFile(input, buffer);
    const output = await runProcess(config.FFPROBE_PATH, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', input]);
    const duration = Number.parseFloat(output.trim());
    if (!Number.isFinite(duration) || duration < 0) throw new Error('ffprobe returned an invalid duration.');
    return duration;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
