import { describe, expect, it } from 'vitest';
import { stickerItemKey, stickerRevealIsVisible } from '../style-spike/layers/StickerRow';
import { photoZoomScale } from '../style-spike/layers/PhotoArtwork';
import { mascotPoseAssetFile } from '../style-spike/layers/MascotPose';

describe('spike layer parameters', () => {
  it('uses explicit per-item reveal frames while preserving the existing no-token default', () => {
    const words = [{ text: '40', startSec: 1, endSec: 1.2 }];
    expect(stickerRevealIsVisible(5, 6, words, undefined, 30, 0)).toBe(false);
    expect(stickerRevealIsVisible(6, 6, words, undefined, 30, 0)).toBe(true);
    expect(stickerRevealIsVisible(0, undefined, words, undefined, 30, 0)).toBe(true);
    expect(stickerRevealIsVisible(0, undefined, words, '40', 30, 0)).toBe(false);
  });

  it('keeps React keys unique for duplicate sticker asset paths', () => {
    const item = { file: 'assets/stickers/pc.png', label: 'TEST', accent: '#ffd56b' };
    expect(stickerItemKey(item, 0)).not.toBe(stickerItemKey(item, 1));
  });

  it('keeps the spike photo zoom curve and scales it by a supplied scene duration', () => {
    expect(photoZoomScale(0, 90)).toBeCloseTo(1.035, 6);
    expect(photoZoomScale(45, 90)).toBeCloseTo(1.0625, 6);
    expect(photoZoomScale(90, 90)).toBeCloseTo(1.09, 6);
  });

  it('maps every approved mascot pose to its existing relative PNG filename', () => {
    expect(mascotPoseAssetFile('base')).toBe('assets/mascot/rua-so_base.png');
    expect(mascotPoseAssetFile('counting-money')).toBe('assets/mascot/rua-so_counting-money.png');
    expect(mascotPoseAssetFile('pointing')).toBe('assets/mascot/rua-so_pointing.png');
  });
});
