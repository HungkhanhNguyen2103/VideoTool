/* eslint-disable @typescript-eslint/no-explicit-any -- du lieu gia trong test */
import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildExplainer, cueForIndex, cueInRange, parsePlan, sceneFromPlan, sceneWordRanges } from './build';
import { ScenesDocumentSchema } from '../../remotion/business-explainer/schema';

const W = (t: string, s: number) => ({ text: t, startSec: s, endSec: s + 0.3 });
const words = ['Tuần', 'lễ', 'giữa', 'tháng', 'ngoại', 'giao', 'Ngày', 'mười', 'bảy', 'hội', 'đàm', 'Nga', 'ủng', 'hộ', 'ngoại', 'giao'].map((t, i) => W(t, i * 0.5));

describe('Giai thich (tin tuc): ghep canh tu ke hoach AI', () => {
  it('cue dem dung lan xuat hien; khoang tu theo diem bat dau giong cua canh', () => {
    expect(cueForIndex(words, 14)).toEqual({ word: 'ngoại', occurrence: 2 });
    const ranges = sceneWordRanges(words, { scenes: [{ sceneId: 'a', active: true, offsetSec: 0 }, { sceneId: 'x', active: false, offsetSec: null }, { sceneId: 'b', active: true, offsetSec: 3 }] });
    expect(ranges).toEqual([{ sceneId: 'a', first: 0, last: 5 }, { sceneId: 'b', first: 6, last: 15 }]);
    expect(cueInRange(words, ranges[1]!, 'Nga ủng hộ')).toEqual({ word: 'Nga', occurrence: 1 });
    expect(cueInRange(words, ranges[1]!, 'không có')).toBeUndefined();
  });
  it('doc JSON lan chu; canh sai / thieu anh -> null de dung du phong', () => {
    expect(parsePlan('ok day: {"scenes":[{"sceneId":"a","type":"calendar"}]} xong')).toHaveLength(1);
    expect(parsePlan('khong co json')).toEqual([]);
    const ctx = { id: 'b', start: { word: 'Ngày', occurrence: 1 }, image: 'img/b.png', images: new Map([['a', 'img/a.png']]), words, range: { first: 6, last: 15 }, year: 2026 };
    const pc = sceneFromPlan({ type: 'photo-callout', title: 'Tương tự với Nga', pills: [{ text: 'Nga ủng hộ', at: 'Nga' }, { text: '' }], checks: ['Trung Quốc ủng hộ'] }, ctx) as Record<string, any>;
    expect(pc.pills).toEqual([{ text: 'Nga ủng hộ', color: 'blue', cue: { word: 'Nga', occurrence: 1 } }]);
    expect(pc.checks).toEqual([{ text: 'Trung Quốc ủng hộ', color: 'orange' }]);
    expect(sceneFromPlan({ type: 'framed-photo' }, { ...ctx, image: null })).toBeNull();
    expect(sceneFromPlan({ type: 'calendar', month: 13, days: [1], title: 'x' }, ctx)).toBeNull();
    const tl = sceneFromPlan({ type: 'timeline', title: 'Tuần lễ', events: [{ date: '17/11', label: 'Hội đàm', useImageOf: 'a' }] }, ctx) as Record<string, any>;
    expect(tl.events[0].asset).toBe('img/a.png');
  });
  it('chay tron: xuat giong -> AI chon khuon -> scenes.json hop le + bang giay phep -> render ban chinh thuc', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'expl-'));
    const imgA = path.join(root, 'a.png'), imgB = path.join(root, 'b.jpg');
    await writeFile(imgA, 'x'); await writeFile(imgB, 'y');
    const project = { id: 'p1', title: 'APEC 2026', renderSettings: { aspect: '16:9', width: 1920, height: 1080, fps: 30 },
      scenes: [{ id: 'a', active: true, narration: 'Tuần lễ giữa tháng', assetType: 'image' }, { id: 'b', active: true, narration: 'Ngày mười bảy hội đàm', assetType: 'image' }] } as any;
    let renderArgs: string[] = [];
    const r = await buildExplainer(project, { appendLog: async () => {}, isCancelled: async () => false }, {
      workRoot: root, now: () => 1,
      sceneImage: async (id) => (id === 'a' ? imgA : imgB),
      exportVoice: async (_p, dir) => {
        await mkdir(path.join(dir, 'voice'), { recursive: true });
        await writeFile(path.join(dir, 'voice', 'word-timings.json'), JSON.stringify({ wordTimings: words }));
        await writeFile(path.join(dir, 'voice', 'scene-offsets.json'), JSON.stringify({ scenes: [{ sceneId: 'a', active: true, offsetSec: 0 }, { sceneId: 'b', active: true, offsetSec: 3 }] }));
      },
      runAgent: async (o) => ({ ok: true, exitCode: 0, timedOut: false, output: o.readOnly ? '{"scenes":[{"sceneId":"a","type":"calendar","month":11,"days":[16,17],"title":"Tuần lễ giữa tháng 11","highlight":["Dày đặc"]},{"sceneId":"b","type":"loai-la"}]}' : '' }),
      render: async (args) => { renderArgs = args; return {}; },
    });
    expect(r).toMatchObject({ scenes: 2, planned: 1, fallback: 1 });
    const doc = ScenesDocumentSchema.parse(JSON.parse(await readFile(path.join(r.runDir, '04-pack', 'scenes.json'), 'utf8')));
    expect(doc.scenes.map((s) => s.type)).toEqual(['calendar', 'framed-photo']);
    expect(doc.scenes[1]!.start).toMatchObject({ word: 'Ngày', occurrence: 1 });
    expect(await readFile(path.join(r.runDir, '04-pack', 'assets-rights.md'), 'utf8')).toContain('| img/b.jpg | ảnh của dự án (tạo cho video này) | CLEARED |');
    expect(renderArgs).toEqual(['--run-dir', r.runDir, '--final', '--out', r.output]);
  });
  it('video doc 9:16 -> bao loi de giu ban dung thuong', async () => {
    await expect(buildExplainer({ renderSettings: { aspect: '9:16' } } as any, { appendLog: async () => {}, isCancelled: async () => false }, {} as any)).rejects.toThrow('16:9');
  });
});
