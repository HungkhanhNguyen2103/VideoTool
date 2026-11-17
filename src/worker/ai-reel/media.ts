import { execFile } from 'node:child_process';

/** Lệnh ffmpeg nhỏ cho chế độ "AI tự dựng": soi khung đen, cắt đoạn dự phòng, ghép đoạn + gắn tiếng. */
export type FfmpegRun = (args: string[], timeoutMs?: number) => Promise<{ code: number | null; stderr: string }>;

export function createFfmpeg(ffmpegPath: string): FfmpegRun {
  return (args, timeoutMs = 30 * 60_000) => new Promise((resolve) => {
    execFile(ffmpegPath, ['-hide_banner', '-nostdin', ...args], { windowsHide: true, timeout: timeoutMs, maxBuffer: 64 << 20 }, (error, _stdout, stderr) => {
      resolve({ code: error ? (typeof (error as { code?: unknown }).code === 'number' ? (error as { code: number }).code : 1) : 0, stderr: String(stderr ?? '') });
    });
  });
}

/** Tổng số giây khung đen (blackdetect) trong tệp. */
export function parseBlackSeconds(stderr: string): number {
  let total = 0;
  for (const m of stderr.matchAll(/black_duration:\s*([0-9.]+)/gu)) total += Number(m[1]) || 0;
  return Math.round(total * 100) / 100;
}

export async function blackSeconds(ffmpeg: FfmpegRun, file: string): Promise<number> {
  const r = await ffmpeg(['-i', file, '-vf', 'blackdetect=d=0.5:pix_th=0.08', '-an', '-f', 'null', '-'], 10 * 60_000);
  return parseBlackSeconds(r.stderr);
}

const encoders = (preferNvenc: boolean) => preferNvenc
  ? [['-c:v', 'h264_nvenc', '-preset', 'p4', '-b:v', '8M'], ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20']]
  : [['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20']];

/** Cắt [startFrame, startFrame+frames) của bản dựng thường thành một đoạn câm (dùng khi đoạn AI hỏng). */
export async function cutFallback(ffmpeg: FfmpegRun, input: string, output: string, t: { startFrame: number; frames: number; fps: number; width: number; height: number }): Promise<void> {
  let last = '';
  for (const enc of encoders(true)) {
    const r = await ffmpeg(['-y', '-i', input, '-ss', (t.startFrame / t.fps).toFixed(4), '-frames:v', String(t.frames), '-an',
      '-vf', `fps=${t.fps},scale=${t.width}:${t.height}:force_original_aspect_ratio=decrease,pad=${t.width}:${t.height}:(ow-iw)/2:(oh-ih)/2,format=yuv420p`, ...enc, output]);
    if (r.code === 0) return;
    last = r.stderr.slice(-1500);
  }
  throw new Error(`Không cắt được đoạn dự phòng: ${last}`);
}

/** Ghép các đoạn (theo thứ tự) và lấy tiếng của bản dựng thường. */
export async function concatWithAudio(ffmpeg: FfmpegRun, segments: readonly string[], audioFrom: string, output: string, t: { fps: number; width: number; height: number; totalFrames: number }): Promise<void> {
  const inputs = segments.flatMap((file) => ['-i', file]);
  const chain = segments.map((_, i) => `[${i}:v]fps=${t.fps},scale=${t.width}:${t.height}:force_original_aspect_ratio=decrease,pad=${t.width}:${t.height}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p[v${i}]`).join(';');
  const filter = `${chain};${segments.map((_, i) => `[v${i}]`).join('')}concat=n=${segments.length}:v=1:a=0[v]`;
  let last = '';
  for (const enc of encoders(true)) {
    const r = await ffmpeg(['-y', ...inputs, '-i', audioFrom, '-filter_complex', filter, '-map', '[v]', '-map', `${segments.length}:a?`,
      ...enc, '-c:a', 'copy', '-frames:v', String(t.totalFrames), '-movflags', '+faststart', output], 60 * 60_000);
    if (r.code === 0) return;
    last = r.stderr.slice(-1500);
  }
  throw new Error(`Không ghép được video: ${last}`);
}
