import type { ProjectDetail } from '../../../contracts/project';
import {
  IMAGE_PROVIDER_CONCURRENCY,
  imageModelOption,
  type GenerateImagesRequest,
  type ImageGenerationResult,
} from '../../../contracts/image-generation';
import { activeScenes } from '../../../contracts/scene-active';
import { deriveReferenceTags, visualStyleBlock } from '../../../contracts/visual-style-pack';
import { ImageGenerationError, type GeneratedImage, type ImageGenerator, type ImageReference } from '../../shared/ai-clients/generate-image';
import { AppError } from '../../shared/errors';
import { getProject } from '../project';
import { readStylePackImages } from '../file-store';
import { uploadSceneAssets } from './service';

/**
 * Tạo ảnh cho các cảnh ảnh đang bật bằng AI (thay cho Google Flow + nhập ZIP tay).
 * Tạo song song theo nhà cung cấp, lưu từng ảnh qua đúng đường tải ảnh của Studio (kiểm tra cảnh, phiên bản,
 * dọn tệp cũ, tạo depth map). Lỗi một cảnh không dừng cả lô; sai key / chưa đăng nhập, hoặc bị giới hạn lượt
 * liên tiếp 3 lần thì dừng sớm.
 */
export type ImageJobContext = {
  appendLog: (message: string) => Promise<void>;
  reportProgress: (percent: number) => Promise<void>;
  isCancelled: () => Promise<boolean>;
};
export type ImageJobDeps = {
  generate: ImageGenerator;
  loadReferences?: (styleId: ProjectDetail['visualStylePresetId'], slotIds: readonly string[]) => Promise<{ slotId: string; mimeType: string; buffer: Buffer }[]>;
  sleep?: (ms: number) => Promise<void>;
  save?: typeof uploadSceneAssets;
};

type Scene = ProjectDetail['scenes'][number];
type Target = { scene: Scene; number: number };

const NO_TEXT = 'No text, letters, captions, subtitles, watermarks or logos anywhere in the image.';
const MAX_ATTEMPTS = 3;
const RATE_LIMIT_STOP = 3;

/** Cảnh sẽ được tạo: cảnh ảnh đang bật có visual prompt; phạm vi "missing" bỏ cảnh đã có ảnh. */
export function imageTargets(project: ProjectDetail, scope: GenerateImagesRequest['scope']): { targets: Target[]; missingPrompt: number } {
  const indexed = activeScenes(project.scenes.map((scene, index) => ({ scene, index, active: scene.active })));
  const images = indexed.filter(({ scene }) => scene.assetType === 'image');
  const targets: Target[] = [];
  let missingPrompt = 0;
  for (const { scene, index } of images) {
    if (!scene.visualPrompt.trim()) { missingPrompt += 1; continue; }
    if (scope === 'missing' && scene.assetFileId) continue;
    targets.push({ scene, number: index + 1 });
  }
  return { targets, missingPrompt };
}

export function buildScenePrompt(project: ProjectDetail, scene: Scene, referenceCount: number): string {
  const parts = [visualStyleBlock(project.visualStylePresetId), scene.visualPrompt.trim()];
  if (referenceCount) parts.push('Keep the same art style, palette and character design as the reference images; do not copy their composition.');
  parts.push(NO_TEXT);
  return parts.join('\n\n');
}

function referenceSlots(project: ProjectDetail, scene: Scene): string[] {
  return deriveReferenceTags(project.visualStylePresetId, { shotType: scene.shotType ?? null, lightType: scene.lightType ?? null }) ?? ['core'];
}

function sceneFileName(number: number, mimeType: GeneratedImage['mimeType']): string {
  const ext = mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/webp' ? 'webp' : 'png';
  return `AI_SCENE_${String(number).padStart(3, '0')}.${ext}`;
}

export async function generateProjectImages(projectId: string, request: GenerateImagesRequest, context: ImageJobContext, deps: ImageJobDeps): Promise<ImageGenerationResult> {
  const model = imageModelOption(request.provider, request.model);
  if (!model) throw new AppError('Model tạo ảnh không hợp lệ.', 422, 'INVALID_IMAGE_MODEL');
  const sleep = deps.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const save = deps.save ?? uploadSceneAssets;
  const loadReferences = deps.loadReferences ?? readStylePackImages;
  const project = await getProject(projectId);
  const { targets, missingPrompt } = imageTargets(project, request.scope);
  const result: ImageGenerationResult = { generated: 0, failed: 0, skipped: missingPrompt, stoppedEarly: false, usdEstimate: 0 };
  await context.appendLog(`Tạo ảnh bằng ${request.provider} · ${request.model}: ${targets.length} cảnh${missingPrompt ? `, bỏ qua ${missingPrompt} cảnh chưa có visual prompt` : ''}.`);
  if (targets.length === 0) { await context.reportProgress(100); return result; }

  // Ảnh mẫu style pack: đọc mỗi slot một lần.
  const useRefs = request.useStyleReferences && model.maxReferences > 0;
  if (request.useStyleReferences && model.maxReferences === 0) await context.appendLog('Model này chỉ nhận chữ: không gửi ảnh mẫu style pack, chỉ gửi mô tả phong cách.');
  const refCache = new Map<string, ImageReference | null>();
  async function refsFor(scene: Scene): Promise<ImageReference[]> {
    if (!useRefs) return [];
    const slots = referenceSlots(project, scene).slice(0, model!.maxReferences);
    const missing = slots.filter((slot) => !refCache.has(slot));
    if (missing.length) {
      const loaded = await loadReferences(project.visualStylePresetId, missing);
      for (const slot of missing) {
        const hit = loaded.find((item) => item.slotId === slot);
        refCache.set(slot, hit ? { mimeType: hit.mimeType, data: hit.buffer } : null);
      }
    }
    return slots.map((slot) => refCache.get(slot)).filter((ref): ref is ImageReference => Boolean(ref));
  }

  let stop = false;
  let rateStreak = 0;
  let done = 0;
  let saving: Promise<unknown> = Promise.resolve();
  const queue = [...targets];

  async function generateOne(target: Target): Promise<GeneratedImage | null> {
    const references = await refsFor(target.scene);
    const prompt = buildScenePrompt(project, target.scene, references.length);
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      if (stop || await context.isCancelled()) return null;
      try {
        const image = await deps.generate({ provider: request.provider, model: request.model, prompt, aspectRatio: project.renderSettings.aspect, references });
        rateStreak = 0;
        return image;
      } catch (error) {
        const failure = error instanceof ImageGenerationError ? error : new ImageGenerationError(error instanceof Error ? error.message : String(error), 'other');
        if (failure.kind === 'auth') { stop = true; result.stoppedEarly = true; await context.appendLog(`Dừng: ${failure.message}`); return null; }
        if (failure.kind === 'rate') {
          rateStreak += 1;
          if (rateStreak >= RATE_LIMIT_STOP) { stop = true; result.stoppedEarly = true; await context.appendLog(`Dừng: bị giới hạn lượt ${rateStreak} lần liên tiếp. ${failure.message}`); return null; }
        }
        if (!failure.retryable || attempt === MAX_ATTEMPTS) { await context.appendLog(`Scene ${target.number}: lỗi · ${failure.message}`); return null; }
        await context.appendLog(`Scene ${target.number}: ${failure.message} Thử lại lần ${attempt + 1}…`);
        await sleep(failure.retryAfterMs ?? 2000 * attempt);
      }
    }
    return null;
  }

  async function saveOne(target: Target, image: GeneratedImage): Promise<void> {
    // Lưu tuần tự: mỗi lần lưu đọc lại project mới nhất, tránh xung đột phiên bản giữa các ảnh chạy song song.
    const task = saving.then(async () => {
      if (await context.isCancelled()) return;
      const current = (await getProject(projectId)).scenes.find((scene) => scene.id === target.scene.id);
      if (!current || current.active === false || current.assetType !== 'image') { result.skipped += 1; await context.appendLog(`Scene ${target.number}: đã đổi loại hoặc bị tắt, bỏ ảnh vừa tạo.`); return; }
      if (request.scope === 'missing' && current.assetFileId) { result.skipped += 1; await context.appendLog(`Scene ${target.number}: đã có ảnh trong lúc tạo, giữ ảnh cũ.`); return; }
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
          await save(projectId, target.scene.id, [{ originalname: sceneFileName(target.number, image.mimeType), mimetype: image.mimeType, buffer: image.buffer }]);
          result.generated += 1;
          result.usdEstimate = Math.round((result.usdEstimate + model!.usdPerImage) * 10_000) / 10_000;
          await context.appendLog(`Scene ${target.number}: đã tạo ảnh.`);
          return;
        } catch (error) {
          const conflict = error instanceof AppError && error.status === 409;
          if (!conflict || attempt === 2) { result.failed += 1; await context.appendLog(`Scene ${target.number}: không lưu được ảnh · ${error instanceof Error ? error.message : String(error)}`); return; }
        }
      }
    });
    saving = task.catch(() => undefined);
    await task;
  }

  async function worker(): Promise<void> {
    while (!stop && queue.length) {
      if (await context.isCancelled()) { stop = true; return; }
      const target = queue.shift()!;
      const image = await generateOne(target);
      if (image) await saveOne(target, image);
      else if (!stop && !(await context.isCancelled())) result.failed += 1;
      done += 1;
      await context.reportProgress(Math.min(99, Math.round(done / targets.length * 100)));
    }
  }

  const workers = Math.max(1, Math.min(IMAGE_PROVIDER_CONCURRENCY[request.provider], targets.length));
  await Promise.all(Array.from({ length: workers }, () => worker()));
  await saving;
  if (await context.isCancelled()) await context.appendLog('Đã hủy theo yêu cầu.');
  await context.appendLog(`Xong: ${result.generated} ảnh mới, ${result.failed} lỗi, ${result.skipped} bỏ qua${result.usdEstimate ? `, chi phí ước tính ~${result.usdEstimate.toFixed(2)} USD` : ''}.`);
  await context.reportProgress(100);
  return result;
}
