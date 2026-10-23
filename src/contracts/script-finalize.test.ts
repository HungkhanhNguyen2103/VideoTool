import { describe, expect, it } from 'vitest';
import { FinalizeScriptRequestSchema } from './script';

describe('finalize script request', () => {
  it('accepts an omitted confirmation and strips unknown keys', () => {
    expect(FinalizeScriptRequestSchema.parse({})).toEqual({});
    expect(FinalizeScriptRequestSchema.parse({ confirmReset: true, ignored: 'value' })).toEqual({ confirmReset: true });
  });

  it('accepts false and rejects a non-boolean confirmation', () => {
    expect(FinalizeScriptRequestSchema.parse({ confirmReset: false })).toEqual({ confirmReset: false });
    expect(FinalizeScriptRequestSchema.safeParse({ confirmReset: 'true' }).success).toBe(false);
  });
});
