export const FOCUS_TAG_TOP_PX = 440;
export const FOCUS_CARD_TOP_PX = 576;
export const FOCUS_TAG_WIDTH_RATIO = 0.52;
export const FOCUS_TAG_BASE_FONT_SIZE_PX = 44;
export const FOCUS_TAG_BASE_LETTER_SPACING_PX = 1.375;
export const FOCUS_TAG_LINE_HEIGHT = 1.2;
export const FOCUS_TAG_MARGIN_BOTTOM_PX = 12;
export const BUSINESS_EXPLAINER_WIDTH_PX = 1920;

export type FocusTagStyle = {
  fontSize: number;
  letterSpacing: number;
  marginBottom: number;
};

/**
 * Fit each tag to the one-line area. Widths are measured at the base font
 * size and include letter spacing, so the same scale factor fits both.
 */
export function getFocusTagLayout(measuredTagWidthsAtBase: ReadonlyArray<number>) {
  const availableWidth = BUSINESS_EXPLAINER_WIDTH_PX * FOCUS_TAG_WIDTH_RATIO;
  const tagStyles: FocusTagStyle[] = measuredTagWidthsAtBase.map((measuredWidth) => {
    const fitScale = measuredWidth > 0 ? Math.min(1, availableWidth / measuredWidth) : 1;
    return {
      fontSize: FOCUS_TAG_BASE_FONT_SIZE_PX * fitScale,
      letterSpacing: FOCUS_TAG_BASE_LETTER_SPACING_PX * fitScale,
      marginBottom: FOCUS_TAG_MARGIN_BOTTOM_PX,
    };
  });
  const stackBottom = FOCUS_TAG_TOP_PX + tagStyles.reduce(
    (height, style) => height + style.fontSize * FOCUS_TAG_LINE_HEIGHT + style.marginBottom,
    0,
  );

  return { tagStyles, stackBottom, cardTop: FOCUS_CARD_TOP_PX };
}
