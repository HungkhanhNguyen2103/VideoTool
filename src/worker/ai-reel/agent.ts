import { spawn as plainSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
// cross-spawn: chạy được lệnh .cmd (codex.cmd, claude.cmd) trên Windows.
const crossSpawn = require('cross-spawn') as typeof plainSpawn;

/**
 * Gọi một AI coding agent chạy nền (không giao diện) trên máy: Codex CLI (gói ChatGPT) hoặc Claude Code (gói Claude).
 * Agent chỉ được ghi trong thư mục `cwd`; đọc thêm các thư mục kỹ năng. Không chạy lệnh (việc chạy thử / render do máy làm).
 */
export const AI_REEL_ENGINES = ['codex', 'claude'] as const;
export type AiReelEngine = (typeof AI_REEL_ENGINES)[number];

export type AgentSpawn = (command: string, args: string[], options: SpawnOptions) => ChildProcess;
export type AgentRunOptions = {
  engine: AiReelEngine;
  cwd: string;
  prompt: string;
  /** Thư mục chỉ để đọc (kỹ năng, mẫu). */
  readDirs?: readonly string[];
  timeoutMs: number;
  model?: string;
  /** Chỉ đọc (vai đạo diễn): không cho sửa tệp. */
  readOnly?: boolean;
  executable?: { codex?: string; claude?: string };
  spawnProcess?: AgentSpawn;
  signal?: AbortSignal;
};
export type AgentRunResult = { ok: boolean; output: string; exitCode: number | null; timedOut: boolean; error?: string };

export function agentCommand(options: AgentRunOptions): { command: string; args: string[] } {
  if (options.engine === 'codex') {
    return {
      command: options.executable?.codex ?? 'codex',
      args: ['exec', '--skip-git-repo-check', '--sandbox', options.readOnly ? 'read-only' : 'workspace-write', '--cd', options.cwd,
        ...(options.model ? ['--model', options.model] : []), '-'],
    };
  }
  const tools = options.readOnly ? 'Read,Glob,Grep' : 'Read,Write,Edit,Glob,Grep';
  return {
    command: options.executable?.claude ?? 'claude',
    args: ['-p', '--output-format', 'text', '--permission-mode', options.readOnly ? 'default' : 'acceptEdits', '--allowedTools', tools,
      '--disallowedTools', 'Bash,WebFetch,WebSearch,NotebookEdit',
      ...(options.readDirs ?? []).flatMap((dir) => ['--add-dir', dir]),
      ...(options.model ? ['--model', options.model] : [])],
  };
}

function killTree(child: ChildProcess): void {
  if (child.exitCode !== null || !child.pid) return;
  if (process.platform === 'win32') plainSpawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => undefined);
  else child.kill('SIGKILL');
}

export function runAgent(options: AgentRunOptions): Promise<AgentRunResult> {
  const { command, args } = agentCommand(options);
  const spawnProcess = options.spawnProcess ?? (process.platform === 'win32' ? crossSpawn : plainSpawn);
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawnProcess(command, args, { cwd: options.cwd, env: process.env, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) {
      resolve({ ok: false, output: '', exitCode: null, timedOut: false, error: `Không chạy được ${command}: ${error instanceof Error ? error.message : String(error)}` });
      return;
    }
    let output = '';
    let timedOut = false;
    const keep = (chunk: Buffer) => { output += chunk.toString('utf8'); if (output.length > 400_000) output = output.slice(-300_000); };
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, options.timeoutMs);
    const onAbort = () => killTree(child);
    options.signal?.addEventListener('abort', onAbort, { once: true });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ ok: false, output, exitCode: null, timedOut, error: `Không chạy được ${command}: ${error.message}` });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      resolve({ ok: code === 0 && !timedOut, output, exitCode: code, timedOut });
    });
    child.stdin?.end(options.prompt);
  });
}
