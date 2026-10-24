export type CaptionLayout = {
  fontSizePx: number;
  maxWidthPx: number;
  maxLines: 1 | 2;
  strokeWidthPx: 6;
};

export function captionLayout(widthPx: number, heightPx: number, safeRightPx = 0, maxLines: 1 | 2 = 2): CaptionLayout {
  if (!Number.isFinite(widthPx) || widthPx <= 0 || !Number.isFinite(heightPx) || heightPx <= 0
    || !Number.isFinite(safeRightPx) || safeRightPx < 0) {
    throw new RangeError('Caption frame dimensions and safe padding must be finite and positive.');
  }
  const maxWidthPx = Math.max(0, Math.round(Math.min(widthPx * 0.85, widthPx * 0.86 - safeRightPx)));
  return { fontSizePx: Math.round(heightPx * 0.063), maxWidthPx, maxLines, strokeWidthPx: 6 };
}

export function captionWordWidthPx(word: string, fontSizePx: number): number {
  if (!Number.isFinite(fontSizePx) || fontSizePx <= 0) {
    throw new RangeError('Caption font size must be finite and positive.');
  }
  return [...word].length * fontSizePx * 0.6;
}

export function captionWordGapPx(fontSizePx: number): number {
  if (!Number.isFinite(fontSizePx) || fontSizePx <= 0) {
    throw new RangeError('Caption font size must be finite and positive.');
  }
  return fontSizePx * 0.28;
}

export function captionWordsWidthPx(words: ReadonlyArray<string>, fontSizePx: number): number {
  const gapPx = captionWordGapPx(fontSizePx);
  return words.reduce((widthPx, word, index) => widthPx + captionWordWidthPx(word, fontSizePx) + (index > 0 ? gapPx : 0), 0);
}

export function wrapCaptionWords(words: ReadonlyArray<string>, maxWidthPx: number, fontSizePx: number): number[][] {
  if (!Number.isFinite(maxWidthPx) || maxWidthPx <= 0 || !Number.isFinite(fontSizePx) || fontSizePx <= 0) {
    throw new RangeError('Caption width and font size must be finite and positive.');
  }
  const lines: number[][] = [];
  let line: number[] = [];
  let lineWidthPx = 0;
  const gapPx = captionWordGapPx(fontSizePx);
  words.forEach((word, index) => {
    const wordWidthPx = captionWordWidthPx(word, fontSizePx);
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
