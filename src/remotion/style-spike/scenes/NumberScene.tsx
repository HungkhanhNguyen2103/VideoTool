import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import type { TimedWord } from '../helpers/caption-timing';
import { PaperBackground } from '../layers/PaperBackground';
import { WordCaption } from '../layers/WordCaption';

export function NumberScene({ words, sceneStartFrame }: { words: ReadonlyArray<TimedWord>; sceneStartFrame: number }) {
  const frame = useCurrentFrame();
  const progress = interpolate(frame, [0, 62], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <AbsoluteFill>
      <PaperBackground />
      <div style={{ position: 'absolute', top: 32, left: 470, right: 0, color: '#6a5f50', fontFamily: 'Be Vietnam Pro', fontSize: 56, textAlign: 'center', letterSpacing: 2 }}>
        SỐ GIẢ ĐỊNH · MINH HỌA / TEST DATA
      </div>
      <div style={{ position: 'absolute', top: 130, left: 245, right: 245, display: 'flex', alignItems: 'stretch', gap: 64 }}>
        <div style={{ flex: '0 0 683px', minWidth: 0, minHeight: 420, padding: '48px 52px', borderRadius: 34, background: '#183b53', color: '#fff9eb', boxShadow: '0 16px 30px rgba(28,48,63,.16)' }}>
          <div style={{ fontFamily: 'Be Vietnam Pro', fontSize: 45, lineHeight: 1.15, letterSpacing: 1 }}>DOANH THU / NGÀY</div>
          <div style={{ marginTop: 36, fontFamily: 'Be Vietnam Pro', fontSize: 84, lineHeight: 1.05, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', color: '#ffd15e' }}>{(1.8 * progress).toFixed(1).replace('.', ',')} TRIỆU</div>
          <div style={{ marginTop: 8, fontFamily: 'Be Vietnam Pro', fontSize: 42, lineHeight: 1.1 }}>đồng · theo ví dụ</div>
          <div style={{ marginTop: 40, height: 28, borderRadius: 99, background: 'rgba(255,255,255,.18)', overflow: 'hidden' }}><div style={{ width: `${progress * 100}%`, height: '100%', borderRadius: 99, background: '#f5c557' }} /></div>
        </div>
        <div style={{ flex: '0 0 683px', minWidth: 0, minHeight: 420, padding: '48px 52px', borderRadius: 34, background: '#f8f2e5', color: '#25384b', border: '3px solid rgba(53,65,69,.15)', boxShadow: '0 16px 30px rgba(28,48,63,.12)' }}>
          <div style={{ fontFamily: 'Be Vietnam Pro', fontSize: 45, lineHeight: 1.15, letterSpacing: 1 }}>TIỀN ĐIỆN / NGÀY</div>
          <div style={{ marginTop: 36, fontFamily: 'Be Vietnam Pro', fontSize: 84, lineHeight: 1.05, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', color: '#d47553' }}>{Math.round(640 * progress)} NGHÌN</div>
          <div style={{ marginTop: 8, fontFamily: 'Be Vietnam Pro', fontSize: 42, lineHeight: 1.1 }}>đồng · theo ví dụ</div>
          <div style={{ marginTop: 40, height: 28, borderRadius: 99, background: 'rgba(37,56,75,.14)', overflow: 'hidden' }}><div style={{ width: `${progress * (640 / 1800) * 100}%`, height: '100%', borderRadius: 99, background: '#d47553' }} /></div>
        </div>
      </div>
      <div style={{ position: 'absolute', top: 636, left: 0, right: 0, fontFamily: 'Be Vietnam Pro', color: '#344b5f', fontSize: 56, textAlign: 'center' }}>
        CÁC CON SỐ KHÔNG PHẢI SỐ LIỆU THỰC TẾ
      </div>
      <WordCaption words={words} frameOffset={sceneStartFrame} />
    </AbsoluteFill>
  );
}
