export type StickerSlot = {
  leftPercent: number;
  widthPercent: number;
};

export function stickerLayout(count: number, safeMarginPercent = 8): StickerSlot[] {
  if (!Number.isInteger(count) || count < 1) return [];
  if (safeMarginPercent < 0 || safeMarginPercent >= 50) throw new RangeError('safeMarginPercent must be between 0 and 50');

  const usablePercent = 100 - safeMarginPercent * 2;
  const slotPercent = usablePercent / count;
  const widthPercent = slotPercent * 0.82;
  return Array.from({ length: count }, (_, index) => ({
    leftPercent: safeMarginPercent + slotPercent * index + (slotPercent - widthPercent) / 2,
    widthPercent,
  }));
}
