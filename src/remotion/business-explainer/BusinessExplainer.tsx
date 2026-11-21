import { useEffect, useMemo, useState } from 'react';
import { AbsoluteFill, Audio, cancelRender, continueRender, delayRender, Sequence, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import type { TimedWord } from './cues';
import { cueIsVisibleAtFrame, poseForFrame } from './scene-runtime';
import type { CueReportEntry, ResolvedScene } from './validation';
import type { ApprovedMascotPose, ScenesDocument } from './schema';
import { PaperBackground } from '../style-spike/layers/PaperBackground';
import { StickerRow, type StickerItem } from '../style-spike/layers/StickerRow';
import { PhotoArtwork } from '../style-spike/layers/PhotoArtwork';
import { MascotPose } from '../style-spike/layers/MascotPose';
import { NumberCard } from '../style-spike/layers/NumberCard';
import { WordCaption } from '../style-spike/layers/WordCaption';
import { InternalDraftTag } from '../style-spike/layers/InternalDraftTag';
import { CalendarNews, FootageNews, FramedPhotoNews, PhotoCalloutNews, TimelineNews } from './NewsScenes';
import {
  FOCUS_TAG_BASE_FONT_SIZE_PX,
  FOCUS_TAG_BASE_LETTER_SPACING_PX,
  FOCUS_TAG_LINE_HEIGHT,
  FOCUS_TAG_TOP_PX,
  getFocusTagLayout,
} from './focus-layout';

export type BusinessExplainerProps = {
  document: ScenesDocument;
  wordTimings: TimedWord[];
  audioPath: string;
  audioDurationSec: number;
  resolvedScenes: ResolvedScene[];
  draft: boolean;
};

function publicAssetPath(asset: string): string {
  return `assets/${asset.replace(/\\/gu, '/').replace(/^assets\//u, '')}`;
}

function cueFrame(scene: ResolvedScene, elementId: string): number | undefined {
  const cue = scene.cues[elementId];
  return cue ? cue.startFrame - scene.startFrame : undefined;
}

function absoluteCue(scene: ResolvedScene, elementId: string): CueReportEntry | undefined {
  return scene.cues[elementId];
}

function CompositionStyles() {
  return (
    <style>{`
      @font-face {
        font-family: 'Be Vietnam Pro';
        src: url('${staticFile('assets/fonts/BeVietnamPro-Bold.ttf')}') format('truetype');
        font-weight: 700;
        font-style: normal;
        font-display: block;
      }
      * { box-sizing: border-box; }
    `}</style>
  );
}

let businessFontPromise: Promise<void> | null = null;

function loadBusinessExplainerFont(): Promise<void> {
  if (!businessFontPromise) {
    businessFontPromise = document.fonts.load('700 44px "Be Vietnam Pro"').then(async (faces) => {
      if (!faces.some((face) => face.status === 'loaded')) {
        throw new Error('The Be Vietnam Pro font did not load for focus-tag measurement.');
      }
      await document.fonts.ready;
    }).catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Business explainer font Be Vietnam Pro failed to load: ${reason}`);
    });
  }
  return businessFontPromise;
}

function SceneCaption({ scene, words, safeRightPx = 0 }: { scene: ResolvedScene; words: ReadonlyArray<TimedWord>; safeRightPx?: number }) {
  return <WordCaption words={words} frameOffset={scene.startFrame} safeRightPx={safeRightPx} maxLines={1} />;
}

function StickerRowScene({ scene, words }: { scene: ResolvedScene; words: ReadonlyArray<TimedWord> }) {
  if (scene.scene.type !== 'sticker-row') return null;
  const items: StickerItem[] = scene.scene.items.map((item, index) => ({
    file: publicAssetPath(item.asset),
    label: item.label,
    ...(item.tagText ? { tagText: item.tagText } : {}),
    accent: item.accent,
    ...(item.cue ? { labelRevealFrame: cueFrame(scene, `${scene.id}.items.${index}.label`) } : {}),
    ...(item.tagCue ? { tagRevealFrame: cueFrame(scene, `${scene.id}.items.${index}.tag`) } : {}),
  }));
  return (
    <AbsoluteFill>
      <PaperBackground />
      <div style={{ position: 'absolute', top: 52, left: '21%', right: '5%', color: '#253b50', fontFamily: 'Be Vietnam Pro', fontSize: 70, lineHeight: 1.1, textAlign: 'center', letterSpacing: 1.5, overflowWrap: 'anywhere' }}>
        {scene.scene.title}
      </div>
      <div style={{ position: 'absolute', top: 144, left: 0, right: 0, color: '#6c665c', fontFamily: 'Be Vietnam Pro', fontSize: 56, lineHeight: 1.1, textAlign: 'center', letterSpacing: 3, overflowWrap: 'anywhere' }}>
        {scene.scene.subtitle}
      </div>
      <StickerRow items={items} words={words} sceneStartFrame={scene.startFrame} />
      <SceneCaption scene={scene} words={words} />
    </AbsoluteFill>
  );
}

function SceneMascot({
  scene,
  poses,
  width,
  sceneStartFrame,
}: {
  scene: ResolvedScene;
  poses: ReadonlyArray<{ pose: ApprovedMascotPose }>;
  width: number;
  sceneStartFrame: number;
}) {
  const localFrame = useCurrentFrame();
  const cueFrames = poses.map((_, index) => absoluteCue(scene, `${scene.id}.mascot.poses.${index}`)?.startFrame);
  const pose = poseForFrame(poses, cueFrames, localFrame + sceneStartFrame);
  const alignment = scene.scene.type === 'photo' || scene.scene.type === 'focus' ? scene.scene.mascot.align : 'right';
  return <MascotPose pose={pose} align={alignment} width={width} />;
}

function PhotoScene({ scene, words }: { scene: ResolvedScene; words: ReadonlyArray<TimedWord> }) {
  const frame = useCurrentFrame() + scene.startFrame;
  const { fps, width } = useVideoConfig();
  if (scene.scene.type !== 'photo') return null;
  const motionDurationSec = (scene.endFrame - scene.startFrame) / fps;
  return (
    <AbsoluteFill>
      <PhotoArtwork asset={publicAssetPath(scene.scene.photo.asset)} motionDurationSec={motionDurationSec} />
      <div style={{ position: 'absolute', top: 96, left: 92, maxWidth: '52%', color: '#132633', fontFamily: 'Be Vietnam Pro', fontSize: 68, lineHeight: 1.12, textShadow: '0 1px 4px rgba(255,255,255,.8)', overflowWrap: 'anywhere' }}>
        {scene.scene.headline}
        <div style={{ display: 'inline-block', maxWidth: '100%', marginTop: 15, padding: '5px 12px', borderRadius: 8, backgroundColor: 'rgba(248, 244, 230, 0.82)', fontSize: 44, letterSpacing: 1, color: '#33271b', overflowWrap: 'anywhere' }}>
          {scene.scene.note1}
        </div>
      </div>
      {scene.scene.chips.map((chip, index) => {
        const resolved = absoluteCue(scene, `${scene.id}.chips.${index}`);
        if (!cueIsVisibleAtFrame(frame, resolved?.startFrame)) return null;
        return (
          <div key={`${scene.id}.chips.${index}`} style={{
            position: 'absolute',
            top: 108 + index * 106,
            right: '4.8%',
            maxWidth: '38%',
            minHeight: 90,
            padding: '18px 24px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 16,
            background: chip.accent,
            color: '#17283a',
            fontFamily: 'Be Vietnam Pro',
            fontSize: Math.min(44, width * 0.023),
            lineHeight: 1.08,
            textAlign: 'center',
            overflowWrap: 'anywhere',
            boxShadow: '0 8px 18px rgba(0,0,0,.22)',
          }}>{chip.label}</div>
        );
      })}
      <SceneMascot scene={scene} poses={scene.scene.mascot.poses} width={Math.min(400, width * 0.21)} sceneStartFrame={scene.startFrame} />
      <SceneCaption scene={scene} words={words} safeRightPx={Math.min(440, width * 0.23)} />
    </AbsoluteFill>
  );
}

function NumberCardScene({ scene, words }: { scene: ResolvedScene; words: ReadonlyArray<TimedWord> }) {
  const frame = useCurrentFrame() + scene.startFrame;
  if (scene.scene.type !== 'number-card') return null;
  const cardCue = absoluteCue(scene, `${scene.id}.card`);
  return (
    <AbsoluteFill>
      <PaperBackground />
      {scene.scene.banner ? <div style={{ position: 'absolute', top: 32, left: '21%', right: '5%', color: '#6a5f50', fontFamily: 'Be Vietnam Pro', fontSize: 56, textAlign: 'center', letterSpacing: 2, overflowWrap: 'anywhere' }}>{scene.scene.banner}</div> : null}
      {cueIsVisibleAtFrame(frame, cardCue?.startFrame) ? <NumberCard label={scene.scene.card.label} value={scene.scene.card.value} detail={scene.scene.card.detail} /> : null}
      {scene.scene.footer ? <div style={{ position: 'absolute', top: 740, left: 80, right: 80, fontFamily: 'Be Vietnam Pro', color: '#344b5f', fontSize: 50, lineHeight: 1.12, textAlign: 'center', overflowWrap: 'anywhere' }}>{scene.scene.footer}</div> : null}
      <SceneCaption scene={scene} words={words} />
    </AbsoluteFill>
  );
}

function FocusScene({ scene, words, fontReady }: { scene: ResolvedScene; words: ReadonlyArray<TimedWord>; fontReady: boolean }) {
  const frame = useCurrentFrame() + scene.startFrame;
  const { width } = useVideoConfig();
  const tags = scene.scene.type === 'focus' ? scene.scene.tags : [];
  const tagLayout = useMemo(() => {
    const context = fontReady && typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
    if (context) context.font = `700 ${FOCUS_TAG_BASE_FONT_SIZE_PX}px "Be Vietnam Pro"`;
    const measuredWidths = tags.map((tag) => {
      const codePoints = Array.from(tag).length;
      const textWidth = context?.measureText(tag).width ?? codePoints * FOCUS_TAG_BASE_FONT_SIZE_PX;
      return textWidth + Math.max(0, codePoints - 1) * FOCUS_TAG_BASE_LETTER_SPACING_PX;
    });
    return getFocusTagLayout(measuredWidths);
  }, [fontReady, tags]);
  if (scene.scene.type !== 'focus') return null;
  const cardCue = scene.scene.card ? absoluteCue(scene, `${scene.id}.card`) : undefined;
  return (
    <AbsoluteFill>
      <PaperBackground />
      <div style={{ position: 'absolute', left: '5.2%', top: 142, width: '55%', color: '#263e53', fontFamily: 'Be Vietnam Pro', fontSize: 70, lineHeight: 1.18, overflowWrap: 'anywhere' }}>
        {scene.scene.headline}
        <div style={{ marginTop: 24, width: '72%', height: 12, borderRadius: 99, background: '#e8b54d' }} />
      </div>
      <div style={{ position: 'absolute', top: FOCUS_TAG_TOP_PX, left: '7.8%', maxWidth: '52%', color: '#6d6559', fontFamily: 'Be Vietnam Pro' }}>
        {scene.scene.tags.map((tag, index) => {
          const tagStyle = tagLayout.tagStyles[index]!;
          return <div key={tag} style={{
            marginBottom: tagStyle.marginBottom,
            fontSize: tagStyle.fontSize,
            lineHeight: FOCUS_TAG_LINE_HEIGHT,
            letterSpacing: tagStyle.letterSpacing,
            whiteSpace: 'nowrap',
          }}>{tag}</div>;
        })}
      </div>
      {scene.scene.card && cueIsVisibleAtFrame(frame, cardCue?.startFrame) ? (
        <NumberCard label={scene.scene.card.label} value={scene.scene.card.value} detail={scene.scene.card.detail} variant="cue" />
      ) : null}
      <SceneMascot scene={scene} poses={scene.scene.mascot.poses} width={Math.min(395, width * 0.21)} sceneStartFrame={scene.startFrame} />
      <SceneCaption scene={scene} words={words} safeRightPx={Math.min(420, width * 0.22)} />
    </AbsoluteFill>
  );
}

function SceneContent({ scene, words, fontReady }: { scene: ResolvedScene; words: ReadonlyArray<TimedWord>; fontReady: boolean }) {
  switch (scene.scene.type) {
    case 'sticker-row': return <StickerRowScene scene={scene} words={words} />;
    case 'photo': return <PhotoScene scene={scene} words={words} />;
    case 'number-card': return <NumberCardScene scene={scene} words={words} />;
    case 'focus': return <FocusScene scene={scene} words={words} fontReady={fontReady} />;
    // Khuon "Mau giai thich" kieu tin tuc (Hung 21/11): them phu de theo loi doc nhu cac canh khac.
    case 'calendar': return <><CalendarNews scene={scene} /><SceneCaption scene={scene} words={words} /></>;
    case 'timeline': return <><TimelineNews scene={scene} /><SceneCaption scene={scene} words={words} /></>;
    case 'framed-photo': return <><FramedPhotoNews scene={scene} /><SceneCaption scene={scene} words={words} /></>;
    case 'footage': return <><FootageNews scene={scene} /><SceneCaption scene={scene} words={words} /></>;
    case 'photo-callout': return <><PhotoCalloutNews scene={scene} /><SceneCaption scene={scene} words={words} /></>;
  }
}

export function BusinessExplainer(props: BusinessExplainerProps) {
  const [fontReady, setFontReady] = useState(false);
  const [fontHandle] = useState(() => delayRender('Loading Be Vietnam Pro for business explainer tag fitting'));
  useEffect(() => {
    loadBusinessExplainerFont().then(() => {
      setFontReady(true);
      continueRender(fontHandle);
    }).catch((error: unknown) => cancelRender(error));
  }, [fontHandle]);
  return (
    <AbsoluteFill style={{ backgroundColor: '#eeeae0', fontFamily: 'Be Vietnam Pro', fontWeight: 700 }}>
      <CompositionStyles />
      <Audio src={staticFile(props.audioPath)} />
      {props.resolvedScenes.map((scene) => (
        <Sequence key={scene.id} from={scene.startFrame} durationInFrames={scene.endFrame - scene.startFrame}>
          <SceneContent scene={scene} words={props.wordTimings} fontReady={fontReady} />
        </Sequence>
      ))}
      {props.draft ? <InternalDraftTag /> : null}
    </AbsoluteFill>
  );
}
