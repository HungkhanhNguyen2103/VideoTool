import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import type { TimedWord } from '../helpers/caption-timing';
import { poseSwitchFrame } from '../helpers/pose-cue';
import { PaperBackground } from '../layers/PaperBackground';
import { MascotPose } from '../layers/MascotPose';
import type { MascotPoseName } from '../layers/MascotPose';
import { WordCaption } from '../layers/WordCaption';

export function CaptionFocusScene({ words, sceneStartFrame }: { words: ReadonlyArray<TimedWord>; sceneStartFrame: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const cueFrame = poseSwitchFrame(words, '640', fps);
  const pose: MascotPoseName = cueFrame !== null && frame + sceneStartFrame >= cueFrame ? 'idea' : 'thinking';
  const underlineScale = interpolate(frame, [0, 18], [0.15, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <AbsoluteFill>
      <PaperBackground />
      <div style={{ position: 'absolute', left: 100, top: 152, maxWidth: 1040, color: '#263e53', fontFamily: 'Be Vietnam Pro', fontSize: 74, lineHeight: 1.2 }}>
        MỖI CON SỐ ĐỀU CÓ MỘT GIẢ ĐỊNH ĐI KÈM
        <div style={{ marginTop: 24, width: 770, height: 12, borderRadius: 99, background: '#e8b54d', transform: `scaleX(${underlineScale})`, transformOrigin: 'left center' }} />
      </div>
      <div style={{ position: 'absolute', top: 424, left: 150, color: '#6d6559', fontFamily: 'Be Vietnam Pro', fontSize: 56, letterSpacing: 2 }}>
        SỐ GIẢ ĐỊNH · MINH HỌA
      </div>
      <div style={{ position: 'absolute', top: 520, left: 150, color: '#6d6559', fontFamily: 'Be Vietnam Pro', fontSize: 56, lineHeight: 1.2, letterSpacing: 1.8 }}>
        THỬ NGHE CON SỐ · 640 NGHÌN / NGÀY
      </div>
      <MascotPose pose={pose} align="right" width={395} />
      <WordCaption words={words} frameOffset={sceneStartFrame} safeRightPx={420} />
    </AbsoluteFill>
  );
}
