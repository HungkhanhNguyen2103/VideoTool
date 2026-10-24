import { describe, expect, it } from 'vitest';
import {
  MAX_FOCUS_TAG_CODE_POINTS,
  MAX_NUMBER_CARD_BANNER_CODE_POINTS,
} from './schema';
import { parseWordTimingsFile, validateScenesDocument } from './validation';

const words = [
  { text: '40', startSec: 0.8, endSec: 1 },
  { text: 'Nếu', startSec: 2, endSec: 2.2 },
  { text: '35%', startSec: 2.8, endSec: 3 },
  { text: '1,8', startSec: 4, endSec: 4.2 },
  { text: 'Nghe', startSec: 6, endSec: 6.2 },
  { text: '640', startSec: 7, endSec: 7.2 },
];

function validDocument() {
  return {
    schemaVersion: 1,
    title: 'Illustrative test data',
    fps: 30,
    width: 1920,
    height: 1080,
    inputs: { audio: 'voice/voiceover.wav', wordTimings: 'voice/word-timings.json' },
    rights: '04-pack/assets-rights.md',
    scenes: [
      {
        id: 's1', type: 'sticker-row', start: { atSec: 0 }, title: 'TEST', subtitle: 'TEST DATA',
        items: [{ asset: 'stickers/pc.png', label: '40 MÁY', accent: '#ffd56b', cue: { word: '40' } }],
      },
      {
        id: 's2', type: 'photo', start: { word: 'nếu' },
        photo: { asset: 'photos/cafe.png', motion: 'slow-zoom' }, headline: 'GIỜ MÁY', note1: 'TEST DATA',
        chips: [{ label: '35%', accent: '#f3a28c', cue: { word: '35%' } }],
        mascot: { align: 'right', poses: [{ pose: 'pointing' }, { pose: 'idea', cue: { word: '35%' } }] },
      },
      {
        id: 's3', type: 'number-card', start: { word: '1,8', offsetSec: -0.1 }, banner: 'TEST DATA',
        card: { label: 'REVENUE', value: '1,8', detail: 'illustrative', cue: { word: '1,8', offsetSec: 0 } },
      },
      {
        id: 's4', type: 'focus', start: { word: 'Nghe' }, headline: 'TEST', tags: ['TEST DATA'],
        card: { label: 'COST', value: '640', detail: 'illustrative', cue: { word: '640' } },
        mascot: { align: 'left', poses: [{ pose: 'thinking' }, { pose: 'idea', cue: { word: '640' } }] },
      },
    ],
  };
}

const context = { file: '04-pack/scenes.json', wordTimings: words, audioDurationSec: 10 };

describe('validateScenesDocument', () => {
  it('accepts the source metadata fields present in the Phase 1c word-timings file', () => {
    const parsed = parseWordTimingsFile({
      sourceProjectId: 'test-project',
      sourceProjectTitle: '__qa_fixture',
      sourceSceneId: 'test-scene',
      narration: 'TEST DATA',
      wordTimings: words.map((word) => ({ ...word, startFrame: Math.floor(word.startSec * 30), endFrame: Math.ceil(word.endSec * 30), alignerConfidence: 0.97 })),
      voiceoverDurationSec: 10,
    }, 'voice/word-timings.json');
    expect(parsed.wordTimings).toHaveLength(words.length);
    expect(parsed.wordTimings[0]).toMatchObject({ startFrame: 24, endFrame: 30, alignerConfidence: 0.97 });
  });

  it('validates all four scene types and resolves scene and element cues', () => {
    const validated = validateScenesDocument(validDocument(), context);
    expect(validated.document.scenes.map((scene) => scene.type)).toEqual(['sticker-row', 'photo', 'number-card', 'focus']);
    expect(validated.cues.find((cue) => cue.elementId === 's3.start')).toMatchObject({
      word: '1,8', occurrence: 1, wordStartSec: 4, appearSec: 3.9, offsetSec: -0.1, inWindow: true,
    });
    expect(validated.resolvedScenes.map((scene) => scene.id)).toEqual(['s1', 's2', 's3', 's4']);
  });

  it('rejects duplicate scene IDs with a source location', () => {
    const document = validDocument();
    document.scenes[1]!.id = 's1';
    expect(() => validateScenesDocument(document, context)).toThrow(/04-pack\/scenes\.json.*scene s1.*id.*unique/i);
  });

  it('rejects a cue that is missing from word timings without fallback', () => {
    const document = validDocument();
    document.scenes[2]!.start = { word: 'missing-token' };
    expect(() => validateScenesDocument(document, context)).toThrow(/04-pack\/scenes\.json.*scene s3.*start.*missing-token/i);
  });

  it('rejects scene starts that are not strictly increasing', () => {
    const document = validDocument();
    document.scenes[2]!.start = { word: '40' };
    expect(() => validateScenesDocument(document, context)).toThrow(/04-pack\/scenes\.json.*scene s3.*start.*strictly increasing/i);
  });

  it('rejects a pose outside the approved Rua So set', () => {
    const document = validDocument();
    const photoScene = document.scenes[1]! as { mascot: { poses: Array<{ pose: string }> } };
    photoScene.mascot.poses[0]!.pose = 'dancing';
    expect(() => validateScenesDocument(document, context)).toThrow(/04-pack\/scenes\.json.*scene s2.*mascot\.poses\.0\.pose/i);
  });

  it('rejects offsets beyond the approved range with a field path', () => {
    const document = validDocument();
    document.scenes[2]!.start = { word: '1,8', offsetSec: 0.21 };
    expect(() => validateScenesDocument(document, context)).toThrow(/04-pack\/scenes\.json.*scene s3.*start\.offsetSec/i);
  });

  it('allows atSec only on the first scene start', () => {
    const document = validDocument();
    document.scenes[1]!.start = { atSec: 1 };
    expect(() => validateScenesDocument(document, context)).toThrow(/04-pack\/scenes\.json.*scene s2.*start.*only.*first/i);
  });

  it('requires the first scene start to be at frame zero', () => {
    const document = validDocument();
    document.scenes[0]!.start = { atSec: 0.1 };
    expect(() => validateScenesDocument(document, context)).toThrow(/04-pack\/scenes\.json.*scene s1.*start.*frame zero/i);
  });

  it('accepts a first scene word cue that resolves to frame zero', () => {
    const document = validDocument();
    document.scenes[0]!.start = { word: 'zero' };
    const validated = validateScenesDocument(document, {
      file: '04-pack/scenes.json',
      wordTimings: [{ text: 'zero', startSec: 0, endSec: 0.1 }, ...words],
      audioDurationSec: 10,
    });
    expect(validated.resolvedScenes[0]).toMatchObject({ startSec: 0, startFrame: 0 });
  });

  it('rejects an element cue before its scene window and reports its field', () => {
    const document = validDocument();
    const photoScene = document.scenes[1]! as { mascot: { poses: Array<{ pose: string; cue?: { word: string } }> } };
    photoScene.mascot.poses[1]!.cue = { word: '40' };
    expect(() => validateScenesDocument(document, context)).toThrow(/04-pack\/scenes\.json.*scene s2.*mascot\.poses\.1\.cue.*scene window/i);
  });

  it('rejects an element cue at or after the next scene start', () => {
    const document = validDocument();
    const photoScene = document.scenes[1]! as { chips: Array<{ label: string; accent: string; cue?: { word: string } }> };
    photoScene.chips[0]!.cue = { word: '640' };
    expect(() => validateScenesDocument(document, context)).toThrow(/04-pack\/scenes\.json.*scene s2.*chips\.0\.cue.*scene window/i);
  });

  it('warns when punctuation normalization matches a different aligned token spelling', () => {
    const document = validDocument();
    const numberScene = document.scenes[2]! as { card: { cue: { word: string; offsetSec: number } } };
    numberScene.card.cue.word = '18';
    const validated = validateScenesDocument(document, context);
    expect(validated.warnings).toEqual([expect.objectContaining({
      elementId: 's3.card',
      message: expect.stringMatching(/18.*1,8.*punctuation/i),
    })]);
  });

  it('requires a non-empty illustrative banner or detail on a number card', () => {
    const document = validDocument();
    const numberScene = document.scenes[2]! as { banner?: string; card: { detail: string } };
    numberScene.banner = '';
    numberScene.card.detail = '';
    expect(() => validateScenesDocument(document, context)).toThrow(/04-pack\/scenes\.json.*scene s3.*banner.*detail/i);
  });

  it('accepts focus tags at the 32-code-point NFC limit and rejects one over', () => {
    const document = validDocument();
    const focusScene = document.scenes[3]! as { tags: string[] };
    const atLimit = 'Á'.repeat(MAX_FOCUS_TAG_CODE_POINTS);
    focusScene.tags = [atLimit];
    expect(validateScenesDocument(document, context).document.scenes[3]).toMatchObject({ tags: [atLimit] });

    focusScene.tags = ['Á'.repeat(MAX_FOCUS_TAG_CODE_POINTS + 1)];
    expect(() => validateScenesDocument(document, context)).toThrow(/04-pack\/scenes\.json.*scene s4 field tags\.0.*32 Unicode code points/i);
  });

  it('counts focus tag code points after NFC normalization', () => {
    const document = validDocument();
    const focusScene = document.scenes[3]! as { tags: string[] };
    focusScene.tags = ['A\u0301'.repeat(MAX_FOCUS_TAG_CODE_POINTS)];
    expect(validateScenesDocument(document, context).document.scenes[3]?.type).toBe('focus');
  });

  it('accepts number-card banners at the 32-code-point NFC limit and rejects one over', () => {
    const document = validDocument();
    const numberScene = document.scenes[2]! as { banner?: string };
    const atLimit = 'B'.repeat(MAX_NUMBER_CARD_BANNER_CODE_POINTS);
    numberScene.banner = atLimit;
    expect(validateScenesDocument(document, context).document.scenes[2]).toMatchObject({ banner: atLimit });

    numberScene.banner = 'B'.repeat(MAX_NUMBER_CARD_BANNER_CODE_POINTS + 1);
    expect(() => validateScenesDocument(document, context)).toThrow(/04-pack\/scenes\.json.*scene s3 field banner.*32 Unicode code points/i);
  });
});
