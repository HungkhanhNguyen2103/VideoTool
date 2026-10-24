import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
vi.mock('node:child_process', () => ({ spawn: vi.fn() }));
import { spawn } from 'node:child_process';
import { createVieneuClient } from './vieneu';
import { applyTempoOnly, atempoFilterChain, audioMasteringFilter, masterAudio, probeAudioDuration } from './mastering';

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('VieNeu TTS client', () => {
  it('posts the configured voice and synthesis options', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(Buffer.from('wav'), { status: 200, headers: { 'content-type': 'audio/wav' } }));
    const client = createVieneuClient({ apiUrl: 'http://tts.test/api/tts', defaultVoice: 'Truc Ly', timeoutMs: 60_000, fetchImpl: fetchMock });

    await expect(client.synthesize('Xin chào', { speed: 1.2, temperature: 0.4 })).resolves.toEqual(Buffer.from('wav'));

    expect(fetchMock).toHaveBeenCalledWith('http://tts.test/api/tts', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ text: 'Xin chào', voice: 'Truc Ly', ref_audio_path: null, ref_audio_text: null, speed: 1.2, temperature: 0.4 }),
    }));
  });

  it('falls back to configured reference audio when no per-call override is given', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(Buffer.from('wav'), { status: 200 }));
    const client = createVieneuClient({
      apiUrl: 'http://tts.test/api/tts',
      defaultVoice: 'Truc Ly',
      defaultRefAudioPath: '/abs/path/audio.WAV',
      defaultRefAudioText: 'Ai cũng biết Quang Trung là người đánh tan 29 vạn quân Thanh chỉ trong 5 ngày tết.',
      timeoutMs: 60_000,
      fetchImpl: fetchMock,
    });

    await client.synthesize('Xin chào');

    expect(fetchMock).toHaveBeenCalledWith('http://tts.test/api/tts', expect.objectContaining({
      body: JSON.stringify({
        text: 'Xin chào', voice: 'Truc Ly', ref_audio_path: '/abs/path/audio.WAV',
        ref_audio_text: 'Ai cũng biết Quang Trung là người đánh tan 29 vạn quân Thanh chỉ trong 5 ngày tết.', speed: 1.0, temperature: 0.3,
      }),
    }));
  });

  it('prefers per-call reference audio over configured defaults', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(Buffer.from('wav'), { status: 200 }));
    const client = createVieneuClient({
      apiUrl: 'http://tts.test/api/tts',
      defaultVoice: 'Truc Ly',
      defaultRefAudioPath: '/abs/path/audio.WAV',
      defaultRefAudioText: 'configured transcript',
      timeoutMs: 60_000,
      fetchImpl: fetchMock,
    });

    await client.synthesize('Xin chào', { refAudioPath: '/override/audio.WAV', refAudioText: 'override transcript' });

    expect(fetchMock).toHaveBeenCalledWith('http://tts.test/api/tts', expect.objectContaining({
      body: JSON.stringify({
        text: 'Xin chào', voice: 'Truc Ly', ref_audio_path: '/override/audio.WAV',
        ref_audio_text: 'override transcript', speed: 1.0, temperature: 0.3,
      }),
    }));
  });

  it('retries once after a failed request', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error('temporary'))
      .mockResolvedValueOnce(new Response(Buffer.from('wav'), { status: 200 }));
    const client = createVieneuClient({ apiUrl: 'http://tts.test/api/tts', defaultVoice: 'Truc Ly', timeoutMs: 60_000, fetchImpl: fetchMock, sleep: async () => undefined });

    await expect(client.synthesize('retry')).resolves.toEqual(Buffer.from('wav'));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry a 4xx response and includes the server detail', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: 'Van ban khong duoc de trong.' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    }));
    const client = createVieneuClient({ apiUrl: 'http://tts.test/api/tts', defaultVoice: 'Truc Ly', timeoutMs: 60_000, fetchImpl: fetchMock, sleep: async () => undefined });

    await expect(client.synthesize('')).rejects.toThrow('TTS server returned 400: Van ban khong duoc de trong.');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('maps exhausted retries to TTS_REQUEST_FAILED', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'));
    const client = createVieneuClient({ apiUrl: 'http://tts.test/api/tts', defaultVoice: 'Truc Ly', timeoutMs: 60_000, fetchImpl: fetchMock, sleep: async () => undefined });

    await expect(client.synthesize('offline')).rejects.toMatchObject({ code: 'TTS_REQUEST_FAILED', status: 502 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('audio mastering and probing', () => {
  it('applies tempo without loudness normalization before pause insertion', async () => {
    const spawnMock = vi.mocked(spawn).mockImplementation(() => {
      const process = new EventEmitter();
      queueMicrotask(() => process.emit('error', new Error('ffmpeg missing')));
      return process as never;
    });

    await expect(applyTempoOnly(Buffer.from('raw-wav'), 0.9)).rejects.toThrow('ffmpeg missing');

    const ffmpegArgs = spawnMock.mock.calls[0]?.[1] as readonly string[];
    expect(ffmpegArgs).toContain('atempo=0.9');
    expect(ffmpegArgs.join(',')).not.toContain('loudnorm=');
    expect(ffmpegArgs).toContain('48000');
  });

  it('applies pitch-preserving tempo and chains filters outside FFmpeg limits', () => {
    expect(audioMasteringFilter(1)).toContain('loudnorm=');
    expect(audioMasteringFilter(1.2)).toContain('atempo=1.2');
    expect(atempoFilterChain(3)).toBe('atempo=2,atempo=1.5');
    expect(atempoFilterChain(0.25)).toBe('atempo=0.5,atempo=0.5');
  });

  it('requests 48 kHz output for normal and atempo mastering', async () => {
    const spawnMock = vi.mocked(spawn).mockImplementation(() => {
      const process = new EventEmitter();
      queueMicrotask(() => process.emit('error', new Error('ffmpeg missing')));
      return process as never;
    });

    await expect(masterAudio(Buffer.from('raw-wav'), 1)).resolves.toEqual(Buffer.from('raw-wav'));
    await expect(masterAudio(Buffer.from('raw-wav'), 1.2)).rejects.toThrow('ffmpeg missing');

    expect(spawnMock).toHaveBeenCalledTimes(2);
    for (const [, args] of spawnMock.mock.calls) {
      const ffmpegArgs = args as readonly string[];
      const sampleRateIndex = ffmpegArgs.indexOf('-ar');
      const filterIndex = ffmpegArgs.indexOf('-af');

      expect(ffmpegArgs.slice(sampleRateIndex, sampleRateIndex + 2)).toEqual(['-ar', '48000']);
      expect(sampleRateIndex).toBeGreaterThan(filterIndex + 1);
      expect(sampleRateIndex).toBeLessThan(ffmpegArgs.length - 1);
      expect(ffmpegArgs.at(-1)).toMatch(/mastered\.wav$/);
    }
  });

  it('falls back to the unmastered buffer only when no tempo change is requested', async () => {
    const spawnMock = vi.mocked(spawn).mockImplementation(() => {
      const process = new EventEmitter();
      queueMicrotask(() => process.emit('error', new Error('ffmpeg missing')));
      return process as never;
    });

    await expect(masterAudio(Buffer.from('raw-wav'), 1)).resolves.toEqual(Buffer.from('raw-wav'));
    expect(spawnMock).toHaveBeenCalled();
  });

  it('fails rather than claiming an unsped buffer is fresh when tempo mastering fails', async () => {
    vi.mocked(spawn).mockImplementation(() => {
      const process = new EventEmitter();
      queueMicrotask(() => process.emit('error', new Error('ffmpeg missing')));
      return process as never;
    });

    await expect(masterAudio(Buffer.from('raw-wav'), 1.2)).rejects.toThrow('ffmpeg missing');
  });

  it('reads duration from ffprobe output', async () => {
    vi.mocked(spawn).mockImplementation(() => {
      const process = new EventEmitter();
      const stdout = new EventEmitter();
      Object.assign(process, { stdout, stderr: new EventEmitter() });
      queueMicrotask(() => { stdout.emit('data', Buffer.from('7.21\n')); process.emit('close', 0); });
      return process as never;
    });

    await expect(probeAudioDuration(Buffer.from('wav'))).resolves.toBe(7.21);
  });
});
