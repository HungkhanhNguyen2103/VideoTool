import { describe, expect, it } from 'vitest';
import { buildRenderReport } from './render-report';

describe('buildRenderReport', () => {
  it('records cue timing fields and the longest gap between visual cue events', () => {
    const report = buildRenderReport({
      title: 'Test data',
      outputPath: 'render/business-explainer.mp4',
      durationSec: 10,
      cues: [
        { elementId: 's1.start', word: null, occurrence: null, wordStartSec: null, appearSec: 0, offsetSec: null, inWindow: null, startFrame: 0 },
        { elementId: 's1.items.0.label', word: '18', matchedWord: '1,8', warning: 'Cue "18" matched aligned token "1,8" after punctuation normalization.', occurrence: 1, wordStartSec: 1.3, appearSec: 1.1, offsetSec: -0.2, inWindow: true, startFrame: 33 },
        { elementId: 's2.start', word: 'Nếu', occurrence: 1, wordStartSec: 4.9, appearSec: 4.7, offsetSec: -0.2, inWindow: true, startFrame: 141 },
        { elementId: 's2.chips.0', word: '35%', occurrence: 1, wordStartSec: 7.4, appearSec: 7.2, offsetSec: -0.2, inWindow: true, startFrame: 216 },
      ],
      wallClockMs: 1200,
      renderWallMs: 900,
      peakNodeRssBytes: 1024 * 1024 * 100,
      peakSystemUsedBytes: 1024 * 1024 * 8000,
      ffprobe: { videoCodec: 'h264', audioCodec: 'aac', width: 1920, height: 1080, fps: 30, videoDurationSec: 10, audioDurationSec: 10 },
    });

    expect(report.cues[1]).toMatchObject({
      elementId: 's1.items.0.label', word: '18', matchedWord: '1,8', occurrence: 1,
      wordStartSec: 1.3, appearSec: 1.1, offsetSec: -0.2, inWindow: true,
    });
    expect(report.warnings).toEqual([{
      elementId: 's1.items.0.label',
      message: 'Cue "18" matched aligned token "1,8" after punctuation normalization.',
    }]);
    expect(report.longestNoChangeStretch).toEqual({ fromSec: 1.1, toSec: 4.7, durationSec: 3.6 });
    expect(report).toMatchObject({
      wallClockMs: 1200,
      renderWallMs: 900,
      peakNodeRssBytes: 104857600,
      peakSystemUsedBytes: 8388608000,
      ffprobe: { videoCodec: 'h264', audioCodec: 'aac', width: 1920, height: 1080, fps: 30 },
    });
  });
});
