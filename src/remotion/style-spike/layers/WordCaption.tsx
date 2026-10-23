import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { captionAtFrame, type TimedWord } from '../helpers/caption-timing';

export function WordCaption({ words, frameOffset = 0, safeRightPx = 0 }: { words: ReadonlyArray<TimedWord>; frameOffset?: number; safeRightPx?: number }) {
  const frame = useCurrentFrame() + frameOffset;
  const { fps } = useVideoConfig();
  const caption = captionAtFrame(words, frame, fps);
  if (!caption) return null;

  return (
    <AbsoluteFill style={{ justifyContent: 'flex-end', alignItems: 'center', paddingLeft: '7%', paddingRight: `calc(7% + ${safeRightPx}px)`, paddingBottom: 66, pointerEvents: 'none', zIndex: 12 }}>
      <div style={{ maxWidth: '100%', display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '0.16em 0.28em', padding: '13px 26px 18px', borderRadius: 18, background: 'rgba(16, 26, 38, 0.78)', color: 'white', fontFamily: 'Be Vietnam Pro', fontWeight: 700, fontSize: 112, lineHeight: 1.14, textAlign: 'center', textShadow: '0 3px 6px rgba(0,0,0,0.72)' }}>
        {caption.words.map((word, index) => (
          <span
            key={`${word.startSec}-${index}`}
            style={{ color: index === caption.activeIndex ? '#ffd34f' : '#fff', WebkitTextStroke: '1px rgba(0,0,0,0.35)', paintOrder: 'stroke fill' }}
          >
            {word.text}
          </span>
        ))}
      </div>
    </AbsoluteFill>
  );
}
