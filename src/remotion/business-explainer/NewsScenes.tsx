// Khuon "Mau giai thich" kieu tin tuc / ngoai giao (Hung 21/11): lich, dong thoi gian, anh trong khung tren nen mo,
// clip co ghi nguon, anh kem tieu de / vien chu / the dau tich. Dung chung nhip chu theo giong doc (cue) cua business-explainer.
import type { CSSProperties, ReactNode } from 'react';
import { AbsoluteFill, Img, interpolate, OffthreadVideo, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import type { ResolvedScene } from './validation';

const NAVY = '#0f1a33';
const COLORS: Record<string, { bg: string; fg: string }> = {
  yellow: { bg: '#ffd43b', fg: '#1b1b1b' },
  red: { bg: '#e03131', fg: '#ffffff' },
  orange: { bg: '#f08c00', fg: '#ffffff' },
  blue: { bg: '#1c7ed6', fg: '#ffffff' },
  purple: { bg: '#7048e8', fg: '#ffffff' },
  green: { bg: '#2f9e44', fg: '#ffffff' },
};
const asset = (p: string) => staticFile(`assets/${p.replace(/\\/gu, '/').replace(/^assets\//u, '')}`);

/** Khung hinh tinh tu dau canh (0 = dau canh). */
function useLocal(scene: ResolvedScene) {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  return { frame, fps, width, height, k: width / 1920, dur: scene.endFrame - scene.startFrame };
}
/** Frame (tinh tu dau canh) phan tu hien; khong cue = 0. */
function cueAt(scene: ResolvedScene, id: string): number {
  const c = scene.cues[id];
  return c ? Math.max(0, c.startFrame - scene.startFrame) : 0;
}
function pop(frame: number, at: number, fps: number) {
  return spring({ frame: frame - at, fps, config: { damping: 16, stiffness: 170, mass: 0.7 } });
}

function BlurBackground({ src, dur, darken = 0.45 }: { src: string; dur: number; darken?: number }) {
  const frame = useCurrentFrame();
  const scale = interpolate(frame, [0, Math.max(1, dur)], [1.12, 1.2], { extrapolateRight: 'clamp' });
  return (
    <AbsoluteFill style={{ overflow: 'hidden', backgroundColor: NAVY }}>
      <Img src={src} style={{ width: '100%', height: '100%', objectFit: 'cover', filter: 'blur(28px) saturate(1.1)', transform: `scale(${scale})` }} />
      <AbsoluteFill style={{ backgroundColor: `rgba(8,14,30,${darken})` }} />
    </AbsoluteFill>
  );
}
function Credit({ text, k }: { text?: string; k: number }) {
  if (!text) return null;
  return <div style={{ position: 'absolute', left: 40 * k, bottom: 34 * k, color: '#fff', fontSize: 30 * k, textShadow: '0 2px 6px rgba(0,0,0,.7)' }}>{text}</div>;
}
function Tag({ text, color, k, style }: { text: string; color: string; k: number; style?: CSSProperties }) {
  const c = COLORS[color] ?? COLORS.orange!;
  return <span style={{ display: 'inline-block', padding: `${6 * k}px ${16 * k}px`, borderRadius: 6 * k, background: c.bg, color: c.fg, fontSize: 26 * k, letterSpacing: 1 * k, textTransform: 'uppercase', ...style }}>{text}</span>;
}

// ---- Lich thang ----------------------------------------------------------
export function CalendarNews({ scene }: { scene: ResolvedScene }) {
  const { frame, fps, k } = useLocal(scene);
  if (scene.scene.type !== 'calendar') return null;
  const s = scene.scene;
  const first = new Date(Date.UTC(s.year, s.month - 1, 1)).getUTCDay(); // 0 = CN
  const lead = (first + 6) % 7; // tuan bat dau thu 2
  const days = new Date(Date.UTC(s.year, s.month, 0)).getUTCDate();
  const lit = new Map<number, number>();
  s.days.forEach((d, i) => lit.set(d.day, cueAt(scene, `${scene.id}.days.${i}`)));
  const cell = 74 * k, cardIn = pop(frame, 0, fps), textIn = pop(frame, 8, fps);
  return (
    <AbsoluteFill style={{ background: `radial-gradient(circle at 30% 40%, #1d2b52 0%, ${NAVY} 70%)` }}>
      <div style={{ position: 'absolute', left: 170 * k, top: 170 * k, width: cell * 7 + 60 * k, borderRadius: 22 * k, overflow: 'hidden', background: '#fff', boxShadow: '0 30px 60px rgba(0,0,0,.45)', transform: `scale(${0.85 + 0.15 * cardIn})`, opacity: cardIn }}>
        <div style={{ background: '#e03131', color: '#fff', textAlign: 'center', fontSize: 50 * k, padding: `${22 * k}px 0` }}>THÁNG {s.month} · {s.year}</div>
        <div style={{ padding: 30 * k, display: 'grid', gridTemplateColumns: `repeat(7, ${cell}px)`, rowGap: 10 * k, color: '#1b1b1b', fontSize: 32 * k, textAlign: 'center' }}>
          {['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((d) => <div key={d} style={{ color: '#868e96', fontSize: 24 * k }}>{d}</div>)}
          {Array.from({ length: lead }, (_, i) => <div key={`e${i}`} />)}
          {Array.from({ length: days }, (_, i) => {
            const day = i + 1, at = lit.get(day), on = at !== undefined && frame >= at;
            const p = on ? pop(frame, at!, fps) : 0;
            return <div key={day} style={{ height: cell * 0.8, lineHeight: `${cell * 0.8}px`, borderRadius: 10 * k, background: on ? `rgba(255,212,59,${p})` : 'transparent', transform: on ? `scale(${1 + 0.15 * (1 - p)})` : undefined }}>{day}</div>;
          })}
        </div>
      </div>
      <div style={{ position: 'absolute', left: 900 * k, top: 330 * k, maxWidth: 860 * k, opacity: textIn, transform: `translateX(${(1 - textIn) * 40 * k}px)` }}>
        {s.kicker ? <Tag text={s.kicker} color="red" k={k} /> : null}
        <div style={{ color: '#fff', fontSize: 72 * k, lineHeight: 1.15, marginTop: 24 * k }}>{s.title}</div>
        {s.highlight.map((h, i) => (
          <div key={i} style={{ display: 'inline-block', marginTop: 16 * k, marginRight: 12 * k, padding: `${4 * k}px ${14 * k}px`, background: '#ffd43b', color: '#1b1b1b', fontSize: 72 * k, lineHeight: 1.1 }}>{h}</div>
        ))}
      </div>
    </AbsoluteFill>
  );
}

// ---- Dong thoi gian ------------------------------------------------------
export function TimelineNews({ scene }: { scene: ResolvedScene }) {
  const { frame, fps, k, width } = useLocal(scene);
  if (scene.scene.type !== 'timeline') return null;
  const s = scene.scene, n = s.events.length;
  const x0 = 260 * k, x1 = width - 260 * k, y = 640 * k;
  const ats = s.events.map((_, i) => cueAt(scene, `${scene.id}.events.${i}`));
  const shown = ats.filter((a) => frame >= a).length;
  const cur = Math.max(0, shown - 1), xOf = (i: number) => (n === 1 ? (x0 + x1) / 2 : x0 + ((x1 - x0) * i) / (n - 1));
  const axisIn = interpolate(frame, [0, 18], [0, 1], { extrapolateRight: 'clamp' });
  const ev = s.events[cur]!, evIn = pop(frame, ats[cur] ?? 0, fps);
  return (
    <AbsoluteFill style={{ background: `radial-gradient(circle at 50% 30%, #1d2b52 0%, ${NAVY} 75%)` }}>
      <div style={{ position: 'absolute', top: 90 * k, width: '100%', textAlign: 'center', color: '#fff', fontSize: 52 * k }}>{s.title}</div>
      <div style={{ position: 'absolute', left: x0 - 60 * k, top: y, width: (x1 - x0 + 120 * k) * axisIn, height: 3 * k, background: 'rgba(255,255,255,.75)' }} />
      {Array.from({ length: 24 }, (_, i) => <div key={i} style={{ position: 'absolute', left: x0 - 60 * k + ((x1 - x0 + 120 * k) * i) / 23, top: y - 8 * k, width: 2 * k, height: 18 * k, background: 'rgba(255,255,255,.5)', opacity: axisIn }} />)}
      <div style={{ position: 'absolute', right: 120 * k, top: y + 22 * k, color: 'rgba(255,255,255,.7)', fontSize: 22 * k }}>{s.axisLabel}</div>
      {s.events.map((e, i) => frame >= (ats[i] ?? 0) ? (
        <div key={i} style={{ position: 'absolute', left: xOf(i) - 16 * k, top: y - 15 * k, width: 32 * k, height: 32 * k, borderRadius: '50%', background: i === cur ? '#ffd43b' : '#fff', border: `${5 * k}px solid ${i === cur ? '#f08c00' : '#adb5bd'}` }} />
      ) : null)}
      {s.events.map((e, i) => frame >= (ats[i] ?? 0) ? (
        <div key={`d${i}`} style={{ position: 'absolute', left: xOf(i) - 120 * k, width: 240 * k, top: y + 40 * k, textAlign: 'center', color: i === cur ? '#fff' : 'rgba(255,255,255,.55)', fontSize: (i === cur ? 40 : 28) * k }}>{e.date}</div>
      ) : null)}
      <div style={{ position: 'absolute', left: Math.min(Math.max(xOf(cur) - 230 * k, 40 * k), width - 500 * k), top: y - 400 * k, width: 460 * k, opacity: evIn, transform: `translateY(${(1 - evIn) * 30 * k}px)` }}>
        {ev.asset ? <Img src={asset(ev.asset)} style={{ width: '100%', height: 300 * k, objectFit: 'cover', border: `${8 * k}px solid #fff`, borderRadius: 6 * k, boxShadow: '0 18px 40px rgba(0,0,0,.5)' }} /> : null}
        <div style={{ marginTop: 10 * k, textAlign: 'center' }}><Tag text={ev.label} color="orange" k={k} style={{ textTransform: 'none' }} /></div>
      </div>
    </AbsoluteFill>
  );
}

// ---- Anh trong khung tren nen mo ------------------------------------------
export function FramedPhotoNews({ scene }: { scene: ResolvedScene }) {
  const { frame, fps, k, dur } = useLocal(scene);
  if (scene.scene.type !== 'framed-photo') return null;
  const s = scene.scene, p = pop(frame, 0, fps);
  const drift = interpolate(frame, [0, Math.max(1, dur)], [1, 1.06], { extrapolateRight: 'clamp' });
  return (
    <AbsoluteFill>
      <BlurBackground src={asset(s.asset)} dur={dur} />
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ position: 'relative', transform: `scale(${(0.9 + 0.1 * p) * drift}) rotate(${(1 - p) * -2}deg)`, opacity: p }}>
          {s.kicker ? <div style={{ position: 'absolute', top: -54 * k, left: 0 }}><Tag text={s.kicker} color="orange" k={k} /></div> : null}
          <Img src={asset(s.asset)} style={{ display: 'block', width: 1080 * k, height: 640 * k, objectFit: 'cover', border: `${12 * k}px solid #fff`, borderRadius: 8 * k, boxShadow: '0 30px 70px rgba(0,0,0,.55)' }} />
          {s.caption ? <div style={{ position: 'absolute', bottom: -26 * k, left: '50%', transform: 'translateX(-50%)', whiteSpace: 'nowrap' }}><Tag text={s.caption} color="red" k={k} style={{ textTransform: 'none' }} /></div> : null}
        </div>
      </AbsoluteFill>
      <Credit text={s.credit} k={k} />
    </AbsoluteFill>
  );
}

// ---- Clip co ghi nguon ------------------------------------------------------
export function FootageNews({ scene }: { scene: ResolvedScene }) {
  const { fps, k } = useLocal(scene);
  if (scene.scene.type !== 'footage') return null;
  const s = scene.scene;
  const video = <OffthreadVideo src={asset(s.asset)} startFrom={Math.round(s.startFromSec * fps)} muted={s.muted} style={s.framed ? { width: 1300 * k, height: 732 * k, objectFit: 'cover', border: `${10 * k}px solid #fff`, borderRadius: 8 * k, boxShadow: '0 30px 70px rgba(0,0,0,.55)' } : { width: '100%', height: '100%', objectFit: 'cover' }} />;
  return (
    <AbsoluteFill style={{ backgroundColor: NAVY }}>
      {s.framed ? <AbsoluteFill style={{ background: `radial-gradient(circle at 50% 40%, #2a3a66 0%, ${NAVY} 80%)` }} /> : null}
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>{video}</AbsoluteFill>
      <Credit text={s.credit} k={k} />
    </AbsoluteFill>
  );
}

// ---- Anh + tieu de / vien chu / the dau tich -------------------------------
export function PhotoCalloutNews({ scene }: { scene: ResolvedScene }) {
  const { frame, fps, k, dur } = useLocal(scene);
  if (scene.scene.type !== 'photo-callout') return null;
  const s = scene.scene;
  const zoom = interpolate(frame, [0, Math.max(1, dur)], [1, 1.08], { extrapolateRight: 'clamp' });
  const items: ReactNode[] = [];
  s.pills.forEach((p, i) => {
    const at = cueAt(scene, `${scene.id}.pills.${i}`) || i * 10;
    if (frame < at) return;
    const t = pop(frame, at, fps), c = COLORS[p.color] ?? COLORS.blue!;
    items.push(<div key={`p${i}`} style={{ alignSelf: 'flex-start', marginTop: 14 * k, padding: `${10 * k}px ${22 * k}px`, borderRadius: 999, background: c.bg, color: c.fg, fontSize: 34 * k, boxShadow: '0 8px 20px rgba(0,0,0,.35)', opacity: t, transform: `translateX(${(1 - t) * -30 * k}px)` }}>{p.text}</div>);
  });
  return (
    <AbsoluteFill style={{ overflow: 'hidden', backgroundColor: NAVY }}>
      <Img src={asset(s.asset)} style={{ width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${zoom})` }} />
      <AbsoluteFill style={{ background: 'linear-gradient(90deg, rgba(8,14,30,.55) 0%, rgba(8,14,30,0) 55%)' }} />
      <div style={{ position: 'absolute', left: 60 * k, top: 50 * k, display: 'flex', gap: 14 * k }}>
        {s.checks.map((c, i) => {
          const at = cueAt(scene, `${scene.id}.checks.${i}`) || i * 8;
          if (frame < at) return null;
          const t = pop(frame, at, fps), col = COLORS[c.color] ?? COLORS.orange!;
          return <div key={i} style={{ padding: `${8 * k}px ${18 * k}px`, borderRadius: 999, background: col.bg, color: col.fg, fontSize: 28 * k, transform: `scale(${0.8 + 0.2 * t})`, opacity: t }}>✓ {c.text}</div>;
        })}
      </div>
      <div style={{ position: 'absolute', left: 60 * k, bottom: 170 * k, display: 'flex', flexDirection: 'column', maxWidth: 1100 * k }}>
        {s.kicker ? <div><Tag text={s.kicker} color="yellow" k={k} /></div> : null}
        {s.title ? <div style={{ alignSelf: 'flex-start', marginTop: 14 * k, padding: `${8 * k}px ${20 * k}px`, background: '#1c7ed6', color: '#fff', fontSize: 52 * k, borderRadius: 6 * k, opacity: pop(frame, 0, fps) }}>{s.title}</div> : null}
        {items}
      </div>
      <Credit text={s.credit} k={k} />
    </AbsoluteFill>
  );
}
