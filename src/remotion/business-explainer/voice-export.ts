import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isVoiceoverFresh } from '../../contracts/voiceover';

export const VOICE_SAMPLE_RATE_HZ = 48_000;
export const MAX_TIMING_OVERSHOOT_SEC = 0.05;

type RecordValue = Record<string, unknown>;
type VoiceoverInput = {
  voice: string;
  speed: number;
  sentencePauseSec?: number;
  commaPauseSec?: number;
  narrationHash?: string;
};
type SceneInput = {
  id: string;
  narration: string;
  active: boolean;
  audioFileId: string | null;
  voiceoverInput: VoiceoverInput | null;
  wordTimings: { audioFileId: string; words: TimedWordInput[] } | null;
};
type ProjectInput = {
  id: string;
  voiceoverVoice: string;
  voiceSpeed: number;
  sentencePauseSec: number;
  commaPauseSec: number;
  scenes: SceneInput[];
};
type TimedWordInput = { text: string; startSec: number; endSec: number };
type ProjectFile = { id: string; projectId: string; purpose: string; mimeType: string; storedPath: string };
type ParsedWav = { pcmData: Buffer; sampleCount: number; firstSample: number; lastSample: number };

export class VoiceExportRefusalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VoiceExportRefusalError';
  }
}

export type VoiceExportSummary = {
  totalSampleCount: number;
  totalDurationSec: number;
  activeSceneCount: number;
  wordCount: number;
  largestSeamStepPcm: number;
  largestSeamStepFullScale: number;
  largestSeam: { fromSceneId: string; toSceneId: string } | null;
  largestTimingOvershootSec: number;
};

export type VoiceExportArtifact = {
  voiceoverWav: Buffer;
  wordTimings: { wordTimings: TimedWordInput[]; voiceoverDurationSec: number };
  sceneOffsets: {
    schemaVersion: 1;
    sampleRateHz: number;
    totalSampleCount: number;
    totalDurationSec: number;
    largestTimingOvershootSec: number;
    scenes: Array<{
      sceneId: string;
      active: boolean;
      skipped: boolean;
      offsetSampleCount: number | null;
      offsetSec: number | null;
      durationSec: number | null;
      sampleCount: number | null;
      wordCount: number;
      largestTimingOvershootSec: number;
    }>;
    seams: Array<{
      fromSceneId: string;
      toSceneId: string;
      boundarySampleJumpPcm: number;
      stepFullScale: number;
    }>;
  };
  summary: VoiceExportSummary;
};

export type VoiceExportSource = { sceneId: string; fileId: string; storedPath: string };

function isRecord(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function refusal(message: string): never {
  throw new VoiceExportRefusalError(message);
}

function parseVoiceoverInput(value: unknown, sceneId: string): VoiceoverInput | null {
  if (value === null || value === undefined) return null;
  if (!isRecord(value)
    || typeof value.voice !== 'string'
    || typeof value.speed !== 'number'
    || !Number.isFinite(value.speed)
    || (value.sentencePauseSec !== undefined && (typeof value.sentencePauseSec !== 'number' || !Number.isFinite(value.sentencePauseSec)))
    || (value.commaPauseSec !== undefined && (typeof value.commaPauseSec !== 'number' || !Number.isFinite(value.commaPauseSec)))
    || (value.narrationHash !== undefined && typeof value.narrationHash !== 'string')) {
    refusal(`Scene ${sceneId} has invalid voiceover input metadata.`);
  }
  return {
    voice: value.voice,
    speed: value.speed,
    sentencePauseSec: value.sentencePauseSec as number | undefined,
    commaPauseSec: value.commaPauseSec as number | undefined,
    narrationHash: value.narrationHash as string | undefined,
  };
}

function parseWords(value: unknown, sceneId: string): { audioFileId: string; words: TimedWordInput[] } | null {
  if (value === null || value === undefined) return null;
  if (!isRecord(value) || typeof value.audioFileId !== 'string' || !Array.isArray(value.words)) {
    refusal(`Scene ${sceneId} has invalid word timings.`);
  }
  const words: TimedWordInput[] = [];
  for (const [index, candidate] of value.words.entries()) {
    if (!isRecord(candidate)
      || typeof candidate.text !== 'string'
      || candidate.text.trim().length === 0
      || typeof candidate.startSec !== 'number'
      || !Number.isFinite(candidate.startSec)
      || candidate.startSec < 0
      || typeof candidate.endSec !== 'number'
      || !Number.isFinite(candidate.endSec)
      || candidate.endSec < candidate.startSec) {
      refusal(`Scene ${sceneId} has invalid word timing at word ${index + 1}.`);
    }
    words.push({ text: candidate.text, startSec: candidate.startSec, endSec: candidate.endSec });
  }
  return { audioFileId: value.audioFileId, words };
}

function parseProject(value: unknown): ProjectInput {
  if (!isRecord(value)
    || typeof value.id !== 'string'
    || typeof value.voiceoverVoice !== 'string'
    || typeof value.voiceSpeed !== 'number'
    || !Number.isFinite(value.voiceSpeed)
    || typeof value.sentencePauseSec !== 'number'
    || !Number.isFinite(value.sentencePauseSec)
    || typeof value.commaPauseSec !== 'number'
    || !Number.isFinite(value.commaPauseSec)
    || !Array.isArray(value.scenes)) {
    refusal('Project response is missing required voice export fields.');
  }
  const scenes: SceneInput[] = value.scenes.map((candidate, index) => {
    if (!isRecord(candidate)
      || typeof candidate.id !== 'string'
      || candidate.id.length === 0
      || typeof candidate.narration !== 'string'
      || (candidate.active !== undefined && typeof candidate.active !== 'boolean')
      || (candidate.audioFileId !== undefined && candidate.audioFileId !== null && typeof candidate.audioFileId !== 'string')) {
      refusal(`Project scene ${index + 1} has invalid voice export fields.`);
    }
    const sceneId = candidate.id;
    return {
      id: sceneId,
      narration: candidate.narration,
      active: candidate.active !== false,
      audioFileId: typeof candidate.audioFileId === 'string' ? candidate.audioFileId : null,
      voiceoverInput: parseVoiceoverInput(candidate.voiceoverInput, sceneId),
      wordTimings: parseWords(candidate.wordTimings, sceneId),
    };
  });
  return {
    id: value.id,
    voiceoverVoice: value.voiceoverVoice,
    voiceSpeed: value.voiceSpeed,
    sentencePauseSec: value.sentencePauseSec,
    commaPauseSec: value.commaPauseSec,
    scenes,
  };
}

function parseProjectFiles(value: unknown, projectId: string): ProjectFile[] {
  if (!Array.isArray(value)) refusal('Project file list is not an array.');
  return value.map((candidate, index) => {
    if (!isRecord(candidate)
      || typeof candidate.id !== 'string'
      || typeof candidate.projectId !== 'string'
      || typeof candidate.purpose !== 'string'
      || typeof candidate.mimeType !== 'string'
      || typeof candidate.storedPath !== 'string') {
      refusal(`Project file record ${index + 1} is invalid.`);
    }
    if (candidate.projectId !== projectId) refusal(`File ${candidate.id} does not belong to project ${projectId}.`);
    if (path.basename(candidate.storedPath) !== candidate.storedPath || candidate.storedPath === '.' || candidate.storedPath === '..') {
      refusal(`File ${candidate.id} has an unsafe stored path.`);
    }
    return {
      id: candidate.id,
      projectId: candidate.projectId,
      purpose: candidate.purpose,
      mimeType: candidate.mimeType,
      storedPath: candidate.storedPath,
    };
  });
}

function parseSourceRefs(projectValue: unknown, fileValue: unknown): { project: ProjectInput; sources: VoiceExportSource[] } {
  const project = parseProject(projectValue);
  const files = parseProjectFiles(fileValue, project.id);
  const activeScenes = project.scenes.filter((scene) => scene.active);
  if (activeScenes.length === 0) refusal('Project has no active scenes to export.');
  const sources: VoiceExportSource[] = [];
  for (const scene of activeScenes) {
    if (!scene.audioFileId) {
      if (scene.narration.trim().length === 0) refusal(`Scene ${scene.id} has empty narration and no voiceover audio.`);
      refusal(`Scene ${scene.id} has no voiceover audio.`);
    }
    if (!isVoiceoverFresh(scene, project)) refusal(`Scene ${scene.id} voiceover is stale; regenerate the voiceover first.`);
    const timings = scene.wordTimings;
    if (!timings) refusal(`Scene ${scene.id} has no word timings; align the voiceover first.`);
    if (timings.audioFileId !== scene.audioFileId) refusal(`Scene ${scene.id} word timings are stale for its current voiceover.`);
    if (timings.words.length === 0) refusal(`Scene ${scene.id} has empty word timings; align the voiceover first.`);
    let previousStart = -Infinity;
    let previousEnd = -Infinity;
    for (const [index, word] of timings.words.entries()) {
      if (word.startSec < previousStart || word.endSec < previousEnd) {
        refusal(`Scene ${scene.id} has decreasing word timings at word ${index + 1}.`);
      }
      previousStart = word.startSec;
      previousEnd = word.endSec;
    }
    const file = files.find((item) => item.id === scene.audioFileId);
    if (!file) refusal(`Scene ${scene.id} voiceover file ${scene.audioFileId} is missing from the project file list.`);
    if (file.projectId !== project.id) refusal(`Scene ${scene.id} voiceover file belongs to another project.`);
    if (file.purpose !== 'voiceover') refusal(`Scene ${scene.id} file ${file.id} is not a voiceover file.`);
    if (file.mimeType !== 'audio/wav') refusal(`Scene ${scene.id} voiceover file is not WAV audio.`);
    sources.push({ sceneId: scene.id, fileId: file.id, storedPath: file.storedPath });
  }
  return { project, sources };
}

export function getVoiceExportSources(project: unknown, projectFiles: unknown): VoiceExportSource[] {
  return parseSourceRefs(project, projectFiles).sources;
}

function parsePcmWav(input: Uint8Array, sceneId: string): ParsedWav {
  const buffer = Buffer.from(input);
  if (buffer.length < 12 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') {
    refusal(`Scene ${sceneId} voiceover is not a valid RIFF/WAVE file.`);
  }
  const riffEnd = buffer.readUInt32LE(4) + 8;
  if (riffEnd < 12 || riffEnd > buffer.length) refusal(`Scene ${sceneId} voiceover has an invalid RIFF size.`);
  let cursor = 12;
  let format: { encoding: number; channels: number; sampleRate: number; byteRate: number; blockAlign: number; bitsPerSample: number } | null = null;
  let pcmData: Buffer | null = null;
  while (cursor + 8 <= riffEnd) {
    const chunkId = buffer.toString('ascii', cursor, cursor + 4);
    const chunkSize = buffer.readUInt32LE(cursor + 4);
    const chunkStart = cursor + 8;
    const chunkEnd = chunkStart + chunkSize;
    if (chunkEnd > riffEnd) refusal(`Scene ${sceneId} voiceover has a truncated ${chunkId} WAV chunk.`);
    if (chunkId === 'fmt ') {
      if (format || chunkSize < 16) refusal(`Scene ${sceneId} voiceover has an invalid WAV format chunk.`);
      format = {
        encoding: buffer.readUInt16LE(chunkStart),
        channels: buffer.readUInt16LE(chunkStart + 2),
        sampleRate: buffer.readUInt32LE(chunkStart + 4),
        byteRate: buffer.readUInt32LE(chunkStart + 8),
        blockAlign: buffer.readUInt16LE(chunkStart + 12),
        bitsPerSample: buffer.readUInt16LE(chunkStart + 14),
      };
    } else if (chunkId === 'data') {
      if (pcmData) refusal(`Scene ${sceneId} voiceover contains multiple data chunks.`);
      pcmData = buffer.subarray(chunkStart, chunkEnd);
    }
    cursor = chunkEnd + (chunkSize % 2);
    if (cursor > riffEnd) refusal(`Scene ${sceneId} voiceover has invalid WAV chunk padding.`);
  }
  if (cursor !== riffEnd) refusal(`Scene ${sceneId} voiceover has an incomplete WAV chunk header.`);
  if (!format || !pcmData || pcmData.length === 0) refusal(`Scene ${sceneId} voiceover is missing a format or PCM data chunk.`);
  if (format.encoding !== 1 || format.bitsPerSample !== 16 || format.channels !== 1 || format.sampleRate !== VOICE_SAMPLE_RATE_HZ
    || format.blockAlign !== 2 || format.byteRate !== VOICE_SAMPLE_RATE_HZ * 2 || pcmData.length % 2 !== 0) {
    refusal(`Scene ${sceneId} voiceover must be mono 16-bit PCM at ${VOICE_SAMPLE_RATE_HZ} Hz.`);
  }
  const sampleCount = pcmData.length / 2;
  return {
    pcmData,
    sampleCount,
    firstSample: pcmData.readInt16LE(0),
    lastSample: pcmData.readInt16LE(pcmData.length - 2),
  };
}

function encodePcmWav(pcmData: Buffer): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcmData.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(VOICE_SAMPLE_RATE_HZ, 24);
  header.writeUInt32LE(VOICE_SAMPLE_RATE_HZ * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcmData.length, 40);
  return Buffer.concat([header, pcmData]);
}

export function buildVoiceExportArtifact(projectValue: unknown, projectFiles: unknown, audioByFileId: ReadonlyMap<string, Uint8Array>): VoiceExportArtifact {
  const { project } = parseSourceRefs(projectValue, projectFiles);
  const outputWords: TimedWordInput[] = [];
  const outputWordSceneIds: string[] = [];
  const sceneRecords: VoiceExportArtifact['sceneOffsets']['scenes'] = [];
  const seams: VoiceExportArtifact['sceneOffsets']['seams'] = [];
  const audioParts: Buffer[] = [];
  const activeRecords: Array<{ scene: SceneInput; wav: ParsedWav; offsetSampleCount: number; offsetSec: number; largestTimingOvershootSec: number }> = [];
  let totalSampleCount = 0;
  let largestTimingOvershootSec = 0;
  for (const scene of project.scenes) {
    if (!scene.active) {
      sceneRecords.push({
        sceneId: scene.id, active: false, skipped: true, offsetSampleCount: null, offsetSec: null,
        durationSec: null, sampleCount: null, wordCount: 0, largestTimingOvershootSec: 0,
      });
      continue;
    }
    const fileId = scene.audioFileId!;
    const audio = audioByFileId.get(fileId);
    if (!audio) refusal(`Scene ${scene.id} voiceover audio ${fileId} was not downloaded.`);
    const wav = parsePcmWav(audio, scene.id);
    const offsetSampleCount = totalSampleCount;
    const offsetSec = offsetSampleCount / VOICE_SAMPLE_RATE_HZ;
    const durationSec = wav.sampleCount / VOICE_SAMPLE_RATE_HZ;
    const timings = scene.wordTimings!;
    let sceneOvershoot = 0;
    for (const [index, word] of timings.words.entries()) {
      const overshoot = Math.max(0, word.endSec - durationSec);
      if (overshoot > MAX_TIMING_OVERSHOOT_SEC + 1e-9) {
        refusal(`Scene ${scene.id} word ${index + 1} ends ${overshoot.toFixed(6)} seconds past its WAV duration; maximum allowed overshoot is ${MAX_TIMING_OVERSHOOT_SEC.toFixed(2)} seconds.`);
      }
      sceneOvershoot = Math.max(sceneOvershoot, overshoot);
      outputWords.push({ text: word.text, startSec: offsetSec + word.startSec, endSec: offsetSec + word.endSec });
      outputWordSceneIds.push(scene.id);
    }
    largestTimingOvershootSec = Math.max(largestTimingOvershootSec, sceneOvershoot);
    sceneRecords.push({
      sceneId: scene.id, active: true, skipped: false, offsetSampleCount, offsetSec,
      durationSec, sampleCount: wav.sampleCount, wordCount: timings.words.length,
      largestTimingOvershootSec: sceneOvershoot,
    });
    activeRecords.push({ scene, wav, offsetSampleCount, offsetSec, largestTimingOvershootSec: sceneOvershoot });
    audioParts.push(wav.pcmData);
    totalSampleCount += wav.sampleCount;
  }
  if (activeRecords.length === 0) refusal('Project has no active scenes to export.');
  let previousStart = -Infinity;
  let previousEnd = -Infinity;
  for (const [index, word] of outputWords.entries()) {
    if (word.startSec < previousStart || word.endSec < previousEnd) {
      const previousSceneId = outputWordSceneIds[index - 1] ?? outputWordSceneIds[index] ?? 'unknown';
      const currentSceneId = outputWordSceneIds[index] ?? 'unknown';
      refusal(`Global word timings decrease across scene seam ${previousSceneId} -> ${currentSceneId} at word ${index + 1}.`);
    }
    previousStart = word.startSec;
    previousEnd = word.endSec;
  }
  for (let index = 1; index < activeRecords.length; index += 1) {
    const previous = activeRecords[index - 1]!;
    const next = activeRecords[index]!;
    const jump = Math.abs(next.wav.firstSample - previous.wav.lastSample);
    seams.push({
      fromSceneId: previous.scene.id,
      toSceneId: next.scene.id,
      boundarySampleJumpPcm: jump,
      stepFullScale: jump / 32_768,
    });
  }
  let largestSeam: VoiceExportSummary['largestSeam'] = null;
  let largestSeamStepPcm = 0;
  for (const seam of seams) {
    if (largestSeam === null || seam.boundarySampleJumpPcm > largestSeamStepPcm) {
      largestSeam = { fromSceneId: seam.fromSceneId, toSceneId: seam.toSceneId };
      largestSeamStepPcm = seam.boundarySampleJumpPcm;
    }
  }
  const totalDurationSec = totalSampleCount / VOICE_SAMPLE_RATE_HZ;
  const voiceoverWav = encodePcmWav(Buffer.concat(audioParts));
  const wordTimings = { wordTimings: outputWords, voiceoverDurationSec: totalDurationSec };
  const sceneOffsets: VoiceExportArtifact['sceneOffsets'] = {
    schemaVersion: 1,
    sampleRateHz: VOICE_SAMPLE_RATE_HZ,
    totalSampleCount,
    totalDurationSec,
    largestTimingOvershootSec,
    scenes: sceneRecords,
    seams,
  };
  return {
    voiceoverWav,
    wordTimings,
    sceneOffsets,
    summary: {
      totalSampleCount,
      totalDurationSec,
      activeSceneCount: activeRecords.length,
      wordCount: outputWords.length,
      largestSeamStepPcm,
      largestSeamStepFullScale: largestSeamStepPcm / 32_768,
      largestSeam,
      largestTimingOvershootSec,
    },
  };
}

export async function writeVoiceExportArtifact(runDir: string, artifact: VoiceExportArtifact): Promise<string[]> {
  const voiceDir = path.join(runDir, 'voice');
  await mkdir(voiceDir, { recursive: true });
  const id = randomUUID();
  const outputs = [
    { name: 'voiceover.wav', contents: artifact.voiceoverWav },
    { name: 'word-timings.json', contents: `${JSON.stringify(artifact.wordTimings, null, 2)}\n` },
    { name: 'scene-offsets.json', contents: `${JSON.stringify(artifact.sceneOffsets, null, 2)}\n` },
  ];
  const staged = outputs.map((output) => ({
    ...output,
    targetPath: path.join(voiceDir, output.name),
    temporaryPath: path.join(voiceDir, `.${output.name}.${id}.tmp`),
    backupPath: path.join(voiceDir, `.${output.name}.${id}.bak`),
    hadPrevious: false,
    installed: false,
  }));
  let committed = false;
  try {
    await Promise.all(staged.map((output) => writeFile(output.temporaryPath, output.contents)));
    try {
      for (const output of staged) {
        try {
          await rename(output.targetPath, output.backupPath);
          output.hadPrevious = true;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
      }
      for (const output of staged) {
        await rename(output.temporaryPath, output.targetPath);
        output.installed = true;
      }
    } catch (error) {
      await Promise.all(staged.filter((output) => output.installed).map((output) => rm(output.targetPath, { force: true }).catch(() => undefined)));
      for (const output of staged.filter((item) => item.hadPrevious)) {
        try {
          await rename(output.backupPath, output.targetPath);
        } catch {
          // Keep a backup on disk if restoring the original fails.
        }
      }
      throw error;
    }
    committed = true;
    await Promise.all(staged.filter((output) => output.hadPrevious).map((output) => rm(output.backupPath, { force: true }).catch(() => undefined)));
    return staged.map((output) => output.targetPath);
  } finally {
    const cleanup = staged.map((output) => rm(output.temporaryPath, { force: true }).catch(() => undefined));
    if (committed) cleanup.push(...staged.map((output) => rm(output.backupPath, { force: true }).catch(() => undefined)));
    await Promise.all(cleanup);
  }
}
