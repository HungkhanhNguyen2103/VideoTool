#!/usr/bin/env node
// Nguoi gac cong cua video-tool (Phong Video tren VCA AI). Chuong trinh NHO, chay an khi dang nhap Windows (scripts\autostart.ps1).
// - Giu 1 ket noi cho tin voi VCA (goi RA, ky HMAC bang VCA_LINK_SECRET trong .env). Khong hoi dinh ky, khong dung GPU.
// - Co lo video / owner bam "Bat video-tool" -> mo video-tool (npm run dev). Ranh IDLE phut -> tat de tra RAM/GPU cho may.
// - Neu video-tool da duoc mo tay (dang chay ngoai) thi khong mo them, khong tat ho.
// Chay tay de thu: node scripts/gatekeeper.mjs   (Ctrl+C de dung; video-tool do no mo cung bi tat)
import { createHash, createHmac } from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { appendFileSync, mkdirSync, openSync, readFileSync, statSync, truncateSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startTunnel } from './vt-tunnel.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
mkdirSync(DATA, { recursive: true });
const LOG = join(DATA, 'gatekeeper.log');
const TOOL_LOG = join(DATA, 'video-tool.log');

export function readEnv(file) {
  const out = {};
  let text = '';
  try { text = readFileSync(file, 'utf8').replace(/^﻿/, ''); } catch { return out; }
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

const env = readEnv(join(ROOT, '.env'));
const URL_BASE = String(env.VCA_URL || '').replace(/\/+$/, '');
const SECRET = String(env.VCA_LINK_SECRET || '');
const IDLE_MS = Math.max(1, Number(env.GATE_IDLE_MINUTES || 15)) * 60_000;
const START_CMD = env.GATE_START_CMD || 'npm run dev';
// BitBrowser Local API (nut "Mo kenh" tren Phong Video). Token (neu bat xac thuc) anh tu dien vao .env: BITBROWSER_KEY=...
const BIT_API = String(env.BITBROWSER_API || 'http://127.0.0.1:54345').replace(/\/+$/, '');
const BIT_KEY = String(env.BITBROWSER_KEY || '');

/** Mo 1 profile BitBrowser. Tra { ok, msg } (khong bao gio nem loi). */
export async function openBitBrowser(profileId, fetchImpl = fetch) {
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(String(profileId))) return { ok: false, msg: 'ID profile BitBrowser khong hop le.' };
  try {
    const r = await fetchImpl(`${BIT_API}/browser/open`, { method: 'POST', headers: { 'content-type': 'application/json', ...(BIT_KEY ? { 'x-api-key': BIT_KEY } : {}) }, body: JSON.stringify({ id: profileId }), signal: AbortSignal.timeout(60_000) });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.success !== false) return { ok: true, msg: 'Da mo profile.' };
    return { ok: false, msg: String(j.msg || j.message || `BitBrowser bao loi ${r.status}`).slice(0, 200) };
  } catch (e) {
    return { ok: false, msg: /ECONNREFUSED|fetch failed/i.test(String(e && e.message)) ? 'BitBrowser chua mo hoac chua dang nhap (Local API khong tra loi).' : String(e && e.message).slice(0, 200) };
  }
}

const BIT_PAGE = 100, BIT_MAX_PAGES = 5;
/** Danh sach profile BitBrowser (chi doc: id, ten, ghi chu, so thu tu). Tra { ok, msg, profiles } (khong bao gio nem loi). */
export async function listBitBrowser(fetchImpl = fetch) {
  const profiles = [];
  try {
    for (let page = 0; page < BIT_MAX_PAGES; page++) {
      const r = await fetchImpl(`${BIT_API}/browser/list`, { method: 'POST', headers: { 'content-type': 'application/json', ...(BIT_KEY ? { 'x-api-key': BIT_KEY } : {}) }, body: JSON.stringify({ page, pageSize: BIT_PAGE }), signal: AbortSignal.timeout(20_000) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.success === false) return { ok: false, msg: String(j.msg || j.message || `BitBrowser bao loi ${r.status}`).slice(0, 200), profiles: [] };
      const rows = Array.isArray(j.data?.list) ? j.data.list : [];
      for (const p of rows) {
        const id = String(p?.id ?? '');
        if (!/^[A-Za-z0-9_-]{6,64}$/.test(id)) continue;
        profiles.push({ id, name: String(p?.name ?? '').slice(0, 80), remark: String(p?.remark ?? '').slice(0, 120), seq: Number.isFinite(Number(p?.seq)) ? Number(p.seq) : null });
      }
      if (rows.length < BIT_PAGE) break;
    }
    return { ok: true, msg: `Da doc ${profiles.length} profile.`, profiles };
  } catch (e) {
    return { ok: false, msg: /ECONNREFUSED|fetch failed/i.test(String(e && e.message)) ? 'BitBrowser chua mo hoac chua dang nhap (Local API khong tra loi).' : String(e && e.message).slice(0, 200), profiles: [] };
  }
}

function log(message) {
  try {
    try { if (statSync(LOG).size > 5_000_000) truncateSync(LOG, 0); } catch {}
    appendFileSync(LOG, `${new Date().toISOString()} ${message}\n`);
  } catch {}
}

const sha = (s) => createHash('sha256').update(s).digest('hex');
async function call(name, body, timeoutMs) {
  const raw = JSON.stringify(body), ts = String(Date.now()), path = `/app/agent/video/${name}`;
  const sig = createHmac('sha256', SECRET).update(`${ts}\nPOST\n${path}\n${sha(raw)}`).digest('hex');
  const r = await fetch(URL_BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-vo-ts': ts, 'x-vo-sig': sig }, body: raw, signal: AbortSignal.timeout(timeoutMs) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${name} ${r.status} ${j.error ?? ''}`.trim());
  return j;
}

// ---- video-tool do nguoi gac cong mo -------------------------------------
let child = null;
function toolRunning() { return !!child && child.exitCode === null && !child.killed; }

/** video-tool dang chay ngoai (mo tay)? Tim tien trinh worker cua thu muc nay. */
function externalTool() {
  return new Promise((done) => {
    if (process.platform !== 'win32') return done(false);
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Select-Object -ExpandProperty CommandLine"], { windowsHide: true, timeout: 20_000 }, (err, stdout) => {
      if (err) return done(false);
      done(String(stdout).split(/\r?\n/).some((c) => c.includes('src/worker/main.ts') || c.includes('dist/worker.js')) && !toolRunning());
    });
  });
}

function startTool() {
  if (toolRunning()) return;
  const fd = openSync(TOOL_LOG, 'a');
  log(`bat video-tool: ${START_CMD}`);
  child = process.platform === 'win32'
    ? spawn('cmd.exe', ['/d', '/s', '/c', START_CMD], { cwd: ROOT, windowsHide: true, stdio: ['ignore', fd, fd] })
    : spawn('sh', ['-c', START_CMD], { cwd: ROOT, stdio: ['ignore', fd, fd], detached: true });
  child.on('exit', (code) => { log(`video-tool dung (ma ${code})`); });
  child.on('error', (e) => { log(`khong bat duoc video-tool: ${e.message}`); });
}

function stopTool(reason) {
  if (!toolRunning()) return;
  log(`tat video-tool: ${reason}`);
  const pid = child.pid;
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => {});
  else { try { process.kill(-pid, 'SIGTERM'); } catch {} }
}

/** Quyet dinh tu tin cua VCA. Tra ve co bao "tat vi ranh" o lan goi sau khong. */
export function decide(state, msg, now) {
  const need = msg.busy === true || msg.want === 'on';
  if (msg.busy === true) state.lastBusy = now;
  if (need && !state.running) return { action: 'start', idleStop: false };
  if (state.running && msg.busy !== true && now - Math.max(state.lastBusy, state.startedAt) >= IDLE_MS) return { action: 'stop', idleStop: true };
  if (state.running && msg.want !== 'on' && msg.busy !== true && state.wantWasOn) return { action: 'stop', idleStop: false }; // owner bam Tat
  return { action: 'none', idleStop: false };
}

async function main() {
  if (!URL_BASE || !SECRET) { log('Thieu VCA_URL / VCA_LINK_SECRET trong .env (chay scripts\\vo.ps1 video-link ben AI-Virtual-Office). Dung.'); process.exit(2); }
  log(`khoi dong, ranh ${IDLE_MS / 60000} phut thi tat video-tool`);
  const state = { running: false, startedAt: 0, lastBusy: 0, wantWasOn: false };
  // Duong ham xem video-tool tu xa (Hung 21/11): mo trang tu Phong Video -> VCA chuyen ve day. Dang xem = dang ban (khong tu tat).
  if (env.VT_TUNNEL !== '0') {
    const port = /\bdev\b/.test(START_CMD) ? 5173 : Number(env.PORT || 3000);
    const target = env.VT_VIEW_URL ? [String(env.VT_VIEW_URL)] : [`http://127.0.0.1:${port}`, `http://[::1]:${port}`];
    startTunnel({ urlBase: URL_BASE, secret: SECRET, target, log, onActivity: () => { state.lastBusy = Date.now(); },
      ensureTool: () => { if (!toolRunning()) { startTool(); state.running = true; state.startedAt = Date.now(); } } });
  }
  let since = 0, boot = '', idleStop = false, results = [];
  // Luc khoi dong: doc danh sach profile BitBrowser (neu dang mo) gui VCA de chon / tu ghep voi kenh.
  let bitProfiles = null;
  { const r = await listBitBrowser(); if (r.ok) { bitProfiles = r.profiles; log(`BitBrowser: ${r.msg}`); } }
  const shutdown = () => { stopTool('nguoi gac cong dung'); setTimeout(() => process.exit(0), 1500); };
  process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
  for (;;) {
    const external = !toolRunning() && await externalTool();
    state.running = toolRunning();
    let msg;
    try {
      msg = await call('gate', { since, boot, timeout: results.length ? 1 : 50, tool: state.running || external, ...(idleStop ? { idle_stop: true } : {}), ...(results.length ? { command_results: results } : {}), ...(bitProfiles ? { bit_profiles: bitProfiles } : {}) }, 70_000);
      idleStop = false; results = []; bitProfiles = null;
    } catch (e) {
      log(`mat ket noi VCA (${e.message}), thu lai sau 20 giay`);
      await new Promise((r) => setTimeout(r, 20_000));
      continue;
    }
    since = Number(msg.seq) || since; boot = String(msg.boot || boot);
    // Lenh tu VCA (vd mo profile BitBrowser cua kenh): lam ngay, bao ket qua o lan goi sau.
    for (const c of Array.isArray(msg.commands) ? msg.commands.slice(0, 10) : []) {
      if (c && c.kind === 'bitbrowser-open') { const r = await openBitBrowser(c.profile); results.push({ id: String(c.id), ...r }); log(`mo BitBrowser ${c.profile}: ${r.msg}`); }
      if (c && c.kind === 'bitbrowser-list') { const r = await listBitBrowser(); results.push({ id: String(c.id), ...r }); log(`BitBrowser: ${r.msg}`); }
    }
    if (external) { state.wantWasOn = msg.want === 'on'; continue; } // dang mo tay: khong dong vao
    const now = Date.now();
    const d = decide(state, msg, now);
    if (d.action === 'start') { startTool(); state.running = true; state.startedAt = now; }
    if (d.action === 'stop') { stopTool(d.idleStop ? `ranh ${IDLE_MS / 60000} phut` : 'owner bam Tat'); state.running = false; idleStop = d.idleStop; }
    state.wantWasOn = msg.want === 'on';
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => { log(`loi: ${e.stack || e.message}`); process.exit(1); });
