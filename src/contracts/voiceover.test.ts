import { describe, expect, it } from 'vitest';
import { hashNarration } from './name-keywords';
import { DEFAULT_COMMA_PAUSE_SEC, DEFAULT_SENTENCE_PAUSE_SEC, DEFAULT_VOICE_SPEED, VoiceSpeedSchema, VoicePauseSecSchema, VoiceoverInputSchema, isVoiceoverFresh } from './voiceover';

describe('voiceover freshness contract', () => {
  it('validates pause settings and defaults new projects to the approved values', () => {
    expect(DEFAULT_SENTENCE_PAUSE_SEC).toBe(0.35);
    expect(DEFAULT_COMMA_PAUSE_SEC).toBe(0.15);
    expect(VoicePauseSecSchema.parse(undefined)).toBe(0);
    expect(VoicePauseSecSchema.parse(0)).toBe(0);
    expect(VoicePauseSecSchema.parse(1.5)).toBe(1.5);
    for (const value of [-0.05, 1.55, 0.11, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => VoicePauseSecSchema.parse(value)).toThrow();
    }
  });

  it('normalizes legacy voice inputs to no added pauses', () => {
    expect(VoiceoverInputSchema.parse({ voice: 'Truc Ly', speed: 1, narrationHash: 'hash' })).toMatchObject({
      sentencePauseSec: 0,
      commaPauseSec: 0,
    });
  });

  it('defaults and validates the project narration speed', () => {
    expect(VoiceSpeedSchema.parse(undefined)).toBe(DEFAULT_VOICE_SPEED);
    expect(VoiceSpeedSchema.parse(0.8)).toBe(0.8);
    expect(VoiceSpeedSchema.parse(1.3)).toBe(1.3);
    expect(() => VoiceSpeedSchema.parse(0.75)).toThrow();
    expect(() => VoiceSpeedSchema.parse(1.1)).not.toThrow();
    expect(() => VoiceSpeedSchema.parse(1.11)).toThrow();
  });

  it('treats legacy and mismatched voice inputs as stale', () => {
    const project = { voiceoverVoice: 'Truc Ly', voiceSpeed: 1, sentencePauseSec: 0, commaPauseSec: 0 };
    const baseScene = { narration: 'Narration', audioFileId: 'voice-1', voiceoverInput: { voice: 'Truc Ly', speed: 1, sentencePauseSec: 0, commaPauseSec: 0, narrationHash: hashNarration('Narration') } };

    expect(isVoiceoverFresh({ ...baseScene, voiceoverInput: null }, project)).toBe(false);
    expect(isVoiceoverFresh({ ...baseScene, voiceoverInput: { voice: 'Truc Ly', speed: 1.2 } }, project)).toBe(false);
    expect(isVoiceoverFresh({ ...baseScene, voiceoverInput: { voice: 'Other', speed: 1 } }, project)).toBe(false);
    expect(isVoiceoverFresh(baseScene, project)).toBe(true);
    expect(isVoiceoverFresh({ ...baseScene, voiceoverInput: { ...baseScene.voiceoverInput, sentencePauseSec: 0.35 } }, project)).toBe(false);
    expect(isVoiceoverFresh({ ...baseScene, voiceoverInput: { voice: 'Truc Ly', speed: 1, narrationHash: hashNarration('Narration') } }, { ...project, sentencePauseSec: 0.35, commaPauseSec: 0.15 })).toBe(false);
  });
});
