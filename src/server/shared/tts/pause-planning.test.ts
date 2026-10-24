import { describe, expect, it } from 'vitest';
import { buildPausePlan, insertFadedPausesIntoPcm16MonoWav, measurePauseBoundarySteps } from './pause-planning';

function wavFromSamples(samples: number[]): Buffer {
  const pcm = Buffer.alloc(samples.length * 2);
  samples.forEach((sample, index) => pcm.writeInt16LE(sample, index * 2));
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(48_000, 24);
  header.writeUInt32LE(96_000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function readSample(wav: Buffer, index: number): number {
  return wav.readInt16LE(44 + index * 2);
}

describe('acoustic pause planning', () => {
  it('plans sentence-only, comma-only, and no pauses independently', () => {
    const words = [
      { text: 'First,', startSec: 0.1, endSec: 0.3 },
      { text: 'Next.', startSec: 0.5, endSec: 0.7 },
      { text: 'Last', startSec: 0.8, endSec: 0.9 },
    ];
    expect(buildPausePlan(words, 1, 0.35, 0).targets.map((target) => target.kind)).toEqual(['sentence']);
    expect(buildPausePlan(words, 1, 0, 0.15).targets.map((target) => target.kind)).toEqual(['comma']);
    expect(buildPausePlan(words, 1, 0, 0).targets).toEqual([]);
  });

  it('recognizes exclamation, question, and ellipsis sentence endings', () => {
    for (const punctuation of ['!', '?', '…']) {
      expect(buildPausePlan([
        { text: `End${punctuation}`, startSec: 0.1, endSec: 0.3 },
        { text: 'Next', startSec: 0.4, endSec: 0.5 },
      ], 1).targets[0]?.kind).toBe('sentence');
    }
  });

  it('does not split decimal or grouped number tokens at internal punctuation', () => {
    const plan = buildPausePlan([
      { text: '1,8', startSec: 0.1, endSec: 0.2 },
      { text: '8.000', startSec: 0.3, endSec: 0.4 },
      { text: 'next', startSec: 0.5, endSec: 0.6 },
    ], 1);
    expect(plan.targets).toEqual([]);
  });

  it('skips common title and abbreviation periods and trims closing quote punctuation', () => {
    const plan = buildPausePlan([
      { text: 'TP.', startSec: 0.1, endSec: 0.2 },
      { text: 'TS.', startSec: 0.3, endSec: 0.4 },
      { text: 'ThS.', startSec: 0.5, endSec: 0.6 },
      { text: 'PGS.', startSec: 0.7, endSec: 0.8 },
      { text: 'GS.', startSec: 0.9, endSec: 1 },
      { text: 'v.v.', startSec: 1.1, endSec: 1.2 },
      { text: 'Mr.', startSec: 1.3, endSec: 1.4 },
      { text: 'Dr.', startSec: 1.5, endSec: 1.6 },
      { text: 'End."', startSec: 1.7, endSec: 1.8 },
      { text: 'Next', startSec: 1.9, endSec: 2 },
    ], 1);
    expect(plan.targets.map((target) => target.afterText)).toEqual(['End."']);
  });

  it('skips a later cut when its selected boundary is within 20 milliseconds', () => {
    const wav = wavFromSamples(Array.from({ length: 96_000 }, () => 0));
    const base = buildPausePlan([
      { text: 'First.', startSec: 0.2, endSec: 0.25 },
      { text: 'Second.', startSec: 0.251, endSec: 0.255 },
      { text: 'Last', startSec: 0.26, endSec: 0.3 },
    ], 1).targets;
    const result = insertFadedPausesIntoPcm16MonoWav(wav, base);
    expect(result.placements).toHaveLength(1);
    expect(result.skipped).toMatchObject([{ afterText: 'Second.', reason: 'too-close-to-previous-cut' }]);
  });

  it('places pauses within a measured low-energy gap and fades both cut edges', () => {
    const samples = Array.from({ length: 96_000 }, (_, index) => index >= 24_000 && index < 26_400
      ? 0
      : index % 2 === 0 ? 6_000 : -6_000);
    const input = wavFromSamples(samples);
    const plan = buildPausePlan([
      { text: 'End.', startSec: 0.2, endSec: 0.5 },
      { text: 'Next', startSec: 0.55, endSec: 0.7 },
    ], 1, 0.35, 0.15);
    const inserted = insertFadedPausesIntoPcm16MonoWav(input, plan.targets);

    expect(plan.targets[0]?.searchMode).toBe('timed-gap');
    expect(inserted.placements).toHaveLength(1);
    expect(inserted.placements[0]?.cutSec).toBeGreaterThanOrEqual(0.5);
    expect(inserted.placements[0]?.cutSec).toBeLessThan(0.55);
    expect(inserted.placements[0]?.localRmsDbfs).toBe(Number.NEGATIVE_INFINITY);
    expect(inserted.wav.readUInt32LE(40)).toBe(input.readUInt32LE(40) + Math.round(0.35 * 48_000) * 2);
    expect(readSample(inserted.wav, 1_000)).toBe(readSample(input, 1_000));
    const placement = inserted.placements[0]!;
    const sampleAfterFade = placement.cutSample + 480 + 1_000;
    expect(readSample(inserted.wav, sampleAfterFade + placement.durationSamples)).toBe(readSample(input, sampleAfterFade));
    expect(measurePauseBoundarySteps(inserted.wav, inserted.placements)).toEqual([{
      afterText: 'End.',
      beforeInsertionStep: 0,
      afterInsertionStep: 0,
      maxStepWithinFadeWindows: expect.any(Number),
    }]);
  });

  it('searches around a zero-gap aligned boundary and reports when the cut could shorten a tail', () => {
    const samples = Array.from({ length: 96_000 }, (_, index) => index >= 23_520 && index < 24_480
      ? 0
      : index % 2 === 0 ? 5_000 : -5_000);
    const plan = buildPausePlan([
      { text: 'viên.', startSec: 0.2, endSec: 0.5 },
      { text: 'Giả', startSec: 0.5, endSec: 0.7 },
    ], 1);
    const result = insertFadedPausesIntoPcm16MonoWav(wavFromSamples(samples), plan.targets);

    expect(plan.targets[0]?.searchMode).toBe('aligned-boundary');
    expect(plan.targets[0]?.searchStartSec).toBeCloseTo(0.4);
    expect(plan.targets[0]?.searchEndSec).toBeCloseTo(0.6);
    expect(result.placements).toHaveLength(1);
    expect(result.placements[0]?.localRmsDbfs).toBe(Number.NEGATIVE_INFINITY);
    expect(result.placements[0]?.cutBeforeAlignedEnd).toBe(false);
    expect(result.placements[0]?.phonemeTailMayBeShortened).toBe(true);
  });

  it('skips a zero-gap boundary only when every candidate window is above -30 dBFS', () => {
    const samples = Array.from({ length: 96_000 }, (_, index) => index % 2 === 0 ? 12_000 : -12_000);
    const plan = buildPausePlan([
      { text: 'vowel.', startSec: 0.2, endSec: 0.5 },
      { text: 'Next', startSec: 0.5, endSec: 0.7 },
    ], 1);
    const result = insertFadedPausesIntoPcm16MonoWav(wavFromSamples(samples), plan.targets);

    expect(result.placements).toHaveLength(0);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0]).toMatchObject({
      afterText: 'vowel.',
      reason: 'above-mid-vowel-threshold',
      localRmsDbfs: expect.any(Number),
      searchWindowSec: [0.4, 0.6],
    });
    expect((result.skipped[0] as { localRmsDbfs: number }).localRmsDbfs).toBeGreaterThan(-30);
  });

  it('never schedules an added pause after the final excerpt word', () => {
    const plan = buildPausePlan([
      { text: 'First.', startSec: 0.1, endSec: 0.3 },
      { text: 'Last.', startSec: 0.6, endSec: 0.8 },
    ], 1);

    expect(plan.targets).toHaveLength(1);
    expect(plan.skipped).toMatchObject([{ wordIndex: 1, afterText: 'Last.', kind: 'sentence', durationSec: 0.35, reason: 'final-word' }]);
  });
});
