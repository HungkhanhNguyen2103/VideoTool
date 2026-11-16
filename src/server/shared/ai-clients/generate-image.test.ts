import { describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createImageGenerator, extractGeminiImage, ImageGenerationError } from './generate-image';
import { buildCodexImagePrompt, generateImageWithCodexCli } from './codex-image';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 7)]);
const b64 = PNG.toString('base64');

function fakeFetch(status: number, body: unknown, headers: Record<string, string> = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

function generator(fetchImpl: typeof fetch) {
  return createImageGenerator({ keys: { gemini: 'g', openai: 'o', xai: 'x' }, timeoutMs: 5000, codex: { executablePath: 'codex', timeoutMs: 5000 }, fetchImpl });
}

describe('image providers', () => {
  it('reads Gemini images from output_image, steps and legacy candidates', () => {
    expect(extractGeminiImage({ output_image: { data: b64 } })).toBe(b64);
    expect(extractGeminiImage({ steps: [{ content: [{ type: 'text', text: 'ok' }, { type: 'image', data: b64 }] }] })).toBe(b64);
    expect(extractGeminiImage({ candidates: [{ content: { parts: [{ inlineData: { data: b64 } }] } }] })).toBe(b64);
    expect(extractGeminiImage({ steps: [] })).toBeNull();
  });

  it('sends Gemini prompt, aspect ratio and style references', async () => {
    const { impl, calls } = fakeFetch(200, { output_image: { data: b64 } });
    const image = await generator(impl)({ provider: 'gemini', model: 'gemini-nano-banana-2.1', prompt: 'A castle', aspectRatio: '9:16', references: [{ mimeType: 'image/png', data: PNG }] });
    expect(image.mimeType).toBe('image/png');
    const body = JSON.parse(String(calls[0]!.init.body));
    expect((calls[0]!.init.headers as Record<string, string>)['x-goog-api-key']).toBe('g');
    expect(body.response_format).toMatchObject({ type: 'image', aspect_ratio: '9:16', image_size: '2K' });
    expect(body.input[1]).toMatchObject({ type: 'image', mime_type: 'image/png' });
  });

  it('decodes OpenAI and xAI b64_json responses', async () => {
    for (const provider of ['openai', 'xai'] as const) {
      const { impl, calls } = fakeFetch(200, { data: [{ b64_json: b64 }] });
      const image = await generator(impl)({ provider, model: 'm', prompt: 'p', aspectRatio: '16:9' });
      expect(image.buffer.equals(PNG)).toBe(true);
      expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe(`Bearer ${provider === 'openai' ? 'o' : 'x'}`);
    }
  });

  it('maps HTTP failures to auth, rate (with Retry-After) and policy errors', async () => {
    const auth = await generator(fakeFetch(401, { error: { message: 'bad key' } }).impl)({ provider: 'openai', model: 'm', prompt: 'p', aspectRatio: '16:9' }).catch((error) => error);
    expect(auth).toBeInstanceOf(ImageGenerationError);
    expect(auth.kind).toBe('auth');
    expect(auth.retryable).toBe(false);
    const rate = await generator(fakeFetch(429, { error: { message: 'slow down' } }, { 'retry-after': '7' }).impl)({ provider: 'xai', model: 'm', prompt: 'p', aspectRatio: '16:9' }).catch((error) => error);
    expect(rate.kind).toBe('rate');
    expect(rate.retryAfterMs).toBe(7000);
    expect(rate.retryable).toBe(true);
    const policy = await generator(fakeFetch(400, { error: { message: 'Request blocked by safety system' } }).impl)({ provider: 'gemini', model: 'm', prompt: 'p', aspectRatio: '16:9' }).catch((error) => error);
    expect(policy.kind).toBe('policy');
  });

  it('refuses a missing key without calling the network', async () => {
    const { impl, calls } = fakeFetch(200, {});
    const gen = createImageGenerator({ keys: { gemini: '', openai: '', xai: '' }, timeoutMs: 1000, codex: { executablePath: 'codex', timeoutMs: 1000 }, fetchImpl: impl });
    await expect(gen({ provider: 'gemini', model: 'm', prompt: 'p', aspectRatio: '16:9' })).rejects.toMatchObject({ kind: 'auth' });
    expect(calls).toHaveLength(0);
  });
});

describe('codex cli images', () => {
  it('builds an $imagegen prompt that names the output file', () => {
    const text = buildCodexImagePrompt('A harbour at dawn', '16:9', 2, '/tmp/x/output.png');
    expect(text.startsWith('$imagegen\nA harbour at dawn')).toBe(true);
    expect(text).toContain('2 attached image(s) are style references');
    expect(text).toContain('save it as PNG to: /tmp/x/output.png');
  });

  // Giả lập codex bằng một tiến trình node: đọc prompt từ stdin rồi ghi PNG vào đường dẫn được yêu cầu.
  const fakeCodex = (script: string) => (_command: string, args: string[], options: Parameters<typeof spawn>[2]) => spawn(process.execPath, ['-e', script, ...args], options);

  it('runs codex exec with references and returns the saved PNG', async () => {
    const script = `let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const m=s.match(/save it as PNG to: (.+)/);const b=Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),Buffer.alloc(300,1)]);require('fs').writeFileSync(m[1].trim(),b);console.log(JSON.stringify(process.argv.slice(1)));});`;
    const buffer = await generateImageWithCodexCli('A ship', '16:9', [{ mimeType: 'image/png', data: PNG }], { executablePath: 'codex', timeoutMs: 20_000, spawnProcess: fakeCodex(script) });
    expect(buffer.byteLength).toBe(308);
  });

  it('classifies a not-logged-in codex as an auth error', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'codex-home-'));
    try {
      const script = `process.stdin.resume();process.stdin.on('end',()=>{console.error('Error: not logged in. Run codex login');process.exit(1);});`;
      await expect(generateImageWithCodexCli('A ship', '16:9', [], { executablePath: 'codex', timeoutMs: 20_000, spawnProcess: fakeCodex(script), codexHome: home })).rejects.toMatchObject({ kind: 'auth' });
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });

  it('reports a missing codex executable clearly', async () => {
    await expect(generateImageWithCodexCli('A ship', '16:9', [], { executablePath: '/nonexistent/codex-binary', timeoutMs: 5000 })).rejects.toMatchObject({ kind: 'auth' });
  });
});
