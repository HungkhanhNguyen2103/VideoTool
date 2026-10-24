import { findNumberCue, type NumberCueWord } from './number-cue';

export function isStickerNumberRevealed(
  words: ReadonlyArray<NumberCueWord>,
  token: string,
  frame: number,
  fps: number,
  frameOffset = 0,
): boolean {
  const cue = findNumberCue(words, token, fps);
  return cue === null || frame + frameOffset >= cue.startFrame;
}
