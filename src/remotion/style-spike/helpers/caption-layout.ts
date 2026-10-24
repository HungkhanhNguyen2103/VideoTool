export type CaptionLayout = {
  fontSizePx: number;
  maxWidthPx: number;
  maxLines: 2;
  strokeWidthPx: 6;
};

export function captionLayout(widthPx: number, heightPx: number, safeRightPx = 0): CaptionLayout {
  if (!Number.isFinite(widthPx) || widthPx <= 0 || !Number.isFinite(heightPx) || heightPx <= 0
    || !Number.isFinite(safeRightPx) || safeRightPx < 0) {
    throw new RangeError('Caption frame dimensions and safe padding must be finite and positive.');
  }
  const maxWidthPx = Math.max(0, Math.round(Math.min(widthPx * 0.85, widthPx * 0.86 - safeRightPx)));
  return { fontSizePx: Math.round(heightPx * 0.063), maxWidthPx, maxLines: 2, strokeWidthPx: 6 };
}

export function wrapCaptionWords(words: ReadonlyArray<string>, maxWidthPx: number, fontSizePx: number): number[][] {
  if (!Number.isFinite(maxWidthPx) || maxWidthPx <= 0 || !Number.isFinite(fontSizePx) || fontSizePx <= 0) {
    throw new RangeError('Caption width and font size must be finite and positive.');
  }
  const lines: number[][] = [];
  let line: number[] = [];
  let lineWidthPx = 0;
  const gapPx = fontSizePx * 0.28;
  words.forEach((word, index) => {
    const wordWidthPx = [...word].length * fontSizePx * 0.6;
    const nextWidthPx = lineWidthPx + (line.length > 0 ? gapPx : 0) + wordWidthPx;
    if (line.length > 0 && nextWidthPx > maxWidthPx) {
      lines.push(line);
      line = [];
      lineWidthPx = 0;
    }
    line.push(index);
    lineWidthPx += (line.length > 1 ? gapPx : 0) + wordWidthPx;
  });
  if (line.length > 0) lines.push(line);
  return lines;
}
