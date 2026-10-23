import { AbsoluteFill } from 'remotion';
import type { TimedWord } from '../helpers/caption-timing';
import { PaperBackground } from '../layers/PaperBackground';
import { StickerRow, type StickerItem } from '../layers/StickerRow';
import { WordCaption } from '../layers/WordCaption';

const STICKERS: StickerItem[] = [
  { file: 'assets/stickers/sticker_gaming-pc.png', label: '40 MÁY', accent: '#ffd56b' },
  { file: 'assets/stickers/sticker_hourglass.png', label: '16 GIỜ / NGÀY', accent: '#a8d9ca' },
  { file: 'assets/stickers/sticker_money-bag.png', label: '35% LẤP ĐẦY', accent: '#f3a28c' },
  { file: 'assets/stickers/sticker_price-tag.png', label: 'GIÁ THUÊ', tagText: '8.000₫ / GIỜ', accent: '#f8d17c' },
];

export function StickerScene({ words, sceneStartFrame }: { words: ReadonlyArray<TimedWord>; sceneStartFrame: number }) {
  return (
    <AbsoluteFill>
      <PaperBackground />
      <div style={{ position: 'absolute', top: 55, left: 470, right: 0, color: '#253b50', fontFamily: 'Be Vietnam Pro', fontSize: 70, lineHeight: 1.1, textAlign: 'center', letterSpacing: 1.5 }}>
        TÍNH THỬ MÔ HÌNH QUÁN NET
      </div>
      <div style={{ position: 'absolute', top: 144, left: 0, right: 0, color: '#6c665c', fontFamily: 'Be Vietnam Pro', fontSize: 56, lineHeight: 1.1, textAlign: 'center', letterSpacing: 3 }}>
        SỐ GIẢ ĐỊNH · MINH HỌA
      </div>
      <StickerRow items={STICKERS} />
      <WordCaption words={words} frameOffset={sceneStartFrame} />
    </AbsoluteFill>
  );
}
