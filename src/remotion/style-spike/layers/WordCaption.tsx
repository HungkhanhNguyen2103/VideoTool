import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { captionAtFrame, type TimedWord } from '../helpers/caption-timing';
import { captionLayout, wrapCaptionWords } from '../helpers/caption-layout';

export function WordCaption({ words, frameOffset = 0, safeRightPx = 0 }: { words: ReadonlyArray<TimedWord>; frameOffset?: number; safeRightPx?: number }) {
  const frame = useCurrentFrame() + frameOffset;
  const { fps, width, height } = useVideoConfig();
  const caption = captionAtFrame(words, frame, fps);
  if (!caption) return null;
  const layout = captionLayout(width, height, safeRightPx);
  const lines = wrapCaptionWords(caption.words.map((word) => word.text), layout.maxWidthPx, layout.fontSizePx).slice(0, layout.maxLines);

  return (
    <AbsoluteFill style={{ justifyContent: 'flex-end', alignItems: 'center', paddingLeft: '7%', paddingRight: `calc(7% + ${safeRightPx}px)`, paddingBottom: 54, pointerEvents: 'none', zIndex: 12 }}>
      <div style={{ width: '100%', maxWidth: `${layout.maxWidthPx}px`, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0, color: 'white', fontFamily: 'Be Vietnam Pro', fontWeight: 700, fontSize: layout.fontSizePx, lineHeight: 1.12, textAlign: 'center' }}>
        {lines.map((line, lineIndex) => (
          <div key={`line-${lineIndex}`} style={{ width: '100%', display: 'flex', justifyContent: 'center', flexWrap: 'nowrap', gap: '0.28em', whiteSpace: 'nowrap' }}>
            {line.map((wordIndex) => {
              const word = caption.words[wordIndex]!;
              return (
                <span
                  key={`${word.startSec}-${wordIndex}`}
                  style={{ color: wordIndex === caption.activeIndex ? '#ffd34f' : '#fff', WebkitTextStroke: `${layout.strokeWidthPx}px rgba(16, 26, 38, 0.96)`, paintOrder: 'stroke fill', textShadow: '0 2px 4px rgba(0,0,0,0.65)', overflowWrap: 'anywhere' }}
                >
                  {word.text}
                </span>
              );
            })}
          </div>
        ))}
      </div>
    </AbsoluteFill>
  );
}
