import { captionWordGapPx, captionWordWidthPx, type CaptionLayout } from './caption-layout';

export type TimedWord = {
  text: string;
  startSec: number;
  endSec: number;
};

export type CaptionAtFrame = {
  words: TimedWord[];
  activeIndex: number;
  overWide: boolean;
};

export type CaptionWordGroup = { words: TimedWord[]; overWide: boolean };
export type CaptionAtFrameOptions = {
  maxCharacters?: number;
  holdDurationSec?: number;
  layout?: Pick<CaptionLayout, 'maxLines' | 'maxWidthPx' | 'fontSizePx'>;
};

export function captionStartFrame(startSec: number, fps: number): number {
  return Math.round(startSec * fps);
}

function endsSentence(text: string): boolean {
  return /[.!?…]$/u.test(text);
}

export function groupCaptionWords(words: ReadonlyArray<TimedWord>, maxCharacters = 40): TimedWord[][] {
  const groups: TimedWord[][] = [];
  let current: TimedWord[] = [];
  let currentCharacters = 0;

  for (const word of words) {
    const additionalCharacters = word.text.length + (current.length > 0 ? 1 : 0);
    if (current.length > 0 && currentCharacters + additionalCharacters > maxCharacters) {
      groups.push(current);
      current = [];
      currentCharacters = 0;
    }

    current.push(word);
    currentCharacters += word.text.length + (current.length > 1 ? 1 : 0);
    if (endsSentence(word.text)) {
      groups.push(current);
      current = [];
      currentCharacters = 0;
    }
  }

  if (current.length > 0) groups.push(current);
  return groups;
}

export function groupCaptionWordsByWidth(
  words: ReadonlyArray<TimedWord>,
  maxWidthPx: number,
  fontSizePx: number,
): CaptionWordGroup[] {
  if (!Number.isFinite(maxWidthPx) || maxWidthPx <= 0) {
    throw new RangeError('Caption width must be finite and positive.');
  }
  const wordGapPx = captionWordGapPx(fontSizePx);
  const groups: CaptionWordGroup[] = [];
  const pushBalancedRun = (run: TimedWord[]): void => {
    if (run.length === 0) return;

    const wordWidths = run.map((word) => captionWordWidthPx(word.text, fontSizePx));
    let minimumGroupCount = 0;
    let greedyWidthPx = 0;
    let greedyWordCount = 0;
    for (const wordWidthPx of wordWidths) {
      const nextWidthPx = greedyWidthPx + (greedyWordCount > 0 ? wordGapPx : 0) + wordWidthPx;
      if (greedyWordCount > 0 && nextWidthPx > maxWidthPx) {
        minimumGroupCount += 1;
        greedyWidthPx = wordWidthPx;
        greedyWordCount = 1;
      } else {
        greedyWidthPx = nextWidthPx;
        greedyWordCount += 1;
      }
    }
    if (greedyWordCount > 0) minimumGroupCount += 1;

    const bestMinimumDurations = Array.from(
      { length: run.length + 1 },
      () => Array.from({ length: minimumGroupCount + 1 }, () => Number.NEGATIVE_INFINITY),
    );
    const bestGroupEnds = Array.from(
      { length: run.length + 1 },
      () => Array.from({ length: minimumGroupCount + 1 }, () => -1),
    );
    bestMinimumDurations[run.length]![0] = Number.POSITIVE_INFINITY;

    for (let groupsLeft = 1; groupsLeft <= minimumGroupCount; groupsLeft += 1) {
      for (let startIndex = run.length - 1; startIndex >= 0; startIndex -= 1) {
        let groupWidthPx = 0;
        for (let endIndex = startIndex; endIndex < run.length; endIndex += 1) {
          groupWidthPx += (endIndex > startIndex ? wordGapPx : 0) + wordWidths[endIndex]!;
          if (groupWidthPx > maxWidthPx) break;

          const suffixMinimumDuration = bestMinimumDurations[endIndex + 1]![groupsLeft - 1]!;
          if (suffixMinimumDuration === Number.NEGATIVE_INFINITY) continue;

          const groupDurationSec = run[endIndex]!.endSec - run[startIndex]!.startSec;
          const candidateMinimumDuration = Math.min(groupDurationSec, suffixMinimumDuration);
          const bestMinimumDuration = bestMinimumDurations[startIndex]![groupsLeft]!;
          const bestEndIndex = bestGroupEnds[startIndex]![groupsLeft]!;
          const tied = Math.abs(candidateMinimumDuration - bestMinimumDuration) <= 1e-9;
          if (candidateMinimumDuration > bestMinimumDuration + 1e-9 || (tied && endIndex > bestEndIndex)) {
            bestMinimumDurations[startIndex]![groupsLeft] = candidateMinimumDuration;
            bestGroupEnds[startIndex]![groupsLeft] = endIndex;
          }
        }
      }
    }

    let startIndex = 0;
    let groupsLeft = minimumGroupCount;
    while (groupsLeft > 0) {
      const endIndex = bestGroupEnds[startIndex]![groupsLeft]!;
      if (endIndex < startIndex) throw new Error('Unable to reconstruct balanced caption groups.');
      groups.push({ words: run.slice(startIndex, endIndex + 1), overWide: false });
      startIndex = endIndex + 1;
      groupsLeft -= 1;
    }
  };

  const pushSentence = (sentence: TimedWord[]): void => {
    let fittingRun: TimedWord[] = [];
    for (const word of sentence) {
      if (captionWordWidthPx(word.text, fontSizePx) > maxWidthPx) {
        pushBalancedRun(fittingRun);
        fittingRun = [];
        groups.push({ words: [word], overWide: true });
      } else {
        fittingRun.push(word);
      }
    }
    pushBalancedRun(fittingRun);
  };

  let sentence: TimedWord[] = [];
  for (const word of words) {
    sentence.push(word);
    if (endsSentence(word.text)) {
      pushSentence(sentence);
      sentence = [];
    }
  }
  pushSentence(sentence);
  return groups;
}

export function captionAtFrame(
  words: ReadonlyArray<TimedWord>,
  frame: number,
  fps: number,
  options: CaptionAtFrameOptions = {},
): CaptionAtFrame | null {
  const maxCharacters = options.maxCharacters ?? 40;
  const holdDurationSec = options.holdDurationSec ?? 0.5;
  const activeWordIndex = words.findIndex((word) => {
    const startFrame = captionStartFrame(word.startSec, fps);
    const endFrame = Math.max(startFrame + 1, captionStartFrame(word.endSec, fps));
    return frame >= startFrame && frame < endFrame;
  });
  let targetWordIndex = activeWordIndex;
  if (targetWordIndex < 0) {
    for (let index = 0; index < words.length; index += 1) {
      const word = words[index]!;
      const endFrame = Math.max(captionStartFrame(word.startSec, fps) + 1, captionStartFrame(word.endSec, fps));
      if (frame >= endFrame) targetWordIndex = index;
      else break;
    }
    const previousWord = words[targetWordIndex];
    const pauseSec = previousWord ? frame / fps - previousWord.endSec : Number.POSITIVE_INFINITY;
    if (pauseSec < 0 || pauseSec >= holdDurationSec) return null;
  }

  const groupedWords: CaptionWordGroup[] = options.layout?.maxLines === 1
    ? groupCaptionWordsByWidth(words, options.layout.maxWidthPx, options.layout.fontSizePx)
    : groupCaptionWords(words, maxCharacters).map((group) => ({ words: group, overWide: false }));
  let firstWordIndex = 0;
  for (const group of groupedWords) {
    const lastWordIndex = firstWordIndex + group.words.length;
    if (targetWordIndex < lastWordIndex) {
      return { words: group.words, activeIndex: targetWordIndex - firstWordIndex, overWide: group.overWide };
    }
    firstWordIndex = lastWordIndex;
  }
  return null;
}
