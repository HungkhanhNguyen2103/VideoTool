import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import wordData from '../data/word-timings.json';
import { loadConfig } from '../../../server/config';
import { getTtsClient, masterAudio } from '../../../server/shared/tts';
import { requestWhisperAlignment } from '../../../server/shared/tts/align';
import { alignNarrationWords } from '../../../server/modules/video/word-alignment';
import type { TimedWord } from '../helpers/caption-timing';
import { narrationPrefixForAudio, parseSilenceEvents } from './audio-tools';
import { buildPausePlan, insertFadedPausesIntoPcm16MonoWav, measurePauseBoundarySteps, type PausePlacement } from './pause-planning';
import { voiceVariants } from './voice-variants';

const config = loadConfig();
const sourceAudio = path.resolve('src/remotion/style-spike/assets/audio/voiceover-clip.wav');
const verificationDir = path.resolve('data/files/.verification/phase-1c/voice');
const wordTimings = wordData.wordTimings as TimedWord[];
const sourceNarration = wordData.narration;
const loudnorm = 'loudnorm=I=-16:TP=-1.5:LRA=11';

type ProcessResult = { stdout: string; stderr: string };
const variants = voiceVariants;

function assertLocalEndpoint(endpoint: string, label: string): void {
  const hostname = new URL(endpoint).hostname.replace(/^\[|\]$/gu, '');
  if (!['localhost', '127.0.0.1', '::1'].includes(hostname)) {
    throw new Error(`${label} must use the local VieNeu/Whisper server, not ${hostname}.`);
  }
}

function runProcess(command: string, args: string[]): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk: Buffer) => { stdout += chunk.toString(); });
    child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
    child.once('error', reject);
    child.once('close', (code) => code === 0 ? resolve({ stdout, stderr }) : reject(new Error(stderr || `${command} exited with ${code}.`)));
  });
}

async function probeWav(filePath: string): Promise<{ durationSec: number; sampleRate: number; channels: number; sizeBytes: number }> {
  const result = await runProcess(config.FFPROBE_PATH, [
    '-v', 'error', '-show_entries', 'stream=sample_rate,channels', '-show_entries', 'format=duration,size', '-of', 'json', filePath,
  ]);
  const probe = JSON.parse(result.stdout) as { streams?: Array<{ sample_rate?: string; channels?: number }>; format?: { duration?: string; size?: string } };
  const stream = probe.streams?.[0];
  const durationSec = Number(probe.format?.duration);
  const sampleRate = Number(stream?.sample_rate);
  const channels = Number(stream?.channels);
  const sizeBytes = Number(probe.format?.size);
  if (![durationSec, sampleRate, channels, sizeBytes].every(Number.isFinite)) throw new Error(`Invalid ffprobe response for ${filePath}.`);
  return { durationSec, sampleRate, channels, sizeBytes };
}

async function applyTempoOnly(input: Buffer, speed: number, outputPath: string, temporaryDir: string): Promise<Buffer> {
  const inputPath = path.join(temporaryDir, `tempo-${path.basename(outputPath)}`);
  await writeFile(inputPath, input);
  await runProcess(config.FFMPEG_PATH, [
    '-y', '-i', inputPath, '-af', `atempo=${speed}`, '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '1', outputPath,
  ]);
  return readFile(outputPath);
}

async function measureSilences(filePath: string): Promise<{ count: number; totalSec: number; minSec: number | null; maxSec: number | null; events: Array<{ startSec: number; endSec: number; durationSec: number }> }> {
  const result = await runProcess(config.FFMPEG_PATH, [
    '-hide_banner', '-i', filePath, '-af', 'silencedetect=noise=-50dB:d=0.1', '-f', 'null', 'NUL',
  ]);
  const events = parseSilenceEvents(result.stderr);
  const durations = events.map((event) => event.durationSec);
  return {
    count: events.length,
    totalSec: Number(durations.reduce((sum, duration) => sum + duration, 0).toFixed(3)),
    minSec: durations.length ? Math.min(...durations) : null,
    maxSec: durations.length ? Math.max(...durations) : null,
    events,
  };
}

async function measureLoudness(filePath: string): Promise<{ integratedLufs: string; truePeakDbtp: string }> {
  const result = await runProcess(config.FFMPEG_PATH, [
    '-hide_banner', '-i', filePath, '-af', `${loudnorm}:print_format=json`, '-f', 'null', 'NUL',
  ]);
  const report = [...result.stderr.matchAll(/\{\s*"input_i"[\s\S]*?\}/gu)].at(-1)?.[0];
  if (!report) throw new Error(`FFmpeg did not emit a loudnorm measurement for ${filePath}.`);
  const measurement = JSON.parse(report) as { input_i?: string; input_tp?: string };
  return { integratedLufs: measurement.input_i ?? 'unknown', truePeakDbtp: measurement.input_tp ?? 'unknown' };
}

function rejectedTokensApproximation(narration: string, whisperWords: Array<{ word: string }>): string[] {
  const expected = narration.trim().split(/\s+/u);
  const heard = whisperWords.flatMap((item) => item.word.trim().split(/\s+/u).filter(Boolean));
  const normalize = (value: string) => value.toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/[\u0300-\u036f]/gu, '').replace(/[^a-z0-9]/gu, '');
  const rejected: string[] = [];
  let cursor = 0;
  for (const token of expected) {
    const wanted = normalize(token);
    let matchedAt = -1;
    let consumed = 1;
    for (let index = cursor; index < heard.length; index += 1) {
      if (normalize(heard[index]!) === wanted) {
        matchedAt = index;
        consumed = 1;
        break;
      }
      if (!/^\d+[.,]\d+$/u.test(token)) continue;
      let joined = heard[index]!;
      for (let end = index + 1; end < Math.min(heard.length, index + 4); end += 1) {
        if (!/^[\d.,]+$/u.test(heard[end]!)) break;
        joined += heard[end]!;
        if (normalize(joined) === wanted) {
          matchedAt = index;
          consumed = end - index + 1;
          break;
        }
      }
      if (matchedAt >= 0) break;
    }
    if (matchedAt < 0) rejected.push(token);
    else cursor = matchedAt + consumed;
  }
  return rejected;
}

type AlignmentRun = { summary: Record<string, unknown>; words: TimedWord[] | null };

async function alignBuffer(audio: Buffer, narration: string, durationSec: number): Promise<AlignmentRun> {
  const started = performance.now();
  try {
    const rawWords = await requestWhisperAlignment(audio, narration);
    const result = alignNarrationWords(narration, rawWords, durationSec);
    const rejectedTokens = rejectedTokensApproximation(narration, rawWords);
    const expectedTokenCount = narration.trim().split(/\s+/u).filter(Boolean).length;
    const actualAlignedTokens = result.words?.map((word) => word.text) ?? [];
    const expectedTokens = narration.trim().split(/\s+/u).filter(Boolean);
    return {
      summary: {
        status: result.words ? 'PASS' : 'FAIL',
        matchedRatio: Number(result.matchedRatio.toFixed(4)),
        estimatedMatchedTokenCount: Math.max(0, expectedTokenCount - rejectedTokens.length),
        estimatedRejectedTokenCount: rejectedTokens.length,
        reason: result.reason,
        rejectedTokensApproximation: rejectedTokens,
        whisperWordCount: rawWords.length,
        alignedWordCount: actualAlignedTokens.length,
        alignmentInputTokensExact: actualAlignedTokens.length === expectedTokens.length
          && actualAlignedTokens.every((token, index) => token === expectedTokens[index]),
        wallMs: Math.round(performance.now() - started),
      },
      words: result.words,
    };
  } catch (error) {
    return {
      summary: {
        status: 'BLOCKED',
        error: error instanceof Error ? error.message : String(error),
        wallMs: Math.round(performance.now() - started),
      },
      words: null,
    };
  }
}

async function alignFile(filePath: string, narration: string, durationSec: number): Promise<Record<string, unknown>> {
  return (await alignBuffer(await readFile(filePath), narration, durationSec)).summary;
}

function sentenceRanges(narration: string, words: ReadonlyArray<{ text: string }>): Array<{ text: string; endOffset: number }> {
  const tokens = [...narration.matchAll(/\S+/gu)];
  const ranges: Array<{ text: string; endOffset: number }> = [];
  let startWord = 0;
  for (let index = 0; index < words.length; index += 1) {
    if (!/[.!?…]$/u.test(words[index]!.text)) continue;
    const start = tokens[startWord]!.index!;
    const last = tokens[index]!;
    const endOffset = last.index! + last[0].length;
    ranges.push({ text: narration.slice(start, endOffset), endOffset });
    startWord = index + 1;
  }
  return ranges;
}

async function runSentenceFeasibility(text: string, words: ReadonlyArray<{ text: string }>, temporaryDir: string): Promise<Record<string, unknown>> {
  const ranges = sentenceRanges(text, words).slice(0, 2);
  if (ranges.length < 2) throw new Error('The excerpt must contain at least two complete sentences for the feasibility check.');
  const client = getTtsClient();
  const segmentFiles: string[] = [];
  const synthesisCalls: Array<{ sentence: number; wallMs: number; bytes: number }> = [];
  const sentTexts: string[] = [];
  for (const [index, sentence] of ranges.entries()) {
    const started = performance.now();
    sentTexts.push(sentence.text);
    const audio = await client.synthesize(sentence.text, { voice: 'Truc Ly', speed: 1 });
    const rawPath = path.join(temporaryDir, `sentence-${index + 1}-raw.wav`);
    const pcmPath = path.join(temporaryDir, `sentence-${index + 1}-48k.wav`);
    await writeFile(rawPath, audio);
    await runProcess(config.FFMPEG_PATH, ['-y', '-i', rawPath, '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', pcmPath]);
    segmentFiles.push(pcmPath);
    synthesisCalls.push({ sentence: index + 1, wallMs: Math.round(performance.now() - started), bytes: audio.length });
  }

  const silencePath = path.join(temporaryDir, 'sentence-join-silence.wav');
  await runProcess(config.FFMPEG_PATH, ['-y', '-f', 'lavfi', '-t', '0.35', '-i', 'anullsrc=r=48000:cl=mono', '-c:a', 'pcm_s16le', silencePath]);
  const joinedPath = path.join(temporaryDir, 'sentence-feasibility-joined.wav');
  const samplePath = path.join(verificationDir, 'sentence-feasibility.wav');
  const joinedText = text.slice(0, ranges[1]!.endOffset);
  await runProcess(config.FFMPEG_PATH, [
    '-y', '-i', segmentFiles[0]!, '-i', silencePath, '-i', segmentFiles[1]!,
    '-filter_complex', '[0:a][1:a][2:a]concat=n=3:v=0:a=1[out]',
    '-map', '[out]', '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '1', joinedPath,
  ]);
  const mastered = await masterAudio(await readFile(joinedPath), 1);
  await writeFile(samplePath, mastered);
  const probe = await probeWav(samplePath);
  const alignment = await alignFile(samplePath, joinedText, probe.durationSec);
  const sentenceTextChecks = ranges.map((sentence, index) => ({
    sentence: index + 1,
    sourceTextEqualsTextPassedToTts: sentence.text === sentTexts[index],
    sourceText: sentence.text,
    textPassedToTts: sentTexts[index],
  }));
  return {
    output: samplePath,
    insertedSilenceSec: 0.35,
    synthesisCalls,
    sentenceTextChecks,
    allSentenceTextsPassedExactly: sentenceTextChecks.every((item) => item.sourceTextEqualsTextPassedToTts),
    ...probe,
    alignment,
  };
}

async function main(): Promise<void> {
  assertLocalEndpoint(config.TTS_API_URL, 'TTS_API_URL');
  assertLocalEndpoint(config.ALIGN_API_URL, 'ALIGN_API_URL');
  await mkdir(verificationDir, { recursive: true });
  const temporaryDir = await mkdtemp(path.join(os.tmpdir(), 'video-tool-phase-1c-'));
  const started = performance.now();
  try {
    const sourceBuffer = await readFile(sourceAudio);
    const sourceProbe = await probeWav(sourceAudio);
    const excerpt = narrationPrefixForAudio(sourceNarration, wordTimings, sourceProbe.durationSec);
    const sourceTokens = [...sourceNarration.matchAll(/\S+/gu)];
    const excerptEndOffset = sourceTokens[excerpt.words.length - 1]!.index! + sourceTokens[excerpt.words.length - 1]![0].length;
    const exactExcerptFromSource = sourceNarration.slice(0, excerptEndOffset);
    const textValidation = {
      excerptIsExactSourceSlice: exactExcerptFromSource === excerpt.text,
      excerptTokensExactlyMatchSelectedWordTimings: excerpt.text.trim().split(/\s+/u).every((token, index) => token === excerpt.words[index]?.text)
        && excerpt.text.trim().split(/\s+/u).length === excerpt.words.length,
    };
    const voiceResults: Array<Record<string, unknown>> = [];
    const pauseDataByName = new Map<string, {
      preAlignmentWords: TimedWord[];
      placements: PausePlacement[];
      skipped: unknown[];
      planned: unknown[];
      fadeMs: number;
    }>();
    for (const variant of variants) {
      const outputPath = path.join(verificationDir, variant.fileName);
      if (variant.name === 'v0-baseline' || variant.name === 'v1') {
        const mastered = await masterAudio(sourceBuffer, variant.speed);
        await writeFile(outputPath, mastered);
        voiceResults.push({
          name: variant.name,
          speed: variant.speed,
          addedPauseCount: 0,
          addedPauseSec: 0,
          masteringPassesRequested: 1,
          output: outputPath,
        });
      } else {
        const tempoPath = path.join(temporaryDir, `${variant.name}-tempo-only.wav`);
        const tempoAudio = await applyTempoOnly(sourceBuffer, variant.speed, tempoPath, temporaryDir);
        const tempoProbe = await probeWav(tempoPath);
        const preAlignment = await alignBuffer(tempoAudio, excerpt.text, tempoProbe.durationSec);
        if (!preAlignment.words) {
          throw new Error(`${variant.name} pre-pause alignment failed: ${JSON.stringify(preAlignment.summary)}`);
        }
        const plan = buildPausePlan(preAlignment.words, 1, variant.sentencePauseSec, variant.commaPauseSec);
        const insertion = insertFadedPausesIntoPcm16MonoWav(tempoAudio, plan.targets, 10);
        const mastered = await masterAudio(insertion.wav, 1);
        await writeFile(outputPath, mastered);
        pauseDataByName.set(variant.name, {
          preAlignmentWords: preAlignment.words,
          placements: insertion.placements,
          skipped: [...plan.skipped, ...insertion.skipped],
          planned: plan.targets,
          fadeMs: insertion.fadeMs,
        });
        voiceResults.push({
          name: variant.name,
          speed: variant.speed,
          sentencePauseSec: variant.sentencePauseSec,
          commaPauseSec: variant.commaPauseSec,
          plannedPauseCount: plan.targets.length,
          addedPauseCount: insertion.placements.length,
          addedPauseSec: Number(insertion.placements.reduce((sum, pause) => sum + pause.durationSec, 0).toFixed(3)),
          skippedPauses: [...plan.skipped, ...insertion.skipped],
          pausePlacements: insertion.placements,
          fadeMs: insertion.fadeMs,
          masteringPassesRequested: 1,
          output: outputPath,
        });
      }
    }

    const measurements: Array<Record<string, unknown>> = [];
    for (const variant of variants) {
      const filePath = path.join(verificationDir, variant.fileName);
      const probe = await probeWav(filePath);
      const silence = await measureSilences(filePath);
      const loudness = await measureLoudness(filePath);
      const finalAudio = await readFile(filePath);
      const alignment = await alignBuffer(finalAudio, excerpt.text, probe.durationSec);
      const alignmentPath = path.join(verificationDir, `${variant.name}-alignment.json`);
      const alignmentArtifact = {
        name: variant.name,
        narrationText: excerpt.text,
        sourceTextValidation: textValidation,
        alignment: alignment.summary,
        wordTimings: alignment.words,
      };
      await writeFile(alignmentPath, `${JSON.stringify(alignmentArtifact, null, 2)}\n`, 'utf8');
      const pauseData = pauseDataByName.get(variant.name);
      const boundarySteps = pauseData ? measurePauseBoundarySteps(finalAudio, pauseData.placements, pauseData.fadeMs) : [];
      const effectiveGaps = pauseData && alignment.words ? pauseData.planned.map((planned) => {
        const target = planned as { wordIndex: number; kind: string; afterText: string; durationSec: number };
        const beforeWord = pauseData.preAlignmentWords[target.wordIndex];
        const beforeNext = pauseData.preAlignmentWords[target.wordIndex + 1];
        const finalWord = alignment.words![target.wordIndex];
        const finalNext = alignment.words![target.wordIndex + 1];
        const placement = pauseData.placements.find((item) => item.wordIndex === target.wordIndex);
        return {
          afterText: target.afterText,
          kind: target.kind,
          alignedGapBeforeInsertionSec: beforeWord && beforeNext ? Number((beforeNext.startSec - beforeWord.endSec).toFixed(3)) : null,
          addedPauseSec: placement?.durationSec ?? 0,
          effectiveGapFromFinalAlignmentSec: finalWord && finalNext
            ? Number((finalNext.startSec - finalWord.endSec).toFixed(3))
            : null,
          pauseApplied: Boolean(placement),
        };
      }) : [];
      measurements.push({
        name: variant.name,
        speed: variant.speed,
        addedPauseCount: pauseData?.placements.length ?? 0,
        durationSec: Number(probe.durationSec.toFixed(3)),
        sampleRate: probe.sampleRate,
        channels: probe.channels,
        tokens: excerpt.words.length,
        tokensPerMinute: Number((excerpt.words.length * 60 / probe.durationSec).toFixed(1)),
        silence: { count: silence.count, totalSec: silence.totalSec, minSec: silence.minSec, maxSec: silence.maxSec },
        loudness,
        alignment: alignment.summary,
        alignmentArtifact: alignmentPath,
        sourceTextValidation: textValidation,
        insertionMethod: pauseData
          ? '10 ms fades around lowest-energy 20 ms window; pauses inserted before one masterAudio pass'
          : 'one masterAudio pass with configured tempo',
        pauseConfiguration: variant.pause ? {
          sentencePauseSec: variant.sentencePauseSec,
          commaPauseSec: variant.commaPauseSec,
        } : null,
        plannedPauseCount: pauseData?.planned.length ?? 0,
        skippedPauses: pauseData?.skipped ?? [],
        pausePlacements: pauseData?.placements ?? [],
        boundarySteps,
        allInsertionBoundaryStepsAtOrBelow2: boundarySteps.length > 0
          ? boundarySteps.every((item) => item.beforeInsertionStep <= 2 && item.afterInsertionStep <= 2)
          : null,
        effectiveGaps,
      });
    }

    let sentenceFeasibility: Record<string, unknown>;
    if (process.env.PHASE1C_RUN_SENTENCE_TTS === '1') {
      try {
        sentenceFeasibility = await runSentenceFeasibility(excerpt.text, excerpt.words, temporaryDir);
      } catch (error) {
        sentenceFeasibility = { status: 'BLOCKED', error: error instanceof Error ? error.message : String(error) };
      }
    } else {
      const previousJson = await readFile(path.join(verificationDir, 'voice-measurements.json'), 'utf8').catch(() => null);
      const previous = previousJson ? JSON.parse(previousJson) as { sentenceFeasibility?: Record<string, unknown> } : {};
      const recorded = previous.sentenceFeasibility?.priorMeasurement as Record<string, unknown> | undefined
        ?? previous.sentenceFeasibility;
      const priorMeasurement = recorded ? { ...recorded } : null;
      if (priorMeasurement) delete priorMeasurement.exactSentenceTextPreserved;
      sentenceFeasibility = {
        status: priorMeasurement ? 'REUSED_PRIOR_LOCAL_MEASUREMENT' : 'NOT_RUN',
        currentRunAction: 'variant generation reused the supplied local WAV and did not call TTS',
        exactPriorTtsPayloadEvidence: 'unknown; the prior artifact did not save the requested text payload',
        priorMeasurement,
      };
    }
    const report = {
      source: sourceAudio,
      outputDirectory: verificationDir,
      excerptTokenCount: excerpt.words.length,
      excerptLastToken: excerpt.words.at(-1)!.text,
      sourceAudio: sourceProbe,
      sourceTextValidation: textValidation,
      variantGeneration: voiceResults,
      variants: measurements,
      sentenceFeasibility,
      wallMs: Math.round(performance.now() - started),
      commands: {
        silence: `${config.FFMPEG_PATH} -af silencedetect=noise=-50dB:d=0.1`,
        loudness: `${config.FFMPEG_PATH} -af loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json`,
        alignment: `POST ${config.ALIGN_API_URL} then alignNarrationWords`,
        pauseSearch: 'lowest 20 ms RMS window, searched in the scaled aligned gap or +/-100 ms around a no-gap boundary',
        pauseSkipThresholdDbfs: -30,
        pauseBoundaryCheck: 'maximum adjacent Int16 sample step at both silence edges, with the full fade-window maximum recorded',
      },
    };
    await writeFile(path.join(verificationDir, 'voice-measurements.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await rm(temporaryDir, { recursive: true, force: true });
  }
}

await main();
