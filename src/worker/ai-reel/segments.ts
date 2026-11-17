import { isSceneActive } from '../../contracts/scene-active';
import type { ProjectDetail } from '../../contracts/project';
import { sceneDurationInFrames } from '../../remotion/frame-math';

/** Một cảnh trong đoạn, thời gian tính theo khung hình TƯƠNG ĐỐI với đầu đoạn. */
export type ReelScene = {
  number: number;
  sceneId: string;
  fromFrame: number;
  durationInFrames: number;
  narration: string;
  visualPrompt: string;
  /** Ảnh của cảnh trong thư mục public của lần dựng (staticFile). Không có ảnh: null. */
  image: string | null;
  words: { text: string; fromFrame: number; toFrame: number }[];
};

export type ReelSegment = {
  index: number;
  /** Khung bắt đầu / số khung trong toàn video (khớp đúng bản dựng thường để ghép tiếng và thay thế). */
  startFrame: number;
  durationInFrames: number;
  scenes: ReelScene[];
};

export type ReelTimeline = { fps: number; width: number; height: number; totalFrames: number; segments: ReelSegment[] };

/**
 * Chia video thành các đoạn theo ranh giới cảnh (không cắt giữa cảnh), mỗi đoạn khoảng targetSec, tối đa maxSec
 * (một cảnh dài hơn maxSec thì đứng riêng). Thời gian cảnh dùng đúng công thức của bản dựng thường.
 */
export function planReelTimeline(project: ProjectDetail, imagePathFor: (sceneId: string) => string | null, options: { targetSec?: number; maxSec?: number } = {}): ReelTimeline {
  const fps = project.renderSettings.fps;
  const target = (options.targetSec ?? 25) * fps;
  const max = (options.maxSec ?? 40) * fps;
  const active = project.scenes.map((scene, index) => ({ scene, number: index + 1 })).filter(({ scene }) => isSceneActive(scene));
  const segments: ReelSegment[] = [];
  let cursor = 0;
  let current: ReelSegment | null = null;
  for (const { scene, number } of active) {
    const frames = sceneDurationInFrames(scene.durationSec, fps);
    if (frames <= 0) continue;
    if (current && (current.durationInFrames >= target || current.durationInFrames + frames > max)) {
      segments.push(current);
      current = null;
    }
    if (!current) current = { index: segments.length + 1, startFrame: cursor, durationInFrames: 0, scenes: [] };
    const words = scene.wordTimings && scene.audioFileId && scene.wordTimings.audioFileId === scene.audioFileId
      ? scene.wordTimings.words.map((w) => ({
        text: w.text,
        fromFrame: current!.durationInFrames + Math.min(frames - 1, Math.round(w.startSec * fps)),
        toFrame: current!.durationInFrames + Math.min(frames, Math.max(Math.round(w.startSec * fps) + 1, Math.round(w.endSec * fps))),
      }))
      : [];
    current.scenes.push({
      number,
      sceneId: scene.id,
      fromFrame: current.durationInFrames,
      durationInFrames: frames,
      narration: scene.narration,
      visualPrompt: scene.visualPrompt,
      image: imagePathFor(scene.id),
      words,
    });
    current.durationInFrames += frames;
    cursor += frames;
  }
  if (current) segments.push(current);
  return { fps, width: project.renderSettings.width, height: project.renderSettings.height, totalFrames: cursor, segments };
}
