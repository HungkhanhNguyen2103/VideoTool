export type TimedWord = {
  text: string;
  startSec: number;
  endSec: number;
};

export type CaptionAtFrame = {
  words: TimedWord[];
  activeIndex: number;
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

export function captionAtFrame(
  words: ReadonlyArray<TimedWord>,
  frame: number,
  fps: number,
  maxCharacters = 40,
  holdDurationSec = 0.5,
): CaptionAtFrame | null {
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

  let firstWordIndex = 0;
  for (const group of groupCaptionWords(words, maxCharacters)) {
    const lastWordIndex = firstWordIndex + group.length;
    if (targetWordIndex < lastWordIndex) {
      return { words: group, activeIndex: targetWordIndex - firstWordIndex };
    }
    firstWordIndex = lastWordIndex;
  }
  return null;
}
