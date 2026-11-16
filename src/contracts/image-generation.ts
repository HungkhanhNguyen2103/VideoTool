import { z } from 'zod';

/**
 * Tạo ảnh cảnh bằng API (thay cho xuất JSON sang Google Flow rồi nhập ZIP tay).
 * Giá là ước tính theo bảng giá công bố tháng 11/2026 (USD / ảnh), chỉ để báo trước chi phí.
 */
export const IMAGE_PROVIDERS = ['codex-cli', 'gemini', 'openai', 'xai'] as const;
export type ImageProvider = (typeof IMAGE_PROVIDERS)[number];

export type ImageModelOption = {
  id: string;
  label: string;
  usdPerImage: number;
  /** Số ảnh mẫu (style pack) tối đa gửi kèm; 0 = chỉ gửi chữ. */
  maxReferences: number;
};

/** CLI chạy bằng gói đăng ký trên máy: từng ảnh một. API: song song vừa phải để tránh 429. */
export const IMAGE_PROVIDER_CONCURRENCY: Record<ImageProvider, number> = { 'codex-cli': 1, gemini: 3, openai: 2, xai: 3 };

export const IMAGE_PROVIDER_LABELS: Record<ImageProvider, string> = {
  'codex-cli': 'ChatGPT qua Codex CLI (gói đăng ký, không tốn API)',
  gemini: 'Gemini (Nano Banana, cùng dòng với Google Flow)',
  openai: 'ChatGPT (GPT Image)',
  xai: 'Grok (Grok Imagine)',
};

export const IMAGE_MODELS: Record<ImageProvider, readonly ImageModelOption[]> = {
  'codex-cli': [
    { id: 'gpt-image-2', label: 'GPT Image qua $imagegen · ~1 phút/ảnh, tính vào lượt gói ChatGPT', usdPerImage: 0, maxReferences: 3 },
  ],
  gemini: [
    { id: 'gemini-nano-banana-2.1', label: 'Nano Banana 2.1 · khuyên dùng', usdPerImage: 0.0504, maxReferences: 3 },
    { id: 'gemini-3-pro-image', label: 'Nano Banana Pro · đẹp nhất, đắt nhất', usdPerImage: 0.134, maxReferences: 3 },
    { id: 'gemini-3.1-flash-lite-image', label: 'Flash Lite · rẻ nhất, 1 ảnh mẫu', usdPerImage: 0.034, maxReferences: 1 },
  ],
  openai: [
    { id: 'gpt-image-2.6-flare', label: 'GPT Image 2.6 Flare · nhanh', usdPerImage: 0.053, maxReferences: 0 },
    { id: 'gpt-image-2.6-sunburst', label: 'GPT Image 2.6 Sunburst · chi tiết', usdPerImage: 0.053, maxReferences: 0 },
  ],
  xai: [
    { id: 'grok-imagine-image-2.0', label: 'Grok Imagine Image 2.0', usdPerImage: 0.04, maxReferences: 0 },
  ],
};

export function imageModelOption(provider: ImageProvider, model: string): ImageModelOption | undefined {
  return IMAGE_MODELS[provider].find((option) => option.id === model);
}

export const IMAGE_GENERATION_SCOPES = ['missing', 'all'] as const;
export type ImageGenerationScope = (typeof IMAGE_GENERATION_SCOPES)[number];

export const GenerateImagesRequestSchema = z.object({
  provider: z.enum(IMAGE_PROVIDERS),
  model: z.string().trim().min(1),
  scope: z.enum(IMAGE_GENERATION_SCOPES).default('missing'),
  useStyleReferences: z.boolean().default(true),
}).strict().refine((value) => imageModelOption(value.provider, value.model) !== undefined, {
  message: 'Model không thuộc nhà cung cấp đã chọn.', path: ['model'],
});
export type GenerateImagesRequest = z.infer<typeof GenerateImagesRequestSchema>;

export const ImageGenerationEstimateSchema = z.object({
  /** Cảnh ảnh đang bật, có visual prompt, sẽ được tạo theo phạm vi. */
  sceneCount: z.number().int().nonnegative(),
  /** Cảnh ảnh đang bật nhưng chưa có visual prompt (bị bỏ qua). */
  missingPromptCount: z.number().int().nonnegative(),
  usdEstimate: z.number().nonnegative(),
  configured: z.object({ 'codex-cli': z.boolean(), gemini: z.boolean(), openai: z.boolean(), xai: z.boolean() }),
});
export type ImageGenerationEstimate = z.infer<typeof ImageGenerationEstimateSchema>;

export const ImageGenerationResultSchema = z.object({
  generated: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
  stoppedEarly: z.boolean(),
  usdEstimate: z.number().nonnegative(),
});
export type ImageGenerationResult = z.infer<typeof ImageGenerationResultSchema>;
