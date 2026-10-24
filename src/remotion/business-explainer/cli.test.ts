import { describe, expect, it } from 'vitest';
import { parseRenderArgs } from './cli';

describe('parseRenderArgs', () => {
  it('requires a run folder and selects draft mode from the command line', () => {
    expect(parseRenderArgs(['--run-dir', 'E:/runs/test-data', '--draft'])).toEqual({
      runDir: 'E:/runs/test-data',
      mode: 'draft',
      outPath: undefined,
    });
  });

  it('accepts final mode and an explicit output path', () => {
    expect(parseRenderArgs(['--run-dir', 'run', '--final', '--out', 'out/video.mp4'])).toEqual({
      runDir: 'run',
      mode: 'final',
      outPath: 'out/video.mp4',
    });
  });

  it('rejects conflicting modes and unknown options', () => {
    expect(() => parseRenderArgs(['--run-dir', 'run', '--draft', '--final'])).toThrow(/choose exactly one.*draft.*final/i);
    expect(() => parseRenderArgs(['--run-dir', 'run', '--draft', '--unknown'])).toThrow(/unknown option.*--unknown/i);
  });
});
