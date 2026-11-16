import type { ImageProvider } from '../../../contracts/image-generation';
import type { AspectRatio } from '../../../contracts/project';

export type ImageReference = { mimeType: string; data: Buffer };
export type GenerateImageInput = {
  provider: ImageProvider;
  model: string;
  prompt: string;
  aspectRatio: AspectRatio;
  references?: readonly ImageReference[];
};
export type GeneratedImage = { buffer: Buffer; mimeType: 'image/png' | 'image/jpeg' | 'image/webp' };
export type ImageGenerator = (input: GenerateImageInput, signal?: AbortSignal) => Promise<GeneratedImage>;

/** kind: auth = sai/thiếu key hoặc chưa đăng nhập (dừng cả lô); rate = bị giới hạn lượt; policy = nội dung bị từ chối; other. */
export class ImageGenerationError extends Error {
  constructor(message: string, readonly kind: 'auth' | 'rate' | 'policy' | 'timeout' | 'other', readonly retryAfterMs: number | null = null) {
    super(message);
    this.name = 'ImageGenerationError';
  }
  get retryable(): boolean { return this.kind === 'rate' || this.kind === 'timeout' || this.kind === 'other'; }
}

