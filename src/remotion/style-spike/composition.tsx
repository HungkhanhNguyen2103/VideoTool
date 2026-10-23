import { Audio, AbsoluteFill, Composition, Sequence, staticFile } from 'remotion';
import wordData from './data/word-timings.json';
import { STYLE_SPIKE_DURATION_FRAMES, STYLE_SPIKE_FPS, STYLE_SPIKE_HEIGHT, STYLE_SPIKE_WIDTH, SCENE_FRAMES } from './data/scene-plan';
import { CaptionFocusScene } from './scenes/CaptionFocusScene';
import { NumberScene } from './scenes/NumberScene';
import { PhotoScene } from './scenes/PhotoScene';
import { StickerScene } from './scenes/StickerScene';
import { InternalDraftTag } from './layers/InternalDraftTag';
import type { TimedWord } from './helpers/caption-timing';

const words = wordData.wordTimings as TimedWord[];
const SCENE_COMPONENTS = {
  stickers: StickerScene,
  photo: PhotoScene,
  'number-test-data': NumberScene,
  'caption-focus': CaptionFocusScene,
} as const;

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

function StyleSpikeComposition() {
  return (
    <AbsoluteFill style={{ backgroundColor: '#eeeae0', fontFamily: 'Be Vietnam Pro', fontWeight: 700 }}>
      <CompositionStyles />
      <Audio src={staticFile('assets/audio/voiceover-clip.wav')} />
      {SCENE_FRAMES.map((scene) => {
        const Scene = SCENE_COMPONENTS[scene.id];
        return (
          <Sequence key={scene.id} from={scene.startFrame} durationInFrames={scene.endFrame - scene.startFrame}>
            <Scene words={words} sceneStartFrame={scene.startFrame} />
          </Sequence>
        );
      })}
      <InternalDraftTag />
    </AbsoluteFill>
  );
}

export function StyleSpikeRoot() {
  return (
    <Composition
      id="StyleSpike"
      component={StyleSpikeComposition}
      width={STYLE_SPIKE_WIDTH}
      height={STYLE_SPIKE_HEIGHT}
      fps={STYLE_SPIKE_FPS}
      durationInFrames={STYLE_SPIKE_DURATION_FRAMES}
    />
  );
}
