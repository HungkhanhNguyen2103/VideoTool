import { describe, expect, it } from 'vitest';
import { captionLayout, wrapCaptionWords } from './caption-layout';

describe('caption layout', () => {
  it('uses a 68 px caption and an 85 percent width at 1080p', () => {
    expect(captionLayout(1920, 1080)).toEqual({ fontSizePx: 68, maxWidthPx: 1632, maxLines: 2, strokeWidthPx: 6 });
  });

  it('allows a one-line business caption while keeping the two-line default', () => {
    expect(captionLayout(1920, 1080, 420, 1)).toEqual({ fontSizePx: 68, maxWidthPx: 1231, maxLines: 1, strokeWidthPx: 6 });
    expect(captionLayout(1920, 1080, 420).maxLines).toBe(2);
  });

  it('keeps short captions on one line and wraps only when the width limit is crossed', () => {
    expect(wrapCaptionWords(['Hôm', 'nay', 'mình'], 1632, 68)).toEqual([[0, 1, 2]]);
    expect(wrapCaptionWords(['A'.repeat(24), 'B'.repeat(24)], 1632, 68)).toEqual([[0], [1]]);
  });

  it('keeps the approved Vietnamese caption sample on one line at 68 px', () => {
    const sample = 'nhỏ có bao nhiêu máy thì hòa vốn.';
    const layout = captionLayout(1920, 1080, 420);
    expect(layout.fontSizePx).toBe(68);
    expect(layout.maxWidthPx).toBe(1231);
    expect(wrapCaptionWords(sample.split(' '), layout.maxWidthPx, layout.fontSizePx)).toEqual([[0, 1, 2, 3, 4, 5, 6, 7]]);
  });

  it('wraps the long scene-4 caption group within the mascot-safe width while keeping a short phrase on one line', () => {
    const layout = captionLayout(1920, 1080, 420);
    const longSceneFourGroup = ['số,', 'thì', 'điện', 'cũng', 'ngốn', 'khoảng', '640', 'nghìn'];
    const shortPhrase = ['16', 'tiếng.'];

    expect(wrapCaptionWords(longSceneFourGroup, 1231, layout.fontSizePx)).toHaveLength(2);
    expect(wrapCaptionWords(shortPhrase, 1231, layout.fontSizePx)).toEqual([[0, 1]]);
  });

  it('keeps the same 85 percent design at a downscaled 360 px frame', () => {
    const layout = captionLayout(360, 202);
    expect(layout.fontSizePx).toBe(13);
    expect(layout.maxWidthPx).toBe(306);
    expect(wrapCaptionWords(['A'.repeat(24), 'B'.repeat(24)], layout.maxWidthPx, layout.fontSizePx)).toEqual([[0], [1]]);
  });
});
