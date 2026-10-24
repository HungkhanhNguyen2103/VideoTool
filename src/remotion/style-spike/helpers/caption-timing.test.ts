import { describe, expect, it } from 'vitest';
import { captionAtFrame, captionStartFrame, groupCaptionWords, type TimedWord } from './caption-timing';

const words: TimedWord[] = [
  { text: 'Hôm', startSec: 0, endSec: 0.16 },
  { text: 'nay', startSec: 0.16, endSec: 0.34 },
  { text: 'mình', startSec: 0.34, endSec: 0.58 },
  { text: 'thử', startSec: 0.58, endSec: 0.82 },
  { text: 'tính.', startSec: 0.82, endSec: 1.04 },
];

describe('caption timing helpers', () => {
  it('rounds representative non-frame-aligned starts to their expected frames', () => {
    expect(captionStartFrame(0.34, 30)).toBe(10);
    expect(captionStartFrame(0.82, 30)).toBe(25);
    expect(10 / 30 - 0.34).toBeCloseTo(-1 / 150, 7);
    expect(25 / 30 - 0.82).toBeCloseTo(2 / 150, 7);
  });

  it('activates the corresponding word at the rounded start frame', () => {
    expect(captionAtFrame(words, captionStartFrame(0.34, 30), 30)).toEqual({ words, activeIndex: 2 });
  });

  it('holds the previous word through pauses shorter than half a second', () => {
    const paused = [{ text: 'một', startSec: 0.2, endSec: 0.4 }, { text: 'hai', startSec: 0.8, endSec: 1 }];
    expect(captionAtFrame(paused, 18, 30)).toEqual({ words: paused, activeIndex: 0 });
  });

  it('clears a caption once the silence reaches half a second', () => {
    const paused = [{ text: 'một', startSec: 0.2, endSec: 0.4 }, { text: 'hai', startSec: 1, endSec: 1.2 }];
    expect(captionAtFrame(paused, 27, 30)).toBeNull();
  });

  it('holds a sentence caption over a short pause before the next sentence', () => {
    const paused = [{ text: 'xong.', startSec: 0, endSec: 0.3 }, { text: 'Sau', startSec: 0.7, endSec: 0.9 }];
    expect(captionAtFrame(paused, 15, 30)).toEqual({ words: [paused[0]], activeIndex: 0 });
  });

  it('splits caption groups at sentence stops and the character limit', () => {
    const grouped = groupCaptionWords([
      { text: 'one', startSec: 0, endSec: 0.1 },
      { text: 'two', startSec: 0.1, endSec: 0.2 },
      { text: 'three.', startSec: 0.2, endSec: 0.3 },
      { text: 'a-long-word', startSec: 0.3, endSec: 0.4 },
      { text: 'next', startSec: 0.4, endSec: 0.5 },
    ], 10);
    expect(grouped.map((group) => group.map((word) => word.text))).toEqual([['one', 'two'], ['three.'], ['a-long-word'], ['next']]);
  });
});
