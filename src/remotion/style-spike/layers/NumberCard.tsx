export type NumberCardProps = {
  label: string;
  value: string;
  detail: string;
  variant?: 'hero' | 'cue';
};

export function NumberCard({ label, value, detail, variant = 'hero' }: NumberCardProps) {
  const hero = variant === 'hero';
  return (
    <div style={{
      position: 'absolute',
      top: hero ? 138 : 576,
      left: hero ? '8%' : 150,
      right: hero ? '8%' : 500,
      minHeight: hero ? 492 : 252,
      padding: hero ? '40px 54px' : '24px 32px',
      borderRadius: hero ? 34 : 28,
      background: '#183b53',
      color: '#fff9eb',
      boxShadow: '0 18px 34px rgba(28,48,63,.18)',
      display: 'flex',
      flexDirection: 'column',
      justifyContent: 'center',
    }}>
      <div style={{ fontFamily: 'Be Vietnam Pro', fontSize: hero ? 44 : 34, lineHeight: 1.1, letterSpacing: 1.1 }}>
        {label}
      </div>
      <div style={{ marginTop: hero ? 22 : 8, fontFamily: 'Be Vietnam Pro', fontSize: hero ? 150 : 108, lineHeight: 1.02, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', color: '#ffd15e' }}>
        {value}
      </div>
      <div style={{ marginTop: hero ? 12 : 5, fontFamily: 'Be Vietnam Pro', fontSize: hero ? 42 : 30, lineHeight: 1.1 }}>
        {detail}
      </div>
      {hero ? (
        <div style={{ marginTop: 28, height: 22, borderRadius: 99, background: 'rgba(255,255,255,.18)', overflow: 'hidden' }}>
          <div style={{ width: '100%', height: '100%', borderRadius: 99, background: '#f5c557' }} />
        </div>
      ) : null}
    </div>
  );
}
