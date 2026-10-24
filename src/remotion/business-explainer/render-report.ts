import type { CueReportEntry } from './validation';

export type FfprobeSummary = {
  videoCodec: string | null;
  audioCodec: string | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  videoDurationSec: number | null;
  audioDurationSec: number | null;
  containerDurationSec?: number | null;
};

export type RenderReportInput = {
  title: string;
  outputPath: string;
  durationSec: number;
  cues: ReadonlyArray<CueReportEntry>;
  wallClockMs: number;
  renderWallMs: number;
  peakNodeRssBytes: number;
  peakSystemUsedBytes: number;
  ffprobe: FfprobeSummary;
};

export function buildRenderReport(input: RenderReportInput) {
  if (!Number.isFinite(input.durationSec) || input.durationSec <= 0) {
    throw new RangeError('Render report duration must be finite and positive.');
  }
  const visualEvents = [
    { timeSec: 0, id: 'render.start' },
    ...input.cues
      .filter((cue) => Number.isFinite(cue.appearSec) && cue.appearSec > 0 && cue.appearSec < input.durationSec)
      .map((cue) => ({ timeSec: cue.appearSec, id: cue.elementId })),
    { timeSec: input.durationSec, id: 'render.end' },
  ].sort((left, right) => left.timeSec - right.timeSec);

  let longestNoChangeStretch = { fromSec: 0, toSec: 0, durationSec: 0 };
  for (let index = 1; index < visualEvents.length; index += 1) {
    const fromSec = visualEvents[index - 1]!.timeSec;
    const toSec = visualEvents[index]!.timeSec;
    const durationSec = Number((toSec - fromSec).toFixed(3));
    if (durationSec > longestNoChangeStretch.durationSec) longestNoChangeStretch = { fromSec, toSec, durationSec };
  }

  return {
    schemaVersion: 1,
    title: input.title,
    outputPath: input.outputPath,
    durationSec: input.durationSec,
    wallClockMs: input.wallClockMs,
    renderWallMs: input.renderWallMs,
    peakNodeRssBytes: input.peakNodeRssBytes,
    peakSystemUsedBytes: input.peakSystemUsedBytes,
    cues: input.cues.map((cue) => ({
      elementId: cue.elementId,
      word: cue.word,
      matchedWord: cue.matchedWord ?? null,
      occurrence: cue.occurrence,
      wordStartSec: cue.wordStartSec,
      appearSec: cue.appearSec,
      offsetSec: cue.offsetSec,
      inWindow: cue.inWindow,
      ...(cue.warning ? { warning: cue.warning } : {}),
    })),
    warnings: input.cues.flatMap((cue) => cue.warning ? [{ elementId: cue.elementId, message: cue.warning }] : []),
    longestNoChangeStretch,
    visualChangeDefinition: 'Scene starts and explicit element cue appearances are treated as changes; word captions are excluded because they change on each aligned word.',
    ffprobe: input.ffprobe,
  };
}
