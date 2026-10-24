import wordData from './word-timings.json';
import { findNumberCue } from '../helpers/number-cue';
import type { TimedWord } from '../helpers/caption-timing';

export const STYLE_SPIKE_FPS = 30;
export const STYLE_SPIKE_WIDTH = 1920;
export const STYLE_SPIKE_HEIGHT = 1080;

function findWordIndexAfter(words: ReadonlyArray<TimedWord>, text: string, afterIndex = -1): number {
  const index = words.findIndex((word, wordIndex) => wordIndex > afterIndex && word.text === text);
  if (index < 0) throw new RangeError(`A timed ${text} narration word is required for the spike scene cut.`);
  return index;
}

export function sceneIntervalsForWords(words: ReadonlyArray<TimedWord>, audioDurationSec = words.at(-1)?.endSec ?? 0) {
  const firstOccupancyWord = findWordIndexAfter(words, 'Nếu');
  const firstSixteenWord = findWordIndexAfter(words, '16');
  const revenueSentenceWord = findWordIndexAfter(words, 'Nhân', firstSixteenWord);
  const revenueCue = findNumberCue(words, '1,8', STYLE_SPIKE_FPS);
  if (!revenueCue) throw new RangeError('A timed 1,8 narration cue is required for the number scene.');
  const costsSentenceWord = findWordIndexAfter(words, 'Nghe', revenueSentenceWord);
  const lastWord = words.at(-1);
  if (!lastWord || !Number.isFinite(audioDurationSec) || audioDurationSec < lastWord.endSec) {
    throw new RangeError('The spike audio duration must include all aligned words.');
  }

  const intervals = [
    { id: 'stickers', startSec: 0, endSec: words[firstOccupancyWord]!.startSec },
    { id: 'photo', startSec: words[firstOccupancyWord]!.startSec, endSec: words[revenueSentenceWord]!.startSec },
    { id: 'number-test-data', startSec: words[revenueSentenceWord]!.startSec, endSec: words[costsSentenceWord]!.startSec },
    { id: 'caption-focus', startSec: words[costsSentenceWord]!.startSec, endSec: audioDurationSec },
  ] as const;
  if (intervals.some((scene, index) => scene.endSec <= scene.startSec
    || (index > 0 && intervals[index - 1]!.endSec !== scene.startSec))) {
    throw new RangeError('Spike scene cuts must be positive and contiguous.');
  }
  if (revenueCue.wordStartSec < intervals[2].startSec || revenueCue.wordStartSec >= intervals[2].endSec) {
    throw new RangeError('The 1,8 narration cue must be inside the number scene.');
  }
  return intervals;
}

export const SCENE_INTERVALS = sceneIntervalsForWords(wordData.wordTimings as TimedWord[], wordData.voiceoverDurationSec);

export function secondsToFrame(seconds: number): number {
  return Math.floor(seconds * STYLE_SPIKE_FPS);
}

function secondsToEndFrame(seconds: number): number {
  return Math.ceil(seconds * STYLE_SPIKE_FPS);
}

export const SCENE_FRAMES = SCENE_INTERVALS.map((scene, index) => ({
  ...scene,
  startFrame: secondsToFrame(scene.startSec),
  endFrame: index === SCENE_INTERVALS.length - 1 ? secondsToEndFrame(scene.endSec) : secondsToFrame(scene.endSec),
}));

export const STYLE_SPIKE_DURATION_FRAMES = secondsToEndFrame(SCENE_INTERVALS.at(-1)!.endSec);
