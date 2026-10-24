export type StickerSlot = {
  leftPercent: number;
  widthPercent: number;
};

export type PhotoStickerCallout = {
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

export function stickerLayout(count: number, safeMarginPercent = 10): StickerSlot[] {
  if (!Number.isInteger(count) || count < 1) return [];
  if (safeMarginPercent < 0 || safeMarginPercent >= 50) throw new RangeError('safeMarginPercent must be between 0 and 50');

  const usablePercent = 100 - safeMarginPercent * 2;
  const slotPercent = usablePercent / count;
  const widthPercent = slotPercent * 0.9;
  return Array.from({ length: count }, (_, index) => ({
    leftPercent: safeMarginPercent + slotPercent * index + (slotPercent - widthPercent) / 2,
    widthPercent,
  }));
}

export function photoStickerCalloutLayout(widthPx: number, heightPx: number): PhotoStickerCallout[] {
  if (!Number.isFinite(widthPx) || widthPx <= 0 || !Number.isFinite(heightPx) || heightPx <= 0) {
    throw new RangeError('Photo sticker callout frame dimensions must be finite and positive.');
  }
  const scaleX = widthPx / 1920;
  const scaleY = heightPx / 1080;
  return [
    {
      token: '35%',
      label: '35% LẤP ĐẦY',
      assetFile: 'assets/stickers/sticker_money-bag.png',
      leftPx: Math.round(1150 * scaleX),
      topPx: Math.round(108 * scaleY),
      assetWidthPx: Math.round(120 * scaleX),
      assetHeightPx: Math.round(90 * scaleY),
      chipWidthPx: Math.round(440 * scaleX),
      rowHeightPx: Math.round(90 * scaleY),
      gapPx: Math.round(16 * scaleX),
    },
    {
      token: '16',
      label: '16 GIỜ / NGÀY',
      assetFile: 'assets/stickers/sticker_hourglass.png',
      leftPx: Math.round(1150 * scaleX),
      topPx: Math.round(212 * scaleY),
      assetWidthPx: Math.round(120 * scaleX),
      assetHeightPx: Math.round(90 * scaleY),
      chipWidthPx: Math.round(440 * scaleX),
      rowHeightPx: Math.round(90 * scaleY),
      gapPx: Math.round(16 * scaleX),
    },
  ];
}
