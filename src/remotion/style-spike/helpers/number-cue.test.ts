import { describe, expect, it } from 'vitest';
import { findNumberCue } from './number-cue';

describe('number cue timing', () => {
  it('matches a percent figure while stripping only trailing punctuation', () => {
    const words = [
      { text: '35%,', startSec: 11.3, endSec: 11.74 },
      { text: '16', startSec: 14.44, endSec: 14.82 },
    ];

    expect(findNumberCue(words, '35%', 30)?.wordStartSec).toBe(11.3);
    expect(findNumberCue(words, '16', 30)?.wordStartSec).toBe(14.44);
  });

  it('places each figure 200 ms before its spoken start and holds through the phrase', () => {
    const words = [
      { text: '1,8', startSec: 18.42, endSec: 19.08 },
      { text: '640', startSec: 30.96, endSec: 31.64 },
    ];

    expect(findNumberCue(words, '1,8', 30)).toEqual({
      token: '1,8', wordStartSec: 18.42, appearSec: 18.22, endSec: 19.88,
      startFrame: 546, endFrame: 596, offsetSec: -0.2,
    });
    expect(findNumberCue(words, '640', 30)).toEqual({
      token: '640', wordStartSec: 30.96, appearSec: 30.76, endSec: 32.44,
      startFrame: 922, endFrame: 973, offsetSec: -0.2,
    });
  });

  it('returns null when a requested number does not occur in the timed words', () => {
    expect(findNumberCue([{ text: 'một', startSec: 0, endSec: 0.2 }], '640', 30)).toBeNull();
  });
});
