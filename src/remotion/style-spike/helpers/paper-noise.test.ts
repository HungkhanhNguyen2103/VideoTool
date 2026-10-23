import { describe, expect, it } from 'vitest';
import { PAPER_NOISE, paperNoiseStyle } from './paper-noise';

describe('paper noise parameters', () => {
  it('uses the explicit stationary grain and paper tile values', () => {
    const backgroundImage = 'radial-gradient(circle at 3px 4px, rgba(70, 62, 48, 0.16) 0.5px, transparent 0.9px), radial-gradient(circle at 9px 10px, rgba(255, 255, 255, 0.75) 0.6px, transparent 1px)';
    expect(PAPER_NOISE).toEqual({
      opacity: 0.08,
      tileSizePx: 12,
      driftPerFramePx: 0,
      backgroundImage,
    });
    expect(paperNoiseStyle()).toEqual({
      backgroundImage,
      backgroundSize: '12px 12px',
      opacity: 0.08,
    });
  });
});
