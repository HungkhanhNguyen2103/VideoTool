export const STYLE_SPIKE_FPS = 30;
export const STYLE_SPIKE_WIDTH = 1920;
export const STYLE_SPIKE_HEIGHT = 1080;

export const SCENE_INTERVALS = [
  { id: 'stickers', startSec: 0, endSec: 7.04 },
  { id: 'photo', startSec: 7.04, endSec: 19.48 },
  { id: 'number-test-data', startSec: 19.48, endSec: 23.32 },
  { id: 'caption-focus', startSec: 23.32, endSec: 34.86 },
] as const;

export function secondsToFrame(seconds: number): number {
  return Math.round(seconds * STYLE_SPIKE_FPS);
}

export const SCENE_FRAMES = SCENE_INTERVALS.map((scene) => ({
  ...scene,
  startFrame: secondsToFrame(scene.startSec),
  endFrame: secondsToFrame(scene.endSec),
}));

export const STYLE_SPIKE_DURATION_FRAMES = secondsToFrame(SCENE_INTERVALS.at(-1)!.endSec);
