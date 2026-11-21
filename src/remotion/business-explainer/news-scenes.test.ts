import { describe, expect, it } from 'vitest';
import { SceneSchema, NEWS_SCENE_TYPES } from './schema';
import { collectSceneAssetReferences } from './rights';

const scenes = [
  { id: 'c', type: 'calendar', start: { atSec: 0 }, month: 11, year: 2026, title: 'Tuần lễ giữa tháng 11', highlight: ['Nhịp độ ngoại giao'], days: [{ day: 17 }, { day: 18, cue: { word: 'mười' } }] },
  { id: 't', type: 'timeline', start: { word: 'Ngày' }, title: 'Tuần lễ', events: [{ date: '17/11', label: 'Hội đàm', asset: 'img/a.jpg' }, { date: '19/11', label: 'ASEAN' }] },
  { id: 'f', type: 'framed-photo', start: { word: 'Sau' }, asset: 'img/b.jpg', kicker: 'Thăm quốc gia', caption: 'Chú thích', credit: 'Nguồn: VTV1' },
  { id: 'v', type: 'footage', start: { word: 'phát' }, asset: 'clip.mp4', framed: true },
  { id: 'p', type: 'photo-callout', start: { word: 'lần' }, asset: 'img/c.jpg', title: 'Tương tự với Nga', pills: [{ text: 'Hội nghị 49' }], checks: [{ text: 'Nga ủng hộ', color: 'purple' }] },
];

describe('khuon Mau giai thich kieu tin tuc', () => {
  it('doc dung 5 loai canh moi, dien gia tri mac dinh', () => {
    const parsed = scenes.map((s) => SceneSchema.parse(s));
    expect(parsed.map((s) => s.type)).toEqual([...NEWS_SCENE_TYPES]);
    const v = parsed[3]!;
    expect(v.type === 'footage' && v.startFromSec === 0 && v.muted).toBe(true);
    const p = parsed[4]!;
    expect(p.type === 'photo-callout' && p.pills[0]!.color).toBe('blue');
  });
  it('tu choi du lieu sai: ngay 32, qua 5 vien chu, nguon qua dai', () => {
    expect(SceneSchema.safeParse({ ...scenes[0], days: [{ day: 32 }] }).success).toBe(false);
    expect(SceneSchema.safeParse({ ...scenes[4], pills: Array.from({ length: 6 }, () => ({ text: 'x' })) }).success).toBe(false);
    expect(SceneSchema.safeParse({ ...scenes[2], credit: 'x'.repeat(61) }).success).toBe(false);
  });
  it('moi anh / clip deu vao bang giay phep (ban chinh thuc chi xuat khi CLEARED)', () => {
    const refs = collectSceneAssetReferences(scenes.map((s) => SceneSchema.parse(s)));
    expect(refs.map((r) => r.assetPath)).toEqual(['img/a.jpg', 'img/b.jpg', 'clip.mp4', 'img/c.jpg']);
  });
});
