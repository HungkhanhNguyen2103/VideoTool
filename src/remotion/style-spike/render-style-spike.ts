import { copyFile, mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';
import { SCENE_FRAMES, STYLE_SPIKE_DURATION_FRAMES } from './data/scene-plan';

const outputDir = path.resolve(process.env.STYLE_SPIKE_OUTPUT_DIR ?? 'data/files/.verification/phase-1b');
const outputLocation = path.join(outputDir, process.env.STYLE_SPIKE_FILE_NAME ?? 'style-spike.mp4');
const PUBLIC_ASSETS = [
  'assets/audio/voiceover-v2.wav',
  'assets/fonts/BeVietnamPro-Bold.ttf',
  'assets/photos/photo_candidate-c_gaming-cafe.png',
  'assets/mascot/rua-so_pointing.png',
  'assets/mascot/rua-so_thinking.png',
  'assets/mascot/rua-so_idea.png',
  'assets/stickers/sticker_gaming-pc.png',
  'assets/stickers/sticker_hourglass.png',
  'assets/stickers/sticker_money-bag.png',
  'assets/stickers/sticker_price-tag.png',
] as const;
const boundaryFrames = SCENE_FRAMES.map((scene) => scene.endFrame);
const boundaryTimes: Array<number | null> = boundaryFrames.map(() => null);
let peakProcessRssBytes = process.memoryUsage().rss;
let peakSystemUsedBytes = os.totalmem() - os.freemem();
let temporaryRoot: string | undefined;

function recordMemory(): void {
  peakProcessRssBytes = Math.max(peakProcessRssBytes, process.memoryUsage().rss);
  peakSystemUsedBytes = Math.max(peakSystemUsedBytes, os.totalmem() - os.freemem());
}

try {
  temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'video-tool-style-spike-'));
  const bundleDir = path.join(temporaryRoot, 'bundle');
  const publicDir = path.join(temporaryRoot, 'public');
  const assetRoot = path.resolve('src/remotion/style-spike');
  await mkdir(outputDir, { recursive: true });
  for (const asset of PUBLIC_ASSETS) {
    const destination = path.join(publicDir, asset);
    await mkdir(path.dirname(destination), { recursive: true });
    await copyFile(path.join(assetRoot, asset), destination);
  }
  const serveUrl = await bundle({
    entryPoint: path.resolve('src/remotion/style-spike/index.tsx'),
    outDir: bundleDir,
    publicDir,
    rootDir: process.cwd(),
  });
  const composition = await selectComposition({ serveUrl, id: 'StyleSpike', logLevel: 'error' });
  const renderStart = performance.now();
  const memorySampler = setInterval(recordMemory, 500);
  try {
    await renderMedia({
      serveUrl,
      composition,
      codec: 'h264',
      audioCodec: 'aac',
      audioBitrate: '192k',
      crf: 22,
      concurrency: 1,
      outputLocation,
      onProgress: ({ renderedFrames }) => {
        recordMemory();
        const now = performance.now();
        boundaryFrames.forEach((boundary, index) => {
          if (boundaryTimes[index] === null && renderedFrames >= boundary) boundaryTimes[index] = now - renderStart;
        });
      },
    });
  } finally {
    clearInterval(memorySampler);
  }
  recordMemory();
  const renderWallMs = performance.now() - renderStart;
  const file = await stat(outputLocation);
  const scenes = SCENE_FRAMES.map((scene, index) => {
    const startMs = index === 0 ? 0 : boundaryTimes[index - 1];
    const endMs = boundaryTimes[index];
    return {
      id: scene.id,
      frameRange: `[${scene.startFrame}, ${scene.endFrame})`,
      wallMsFromProgressBoundaryCallbacks: startMs == null || endMs == null ? null : Math.round(endMs - startMs),
    };
  });
  console.log(JSON.stringify({
    outputLocation,
    outputSizeBytes: file.size,
    frameCount: STYLE_SPIKE_DURATION_FRAMES,
    scenes,
    renderWallMs: Math.round(renderWallMs),
    peakNodeRssMb: Math.round(peakProcessRssBytes / 1024 / 1024),
    peakSystemUsedMb: Math.round(peakSystemUsedBytes / 1024 / 1024),
    measurementNote: 'Per-scene values use the first Remotion onProgress callback at or beyond each scene end frame; total wall time uses performance.now(). Peak RSS is this Node renderer process; system used memory is totalmem minus freemem sampled every 500ms.',
  }, null, 2));
} finally {
  if (temporaryRoot) await rm(temporaryRoot, { recursive: true, force: true });
}
