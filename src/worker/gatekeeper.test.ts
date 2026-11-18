import { describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
// @ts-expect-error - plain .mjs script without types
import { decide, listBitBrowser, openBitBrowser, readEnv } from '../../scripts/gatekeeper.mjs';

const MIN = 60_000;

describe('gatekeeper', () => {
  it('starts on work or on request, stops after 15 idle minutes or when the owner turns it off', () => {
    const s = { running: false, startedAt: 0, lastBusy: 0, wantWasOn: false };
    expect(decide(s, { want: 'off', busy: false }, 0).action).toBe('none');
    expect(decide(s, { want: 'off', busy: true }, 1000)).toEqual({ action: 'start', idleStop: false });
    Object.assign(s, { running: true, startedAt: 1000 });
    expect(decide(s, { want: 'off', busy: true }, 30 * MIN).action).toBe('none');
    expect(decide(s, { want: 'off', busy: false }, 40 * MIN).action).toBe('none');
    expect(decide(s, { want: 'off', busy: false }, 45 * MIN + 1)).toEqual({ action: 'stop', idleStop: true });

    const m = { running: false, startedAt: 0, lastBusy: 0, wantWasOn: false };
    expect(decide(m, { want: 'on', busy: false }, 0).action).toBe('start');
    Object.assign(m, { running: true, startedAt: 0, wantWasOn: true });
    expect(decide(m, { want: 'on', busy: false }, 5 * MIN).action).toBe('none');
    expect(decide(m, { want: 'off', busy: false }, 6 * MIN)).toEqual({ action: 'stop', idleStop: false });
    // Dang co viec thi bam Tat chua tat ngay.
    const b = { running: true, startedAt: 0, lastBusy: 0, wantWasOn: true };
    expect(decide(b, { want: 'off', busy: true }, MIN).action).toBe('none');
  });

  it('opens a BitBrowser profile through the local API and explains failures', async () => {
    const calls: { url: string; body: string }[] = [];
    const ok = await openBitBrowser('abc123def', (async (url: string, init: RequestInit) => { calls.push({ url, body: String(init.body) }); return new Response('{"success":true,"data":{"ws":"ws://x"}}'); }) as unknown as typeof fetch);
    expect(ok.ok).toBe(true);
    expect(calls[0]).toEqual({ url: 'http://127.0.0.1:54345/browser/open', body: '{"id":"abc123def"}' });
    const off = await openBitBrowser('abc123def', (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch);
    expect(off).toEqual({ ok: false, msg: expect.stringContaining('BitBrowser chua mo') });
    const bad = await openBitBrowser('abc123def', (async () => new Response('{"success":false,"msg":"Profile not found"}')) as unknown as typeof fetch);
    expect(bad).toEqual({ ok: false, msg: 'Profile not found' });
    expect((await openBitBrowser('../x')).ok).toBe(false);
  });

  it('reads .env with BOM, quotes and comments', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'gate-'));
    try {
      const file = path.join(dir, '.env');
      await writeFile(file, '﻿# comment\nVCA_URL=https://ai.example.com\r\nVCA_LINK_SECRET="abc_DEF-123"\nGATE_IDLE_MINUTES = 30\n');
      expect(readEnv(file)).toEqual({ VCA_URL: 'https://ai.example.com', VCA_LINK_SECRET: 'abc_DEF-123', GATE_IDLE_MINUTES: '30' });
      expect(readEnv(path.join(dir, 'missing'))).toEqual({});
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('lists BitBrowser profiles page by page, read-only fields, never throws', async () => {
    const bodies: string[] = [];
    const page0 = Array.from({ length: 100 }, (_, i) => ({ id: 'p' + String(i).padStart(6, '0'), name: 'Kênh ' + i, remark: i === 1 ? '@suviet' : '', seq: i, password: 'x' }));
    const fake = (async (_url: string, init: RequestInit) => { bodies.push(String(init.body)); const page = JSON.parse(String(init.body)).page; return new Response(JSON.stringify({ success: true, data: { list: page === 0 ? page0 : [{ id: 'bad id!' }, { id: 'last000001', name: 'Cuối' }] } })); }) as unknown as typeof fetch;
    const r = await listBitBrowser(fake);
    expect(r.ok).toBe(true);
    expect(r.profiles).toHaveLength(101);
    expect(r.profiles[1]).toEqual({ id: 'p000001', name: 'Kênh 1', remark: '@suviet', seq: 1 });
    expect(r.profiles[100]).toEqual({ id: 'last000001', name: 'Cuối', remark: '', seq: null });
    expect(bodies).toEqual(['{"page":0,"pageSize":100}', '{"page":1,"pageSize":100}']);
    expect((await listBitBrowser((async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch)).msg).toContain('chua mo');
    expect(await listBitBrowser((async () => new Response('{"success":false,"msg":"auth"}')) as unknown as typeof fetch)).toEqual({ ok: false, msg: 'auth', profiles: [] });
  });
});
