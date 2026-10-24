export type TimedWord = {
  text: string;
  startSec: number;
  endSec: number;
};

export type WordCue = {
  word: string;
  occurrence?: number;
  offsetSec?: number;
};

export type CueLocation = {
  file: string;
  sceneId: string;
  field: string;
};

export type ResolvedWordCue = {
  word: string;
  matchedWord: string;
  occurrence: number;
  wordStartSec: number;
  appearSec: number;
  offsetSec: number;
  startFrame: number;
  inWindow: boolean;
};

const MIN_CUE_OFFSET_SEC = -0.3;
const MAX_CUE_OFFSET_SEC = 0.2;

function roundedMilliseconds(value: number): number {
  return Number(value.toFixed(3));
}

export function normalizeCueWord(value: string): string {
  return value.normalize('NFC').toLocaleLowerCase('vi').replace(/[^\p{L}\p{M}\p{N}%]/gu, '');
}

function cueError(location: CueLocation, message: string): Error {
  return new Error(`${location.file}: scene ${location.sceneId} field ${location.field}: ${message}`);
}

export function resolveWordCue(
  cue: WordCue,
  words: ReadonlyArray<TimedWord>,
  fps: number,
  location: CueLocation,
): ResolvedWordCue {
  if (!Number.isFinite(fps) || fps <= 0) {
    throw cueError(location, 'fps must be a finite positive number.');
  }
  const requestedOccurrence = cue.occurrence ?? 1;
  if (!Number.isInteger(requestedOccurrence) || requestedOccurrence < 1) {
    throw cueError(location, 'occurrence must be a positive integer.');
  }
  const requestedOffsetSec = cue.offsetSec ?? -0.2;
  if (!Number.isFinite(requestedOffsetSec) || requestedOffsetSec < MIN_CUE_OFFSET_SEC || requestedOffsetSec > MAX_CUE_OFFSET_SEC) {
    throw cueError(location, `offsetSec must be between ${MIN_CUE_OFFSET_SEC} and ${MAX_CUE_OFFSET_SEC} seconds.`);
  }
  const normalizedCue = normalizeCueWord(cue.word);
  if (!normalizedCue) throw cueError(location, 'word must contain letters, numbers, or percent.');

  let occurrence = 0;
  const word = words.find((candidate) => {
    if (normalizeCueWord(candidate.text) !== normalizedCue) return false;
    occurrence += 1;
    return occurrence === requestedOccurrence;
  });
  if (!word) {
    throw cueError(location, `cue word ${JSON.stringify(cue.word)} occurrence ${requestedOccurrence} was not found in word timings.`);
  }
  if (!Number.isFinite(word.startSec) || !Number.isFinite(word.endSec) || word.startSec < 0 || word.endSec < word.startSec) {
    throw cueError(location, `word timing for ${JSON.stringify(word.text)} is invalid.`);
  }

  const appearSec = roundedMilliseconds(Math.max(0, word.startSec + requestedOffsetSec));
  const offsetSec = roundedMilliseconds(appearSec - word.startSec);
  return {
    word: cue.word,
    matchedWord: word.text,
    occurrence: requestedOccurrence,
    wordStartSec: roundedMilliseconds(word.startSec),
    appearSec,
    offsetSec,
    startFrame: Math.floor(appearSec * fps),
    inWindow: offsetSec >= MIN_CUE_OFFSET_SEC && offsetSec <= MAX_CUE_OFFSET_SEC,
  };
}
