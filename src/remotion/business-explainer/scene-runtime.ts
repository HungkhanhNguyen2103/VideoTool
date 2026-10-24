import type { ApprovedMascotPose } from './schema';

export function cueIsVisibleAtFrame(frame: number, cueFrame: number | undefined): boolean {
  return cueFrame === undefined || frame >= cueFrame;
}

export function poseForFrame(
  poses: ReadonlyArray<{ pose: ApprovedMascotPose }>,
  cueFrames: ReadonlyArray<number | undefined>,
  frame: number,
): ApprovedMascotPose {
  const firstPose = poses[0]?.pose;
  if (!firstPose) throw new RangeError('A mascot needs at least one pose.');
  let currentPose = firstPose;
  for (let index = 1; index < poses.length; index += 1) {
    const cueFrame = cueFrames[index];
    if (cueFrame !== undefined && frame >= cueFrame) currentPose = poses[index]!.pose;
  }
  return currentPose;
}
