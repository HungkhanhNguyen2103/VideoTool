export type PauseSourceWord = { text: string; endSec: number };

export type NarrationPrefix = { text: string; words: PauseSourceWord[] };

export type PauseInsertion = {
  atSec: number;
  durationSec: number;
  afterText: string;
};

export type SilenceEvent = { startSec: number; endSec: number; durationSec: number };

export function narrationPrefixForAudio(
  narration: string,
  words: ReadonlyArray<PauseSourceWord>,
  audioDurationSec: number,
): NarrationPrefix {
  if (!Number.isFinite(audioDurationSec) || audioDurationSec <= 0) {
    throw new RangeError('Audio duration must be finite and positive.');
  }
  const sourceTokens = [...narration.matchAll(/\S+/gu)];
  if (sourceTokens.length !== words.length || sourceTokens.some((token, index) => token[0] !== words[index]!.text)) {
    throw new TypeError('Source narration tokens must match the aligned words exactly.');
  }
  let includedCount = 0;
  for (const word of words) {
    if (!Number.isFinite(word.endSec) || word.endSec < 0) throw new RangeError('Word end times must be finite and non-negative.');
    if (word.endSec > audioDurationSec + 0.001) break;
    includedCount += 1;
  }
  let sentenceEndIndex = -1;
  for (let index = 0; index < includedCount; index += 1) {
    if (/[.!?…]$/u.test(words[index]!.text)) sentenceEndIndex = index;
  }
  if (sentenceEndIndex < 0) throw new RangeError('Audio does not contain a complete sentence.');
  const lastToken = sourceTokens[sentenceEndIndex]!;
  const endOffset = lastToken.index! + lastToken[0].length;
  return { text: narration.slice(0, endOffset), words: words.slice(0, sentenceEndIndex + 1) };
}

export function buildPauseInsertions(
  words: ReadonlyArray<PauseSourceWord>,
  speed: number,
  sentencePauseSec = 0.35,
  commaPauseSec = 0.15,
): PauseInsertion[] {
  if (!Number.isFinite(speed) || speed < 0.8 || speed > 1.25) {
    throw new RangeError('Tempo must stay between 0.8 and 1.25.');
  }
  if (!Number.isFinite(sentencePauseSec) || sentencePauseSec < 0
    || !Number.isFinite(commaPauseSec) || commaPauseSec < 0) {
    throw new RangeError('Pause durations must be finite and non-negative.');
  }

  let previousEndSec = -1;
  const insertions: PauseInsertion[] = [];
  for (const word of words) {
    if (!Number.isFinite(word.endSec) || word.endSec < 0 || word.endSec < previousEndSec) {
      throw new RangeError('Word end times must be finite, non-negative, and ordered.');
    }
    previousEndSec = word.endSec;
    const durationSec = /[.!?…]$/u.test(word.text)
      ? sentencePauseSec
      : /,$/u.test(word.text) ? commaPauseSec : 0;
    if (durationSec > 0) insertions.push({ atSec: word.endSec / speed, durationSec, afterText: word.text });
  }
  return insertions;
}

type Pcm16MonoWav = {
  dataOffset: number;
  dataSize: number;
  sampleRate: number;
  blockAlign: number;
};

function parsePcm16MonoWav(wav: Buffer): Pcm16MonoWav {
  if (wav.length < 44 || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') {
    throw new TypeError('Expected a RIFF/WAVE file.');
  }

  let format: { code: number; channels: number; sampleRate: number; bitsPerSample: number; blockAlign: number } | null = null;
  let dataOffset = -1;
  let dataSize = -1;
  for (let offset = 12; offset + 8 <= wav.length;) {
    const chunkName = wav.toString('ascii', offset, offset + 4);
    const chunkSize = wav.readUInt32LE(offset + 4);
    const chunkDataOffset = offset + 8;
    const chunkEnd = chunkDataOffset + chunkSize;
    if (chunkEnd > wav.length) throw new TypeError('WAV chunk extends beyond the file.');

    if (chunkName === 'fmt ') {
      if (chunkSize < 16) throw new TypeError('WAV format chunk is incomplete.');
      format = {
        code: wav.readUInt16LE(chunkDataOffset),
        channels: wav.readUInt16LE(chunkDataOffset + 2),
        sampleRate: wav.readUInt32LE(chunkDataOffset + 4),
        blockAlign: wav.readUInt16LE(chunkDataOffset + 12),
        bitsPerSample: wav.readUInt16LE(chunkDataOffset + 14),
      };
    } else if (chunkName === 'data') {
      dataOffset = chunkDataOffset;
      dataSize = chunkSize;
      break;
    }
    offset = chunkEnd + (chunkSize & 1);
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

export function insertSilenceIntoPcm16MonoWav(wav: Buffer, insertions: ReadonlyArray<Pick<PauseInsertion, 'atSec' | 'durationSec'>>): Buffer {
  const { dataOffset, dataSize, sampleRate, blockAlign } = parsePcm16MonoWav(wav);
  const sampleCount = dataSize / blockAlign;
  const endpointRoundingAllowance = Math.ceil(sampleRate * 0.02);
  const normalized = insertions.map((insertion) => {
    if (!Number.isFinite(insertion.atSec) || insertion.atSec < 0
      || !Number.isFinite(insertion.durationSec) || insertion.durationSec < 0) {
      throw new RangeError('Silence locations and durations must be finite and non-negative.');
    }
    const atSample = Math.round(insertion.atSec * sampleRate);
    const frameCount = Math.round(insertion.durationSec * sampleRate);
    if (atSample > sampleCount + endpointRoundingAllowance) throw new RangeError('Silence location is outside the WAV duration.');
    // Persisted word timings are rounded to centiseconds; tempo conversion can place the final boundary a few ms past PCM.
    return { atSample: Math.min(atSample, sampleCount), frameCount };
  }).filter((insertion) => insertion.frameCount > 0).sort((left, right) => left.atSample - right.atSample);

  const pcm = wav.subarray(dataOffset, dataOffset + dataSize);
  const chunks: Buffer[] = [];
  let cursorSample = 0;
  for (const insertion of normalized) {
    if (insertion.atSample < cursorSample) throw new RangeError('Silence locations must be ordered.');
    chunks.push(pcm.subarray(cursorSample * blockAlign, insertion.atSample * blockAlign));
    chunks.push(Buffer.alloc(insertion.frameCount * blockAlign));
    cursorSample = insertion.atSample;
  }
  chunks.push(pcm.subarray(cursorSample * blockAlign));
  const newPcm = Buffer.concat(chunks);
  const header = Buffer.from(wav.subarray(0, dataOffset));
  header.writeUInt32LE(newPcm.length, dataOffset - 4);
  const trailingChunks = wav.subarray(dataOffset + dataSize);
  const output = Buffer.concat([header, newPcm, trailingChunks]);
  output.writeUInt32LE(output.length - 8, 4);
  return output;
}

export function parseSilenceEvents(stderr: string): SilenceEvent[] {
  const events: SilenceEvent[] = [];
  let openStart: number | null = null;
  for (const line of stderr.split(/\r?\n/u)) {
    const startMatch = line.match(/silence_start:\s*(-?\d+(?:\.\d+)?)/u);
    if (startMatch) {
      openStart = Number(startMatch[1]);
      continue;
    }
    const endMatch = line.match(/silence_end:\s*(-?\d+(?:\.\d+)?)(?:\s+\|\s+silence_duration:\s*(-?\d+(?:\.\d+)?))?/u);
    if (endMatch && openStart !== null) {
      const endSec = Number(endMatch[1]);
      const durationSec = endMatch[2] === undefined ? endSec - openStart : Number(endMatch[2]);
      if (Number.isFinite(endSec) && Number.isFinite(durationSec) && endSec >= openStart && durationSec >= 0) {
        events.push({ startSec: openStart, endSec, durationSec });
      }
      openStart = null;
    }
  }
  return events;
}
