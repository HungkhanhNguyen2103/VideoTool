export type PauseSourceWord = { text: string; startSec: number; endSec: number };
export type PauseKind = 'sentence' | 'comma';

export type PauseTarget = {
  wordIndex: number;
  afterText: string;
  kind: PauseKind;
  durationSec: number;
  alignedEndSec: number;
  nextStartSec: number;
  searchStartSec: number;
  searchEndSec: number;
  searchMode: 'timed-gap' | 'aligned-boundary';
};

export type SkippedPause = {
  wordIndex: number;
  afterText: string;
  kind: PauseKind;
  durationSec: number;
  reason: 'final-word';
};

export type SkippedInsertionPause = PauseTarget & {
  reason: 'too-close-to-previous-cut';
  localRmsDbfs: number;
  searchWindowSec: [number, number];
};

export type PausePlan = { targets: PauseTarget[]; skipped: SkippedPause[] };

export type PausePlacement = PauseTarget & {
  cutSec: number;
  cutSample: number;
  outputStartSample: number;
  durationSamples: number;
  localRmsDbfs: number;
  localPeak: number;
  cutBeforeAlignedEnd: boolean;
  phonemeTailMayBeShortened: boolean;
};

export type PauseInsertionResult = {
  wav: Buffer;
  placements: PausePlacement[];
  skipped: Array<SkippedPause | SkippedInsertionPause | (PauseTarget & {
    reason: 'above-mid-vowel-threshold';
    localRmsDbfs: number;
    searchWindowSec: [number, number];
  })>;
  fadeMs: number;
};

type WavData = { dataOffset: number; dataSize: number; sampleRate: number; blockAlign: number };

/** Extend this list when common speech abbreviations are added to supported narration. */
const ABBREVIATIONS_WITH_PERIOD = new Set([
  'tp.', 'ts.', 'ths.', 'pgs.', 'gs.', 'v.v.', 'mr.', 'mrs.', 'ms.', 'dr.', 'prof.', 'etc.',
]);

function punctuationToken(text: string): string {
  return text.replace(/["'’”»）)\]}」』】]+$/u, '');
}

function parsePcm16MonoWav(wav: Buffer): WavData {
  if (wav.length < 44 || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') {
    throw new TypeError('Expected a RIFF/WAVE file.');
  }
  let format: { code: number; channels: number; sampleRate: number; bitsPerSample: number; blockAlign: number } | null = null;
  let dataOffset = -1;
  let dataSize = -1;
  for (let offset = 12; offset + 8 <= wav.length;) {
    const name = wav.toString('ascii', offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    const content = offset + 8;
    const end = content + size;
    if (end > wav.length) throw new TypeError('WAV chunk extends beyond the file.');
    if (name === 'fmt ') {
      if (size < 16) throw new TypeError('WAV format chunk is incomplete.');
      format = {
        code: wav.readUInt16LE(content),
        channels: wav.readUInt16LE(content + 2),
        sampleRate: wav.readUInt32LE(content + 4),
        blockAlign: wav.readUInt16LE(content + 12),
        bitsPerSample: wav.readUInt16LE(content + 14),
      };
    } else if (name === 'data') {
      dataOffset = content;
      dataSize = size;
      break;
    }
    offset = end + (size & 1);
  }
  if (!format || format.code !== 1 || format.channels !== 1 || format.bitsPerSample !== 16
    || format.sampleRate !== 48_000 || format.blockAlign !== 2) {
    throw new TypeError('Expected 48 kHz mono PCM16 WAV.');
  }
  if (dataOffset < 0 || dataSize < 0 || dataSize % format.blockAlign !== 0) {
    throw new TypeError('WAV data chunk is missing or malformed.');
  }
  return { dataOffset, dataSize, sampleRate: format.sampleRate, blockAlign: format.blockAlign };
}

export function buildPausePlan(
  words: ReadonlyArray<PauseSourceWord>,
  speed: number,
  sentencePauseSec = 0.35,
  commaPauseSec = 0.15,
): PausePlan {
  if (!Number.isFinite(speed) || speed < 0.8 || speed > 1.25) {
    throw new RangeError('Tempo must stay between 0.8 and 1.25.');
  }
  if (!Number.isFinite(sentencePauseSec) || sentencePauseSec < 0
    || !Number.isFinite(commaPauseSec) || commaPauseSec < 0) {
    throw new RangeError('Pause durations must be finite and non-negative.');
  }
  const targets: PauseTarget[] = [];
  const skipped: SkippedPause[] = [];
  let priorEnd = -1;
  words.forEach((word, index) => {
    if (!Number.isFinite(word.startSec) || !Number.isFinite(word.endSec) || word.startSec < 0
      || word.endSec < word.startSec || word.startSec < priorEnd) {
      throw new RangeError('Word times must be finite, non-negative, and ordered.');
    }
    priorEnd = word.endSec;
    const token = punctuationToken(word.text);
    if (ABBREVIATIONS_WITH_PERIOD.has(token.toLocaleLowerCase())) return;
    const kind: PauseKind | null = /[.!?…]$/u.test(token) ? 'sentence' : /,$/u.test(token) ? 'comma' : null;
    if (!kind) return;
    const durationSec = kind === 'sentence' ? sentencePauseSec : commaPauseSec;
    if (durationSec <= 0) return;
    if (index === words.length - 1) {
      skipped.push({ wordIndex: index, afterText: word.text, kind, durationSec, reason: 'final-word' });
      return;
    }
    const next = words[index + 1]!;
    const alignedEndSec = word.endSec / speed;
    const nextStartSec = next.startSec / speed;
    const searchMode = nextStartSec - alignedEndSec >= 0.02 ? 'timed-gap' : 'aligned-boundary';
    targets.push({
      wordIndex: index,
      afterText: word.text,
      kind,
      durationSec,
      alignedEndSec,
      nextStartSec,
      searchStartSec: searchMode === 'timed-gap' ? alignedEndSec : Math.max(0, alignedEndSec - 0.1),
      searchEndSec: searchMode === 'timed-gap' ? nextStartSec : alignedEndSec + 0.1,
      searchMode,
    });
  });
  return { targets, skipped };
}

function sampleArray(pcm: Buffer): Int16Array {
  const samples = new Int16Array(pcm.length / 2);
  for (let index = 0; index < samples.length; index += 1) samples[index] = pcm.readInt16LE(index * 2);
  return samples;
}

function rms(samples: Int16Array, start: number, end: number): { dbfs: number; peak: number } {
  let squares = 0;
  let peak = 0;
  for (let index = start; index < end; index += 1) {
    const sample = samples[index] ?? 0;
    squares += sample * sample;
    peak = Math.max(peak, Math.abs(sample));
  }
  const value = end > start ? Math.sqrt(squares / (end - start)) : 0;
  return { dbfs: value === 0 ? Number.NEGATIVE_INFINITY : 20 * Math.log10(value / 32768), peak };
}

function pcmBuffer(samples: Int16Array): Buffer {
  const output = Buffer.alloc(samples.length * 2);
  samples.forEach((sample, index) => output.writeInt16LE(sample, index * 2));
  return output;
}

export function insertFadedPausesIntoPcm16MonoWav(
  wav: Buffer,
  targets: ReadonlyArray<PauseTarget>,
  fadeMs = 10,
): PauseInsertionResult {
  const { dataOffset, dataSize, sampleRate, blockAlign } = parsePcm16MonoWav(wav);
  if (!Number.isFinite(fadeMs) || fadeMs < 5 || fadeMs > 10) throw new RangeError('Fade duration must be between 5 and 10 ms.');
  const source = sampleArray(wav.subarray(dataOffset, dataOffset + dataSize));
  const sampleCount = source.length;
  const fadeSamples = Math.round(sampleRate * fadeMs / 1000);
  const halfWindow = Math.round(sampleRate * 0.01);
  const stepSamples = Math.max(1, Math.round(sampleRate * 0.001));
  const selected: Array<{ target: PauseTarget; cutSample: number; localRmsDbfs: number; localPeak: number; durationSamples: number }> = [];
  const skipped: PauseInsertionResult['skipped'] = [];

  for (const target of targets) {
    if (!Number.isFinite(target.searchStartSec) || !Number.isFinite(target.searchEndSec)
      || target.searchStartSec < 0 || target.searchEndSec <= target.searchStartSec
      || !Number.isFinite(target.durationSec) || target.durationSec <= 0) {
      throw new RangeError('Pause target has invalid search bounds or duration.');
    }
    const rangeStart = Math.max(fadeSamples, Math.floor(target.searchStartSec * sampleRate));
    const rangeEnd = Math.min(sampleCount - fadeSamples, Math.ceil(target.searchEndSec * sampleRate));
    const firstWindow = Math.max(fadeSamples, rangeStart - halfWindow);
    const lastWindow = Math.min(sampleCount - fadeSamples - halfWindow * 2, rangeEnd - halfWindow);
    let bestStart = -1;
    let bestRms = Number.POSITIVE_INFINITY;
    let bestPeak = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let start = firstWindow; start <= lastWindow; start += stepSamples) {
      const measured = rms(source, start, start + halfWindow * 2);
      const distance = Math.abs(start + halfWindow - target.alignedEndSec * sampleRate);
      if (measured.dbfs < bestRms || (measured.dbfs === bestRms && distance < bestDistance)) {
        bestStart = start;
        bestRms = measured.dbfs;
        bestPeak = measured.peak;
        bestDistance = distance;
      }
    }
    if (bestStart < 0) {
      skipped.push({ ...target, reason: 'above-mid-vowel-threshold', localRmsDbfs: Number.POSITIVE_INFINITY, searchWindowSec: [target.searchStartSec, target.searchEndSec] });
      continue;
    }
    if (bestRms > -30) {
      skipped.push({ ...target, reason: 'above-mid-vowel-threshold', localRmsDbfs: Number(bestRms.toFixed(2)), searchWindowSec: [target.searchStartSec, target.searchEndSec] });
      continue;
    }
    selected.push({
      target,
      cutSample: bestStart + halfWindow,
      localRmsDbfs: bestRms,
      localPeak: bestPeak,
      durationSamples: Math.round(target.durationSec * sampleRate),
    });
  }

  selected.sort((left, right) => left.cutSample - right.cutSample);
  const spaced: typeof selected = [];
  for (const candidate of selected) {
    const previous = spaced.at(-1);
    if (previous && candidate.cutSample - previous.cutSample < fadeSamples * 2) {
      skipped.push({
        ...candidate.target,
        reason: 'too-close-to-previous-cut',
        localRmsDbfs: Number(candidate.localRmsDbfs.toFixed(2)),
        searchWindowSec: [candidate.target.searchStartSec, candidate.target.searchEndSec],
      });
    } else spaced.push(candidate);
  }
  selected.splice(0, selected.length, ...spaced);
  const faded = Int16Array.from(source);
  for (const { cutSample } of selected) {
    for (let offset = 0; offset < fadeSamples; offset += 1) {
      const fadeOut = (fadeSamples - offset - 1) / Math.max(1, fadeSamples - 1);
      const fadeIn = offset / Math.max(1, fadeSamples - 1);
      faded[cutSample - fadeSamples + offset] = Math.round(faded[cutSample - fadeSamples + offset]! * fadeOut);
      faded[cutSample + offset] = Math.round(faded[cutSample + offset]! * fadeIn);
    }
  }

  const chunks: Buffer[] = [];
  const placements: PausePlacement[] = [];
  let cursor = 0;
  let insertedSamples = 0;
  for (const insertion of selected) {
    chunks.push(pcmBuffer(faded.subarray(cursor, insertion.cutSample)));
    const outputStartSample = insertion.cutSample + insertedSamples;
    chunks.push(Buffer.alloc(insertion.durationSamples * blockAlign));
    placements.push({
      ...insertion.target,
      cutSec: insertion.cutSample / sampleRate,
      cutSample: insertion.cutSample,
      outputStartSample,
      durationSamples: insertion.durationSamples,
      localRmsDbfs: Number(insertion.localRmsDbfs.toFixed(2)),
      localPeak: insertion.localPeak,
      cutBeforeAlignedEnd: insertion.cutSample < insertion.target.alignedEndSec * sampleRate,
      phonemeTailMayBeShortened: insertion.target.searchMode === 'aligned-boundary',
    });
    cursor = insertion.cutSample;
    insertedSamples += insertion.durationSamples;
  }
  chunks.push(pcmBuffer(faded.subarray(cursor)));
  const newPcm = Buffer.concat(chunks);
  const header = Buffer.from(wav.subarray(0, dataOffset));
  header.writeUInt32LE(newPcm.length, dataOffset - 4);
  const output = Buffer.concat([header, newPcm, wav.subarray(dataOffset + dataSize)]);
  output.writeUInt32LE(output.length - 8, 4);
  return { wav: output, placements, skipped, fadeMs };
}

export function measurePauseBoundarySteps(wav: Buffer, placements: ReadonlyArray<PausePlacement>, fadeMs = 10) {
  const { dataOffset, dataSize, sampleRate } = parsePcm16MonoWav(wav);
  const samples = sampleArray(wav.subarray(dataOffset, dataOffset + dataSize));
  const fadeSamples = Math.round(sampleRate * fadeMs / 1000);
  return placements.map((placement) => {
    const start = placement.outputStartSample;
    const end = start + placement.durationSamples;
    if (start <= 0 || end >= samples.length) throw new RangeError('Pause placement is outside the mastered audio.');
    let maxStepWithinFadeWindows = 0;
    for (let index = Math.max(1, start - fadeSamples); index < Math.min(samples.length, end + fadeSamples); index += 1) {
      maxStepWithinFadeWindows = Math.max(maxStepWithinFadeWindows, Math.abs(samples[index]! - samples[index - 1]!));
    }
    return {
      afterText: placement.afterText,
      beforeInsertionStep: Math.abs(samples[start]! - samples[start - 1]!),
      afterInsertionStep: Math.abs(samples[end]! - samples[end - 1]!),
      maxStepWithinFadeWindows,
    };
  });
}
