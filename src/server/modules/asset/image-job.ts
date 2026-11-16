import type { ProjectDetail } from '../../../contracts/project';
import {
  GenerateImagesRequestSchema,
  IMAGE_PROVIDERS,
  imageModelOption,
  type ImageGenerationEstimate,
  type ImageProvider,
} from '../../../contracts/image-generation';
import { loadConfig, type Config } from '../../config';
import { createImageGenerator } from '../../shared/ai-clients/generate-image';
import { AppError } from '../../shared/errors';
import type { JobHandler } from '../job';
import { generateProjectImages, imageTargets } from './image-generation';

const KEY_BY_PROVIDER: Record<Exclude<ImageProvider, 'codex-cli'>, 'GEMINI_API_KEY' | 'OPENAI_API_KEY' | 'XAI_API_KEY'> = {
  gemini: 'GEMINI_API_KEY',
  openai: 'OPENAI_API_KEY',
  xai: 'XAI_API_KEY',
};

/** Nhà cung cấp nào đã có key trong .env. Codex CLI dùng phiên đăng nhập ChatGPT trên máy nên luôn coi là sẵn sàng; lỗi đăng nhập báo trong log job. */
export function configuredImageProviders(config: Pick<Config, 'GEMINI_API_KEY' | 'OPENAI_API_KEY' | 'XAI_API_KEY'> = loadConfig()): ImageGenerationEstimate['configured'] {
  return {
    'codex-cli': true,
    gemini: config.GEMINI_API_KEY.trim() !== '',
    openai: config.OPENAI_API_KEY.trim() !== '',
    xai: config.XAI_API_KEY.trim() !== '',
  };
}

export function assertImageProviderConfigured(provider: ImageProvider, configured = configuredImageProviders()): void {
  if (configured[provider]) return;
  const key = KEY_BY_PROVIDER[provider as Exclude<ImageProvider, 'codex-cli'>];
  throw new AppError(`Chưa cấu hình ${key} trong .env của máy chạy tool.`, 422, 'IMAGE_PROVIDER_NOT_CONFIGURED');
}

export function estimateImageGeneration(project: ProjectDetail, query: Record<string, unknown>, configured = configuredImageProviders()): ImageGenerationEstimate {
  const provider = IMAGE_PROVIDERS.includes(query.provider as ImageProvider) ? query.provider as ImageProvider : 'codex-cli';
  const model = typeof query.model === 'string' ? imageModelOption(provider, query.model) : undefined;
  const scope = query.scope === 'all' ? 'all' : 'missing';
  const { targets, missingPrompt } = imageTargets(project, scope);
  return {
    sceneCount: targets.length,
    missingPromptCount: missingPrompt,
    usdEstimate: Math.round(targets.length * (model?.usdPerImage ?? 0) * 100) / 100,
    configured,
  };
}

export const handleGenerateImages: JobHandler = async (job, context) => {
  if (await context.isCancelled()) return;
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  const projectId = typeof payload.projectId === 'string' ? payload.projectId : '';
  if (!projectId) throw new Error('Job payload is missing projectId.');
  const request = GenerateImagesRequestSchema.parse({ provider: payload.provider, model: payload.model, scope: payload.scope, useStyleReferences: payload.useStyleReferences });
  const config = loadConfig();
  assertImageProviderConfigured(request.provider, configuredImageProviders(config));
  const generate = createImageGenerator({
    keys: { gemini: config.GEMINI_API_KEY, openai: config.OPENAI_API_KEY, xai: config.XAI_API_KEY },
    timeoutMs: config.IMAGE_API_TIMEOUT_MS,
    codex: { executablePath: config.CODEX_CLI_PATH, timeoutMs: config.IMAGE_CLI_TIMEOUT_MS },
  });
  return generateProjectImages(projectId, request, context, { generate });
};
