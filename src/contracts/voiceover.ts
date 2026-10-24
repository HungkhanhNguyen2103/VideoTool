import { z } from 'zod';
import { hashNarration } from './name-keywords';

export const DEFAULT_VOICE_SPEED = 1;
export const DEFAULT_SENTENCE_PAUSE_SEC = 0.35;
export const DEFAULT_COMMA_PAUSE_SEC = 0.15;

export function hasVoiceSpeedStep(value: number): boolean {
  return Math.abs(value * 20 - Math.round(value * 20)) < 1e-8;
}

export const VoiceSpeedSchema = z.number().finite().min(0.8).max(1.3).refine(hasVoiceSpeedStep, {
  message: 'Voice speed must use 0.05 steps.',
}).default(DEFAULT_VOICE_SPEED);

export function hasVoicePauseStep(value: number): boolean {
  return Math.abs(value * 20 - Math.round(value * 20)) < 1e-8;
}

export const VoicePauseSecValueSchema = z.number().finite().min(0).max(1.5).refine(hasVoicePauseStep, {
  message: 'Voice pauses must use 0.05 steps.',
});
export const VoicePauseSecSchema = VoicePauseSecValueSchema.default(0);


const EffectiveTtsSpeedSchema = z.number().finite().min(0.5).max(2);
export const VoiceoverInputSchema = z.object({
  voice: z.string().min(1),
  speed: EffectiveTtsSpeedSchema,
  sentencePauseSec: VoicePauseSecSchema,
  commaPauseSec: VoicePauseSecSchema,
  // Older projects have no narration fingerprint. They parse safely but are stale
  // until regenerated, because freshness requires this value to be present.
  narrationHash: z.string().min(1).optional(),
});
export type VoiceoverInput = z.infer<typeof VoiceoverInputSchema>;
type CompatibleVoiceoverInput = Omit<VoiceoverInput, 'sentencePauseSec' | 'commaPauseSec'>
  & Partial<Pick<VoiceoverInput, 'sentencePauseSec' | 'commaPauseSec'>>;

export function isVoiceoverFresh(
  scene: { narration: string; audioFileId: string | null; voiceoverInput?: CompatibleVoiceoverInput | null },
  project: { voiceoverVoice: string; voiceSpeed: number; sentencePauseSec?: number; commaPauseSec?: number },
): boolean {
  const voiceoverInput = scene.voiceoverInput;
  return scene.audioFileId !== null
    && voiceoverInput != null
    && voiceoverInput.voice === project.voiceoverVoice
    && voiceoverInput.speed === project.voiceSpeed
    && (voiceoverInput.sentencePauseSec ?? 0) === (project.sentencePauseSec ?? 0)
    && (voiceoverInput.commaPauseSec ?? 0) === (project.commaPauseSec ?? 0)
    && voiceoverInput.narrationHash === hashNarration(scene.narration);
}
