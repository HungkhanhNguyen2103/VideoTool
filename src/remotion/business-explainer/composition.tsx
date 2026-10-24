import { Composition } from 'remotion';
import { BusinessExplainer, type BusinessExplainerProps } from './BusinessExplainer';
import type { ScenesDocument } from './schema';

export function calculateBusinessMetadata(input: {
  document: Pick<ScenesDocument, 'fps' | 'width' | 'height'>;
  audioDurationSec: number;
}) {
  const { fps, width, height } = input.document;
  if (![fps, width, height, input.audioDurationSec].every(Number.isFinite) || fps <= 0 || width <= 0 || height <= 0 || input.audioDurationSec <= 0) {
    throw new RangeError('Business Explainer metadata requires positive dimensions, frame rate, and audio duration.');
  }
  return {
    durationInFrames: Math.max(1, Math.ceil(input.audioDurationSec * fps)),
    width,
    height,
    fps,
  };
}

const EMPTY_DOCUMENT = {
  schemaVersion: 1,
  title: '',
  fps: 30,
  width: 1920,
  height: 1080,
  inputs: { audio: '', wordTimings: '' },
  rights: '',
  scenes: [],
} as unknown as ScenesDocument;

const DEFAULT_PROPS: BusinessExplainerProps = {
  document: EMPTY_DOCUMENT,
  wordTimings: [],
  audioPath: '',
  audioDurationSec: 1,
  resolvedScenes: [],
  draft: true,
};

export function BusinessExplainerRoot() {
  return (
    <Composition
      id="BusinessExplainer"
      component={BusinessExplainer}
      defaultProps={DEFAULT_PROPS}
      width={1920}
      height={1080}
      fps={30}
      durationInFrames={1}
      calculateMetadata={({ props }) => calculateBusinessMetadata({
        document: props.document,
        audioDurationSec: props.audioDurationSec,
      })}
    />
  );
}
