import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { AppError } from '../errors';
import { captureProcess, defaultCliSpawn, killProcessTree as defaultKillProcessTree, resolveExecutable, type ClaudeCliSpawn } from '../claude-cli/cli-runner';

/** Antigravity CLI (`agy`, gói Google AI Pro): chạy nền một câu hỏi, đọc phần trả lời. */
export const AGY_PROMPT_MAX_CHARS = 24_000;

export type AgyRunOptions = {
  agyPath: string;
  timeoutMs: number;
  maxOutputBytes?: number;
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
  spawnProcess?: ClaudeCliSpawn;
  killProcessTree?: (child: ChildProcess) => void;
};

export function buildAgyArgs(prompt: string): string[] {
  return ['-p', prompt, '--output-format', 'json'];
}

/** `agy --output-format json` in ra {status, response}. Có thể kèm dòng chữ khác trước/sau: lấy đối tượng JSON cuối cùng có `status`. */
export function parseAgyOutput(stdout: string): string {
  const trimmed = stdout.trim();
  const candidates: unknown[] = [];
  try { candidates.push(JSON.parse(trimmed)); } catch {
    for (const line of trimmed.split(/\r?\n/u).reverse()) {
      const text = line.trim();
      if (!text.startsWith('{')) continue;
      try { candidates.push(JSON.parse(text)); break; } catch { /* dòng khác */ }
    }
  }
  const value = candidates[0] as { status?: unknown; response?: unknown; error?: unknown; message?: unknown } | undefined;
  if (!value || typeof value !== 'object') throw new AppError('agy trả về không đúng định dạng JSON.', 502, 'AGY_BAD_OUTPUT');
  const status = typeof value.status === 'string' ? value.status : '';
  if (status.toUpperCase() !== 'SUCCESS') {
    const reason = [value.error, value.message, value.response].find((item) => typeof item === 'string' && item.trim()) as string | undefined;
    throw new AppError(`agy báo lỗi${status ? ` (${status})` : ''}${reason ? `: ${reason.slice(0, 300)}` : ''}.`, 502, 'AGY_FAILED');
  }
  if (typeof value.response !== 'string' || !value.response.trim()) throw new AppError('agy trả lời rỗng.', 502, 'AGY_EMPTY');
  return value.response;
}

/** Chạy `agy -p <prompt> --output-format json` trong thư mục tạm, stdin rỗng; quá giờ thì giết cả cây tiến trình. */
export async function runAgy(prompt: string, options: AgyRunOptions): Promise<string> {
  if (prompt.length > AGY_PROMPT_MAX_CHARS) throw new AppError('Câu hỏi gửi agy quá dài.', 400, 'AGY_PROMPT_TOO_LONG');
  const env = options.env ?? process.env;
  let executable: string;
  try {
    executable = await resolveExecutable(options.agyPath, env);
  } catch {
    throw new AppError(`Không tìm thấy Antigravity CLI (agy) tại "${options.agyPath}". Đặt AGY_PATH trong .env.`, 503, 'AGY_NOT_FOUND');
  }
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'video-tool-agy-'));
  try {
    const result = await captureProcess({
      command: executable,
      args: buildAgyArgs(prompt),
      cwd,
      env,
      stdin: Buffer.alloc(0),
      timeoutMs: options.timeoutMs,
      maxOutputBytes: options.maxOutputBytes ?? 2_000_000,
      ...(options.signal ? { signal: options.signal } : {}),
      spawnProcess: options.spawnProcess ?? defaultCliSpawn,
      killProcessTree: options.killProcessTree ?? defaultKillProcessTree,
    });
    if (result.cancelled) throw new AppError('Đã huỷ lệnh agy.', 499, 'AGY_CANCELLED');
    if (result.timedOut) throw new AppError(`agy quá thời gian (${Math.round(options.timeoutMs / 1000)} giây).`, 504, 'AGY_TIMEOUT');
    if (result.spawnError) throw new AppError(`Không chạy được agy: ${result.spawnError.slice(0, 200)}`, 503, 'AGY_SPAWN');
    if (result.outputTooLarge) throw new AppError('agy trả lời quá dài.', 502, 'AGY_OUTPUT_TOO_LARGE');
    const stdout = result.stdout.toString('utf8');
    try {
      return parseAgyOutput(stdout);
    } catch (error) {
      if (result.exitCode !== 0 && !stdout.trim()) {
        const tail = result.stderr.toString('utf8').trim().slice(-300);
        throw new AppError(`agy thoát mã ${result.exitCode ?? '?'}${tail ? `: ${tail}` : ''}.`, 502, 'AGY_EXIT');
      }
      throw error;
    }
  } finally {
    await rm(cwd, { recursive: true, force: true }).catch(() => undefined);
  }
}
