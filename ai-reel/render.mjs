#!/usr/bin/env node
// Bundle + render MOT doan do agent viet (chay trong ai-reel/ de dung dung goi Remotion cua khong gian nay).
//   node ai-reel/render.mjs --entry <entry.tsx> --comp <id> --out <file.mp4> --public <dir> [--still <frame> --still-out <png>]
// In ra 1 dong JSON cuoi: {"ok":true,...} hoac {"ok":false,"stage":"bundle|select|render","error":"..."}.
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { bundle } from '@remotion/bundler';
import { renderMedia, renderStill, selectComposition } from '@remotion/renderer';

const A = {};
for (let i = 2; i < process.argv.length; i += 2) A[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
const out = (v) => { process.stdout.write('\n' + JSON.stringify(v) + '\n'); };
const FLAKY = /Error loading image|ECONNRESET|ECONNREFUSED|socket hang up|net::ERR_|Failed to fetch/i;
const msg = (e) => String(e && (e.stack || e.message) || e).slice(0, 6000);

let stage = 'bundle';
const tmp = await mkdtemp(path.join(os.tmpdir(), 'ai-reel-bundle-'));
try {
  const serveUrl = await bundle({ entryPoint: path.resolve(A.entry), outDir: tmp, publicDir: A.public ? path.resolve(A.public) : undefined });
  stage = 'select';
  const composition = await selectComposition({ serveUrl, id: A.comp, chromiumOptions: { gl: 'angle' }, logLevel: 'error' });
  if (A.still) {
    stage = 'still';
    await renderStill({ serveUrl, composition, frame: Number(A.still), output: path.resolve(A['still-out']), chromiumOptions: { gl: 'angle' } });
    out({ ok: true, still: A['still-out'] });
  } else {
    stage = 'render';
    let last = 0;
    let conc = A.concurrency ? Number(A.concurrency) : null;
    const go = (hw) => renderMedia({
      serveUrl, composition, codec: 'h264', muted: true, outputLocation: path.resolve(A.out),
      chromiumOptions: { gl: 'angle' }, hardwareAcceleration: hw, videoBitrate: '8M',
      concurrency: conc, logLevel: 'error',
      onProgress: ({ progress }) => { const p = Math.floor(progress * 10); if (p > last) { last = p; process.stderr.write(`progress ${p * 10}%\n`); } },
    });
    // NVENC (GPU) neu co; may khong co / loi encoder thi render lai bang CPU 1 lan.
    const once = async () => {
      if (A.hw === 'off') await go('disable');
      else { try { await go('if-possible'); } catch (error) { if (FLAKY.test(String(error && error.message))) throw error; process.stderr.write(`GPU encode loi, render lai bang CPU: ${String(error && error.message).slice(0, 300)}\n`); last = 0; await go('disable'); } }
    };
    // Loi tai anh / mat ket noi toi may chu file cua Remotion khi may ban (khong phai loi code):
    // render lai voi it tab hon, toi da 2 lan, truoc khi bao loi cho tho AI sua.
    for (let attempt = 0; ; attempt += 1) {
      try { await once(); break; } catch (error) {
        if (attempt >= 2 || !FLAKY.test(String(error && error.message))) throw error;
        conc = attempt === 0 ? 2 : 1; last = 0;
        process.stderr.write(`Loi tai tep khi render (may ban), render lai voi ${conc} tab: ${String(error && error.message).slice(0, 200)}\n`);
      }
    }
    out({ ok: true, frames: composition.durationInFrames, out: A.out });
  }
} catch (error) {
  out({ ok: false, stage, error: msg(error) });
  process.exitCode = 1;
} finally {
  await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
}
