import type { TimedWord } from './caption-timing';
import { captionStartFrame } from './caption-timing';

function cueToken(value: string): string {
  return value.normalize('NFC').toLocaleLowerCase('vi').replace(/[^\p{L}\p{M}\p{N}]/gu, '');
}

export function poseSwitchFrame(
  words: ReadonlyArray<TimedWord>,
  cueWord: string,
  fps: number,
  occurrence = 1,
): number | null {
  if (occurrence < 1 || !Number.isInteger(occurrence)) return null;
  const cue = cueToken(cueWord);
  if (!cue) return null;
  let seen = 0;
  for (const word of words) {
    if (cueToken(word.text) !== cue) continue;
    seen += 1;
    if (seen === occurrence) return captionStartFrame(word.startSec, fps);
  }
  return null;
}
