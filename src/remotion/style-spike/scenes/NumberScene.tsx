import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import type { TimedWord } from '../helpers/caption-timing';
import { isStickerNumberRevealed } from '../helpers/sticker-reveal';
import { PaperBackground } from '../layers/PaperBackground';
import { NumberCard } from '../layers/NumberCard';
import { WordCaption } from '../layers/WordCaption';

export function NumberScene({ words, sceneStartFrame }: { words: ReadonlyArray<TimedWord>; sceneStartFrame: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const revenueVisible = isStickerNumberRevealed(words, '1,8', frame, fps, sceneStartFrame);
  return (
    <AbsoluteFill>
      <PaperBackground />
      <div style={{ position: 'absolute', top: 32, left: 470, right: 0, color: '#6a5f50', fontFamily: 'Be Vietnam Pro', fontSize: 56, textAlign: 'center', letterSpacing: 2 }}>
        SỐ GIẢ ĐỊNH · MINH HỌA / TEST DATA
      </div>
      {revenueVisible ? <NumberCard label="DOANH THU / NGÀY" value="1,8 TRIỆU" detail="đồng · theo ví dụ" /> : null}
      <div style={{ position: 'absolute', top: 660, left: 0, right: 0, fontFamily: 'Be Vietnam Pro', color: '#344b5f', fontSize: 56, textAlign: 'center' }}>
        CÁC CON SỐ KHÔNG PHẢI SỐ LIỆU THỰC TẾ
      </div>
      <WordCaption words={words} frameOffset={sceneStartFrame} />
    </AbsoluteFill>
  );
}
