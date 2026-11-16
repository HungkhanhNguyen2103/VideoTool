import { copyFile, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  AUTOPILOT_STEPS,
  AutoProduceRequestSchema,
  autopilotStepLog,
  overallProgress,
  type AutoProduceRequest,
  type AutoProduceResult,
  type AutopilotStep,
  type VcaItemReport,
} from '../contracts/autopilot';
import { ImageGenerationResultSchema } from '../contracts/image-generation';
import { isSceneActive } from '../contracts/scene-active';
import type { ProjectDetail } from '../contracts/project';
import type { JobContext, JobHandler } from '../server/modules/job';
import { getProject, patchProjectScene } from '../server/modules/project';
import { finalizeScript, patchChapter } from '../server/modules/script';
import { findFileById } from '../server/modules/file-store';
import { AppError } from '../server/shared/errors';

/** Các bước gọi lại job handler sẵn có; truyền vào để tránh vòng import với registry. */
export type AutoProduceDeps = {
  handlers: () => Record<string, JobHandler>;
  filesDir: () => string;
  keepAwake?: () => () => void;
  /** Báo trạng thái về VCA (chỉ khi yêu cầu có externalId). */
  report?: (report: VcaItemReport) => Promise<void>;
};

type Job = Parameters<JobHandler>[0];

function stepContext(context: JobContext, step: AutopilotStep): JobContext {
  return {
    appendLog: context.appendLog,
    isCancelled: context.isCancelled,
    reportProgress: (pct) => context.reportProgress(overallProgress(step, pct)),
  };
}

export function safeFileName(title: string): string {
  const cleaned = title.normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f]/gu, ' ').replace(/\s+/gu, ' ').trim().replace(/[. ]+$/u, '');
  return (cleaned || 'video').slice(0, 100);
}

async function freePath(dir: string, base: string): Promise<string> {
  for (let n = 1; n < 1000; n += 1) {
    const candidate = path.join(dir, `${base}${n === 1 ? '' : ` (${n})`}.mp4`);
    try { await stat(candidate); } catch { return candidate; }
  }
  throw new AppError('Không tìm được tên tệp trống trong thư mục lưu video.', 500, 'OUTPUT_NAME_EXHAUSTED');
}

const activeImageScenes = (project: ProjectDetail) => project.scenes.filter((scene) => isSceneActive(scene) && scene.assetType === 'image');
const sceneNumbers = (project: ProjectDetail, scenes: ProjectDetail['scenes']) => scenes.map((scene) => project.scenes.indexOf(scene) + 1);

export function createAutoProduceHandler(deps: AutoProduceDeps): JobHandler {
  return async (job, context) => {
    if (await context.isCancelled()) return;
    const payload = job.payload as { projectId?: unknown; request?: unknown };
    if (typeof payload.projectId !== 'string' || !payload.projectId) throw new Error('Job payload is missing projectId.');
    const projectId = payload.projectId;
    const request: AutoProduceRequest = AutoProduceRequestSchema.parse(payload.request);
    const handlers = deps.handlers();
    const release = deps.keepAwake?.() ?? (() => undefined);
    let imageUsd = 0;

    const run = async (step: AutopilotStep, type: string, extra: Record<string, unknown> = {}): Promise<unknown> => {
      const handler = handlers[type];
      if (!handler) throw new Error(`Thiếu handler ${type}.`);
      const child: Job = { ...job, type, payload: { projectId, ...extra } };
      return handler(child, stepContext(context, step));
    };
    const externalId = request.externalId;
    const report = async (value: Omit<VcaItemReport, 'id'>) => {
      if (externalId && deps.report) await deps.report({ id: externalId, ...value }).catch(() => undefined);
    };
    let current: AutopilotStep | null = null;
    const begin = async (step: AutopilotStep) => {
      current = step;
      await context.appendLog(autopilotStepLog(step));
      await context.reportProgress(overallProgress(step, 0));
      await report({ state: 'running', step, progress: overallProgress(step, 0) });
    };
    const cancelled = () => context.isCancelled();

    try {
      // 1. Kịch bản (chạy tiếp nếu lần trước dừng giữa chừng).
      let project = await getProject(projectId);
      if (project.scenes.length === 0) {
        await begin('script');
        const incomplete = project.chapters.length === 0 || project.chapters.some((chapter) => !chapter.paragraphs.some((p) => p.trim()));
        if (incomplete) {
          await run('script', 'generate-script', {
            ...(project.chapters.length > 0 ? { resume: true } : {}),
            ...(request.script.backend === 'cli' ? { backend: 'cli', ...(request.script.cliModel ? { cliModel: request.script.cliModel } : {}) } : {}),
          });
          if (await cancelled()) return;
          project = await getProject(projectId);
        }
        const empty = project.chapters.filter((chapter) => !chapter.paragraphs.some((p) => p.trim()));
        if (project.chapters.length === 0 || empty.length) {
          throw new AppError(project.chapters.length === 0 ? 'AI chưa viết được kịch bản.' : `Kịch bản còn ${empty.length} chương trống.`, 422, 'AUTOPILOT_SCRIPT_INCOMPLETE');
        }

        // 2. Tự duyệt toàn bộ chương rồi chốt thành scene.
        await begin('finalize');
        for (const chapter of project.chapters) {
          if (chapter.status !== 'approved') await patchChapter(projectId, chapter.id, { status: 'approved' });
        }
        await finalizeScript(projectId);
        project = await getProject(projectId);
        await context.appendLog(`Đã chốt ${project.scenes.length} scene từ ${project.chapters.length} chương.`);
      }
      if (await cancelled()) return;

      // 3. Visual prompt; scene còn trống sau 2 lượt thì dùng lời dẫn làm mô tả.
      if (activeImageScenes(project).some((scene) => !scene.visualPrompt.trim())) {
        await begin('visual-prompts');
        for (let attempt = 0; attempt < 2; attempt += 1) {
          await run('visual-prompts', 'generate-visual-prompts');
          if (await cancelled()) return;
          project = await getProject(projectId);
          if (!activeImageScenes(project).some((scene) => !scene.visualPrompt.trim())) break;
        }
        for (const scene of activeImageScenes(project).filter((candidate) => !candidate.visualPrompt.trim())) {
          await patchProjectScene(projectId, scene.id, { visualPrompt: `Illustration for this narration: ${scene.narration.trim()}` });
          await context.appendLog(`Scene ${project.scenes.indexOf(scene) + 1}: AI không tạo được visual prompt, dùng lời dẫn thay thế.`);
        }
        project = await getProject(projectId);
      }

      // 4. Ảnh AI (2 lượt cho scene còn thiếu).
      if (activeImageScenes(project).some((scene) => !scene.assetFileId)) {
        await begin('images');
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const result = ImageGenerationResultSchema.safeParse(await run('images', 'generate-images', {
            provider: request.images.provider, model: request.images.model, scope: 'missing', useStyleReferences: true,
          }));
          if (result.success) imageUsd += result.data.usdEstimate;
          if (await cancelled()) return;
          project = await getProject(projectId);
          if (!activeImageScenes(project).some((scene) => !scene.assetFileId)) break;
          if (result.success && result.data.stoppedEarly) break;
        }
        const missing = sceneNumbers(project, activeImageScenes(project).filter((scene) => !scene.assetFileId));
        if (missing.length) throw new AppError(`Chưa tạo được ảnh cho scene ${missing.join(', ')}. Xem log bước ảnh.`, 422, 'AUTOPILOT_IMAGES_MISSING');
      }

      // 5–6. Giọng đọc và căn thời gian từng từ.
      await begin('voiceover');
      await run('voiceover', 'generate-voiceover');
      if (await cancelled()) return;
      project = await getProject(projectId);
      const silent = sceneNumbers(project, project.scenes.filter((scene) => isSceneActive(scene) && !scene.audioFileId));
      if (silent.length) throw new AppError(`Chưa đọc được giọng cho scene ${silent.join(', ')}.`, 422, 'AUTOPILOT_VOICE_MISSING');
      await begin('align');
      await run('align', 'align-word-timings');
      if (await cancelled()) return;

      // 7. Render.
      await begin('render');
      await run('render', 'render-full-video');
      if (await cancelled()) return;
      project = await getProject(projectId);
      const renderFile = project.renderFileId ? await findFileById(project.renderFileId) : null;
      if (!renderFile) throw new AppError('Render xong nhưng không thấy tệp video.', 500, 'AUTOPILOT_RENDER_MISSING');
      const renderPath = path.resolve(deps.filesDir(), renderFile.storedPath);

      // 8. Chép ra thư mục đã chọn.
      await begin('deliver');
      let outputPath: string | null = null;
      if (request.outputDir) {
        const dir = path.resolve(request.outputDir);
        await mkdir(dir, { recursive: true });
        outputPath = await freePath(dir, safeFileName(request.title));
        await copyFile(renderPath, outputPath);
        await context.appendLog(`Đã lưu video: ${outputPath}`);
      } else {
        await context.appendLog(`Video nằm trong kho của tool: ${renderPath}`);
      }
      const result: AutoProduceResult = {
        projectId,
        renderPath,
        outputPath,
        sceneCount: project.scenes.filter(isSceneActive).length,
        imageUsdEstimate: Math.round(imageUsd * 10_000) / 10_000,
      };
      context.markCommitComplete?.();
      await context.reportProgress(100, result);
      await report({ state: 'done', step: 'deliver', progress: 100, output_path: outputPath, render_path: renderPath });
      await context.appendLog(`Hoàn tất ${AUTOPILOT_STEPS.length}/${AUTOPILOT_STEPS.length} bước.`);
      return result;
    } catch (error) {
      if (!(await context.isCancelled())) await report({ state: 'failed', step: current, error: error instanceof Error ? error.message.slice(0, 500) : String(error) });
      throw error;
    } finally {
      release();
    }
  };
}
