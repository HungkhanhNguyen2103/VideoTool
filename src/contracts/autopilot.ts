import { z } from 'zod';
import { IMAGE_PROVIDERS, imageModelOption } from './image-generation';
import { ASPECT_RATIOS, SCRIPT_PRESET_IDS, VISUAL_STYLE_IDS } from './project';

/** Các bước của quy trình tự động, theo thứ tự chạy. */
export const AUTOPILOT_STEPS = ['script', 'finalize', 'visual-prompts', 'images', 'voiceover', 'align', 'render', 'ai-build', 'seo', 'deliver'] as const;
export type AutopilotStep = (typeof AUTOPILOT_STEPS)[number];
export const AUTOPILOT_STEP_LABELS: Record<AutopilotStep, string> = {
  script: 'Viết kịch bản',
  finalize: 'Duyệt và chốt kịch bản',
  'visual-prompts': 'Tạo visual prompt',
  images: 'Tạo ảnh AI',
  voiceover: 'Đọc giọng',
  align: 'Căn thời gian từng từ',
  render: 'Render video',
  'ai-build': 'AI tự dựng hình',
  seo: 'Soạn gói đăng (tiêu đề, mô tả, tag)',
  deliver: 'Lưu video vào thư mục',
};
/** Tỉ trọng tiến độ (cộng lại 100). */
export const AUTOPILOT_STEP_WEIGHTS: Record<AutopilotStep, number> = {
  script: 18, finalize: 2, 'visual-prompts': 10, images: 30, voiceover: 12, align: 4, render: 8, 'ai-build': 13, seo: 2, deliver: 1,
};

export const AUTOPILOT_JOB_TYPE = 'auto-produce';
/** Ảnh làm tay trên Google Flow: máy dừng ở bước ảnh, ghi prompts.json vào thư mục, chờ owner bỏ ZIP ảnh vào rồi bấm làm tiếp. */
export const AUTOPILOT_FLOW_PROVIDER = 'flow-manual';

export const AutoProduceRequestSchema = z.object({
  title: z.string().trim().min(1).max(120),
  brief: z.string().trim().min(10).max(4000),
  language: z.enum(['vi', 'en']).default('vi'),
  targetDurationSec: z.number().int().min(30).max(3600),
  aspect: z.enum(ASPECT_RATIOS).default('16:9'),
  scriptPresetId: z.enum(SCRIPT_PRESET_IDS).default('documentary'),
  visualStylePresetId: z.enum(VISUAL_STYLE_IDS).default('cinematic'),
  referencesText: z.string().max(20_000).default(''),
  script: z.object({ backend: z.enum(['api', 'cli']).default('api'), cliModel: z.string().trim().min(1).optional() }).strict().default({ backend: 'api' }),
  images: z.object({ provider: z.enum([...IMAGE_PROVIDERS, AUTOPILOT_FLOW_PROVIDER] as const), model: z.string().trim().min(1) }).strict()
    .default({ provider: 'codex-cli', model: 'gpt-image-2' })
    .refine((value) => value.provider === AUTOPILOT_FLOW_PROVIDER || imageModelOption(value.provider, value.model) !== undefined, { message: 'Model ảnh không thuộc nhà cung cấp đã chọn.', path: ['model'] }),
  /** Kiểu dựng: standard = ảnh + chuyển động (nhanh, hàng loạt); ai = đạo diễn Claude + thợ Codex/Claude viết code Remotion theo kỹ năng phong cách;
   *  explainer = khuôn giải thích kiểu tin tức (lịch, dòng thời gian, ảnh trong khung, viên chữ; Hưng 21/11). */
  build: z.object({
    mode: z.enum(['standard', 'ai', 'explainer']).default('standard'),
    style: z.string().regex(/^[a-z0-9][a-z0-9-]{1,60}$/u).default('case-file-explainer'),
    worker: z.enum(['codex', 'claude']).default('codex'),
  }).strict().default({ mode: 'standard', style: 'case-file-explainer', worker: 'codex' }),
  /** Thư mục trên máy để chép video xong vào (tuyệt đối). Trống: giữ trong kho của tool. */
  outputDir: z.string().trim().max(400).optional(),
  /** Mã mục bên VCA, để đối chiếu khi báo trạng thái. */
  externalId: z.string().trim().min(1).max(120).optional(),
}).strict();
export type AutoProduceRequest = z.infer<typeof AutoProduceRequestSchema>;

export const AutoProduceResultSchema = z.object({
  projectId: z.string(),
  renderPath: z.string().nullable(),
  outputPath: z.string().nullable(),
  sceneCount: z.number().int().nonnegative(),
  imageUsdEstimate: z.number().nonnegative(),
  /** Đang chờ ảnh làm tay trên Google Flow (job kết thúc, chạy lại khi owner bấm làm tiếp). */
  waitingFlow: z.object({ dir: z.string(), missing: z.array(z.number().int()) }).nullable().default(null),
  /** Gói đăng YouTube (đăng tay): tiêu đề, mô tả đầy đủ (có chương), tag, hashtag, bình luận ghim, ý tưởng thumbnail. */
  publish: z.object({
    titles: z.array(z.string()),
    description: z.string(),
    tags: z.array(z.string()),
    hashtags: z.array(z.string()),
    pinnedComment: z.string(),
    thumbnails: z.array(z.object({ text: z.string(), prompt: z.string() })),
  }).nullable().default(null),
  /** Kết quả chế độ AI tự dựng: số đoạn AI dựng được / số đoạn phải dùng bản thường. */
  aiReel: z.object({ aiSegments: z.number().int(), fallbackSegments: z.number().int() }).nullable().default(null),
});
export type AutoProduceResult = z.infer<typeof AutoProduceResultSchema>;

/** Trạng thái một lần chạy, đọc từ job + project. */
export const AutopilotRunSchema = z.object({
  jobId: z.string(),
  projectId: z.string(),
  externalId: z.string().nullable(),
  title: z.string(),
  status: z.enum(['queued', 'running', 'done', 'failed', 'cancelled']),
  progress: z.number(),
  step: z.enum(AUTOPILOT_STEPS).nullable(),
  error: z.string().nullable(),
  result: AutoProduceResultSchema.nullable(),
  updatedAt: z.string(),
});
export type AutopilotRun = z.infer<typeof AutopilotRunSchema>;

/** Dòng log bắt đầu bước, để đọc lại bước hiện tại từ log job. */
export function autopilotStepLog(step: AutopilotStep): string {
  const index = AUTOPILOT_STEPS.indexOf(step);
  return `[Bước ${index + 1}/${AUTOPILOT_STEPS.length}] ${AUTOPILOT_STEP_LABELS[step]}`;
}
export function stepFromLogs(logs: readonly string[]): AutopilotStep | null {
  for (let i = logs.length - 1; i >= 0; i -= 1) {
    const match = /^\[Bước (\d+)\//u.exec(logs[i] ?? '');
    if (match) return AUTOPILOT_STEPS[Number(match[1]) - 1] ?? null;
  }
  return null;
}

/** Tiến độ tổng (0..100) khi đang ở bước `step` với tiến độ con `inner` (0..100). */
export function overallProgress(step: AutopilotStep, inner: number): number {
  let before = 0;
  for (const candidate of AUTOPILOT_STEPS) {
    if (candidate === step) break;
    before += AUTOPILOT_STEP_WEIGHTS[candidate];
  }
  const clamped = Math.max(0, Math.min(100, inner));
  return Math.min(99, Math.round(before + AUTOPILOT_STEP_WEIGHTS[step] * clamped / 100));
}

/** Thiết lập chung của một lô (mọi video trong lô dùng chung). */
export const AutoProduceSettingsSchema = AutoProduceRequestSchema.omit({ title: true, brief: true, externalId: true, referencesText: true });
export type AutoProduceSettings = z.infer<typeof AutoProduceSettingsSchema>;

export const AUTOPILOT_RESEARCH_JOB_TYPE = 'autopilot-research';
/** Job nghiên cứu không gắn dự án nào: dùng mã giả này làm projectId. */
export const AUTOPILOT_RESEARCH_PROJECT_ID = 'autopilot';

export const ResearchIdeaSchema = z.object({
  title: z.string().trim().min(1).max(120),
  brief: z.string().trim().min(10).max(4000),
  sources: z.array(z.string().trim().max(400)).max(10).default([]),
  /** Radar: vì sao ý tưởng này hợp (dựa trên công thức của đối thủ). */
  why: z.string().trim().max(600).optional(),
});
export type ResearchIdea = z.infer<typeof ResearchIdeaSchema>;

/** Kết quả gần đây của kênh mình (VCA lấy từ số liệu YouTube): video tốt / kém để radar điều chỉnh. */
export const RadarPerformanceVideoSchema = z.object({
  title: z.string().trim().min(1).max(200),
  views: z.number().nonnegative().nullable().default(null),
  viewsPerDay: z.number().nonnegative().nullable().default(null),
});
export const RadarPerformanceSchema = z.object({
  good: z.array(RadarPerformanceVideoSchema).max(5).default([]),
  weak: z.array(RadarPerformanceVideoSchema).max(5).default([]),
});
export type RadarPerformance = z.infer<typeof RadarPerformanceSchema>;

/** Radar đối thủ: kênh của mình + các kênh đối thủ (link hoặc tên). */
export const RadarRequestSchema = z.object({
  channel: z.string().trim().min(1).max(120),
  competitors: z.array(z.string().trim().min(1).max(300)).min(1).max(20),
  performance: RadarPerformanceSchema.optional(),
}).strict();
export type RadarRequest = z.infer<typeof RadarRequestSchema>;

export const RadarStandoutSchema = z.object({
  title: z.string().trim().min(1).max(200),
  channel: z.string().trim().max(120).default(''),
  views: z.string().trim().max(40).default(''),
  published: z.string().trim().max(40).default(''),
  url: z.string().trim().max(400).default(''),
});
/** "Công thức rút ra" từ đối thủ: tóm tắt, các điểm công thức, video nổi bật. */
export const ResearchInsightsSchema = z.object({
  summary: z.string().trim().max(1500).default(''),
  formula: z.array(z.string().trim().min(1).max(300)).max(12).default([]),
  standouts: z.array(RadarStandoutSchema).max(15).default([]),
});
export type ResearchInsights = z.infer<typeof ResearchInsightsSchema>;

export const ResearchRequestSchema = z.object({
  topic: z.string().trim().min(3).max(2000),
  count: z.number().int().min(1).max(50),
  language: z.enum(['vi', 'en']).default('vi'),
  targetDurationSec: z.number().int().min(30).max(3600),
  avoidTitles: z.array(z.string().max(200)).max(500).default([]),
  cliModel: z.string().trim().min(1).optional(),
  radar: RadarRequestSchema.optional(),
}).strict();
export type ResearchRequest = z.infer<typeof ResearchRequestSchema>;

// ── Giao thức với VCA AI (máy này gọi ra, ký HMAC) ─────────────────────────
export const VcaBatchSchema = z.object({
  id: z.string().min(1).max(80),
  topic: z.string(),
  count: z.number().int().min(1).max(50),
  avoidTitles: z.array(z.string()).default([]),
  settings: AutoProduceSettingsSchema,
  /** Lô radar: nghiên cứu kênh đối thủ để rút công thức và ý tưởng. */
  radar: RadarRequestSchema.optional(),
});
export const VcaItemSchema = z.object({
  id: z.string().min(1).max(80),
  title: z.string(),
  brief: z.string(),
  settings: AutoProduceSettingsSchema,
});
export const VcaTrackedSchema = z.object({ id: z.string(), job_id: z.string() });
export const VcaResumeSchema = VcaItemSchema.extend({ project_id: z.string().min(1) });
export const VcaPollSchema = z.object({
  /** Lô cần nghiên cứu tiêu đề. */
  research: z.array(VcaBatchSchema).default([]),
  /** Video đã có tiêu đề, chờ máy nhận. */
  items: z.array(VcaItemSchema).default([]),
  /** Video VCA đang coi là đã giao (để đối chiếu trạng thái thật). */
  tracked: z.array(VcaTrackedSchema).default([]),
  /** Video owner yêu cầu huỷ. */
  cancel: z.array(VcaTrackedSchema).default([]),
  /** Video chờ ảnh Flow mà owner đã bấm "làm tiếp". */
  resume: z.array(VcaResumeSchema).default([]),
  /** VCA cần số liệu YouTube mới của các kênh (bảng số liệu + radar tuần sau). */
  stats: z.boolean().default(false),
});
export type VcaPoll = z.infer<typeof VcaPollSchema>;
/** Job gom số liệu YouTube (chỉ đọc) của các kênh đã kết nối rồi gửi về VCA. */
export const AUTOPILOT_STATS_JOB_TYPE = 'autopilot-stats';
export type VcaStatsWindow = { views: number | null; watchMinutes: number | null; subsGained: number | null };
export type VcaStatsVideo = {
  id: string; title: string; publishedAt: string | null; durationSec: number; isShort: boolean;
  views: number | null; likes: number | null; comments: number | null; viewsPerDay: number | null; avgViewPct: number | null;
};
/** Bản tóm tắt một kênh YouTube gửi VCA: không có token, email hay đường dẫn trên máy. */
export type VcaChannelStats = {
  youtubeChannelId: string; title: string; handle: string; subscribers: number | null;
  last28: VcaStatsWindow; previous28: VcaStatsWindow; syncedAt: string | null; error: string; videos: VcaStatsVideo[];
};
export const VcaWaitSchema = z.object({ timeout: z.boolean(), boot: z.string(), seq: z.number() });

export type VcaItemReport = {
  id: string;
  state: 'queued' | 'running' | 'waiting' | 'done' | 'failed' | 'cancelled';
  step?: AutopilotStep | null;
  progress?: number;
  error?: string | null;
  output_path?: string | null;
  render_path?: string | null;
  flow_dir?: string | null;
  /** prompts.json (Flow) để owner tải trên VCA. */
  flow_prompts?: string | null;
  /** Ảnh Flow: số cảnh đã nhận, cảnh còn thiếu; flow_ready = đủ ảnh, VCA cho làm tiếp. */
  flow_have?: number;
  flow_missing?: number[];
  flow_ready?: boolean;
  publish?: AutoProduceResult['publish'];
};
