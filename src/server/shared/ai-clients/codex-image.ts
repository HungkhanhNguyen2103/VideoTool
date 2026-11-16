import { createRequire } from 'node:module';
import type { ChildProcess, SpawnOptions, spawn as nodeSpawn } from 'node:child_process';
import { spawn as plainSpawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AspectRatio } from '../../../contracts/project';
import { ImageGenerationError, type ImageReference } from './image-types';

/**
 * Tạo ảnh bằng Codex CLI chính chủ (`codex exec`, công cụ có sẵn `$imagegen`), dùng gói ChatGPT đã `codex login`.
 * Mỗi lần một ảnh, trong thư mục tạm riêng; ảnh mẫu gửi bằng `-i`. Codex luôn lưu bản gốc vào
 * $CODEX_HOME/generated_images/<phiên>/ nên nếu không thấy tệp ở thư mục tạm thì lấy ảnh mới nhất ở đó.
 */
const require = createRequire(import.meta.url);
const crossSpawn = require('cross-spawn') as typeof nodeSpawn;

export type CodexSpawn = (command: string, args: string[], options: SpawnOptions) => ChildProcess;
export type CodexImageOptions = {
  executablePath: string;
  timeoutMs: number;
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  spawnProcess?: CodexSpawn;
  /** Thư mục CODEX_HOME (mặc định ~/.codex) để tìm ảnh dự phòng. */
  codexHome?: string;
};

const ASPECT_TEXT: Record<AspectRatio, string> = {
  '16:9': 'landscape 16:9 (for example 1536x1024 or wider)',
  '9:16': 'portrait 9:16 (for example 1024x1536 or taller)',
  '1:1': 'square 1:1',
};
const OUTPUT = 'output.png';
const EXT_BY_MIME: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

export function buildCodexImagePrompt(prompt: string, aspectRatio: AspectRatio, referenceCount: number, outputPath: string): string {
  return [
    '$imagegen',
    prompt.trim(),
    '',
    `Image format: ${ASPECT_TEXT[aspectRatio]}.`,
    referenceCount ? `The ${referenceCount} attached image(s) are style references: match their art style, palette and character design, but do not copy their composition.` : '',
    `Generate exactly one image and save it as PNG to: ${outputPath}`,
    'Do not run any other commands, do not edit other files, do not ask questions.',
  ].filter(Boolean).join('\n');
}

function classify(output: string, exitCode: number | null): ImageGenerationError {
  const lower = output.toLowerCase();
  if (/not logged in|login required|unauthori[sz]ed|authentication|codex login/u.test(lower)) {
    return new ImageGenerationError('Codex CLI chưa đăng nhập tài khoản ChatGPT. Mở cửa sổ lệnh, chạy `codex login` rồi thử lại.', 'auth');
  }
  if (/\b429\b|rate.?limit|usage limit|too many requests|quota/u.test(lower)) {
    return new ImageGenerationError('Codex CLI đã hết lượt tạo ảnh của gói ChatGPT; chờ lượt mới hoặc dùng API.', 'rate', 60_000);
  }
  if (/safety|policy|content.*(blocked|violat)|cannot (help|create)/u.test(lower)) {
    return new ImageGenerationError('Codex từ chối tạo ảnh này theo chính sách nội dung.', 'policy');
  }
  return new ImageGenerationError(`Codex CLI không tạo được ảnh (mã thoát ${exitCode ?? 'không rõ'}).`, 'other');
}

function run(options: CodexImageOptions, args: string[], stdin: string, cwd: string): Promise<{ exitCode: number | null; output: string; timedOut: boolean; spawnError: string | null }> {
  const spawnProcess = options.spawnProcess ?? (process.platform === 'win32' ? crossSpawn : plainSpawn);
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) { reject(options.signal.reason ?? new Error('aborted')); return; }
    let child: ChildProcess;
    try {
      child = spawnProcess(options.executablePath, args, { cwd, env: options.env ?? process.env, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) {
      resolve({ exitCode: null, output: '', timedOut: false, spawnError: error instanceof Error ? error.message : String(error) });
      return;
    }
    let output = '';
    let timedOut = false;
    let spawnError: string | null = null;
    const keep = (chunk: Buffer | string) => { if (output.length < 64_000) output += chunk.toString(); };
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    const stop = () => {
      if (process.platform === 'win32' && child.pid) {
        try { plainSpawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).unref(); return; } catch { /* fall through */ }
      }
      child.kill('SIGTERM');
    };
    const timer = setTimeout(() => { timedOut = true; stop(); }, options.timeoutMs);
    const onAbort = () => stop();
    options.signal?.addEventListener('abort', onAbort, { once: true });
    child.on('error', (error) => { spawnError = error.message; });
    child.on('close', (exitCode) => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      if (options.signal?.aborted) { reject(options.signal.reason ?? new Error('aborted')); return; }
      resolve({ exitCode, output, timedOut, spawnError });
    });
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(stdin);
  });
}

async function newestGenerated(codexHome: string, since: number): Promise<string | null> {
  const root = path.join(codexHome, 'generated_images');
  let best: { file: string; mtime: number } | null = null;
  let sessions: string[];
  try { sessions = await readdir(root); } catch { return null; }
  for (const session of sessions) {
    let files: string[];
    try { files = await readdir(path.join(root, session)); } catch { continue; }
    for (const name of files) {
      if (!/\.(png|jpe?g|webp)$/iu.test(name)) continue;
      const file = path.join(root, session, name);
      try {
        const info = await stat(file);
        if (info.mtimeMs >= since && (!best || info.mtimeMs > best.mtime)) best = { file, mtime: info.mtimeMs };
      } catch { /* ignore */ }
    }
  }
  return best?.file ?? null;
}

export async function generateImageWithCodexCli(prompt: string, aspectRatio: AspectRatio, references: readonly ImageReference[], options: CodexImageOptions): Promise<Buffer> {
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'vt-codex-img-'));
  const startedAt = Date.now() - 1000;
  try {
    const refPaths: string[] = [];
    for (const [index, ref] of references.entries()) {
      const file = path.join(workDir, `style_ref_${index + 1}.${EXT_BY_MIME[ref.mimeType] ?? 'png'}`);
      await writeFile(file, ref.data);
      refPaths.push(file);
    }
    const outputPath = path.join(workDir, OUTPUT);
    const args = ['exec', '--skip-git-repo-check', '--sandbox', 'workspace-write', '--cd', workDir, ...refPaths.flatMap((file) => ['--image', file]), '-'];
    const result = await run(options, args, buildCodexImagePrompt(prompt, aspectRatio, refPaths.length, outputPath), workDir);
    if (result.spawnError) throw new ImageGenerationError(`Không chạy được Codex CLI (“${options.executablePath}”). Cài Codex CLI và đăng nhập ChatGPT, hoặc sửa CODEX_CLI_PATH.`, 'auth');
    if (result.timedOut) throw new ImageGenerationError('Codex CLI quá thời gian tạo ảnh.', 'timeout');
    let file: string | null = null;
    try { if ((await stat(outputPath)).size > 100) file = outputPath; } catch { /* not written */ }
    if (!file) {
      const local = (await readdir(workDir)).find((name) => /\.(png|jpe?g|webp)$/iu.test(name) && !name.startsWith('style_ref_'));
      if (local) file = path.join(workDir, local);
    }
    if (!file && result.exitCode === 0) file = await newestGenerated(options.codexHome ?? process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex'), startedAt);
    if (!file) throw classify(result.output, result.exitCode);
    return await readFile(file);
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
