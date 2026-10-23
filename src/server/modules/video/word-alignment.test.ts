import { describe, expect, it } from 'vitest';
import { alignNarrationWords, MIN_WORD_ALIGNMENT_MATCH_RATIO, type WhisperWord } from './word-alignment';
import { mission0Narration, mission0WhisperTokens } from './word-alignment.mission0.test-data';

const whisper = (words: string[]): WhisperWord[] => words.map((word, index) => ({ word, start: index, end: index + 0.8, probability: 0.9 }));

const previousNormalize = (value: string): string => value.toLowerCase().replace(/đ/g, 'd').normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');

function previousMatchedPairs(narration: string, transcriptTokens: string[]): Array<[number, number]> {
  const wanted = narration.trim().split(/\s+/u).map(previousNormalize);
  const transcript = transcriptTokens.map(previousNormalize);
  const cols = transcript.length + 1;
  const dp = new Uint16Array((wanted.length + 1) * cols);
  for (let i = wanted.length - 1; i >= 0; i -= 1) {
    for (let j = transcript.length - 1; j >= 0; j -= 1) {
      dp[i * cols + j] = wanted[i] && wanted[i] === transcript[j]
        ? 1 + dp[(i + 1) * cols + j + 1]!
        : Math.max(dp[(i + 1) * cols + j]!, dp[i * cols + j + 1]!);
    }
  }
  const pairs: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < wanted.length && j < transcript.length) {
    if (wanted[i] && wanted[i] === transcript[j] && dp[i * cols + j] === 1 + dp[(i + 1) * cols + j + 1]!) {
      pairs.push([i, j]); i += 1; j += 1;
    } else if (dp[(i + 1) * cols + j]! >= dp[i * cols + j + 1]!) i += 1;
    else j += 1;
  }
  return pairs;
}

function timedMission0Words(tokens: string[]): WhisperWord[] {
  return tokens.map((word, index) => ({ word, start: index * 0.1, end: index * 0.1 + 0.02, probability: 0.9 }));
}

describe('alignNarrationWords', () => {
  it('keeps narration spelling and punctuation, ignoring case and accents', () => {
    const result = alignNarrationWords('Đây là Kodak, ở Mỹ.', whisper(['day', 'la', 'kodak', 'o', 'my']), 5);
    expect(result.words?.map((word) => word.text)).toEqual(['Đây', 'là', 'Kodak,', 'ở', 'Mỹ.']);
    expect(result.words?.[2]).toEqual({ text: 'Kodak,', startSec: 2, endSec: 2.8 });
  });

  it('interpolates a digit over spoken-out number words while preserving neighbors', () => {
    const result = alignNarrationWords('Vào năm 2012 Kodak bắt đầu phá sản.', whisper(['vao', 'nam', 'hai', 'nghin', 'khong', 'tram', 'muoi', 'hai', 'kodak', 'bat', 'dau', 'pha', 'san']), 13);
    expect(result.words?.[1]).toMatchObject({ startSec: 1, endSec: 1.8 });
    expect(result.words?.[2]).toEqual({ text: '2012', startSec: 1.8, endSec: 8 });
    expect(result.words?.[3]).toMatchObject({ startSec: 8, endSec: 8.8 });
  });

  it('matches acronyms and foreign names, discarding an inserted transcript word', () => {
    const result = alignNarrationWords('CEO của Eastman Kodak đến New York.', whisper(['ceo', 'cua', 'eastman', 'kodak', 'da', 'den', 'new', 'york']), 8);
    expect(result.words?.map((word) => word.text)).toEqual(['CEO', 'của', 'Eastman', 'Kodak', 'đến', 'New', 'York.']);
    expect(result.words?.[4]).toMatchObject({ startSec: 5 });
  });

  it('accepts exactly 70% matches and rejects below 70%', () => {
    expect(MIN_WORD_ALIGNMENT_MATCH_RATIO).toBe(0.7);
    const tokens = 'a b c d e f g h i j';
    expect(alignNarrationWords(tokens, whisper(['a', 'b', 'c', 'd', 'e', 'f', 'g']), 8).words).not.toBeNull();
    expect(alignNarrationWords(tokens, whisper(['a', 'b', 'c', 'd', 'e', 'f']), 8).words).toBeNull();
  });

  it.each([
    [[{ word: 'a', start: -0.1, end: 0.2, probability: 1 }], 1],
    [[{ word: 'a', start: 0, end: 0.8, probability: 1 }, { word: 'b', start: 0.7, end: 1, probability: 1 }], 2],
    [[{ word: 'a', start: 0, end: 1.1, probability: 1 }], 1],
  ])('rejects invalid raw timing spans', (words, duration) => {
    expect(alignNarrationWords('a b', words, duration).words).toBeNull();
  });

  it.each([
    { narration: '8.000', pieces: ['8', '.000'] },
    { narration: '0,4', pieces: ['0', ',4'] },
    { narration: '2.500', pieces: ['2', '.500'] },
    { narration: '1,8', pieces: ['1', ',8'] },
  ])('aligns separated number $narration from adjacent Whisper fragments', ({ narration, pieces }) => {
    const rawWords: WhisperWord[] = pieces.map((word, index) => ({
      word, start: 0.25 + index * 0.7, end: 0.55 + index * 0.7, probability: 0.9,
    }));
    const result = alignNarrationWords(narration, rawWords, 2);
    expect(result.matchedRatio).toBe(1);
    expect(result.words).toEqual([{ text: narration, startSec: rawWords[0]!.start, endSec: rawWords.at(-1)!.end }]);
  });

  it('coalesces fragments split across Whisper words and inner whitespace pieces', () => {
    const rawWords: WhisperWord[] = [
      { word: '8 .', start: 0.2, end: 0.8, probability: 0.9 },
      { word: '000', start: 1, end: 1.3, probability: 0.9 },
    ];
    const result = alignNarrationWords('8.000', rawWords, 2);
    expect(result.words).toEqual([{ text: '8.000', startSec: 0.2, endSec: 1.3 }]);
  });

  it.each([
    { narration: '8.000,', pieces: ['8', '.000'] },
    { narration: '2.500.', pieces: ['2', '.500'] },
  ])('strips trailing sentence punctuation from narration number $narration only for matching', ({ narration, pieces }) => {
    const rawWords: WhisperWord[] = pieces.map((word, index) => ({
      word, start: 0.3 + index * 0.6, end: 0.5 + index * 0.6, probability: 0.9,
    }));
    const result = alignNarrationWords(narration, rawWords, 2);
    expect(result.matchedRatio).toBe(1);
    expect(result.words?.[0]).toEqual({ text: narration, startSec: rawWords[0]!.start, endSec: rawWords.at(-1)!.end });
  });

  it.each([
    { narration: '8.000', whisper: '8.500' },
    { narration: '0,4', whisper: '4' },
    { narration: '1,8', whisper: '18' },
  ])('does not equate numeric tokens with different values or separator shapes: $narration vs $whisper', ({ narration, whisper: transcript }) => {
    const result = alignNarrationWords(narration, whisper([transcript]), 1);
    expect(result.words).toBeNull();
    expect(result.matchedRatio).toBe(0);
  });

  it.each([
    { narration: '8.000', heard: '8000', aligns: true },
    { narration: '2500', heard: '2.500', aligns: true },
    { narration: '2.500', heard: '2,500', aligns: true },
    { narration: '2,5', heard: '2.5', aligns: true },
    { narration: '1.8', heard: '1,8', aligns: true },
    { narration: '(1,8)', heard: '1,8', aligns: true },
    { narration: "'1,8'", heard: '1,8', aligns: true },
    { narration: '1,8%', heard: '1,8', aligns: true },
    { narration: '"8.000"', heard: '8.000', aligns: true },
    { narration: '8.000', heard: '8.500', aligns: false },
    { narration: '0,4', heard: '4', aligns: false },
    { narration: '0,4', heard: '04', aligns: false },
    { narration: '1,8', heard: '18', aligns: false },
  ])('preserves numeric token matching for $narration vs $heard', ({ narration, heard, aligns }) => {
    const result = alignNarrationWords('a ' + narration + ' b', whisper(['a', heard, 'b']), 4);
    if (aligns) {
      expect(result.matchedRatio).toBe(1);
      expect(result.words?.[1]).toMatchObject({ text: narration, startSec: 1, endSec: 1.8 });
    } else {
      expect(result.words).toBeNull();
      expect(result.matchedRatio).toBe(2 / 3);
    }
  });

  it.each([
    { narration: '8.000', fragments: ['8', '.000.'] },
    { narration: '1,8', fragments: ['1', ',8,'] },
  ])('merges a final numeric fragment with trailing punctuation for $narration', ({ narration, fragments }) => {
    const rawWords: WhisperWord[] = fragments.map((word, index) => ({
      word, start: 0.2 + index * 0.6, end: 0.45 + index * 0.6, probability: 0.9,
    }));
    const result = alignNarrationWords(narration, rawWords, 2);
    expect(result.matchedRatio).toBe(1);
    expect(result.words).toEqual([{ text: narration, startSec: rawWords[0]!.start, endSec: rawWords.at(-1)!.end }]);
  });
  it('keeps 640 aligned when the narration says nghìn but Whisper adds .000', () => {
    const rawWords: WhisperWord[] = [
      { word: 'điện', start: 0, end: 0.1, probability: 0.9 },
      { word: 'khoảng', start: 0.2, end: 0.3, probability: 0.9 },
      { word: '640', start: 0.4, end: 0.5, probability: 0.9 },
      { word: '.000', start: 0.6, end: 0.7, probability: 0.9 },
      { word: 'đồng', start: 0.8, end: 0.9, probability: 0.9 },
      { word: 'hôm', start: 1, end: 1.1, probability: 0.9 },
      { word: 'nay', start: 1.2, end: 1.3, probability: 0.9 },
    ];
    const result = alignNarrationWords('điện khoảng 640 nghìn đồng hôm nay', rawWords, 2);
    expect(result.matchedRatio).toBe(6 / 7);
    expect(result.words?.[2]).toEqual({ text: '640', startSec: 0.4, endSec: 0.5 });
    expect(result.words?.[3]).toMatchObject({ text: 'nghìn' });
    expect(result.words?.[4]).toEqual({ text: 'đồng', startSec: 0.8, endSec: 0.9 });
  });

  it('preserves every previous Mission 0 match and adds only the five separated-number matches', () => {
    const narrationTokens = mission0Narration.trim().split(/\s+/u);
    const rawWords = timedMission0Words(mission0WhisperTokens);
    const previousPairs = previousMatchedPairs(mission0Narration, mission0WhisperTokens);
    const result = alignNarrationWords(mission0Narration, rawWords, rawWords.at(-1)!.end + 0.1);

    expect(narrationTokens).toHaveLength(187);
    expect(previousPairs).toHaveLength(180);
    expect(MIN_WORD_ALIGNMENT_MATCH_RATIO).toBe(0.7);
    expect(result).toMatchObject({ matchedRatio: 185 / 187, reason: null });
    expect(Object.keys(result).sort()).toEqual(['matchedRatio', 'reason', 'words']);
    expect(result.words).toHaveLength(187);
    expect(result.words?.map((word) => word.text)).toEqual(narrationTokens);

    for (const [narrationIndex, transcriptIndex] of previousPairs) {
      expect(result.words?.[narrationIndex]).toEqual({
        text: narrationTokens[narrationIndex]!,
        startSec: rawWords[transcriptIndex]!.start,
        endSec: rawWords[transcriptIndex]!.end,
      });
    }

    const newlyAligned = [
      { index: 25, fragments: ['8', '.000'] },
      { index: 57, fragments: ['8', '.000'] },
      { index: 66, fragments: ['1', ',8'] },
      { index: 88, fragments: ['0', ',4'] },
      { index: 97, fragments: ['2', '.500'] },
    ];
    let searchFrom = 0;
    for (const { index, fragments } of newlyAligned) {
      let transcriptIndex = -1;
      for (let candidate = searchFrom; candidate <= mission0WhisperTokens.length - fragments.length; candidate += 1) {
        if (fragments.every((fragment, offset) => mission0WhisperTokens[candidate + offset] === fragment)) {
          transcriptIndex = candidate;
          break;
        }
      }
      expect(transcriptIndex).toBeGreaterThanOrEqual(0);
      expect(result.words?.[index]).toEqual({
        text: narrationTokens[index]!,
        startSec: rawWords[transcriptIndex]!.start,
        endSec: rawWords[transcriptIndex + fragments.length - 1]!.end,
      });
      searchFrom = transcriptIndex + fragments.length;
    }

    const confirmedMatches = new Set([
      ...previousPairs.map(([index]) => index),
      ...newlyAligned.map(({ index }) => index),
    ]);
    expect(confirmedMatches.size).toBe(185);
    expect(result.matchedRatio * narrationTokens.length).toBe(confirmedMatches.size);
    const matchedByTiming = new Set<number>();
    result.words?.forEach((timedWord, index) => {
      if (rawWords.some((rawWord) => rawWord.start === timedWord.startSec && rawWord.end === timedWord.endSec)) {
        matchedByTiming.add(index);
      }
    });
    for (const { index } of newlyAligned) matchedByTiming.add(index);
    expect([...matchedByTiming].sort((left, right) => left - right)).toEqual([...confirmedMatches].sort((left, right) => left - right));
    expect(narrationTokens.map((_, index) => index).filter((index) => !matchedByTiming.has(index))).toEqual([89, 107]);
    expect(narrationTokens[89]).toBe('kilô-oát');
    expect(narrationTokens[107]).toBe('nghìn');
    expect(previousPairs.some(([index]) => index === 89 || index === 107)).toBe(false);
    expect(result.matchedRatio * narrationTokens.length).toBe(185);
  });
});
