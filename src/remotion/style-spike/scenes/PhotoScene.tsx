import { AbsoluteFill } from 'remotion';
import type { TimedWord } from '../helpers/caption-timing';
import { MascotPose } from '../layers/MascotPose';
import { PhotoArtwork } from '../layers/PhotoArtwork';
import { WordCaption } from '../layers/WordCaption';

export function PhotoScene({ words, sceneStartFrame }: { words: ReadonlyArray<TimedWord>; sceneStartFrame: number }) {
  return (
    <AbsoluteFill>
      <PhotoArtwork />
      <div style={{ position: 'absolute', top: 96, left: 92, maxWidth: 980, color: '#132633', fontFamily: 'Be Vietnam Pro', fontSize: 68, lineHeight: 1.12, textShadow: '0 1px 4px rgba(255,255,255,.8)' }}>
        GIỜ MÁY CÓ KHÁCH
        <div style={{ display: 'inline-block', marginTop: 15, padding: '5px 12px', borderRadius: 8, backgroundColor: 'rgba(248, 244, 230, 0.82)', fontSize: 48, letterSpacing: 2, color: '#33271b' }}>MỘT GIẢ ĐỊNH ĐỂ THỬ PHÉP TÍNH</div>
      </div>
      <MascotPose pose="pointing" align="right" width={400} />
      <WordCaption words={words} frameOffset={sceneStartFrame} safeRightPx={440} />
    </AbsoluteFill>
  );
}
