import { describe, expect, it } from 'vitest';
import { calculateBusinessMetadata } from './composition';

describe('calculateBusinessMetadata', () => {
  it('derives Remotion frame count from the supplied audio duration and scene document', () => {
    expect(calculateBusinessMetadata({
      document: { fps: 30, width: 1920, height: 1080 },
      audioDurationSec: 41.52,
    })).toEqual({ durationInFrames: 1246, width: 1920, height: 1080, fps: 30 });
  });
});
