import { Img, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { stickerLayout } from '../helpers/sticker-layout';
import { isStickerNumberRevealed } from '../helpers/sticker-reveal';
import type { TimedWord } from '../helpers/caption-timing';

export type StickerItem = {
  file: string;
  label: string;
  tagText?: string;
  accent: string;
  labelRevealToken?: string;
  tagRevealToken?: string;
  labelRevealFrame?: number;
  tagRevealFrame?: number;
};

export function stickerItemKey(item: StickerItem, index: number): string {
  return `${item.file}:${index}`;
}

export function stickerRevealIsVisible(
  frame: number,
  revealFrame: number | undefined,
  words: ReadonlyArray<TimedWord>,
  token: string | undefined,
  fps: number,
  sceneStartFrame: number,
): boolean {
  if (revealFrame !== undefined) return frame >= revealFrame;
  return !token || isStickerNumberRevealed(words, token, frame, fps, sceneStartFrame);
}

export function StickerRow({ items, words, sceneStartFrame }: { items: ReadonlyArray<StickerItem>; words: ReadonlyArray<TimedWord>; sceneStartFrame: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const slots = stickerLayout(items.length);
  return (
    <div style={{ position: 'absolute', inset: '196px 0 228px' }}>
      {items.map((item, index) => {
        const enter = spring({ fps, frame: frame - index * 7, config: { damping: 13, stiffness: 130, mass: 0.72 } });
        const idleFrame = Math.max(0, frame - index * 7);
        const bob = Math.sin(idleFrame / 25) * 7;
        const slot = slots[index]!;
        const labelVisible = stickerRevealIsVisible(frame, item.labelRevealFrame, words, item.labelRevealToken, fps, sceneStartFrame);
        const tagVisible = stickerRevealIsVisible(frame, item.tagRevealFrame, words, item.tagRevealToken, fps, sceneStartFrame);
        return (
          <div
            key={stickerItemKey(item, index)}
            style={{
              position: 'absolute',
              top: 0,
              left: `${slot.leftPercent}%`,
              width: `${slot.widthPercent}%`,
              height: '100%',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              transform: `translateY(${(1 - enter) * 75 + bob}px) scale(${interpolate(enter, [0, 1], [0.72, 1])})`,
              opacity: enter,
            }}
          >
            <div style={{ position: 'relative', width: '100%', height: '80%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Img src={staticFile(item.file)} style={{ width: '100%', height: '100%', objectFit: 'contain', filter: 'drop-shadow(0 17px 16px rgba(43, 38, 30, 0.18))' }} />
              {item.tagText ? (
                <div style={{ position: 'absolute', left: '8%', right: '8%', top: '43%', transform: 'rotate(-4deg)', borderRadius: 8, padding: '5px 7px', background: item.accent, color: '#17283a', fontFamily: 'Be Vietnam Pro', fontSize: 30, lineHeight: 1, whiteSpace: 'nowrap', textAlign: 'center', boxShadow: '0 4px 7px rgba(0,0,0,.18)', opacity: tagVisible ? 1 : 0 }}>
                  {item.tagText}
                </div>
              ) : null}
            </div>
            <div style={{ marginTop: 14, width: '100%', padding: '9px 10px 11px', borderRadius: 13, background: item.accent, color: '#182b3d', fontFamily: 'Be Vietnam Pro', fontSize: 38, lineHeight: 1.05, whiteSpace: 'nowrap', textAlign: 'center', boxShadow: '0 5px 0 rgba(78,64,46,0.16)', opacity: labelVisible ? 1 : 0 }}>
              {item.label}
            </div>
          </div>
        );
      })}
    </div>
  );
}
