export const PAPER_NOISE = Object.freeze({
  opacity: 0.08,
  tileSizePx: 12,
  driftPerFramePx: 0,
  backgroundImage: [
    'radial-gradient(circle at 3px 4px, rgba(70, 62, 48, 0.16) 0.5px, transparent 0.9px)',
    'radial-gradient(circle at 9px 10px, rgba(255, 255, 255, 0.75) 0.6px, transparent 1px)',
  ].join(', '),
});

export function paperNoiseStyle(): { backgroundImage: string; backgroundSize: string; opacity: number } {
  return {
    backgroundImage: PAPER_NOISE.backgroundImage,
    backgroundSize: `${PAPER_NOISE.tileSizePx}px ${PAPER_NOISE.tileSizePx}px`,
    opacity: PAPER_NOISE.opacity,
  };
}
