import { z } from 'zod';

export const MAX_FOCUS_TAG_CODE_POINTS = 32;
export const MAX_NUMBER_CARD_BANNER_CODE_POINTS = 32;

function boundedText(maxCodePoints: number) {
  return z.string().refine(
    (value) => Array.from(value.normalize('NFC')).length <= maxCodePoints,
    `must be at most ${maxCodePoints} Unicode code points after NFC normalization`,
  );
}

const nonEmptyText = z.string().refine((value) => value.trim().length > 0, 'must not be empty');
const assetPath = z.string().min(1).refine((value) => value.trim().length > 0, 'must not be empty');
const accentColor = z.string().regex(/^#[\da-fA-F]{6}$/, 'must be a six-digit hex color');

export const MASCOT_POSES = [
  'base', 'shocked', 'happy', 'magnifier', 'pointing', 'worried', 'sad', 'waving',
  'counting-money', 'shrug', 'thinking', 'idea',
] as const;

export const WordCueSchema = z.object({
  word: nonEmptyText,
  occurrence: z.number().int().min(1).default(1),
  offsetSec: z.number().finite().min(-0.3).max(0.2).default(-0.2),
}).strict();

export const AtSecondCueSchema = z.object({ atSec: z.number().finite().min(0) }).strict();
export const SceneCueSchema = z.union([WordCueSchema, AtSecondCueSchema]);

const StickerItemSchema = z.object({
  asset: assetPath,
  label: nonEmptyText,
  tagText: nonEmptyText.optional(),
  accent: accentColor,
  cue: WordCueSchema.optional(),
  tagCue: WordCueSchema.optional(),
}).strict();

const MascotPoseSchema = z.object({
  pose: z.enum(MASCOT_POSES),
  cue: WordCueSchema.optional(),
}).strict();

const MascotSchema = z.object({
  align: z.enum(['left', 'right']),
  poses: z.array(MascotPoseSchema).min(1),
}).strict().superRefine((mascot, context) => {
  if (mascot.poses[0]?.cue) {
    context.addIssue({ code: 'custom', path: ['poses', 0, 'cue'], message: 'the first pose appears at scene start and must not have a cue' });
  }
  for (let index = 1; index < mascot.poses.length; index += 1) {
    if (!mascot.poses[index]?.cue) {
      context.addIssue({ code: 'custom', path: ['poses', index, 'cue'], message: 'each later pose requires a cue' });
    }
  }
});

const NumberCardContentSchema = z.object({
  label: nonEmptyText,
  value: nonEmptyText,
  detail: z.string(),
  cue: WordCueSchema.optional(),
}).strict();

const StickerRowSceneSchema = z.object({
  id: nonEmptyText,
  type: z.literal('sticker-row'),
  start: SceneCueSchema,
  note: z.string().optional(),
  title: nonEmptyText,
  subtitle: nonEmptyText,
  items: z.array(StickerItemSchema).min(1),
}).strict();

const PhotoSceneSchema = z.object({
  id: nonEmptyText,
  type: z.literal('photo'),
  start: SceneCueSchema,
  note: z.string().optional(),
  photo: z.object({ asset: assetPath, motion: z.literal('slow-zoom') }).strict(),
  headline: nonEmptyText,
  note1: nonEmptyText,
  chips: z.array(z.object({ label: nonEmptyText, accent: accentColor, cue: WordCueSchema.optional() }).strict()).default([]),
  mascot: MascotSchema,
}).strict();

const NumberCardSceneSchema = z.object({
  id: nonEmptyText,
  type: z.literal('number-card'),
  start: SceneCueSchema,
  note: z.string().optional(),
  banner: boundedText(MAX_NUMBER_CARD_BANNER_CODE_POINTS).optional(),
  card: NumberCardContentSchema,
  footer: z.string().optional(),
}).strict().superRefine((scene, context) => {
  if (!scene.banner?.trim() && !scene.card.detail.trim()) {
    context.addIssue({ code: 'custom', path: ['banner'], message: 'banner or card.detail must label the number as illustrative, an assumption, or an estimate' });
  }
});

const FocusSceneSchema = z.object({
  id: nonEmptyText,
  type: z.literal('focus'),
  start: SceneCueSchema,
  note: z.string().optional(),
  headline: nonEmptyText,
  tags: z.array(nonEmptyText.and(boundedText(MAX_FOCUS_TAG_CODE_POINTS))).min(1),
  card: NumberCardContentSchema.optional(),
  mascot: MascotSchema,
}).strict();

export const SceneSchema = z.discriminatedUnion('type', [
  StickerRowSceneSchema,
  PhotoSceneSchema,
  NumberCardSceneSchema,
  FocusSceneSchema,
]);

export const ScenesDocumentSchema = z.object({
  schemaVersion: z.literal(1),
  title: nonEmptyText,
  fps: z.number().int().min(1).max(120),
  width: z.number().int().min(1).max(7680),
  height: z.number().int().min(1).max(4320),
  inputs: z.object({ audio: assetPath, wordTimings: assetPath }).strict(),
  rights: assetPath,
  scenes: z.array(SceneSchema).min(1),
}).strict();

export const WordTimingsFileSchema = z.object({
  wordTimings: z.array(z.object({
    text: nonEmptyText,
    startSec: z.number().finite().min(0),
    endSec: z.number().finite().min(0),
  }).passthrough()),
  voiceoverDurationSec: z.number().finite().positive().optional(),
}).passthrough().superRefine((document, context) => {
  document.wordTimings.forEach((word, index) => {
    if (word.endSec < word.startSec) {
      context.addIssue({ code: 'custom', path: ['wordTimings', index, 'endSec'], message: 'must be at or after startSec' });
    }
  });
});

export type SceneCue = z.infer<typeof SceneCueSchema>;
export type WordCueValue = z.infer<typeof WordCueSchema>;
export type ScenesDocument = z.infer<typeof ScenesDocumentSchema>;
export type BusinessScene = ScenesDocument['scenes'][number];
export type StickerRowScene = Extract<BusinessScene, { type: 'sticker-row' }>;
export type PhotoScene = Extract<BusinessScene, { type: 'photo' }>;
export type NumberCardScene = Extract<BusinessScene, { type: 'number-card' }>;
export type FocusScene = Extract<BusinessScene, { type: 'focus' }>;
export type ApprovedMascotPose = typeof MASCOT_POSES[number];
