import { describe, expect, it } from 'vitest';
import {
  BUSINESS_EXPLAINER_WIDTH_PX,
  FOCUS_CARD_TOP_PX,
  FOCUS_TAG_BASE_FONT_SIZE_PX,
  FOCUS_TAG_BASE_LETTER_SPACING_PX,
  FOCUS_TAG_WIDTH_RATIO,
  getFocusTagLayout,
} from './focus-layout';

describe('focus tag layout', () => {
  it('keeps two maximum-width tags above the card at 1920px and a 360px downscale', () => {
    const maximumCodePoints = 32;
    const widestPossibleTagAtBase = maximumCodePoints * FOCUS_TAG_BASE_FONT_SIZE_PX
      + (maximumCodePoints - 1) * FOCUS_TAG_BASE_LETTER_SPACING_PX;
    const layout = getFocusTagLayout([widestPossibleTagAtBase, widestPossibleTagAtBase]);
    const availableWidth = BUSINESS_EXPLAINER_WIDTH_PX * FOCUS_TAG_WIDTH_RATIO;

    for (const scale of [1, 360 / BUSINESS_EXPLAINER_WIDTH_PX]) {
      const scaledStackBottom = layout.stackBottom * scale;
      const scaledCardTop = FOCUS_CARD_TOP_PX * scale;
      expect(scaledStackBottom).toBeLessThan(scaledCardTop);
      expect(layout.tagStyles).toHaveLength(2);
      for (const tagStyle of layout.tagStyles) {
        const fittedTextWidth = widestPossibleTagAtBase * (tagStyle.fontSize / FOCUS_TAG_BASE_FONT_SIZE_PX) * scale;
        expect(fittedTextWidth).toBeLessThanOrEqual(availableWidth * scale);
      }
    }
  });
});
