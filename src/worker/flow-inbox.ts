import { copyFile, mkdir, readdir, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';

/**
 * Ảnh Google Flow tự về (Hưng 18/11): Prompt Runner tải từng ảnh vào thư mục Tải về với tên
 * SCENE_<số cảnh>_<title>.<đuôi>. Title do video-tool đặt có mã video ở đầu (vd "v7k2qx_..."),
 * nên máy biết ảnh thuộc video nào, chép vào thư mục Flow của video đó, đủ cảnh thì làm tiếp.
 */

/** Mã ngắn của một dự án, gắn vào đầu title cảnh trong prompts.json. */
export function flowCode(projectId: string): string {
  return 'v' + projectId.toLowerCase().replace(/[^a-z0-9]/gu, '').slice(-5).padStart(5, '0');
}

/** Title cảnh gửi cho Prompt Runner: mã video + tên gọn của cảnh. */
export function flowTitle(projectId: string, title: string): string {
  return `${flowCode(projectId)}_${title}`;
}

// Chrome thêm " (1)" khi trùng tên; Prompt Runner có thể không đệm số 0.
const DOWNLOAD_PATTERN = /^SCENE_(\d{1,4})_(v[a-z0-9]{5})_(.*?)(?: \(\d+\))?\.(png|jpe?g|webp)$/iu;
const LOCAL_PATTERN = /^SCENE_(\d{3,4})_.*\.(png|jpe?g|webp)$/iu;

export type FlowWaiting = { projectId: string; externalId: string | null; dir: string; missing: number[] };
export type FlowInboxStatus = { waiting: FlowWaiting; have: number[]; missing: number[]; ready: boolean };

export type FlowInboxDeps = {
  downloadsDir: string;
  log?: (message: string) => void;
};

async function moveFile(from: string, to: string): Promise<void> {
  try { await rename(from, to); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    await copyFile(from, to);
    await unlink(from);
  }
}

/** Số cảnh đang có ảnh rời trong thư mục Flow của video (chưa nhập). */
export async function flowSceneNumbersIn(dir: string): Promise<Set<number>> {
  const found = new Set<number>();
  let names: string[] = [];
  try { names = await readdir(dir); } catch { return found; }
  for (const name of names) {
    const m = name.match(LOCAL_PATTERN);
    if (m) found.add(Number.parseInt(m[1]!, 10));
  }
  return found;
}

/**
 * Một lượt quét: chuyển ảnh có mã video đang chờ từ thư mục Tải về sang thư mục Flow của video,
 * rồi trả trạng thái từng video (đã có / còn thiếu / đủ chưa). Ảnh không có mã của video đang chờ thì để nguyên.
 */
export async function sweepFlowInbox(waiting: FlowWaiting[], deps: FlowInboxDeps): Promise<FlowInboxStatus[]> {
  if (!waiting.length) return [];
  const byCode = new Map(waiting.map((w) => [flowCode(w.projectId), w]));
  let names: string[] = [];
  try { names = await readdir(deps.downloadsDir); } catch { names = []; }
  for (const name of names.sort()) {
    const m = name.match(DOWNLOAD_PATTERN);
    if (!m) continue;
    const w = byCode.get(m[2]!.toLowerCase());
    if (!w) continue;
    const scene = Number.parseInt(m[1]!, 10);
    if (!w.missing.includes(scene)) continue; // cảnh đã có ảnh: không ghi đè, để nguyên trong Tải về
    const from = path.join(deps.downloadsDir, name);
    try {
      const info = await stat(from);
      if (!info.isFile() || info.size === 0) continue;
      await mkdir(w.dir, { recursive: true });
      const ext = m[4]!.toLowerCase() === 'jpeg' ? 'jpg' : m[4]!.toLowerCase();
      await moveFile(from, path.join(w.dir, `SCENE_${String(scene).padStart(3, '0')}_${m[2]!.toLowerCase()}_${m[3] || 'canh'}.${ext}`));
      deps.log?.(`Flow: nhận ảnh cảnh ${scene} cho ${m[2]} (${name}).`);
    } catch (error) {
      deps.log?.(`Flow: không chuyển được ${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const out: FlowInboxStatus[] = [];
  for (const w of waiting) {
    const present = await flowSceneNumbersIn(w.dir);
    const have = w.missing.filter((n) => present.has(n));
    const missing = w.missing.filter((n) => !present.has(n));
    out.push({ waiting: w, have, missing, ready: w.missing.length > 0 && missing.length === 0 });
  }
  return out;
}

/** Vòng canh: mỗi lượt lấy danh sách video chờ, quét, báo khi số ảnh đổi, đủ thì gọi onReady một lần. */
export function startFlowInbox(options: {
  downloadsDir: string;
  intervalMs?: number;
  listWaiting: () => Promise<FlowWaiting[]>;
  onStatus: (status: FlowInboxStatus) => Promise<void>;
  onReady: (status: FlowInboxStatus) => Promise<void>;
  log?: (message: string) => void;
}): { stop: () => void; tick: () => Promise<void> } {
  const seen = new Map<string, string>();
  let running: Promise<void> | null = null;
  const tick = (): Promise<void> => {
    if (!running) running = sweep().finally(() => { running = null; });
    return running;
  };
  const sweep = async () => {
    try {
      const waiting = await options.listWaiting();
      const live = new Set(waiting.map((w) => w.projectId));
      for (const key of [...seen.keys()]) if (!live.has(key)) seen.delete(key);
      for (const status of await sweepFlowInbox(waiting, { downloadsDir: options.downloadsDir, log: options.log })) {
        const key = status.waiting.projectId;
        const sig = `${status.have.length}/${status.missing.length}/${status.ready ? 1 : 0}`;
        if (seen.get(key) === sig) continue;
        seen.set(key, sig);
        await options.onStatus(status);
        if (status.ready) await options.onReady(status);
      }
    } catch (error) {
      options.log?.(`Flow: lỗi khi quét thư mục Tải về: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const timer = setInterval(() => { void tick(); }, options.intervalMs ?? 10_000);
  timer.unref?.();
  void tick();
  return { stop: () => clearInterval(timer), tick };
}
