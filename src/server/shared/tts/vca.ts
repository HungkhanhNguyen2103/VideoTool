import { createHash, createHmac } from 'node:crypto';
import { AppError } from '../errors';
import { logger } from '../logger';
import type { TtsClient, TtsOptions } from './types';

/**
 * Đọc giọng bằng VieNeu trên VPS2, qua VCA (POST /app/agent/video/tts, ký HMAC bằng khoá video-link):
 * create {text, voice, tag} → get {id} cho tới khi xong, nhận mp3 (base64) rồi đổi sang WAV.
 * VCA chưa có lời gọi chờ cho giọng đọc nên hỏi lại theo nhịp giãn dần (2 → 8 giây), chỉ khi đang có câu chờ đọc.
 */
type Call = (body: Record<string, unknown>) => Promise<Record<string, unknown>>;

export type VcaTtsOptions = {
  url: string;
  secret: string;
  /** "v:<id>" hoặc "p:<tên>"; trống = theo giọng của dự án. */
  voice?: string;
  timeoutMs: number;
  toWav: (audio: Buffer) => Promise<Buffer>;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

const TEXT_MAX = 5000;
const sha = (value: string) => createHash('sha256').update(value).digest('hex');

/** Giọng gửi VPS2: cấu hình cố định thắng; không thì tên giọng của dự án thành giọng có sẵn ("Truc Ly" → "p:Trúc Ly"). */
export function vcaVoice(fixed: string | undefined, projectVoice: string | undefined): string {
  if (fixed) return fixed;
  const name = (projectVoice ?? '').trim();
  if (!name) return '';
  if (/^[vp]:/u.test(name)) return name;
  return `p:${({ 'Truc Ly': 'Trúc Ly' } as Record<string, string>)[name] ?? name}`.slice(0, 62);
}

function signedCall(options: VcaTtsOptions): Call {
  const base = options.url.replace(/\/+$/u, '');
  const fetchImpl = options.fetchImpl ?? fetch;
  const path = '/app/agent/video/tts';
  return async (body) => {
    const raw = JSON.stringify(body);
    const ts = String((options.now ?? Date.now)());
    const sig = createHmac('sha256', options.secret).update(`${ts}\nPOST\n${path}\n${sha(raw)}`).digest('hex');
    const response = await fetchImpl(base + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-vo-ts': ts, 'x-vo-sig': sig },
      body: raw,
      signal: AbortSignal.timeout(60_000),
    });
    const json = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok) throw new Error(`VCA tts: ${response.status} ${String(json.error ?? '')}`.trim());
    return json;
  };
}

export function createVcaTtsClient(options: VcaTtsOptions): TtsClient {
  const call = signedCall(options);
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;

  async function synthesize(text: string, opts: TtsOptions = {}): Promise<Buffer> {
    const clean = text.trim();
    if (!clean) throw new AppError('Không có lời để đọc.', 422, 'EMPTY_NARRATION');
    if (clean.length > TEXT_MAX) throw new AppError(`Lời một cảnh dài quá ${TEXT_MAX} ký tự.`, 422, 'TTS_TEXT_TOO_LONG');
    const deadline = now() + options.timeoutMs;
    const voice = vcaVoice(options.voice, opts.voice);
    let created: Record<string, unknown> | null = null;
    // Hàng chờ VPS2 đầy (busy) thì đợi rồi xếp lại.
    for (let wait = 5_000; !created; wait = Math.min(wait * 2, 30_000)) {
      try {
        created = await call({ action: 'create', text: clean, voice, tag: 'video-tool' });
      } catch (error) {
        if (!/busy/u.test(String(error)) || now() + wait > deadline) throw error;
        await sleep(wait);
      }
    }
    const id = String(created.id ?? '');
    if (!id) throw new Error('VCA tts: không nhận được mã việc đọc.');
    for (let wait = 2_000; now() < deadline; wait = Math.min(Math.round(wait * 1.5), 8_000)) {
      await sleep(wait);
      const item = await call({ action: 'get', id });
      if (item.status === 'done' && typeof item.b64 === 'string' && item.b64) return options.toWav(Buffer.from(item.b64, 'base64'));
      if (item.status === 'failed') throw new Error(`VCA tts: VPS2 đọc lỗi (${String(item.err ?? '') || 'không rõ'}).`);
    }
    throw new Error(`VCA tts: quá ${Math.round(options.timeoutMs / 60_000)} phút chưa đọc xong.`);
  }

  return { synthesize };
}

/** Đọc bằng VPS2 trước; lỗi thì ghi log rồi đọc bằng máy này. */
export function withLocalFallback(primary: TtsClient, local: TtsClient): TtsClient {
  return {
    async synthesize(text, opts) {
      try {
        return await primary.synthesize(text, opts);
      } catch (error) {
        logger.warn('Đọc giọng trên VPS2 lỗi, đọc bằng máy này.', error);
        return local.synthesize(text, opts);
      }
    },
  };
}
