import { AbsoluteFill, Img, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import type { TimedWord } from '../helpers/caption-timing';
import { photoStickerCalloutLayout } from '../helpers/sticker-layout';
import { isStickerNumberRevealed } from '../helpers/sticker-reveal';
import { MascotPose } from '../layers/MascotPose';
import { PhotoArtwork } from '../layers/PhotoArtwork';
import { WordCaption } from '../layers/WordCaption';

export function PhotoScene({ words, sceneStartFrame }: { words: ReadonlyArray<TimedWord>; sceneStartFrame: number }) {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const callouts = photoStickerCalloutLayout(width, height);
  const scale = width / 1920;
  return (
    <AbsoluteFill>
      <PhotoArtwork />
      <div style={{ position: 'absolute', top: 96, left: 92, maxWidth: 980, color: '#132633', fontFamily: 'Be Vietnam Pro', fontSize: 68, lineHeight: 1.12, textShadow: '0 1px 4px rgba(255,255,255,.8)' }}>
        GIỜ MÁY CÓ KHÁCH
        <div style={{ display: 'inline-block', marginTop: 15, padding: '5px 12px', borderRadius: 8, backgroundColor: 'rgba(248, 244, 230, 0.82)', fontSize: 48, letterSpacing: 2, color: '#33271b' }}>MỘT GIẢ ĐỊNH ĐỂ THỬ PHÉP TÍNH</div>
      </div>
      {callouts.map((callout) => isStickerNumberRevealed(words, callout.token, frame, fps, sceneStartFrame) ? (
        <div
          key={callout.token}
          style={{
            position: 'absolute',
            left: callout.leftPx,
            top: callout.topPx,
            height: callout.rowHeightPx,
            display: 'flex',
            alignItems: 'center',
            gap: callout.gapPx,
            zIndex: 8,
          }}
        >
          <Img src={staticFile(callout.assetFile)} style={{ width: callout.assetWidthPx, height: callout.assetHeightPx, objectFit: 'contain', flexShrink: 0 }} />
          <div
            style={{
              width: callout.chipWidthPx,
              height: callout.rowHeightPx,
              boxSizing: 'border-box',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 16 * scale,
              background: callout.token === '35%' ? '#f3a28c' : '#a8d9ca',
              color: '#17283a',
              fontFamily: 'Be Vietnam Pro',
              fontSize: 44 * scale,
              lineHeight: 1.05,
              whiteSpace: 'nowrap',
              boxShadow: '0 8px 18px rgba(0,0,0,.22)',
            }}
          >
            {callout.label}
          </div>
        </div>
      ) : null)}
      <MascotPose pose="pointing" align="right" width={400} />
      <WordCaption words={words} frameOffset={sceneStartFrame} safeRightPx={440} />
    </AbsoluteFill>
  );
}
