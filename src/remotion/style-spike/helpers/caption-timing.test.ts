import { describe, expect, it } from 'vitest';
import wordData from '../data/word-timings.json';
import { captionLayout, captionWordsWidthPx, wrapCaptionWords } from './caption-layout';
import { captionAtFrame, captionStartFrame, groupCaptionWords, groupCaptionWordsByWidth, type TimedWord } from './caption-timing';

const spikeWords = wordData.wordTimings as TimedWord[];
const legacySpikeGroups = [
  'Hôm nay mình thử tính xem một quán net',
  'nhỏ có bao nhiêu máy thì hòa vốn.',
  'Giả sử quán có 40 máy, giá thuê 8.000',
  'đồng một giờ.',
  'Nếu mỗi máy chỉ có người ngồi khoảng 35%',
  'thời gian, thì mỗi ngày quán mở 16 tiếng',
  'sẽ có khoảng 224 giờ máy có khách.',
  'Nhân với 8.000 đồng, doanh thu một ngày',
  'rơi vào khoảng 1,8 triệu đồng.',
  'Nghe thì nhiều, nhưng còn tiền điện,',
  'tiền mặt bằng và lương nhân viên.',
  'Giả sử mỗi máy tốn 0,4 kilô-oát giờ điện',
  'mỗi giờ chạy, giá điện 2.500 đồng một',
  'số, thì điện cũng ngốn khoảng 640 nghìn',
  'đồng mỗi ngày nếu cả 40 máy bật liên tục',
  '16 tiếng.',
];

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
    expect(captionAtFrame(words, captionStartFrame(0.34, 30), 30)).toEqual({ words, activeIndex: 2, overWide: false });
  });

  it('holds the previous word through pauses shorter than half a second', () => {
    const paused = [{ text: 'một', startSec: 0.2, endSec: 0.4 }, { text: 'hai', startSec: 0.8, endSec: 1 }];
    expect(captionAtFrame(paused, 18, 30)).toEqual({ words: paused, activeIndex: 0, overWide: false });
  });

  it('clears a caption once the silence reaches half a second', () => {
    const paused = [{ text: 'một', startSec: 0.2, endSec: 0.4 }, { text: 'hai', startSec: 1, endSec: 1.2 }];
    expect(captionAtFrame(paused, 27, 30)).toBeNull();
  });

  it('holds a sentence caption over a short pause before the next sentence', () => {
    const paused = [{ text: 'xong.', startSec: 0, endSec: 0.3 }, { text: 'Sau', startSec: 0.7, endSec: 0.9 }];
    expect(captionAtFrame(paused, 15, 30)).toEqual({ words: [paused[0]], activeIndex: 0, overWide: false });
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

  it('closes a width group at a sentence end in the middle of the input', () => {
    const sentenceWords = [
      { text: 'a', startSec: 0, endSec: 0.2 },
      { text: 'b.', startSec: 0.2, endSec: 0.4 },
      { text: 'c', startSec: 0.4, endSec: 0.6 },
      { text: 'd', startSec: 0.6, endSec: 0.8 },
    ];

    const groups = groupCaptionWordsByWidth(sentenceWords, 100, 10);

    expect(groups.map((group) => group.words.map((word) => word.text))).toEqual([['a', 'b.'], ['c', 'd']]);
  });

  it('returns no groups for empty width-aware input', () => {
    expect(groupCaptionWordsByWidth([], 100, 10)).toEqual([]);
  });

  it.each([
    [0, 10],
    [-1, 10],
    [Number.NaN, 10],
    [Number.POSITIVE_INFINITY, 10],
    [100, 0],
    [100, -10],
    [100, Number.NaN],
    [100, Number.POSITIVE_INFINITY],
  ])('rejects invalid width/font values (%s, %s)', (maxWidthPx, fontSizePx) => {
    expect(() => groupCaptionWordsByWidth(words, maxWidthPx, fontSizePx)).toThrow(RangeError);
  });

  it.each([0, 420, 440])('fits each one-line group at safeRightPx %s using the caption width estimate', (safeRightPx) => {
    const evidenceWords: TimedWord[] = 'Đây là con số ước tính cho mô hình kinh doanh.'.split(' ').map((text, index) => ({
      text,
      startSec: index * 0.2,
      endSec: index * 0.2 + 0.15,
    }));
    const layout = captionLayout(1920, 1080, safeRightPx, 1);
    const groups = groupCaptionWordsByWidth(evidenceWords, layout.maxWidthPx, layout.fontSizePx);

    expect(groups.every((group) => !group.overWide)).toBe(true);
    expect(groups.every((group) => wrapCaptionWords(group.words.map((word) => word.text), layout.maxWidthPx, layout.fontSizePx).length === 1)).toBe(true);
  });

  it('preserves every word in the evidence sentence once and in order', () => {
    const evidenceWords: TimedWord[] = 'Đây là con số ước tính cho mô hình kinh doanh.'.split(' ').map((text, index) => ({
      text,
      startSec: index * 0.2,
      endSec: index * 0.2 + 0.15,
    }));
    const layout = captionLayout(1920, 1080, 440, 1);
    const groups = groupCaptionWordsByWidth(evidenceWords, layout.maxWidthPx, layout.fontSizePx);

    expect(groups.flatMap((group) => group.words)).toEqual(evidenceWords);
  });

  it('balances a minimum-count width split to maximize its shortest group', () => {
    const timedWords = [
      { text: 'a', startSec: 0, endSec: 0.2 },
      { text: 'b', startSec: 0.2, endSec: 1.4 },
      { text: 'c', startSec: 1.4, endSec: 1.6 },
      { text: 'd', startSec: 1.6, endSec: 2.8 },
    ];
    const maxWidthPx = 23.6;
    const greedyGroups = [['a', 'b', 'c'], ['d']];
    const groups = groupCaptionWordsByWidth(timedWords, maxWidthPx, 10);
    const groupWords = groups.map((group) => group.words.map((word) => word.text));
    const durations = groups.map((group) => group.words.at(-1)!.endSec - group.words[0]!.startSec);

    expect(groups.length).toBe(greedyGroups.length);
    expect(groupWords).toEqual([['a', 'b'], ['c', 'd']]);
    expect(Math.min(...durations)).toBeCloseTo(1.4);
    expect(groups.every((group) => group.overWide
      || captionWordsWidthPx(group.words.map((word) => word.text), 10) <= maxWidthPx)).toBe(true);
  });

  it('prefers the greedy-like earlier fill when balanced splits tie', () => {
    const timedWords = 'abcdefg'.split('').map((text, index) => ({
      text,
      startSec: index,
      endSec: index + 1,
    }));

    const groups = groupCaptionWordsByWidth(timedWords, 23.6, 10);

    expect(groups.map((group) => group.words.map((word) => word.text))).toEqual([
      ['a', 'b', 'c'],
      ['d', 'e'],
      ['f', 'g'],
    ]);
  });

  it('keeps an over-wide word alone and exposes the flag through caption timing', () => {
    const overWideWord = { text: 'W'.repeat(10), startSec: 0, endSec: 0.4 };
    const nextWord = { text: 'sau', startSec: 0.4, endSec: 0.6 };
    const layout = captionLayout(800, 1080, 488, 1);
    const groups = groupCaptionWordsByWidth([overWideWord, nextWord], layout.maxWidthPx, layout.fontSizePx);
    const caption = captionAtFrame([overWideWord, nextWord], 0, 30, { layout });

    expect(groups).toEqual([
      { words: [overWideWord], overWide: true },
      { words: [nextWord], overWide: false },
    ]);
    expect(caption).toMatchObject({ words: [overWideWord], activeIndex: 0, overWide: true });
  });

  it('keeps the literal legacy grouping for the evidence sentence and 120 spike words', () => {
    const evidenceWords: TimedWord[] = 'Đây là con số ước tính cho mô hình kinh doanh.'.split(' ').map((text, index) => ({
      text,
      startSec: index * 0.2,
      endSec: index * 0.2 + 0.15,
    }));

    const expectedEvidenceGroups = [
      'Đây là con số ước tính cho mô hình kinh',
      'doanh.',
    ];
    expect(groupCaptionWords(evidenceWords).map((group) => group.map((word) => word.text).join(' ')))
      .toEqual(expectedEvidenceGroups);
    expect(captionAtFrame(evidenceWords, 0, 30)?.words.map((word) => word.text))
      .toEqual(expectedEvidenceGroups[0]!.split(' '));

    expect(spikeWords).toHaveLength(120);
    expect(groupCaptionWords(spikeWords).map((group) => group.map((word) => word.text).join(' ')))
      .toEqual(legacySpikeGroups);
    expect(captionAtFrame(spikeWords, 0, 30)?.words.map((word) => word.text))
      .toEqual(legacySpikeGroups[0]!.split(' '));
  });
});
