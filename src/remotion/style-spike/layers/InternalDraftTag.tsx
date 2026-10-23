import { AbsoluteFill } from 'remotion';

export function InternalDraftTag() {
  return (
    <AbsoluteFill style={{ pointerEvents: 'none', zIndex: 20 }}>
      <div style={{ position: 'absolute', top: 8, left: 26, padding: '6px 12px', borderRadius: 9, background: 'rgba(23, 35, 49, 0.84)', color: '#fff', fontFamily: 'Be Vietnam Pro', fontSize: 56, letterSpacing: 1.5, lineHeight: 1 }}>
        NHAP NOI BO
      </div>
    </AbsoluteFill>
  );
}
