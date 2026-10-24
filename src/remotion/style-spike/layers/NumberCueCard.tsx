import { useCurrentFrame, useVideoConfig } from 'remotion';
import type { TimedWord } from '../helpers/caption-timing';
import { findNumberCue } from '../helpers/number-cue';
import { NumberCard } from './NumberCard';

export function NumberCueCard({
  words,
  sceneStartFrame,
  token,
  label,
  value,
  detail,
}: {
  words: ReadonlyArray<TimedWord>;
  sceneStartFrame: number;
  token: string;
  label: string;
  value: string;
  detail: string;
}) {
  const frame = useCurrentFrame() + sceneStartFrame;
  const { fps } = useVideoConfig();
  const cue = findNumberCue(words, token, fps);
  if (!cue || frame < cue.startFrame || frame >= cue.endFrame) return null;
  return <NumberCard label={label} value={value} detail={detail} variant="cue" />;
}
