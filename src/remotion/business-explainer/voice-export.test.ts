import { describe, expect, it } from 'vitest';
import { buildVoiceExportArtifact, VoiceExportRefusalError } from './voice-export';

const SAMPLE_RATE = 48_000;
const TEST_NARRATION_HASHES: Record<string, string> = {
  'Narration one.': 'fnv1a64:ec091b28b5facc55',
  'Narration two.': 'fnv1a64:bc169d0b77a7a647',
  'Narration three.': 'fnv1a64:75e607c3f870e405',
};

function makeWav(frameCount: number, sampleValue: number, options: { sampleRate?: number; channels?: number } = {}): Buffer {
  const sampleRate = options.sampleRate ?? SAMPLE_RATE;
  const channels = options.channels ?? 1;
  const bytesPerSample = 2;
  const blockAlign = channels * bytesPerSample;
  const data = Buffer.alloc(frameCount * blockAlign);
  for (let offset = 0; offset < data.length; offset += bytesPerSample) data.writeInt16LE(sampleValue, offset);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * blockAlign, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

function insertWavChunk(wav: Buffer, chunkId: string, payload: Buffer): Buffer {
  const chunk = Buffer.alloc(8 + payload.length + payload.length % 2);
  chunk.write(chunkId, 0, 'ascii');
  chunk.writeUInt32LE(payload.length, 4);
  payload.copy(chunk, 8);
  const result = Buffer.concat([wav.subarray(0, 36), chunk, wav.subarray(36)]);
  result.writeUInt32LE(result.length - 8, 4);
  return result;
}

function scene(id: string, narration: string, audioFileId: string | null, frames: number, sampleValue: number, words: Array<{ text: string; startSec: number; endSec: number }> | null) {
  return {
    id,
    narration,
    active: true,
    audioFileId,
    voiceoverInput: audioFileId ? {
      voice: 'Test voice', speed: 1, sentencePauseSec: 0, commaPauseSec: 0,
      narrationHash: TEST_NARRATION_HASHES[narration] ?? 'fnv1a64:unmatched-test-data',
    } : null,
    wordTimings: audioFileId ? { audioFileId, words } : null,
    frames,
    sampleValue,
  };
}

function fixture() {
  // Synthetic TEST DATA: the frame counts and timing values below are hand-computed.
  const scenes = [
    scene('s1', 'Narration one.', 'audio-1', 48_000, 100, [{ text: 'one', startSec: 0.1, endSec: 0.2 }]),
    scene('s2', 'Narration two.', 'audio-2', 96_000, 200, [{ text: 'two', startSec: 0.25, endSec: 0.4 }]),
    scene('s3', 'Narration three.', 'audio-3', 24_000, -50, [{ text: 'three', startSec: 0.2, endSec: 0.35 }]),
  ];
  const project = {
    id: 'test-project', voiceoverVoice: 'Test voice', voiceSpeed: 1,
    sentencePauseSec: 0, commaPauseSec: 0, scenes,
  };
  const files = scenes.map((item, index) => ({
    id: item.audioFileId!, projectId: project.id, purpose: 'voiceover', mimeType: 'audio/wav', storedPath: `audio-${index + 1}.wav`,
  }));
  const audioByFileId = new Map(scenes.map((item) => [item.audioFileId!, makeWav(item.frames, item.sampleValue)]));
  return { project, files, audioByFileId, scenes };
}

describe('buildVoiceExportArtifact', () => {
  it('concatenates synthetic three-scene PCM and shifts timings by exact sample offsets', () => {
    const { project, files, audioByFileId } = fixture();
    const artifact = buildVoiceExportArtifact(project, files, audioByFileId);

    expect(artifact.summary).toMatchObject({
      totalSampleCount: 168_000,
      totalDurationSec: 3.5,
      activeSceneCount: 3,
      wordCount: 3,
      largestSeamStepPcm: 250,
      largestSeamStepFullScale: 250 / 32_768,
    });
    expect(artifact.wordTimings).toEqual({
      wordTimings: [
        { text: 'one', startSec: 0.1, endSec: 0.2 },
        { text: 'two', startSec: 1.25, endSec: 1.4 },
        { text: 'three', startSec: 3.2, endSec: 3.35 },
      ],
      voiceoverDurationSec: 3.5,
    });
    expect(artifact.sceneOffsets.scenes.map((item: { sceneId: string; offsetSampleCount: number | null; offsetSec: number | null; sampleCount: number | null }) => ({
      sceneId: item.sceneId, offsetSampleCount: item.offsetSampleCount, offsetSec: item.offsetSec, sampleCount: item.sampleCount,
    }))).toEqual([
      { sceneId: 's1', offsetSampleCount: 0, offsetSec: 0, sampleCount: 48_000 },
      { sceneId: 's2', offsetSampleCount: 48_000, offsetSec: 1, sampleCount: 96_000 },
      { sceneId: 's3', offsetSampleCount: 144_000, offsetSec: 3, sampleCount: 24_000 },
    ]);
    expect(artifact.sceneOffsets.seams).toEqual([
      { fromSceneId: 's1', toSceneId: 's2', boundarySampleJumpPcm: 100, stepFullScale: 100 / 32_768 },
      { fromSceneId: 's2', toSceneId: 's3', boundarySampleJumpPcm: 250, stepFullScale: 250 / 32_768 },
    ]);
    expect(artifact.sceneOffsets.largestTimingOvershootSec).toBe(0);
    expect(artifact.voiceoverWav.readUInt32LE(24)).toBe(SAMPLE_RATE);
    expect(artifact.voiceoverWav.readUInt16LE(22)).toBe(1);
    expect(artifact.voiceoverWav.readUInt32LE(40)).toBe(168_000 * 2);
    expect(artifact.voiceoverWav.readInt16LE(44)).toBe(100);
    expect(artifact.voiceoverWav.readInt16LE(44 + 48_000 * 2)).toBe(200);
    expect(artifact.voiceoverWav.readInt16LE(44 + 144_000 * 2)).toBe(-50);
  });

  it('records inactive scene ids without assigning them audio offsets', () => {
    const { project, files, audioByFileId } = fixture();
    project.scenes[1]!.active = false;
    project.scenes[1]!.audioFileId = null;
    project.scenes[1]!.voiceoverInput = null;
    project.scenes[1]!.wordTimings = null;
    files.splice(1, 1);
    audioByFileId.delete('audio-2');

    const artifact = buildVoiceExportArtifact(project, files, audioByFileId);

    expect(artifact.sceneOffsets.scenes[1]).toMatchObject({
      sceneId: 's2', active: false, skipped: true, offsetSampleCount: null, offsetSec: null,
    });
    expect(artifact.summary).toMatchObject({ totalSampleCount: 72_000, activeSceneCount: 2, wordCount: 2 });
  });

  it('refuses an active empty-narration scene without voice and names the scene', () => {
    const { project, files, audioByFileId } = fixture();
    project.scenes[1] = scene('empty-scene', '', null, 0, 0, null);
    files.splice(1, 1);
    audioByFileId.delete('audio-2');

    expect(() => buildVoiceExportArtifact(project, files, audioByFileId)).toThrow(/empty-scene.*empty narration.*no voice/i);
  });

  it('refuses a project with no active scenes', () => {
    const { project, files, audioByFileId } = fixture();
    project.scenes.forEach((item) => { item.active = false; });

    expect(() => buildVoiceExportArtifact(project, files, audioByFileId)).toThrow(/no active scenes/i);
  });

  it('refuses voiceovers made stale by a project pause change', () => {
    const { project, files, audioByFileId } = fixture();
    project.sentencePauseSec = 0.15;

    expect(() => buildVoiceExportArtifact(project, files, audioByFileId)).toThrow(/s1 voiceover is stale/i);
  });

  it('counts PCM samples correctly with a LIST chunk and an odd-sized padded chunk', () => {
    const { project, files, audioByFileId } = fixture();
    const expected = buildVoiceExportArtifact(project, files, audioByFileId).summary.totalSampleCount;
    const original = audioByFileId.get('audio-2')! as Buffer;

    audioByFileId.set('audio-2', insertWavChunk(original, 'LIST', Buffer.from('INFO')));
    const withList = buildVoiceExportArtifact(project, files, audioByFileId);
    audioByFileId.set('audio-2', insertWavChunk(original, 'JUNK', Buffer.from([1, 2, 3])));
    const withOddChunk = buildVoiceExportArtifact(project, files, audioByFileId);

    expect(withList.summary.totalSampleCount).toBe(expected);
    expect(withOddChunk.summary.totalSampleCount).toBe(expected);
    expect(withList.sceneOffsets.scenes[1]!.sampleCount).toBe(96_000);
    expect(withOddChunk.sceneOffsets.scenes[1]!.sampleCount).toBe(96_000);
  });

  it.each([
    ['missing voice', (data: ReturnType<typeof fixture>) => { data.project.scenes[1]!.audioFileId = null; }],
    ['stale voice input', (data: ReturnType<typeof fixture>) => { data.project.scenes[1]!.voiceoverInput!.voice = 'Other voice'; }],
    ['wrong project file owner', (data: ReturnType<typeof fixture>) => { data.files[1]!.projectId = 'another-project'; }],
    ['wrong file purpose', (data: ReturnType<typeof fixture>) => { data.files[1]!.purpose = 'sfx'; }],
    ['missing timings', (data: ReturnType<typeof fixture>) => { data.project.scenes[1]!.wordTimings = null; }],
    ['stale timing audio id', (data: ReturnType<typeof fixture>) => { data.project.scenes[1]!.wordTimings!.audioFileId = 'old-audio'; }],
    ['empty timings', (data: ReturnType<typeof fixture>) => { data.project.scenes[1]!.wordTimings!.words = []; }],
    ['decreasing timing', (data: ReturnType<typeof fixture>) => { data.project.scenes[1]!.wordTimings!.words = [
      { text: 'later', startSec: 0.3, endSec: 0.4 }, { text: 'earlier', startSec: 0.2, endSec: 0.25 },
    ]; }],
    ['timing overshoot beyond tolerance', (data: ReturnType<typeof fixture>) => {
      const words = data.project.scenes[1]!.wordTimings!.words;
      if (!words) throw new Error('Fixture timings are missing.');
      words[0]!.endSec = 2.051;
    }],
    ['corrupt WAV', (data: ReturnType<typeof fixture>) => { data.audioByFileId.set('audio-2', Buffer.from('not wav')); }],
    ['wrong sample rate', (data: ReturnType<typeof fixture>) => { data.audioByFileId.set('audio-2', makeWav(10, 0, { sampleRate: 44_100 })); }],
    ['wrong channel count', (data: ReturnType<typeof fixture>) => { data.audioByFileId.set('audio-2', makeWav(10, 0, { channels: 2 })); }],
    ['WAVE_FORMAT_EXTENSIBLE', (data: ReturnType<typeof fixture>) => {
      const wav = data.audioByFileId.get('audio-2')! as Buffer;
      wav.writeUInt16LE(0xfffe, 20);
    }],
  ])('refuses %s', (_label, mutate) => {
    const data = fixture();
    mutate(data);
    expect(() => buildVoiceExportArtifact(data.project, data.files, data.audioByFileId)).toThrow(VoiceExportRefusalError);
  });

  it('keeps a permitted timing overshoot unchanged and reports its maximum', () => {
    const { project, files, audioByFileId } = fixture();
    const words = project.scenes[1]!.wordTimings!.words;
    if (!words) throw new Error('Fixture timings are missing.');
    words[0]!.endSec = 2.04;

    const artifact = buildVoiceExportArtifact(project, files, audioByFileId);

    expect(artifact.wordTimings.wordTimings[1]!.endSec).toBe(3.04);
    expect(artifact.sceneOffsets.largestTimingOvershootSec).toBeCloseTo(0.04, 10);
  });

  it('names both scenes when global word timings decrease across their seam', () => {
    const { project, files, audioByFileId } = fixture();
    const previousWords = project.scenes[1]!.wordTimings!.words;
    const nextWords = project.scenes[2]!.wordTimings!.words;
    if (!previousWords || !nextWords) throw new Error('Fixture timings are missing.');
    previousWords[0]!.startSec = 2.04;
    previousWords[0]!.endSec = 2.04;
    nextWords[0]!.startSec = 0;
    nextWords[0]!.endSec = 0.1;

    expect(() => buildVoiceExportArtifact(project, files, audioByFileId)).toThrow(/s2.*s3/i);
  });
});
