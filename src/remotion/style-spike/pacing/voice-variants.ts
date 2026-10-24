export type VoiceVariantSpec = {
  name: string;
  fileName: string;
  speed: number;
  pause: boolean;
  sentencePauseSec: number;
  commaPauseSec: number;
};

export const voiceVariants: VoiceVariantSpec[] = [
  { name: 'v0-baseline', fileName: 'v0-baseline.wav', speed: 1, pause: false, sentencePauseSec: 0, commaPauseSec: 0 },
  { name: 'v1', fileName: 'v1.wav', speed: 0.9, pause: false, sentencePauseSec: 0, commaPauseSec: 0 },
  { name: 'v2', fileName: 'v2.wav', speed: 0.9, pause: true, sentencePauseSec: 0.35, commaPauseSec: 0.15 },
  { name: 'v3', fileName: 'v3.wav', speed: 0.85, pause: true, sentencePauseSec: 0.45, commaPauseSec: 0.2 },
];
