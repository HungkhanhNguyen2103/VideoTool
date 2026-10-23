import { z } from 'zod';
import { AI_PROVIDERS } from '../../../contracts/project';
import type { ProjectDetail } from '../../../contracts/project';
import { ProjectDetailSchema } from '../../../contracts/project';
import { ChapterDocSchema, ChapterSnapshotSchema, ScriptQualitySummarySchema, type ChapterDoc, type ChapterSnapshot, type GenerateScriptRequest, type ScriptQualitySummary } from '../../../contracts/script';
import { ClaudeCliStatusSchema, type CliRegenerateRequest, type ClaudeCliStatus } from '../../../contracts/script';
import { apiRequest } from '../../shared/api-client';

export type { ChapterSnapshot } from '../../../contracts/script';

export type SseFrame = { event: string; data: string };

export function parseSseFrames(input: string): { frames: SseFrame[]; remainder: string } {
  const chunks = input.split('\n\n');
  const remainder = chunks.pop() ?? '';
  const frames: SseFrame[] = [];
  for (const chunk of chunks) {
    let event = 'message';
    const data: string[] = [];
    for (const line of chunk.split('\n')) {
      if (line.startsWith(':')) continue;
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
    }
    if (data.length) frames.push({ event, data: data.join('\n') });
  }
  return { frames, remainder };
}

const ChaptersResponseSchema = z.object({ chapters: z.array(ChapterDocSchema) });
const ManualScriptImportResponseSchema = z.object({ project: ProjectDetailSchema, quality: ScriptQualitySummarySchema });
const ManualChapterImportResponseSchema = z.object({ chapter: ChapterDocSchema, quality: ScriptQualitySummarySchema });
const JobResponseSchema = z.object({ jobId: z.string() });
const HistoryResponseSchema = z.array(ChapterSnapshotSchema.extend({ takenAt: z.coerce.date() }));
const ManualPromptResponseSchema = z.object({ prompt: z.string(), promptVersion: z.string() });
export const QA_ISSUE_TYPES = ['REPETITION', 'CONTRADICTION', 'DEAD_CHAPTER', 'POSSIBLE_FILLER', 'WEAK_HOOK', 'FLAT_PACING', 'PREMATURE_REVEAL', 'UNRESOLVED_LOOP', 'WEAK_PAYOFF', 'AWKWARD_TRANSITION', 'TONE_DRIFT', 'CREDIBILITY_RISK'] as const;
export const QA_SEVERITIES = ['low', 'medium', 'high'] as const;
export const QA_SUGGESTED_ACTIONS = ['REMOVE_DUPLICATION', 'REGENERATE', 'SHORTEN', 'MOVE_REVEAL', 'REVIEW_FACT'] as const;
const QA_REVIEWER_PROVIDERS = [...AI_PROVIDERS, 'manual'] as const;
const QAIssueSchema = z.object({
  chapter: z.number().int().positive(),
  type: z.enum(QA_ISSUE_TYPES),
  severity: z.enum(QA_SEVERITIES),
  reason: z.string().min(1),
  suggestedAction: z.enum(QA_SUGGESTED_ACTIONS),
  paragraph: z.number().int().positive().optional(),
  quote: z.string().max(240).optional(),
  fixInstruction: z.string().max(300).optional(),
  replacement: z.string().max(600).optional(),
}).strict();
export const QAResultSchema = z.object({
  issues: z.array(QAIssueSchema),
  reviewedBy: z.object({ provider: z.enum(QA_REVIEWER_PROVIDERS), model: z.string().min(1) }).strict().optional(),
}).strict();
export type QAIssue = z.infer<typeof QAIssueSchema>;
export type QAResult = z.infer<typeof QAResultSchema>;
export type ManualScriptImportResult = { project: ProjectDetail; quality: ScriptQualitySummary };
export type ManualChapterImportResult = { chapter: ChapterDoc; quality: ScriptQualitySummary };

export class RegenerationStreamError extends Error {
  constructor(message: string, readonly code?: string, readonly status?: number) {
    super(message);
    this.name = 'RegenerationStreamError';
  }
}

export function isHardStopRegenerationError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const details = error as { code?: unknown; status?: unknown };
  if (details.code === 'AI_KEY_MISSING') return true;
  if (details.code !== 'AI_REQUEST_FAILED' || typeof details.status !== 'number') return false;
  return [401, 403, 429].includes(details.status) || (details.status >= 500 && details.status <= 599);
}

export function getProject(id: string): Promise<ProjectDetail> {
  return apiRequest(`/api/project/${encodeURIComponent(id)}`, ProjectDetailSchema);
}

export function generateScript(projectId: string, options: GenerateScriptRequest = {}): Promise<{ jobId: string }> {
  return apiRequest(`/api/project/${encodeURIComponent(projectId)}/generate-script`, JobResponseSchema, { method: 'POST', body: options });
}

export function runFinalQa(projectId: string): Promise<{ jobId: string }> {
  return apiRequest(`/api/project/${encodeURIComponent(projectId)}/qa`, JobResponseSchema, { method: 'POST' });
}

export function getClaudeCliStatus(): Promise<ClaudeCliStatus> {
  return apiRequest('/api/script/cli-status', ClaudeCliStatusSchema);
}

export function regenerateWithClaudeCli(projectId: string, body: CliRegenerateRequest): Promise<{ jobId: string }> {
  return apiRequest(`/api/project/${encodeURIComponent(projectId)}/chapters/regenerate/cli`, JobResponseSchema, { method: 'POST', body });
}

export function getFinalQaManualPrompt(projectId: string): Promise<{ prompt: string; promptVersion: string }> {
  return apiRequest(`/api/project/${encodeURIComponent(projectId)}/qa/manual-prompt`, ManualPromptResponseSchema);
}

export function importFinalQa(projectId: string, raw: string): Promise<QAResult> {
  return apiRequest(`/api/project/${encodeURIComponent(projectId)}/qa/manual-import`, QAResultSchema, { method: 'POST', body: { raw } });
}

export function setAiProvider(projectId: string, provider: 'deepseek' | 'claude', aiModel?: string): Promise<ProjectDetail> {
  return apiRequest(`/api/project/${encodeURIComponent(projectId)}/ai-provider`, ProjectDetailSchema, { method: 'PATCH', body: { provider, ...(aiModel === undefined ? {} : { aiModel }) } });
}

export function getManualScriptPrompt(projectId: string): Promise<{ prompt: string; promptVersion: string }> {
  return apiRequest(`/api/project/${encodeURIComponent(projectId)}/generate-script/manual-prompt`, ManualPromptResponseSchema);
}

export function importManualScript(projectId: string, raw: string): Promise<ManualScriptImportResult> {
  return apiRequest(`/api/project/${encodeURIComponent(projectId)}/generate-script/manual-import`, ManualScriptImportResponseSchema, { method: 'POST', body: { raw } });
}

export function getRegenerationManualPrompt(
  projectId: string,
  chapterId: string,
  body: { instruction: string; level: 'light' | 'medium' | 'rewrite' },
): Promise<{ prompt: string; promptVersion: string }> {
  return apiRequest(`/api/project/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/regenerate/manual-prompt`, ManualPromptResponseSchema, { method: 'POST', body });
}

export function importRegeneratedChapter(projectId: string, chapterId: string, raw: string): Promise<ManualChapterImportResult> {
  return apiRequest(`/api/project/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/regenerate/manual-import`, ManualChapterImportResponseSchema, { method: 'POST', body: { raw } });
}

export async function patchChapter(
  projectId: string,
  chapterId: string,
  body: { status?: 'pending' | 'approved' | 'needs-fix'; paragraphs?: string[]; title?: string; historyBatchId?: string },
): Promise<ChapterDoc[]> {
  const response = await apiRequest(`/api/project/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}`, ChaptersResponseSchema, {
    method: 'PATCH', body,
  });
  return response.chapters;
}

export async function regenerateChapter(
  projectId: string,
  chapterId: string,
  body: { instruction: string; level: 'light' | 'medium' | 'rewrite'; historyBatchId?: string },
  onChunk: (text: string) => void,
  signal: AbortSignal,
): Promise<ChapterDoc> {
  const response = await fetch(`/api/project/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/regenerate`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal,
  });
  if (!response.ok || !response.body) throw new Error(`Regeneration failed (${response.status}).`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let result: ChapterDoc | null = null;
  let errorMessage: string | null = null;
  let errorCode: string | undefined;
  let errorStatus: number | undefined;
  const consume = (text: string) => {
    buffer += text;
    const parsed = parseSseFrames(buffer);
    buffer = parsed.remainder;
    for (const frame of parsed.frames) {
      if (frame.event === 'chunk') onChunk(JSON.parse(frame.data) as string);
      else if (frame.event === 'done') result = ChapterDocSchema.parse(JSON.parse(frame.data));
      else if (frame.event === 'error') {
        const parsed: unknown = JSON.parse(frame.data);
        errorMessage = typeof parsed === 'string'
          ? parsed
          : typeof parsed === 'object' && parsed !== null && typeof (parsed as { error?: unknown }).error === 'string'
            ? (parsed as { error: string }).error
            : 'Không thể tái tạo chương.';
      } else if (frame.event === 'error-details') {
        const parsed = JSON.parse(frame.data) as { code?: unknown; status?: unknown };
        errorCode = typeof parsed.code === 'string' ? parsed.code : undefined;
        errorStatus = typeof parsed.status === 'number' ? parsed.status : undefined;
      }
    }
  };
  while (true) {
    const next = await reader.read();
    if (next.done) {
      consume(decoder.decode());
      break;
    }
    consume(decoder.decode(next.value, { stream: true }));
  }
  if (errorMessage !== null) throw new RegenerationStreamError(errorMessage, errorCode, errorStatus);
  if (!result) throw new Error('Regeneration ended without a done event.');
  return result;
}

export async function getChapterHistory(projectId: string): Promise<ChapterSnapshot[]> {
  return apiRequest(`/api/project/${encodeURIComponent(projectId)}/chapters/history`, HistoryResponseSchema);
}

export async function restoreChapters(projectId: string, index: number, expectedVersion?: number): Promise<ChapterDoc[]> {
  const response = await apiRequest(`/api/project/${encodeURIComponent(projectId)}/chapters/restore`, ChaptersResponseSchema, {
    method: 'POST', body: { index, ...(expectedVersion !== undefined ? { expectedVersion } : {}) },
  });
  return response.chapters;
}

export function finalizeScript(projectId: string, options: { confirmReset?: boolean } = {}): Promise<ProjectDetail> {
  return apiRequest(`/api/project/${encodeURIComponent(projectId)}/finalize-script`, ProjectDetailSchema, {
    method: 'POST',
    ...(options.confirmReset === true ? { body: { confirmReset: true } } : {}),
  });
}
