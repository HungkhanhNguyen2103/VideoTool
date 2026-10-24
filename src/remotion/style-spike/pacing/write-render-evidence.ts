import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import wordData from '../data/word-timings.json';
import { captionAtFrame, captionStartFrame, type TimedWord } from '../helpers/caption-timing';
import { findNumberCue } from '../helpers/number-cue';
import { SCENE_FRAMES, STYLE_SPIKE_FPS } from '../data/scene-plan';

const outputDirectory = path.resolve(process.env.STYLE_SPIKE_OUTPUT_DIR ?? 'data/files/.verification/phase-1c/render-v2-audio-v2');
const words = wordData.wordTimings as TimedWord[];
const captionSampleCount = 20;
const captionMeasurementBasis = 'renderer_captionStartFrame_formula_only_not_independent_mp4_measurement';
const numberMeasurementBasis = 'v2_alignment_json_plus_findNumberCue_frame_calculation';

function csvCell(value: string | number | boolean): string {
  return `"${String(value).replaceAll('"', '""')}"`;
}

function csvTable(rows: ReadonlyArray<ReadonlyArray<string | number | boolean>>): string {
  return `${rows.map((row) => row.map(csvCell).join(',')).join('\n')}\n`;
}

if (words.length < captionSampleCount) throw new RangeError('The v2 alignment has too few words for the caption timing sample.');

const captionRows = Array.from({ length: captionSampleCount }, (_, sample) => {
  const index = Math.floor(sample * (words.length - 1) / (captionSampleCount - 1));
  const word = words[index]!;
  const frame = captionStartFrame(word.startSec, STYLE_SPIKE_FPS);
  const caption = captionAtFrame(words, frame, STYLE_SPIKE_FPS);
  const activeWord = caption?.words[caption.activeIndex]?.text ?? '';
  const activeWordMatches = activeWord === word.text;
  if (!activeWordMatches) throw new Error(`Caption timing formula selected a different word at index ${index}.`);
  return [
    index,
    word.text,
    word.startSec,
    frame,
    Number((frame / STYLE_SPIKE_FPS).toFixed(4)),
    Number(((frame / STYLE_SPIKE_FPS - word.startSec) * 1000).toFixed(1)),
    activeWordMatches,
    captionMeasurementBasis,
  ];
});

const cueSpecs = [
  { token: '40', sceneId: 'stickers' },
  { token: '8.000', sceneId: 'stickers' },
  { token: '35%', sceneId: 'photo' },
  { token: '16', sceneId: 'photo' },
  { token: '1,8', sceneId: 'number-test-data' },
  { token: '640', sceneId: 'caption-focus' },
] as const;

const cueRows = cueSpecs.map(({ token, sceneId }) => {
  const cue = findNumberCue(words, token, STYLE_SPIKE_FPS);
  const scene = SCENE_FRAMES.find((candidate) => candidate.id === sceneId);
  if (!cue || !scene) throw new Error(`Missing aligned cue or scene for ${token}.`);
  const firstVisibleFrame = Math.max(scene.startFrame, cue.startFrame);
  if (firstVisibleFrame >= scene.endFrame) throw new Error(`Number cue ${token} falls outside its assigned scene.`);
  return {
    token,
    sceneId,
    wordStartSec: cue.wordStartSec,
    cueFrame: cue.startFrame,
    sceneStartFrame: scene.startFrame,
    firstVisibleFrame,
    firstVisibleSec: Number((firstVisibleFrame / STYLE_SPIKE_FPS).toFixed(4)),
    offsetMs: Number(((firstVisibleFrame / STYLE_SPIKE_FPS - cue.wordStartSec) * 1000).toFixed(1)),
    measurementBasis: numberMeasurementBasis,
  };
});

await mkdir(outputDirectory, { recursive: true });
await writeFile(path.join(outputDirectory, 'caption-timing-sample.csv'), csvTable([
  ['word_index', 'word', 'v2_start_sec', 'formula_frame', 'formula_time_sec', 'delta_ms', 'active_token_matches', 'measurement_basis'],
  ...captionRows,
]), 'utf8');
await writeFile(path.join(outputDirectory, 'number-cue-sync.csv'), csvTable([
  ['figure', 'scene', 'word_start_sec', 'cue_frame', 'scene_start_frame', 'first_visible_frame', 'first_visible_sec', 'offset_ms', 'measurement_basis'],
  ...cueRows.map((row) => [row.token, row.sceneId, row.wordStartSec, row.cueFrame, row.sceneStartFrame, row.firstVisibleFrame, row.firstVisibleSec, row.offsetMs, row.measurementBasis]),
]), 'utf8');

console.log(JSON.stringify({
  outputDirectory,
  captionSampleCount: captionRows.length,
  captionActiveTokensMatch: captionRows.every((row) => row[6] === true),
  captionSampleIndependentOfRendererFormula: false,
  numberCues: cueRows,
}, null, 2));
