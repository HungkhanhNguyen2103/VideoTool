export type NumberCueWord = { text: string; startSec: number; endSec: number };

export type NumberCue = {
  token: string;
  wordStartSec: number;
  appearSec: number;
  endSec: number;
  startFrame: number;
  endFrame: number;
  offsetSec: number;
};

function roundedMilliseconds(value: number): number {
  return Number(value.toFixed(3));
}

function cleanNumberToken(text: string): string {
  return text.replace(/^[^\p{N}]+/u, '').replace(/[^\p{N}%]+$/u, '');
}

export function findNumberCue(
  words: ReadonlyArray<NumberCueWord>,
  token: string,
  fps: number,
  leadSec = 0.2,
  tailSec = 0.8,
): NumberCue | null {
  if (!Number.isFinite(fps) || fps <= 0 || !Number.isFinite(leadSec) || leadSec < 0
    || !Number.isFinite(tailSec) || tailSec < 0 || !token.trim()) {
    throw new RangeError('Number cue timing inputs must be finite and non-negative.');
  }
  const normalizedToken = cleanNumberToken(token);
  const word = words.find((candidate) => cleanNumberToken(candidate.text) === normalizedToken);
  if (!word) return null;
  if (!Number.isFinite(word.startSec) || !Number.isFinite(word.endSec) || word.startSec < 0 || word.endSec < word.startSec) {
    throw new RangeError('Number cue word timing is invalid.');
  }
  const appearSec = roundedMilliseconds(Math.max(0, word.startSec - leadSec));
  const endSec = roundedMilliseconds(word.endSec + tailSec);
  return {
    token,
    wordStartSec: word.startSec,
    appearSec,
    endSec,
    startFrame: Math.floor(appearSec * fps),
    endFrame: Math.round(endSec * fps),
    offsetSec: roundedMilliseconds(appearSec - word.startSec),
  };
}
