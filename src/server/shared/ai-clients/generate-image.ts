import type { AspectRatio } from '../../../contracts/project';
import { generateImageWithCodexCli, type CodexImageOptions } from './codex-image';
import { ImageGenerationError, type GeneratedImage, type GenerateImageInput, type ImageGenerator } from './image-types';

export { ImageGenerationError } from './image-types';
export type { GeneratedImage, GenerateImageInput, ImageGenerator, ImageReference } from './image-types';

/**
 * Tạo một ảnh từ chữ (kèm ảnh mẫu nếu nhà cung cấp hỗ trợ). Không biết gì về project/scene.
 * API: Gemini (Interactions API), OpenAI Images API, xAI Images API. CLI: Codex `$imagegen` (gói ChatGPT).
 */
export type ImageGeneratorOptions = {
  keys: { gemini?: string; openai?: string; xai?: string };
  timeoutMs: number;
  codex: Omit<CodexImageOptions, 'signal'>;
  fetchImpl?: typeof fetch;
};

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const OPENAI_URL = 'https://api.openai.com/v1/images/generations';
const XAI_URL = 'https://api.x.ai/v1/images/generations';
const OPENAI_SIZE: Record<AspectRatio, string> = { '16:9': '1536x1024', '9:16': '1024x1536', '1:1': '1024x1024' };

function sniffMime(buffer: Buffer, fallback: GeneratedImage['mimeType'] = 'image/png'): GeneratedImage['mimeType'] {
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8) return 'image/jpeg';
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return fallback;
}

function decodeImage(base64: string): GeneratedImage {
  const buffer = Buffer.from(base64, 'base64');
  if (buffer.byteLength < 100) throw new ImageGenerationError('Nhà cung cấp trả về ảnh rỗng.', 'other');
  return { buffer, mimeType: sniffMime(buffer) };
}

function retryAfter(response: Response): number | null {
  const value = response.headers.get('retry-after');
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.min(120_000, Math.max(0, seconds * 1000));
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.min(120_000, Math.max(0, at - Date.now())) : null;
}

async function failure(provider: string, response: Response): Promise<ImageGenerationError> {
  let detail = '';
  try { detail = (await response.text()).slice(0, 300); } catch { /* ignore */ }
  const lower = detail.toLowerCase();
  if (response.status === 401 || response.status === 403) return new ImageGenerationError(`${provider}: API key sai hoặc không có quyền tạo ảnh (HTTP ${response.status}).`, 'auth');
  if (response.status === 429) return new ImageGenerationError(`${provider}: bị giới hạn lượt gọi (HTTP 429).`, 'rate', retryAfter(response));
  if (response.status === 400 && /safety|policy|blocked|moderation|prohibited/u.test(lower)) {
    return new ImageGenerationError(`${provider}: nội dung prompt bị từ chối theo chính sách an toàn.`, 'policy');
  }
  if (response.status >= 500) return new ImageGenerationError(`${provider}: lỗi máy chủ (HTTP ${response.status}).`, 'other', retryAfter(response));
  return new ImageGenerationError(`${provider}: yêu cầu bị từ chối (HTTP ${response.status}). ${detail.replace(/\s+/g, ' ').slice(0, 160)}`, 'policy');
}

async function postJson(fetchImpl: typeof fetch, provider: string, url: string, headers: Record<string, string>, body: unknown, timeoutMs: number, signal?: AbortSignal): Promise<unknown> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response: Response;
  try {
    response = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: combined });
  } catch (error) {
    if (signal?.aborted) throw error;
    if (timeout.aborted) throw new ImageGenerationError(`${provider}: quá thời gian chờ tạo ảnh.`, 'timeout');
    throw new ImageGenerationError(`${provider}: không kết nối được (${error instanceof Error ? error.message : String(error)}).`, 'other');
  }
  if (!response.ok) throw await failure(provider, response);
  return response.json() as Promise<unknown>;
}

/** Ảnh base64 trong phản hồi Interactions API: output_image.data, hoặc khối type=image trong steps / outputs. Hỗ trợ cả dạng generateContent cũ. */
export function extractGeminiImage(json: unknown): string | null {
  const found: string[] = [];
  const visit = (node: unknown, depth: number, isImage = false): void => {
    if (found.length || depth > 8 || !node || typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const item of node) visit(item, depth + 1, isImage); return; }
    const record = node as Record<string, unknown>;
    const inline = record.inlineData ?? record.inline_data;
    if (inline && typeof inline === 'object' && typeof (inline as Record<string, unknown>).data === 'string') { found.push((inline as Record<string, string>).data!); return; }
    if (typeof record.data === 'string' && (isImage || record.type === 'image' || typeof record.mime_type === 'string' || typeof record.mimeType === 'string') && record.data.length > 100) { found.push(record.data); return; }
    for (const key of ['output_image', 'outputImage', 'steps', 'outputs', 'content', 'candidates', 'parts']) if (key in record) visit(record[key], depth + 1, key === 'output_image' || key === 'outputImage');
  };
  visit(json, 0);
  return found[0] ?? null;
}

async function gemini(input: GenerateImageInput, options: ImageGeneratorOptions, signal?: AbortSignal): Promise<GeneratedImage> {
  const key = options.keys.gemini;
  if (!key) throw new ImageGenerationError('Chưa có GEMINI_API_KEY trong .env.', 'auth');
  const lite = input.model.includes('lite');
  const references = input.references ?? [];
  const body = {
    model: input.model,
    input: references.length
      ? [{ type: 'text', text: input.prompt }, ...references.map((ref) => ({ type: 'image', mime_type: ref.mimeType, data: ref.data.toString('base64') }))]
      : input.prompt,
    response_format: { type: 'image', mime_type: 'image/png', aspect_ratio: input.aspectRatio, image_size: lite ? '1K' : '2K' },
  };
  const json = await postJson(options.fetchImpl ?? fetch, 'Gemini', GEMINI_URL, { 'x-goog-api-key': key }, body, options.timeoutMs, signal);
  const data = extractGeminiImage(json);
  if (!data) throw new ImageGenerationError('Gemini không trả về ảnh (có thể prompt bị từ chối).', 'policy');
  return decodeImage(data);
}

function firstB64(json: unknown, provider: string): string {
  const data = (json as { data?: Array<{ b64_json?: unknown }> } | null)?.data;
  const value = Array.isArray(data) ? data[0]?.b64_json : undefined;
  if (typeof value !== 'string' || !value) throw new ImageGenerationError(`${provider} không trả về ảnh.`, 'policy');
  return value;
}

async function openai(input: GenerateImageInput, options: ImageGeneratorOptions, signal?: AbortSignal): Promise<GeneratedImage> {
  const key = options.keys.openai;
  if (!key) throw new ImageGenerationError('Chưa có OPENAI_API_KEY trong .env.', 'auth');
  const json = await postJson(options.fetchImpl ?? fetch, 'OpenAI', OPENAI_URL, { authorization: `Bearer ${key}` },
    { model: input.model, prompt: input.prompt, n: 1, size: OPENAI_SIZE[input.aspectRatio], output_format: 'png' }, options.timeoutMs, signal);
  return decodeImage(firstB64(json, 'OpenAI'));
}

async function xai(input: GenerateImageInput, options: ImageGeneratorOptions, signal?: AbortSignal): Promise<GeneratedImage> {
  const key = options.keys.xai;
  if (!key) throw new ImageGenerationError('Chưa có XAI_API_KEY trong .env.', 'auth');
  const json = await postJson(options.fetchImpl ?? fetch, 'Grok', XAI_URL, { authorization: `Bearer ${key}` },
    { model: input.model, prompt: input.prompt, n: 1, response_format: 'b64_json', aspect_ratio: input.aspectRatio, resolution: '2k' }, options.timeoutMs, signal);
  return decodeImage(firstB64(json, 'Grok'));
}

export function createImageGenerator(options: ImageGeneratorOptions): ImageGenerator {
  return async (input, signal) => {
    if (!input.prompt.trim()) throw new ImageGenerationError('Prompt trống.', 'policy');
    switch (input.provider) {
      case 'gemini': return gemini(input, options, signal);
      case 'openai': return openai(input, options, signal);
      case 'xai': return xai(input, options, signal);
      case 'codex-cli': {
        const buffer = await generateImageWithCodexCli(input.prompt, input.aspectRatio, input.references ?? [], { ...options.codex, ...(signal ? { signal } : {}) });
        return { buffer, mimeType: sniffMime(buffer) };
      }
    }
  };
}
