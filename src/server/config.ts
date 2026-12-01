import { z } from 'zod';
import { AI_PROVIDERS } from '../contracts/project';

export const REMOTION_H264_CRF = 22;

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  MONGODB_URI: z.string().min(1).default('mongodb://127.0.0.1:27017'),
  MONGODB_DB: z.string().min(1).default('video_tool'),
  FILES_DIR: z.string().min(1).default('./data/files'),
  CLAUDE_CLI_PATH: z.string().trim().min(1).default('claude'),
  CLAUDE_CLI_TIMEOUT_MS: z.coerce.number().int().positive().default(600_000),
  CLAUDE_CLI_MAX_OUTPUT_BYTES: z.coerce.number().int().positive().max(100_000_000).default(2_000_000),
  REMOTION_PUBLIC_DIR: z.string().min(1).default('./data/remotion-public'),
  REMOTION_CONCURRENCY: z.preprocess((value) => value === '' ? undefined : value, z.coerce.number().int().positive().optional()),
  REMOTION_CRF: z.preprocess((value) => value === '' ? undefined : value, z.coerce.number().int().min(0).max(51).catch(REMOTION_H264_CRF).default(REMOTION_H264_CRF)),
  WORKER_POLL_MS: z.coerce.number().int().min(100).default(2000),
  AI_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),
  DEEPSEEK_API_KEY: z.string().default(''),
  ANTHROPIC_API_KEY: z.string().default(''),
  DEFAULT_AI_PROVIDER: z.enum(AI_PROVIDERS).default('deepseek'),
  TTS_API_URL: z.string().url().default('http://127.0.0.1:8000/api/tts'),
  TTS_DEFAULT_VOICE: z.string().default('Truc Ly'),
  TTS_REF_AUDIO_PATH: z.string().min(1).default('./lib/speech/audio.WAV'),
  TTS_REF_AUDIO_TEXT: z.string().min(1).default('Ai cũng biết Quang Trung là người đánh tan 29 vạn quân Thanh chỉ trong 5 ngày tết.'),
  TTS_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
  // Nơi đọc giọng: local = máy chủ Python trên máy này (TTS_API_URL); vca = VieNeu trên VPS2 qua VCA (cần VCA_URL + VCA_LINK_SECRET),
  // lỗi thì tự đọc bằng máy này. TTS_VCA_VOICE: "v:<id>" (giọng nhân bản ở trang Giọng đọc) hoặc "p:<tên giọng có sẵn>"; trống = theo giọng của dự án.
  TTS_PROVIDER: z.enum(['local', 'vca']).catch('local').default('local'),
  TTS_VCA_VOICE: z.string().trim().default(''),
  TTS_VCA_TIMEOUT_MS: z.coerce.number().int().positive().default(900_000),
  ALIGN_API_URL: z.string().url().default('http://127.0.0.1:8000/api/align'),
  ALIGN_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),
  DEPTH_API_URL: z.string().url().default('http://127.0.0.1:8000/api/depth'),
  DEPTH_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),
  FFMPEG_PATH: z.string().min(1).default('ffmpeg'),
  FFPROBE_PATH: z.string().min(1).default('ffprobe'),
  FREESOUND_API_KEY: z.string().default(''),
  GEMINI_API_KEY: z.string().default(''),
  OPENAI_API_KEY: z.string().default(''),
  XAI_API_KEY: z.string().default(''),
  CODEX_CLI_PATH: z.string().trim().min(1).default('codex'),
  // Antigravity CLI (gói Google AI Pro) dùng cho nghiên cứu / radar đối thủ; lỗi hoặc treo thì tự chuyển sang Claude Code.
  AGY_PATH: z.string().trim().min(1).default('agy'),
  AGY_TIMEOUT_MS: z.coerce.number().int().positive().default(300_000),
  IMAGE_API_TIMEOUT_MS: z.coerce.number().int().positive().default(180_000),
  IMAGE_CLI_TIMEOUT_MS: z.coerce.number().int().positive().default(420_000),
  // Kết nối với VCA AI (Phòng Video). Trống = không kết nối. Khoá do scripts\video-link.ps1 bên VCA ghi, không dán tay.
  VCA_URL: z.string().trim().default(''),
  VCA_LINK_SECRET: z.string().trim().default(''),
  // Ảnh Google Flow: thư mục Prompt Runner tải ảnh về (trống = thư mục Downloads của Windows). "off" = tắt tự nhận.
  FLOW_DOWNLOADS_DIR: z.string().trim().default(''),
  GOOGLE_OAUTH_CLIENT_ID: z.string().default(''),
  GOOGLE_OAUTH_CLIENT_SECRET: z.string().default(''),
  YOUTUBE_TOKEN_ENCRYPTION_KEY: z.string().default(''),
});

export type Config = z.infer<typeof EnvSchema>;

/** Thrown for invalid environment. main.ts prints only the message (no stack). */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

/** Parse and validate env once at startup; fail fast with a readable list of problems. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (parsed.success) return parsed.data;
  const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.') || '(env)'}: ${i.message}`);
  throw new ConfigError(`Invalid environment configuration:\n${lines.join('\n')}\nCheck your .env file (see .env.example).`);
}
