import { describe, expect, it } from 'vitest';
import { stickerLayout } from './sticker-layout';

describe('stickerLayout', () => {
  it('centers four stickers with safe margins and even spacing', () => {
    const slots = stickerLayout(4);
    expect(slots).toHaveLength(4);
    expect(slots[0]!.leftPercent).toBeGreaterThanOrEqual(8);
    expect(slots.at(-1)!.leftPercent + slots.at(-1)!.widthPercent).toBeLessThanOrEqual(92);
    expect(slots[1]!.leftPercent - slots[0]!.leftPercent).toBeCloseTo(slots[2]!.leftPercent - slots[1]!.leftPercent);
  });

  it('uses most of a 70–80 percent row span with wider individual sticker slots', () => {
    const slots = stickerLayout(4);
    const rowSpan = slots.at(-1)!.leftPercent + slots.at(-1)!.widthPercent - slots[0]!.leftPercent;

    expect(slots[0]!.widthPercent).toBeCloseTo(18);
    expect(rowSpan).toBeCloseTo(78);
  });

  it('keeps the two number stickers across a 70–80 percent row span', () => {
    const slots = stickerLayout(2);
    const rowSpan = slots.at(-1)!.leftPercent + slots.at(-1)!.widthPercent - slots[0]!.leftPercent;

    expect(rowSpan).toBeCloseTo(76);
  });

  it('returns no slots for invalid counts and rejects invalid margins', () => {
    expect(stickerLayout(0)).toEqual([]);
    expect(stickerLayout(2.5)).toEqual([]);
    expect(() => stickerLayout(2, 50)).toThrow(RangeError);
  });
});
