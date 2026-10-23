import { AbsoluteFill } from 'remotion';
import { paperNoiseStyle } from '../helpers/paper-noise';

export function PaperBackground() {
  return (
    <AbsoluteFill style={{ backgroundColor: '#eeeae0', overflow: 'hidden' }}>
      <AbsoluteFill style={{ background: 'radial-gradient(ellipse at 46% 42%, rgba(255,255,255,0.88) 0%, rgba(255,255,255,0.1) 66%, rgba(75,63,47,0.08) 100%)' }} />
      <svg aria-hidden="true" viewBox="0 0 1920 1080" preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
        <defs>
          <linearGradient id="paper-crease" x1="0" x2="1" y1="0" y2="1">
            <stop offset="0" stopColor="#857b68" stopOpacity="0" />
            <stop offset="0.49" stopColor="#857b68" stopOpacity="0.055" />
            <stop offset="0.54" stopColor="#fff" stopOpacity="0.2" />
            <stop offset="1" stopColor="#857b68" stopOpacity="0" />
          </linearGradient>
          <filter id="soft-crease" x="-10%" y="-10%" width="120%" height="120%">
            <feGaussianBlur stdDeviation="5" />
          </filter>
        </defs>
        <path d="M-120 164 C 356 98, 628 248, 1038 194 S 1567 92, 2040 156" fill="none" stroke="url(#paper-crease)" strokeWidth="22" filter="url(#soft-crease)" />
        <path d="M-90 800 C 358 720, 724 902, 1118 822 S 1634 736, 2020 842" fill="none" stroke="url(#paper-crease)" strokeWidth="26" filter="url(#soft-crease)" />
        <path d="M372 -60 C 456 216, 306 504, 416 772 S 466 1008, 422 1140" fill="none" stroke="url(#paper-crease)" strokeWidth="18" filter="url(#soft-crease)" />
      </svg>
      <AbsoluteFill style={{ ...paperNoiseStyle(), backgroundRepeat: 'repeat', pointerEvents: 'none' }} />
    </AbsoluteFill>
  );
}
