import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createVcaTtsClient, vcaVoice, withLocalFallback } from './vca';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const base = { url: 'https://vca.test/', secret: 's3', timeoutMs: 60_000, sleep: async () => undefined, now: () => 1000 };

describe('VCA TTS client (VieNeu trên VPS2)', () => {
  it('signs create, polls get until done, converts the mp3 to wav', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ id: 't1', status: 'queued' }))
      .mockResolvedValueOnce(json({ id: 't1', status: 'working' }))
      .mockResolvedValueOnce(json({ id: 't1', status: 'done', ext: 'mp3', b64: Buffer.from('mp3').toString('base64') }));
    const toWav = vi.fn(async (b: Buffer) => Buffer.concat([Buffer.from('wav:'), b]));
    const client = createVcaTtsClient({ ...base, voice: 'v:abc', toWav, fetchImpl: fetchMock });

    await expect(client.synthesize(' Xin chào ', { voice: 'Truc Ly', speed: 1.2 })).resolves.toEqual(Buffer.from('wav:mp3'));

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit & { body: string; headers: Record<string, string> }];
    expect(url).toBe('https://vca.test/app/agent/video/tts');
    expect(JSON.parse(init.body)).toEqual({ action: 'create', text: 'Xin chào', voice: 'v:abc', tag: 'video-tool' });
    const sha = createHash('sha256').update(init.body).digest('hex');
    expect(init.headers['x-vo-ts']).toBe('1000');
    expect(init.headers['x-vo-sig']).toBe(createHmac('sha256', 's3').update(`1000\nPOST\n/app/agent/video/tts\n${sha}`).digest('hex'));
    expect(JSON.parse((fetchMock.mock.calls[2] as [string, { body: string }])[1].body)).toEqual({ action: 'get', id: 't1' });
  });

  it('maps the project voice to a VieNeu preset when no fixed voice is set', () => {
    expect(vcaVoice('', 'Truc Ly')).toBe('p:Trúc Ly');
    expect(vcaVoice(undefined, 'v:xyz')).toBe('v:xyz');
    expect(vcaVoice('p:Ngọc', 'Truc Ly')).toBe('p:Ngọc');
    expect(vcaVoice('', '')).toBe('');
  });

  it('waits and re-queues when the VPS2 queue is busy', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ error: 'tts-busy' }, 400))
      .mockResolvedValueOnce(json({ id: 't2', status: 'queued' }))
      .mockResolvedValueOnce(json({ id: 't2', status: 'done', b64: Buffer.from('a').toString('base64') }));
    const sleep = vi.fn(async () => undefined);
    const client = createVcaTtsClient({ ...base, sleep, toWav: async (b) => b, fetchImpl: fetchMock });
    await expect(client.synthesize('Chào')).resolves.toEqual(Buffer.from('a'));
    expect(sleep).toHaveBeenCalledWith(5_000);
  });

  it('fails on a VPS2 error, a timeout, or a missing link', async () => {
    const failed = vi.fn().mockResolvedValueOnce(json({ id: 't3' })).mockResolvedValueOnce(json({ id: 't3', status: 'failed', err: 'oom' }));
    await expect(createVcaTtsClient({ ...base, toWav: async (b) => b, fetchImpl: failed }).synthesize('a')).rejects.toThrow(/oom/u);

    let t = 0;
    const slow = vi.fn().mockImplementation(async () => json({ id: 't4', status: 'queued' }));
    const timeout = createVcaTtsClient({ ...base, timeoutMs: 10_000, now: () => t, sleep: async (ms) => { t += ms; }, toWav: async (b) => b, fetchImpl: slow });
    await expect(timeout.synthesize('a')).rejects.toThrow(/chưa đọc xong/u);

    const denied = vi.fn().mockResolvedValue(json({ error: 'signature' }, 401));
    await expect(createVcaTtsClient({ ...base, toWav: async (b) => b, fetchImpl: denied }).synthesize('a')).rejects.toThrow(/401 signature/u);
    expect(denied).toHaveBeenCalledTimes(1);
  });

  it('falls back to the local reader when VPS2 fails', async () => {
    const primary = { synthesize: vi.fn().mockRejectedValue(new Error('down')) };
    const local = { synthesize: vi.fn().mockResolvedValue(Buffer.from('local')) };
    await expect(withLocalFallback(primary, local).synthesize('x', { voice: 'Truc Ly' })).resolves.toEqual(Buffer.from('local'));
    expect(local.synthesize).toHaveBeenCalledWith('x', { voice: 'Truc Ly' });
  });
});
