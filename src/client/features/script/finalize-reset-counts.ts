export type FinalizeResetCounts = { scenes: number; visualFiles: number; audioFiles: number };

type SceneFileReferences = {
  assetFileId?: string | null;
  audioFileId?: string | null;
  sfxFileId?: string | null;
  videoKeyframeFileId?: string | null;
  videoTailFileId?: string | null;
  depthMap?: { fileId: string } | null;
  sfxPrompt?: string;
  motionPrompt?: string;
};

export function isFinalizeResetConflict(status: number | undefined, code: string | undefined): boolean {
  return status === 409 && code === 'SCENES_HAVE_DOWNSTREAM_DATA';
}

export function countFinalizeResetData(scenes: readonly SceneFileReferences[]): FinalizeResetCounts {
  const visualFiles = new Set<string>();
  const audioFiles = new Set<string>();
  for (const scene of scenes) {
    for (const id of [scene.assetFileId, scene.videoKeyframeFileId, scene.videoTailFileId, scene.depthMap?.fileId]) {
      if (id) visualFiles.add(id);
    }
    for (const id of [scene.audioFileId, scene.sfxFileId]) {
      if (id) audioFiles.add(id);
    }
  }
  return { scenes: scenes.length, visualFiles: visualFiles.size, audioFiles: audioFiles.size };
}

export function finalizeResetConfirmationMessage(counts: FinalizeResetCounts): string {
  return `Chốt lại kịch bản sẽ thay thế ${counts.scenes} cảnh, gỡ tham chiếu đến ${counts.visualFiles} tệp hình ảnh/video và ${counts.audioFiles} tệp âm thanh. Thời gian căn chỉnh và các prompt cảnh cũng sẽ bị đặt lại. Các tệp media đã lưu vẫn được giữ trên ổ đĩa. Tiếp tục?`;
}
