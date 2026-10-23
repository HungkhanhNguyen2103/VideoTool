import { Img, staticFile, useCurrentFrame, spring, useVideoConfig } from 'remotion';

export type MascotPoseName = 'pointing' | 'thinking' | 'idea';

const POSE_FILES: Record<MascotPoseName, string> = {
  pointing: 'assets/mascot/rua-so_pointing.png',
  thinking: 'assets/mascot/rua-so_thinking.png',
  idea: 'assets/mascot/rua-so_idea.png',
};

export function MascotPose({ pose, align = 'right', enterDelay = 0, width = 420 }: { pose: MascotPoseName; align?: 'left' | 'right'; enterDelay?: number; width?: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const appear = spring({ fps, frame: frame - enterDelay, config: { damping: 16, stiffness: 120, mass: 0.8 } });
  return (
    <Img
      src={staticFile(POSE_FILES[pose])}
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
