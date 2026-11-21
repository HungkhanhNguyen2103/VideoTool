// Duong ham xem video-tool tu xa (Hung 21/11): nguoi gac cong GOI RA VCA bang WebSocket (ky HMAC khoa VCA_LINK_SECRET),
// VCA chuyen tung yeu cau HTTP cua trang vt.<ten mien> ve day; may nay hoi video-tool o 127.0.0.1 roi tra lai tung khuc.
// Khong mo cong nao tren may. video-tool dang tat thi bat len (nhu khi co viec) va cho toi 90 giay.
import { createHash, createHmac } from 'node:crypto';

const CHUNK = 256 * 1024;
const sha = (s) => createHash('sha256').update(s).digest('hex');

/** URL WebSocket co ky: ?ts=&sig= (VCA kiem, hop le 5 phut). */
export function tunnelUrl(urlBase, secret, now = Date.now()) {
  const ts = String(now), path = '/app/agent/video/tunnel';
  const sig = createHmac('sha256', secret).update(`${ts}\nGET\n${path}\n${sha('')}`).digest('hex');
  return urlBase.replace(/^http/, 'ws').replace(/\/+$/, '') + `${path}?ts=${ts}&sig=${sig}`;
}

/** Chi cho di duong dan tuong doi trong video-tool (khong cho "//host", khong cho scheme). */
export function safePath(p) {
  const s = String(p || '/');
  return s.startsWith('/') && !s.startsWith('//') && !/[\r\n]/.test(s) && s.length < 4000 ? s : null;
}

export function startTunnel({ urlBase, secret, target, log = () => {}, onActivity = () => {}, ensureTool = () => {}, WS = globalThis.WebSocket, fetchImpl = fetch }) {
  let ws = null, stopped = false, backoff = 2000;
  // Vite / Express tren Windows hay chi nghe "localhost" = ::1 (IPv6): thu ca 127.0.0.1 va [::1], nho cai dang chay.
  const targets = (Array.isArray(target) ? target : [target]).map((t) => String(t).replace(/\/+$/, ''));
  let base = targets[0];
  async function alive(t) { try { await fetchImpl(t + '/', { method: 'HEAD', signal: AbortSignal.timeout(3000) }); return true; } catch { return false; } }
  async function pickBase() { for (const t of targets) if (await alive(t)) { if (t !== base) log(`duong ham: dung ${t}`); base = t; return true; } return false; }
  const active = new Map();
  const send = (o) => { try { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); } catch {} };

  async function waitTarget(ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await pickBase()) return true;
      await new Promise((r) => setTimeout(r, 2000));
    }
    return false;
  }

  async function handle(f) {
    const path = safePath(f.path);
    if (!path) return send({ t: 'err', id: f.id, msg: 'duong dan khong hop le' });
    onActivity();
    const ac = new AbortController();
    active.set(f.id, ac);
    const init = { method: String(f.method || 'GET').toUpperCase(), headers: { ...(f.headers || {}) }, signal: ac.signal, redirect: 'manual' };
    if (f.b64 && !['GET', 'HEAD'].includes(init.method)) init.body = Buffer.from(f.b64, 'base64');
    try {
      let r;
      try { r = await fetchImpl(base + path, init); }
      catch (e) {
        if (ac.signal.aborted) return;
        if (!(await pickBase())) {
          log(`duong ham: video-tool chua chay (${e.message}), bat len`);
          ensureTool();
          if (!(await waitTarget(90_000))) return send({ t: 'err', id: f.id, msg: 'video-tool chưa khởi động xong, thử lại sau ít phút.' });
        }
        r = await fetchImpl(base + path, init);
      }
      const headers = {};
      r.headers.forEach((v, k) => { headers[k] = v; });
      send({ t: 'head', id: f.id, status: r.status, headers });
      if (r.body) {
        const reader = r.body.getReader();
        let buf = Buffer.alloc(0);
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf = Buffer.concat([buf, Buffer.from(value)]);
          // SSE: day ngay tung su kien; con lai gom thanh khuc lon
          if (buf.length >= CHUNK || String(headers['content-type'] || '').includes('text/event-stream')) { send({ t: 'data', id: f.id, b64: buf.toString('base64') }); buf = Buffer.alloc(0); onActivity(); }
        }
        if (buf.length) send({ t: 'data', id: f.id, b64: buf.toString('base64') });
      }
      send({ t: 'end', id: f.id });
    } catch (e) {
      if (!ac.signal.aborted) send({ t: 'err', id: f.id, msg: String(e.message || e).slice(0, 200) });
    } finally { active.delete(f.id); }
  }

  function connect() {
    if (stopped) return;
    try { ws = new WS(tunnelUrl(urlBase, secret)); } catch (e) { log(`duong ham: khong mo duoc (${e.message})`); return setTimeout(connect, backoff); }
    ws.onopen = () => { backoff = 2000; log('duong ham: da noi VCA'); };
    ws.onmessage = (ev) => {
      let f; try { f = JSON.parse(String(ev.data)); } catch { return; }
      if (f.t === 'req' && f.id) void handle(f);
      else if (f.t === 'cancel' && active.has(f.id)) active.get(f.id).abort();
    };
    ws.onclose = () => {
      for (const ac of active.values()) ac.abort();
      active.clear();
      if (stopped) return;
      backoff = Math.min(backoff * 2, 60_000);
      setTimeout(connect, backoff);
    };
    ws.onerror = () => {};
  }
  connect();
  return { stop() { stopped = true; try { ws?.close(); } catch {} } };
}
