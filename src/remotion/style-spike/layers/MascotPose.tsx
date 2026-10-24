import { Img, staticFile, useCurrentFrame, spring, useVideoConfig } from 'remotion';

export const MASCOT_POSE_NAMES = [
  'base', 'shocked', 'happy', 'magnifier', 'pointing', 'worried', 'sad', 'waving',
  'counting-money', 'shrug', 'thinking', 'idea',
] as const;

export type MascotPoseName = typeof MASCOT_POSE_NAMES[number];

const POSE_FILES: Record<MascotPoseName, string> = {
  base: 'assets/mascot/rua-so_base.png',
  shocked: 'assets/mascot/rua-so_shocked.png',
  happy: 'assets/mascot/rua-so_happy.png',
  magnifier: 'assets/mascot/rua-so_magnifier.png',
  pointing: 'assets/mascot/rua-so_pointing.png',
  worried: 'assets/mascot/rua-so_worried.png',
  sad: 'assets/mascot/rua-so_sad.png',
  waving: 'assets/mascot/rua-so_waving.png',
  'counting-money': 'assets/mascot/rua-so_counting-money.png',
  shrug: 'assets/mascot/rua-so_shrug.png',
  thinking: 'assets/mascot/rua-so_thinking.png',
  idea: 'assets/mascot/rua-so_idea.png',
};

export function mascotPoseAssetFile(pose: MascotPoseName): string {
  return POSE_FILES[pose];
}

export function MascotPose({ pose, align = 'right', enterDelay = 0, width = 420 }: { pose: MascotPoseName; align?: 'left' | 'right'; enterDelay?: number; width?: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const appear = spring({ fps, frame: frame - enterDelay, config: { damping: 16, stiffness: 120, mass: 0.8 } });
  return (
    <Img
      src={staticFile(mascotPoseAssetFile(pose))}
      style={{
        position: 'absolute',
        bottom: 55,
        [align]: 76,
        width,
        height: 470,
        objectFit: 'contain',
        objectPosition: `center bottom`,
        filter: 'drop-shadow(0 20px 18px rgba(17, 24, 32, 0.22))',
        transform: `translateY(${(1 - appear) * 70}px) scale(${0.9 + 0.1 * appear})`,
        transformOrigin: 'center bottom',
      }}
    />
  );
}
