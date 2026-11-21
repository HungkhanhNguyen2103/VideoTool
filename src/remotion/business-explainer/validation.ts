import { z } from 'zod';
import { resolveWordCue, type CueLocation, type ResolvedWordCue, type TimedWord, type WordCue } from './cues';
import { ScenesDocumentSchema, WordTimingsFileSchema, type BusinessScene, type SceneCue, type ScenesDocument } from './schema';

export type CueReportEntry = {
  elementId: string;
  word: string | null;
  matchedWord?: string | null;
  occurrence: number | null;
  wordStartSec: number | null;
  appearSec: number;
  offsetSec: number | null;
  inWindow: boolean | null;
  startFrame: number;
  warning?: string;
};

export type ResolvedScene = {
  id: string;
  scene: BusinessScene;
  startSec: number;
  startFrame: number;
  endFrame: number;
  cues: Readonly<Record<string, CueReportEntry>>;
};

export type ScenesValidationResult = {
  document: ScenesDocument;
  resolvedScenes: ResolvedScene[];
  cues: CueReportEntry[];
  warnings: Array<{ elementId: string; message: string }>;
};

export type ScenesValidationContext = {
  file: string;
  wordTimings: ReadonlyArray<TimedWord>;
  audioDurationSec: number;
};

export class ScenesValidationError extends Error {
  constructor(readonly errors: string[]) {
    super(errors.join('\n'));
    this.name = 'ScenesValidationError';
  }
}

function sceneIdAt(input: unknown, index: number): string | undefined {
  if (!input || typeof input !== 'object' || !('scenes' in input) || !Array.isArray(input.scenes)) return undefined;
  const scene = input.scenes[index];
  if (!scene || typeof scene !== 'object' || !('id' in scene) || typeof scene.id !== 'string') return undefined;
  return scene.id;
}

export function formatSchemaIssue(issue: z.ZodIssue, input: unknown, file: string): string {
  const [root, index, ...nested] = issue.path;
  if (root === 'scenes' && typeof index === 'number') {
    const sceneId = sceneIdAt(input, index) ?? `#${index + 1}`;
    const field = nested.length > 0 ? nested.join('.') : 'scene';
    return `${file}: scene ${sceneId} field ${field}: ${issue.message}`;
  }
  const field = issue.path.length > 0 ? issue.path.join('.') : 'document';
  return `${file}: field ${field}: ${issue.message}`;
}

function roundMillis(value: number): number {
  return Number(value.toFixed(3));
}

function atSecondCue(appearSec: number, fps: number): CueReportEntry {
  const rounded = roundMillis(appearSec);
  return {
    elementId: '',
    word: null,
    matchedWord: null,
    occurrence: null,
    wordStartSec: null,
    appearSec: rounded,
    offsetSec: null,
    inWindow: null,
    startFrame: Math.floor(rounded * fps),
  };
}

function resolveCue(
  cue: SceneCue,
  wordTimings: ReadonlyArray<TimedWord>,
  fps: number,
  location: CueLocation,
): CueReportEntry {
  if ('atSec' in cue) {
    if (location.field !== 'start') {
      throw new ScenesValidationError([`${location.file}: scene ${location.sceneId} field ${location.field}: atSec is allowed only for the first scene start.`]);
    }
    return atSecondCue(cue.atSec, fps);
  }
  const resolved: ResolvedWordCue = resolveWordCue(cue as WordCue, wordTimings, fps, location);
  return {
    elementId: '',
    word: resolved.word,
    matchedWord: resolved.matchedWord,
    occurrence: resolved.occurrence,
    wordStartSec: resolved.wordStartSec,
    appearSec: resolved.appearSec,
    offsetSec: resolved.offsetSec,
    inWindow: resolved.inWindow,
    startFrame: resolved.startFrame,
  };
}

type SceneCueSource = { elementId: string; cue: SceneCue; field: string };

function cuesForScene(scene: BusinessScene): SceneCueSource[] {
  const cues: SceneCueSource[] = [{ elementId: `${scene.id}.start`, cue: scene.start, field: 'start' }];
  if (scene.type === 'sticker-row') {
    scene.items.forEach((item, index) => {
      if (item.cue) cues.push({ elementId: `${scene.id}.items.${index}.label`, cue: item.cue, field: `items.${index}.cue` });
      if (item.tagCue) cues.push({ elementId: `${scene.id}.items.${index}.tag`, cue: item.tagCue, field: `items.${index}.tagCue` });
    });
  } else if (scene.type === 'photo') {
    scene.chips.forEach((chip, index) => {
      if (chip.cue) cues.push({ elementId: `${scene.id}.chips.${index}`, cue: chip.cue, field: `chips.${index}.cue` });
    });
    scene.mascot.poses.forEach((pose, index) => {
      if (pose.cue) cues.push({ elementId: `${scene.id}.mascot.poses.${index}`, cue: pose.cue, field: `mascot.poses.${index}.cue` });
    });
  } else if (scene.type === 'calendar') {
    scene.days.forEach((d, index) => { if (d.cue) cues.push({ elementId: `${scene.id}.days.${index}`, cue: d.cue, field: `days.${index}.cue` }); });
  } else if (scene.type === 'timeline') {
    scene.events.forEach((e, index) => { if (e.cue) cues.push({ elementId: `${scene.id}.events.${index}`, cue: e.cue, field: `events.${index}.cue` }); });
  } else if (scene.type === 'photo-callout') {
    scene.pills.forEach((p, index) => { if (p.cue) cues.push({ elementId: `${scene.id}.pills.${index}`, cue: p.cue, field: `pills.${index}.cue` }); });
    scene.checks.forEach((c, index) => { if (c.cue) cues.push({ elementId: `${scene.id}.checks.${index}`, cue: c.cue, field: `checks.${index}.cue` }); });
  } else if (scene.type === 'framed-photo' || scene.type === 'footage') {
    // khong co phan tu hien theo loi doc
  } else {
    if (scene.card?.cue) cues.push({ elementId: `${scene.id}.card`, cue: scene.card.cue, field: 'card.cue' });
    if (scene.type === 'focus') {
      scene.mascot.poses.forEach((pose, index) => {
        if (pose.cue) cues.push({ elementId: `${scene.id}.mascot.poses.${index}`, cue: pose.cue, field: `mascot.poses.${index}.cue` });
      });
    }
  }
  return cues;
}

export function parseWordTimingsFile(input: unknown, file: string): { wordTimings: TimedWord[]; voiceoverDurationSec?: number } {
  const parsed = WordTimingsFileSchema.safeParse(input);
  if (!parsed.success) {
    throw new ScenesValidationError(parsed.error.issues.map((issue) => `${file}: field ${issue.path.join('.') || 'document'}: ${issue.message}`));
  }
  return parsed.data;
}

export function parseScenesDocument(input: unknown, file: string): ScenesDocument {
  const parsed = ScenesDocumentSchema.safeParse(input);
  if (!parsed.success) {
    throw new ScenesValidationError(parsed.error.issues.map((issue) => formatSchemaIssue(issue, input, file)));
  }
  return parsed.data;
}

export function validateScenesDocument(input: unknown, context: ScenesValidationContext): ScenesValidationResult {
  const document = parseScenesDocument(input, context.file);
  if (!Number.isFinite(context.audioDurationSec) || context.audioDurationSec <= 0) {
    throw new ScenesValidationError([`${context.file}: field inputs.audio: audio duration must be finite and positive.`]);
  }

  const errors: string[] = [];
  const seenIds = new Set<string>();
  document.scenes.forEach((scene) => {
    if (seenIds.has(scene.id)) errors.push(`${context.file}: scene ${scene.id} field id: scene IDs must be unique.`);
    seenIds.add(scene.id);
  });
  if (errors.length > 0) throw new ScenesValidationError(errors);

  const resolvedById = new Map<string, CueReportEntry[]>();
  const fieldByElementId = new Map<string, string>();
  const reportCues: CueReportEntry[] = [];
  for (let sceneIndex = 0; sceneIndex < document.scenes.length; sceneIndex += 1) {
    const scene = document.scenes[sceneIndex]!;
    const entries: CueReportEntry[] = [];
    for (const source of cuesForScene(scene)) {
      if ('atSec' in source.cue && (sceneIndex !== 0 || source.field !== 'start')) {
        errors.push(`${context.file}: scene ${scene.id} field ${source.field}: atSec is allowed only for the first scene start.`);
        continue;
      }
      try {
        const resolved = resolveCue(source.cue, context.wordTimings, document.fps, {
          file: context.file,
          sceneId: scene.id,
          field: source.field,
        });
        const warning = 'word' in source.cue && resolved.matchedWord
          && source.cue.word.normalize('NFC').toLocaleLowerCase('vi') !== resolved.matchedWord.normalize('NFC').toLocaleLowerCase('vi')
          ? `Cue ${JSON.stringify(source.cue.word)} matched aligned token ${JSON.stringify(resolved.matchedWord)} after punctuation normalization.`
          : undefined;
        const cue = { ...resolved, elementId: source.elementId };
        if (warning) cue.warning = warning;
        entries.push(cue);
        reportCues.push(cue);
        fieldByElementId.set(source.elementId, source.field);
      } catch (error) {
        errors.push(error instanceof Error ? error.message : `${context.file}: scene ${scene.id} field ${source.field}: ${String(error)}`);
      }
    }
    resolvedById.set(scene.id, entries);
  }
  if (errors.length > 0) throw new ScenesValidationError(errors);

  const starts = document.scenes.map((scene) => {
    const start = resolvedById.get(scene.id)?.find((cue) => cue.elementId === `${scene.id}.start`);
    return { scene, cue: start! };
  });
  if (starts[0]!.cue.startFrame !== 0) {
    errors.push(`${context.file}: scene ${starts[0]!.scene.id} field start: first scene must start at frame zero.`);
  }
  for (let index = 0; index < starts.length; index += 1) {
    const { scene, cue } = starts[index]!;
    if (cue.appearSec >= context.audioDurationSec) {
      errors.push(`${context.file}: scene ${scene.id} field start: scene start must be before the ${context.audioDurationSec}s audio end.`);
    }
    if (index > 0) {
      const previous = starts[index - 1]!;
      if (cue.appearSec <= previous.cue.appearSec) {
        errors.push(`${context.file}: scene ${scene.id} field start: scene starts must be strictly increasing after cue offsets.`);
      }
      if (cue.startFrame <= previous.cue.startFrame) {
        errors.push(`${context.file}: scene ${scene.id} field start: scene starts must map to distinct increasing frames.`);
      }
    }
  }
  if (errors.length > 0) throw new ScenesValidationError(errors);

  for (let index = 0; index < starts.length; index += 1) {
    const { scene, cue: sceneStart } = starts[index]!;
    const next = starts[index + 1];
    const sceneEndSec = next?.cue.appearSec ?? context.audioDurationSec;
    const sceneEndFrame = next?.cue.startFrame ?? Math.ceil(context.audioDurationSec * document.fps);
    for (const cue of resolvedById.get(scene.id) ?? []) {
      if (cue.elementId === `${scene.id}.start`) continue;
      const inSceneWindow = cue.appearSec >= sceneStart.appearSec
        && cue.appearSec < sceneEndSec
        && cue.startFrame >= sceneStart.startFrame
        && cue.startFrame < sceneEndFrame;
      cue.inWindow = cue.inWindow === true && inSceneWindow;
      if (!inSceneWindow) {
        errors.push(`${context.file}: scene ${scene.id} field ${fieldByElementId.get(cue.elementId) ?? cue.elementId}: element cue must appear within its scene window [${sceneStart.appearSec}, ${sceneEndSec}).`);
      }
    }
  }
  if (errors.length > 0) throw new ScenesValidationError(errors);

  const resolvedScenes = starts.map(({ scene, cue }, index): ResolvedScene => {
    const next = starts[index + 1];
    const endFrame = next ? next.cue.startFrame : Math.ceil(context.audioDurationSec * document.fps);
    if (endFrame <= cue.startFrame) {
      throw new ScenesValidationError([`${context.file}: scene ${scene.id} field start: scene duration must be at least one frame.`]);
    }
    return {
      id: scene.id,
      scene,
      startSec: cue.appearSec,
      startFrame: cue.startFrame,
      endFrame,
      cues: Object.fromEntries(resolvedById.get(scene.id)!.map((entry) => [entry.elementId, entry])),
    };
  });

  const warnings = reportCues.flatMap((cue) => cue.warning ? [{ elementId: cue.elementId, message: cue.warning }] : []);
  return { document, resolvedScenes, cues: reportCues, warnings };
}
