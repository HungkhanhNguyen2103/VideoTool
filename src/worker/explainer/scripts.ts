// Chay mot cong cu dong lenh TypeScript trong repo bang tsx (business-explainer: xuat giong, render). Loi -> nem kem 600 ky tu cuoi.
import { createRequire } from 'node:module';
import path from 'node:path';
import type { spawn as SpawnFn } from 'node:child_process';

const require = createRequire(import.meta.url);
const spawn = require('cross-spawn') as typeof SpawnFn;

export function runRepoScript(script: string, args: string[], timeoutMs: number, cwd = process.cwd()): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('npx', ['tsx', path.join(cwd, ...script.split('/')), ...args], { cwd, windowsHide: true, env: process.env });
    let out = '';
    const keep = (b: Buffer) => { out = (out + b.toString()).slice(-20_000); };
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    const timer = setTimeout(() => { child.kill(); reject(new Error(`${script}: quá ${Math.round(timeoutMs / 60000)} phút`)); }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); if (code === 0) resolve(out); else reject(new Error(`${path.basename(script)} lỗi (mã ${code}): ${out.slice(-600)}`)); });
  });
}
