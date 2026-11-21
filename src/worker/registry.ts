import { z } from 'zod';
import type { JobHandler } from '../server/modules/job';
import { handleCliRegeneration, handleFinalQa, handleGenerateScript, handleGenerateVisualPrompts, handleSplitScenes } from '../server/modules/script';
import { getProject } from '../server/modules/project';
import { generateSeoPackage } from '../server/modules/seo';
import { SEO_SECTIONS, type SeoSection } from '../contracts/seo';
import { alignProjectWordTimings, analyzeProjectPopups, autoAnalyzeProjectPopupsIfStale, generateProjectDepthMaps, generateSceneDepthMap, generateProjectSfx, generateProjectVoiceovers, PopupAnalysisRequestSchema, renderFullProject } from '../server/modules/video';
import { AiRequestError } from '../server/shared/ai/errors';
import { logger } from '../server/shared/logger';
import { isSceneActive } from '../contracts/scene-active';
import { collectYoutubeVcaStats, generateYoutubeReviewV2, generateYoutubeVideoIdeas, syncYoutubeChannel } from '../server/modules/youtube';
import { YoutubeIdeasJobPayloadSchema } from '../contracts/youtube-ideas';
import { loadConfig } from '../server/config';
import { CLAUDE_CLI_DEFAULT_MODEL } from '../contracts/claude-cli';
import { isAiModelForProvider } from '../contracts/ai-models';
import { AppError } from '../server/shared/errors';
import { createClaudeCliChat } from '../server/shared/claude-cli/cli-chat';
import { handleGenerateImages } from '../server/modules/asset';
import { createAutoProduceHandler } from './auto-produce';
import { buildAiReel } from './ai-reel/build';
import { runAgent } from './ai-reel/agent';
import { buildExplainer } from './explainer/build';
import { runRepoScript } from './explainer/scripts';
import { createFfmpeg } from './ai-reel/media';
import { findFileById } from '../server/modules/file-store';
import path from 'node:path';
import { keepSystemAwake } from './keep-awake';
import { AUTOPILOT_JOB_TYPE, AUTOPILOT_RESEARCH_JOB_TYPE, AUTOPILOT_RESEARCH_PROJECT_ID, AUTOPILOT_STATS_JOB_TYPE, ResearchRequestSchema } from '../contracts/autopilot';
import { chatWithFallback, reportVcaItem, reportVcaItemNote, reportVcaResearch, reportVcaResearchNote, reportVcaStats, researchIdeas, researchRadar } from '../server/modules/autopilot';
import { formatChatMessages } from '../server/shared/claude-cli/cli-chat';
import { runAgy } from '../server/shared/agy/agy-runner';
import { CLAUDE_CLI_READ_TOOLS } from '../server/shared/claude-cli/cli-runner';

function projectIdFrom(job: { payload: unknown }): string {
  const projectId = (job.payload as { projectId?: unknown } | null)?.projectId;
  if (typeof projectId !== 'string' || !projectId) throw new Error('Job payload is missing projectId.');
  return projectId;
}

const handleGenerateVoiceover: JobHandler = async (job, context) => {
  if (await context.isCancelled()) return;
  const payload = job.payload as { startSceneId?: unknown };
  return generateProjectVoiceovers(projectIdFrom(job), context.appendLog, context.reportProgress, {
    startSceneId: typeof payload.startSceneId === 'string' ? payload.startSceneId : undefined,
    isCancelled: context.isCancelled,
  });
};

const handleAlignWordTimings: JobHandler = async (job, context) => {
  if (await context.isCancelled()) return;
  const projectId = projectIdFrom(job);
  const result = await alignProjectWordTimings(projectId, context.appendLog, context.reportProgress, context.isCancelled);
  if (await context.isCancelled()) return;
  await autoAnalyzeProjectPopupsIfStale(projectId, context.appendLog);
  return result;
};

const handleAnalyzePopups: JobHandler = async (job, context) => {
  if (await context.isCancelled()) return;
  const payload = job.payload as { backend?: unknown; density?: unknown; cliModel?: unknown };
  return analyzeProjectPopups(projectIdFrom(job), PopupAnalysisRequestSchema.parse({
    backend: payload.backend,
    density: payload.density,
    ...(typeof payload.cliModel === 'string' ? { cliModel: payload.cliModel } : {}),
  }), context);
};

const handleGenerateAllSfx: JobHandler = async (job, context) => {
  if (await context.isCancelled()) return;
  const payload = job.payload as { onlyMissing?: unknown };
  return generateProjectSfx(projectIdFrom(job), context.appendLog, context.reportProgress, { onlyMissing: payload.onlyMissing === true });
};

const handleGenerateDepthMaps: JobHandler = async (job, context) => {
  if (await context.isCancelled()) return;
  return generateProjectDepthMaps(projectIdFrom(job), context.appendLog, context.reportProgress, context.isCancelled);
};

const handleGenerateDepthMap: JobHandler = async (job, context) => {
  if (await context.isCancelled()) return;
  const payload = job.payload as { projectId?: unknown; sceneId?: unknown };
  if (typeof payload.sceneId !== 'string' || !payload.sceneId) throw new Error('Job payload is missing sceneId.');
  const loaded = await getProject(projectIdFrom(job));
  const scene = loaded.scenes.find((candidate) => candidate.id === payload.sceneId);
  if (!scene) return;
  if (!isSceneActive(scene)) {
    await context.appendLog(`Scene ${loaded.scenes.findIndex((candidate) => candidate.id === scene.id) + 1}: đang tắt, bỏ qua tạo depth map; skippedInactive: 1.`);
    await context.reportProgress(100);
    return { skipped: 1, skippedInactive: 1 };
  }
  return { outcome: await generateSceneDepthMap(projectIdFrom(job), scene), skippedInactive: 0 };
};

const handleRenderFullVideo: JobHandler = async (job, context) => {
  if (await context.isCancelled()) return;
  const payload = job.payload as { draft?: unknown };
  return renderFullProject(projectIdFrom(job), context.appendLog, context.reportProgress, payload.draft === true ? { draft: true } : undefined);
};

const handleGenerateSeo: JobHandler = async (job, context) => {
  if (await context.isCancelled()) return;
  const payload = job.payload as { sections?: unknown; backend?: unknown; cliModel?: unknown };
  const sections = Array.isArray(payload.sections)
    ? payload.sections as SeoSection[]
    : [...SEO_SECTIONS];
  const projectId = projectIdFrom(job);
  if (payload.backend !== undefined && payload.backend !== 'api' && payload.backend !== 'cli') {
    throw new AppError('Backend tạo gói SEO không hợp lệ.', 422, 'validation_error');
  }
  if (payload.cliModel !== undefined && (typeof payload.cliModel !== 'string' || !isAiModelForProvider('claude', payload.cliModel))) {
    throw new AppError('Model Claude CLI không còn khả dụng; hãy chọn model khác.', 422, 'AI_MODEL_UNAVAILABLE');
  }
  if (payload.backend === 'cli') {
    const config = loadConfig();
    const backend = await createClaudeCliChat({
      projectId,
      chapterId: 'seo-generation',
      label: 'SEO',
      model: typeof payload.cliModel === 'string' ? payload.cliModel : CLAUDE_CLI_DEFAULT_MODEL,
      config,
      context,
    });
    await generateSeoPackage(projectId, sections, context, { kind: 'cli', model: backend.model, chat: backend.chat });
    return;
  }
  await generateSeoPackage(projectId, sections, context);
};

const handleYoutubeSync: JobHandler = async (job, context) => {
  if (await context.isCancelled()) return;
  const payload = job.payload as { channelProfileId?: unknown };
  const profileId = typeof payload.channelProfileId === 'string' ? payload.channelProfileId : job.projectId;
  return syncYoutubeChannel(profileId, context);
};

const handleYoutubeReview: JobHandler = async (job, context) => {
  if (await context.isCancelled()) return;
  const payload = z.object({
    channelId: z.string().min(1),
    target: z.enum(['channel', 'video']),
    videoId: z.string().min(1).optional(),
    backend: z.enum(['cli', 'api']).default('cli'),
    cliModel: z.string().min(1).optional(),
  }).strict().refine((value) => value.target !== 'video' || Boolean(value.videoId), { message: 'videoId is required for a video review.' }).parse(job.payload);
  if (payload.cliModel !== undefined && !isAiModelForProvider('claude', payload.cliModel)) {
    throw new AppError('Model Claude CLI không còn khả dụng; hãy chọn model khác.', 422, 'AI_MODEL_UNAVAILABLE');
  }
  return generateYoutubeReviewV2({
    profileId: payload.channelId,
    target: payload.target,
    ...(payload.videoId ? { videoId: payload.videoId } : {}),
    request: { backend: payload.backend, ...(payload.cliModel ? { cliModel: payload.cliModel } : {}) },
    context,
    config: loadConfig(),
  });
};

const handleYoutubeVideoIdeas: JobHandler = async (job, context) => {
  if (await context.isCancelled()) return;
  const payload = YoutubeIdeasJobPayloadSchema.parse(job.payload);
  const { channelId, ...request } = payload;
  return generateYoutubeVideoIdeas({ profileId: channelId, request, context, config: loadConfig() });
};

const handleGenerateScriptWithLogging: JobHandler = async (job, context) => {
  try {
    await handleGenerateScript(job, context);
  } catch (error) {
    if (error instanceof AiRequestError) {
      logger.error('AI request failed.', {
        provider: error.provider,
        status: error.status,
        message: error.message,
      });
    }
    throw error;
  }
};

export const jobHandlers: Record<string, JobHandler> = {
  'generate-script': handleGenerateScriptWithLogging,
  'generate-visual-prompts': handleGenerateVisualPrompts,
  'split-scenes': handleSplitScenes,
  'final-qa': handleFinalQa,
  'regenerate-chapters-claude-cli': handleCliRegeneration,
  'generate-voiceover': handleGenerateVoiceover,
  'align-word-timings': handleAlignWordTimings,
  'analyze-popups': handleAnalyzePopups,
  'generate-all-sfx': handleGenerateAllSfx,
  'generate-images': handleGenerateImages,
  'generate-depth-maps': handleGenerateDepthMaps,
  'generate-depth-map': handleGenerateDepthMap,
  'render-full-video': handleRenderFullVideo,
  'generate-seo': handleGenerateSeo,
  'youtube-sync': handleYoutubeSync,
  'youtube-review': handleYoutubeReview,
  'video-ideas': handleYoutubeVideoIdeas,
};

jobHandlers[AUTOPILOT_JOB_TYPE] = createAutoProduceHandler({
  handlers: () => jobHandlers,
  filesDir: () => loadConfig().FILES_DIR,
  keepAwake: () => keepSystemAwake(),
  report: reportVcaItem,
  note: reportVcaItemNote,
  aiReel: (project, standardRender, build, context) => {
    const config = loadConfig();
    return buildAiReel(project, standardRender, { style: build.style, worker: build.worker }, context, {
      workspace: path.resolve(process.cwd(), 'ai-reel'),
      ffmpeg: createFfmpeg(config.FFMPEG_PATH),
      sceneImage: async (sceneId) => {
        const scene = project.scenes.find((s) => s.id === sceneId);
        const file = scene?.assetFileId && scene.assetType === 'image' ? await findFileById(scene.assetFileId) : null;
        return file ? path.resolve(config.FILES_DIR, file.storedPath) : null;
      },
    });
  },
  // Kieu dung "Giai thich (tin tuc)" (Hung 21/11): giong VieNeu + moc tu cua du an -> khuon business-explainer.
  explainer: (project, context) => {
    const config = loadConfig();
    return buildExplainer(project, context, {
      workRoot: path.resolve(config.FILES_DIR, '..', 'explainer'),
      sceneImage: async (sceneId) => {
        const scene = project.scenes.find((s) => s.id === sceneId);
        const file = scene?.assetFileId && scene.assetType === 'image' ? await findFileById(scene.assetFileId) : null;
        return file ? path.resolve(config.FILES_DIR, file.storedPath) : null;
      },
      // Hai cong cu dong lenh cua business-explainer (chay rieng bang tsx, khong gop vao worker).
      exportVoice: async (projectId, runDir) => { await runRepoScript('src/remotion/business-explainer/export-run-voice.ts', ['--project', projectId, '--run-dir', runDir, '--api-base', `http://127.0.0.1:${config.PORT}`], 10 * 60_000); },
      runAgent,
      render: async (args) => { await runRepoScript('src/remotion/business-explainer/render-from-run.ts', args, 60 * 60_000); return {}; },
    });
  },
});

// Nghiên cứu tiêu đề / radar đối thủ cho một lô của Phòng Video.
// Nguồn chính: Antigravity CLI (agy, gói Google AI Pro); lỗi/treo/hết lượt thì chuyển sang Claude CLI (WebSearch/WebFetch chỉ-đọc).
jobHandlers[AUTOPILOT_RESEARCH_JOB_TYPE] = async (job, context) => {
  const payload = job.payload as { batchId?: unknown; research?: unknown };
  const batchId = typeof payload.batchId === 'string' ? payload.batchId : '';
  try {
    const request = ResearchRequestSchema.parse(payload.research);
    const config = loadConfig();
    // Mỗi dòng nhật ký của job cũng gửi về thẻ lô trên VCA (Hưng 18/11: xem được máy đang làm gì).
    const log = async (message: string) => { await context.appendLog(message); if (batchId) await reportVcaResearchNote(batchId, message); };
    const controller = new AbortController();
    const agy = async (messages: Parameters<typeof formatChatMessages>[0]) => {
      if (await context.isCancelled()) controller.abort();
      return runAgy(`${formatChatMessages(messages)}\n\nReturn only the JSON object, no commentary, no code fences.`, { agyPath: config.AGY_PATH, timeoutMs: config.AGY_TIMEOUT_MS, signal: controller.signal });
    };
    const chat = chatWithFallback(agy, async () => {
      const claude = await createClaudeCliChat({
        projectId: AUTOPILOT_RESEARCH_PROJECT_ID,
        chapterId: 'research',
        label: request.radar ? 'radar đối thủ Phòng Video' : 'nghiên cứu Phòng Video',
        ...(request.cliModel ? { model: request.cliModel } : {}),
        tools: CLAUDE_CLI_READ_TOOLS,
        config,
        context,
      });
      return (messages) => claude.chat(messages, { stepLabel: 'research' });
    }, log);
    if (request.radar) {
      await log(`Radar đối thủ cho kênh "${request.radar.channel.slice(0, 60)}" (${request.radar.competitors.length} đối thủ): cần ${request.count} ý tưởng.`);
      const { ideas, insights } = await researchRadar(request, chat, log);
      if (batchId) await reportVcaResearch(batchId, { ideas, insights });
      await context.reportProgress(100);
      return { ideas, insights };
    }
    await log(`Nghiên cứu "${request.topic.slice(0, 80)}": cần ${request.count} ý tưởng.`);
    const ideas = await researchIdeas(request, chat, log);
    if (batchId) await reportVcaResearch(batchId, { ideas });
    await context.reportProgress(100);
    return { ideas };
  } catch (error) {
    if (batchId) await reportVcaResearch(batchId, { error: error instanceof Error ? error.message.slice(0, 500) : String(error) }).catch(() => undefined);
    throw error;
  }
};

// Số liệu YouTube cho Phòng Video: đồng bộ (chỉ đọc) các kênh đã kết nối rồi gửi bản tóm tắt về VCA.
jobHandlers[AUTOPILOT_STATS_JOB_TYPE] = async (_job, context) => {
  try {
    const { channels, skipped } = await collectYoutubeVcaStats(context);
    await reportVcaStats({ channels, skipped, ...(channels.length ? {} : { error: 'Chưa có kênh nào kết nối YouTube trong video-tool (mục Kênh → Kết nối YouTube).' }) });
    return { channels: channels.length, skipped };
  } catch (error) {
    await reportVcaStats({ channels: [], error: error instanceof Error ? error.message.slice(0, 300) : String(error) }).catch(() => undefined);
    throw error;
  }
};
