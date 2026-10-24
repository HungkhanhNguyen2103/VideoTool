import { describe, expect, it } from 'vitest';
import { resolveWordCue } from './cues';

const words = [
  { text: 'Tính', startSec: 0.4, endSec: 0.7 },
  { text: '8.000', startSec: 2, endSec: 2.2 },
  { text: '8.000', startSec: 3.25, endSec: 3.55 },
  { text: 'Nếu', startSec: 4.9, endSec: 5.2 },
];

describe('resolveWordCue', () => {
  it('resolves the requested repeated numeric occurrence and offset to seconds and frames', () => {
    expect(resolveWordCue(
      { word: '8.000', occurrence: 2, offsetSec: -0.1 },
      words,
      30,
      { file: '04-pack/scenes.json', sceneId: 's3', field: 'card.cue' },
    )).toMatchObject({
      word: '8.000',
      occurrence: 2,
      wordStartSec: 3.25,
      appearSec: 3.15,
      offsetSec: -0.1,
      startFrame: 94,
      inWindow: true,
    });
  });

  it('matches a lowercase cue to an aligned capitalized Vietnamese word', () => {
    expect(resolveWordCue(
      { word: 'nếu' },
      words,
      30,
      { file: '04-pack/scenes.json', sceneId: 's2', field: 'chips.0.cue' },
    )).toMatchObject({
      word: 'nếu',
      matchedWord: 'Nếu',
      occurrence: 1,
      wordStartSec: 4.9,
      appearSec: 4.7,
      offsetSec: -0.2,
      startFrame: 141,
      inWindow: true,
    });
  });

  it('reports a missing cue with the source file, scene, and field', () => {
    expect(() => resolveWordCue(
      { word: '1,8' },
      words,
      30,
      { file: '04-pack/scenes.json', sceneId: 's4', field: 'start' },
    )).toThrow(/04-pack\/scenes\.json.*scene s4.*start.*1,8/i);
  });

  it('rejects cue offsets outside the approved window', () => {
    expect(() => resolveWordCue(
      { word: 'Tính', offsetSec: 0.21 },
      words,
      30,
      { file: '04-pack/scenes.json', sceneId: 's1', field: 'start' },
    )).toThrow(/04-pack\/scenes\.json.*scene s1.*start.*offsetSec/i);
  });

  it.each([
    { offsetSec: -0.3, appearSec: 0.2 },
    { offsetSec: 0.2, appearSec: 0.7 },
  ])('accepts the inclusive offset boundary $offsetSec', ({ offsetSec, appearSec }) => {
    expect(resolveWordCue(
      { word: 'token', offsetSec },
      [{ text: 'token', startSec: 0.5, endSec: 0.7 }],
      30,
      { file: '04-pack/scenes.json', sceneId: 's1', field: 'start' },
    )).toMatchObject({ offsetSec, appearSec, inWindow: true });
  });

  it('matches a canonically equivalent decomposed cue', () => {
    expect(resolveWordCue(
      { word: 'Cafe\u0301' },
      [{ text: 'Café', startSec: 1, endSec: 1.2 }],
      30,
      { file: '04-pack/scenes.json', sceneId: 's1', field: 'start' },
    )).toMatchObject({ word: 'Cafe\u0301', matchedWord: 'Café', appearSec: 0.8, inWindow: true });
  });
});
