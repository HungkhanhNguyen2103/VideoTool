import { spawn, type ChildProcess } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { buildAgyArgs, parseAgyOutput, runAgy } from './agy-runner';
import type { ClaudeCliSpawn } from '../claude-cli/cli-runner';

// agy giả: chạy node với một đoạn script theo chế độ FAKE_AGY_MODE.
const SCRIPT = `
const mode = process.env.FAKE_AGY_MODE;
let input = '';
process.stdin.on('data', (c) => { input += c; });
process.stdin.on('end', () => {
  if (mode === 'ok') process.stdout.write(JSON.stringify({ status: 'SUCCESS', response: 'xin chao ' + process.argv[process.argv.indexOf('-p') + 1] + ' stdin=' + input.length }));
  else if (mode === 'noisy') process.stdout.write('Loading...\\n' + JSON.stringify({ status: 'SUCCESS', response: 'ok' }) + '\\n');
  else if (mode === 'quota') process.stdout.write(JSON.stringify({ status: 'ERROR', error: 'quota exceeded' }));
  else if (mode === 'crash') { process.stderr.write('boom'); process.exit(3); }
  else if (mode === 'hang') setTimeout(() => {}, 60000);
});
`;

function fakeSpawn(calls: string[][] = []): ClaudeCliSpawn {
  return (_command, args, options) => {
    calls.push([...args]);
    return spawn(process.execPath, ['-e', SCRIPT, '--', ...args], options) as ChildProcess;
  };
}

const base = (mode: string, calls?: string[][]) => ({
  agyPath: process.execPath,
  timeoutMs: 5_000,
  env: { ...process.env, FAKE_AGY_MODE: mode },
  spawnProcess: fakeSpawn(calls),
});

describe('runAgy', () => {
  it('passes the prompt with -p and json output, empty stdin, and returns the response', async () => {
    const calls: string[][] = [];
    await expect(runAgy('ban', base('ok', calls))).resolves.toBe('xin chao ban stdin=0');
    expect(calls[0]).toEqual(buildAgyArgs('ban'));
    expect(calls[0]).toEqual(['-p', 'ban', '--output-format', 'json']);
  });

  it('accepts log lines around the JSON', async () => {
    await expect(runAgy('x', base('noisy'))).resolves.toBe('ok');
  });

  it('turns a non-SUCCESS status (quota) into an error', async () => {
    await expect(runAgy('x', base('quota'))).rejects.toThrow('quota exceeded');
  });

  it('reports exit code and stderr when agy crashes', async () => {
    await expect(runAgy('x', base('crash'))).rejects.toThrow(/thoát mã 3: boom/u);
  });

  it('kills a hung agy at the timeout', async () => {
    const killed: number[] = [];
    await expect(runAgy('x', { ...base('hang'), timeoutMs: 300, killProcessTree: (child) => { killed.push(child.pid ?? 0); child.kill(); } })).rejects.toThrow('quá thời gian');
    expect(killed).toHaveLength(1);
  });

  it('fails clearly when agy is not installed', async () => {
    await expect(runAgy('x', { ...base('ok'), agyPath: '/khong/co/agy-xyz' })).rejects.toThrow('Không tìm thấy Antigravity CLI');
  });

  it('refuses prompts that are too long for the command line', async () => {
    await expect(runAgy('a'.repeat(30_000), base('ok'))).rejects.toThrow('quá dài');
  });
});

describe('parseAgyOutput', () => {
  it('rejects empty or malformed output', () => {
    expect(() => parseAgyOutput('')).toThrow('không đúng định dạng');
    expect(() => parseAgyOutput('{"status":"SUCCESS","response":""}')).toThrow('rỗng');
  });
});
