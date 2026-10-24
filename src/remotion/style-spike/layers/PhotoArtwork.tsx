import { AbsoluteFill, Img, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { SCENE_FRAMES, STYLE_SPIKE_FPS } from '../data/scene-plan';

const PHOTO_SCENE = SCENE_FRAMES.find((scene) => scene.id === 'photo')!;
const PHOTO_MOTION_DURATION_FRAMES = Math.ceil((PHOTO_SCENE.endSec - PHOTO_SCENE.startSec) * STYLE_SPIKE_FPS);
const DEFAULT_PHOTO_ASSET = 'assets/photos/photo_candidate-c_gaming-cafe.png';

export function photoZoomScale(frame: number, durationFrames: number): number {
  const progress = Math.min(1, frame / durationFrames);
  return 1.035 + progress * 0.055;
}

export function PhotoArtwork({ asset = DEFAULT_PHOTO_ASSET, motionDurationSec }: { asset?: string; motionDurationSec?: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const durationFrames = motionDurationSec === undefined
    ? PHOTO_MOTION_DURATION_FRAMES * fps / STYLE_SPIKE_FPS
    : motionDurationSec * fps;
  const progress = Math.min(1, frame / durationFrames);
  const scale = photoZoomScale(frame, durationFrames);

  return (
    <AbsoluteFill style={{ overflow: 'hidden', backgroundColor: '#152433' }}>
      <Img
        src={staticFile(asset)}
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          transform: `scale(${scale}) translate(${-progress * 1.3}%, ${progress * -0.5}%)`,
          transformOrigin: 'center center',
        }}
      />
      <AbsoluteFill style={{ background: 'radial-gradient(ellipse at center, transparent 45%, rgba(6, 13, 21, 0.52) 100%)', pointerEvents: 'none' }} />
      <AbsoluteFill style={{ background: 'linear-gradient(to bottom, transparent 42%, rgba(8, 14, 24, 0.48) 100%)', pointerEvents: 'none' }} />
    </AbsoluteFill>
  );
}
