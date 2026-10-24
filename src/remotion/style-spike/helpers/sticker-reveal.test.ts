import { describe, expect, it } from 'vitest';
import { isStickerNumberRevealed } from './sticker-reveal';

describe('isStickerNumberRevealed', () => {
  const words = [
    { text: '40', startSec: 4.8, endSec: 5.1 },
    { text: '8.000', startSec: 6.1, endSec: 6.52 },
  ];

  it('reveals each sticker figure 200 ms before its spoken word', () => {
    expect(isStickerNumberRevealed(words, '40', 137, 30)).toBe(false);
    expect(isStickerNumberRevealed(words, '40', 138, 30)).toBe(true);
    expect(isStickerNumberRevealed(words, '8.000', 176, 30)).toBe(false);
    expect(isStickerNumberRevealed(words, '8.000', 177, 30)).toBe(true);
  });

  it('keeps a configured chip visible when its number is absent from the transcript', () => {
    expect(isStickerNumberRevealed(words, '35%', 0, 30)).toBe(true);
  });

  it('adds the scene start frame when comparing local animation time to an absolute word cue', () => {
    expect(isStickerNumberRevealed(words, '40', 37, 30, 100)).toBe(false);
    expect(isStickerNumberRevealed(words, '40', 38, 30, 100)).toBe(true);
  });

  it('reveals the photo callout chips at the 35% and 16 v2 spoken cues with the same 200 ms lead', () => {
    const photoWords = [
      { text: '35%', startSec: 11.3, endSec: 11.7 },
      { text: '16', startSec: 14.44, endSec: 14.8 },
    ];

    expect(isStickerNumberRevealed(photoWords, '35%', 59, 30, 273)).toBe(false);
    expect(isStickerNumberRevealed(photoWords, '35%', 60, 30, 273)).toBe(true);
    expect(isStickerNumberRevealed(photoWords, '16', 153, 30, 273)).toBe(false);
    expect(isStickerNumberRevealed(photoWords, '16', 154, 30, 273)).toBe(true);
  });
});
