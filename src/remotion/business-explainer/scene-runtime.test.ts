import { describe, expect, it } from 'vitest';
import { cueIsVisibleAtFrame, poseForFrame } from './scene-runtime';

describe('business scene cue state', () => {
  it('keeps an element hidden until its resolved cue frame', () => {
    expect(cueIsVisibleAtFrame(20, 21)).toBe(false);
    expect(cueIsVisibleAtFrame(21, 21)).toBe(true);
    expect(cueIsVisibleAtFrame(0, undefined)).toBe(true);
  });

  it('switches mascot pose at the matching cue frame and retains the last pose', () => {
    const poses = [{ pose: 'thinking' as const }, { pose: 'idea' as const }, { pose: 'happy' as const }];
    expect(poseForFrame(poses, [undefined, 45, 90], 44)).toBe('thinking');
    expect(poseForFrame(poses, [undefined, 45, 90], 45)).toBe('idea');
    expect(poseForFrame(poses, [undefined, 45, 90], 120)).toBe('happy');
  });
});
