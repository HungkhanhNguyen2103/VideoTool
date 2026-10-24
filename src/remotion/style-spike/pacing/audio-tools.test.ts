import { describe, expect, it } from 'vitest';
import { buildPauseInsertions, insertSilenceIntoPcm16MonoWav, narrationPrefixForAudio, parseSilenceEvents } from './audio-tools';

function pcm16MonoWav(samples: number[], sampleRate = 48_000): Buffer {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((sample, index) => data.writeInt16LE(sample, index * 2));
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

describe('pacing audio tools', () => {
  it('preserves the exact source text and cuts only after the last complete timed sentence', () => {
    const result = narrationPrefixForAudio('First.  Second sentence. Third.', [
      { text: 'First.', endSec: 0.2 },
      { text: 'Second', endSec: 0.4 },
      { text: 'sentence.', endSec: 0.6 },
      { text: 'Third.', endSec: 0.8 },
    ], 0.5);

    expect(result.text).toBe('First.');
    expect(result.words.map((word) => word.text)).toEqual(['First.']);
  });

  it('schedules sentence and comma pauses after scaled word ends', () => {
    const pauses = buildPauseInsertions([
      { text: 'vốn.', endSec: 1.2 },
      { text: 'máy,', endSec: 2 },
      { text: 'khách?', endSec: 3 },
    ], 0.9);

    expect(pauses).toEqual([
      { atSec: 1.2 / 0.9, durationSec: 0.35, afterText: 'vốn.' },
      { atSec: 2 / 0.9, durationSec: 0.15, afterText: 'máy,' },
      { atSec: 3 / 0.9, durationSec: 0.35, afterText: 'khách?' },
    ]);
  });

  it('rejects tempo values outside the approved range', () => {
    expect(() => buildPauseInsertions([], 0.79)).toThrow(RangeError);
    expect(() => buildPauseInsertions([], 1.26)).toThrow(RangeError);
  });

  it('inserts zero PCM samples without dropping or changing speech samples', () => {
    const input = pcm16MonoWav([1000, 2000, 3000, 4000]);
    const output = insertSilenceIntoPcm16MonoWav(input, [{ atSec: 2 / 48_000, durationSec: 2 / 48_000 }]);
    const samples = Array.from({ length: 6 }, (_, index) => output.readInt16LE(44 + index * 2));

    expect(samples).toEqual([1000, 2000, 0, 0, 3000, 4000]);
    expect(output.readUInt32LE(4)).toBe(output.length - 8);
    expect(output.readUInt32LE(40)).toBe(12);
  });

  it('clamps a pause to the WAV endpoint when rounded word timing is slightly beyond the samples', () => {
    const input = pcm16MonoWav(Array.from({ length: 48_000 }, () => 1000));
    const output = insertSilenceIntoPcm16MonoWav(input, [{ atSec: 1.014, durationSec: 1 / 48_000 }]);

    expect(output.readUInt32LE(40)).toBe(input.readUInt32LE(40) + 2);
    expect(output.readInt16LE(44 + 48_000 * 2)).toBe(0);
  });

  it('rejects WAVs that are not 48 kHz mono PCM16', () => {
    expect(() => insertSilenceIntoPcm16MonoWav(pcm16MonoWav([1000], 24_000), [])).toThrow(/48 kHz mono PCM16/u);
  });

  it('parses completed FFmpeg silence intervals and summarizes their lengths', () => {
    const events = parseSilenceEvents([
      '[silencedetect] silence_start: 1.250',
      '[silencedetect] silence_end: 1.600 | silence_duration: 0.350',
      '[silencedetect] silence_start: 3.000',
      '[silencedetect] silence_end: 3.200 | silence_duration: 0.200',
    ].join('\n'));

    expect(events).toEqual([
      { startSec: 1.25, endSec: 1.6, durationSec: 0.35 },
      { startSec: 3, endSec: 3.2, durationSec: 0.2 },
    ]);
  });
});
