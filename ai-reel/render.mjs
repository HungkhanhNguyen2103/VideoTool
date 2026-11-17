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
    const go = (hw) => renderMedia({
      serveUrl, composition, codec: 'h264', muted: true, outputLocation: path.resolve(A.out),
      chromiumOptions: { gl: 'angle' }, hardwareAcceleration: hw, videoBitrate: '8M',
      concurrency: A.concurrency ? Number(A.concurrency) : null, logLevel: 'error',
      onProgress: ({ progress }) => { const p = Math.floor(progress * 10); if (p > last) { last = p; process.stderr.write(`progress ${p * 10}%\n`); } },
    });
    // NVENC (GPU) neu co; may khong co / loi encoder thi render lai bang CPU 1 lan.
    if (A.hw === 'off') await go('disable');
    else { try { await go('if-possible'); } catch (error) { process.stderr.write(`GPU encode loi, render lai bang CPU: ${String(error && error.message).slice(0, 300)}\n`); last = 0; await go('disable'); } }
    out({ ok: true, frames: composition.durationInFrames, out: A.out });
  }
} catch (error) {
  out({ ok: false, stage, error: msg(error) });
  process.exitCode = 1;
} finally {
  await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
}
