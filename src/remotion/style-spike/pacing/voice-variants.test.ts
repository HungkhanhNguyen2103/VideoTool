import { describe, expect, it } from 'vitest';
import { buildPausePlan } from './pause-planning';
import { voiceVariants } from './voice-variants';

const punctuationWords = [
  { text: 'Sentence.', startSec: 0, endSec: 0.1 },
  { text: 'Comma,', startSec: 0.25, endSec: 0.3 },
  { text: 'Sentence.', startSec: 0.45, endSec: 0.55 },
  { text: 'Last.', startSec: 0.7, endSec: 0.8 },
];

describe('voice variant pause configuration', () => {
  it.each([
    { name: 'v2', speed: 0.9, sentencePauseSec: 0.35, commaPauseSec: 0.15, expectedTotalSec: 0.85 },
    { name: 'v3', speed: 0.85, sentencePauseSec: 0.45, commaPauseSec: 0.2, expectedTotalSec: 1.1 },
  ])('$name inserts the configured pauses and omits a trailing pause', (expected) => {
    const variant = voiceVariants.find((candidate) => candidate.name === expected.name);
    expect(variant).toMatchObject({
      name: expected.name,
      speed: expected.speed,
      sentencePauseSec: expected.sentencePauseSec,
      commaPauseSec: expected.commaPauseSec,
    });
    const plan = buildPausePlan(
      punctuationWords,
      variant!.speed,
      variant!.sentencePauseSec,
      variant!.commaPauseSec,
    );
    const sentenceCount = 2;
    const commaCount = 1;

    expect(plan.targets).toHaveLength(sentenceCount + commaCount);
    expect(plan.targets.reduce((sum, pause) => sum + pause.durationSec, 0)).toBeCloseTo(expected.expectedTotalSec);
    expect(plan.targets.filter((pause) => pause.kind === 'sentence')).toHaveLength(sentenceCount);
    expect(plan.targets.filter((pause) => pause.kind === 'comma')).toHaveLength(commaCount);
    expect(plan.skipped).toMatchObject([{
      wordIndex: 3,
      afterText: 'Last.',
      kind: 'sentence',
      durationSec: variant!.sentencePauseSec,
      reason: 'final-word',
    }]);
  });
});
