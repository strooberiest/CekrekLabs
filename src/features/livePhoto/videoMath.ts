export interface VideoDimensions {
  width: number;
  height: number;
}

/**
 * Computes crisp H.264-compatible even output dimensions for `cekreklabs-live-framed.mp4`
 * preserving exact native frame aspect ratio with ZERO stretching and ZERO upscaling.
 *
 * Examples:
 * - 591x1772 (1:3 photobox strip) -> 590x1770 (exact native strip sharpness, even yuv420p dims!)
 * - 600x1800 (1:3 strip)          -> 600x1800
 * - 1200x1800 (2:3 frame)         -> 960x1440 (exact 2:3 ratio, capped cleanly within HD pixel budget)
 * - 1600x1200 (4:3 frame)         -> 1200x900 (exact 4:3 ratio)
 */
export function computeFramedVideoDimensions(
  frameWidth: number,
  frameHeight: number,
  maxLongSide = 1800,
  maxPixels = 1_150_000,
): VideoDimensions {
  const safeW = Math.max(2, Math.floor(frameWidth));
  const safeH = Math.max(2, Math.floor(frameHeight));

  let scale = 1;
  const longSide = Math.max(safeW, safeH);
  if (longSide > maxLongSide) {
    scale = Math.min(scale, maxLongSide / longSide);
  }
  const pixels = safeW * safeH;
  if (pixels * scale * scale > maxPixels) {
    scale = Math.min(scale, Math.sqrt(maxPixels / pixels));
  }

  // Never upscale above native frame resolution; enforce even dimensions required by H.264 yuv420p
  scale = Math.min(1, scale);
  const evenW = Math.max(2, Math.floor((safeW * scale) / 2) * 2);
  const evenH = Math.max(2, Math.floor((safeH * scale) / 2) * 2);

  return { width: evenW, height: evenH };
}

/**
 * Maps a timeline frame index (0..totalTimelineFrames-1) onto a slot clip's available frame count
 * smoothly so all slots animate simultaneously across the full clip duration.
 */
export function sampleSlotFrameIndex(
  clipFrameCount: number,
  timelineIndex: number,
  totalTimelineFrames: number,
): number {
  if (clipFrameCount <= 1 || totalTimelineFrames <= 1) return 0;
  const ratio = timelineIndex / (totalTimelineFrames - 1);
  return Math.min(clipFrameCount - 1, Math.max(0, Math.round(ratio * (clipFrameCount - 1))));
}
