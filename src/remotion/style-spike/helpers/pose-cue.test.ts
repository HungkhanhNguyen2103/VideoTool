import { describe, expect, it } from 'vitest';
import { poseSwitchFrame } from './pose-cue';

describe('poseSwitchFrame', () => {
  const words = [
    { text: 'nghĩ', startSec: 0.4, endSec: 0.8 },
    { text: 'điện,', startSec: 1.13, endSec: 1.4 },
    { text: '640', startSec: 2.01, endSec: 2.3 },
  ];

  it('finds a punctuation-tolerant exact narration word', () => {
    expect(poseSwitchFrame(words, 'điện', 30)).toBe(34);
  });

  it('supports the requested occurrence and returns null when missing', () => {
    expect(poseSwitchFrame(words, 'điện', 30, 2)).toBeNull();
    expect(poseSwitchFrame(words, 'idea', 30)).toBeNull();
  });

  it('rejects invalid occurrence numbers', () => {
    expect(poseSwitchFrame(words, 'điện', 30, 0)).toBeNull();
    expect(poseSwitchFrame(words, 'điện', 30, 1.5)).toBeNull();
  });
});
