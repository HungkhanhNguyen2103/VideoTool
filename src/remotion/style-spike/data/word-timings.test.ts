import { describe, expect, it } from 'vitest';
import wordData from './word-timings.json';
import { captionAtFrame, captionStartFrame, type TimedWord } from '../helpers/caption-timing';
import { findNumberCue } from '../helpers/number-cue';
import { poseSwitchFrame } from '../helpers/pose-cue';
import { isStickerNumberRevealed } from '../helpers/sticker-reveal';
import { SCENE_FRAMES, SCENE_INTERVALS, sceneIntervalsForWords, STYLE_SPIKE_FPS } from './scene-plan';

const words = wordData.wordTimings as TimedWord[];
const clipEndSec = SCENE_INTERVALS.at(-1)!.endSec;
const clippedWords = words.filter((word) => word.startSec < clipEndSec);

describe('style spike alignment data', () => {
  it('cuts each scene at the v2 narration anchors and ends with the aligned excerpt', () => {
    const v2Words: TimedWord[] = [
      { text: '40', startSec: 5.68, endSec: 6 },
      { text: '8.000', startSec: 7.28, endSec: 7.72 },
      { text: 'Nếu', startSec: 9.12, endSec: 9.6 },
      { text: '35%', startSec: 11.3, endSec: 11.74 },
      { text: '16', startSec: 14.44, endSec: 14.82 },
      { text: 'Nhân', startSec: 18.56, endSec: 19 },
      { text: '1,8', startSec: 21.96, endSec: 22.7 },
      { text: 'Nghe', startSec: 23.82, endSec: 24.3 },
      { text: '640', startSec: 37.2, endSec: 37.96 },
      { text: 'tiếng.', startSec: 41.14, endSec: 41.5 },
    ];

    expect(sceneIntervalsForWords(v2Words)).toEqual([
      { id: 'stickers', startSec: 0, endSec: 9.12 },
      { id: 'photo', startSec: 9.12, endSec: 18.56 },
      { id: 'number-test-data', startSec: 18.56, endSec: 23.82 },
      { id: 'caption-focus', startSec: 23.82, endSec: 41.5 },
    ]);
  });

  it('starts the revenue scene at its sentence and reveals 1.8 at its aligned cue', () => {
    const revenue = words.find((word) => word.text === '1,8');
    const sentenceStart = words.find((word) => word.text === 'Nhân');
    const cue = findNumberCue(words, '1,8', STYLE_SPIKE_FPS);
    expect(revenue).toBeDefined();
    expect(sentenceStart).toBeDefined();
    expect(cue).not.toBeNull();
    expect(SCENE_INTERVALS[2]!.startSec).toBe(sentenceStart!.startSec);
    expect(cue!.startFrame).toBe(Math.floor(cue!.appearSec * STYLE_SPIKE_FPS));
    expect(isStickerNumberRevealed(words, '1,8', cue!.startFrame - 1, STYLE_SPIKE_FPS)).toBe(false);
    expect(isStickerNumberRevealed(words, '1,8', cue!.startFrame, STYLE_SPIKE_FPS)).toBe(true);
    expect(SCENE_FRAMES[2]!.startFrame).toBe(Math.floor(SCENE_INTERVALS[2]!.startSec * STYLE_SPIKE_FPS));
  });

  it('reveals the 35% and 16 chips inside the photo scene at their v2 word cues', () => {
    const photoScene = SCENE_FRAMES.find((scene) => scene.id === 'photo')!;
    for (const token of ['35%', '16']) {
      const cue = findNumberCue(words, token, STYLE_SPIKE_FPS);
      expect(cue).not.toBeNull();
      expect(cue!.startFrame).toBeGreaterThanOrEqual(photoScene.startFrame);
      expect(cue!.startFrame).toBeLessThan(photoScene.endFrame);
      const localCueFrame = cue!.startFrame - photoScene.startFrame;
      expect(isStickerNumberRevealed(words, token, localCueFrame - 1, STYLE_SPIKE_FPS, photoScene.startFrame)).toBe(false);
      expect(isStickerNumberRevealed(words, token, localCueFrame, STYLE_SPIKE_FPS, photoScene.startFrame)).toBe(true);
    }
  });

  it('ends the final scene at the aligned v2 audio duration', () => {
    expect(SCENE_INTERVALS.at(-1)!.endSec).toBe(wordData.voiceoverDurationSec);
  });

  it('has positive, non-overlapping word intervals', () => {
    for (const [index, word] of words.entries()) {
      expect(word.endSec).toBeGreaterThan(word.startSec);
      if (index > 0) expect(words[index - 1]!.endSec).toBeLessThanOrEqual(word.startSec);
    }
  });

  it('uses the number cue appearance frame as a contiguous photo-to-card boundary', () => {
    expect(SCENE_FRAMES[1]!.endFrame).toBe(SCENE_FRAMES[2]!.startFrame);
    expect(SCENE_FRAMES[2]!.startSec).toBe(SCENE_INTERVALS[2]!.startSec);
  });

  it('requires a timed number cue instead of a fixed fallback time', () => {
    expect(() => sceneIntervalsForWords(words.filter((word) => word.text !== '1,8'))).toThrow(/timed 1,8 narration cue/u);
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

  it('keeps the 640 cue in the caption-focus scene at its v2 word timing', () => {
    const cue = words.find((word) => word.text === '640');
    expect(cue?.startSec).toBe(37.2);
    expect(cue!.startSec).toBeGreaterThanOrEqual(SCENE_INTERVALS[3].startSec);
    expect(cue!.startSec).toBeLessThan(SCENE_INTERVALS[3].endSec);
    expect(poseSwitchFrame(words, '640', STYLE_SPIKE_FPS)).toBe(captionStartFrame(cue!.startSec, STYLE_SPIKE_FPS));
  });
});
