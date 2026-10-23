import { describe, expect, it } from 'vitest';
import type { SceneDoc } from '../project';
import { buildFinalizeScriptBackupFile, hasFinalizeDownstreamData, type FinalizeScriptBackup } from './finalize-script-guard';

const cleanScene = {
  assetFileId: null,
  audioFileId: null,
  sfxFileId: null,
  visualPrompt: '',
  sfxPrompt: '   ',
  motionPrompt: '\t',
  wordTimings: null,
  videoKeyframeFileId: null,
  videoTailFileId: null,
  depthMap: null,
} as SceneDoc;

describe('finalize-specific downstream data guard', () => {
  it('ignores a clean scene and includes the existing split guard conditions', () => {
    expect(hasFinalizeDownstreamData(cleanScene)).toBe(false);
    expect(hasFinalizeDownstreamData({ ...cleanScene, assetFileId: 'image-1' })).toBe(true);
    expect(hasFinalizeDownstreamData({ ...cleanScene, audioFileId: 'audio-1' })).toBe(true);
    expect(hasFinalizeDownstreamData({ ...cleanScene, sfxFileId: 'sfx-1' })).toBe(true);
    expect(hasFinalizeDownstreamData({ ...cleanScene, visualPrompt: 'A saved prompt' })).toBe(true);
  });

  it('builds a reference JSON backup file from an explicit UUID', () => {
    const backup = { formatVersion: 1, projectId: 'project-1', title: 'Test', status: 'assets', version: 2, capturedAt: '2026-10-23T00:00:00.000Z', chapters: [], scenes: [] } as FinalizeScriptBackup;
    const file = buildFinalizeScriptBackupFile(backup, '00000000-0000-4000-8000-000000000000');
    expect(file).toMatchObject({ projectId: 'project-1', originalName: 'finalize-script-backup-00000000-0000-4000-8000-000000000000.json', mimeType: 'application/json', purpose: 'reference' });
    expect(JSON.parse(file.buffer.toString('utf8'))).toEqual(backup);
  });

  it('guards a non-empty SFX prompt', () => expect(hasFinalizeDownstreamData({ ...cleanScene, sfxPrompt: '  footsteps  ' })).toBe(true));

  it('guards a non-empty motion prompt', () => expect(hasFinalizeDownstreamData({ ...cleanScene, motionPrompt: '  slow pan  ' })).toBe(true));

  it('also protects alignment and video or depth-map file references', () => {
    expect(hasFinalizeDownstreamData({ ...cleanScene, wordTimings: {} as NonNullable<SceneDoc['wordTimings']> })).toBe(true);
    expect(hasFinalizeDownstreamData({ ...cleanScene, videoKeyframeFileId: 'keyframe-1' })).toBe(true);
    expect(hasFinalizeDownstreamData({ ...cleanScene, videoTailFileId: 'tail-1' })).toBe(true);
    expect(hasFinalizeDownstreamData({ ...cleanScene, depthMap: { assetFileId: 'image-1', fileId: 'depth-1', score: 0.9 } })).toBe(true);
  });
});
