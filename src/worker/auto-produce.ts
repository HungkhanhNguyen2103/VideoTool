import { copyFile, mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { flowTitle } from './flow-inbox';
import {
  AUTOPILOT_FLOW_PROVIDER,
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
import { exportScenesJson, importAssetsFromZip } from '../server/modules/asset';
import { assembleDescription } from '../contracts/seo-format';
import { SEO_SECTIONS } from '../contracts/seo';
import { AppError } from '../server/shared/errors';

/** Các bước gọi lại job handler sẵn có; truyền vào để tránh vòng import với registry. */
export type AutoProduceDeps = {
  handlers: () => Record<string, JobHandler>;
  filesDir: () => string;
  keepAwake?: () => () => void;
  /** Báo trạng thái về VCA (chỉ khi yêu cầu có externalId). */
  report?: (report: VcaItemReport) => Promise<void>;
  /** Chế độ AI tự dựng: dựng lại hình từ bản render thường, trả đường dẫn video mới. */
  /** Gửi một dòng nhật ký về thẻ video trên VCA. */
  note?: (id: string, note: string) => Promise<void>;
  aiReel?: (project: ProjectDetail, standardRender: string, build: AutoProduceRequest['build'], context: JobContext) => Promise<{ output: string; aiSegments: number; fallbackSegments: number }>;
  /** Kieu dung "Giai thich (tin tuc)": khuon business-explainer; loi thi giu ban dung thuong. */
  explainer?: (project: ProjectDetail, context: JobContext) => Promise<{ output: string; scenes: number; planned: number; fallback: number }>;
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

/** Thư mục làm ảnh Flow tay cho một video: <thư mục lưu>\_Flow cho anh\<tiêu đề> (không có thư mục lưu: data/flow). */
export function flowDirFor(request: AutoProduceRequest, filesDir: string): string {
  const base = request.outputDir ? path.resolve(request.outputDir) : path.resolve(filesDir, '..', 'flow');
  return path.join(base, '_Flow cho anh', safeFileName(request.title));
}

const FLOW_GUIDE = [
  'ANH CHO VIDEO NAY LAM TAY TREN GOOGLE FLOW',
  '',
  'Cach nhanh: tren VCA bam "Chep prompt", dan vao Prompt Runner (Import Production JSON), Generate All roi Download All.',
  'May tu nhan anh trong thu muc Tai ve (Downloads), du canh thi tu lam tiep.',
  '',
  'Cach tay: tao anh theo prompts.json, dat ten SCENE_###_ten.png (### = so canh), bo anh rieng hoac 1 file .zip vao CHINH thu muc nay,',
  'roi bam "Da co anh, lam tiep" tren VCA.',
  '',
  'Canh nao chua co anh thi may se dung lai o day lan nua va ghi lai prompts.json.',
].join('\r\n');

/** Tệp chữ cạnh video: mọi thứ cần dán khi đăng tay. */
export function publishText(p: NonNullable<AutoProduceResult['publish']>): string {
  return [
    'TIÊU ĐỀ (chọn 1):', ...p.titles.map((t, i) => `${i + 1}. ${t}`), '',
    'MÔ TẢ:', p.description, '',
    'TAG:', p.tags.join(', '), '',
    ...(p.hashtags.length ? ['HASHTAG:', p.hashtags.join(' '), ''] : []),
    ...(p.pinnedComment ? ['BÌNH LUẬN GHIM:', p.pinnedComment, ''] : []),
    ...(p.thumbnails.length ? ['THUMBNAIL:', ...p.thumbnails.map((t, i) => `${i + 1}. Chữ: ${t.text}\n   Prompt ảnh: ${t.prompt}`)] : []),
  ].join('\r\n');
}

const activeImageScenes = (project: ProjectDetail) => project.scenes.filter((scene) => isSceneActive(scene) && scene.assetType === 'image');
const sceneNumbers = (project: ProjectDetail, scenes: ProjectDetail['scenes']) => scenes.map((scene) => project.scenes.indexOf(scene) + 1);

export function createAutoProduceHandler(deps: AutoProduceDeps): JobHandler {
  return async (job, rawContext) => {
    if (await rawContext.isCancelled()) return;
    const noteId = (job.payload as { request?: { externalId?: unknown } } | null)?.request?.externalId;
    // Mọi dòng nhật ký của job cũng gửi về thẻ video trên VCA (không chặn job nếu mạng lỗi).
    const context: JobContext = typeof noteId === 'string' && noteId && deps.note
      ? { ...rawContext, appendLog: async (message: string) => { await rawContext.appendLog(message); await deps.note!(noteId, message).catch(() => undefined); } }
      : rawContext;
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

      // 4a. Ảnh làm tay trên Google Flow: nhập ZIP có sẵn trong thư mục, còn thiếu thì ghi prompts.json và dừng chờ owner.
      if (request.images.provider === AUTOPILOT_FLOW_PROVIDER && activeImageScenes(project).some((scene) => !scene.assetFileId)) {
        await begin('images');
        const dir = flowDirFor(request, deps.filesDir());
        await mkdir(dir, { recursive: true });
        const zips = (await readdir(dir)).filter((name) => /\.zip$/iu.test(name) && !/\.da-nhap\.zip$/iu.test(name)).sort();
        for (const name of zips) {
          const file = path.join(dir, name);
          try {
            const imported = await importAssetsFromZip(projectId, await readFile(file));
            await context.appendLog(`Nhập ${name}: ${imported.updated} ảnh${imported.skipped.length ? `, bỏ qua ${imported.skipped.length} tệp (${imported.skipped.slice(0, 5).join(', ')})` : ''}.`);
            await rename(file, file.replace(/\.zip$/iu, '.da-nhap.zip')).catch(() => undefined);
          } catch (error) {
            await context.appendLog(`Không nhập được ${name}: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
        // Ảnh rời (máy tự chuyển từ thư mục Tải về, hoặc owner bỏ vào): gom thành ZIP trong bộ nhớ rồi nhập như trên.
        const loose = (await readdir(dir)).filter((name) => /^SCENE_\d{3}_.+\.(png|jpe?g|webp)$/iu.test(name)).sort();
        if (loose.length) {
          const zip = new AdmZip();
          for (const name of loose) zip.addFile(name, await readFile(path.join(dir, name)));
          try {
            const imported = await importAssetsFromZip(projectId, zip.toBuffer());
            await context.appendLog(`Nhập ${imported.updated} ảnh Flow từ thư mục${imported.skipped.length ? `, bỏ qua ${imported.skipped.length} tệp (${imported.skipped.slice(0, 5).join(', ')})` : ''}.`);
            const done = path.join(dir, 'da-nhap');
            await mkdir(done, { recursive: true });
            for (const name of loose) await rename(path.join(dir, name), path.join(done, name)).catch(() => undefined);
          } catch (error) {
            await context.appendLog(`Không nhập được ảnh rời: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
        project = await getProject(projectId);
        const missing = sceneNumbers(project, activeImageScenes(project).filter((scene) => !scene.assetFileId));
        if (missing.length) {
          // Chỉ gửi cảnh còn thiếu (đỡ tốn lượt Flow); title có mã video để ảnh tải về tự tìm đúng video.
          const prompts = exportScenesJson(project).filter((p) => missing.includes(p.sceneNumber)).map((p) => ({ ...p, title: flowTitle(projectId, p.title) }));
          await writeFile(path.join(dir, 'prompts.json'), JSON.stringify(prompts, null, 2), 'utf8');
          await writeFile(path.join(dir, 'HUONG-DAN.txt'), FLOW_GUIDE, 'utf8');
          await context.appendLog(`Chờ ảnh từ Google Flow cho scene ${missing.join(', ')}. Thư mục: ${dir}`);
          const waiting: AutoProduceResult = { projectId, renderPath: null, outputPath: null, sceneCount: project.scenes.filter(isSceneActive).length, imageUsdEstimate: 0, waitingFlow: { dir, missing }, aiReel: null, publish: null };
          context.markCommitComplete?.();
          await context.reportProgress(overallProgress('images', 0), waiting);
          await report({ state: 'waiting', step: 'images', progress: overallProgress('images', 0), flow_dir: dir, flow_prompts: JSON.stringify(prompts), flow_missing: missing, flow_have: 0 });
          return waiting;
        }
      }

      // 4. Ảnh AI (2 lượt cho scene còn thiếu).
      if (request.images.provider !== AUTOPILOT_FLOW_PROVIDER && activeImageScenes(project).some((scene) => !scene.assetFileId)) {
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
      let finalPath = renderPath;
      let aiReel: AutoProduceResult['aiReel'] = null;

      // 7b. AI tự dựng hình (tùy chọn). Lỗi thì giữ bản dựng thường, không làm hỏng video.
      if (request.build.mode === 'ai') {
        await begin('ai-build');
        if (!deps.aiReel) await context.appendLog('Máy chưa bật chế độ AI tự dựng; dùng bản dựng thường.');
        else {
          try {
            const r = await deps.aiReel(project, renderPath, request.build, stepContext(context, 'ai-build'));
            finalPath = r.output;
            aiReel = { aiSegments: r.aiSegments, fallbackSegments: r.fallbackSegments };
          } catch (error) {
            if (await cancelled()) return;
            await context.appendLog(`AI tự dựng lỗi, dùng bản dựng thường: ${error instanceof Error ? error.message.slice(0, 500) : String(error)}`);
          }
        }
      }

      // 7b'. Giải thích (tin tức): khuôn lịch / dòng thời gian / ảnh trong khung / viên chữ. Lỗi thì giữ bản dựng thường.
      if (request.build.mode === 'explainer') {
        await begin('ai-build');
        if (!deps.explainer) await context.appendLog('Máy chưa bật kiểu dựng Giải thích; dùng bản dựng thường.');
        else {
          try {
            const r = await deps.explainer(project, stepContext(context, 'ai-build'));
            finalPath = r.output;
            await context.appendLog(`Giải thích xong: ${r.scenes} cảnh (${r.planned} theo AI, ${r.fallback} dự phòng).`);
          } catch (error) {
            if (await cancelled()) return;
            await context.appendLog(`Giải thích lỗi, dùng bản dựng thường: ${error instanceof Error ? error.message.slice(0, 500) : String(error)}`);
          }
        }
      }

      // 7c. Gói đăng YouTube (tiêu đề, mô tả có chương, tag...). Lỗi thì vẫn giao video, chỉ thiếu gói.
      let publish: AutoProduceResult['publish'] = null;
      await begin('seo');
      try {
        await run('seo', 'generate-seo', { sections: SEO_SECTIONS.filter((s) => s !== 'shorts'), ...(request.script.backend === 'cli' ? { backend: 'cli' } : {}) });
        const seoProject = await getProject(projectId);
        const seo = seoProject.seo;
        const chosen = seo.titles.find((t) => t.id === seo.chosenTitleId);
        publish = {
          titles: [...(chosen ? [chosen.text] : []), ...seo.titles.filter((t) => t !== chosen).map((t) => t.text)],
          description: assembleDescription(seo, seoProject),
          tags: seo.tags,
          hashtags: seo.hashtags,
          pinnedComment: seo.pinnedComment,
          thumbnails: seo.thumbnail.ideas.map((idea) => ({ text: idea.overlayText, prompt: idea.imagePrompt })),
        };
      } catch (error) {
        if (await cancelled()) return;
        await context.appendLog(`Chưa soạn được gói đăng: ${error instanceof Error ? error.message.slice(0, 300) : String(error)}`);
      }

      // 8. Chép ra thư mục đã chọn.
      await begin('deliver');
      let outputPath: string | null = null;
      if (request.outputDir) {
        const dir = path.resolve(request.outputDir);
        await mkdir(dir, { recursive: true });
        outputPath = await freePath(dir, safeFileName(request.title));
        await copyFile(finalPath, outputPath);
        if (publish) await writeFile(outputPath.replace(/\.mp4$/u, ' - goi dang.txt'), publishText(publish), 'utf8');
        await context.appendLog(`Đã lưu video: ${outputPath}`);
      } else {
        if (finalPath !== renderPath) outputPath = finalPath;
        await context.appendLog(`Video nằm trong kho của tool: ${finalPath}`);
      }
      const result: AutoProduceResult = {
        projectId,
        renderPath,
        outputPath,
        sceneCount: project.scenes.filter(isSceneActive).length,
        imageUsdEstimate: Math.round(imageUsd * 10_000) / 10_000,
        waitingFlow: null,
        aiReel,
        publish,
      };
      context.markCommitComplete?.();
      await context.reportProgress(100, result);
      await report({ state: 'done', step: 'deliver', progress: 100, output_path: outputPath, render_path: renderPath, publish });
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
