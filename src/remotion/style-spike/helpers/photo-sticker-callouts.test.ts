import { describe, expect, it } from 'vitest';
import * as stickerLayoutHelpers from './sticker-layout';

type PhotoStickerCallout = {
  token: string;
  label: string;
  assetFile: string;
  leftPx: number;
  topPx: number;
  assetWidthPx: number;
  assetHeightPx: number;
  chipWidthPx: number;
  rowHeightPx: number;
  gapPx: number;
};

function layoutPhotoCallouts(width: number, height: number): PhotoStickerCallout[] {
  const layout = Reflect.get(stickerLayoutHelpers, 'photoStickerCalloutLayout');
  expect(layout).toBeTypeOf('function');
  return (layout as (width: number, height: number) => PhotoStickerCallout[])(width, height);
}

describe('photo sticker callout layout', () => {
  it('pairs the original assets with their v2 number cues in the clear upper-right area', () => {
    expect(layoutPhotoCallouts(1920, 1080)).toEqual([
      {
        token: '35%',
        label: '35% LẤP ĐẦY',
        assetFile: 'assets/stickers/sticker_money-bag.png',
        leftPx: 1150,
        topPx: 108,
        assetWidthPx: 120,
        assetHeightPx: 90,
        chipWidthPx: 440,
        rowHeightPx: 90,
        gapPx: 16,
      },
      {
        token: '16',
        label: '16 GIỜ / NGÀY',
        assetFile: 'assets/stickers/sticker_hourglass.png',
        leftPx: 1150,
        topPx: 212,
        assetWidthPx: 120,
        assetHeightPx: 90,
        chipWidthPx: 440,
        rowHeightPx: 90,
        gapPx: 16,
      },
    ]);
  });

  it('keeps callout boxes in the 10 percent safe area and clear of photo subjects and fixed overlays', () => {
    const callouts = layoutPhotoCallouts(1920, 1080);
    const safeLeft = 192;
    const safeRight = 1728;
    const safeTop = 108;
    const safeBottom = 972;
    const protectedRects = [
      { left: 92, top: 96, right: 1072, bottom: 260 }, // title and subtitle
      { left: 26, top: 8, right: 446, bottom: 76 }, // NHAP NOI BO tag
      { left: 760, top: 280, right: 1110, bottom: 490 }, // central players' heads
      { left: 1280, top: 310, right: 1550, bottom: 510 }, // right player's head
      { left: 1450, top: 557, right: 1920, bottom: 1080 }, // mascot
      { left: 0, top: 860, right: 1920, bottom: 1080 }, // caption band
    ];
    const intersects = (a: { left: number; top: number; right: number; bottom: number }, b: typeof protectedRects[number]) =>
      a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

    for (const callout of callouts) {
      const imageBox = {
        left: callout.leftPx,
        top: callout.topPx,
        right: callout.leftPx + callout.assetWidthPx,
        bottom: callout.topPx + callout.rowHeightPx,
      };
      const chipBox = {
        left: imageBox.right + callout.gapPx,
        top: callout.topPx,
        right: imageBox.right + callout.gapPx + callout.chipWidthPx,
        bottom: callout.topPx + callout.rowHeightPx,
      };
      for (const box of [imageBox, chipBox]) {
        expect(box.left).toBeGreaterThanOrEqual(safeLeft);
        expect(box.top).toBeGreaterThanOrEqual(safeTop);
        expect(box.right).toBeLessThanOrEqual(safeRight);
        expect(box.bottom).toBeLessThanOrEqual(safeBottom);
        for (const protectedRect of protectedRects) expect(intersects(box, protectedRect)).toBe(false);
      }
    }
    expect(callouts[0]!.topPx + callouts[0]!.rowHeightPx).toBeLessThanOrEqual(callouts[1]!.topPx);
  });

  it('scales the callout geometry to a downscaled composition', () => {
    const callouts = layoutPhotoCallouts(360, 202);

    expect(callouts[0]!.leftPx).toBe(216);
    expect(callouts[0]!.topPx).toBe(20);
    expect(callouts[0]!.assetWidthPx).toBe(23);
    expect(callouts[1]!.topPx).toBe(40);
  });
});
