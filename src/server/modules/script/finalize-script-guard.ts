import type { ProjectDetail } from '../../../contracts/project';
import type { SceneDoc } from '../project';

export type FinalizeScriptBackup = {
  formatVersion: 1;
  projectId: string;
  title: string;
  status: ProjectDetail['status'];
  version: number;
  capturedAt: string;
  chapters: ProjectDetail['chapters'];
  scenes: ProjectDetail['scenes'];
};

export type FinalizeScriptBackupFile = {
  projectId: string;
  originalName: string;
  mimeType: 'application/json';
  buffer: Buffer;
  purpose: 'reference';
};

/** Builds a deterministic file-store record from a backup and caller-supplied UUID. */
export function buildFinalizeScriptBackupFile(backup: FinalizeScriptBackup, uuid: string): FinalizeScriptBackupFile {
  return {
    projectId: backup.projectId,
    originalName: `finalize-script-backup-${uuid}.json`,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup, null, 2), 'utf8'),
    purpose: 'reference',
  };
}

/** Adds finalization-only prompts and alignment/video/depth references to the scene-split guard's existing checks. */
export function hasFinalizeDownstreamData(scene: SceneDoc): boolean {
  return scene.assetFileId !== null
    || scene.audioFileId !== null
    || scene.sfxFileId !== null
    || scene.visualPrompt.trim() !== ''
    || scene.sfxPrompt.trim() !== ''
    || scene.motionPrompt.trim() !== ''
    || scene.wordTimings !== null
    || scene.videoKeyframeFileId !== null
    || scene.videoTailFileId !== null
    || scene.depthMap !== null;
}
