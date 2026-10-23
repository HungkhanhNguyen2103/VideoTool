import { describe, expect, it } from 'vitest';
import wordData from './word-timings.json';
import { captionAtFrame, captionStartFrame, type TimedWord } from '../helpers/caption-timing';
import { poseSwitchFrame } from '../helpers/pose-cue';
import { SCENE_INTERVALS, STYLE_SPIKE_FPS } from './scene-plan';

const words = wordData.wordTimings as TimedWord[];
const clipEndSec = SCENE_INTERVALS.at(-1)!.endSec;
const clippedWords = words.filter((word) => word.startSec < clipEndSec);

describe('style spike alignment data', () => {
  it('has positive, non-overlapping word intervals', () => {
    for (const [index, word] of words.entries()) {
      expect(word.endSec).toBeGreaterThan(word.startSec);
      if (index > 0) expect(words[index - 1]!.endSec).toBeLessThanOrEqual(word.startSec);
    }
  });

  it('places each scene end on an aligned word end', () => {
    for (const { endSec } of SCENE_INTERVALS) {
      expect(words.some((word) => word.endSec === endSec)).toBe(true);
    }
  });

  it('activates at least 20 sampled aligned words within 150ms of their starts', () => {
    const sampleCount = 20;
    expect(clippedWords.length).toBeGreaterThanOrEqual(sampleCount);
    for (let sample = 0; sample < sampleCount; sample += 1) {
      const index = Math.floor(sample * (clippedWords.length - 1) / (sampleCount - 1));
      const word = clippedWords[index]!;
      const frame = captionStartFrame(word.startSec, STYLE_SPIKE_FPS);
      const caption = captionAtFrame(words, frame, STYLE_SPIKE_FPS);
      expect(caption).not.toBeNull();
      expect(caption!.words[caption!.activeIndex]).toEqual(word);
      expect(Math.abs(frame / STYLE_SPIKE_FPS - word.startSec) * 1000).toBeLessThanOrEqual(150);
    }
  });

  it('keeps the 640 cue in the caption-focus scene at frame 929', () => {
    const cue = words.find((word) => word.text === '640');
    expect(cue?.startSec).toBe(30.96);
    expect(cue!.startSec).toBeGreaterThanOrEqual(SCENE_INTERVALS[3].startSec);
    expect(cue!.startSec).toBeLessThan(SCENE_INTERVALS[3].endSec);
    expect(poseSwitchFrame(words, '640', STYLE_SPIKE_FPS)).toBe(929);
  });
});
