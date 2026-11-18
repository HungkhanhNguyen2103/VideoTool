import { mkdtemp, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flowCode, flowTitle, startFlowInbox, sweepFlowInbox, type FlowInboxStatus } from './flow-inbox';

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true }))); });
async function temp() { const d = await mkdtemp(path.join(os.tmpdir(), 'flow-')); dirs.push(d); return d; }

describe('flow inbox', () => {
  it('makes a short stable code per project and puts it in front of the scene title', () => {
    expect(flowCode('01M7QF1C1M6NBV7T72YZVA4FNN')).toBe('va4fnn');
    expect(flowTitle('01M7QF1C1M6NBV7T72YZVA4FNN', 'dau_nam_938')).toBe('va4fnn_dau_nam_938');
    expect(flowCode('ab')).toBe('v000ab');
  });

  it('moves only images of waiting videos and missing scenes, then reports have / missing / ready', async () => {
    const root = await temp();
    const downloads = path.join(root, 'Downloads');
    await mkdir(downloads);
    const a = { projectId: '01AAAAAAAAAAAAAAAAAAAAAAAA', externalId: 'vi_a', dir: path.join(root, 'A'), missing: [1, 2, 3] };
    const b = { projectId: '01BBBBBBBBBBBBBBBBBBBBBBBB', externalId: null, dir: path.join(root, 'B'), missing: [1] };
    const ca = flowCode(a.projectId), cb = flowCode(b.projectId);
    for (const name of [
      `SCENE_001_${ca}_mo_dau.png`, `SCENE_2_${ca}_tran_danh.jpeg`, `SCENE_004_${ca}_khong_thieu.png`, // canh 4 khong thieu: de nguyen
      `SCENE_001_${cb}_x (1).webp`, 'SCENE_001_vzzzzz_video_khac.png', 'SCENE_001_khong_ma.png', 'anh.png',
    ]) await writeFile(path.join(downloads, name), 'img');
    await writeFile(path.join(downloads, `SCENE_003_${ca}_dang_tai.png`), ''); // dang tai (0 byte): chua lay
    const log = vi.fn();
    const out = await sweepFlowInbox([a, b], { downloadsDir: downloads, log });
    expect(out.map((s) => [s.have, s.missing, s.ready])).toEqual([[[1, 2], [3], false], [[1], [], true]]);
    expect((await readdir(a.dir)).sort()).toEqual([`SCENE_001_${ca}_mo_dau.png`, `SCENE_002_${ca}_tran_danh.jpg`]);
    expect(await readdir(b.dir)).toEqual([`SCENE_001_${cb}_x.webp`]);
    expect((await readdir(downloads)).sort()).toEqual(['SCENE_001_khong_ma.png', `SCENE_001_vzzzzz_video_khac.png`, `SCENE_003_${ca}_dang_tai.png`, `SCENE_004_${ca}_khong_thieu.png`, 'anh.png'].sort());
    expect(log).toHaveBeenCalledTimes(3);
    expect(await sweepFlowInbox([], { downloadsDir: downloads })).toEqual([]);
  });

  it('loop reports only when counts change and calls ready once', async () => {
    const root = await temp();
    const downloads = path.join(root, 'Downloads');
    await mkdir(downloads);
    const w = { projectId: '01CCCCCCCCCCCCCCCCCCCCCCCC', externalId: 'vi_c', dir: path.join(root, 'C'), missing: [1, 2] };
    const c = flowCode(w.projectId);
    const onStatus = vi.fn<(s: FlowInboxStatus) => Promise<void>>(async () => undefined), onReady = vi.fn<(s: FlowInboxStatus) => Promise<void>>(async () => undefined);
    const inbox = startFlowInbox({ downloadsDir: downloads, intervalMs: 60_000, listWaiting: async () => [w], onStatus, onReady });
    await inbox.tick(); await inbox.tick();
    expect(onStatus).toHaveBeenCalledTimes(1);
    await writeFile(path.join(downloads, `SCENE_001_${c}_a.png`), 'x');
    await inbox.tick();
    await writeFile(path.join(downloads, `SCENE_002_${c}_b.png`), 'x');
    await inbox.tick(); await inbox.tick();
    inbox.stop();
    expect(onStatus).toHaveBeenCalledTimes(3);
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onReady.mock.calls[0]![0]).toMatchObject({ have: [1, 2], missing: [], ready: true });
  });
});
