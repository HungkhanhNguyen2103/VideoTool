import {
  AUTOPILOT_JOB_TYPE,
  AutoProduceResultSchema,
  stepFromLogs,
  type AutoProduceRequest,
  type AutopilotRun,
} from '../../../contracts/autopilot';
import { ASPECT_RESOLUTIONS, CreateProjectRequestSchema } from '../../../contracts/project';
import { enqueueJob, listJobsWithLogsByType } from '../job';
import { createProject, deleteProject, getProject } from '../project';

/** Tạo dự án từ yêu cầu rồi xếp hàng một job chạy trọn quy trình (kịch bản → video). */
export async function startAutoProduce(request: AutoProduceRequest): Promise<{ projectId: string; jobId: string }> {
  const [width, height] = ASPECT_RESOLUTIONS[request.aspect][0]!;
  const project = await createProject(CreateProjectRequestSchema.parse({
    title: request.title,
    brief: request.brief,
    language: request.language,
    referencesText: request.referencesText,
    scriptPresetId: request.scriptPresetId,
    visualStylePresetId: request.visualStylePresetId,
    targetDurationSec: request.targetDurationSec,
    chapterCount: null,
    voiceId: null,
    renderSettings: { aspect: request.aspect, width, height, fps: 30 },
  }));
  try {
    const job = await enqueueJob({
      type: AUTOPILOT_JOB_TYPE,
      projectId: project.id,
      // Mỗi bước tự bỏ qua phần đã xong, nên cho chạy lại 1 lần nếu worker bị tắt giữa chừng.
      maxAttempts: 2,
      payload: { projectId: project.id, request },
    });
    return { projectId: project.id, jobId: job.id };
  } catch (error) {
    await deleteProject(project.id).catch(() => undefined);
    throw error;
  }
}

/** Chạy lại quy trình cho dự án đã có (vd sau khi owner bỏ ảnh Flow vào thư mục). Các bước đã xong sẽ được bỏ qua. */
export async function resumeAutoProduce(projectId: string, request: AutoProduceRequest): Promise<{ projectId: string; jobId: string }> {
  await getProject(projectId);
  const job = await enqueueJob({ type: AUTOPILOT_JOB_TYPE, projectId, maxAttempts: 2, payload: { projectId, request } });
  return { projectId, jobId: job.id };
}

export async function listAutopilotRuns(limit = 100): Promise<AutopilotRun[]> {
  const jobs = await listJobsWithLogsByType(AUTOPILOT_JOB_TYPE, limit);
  return jobs.map(({ summary, logs, payload }) => {
    const request = (payload as { request?: { title?: unknown; externalId?: unknown } } | null)?.request;
    const result = AutoProduceResultSchema.safeParse(summary.result);
    return {
      jobId: summary.id,
      projectId: summary.projectId,
      externalId: typeof request?.externalId === 'string' ? request.externalId : null,
      title: typeof request?.title === 'string' ? request.title : '',
      status: summary.status,
      progress: summary.progress,
      step: stepFromLogs(logs),
      error: summary.error,
      result: summary.status === 'done' && result.success ? result.data : null,
      updatedAt: summary.updatedAt,
    };
  });
}
