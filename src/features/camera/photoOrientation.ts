export interface PreviewSourceRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * The accepted confirmation is the customer-facing left/right contract.
 * Both USB still and video capture bake one mirror into that preview. Apply
 * the same mirror to untouched sources for frame/print/gallery and Live Photo;
 * never rewrite original bytes or mirror frame artwork, stickers, or idols.
 */
export const CUSTOMER_OUTPUT_MIRRORED = true;

/** A source may already carry the desired mirror (preview or transcoded clip). */
export function requiredPhotoMirror(desiredMirrored: boolean, alreadyMirrored = false): boolean {
  return desiredMirrored !== alreadyMirrored;
}

/** Draws the customer-facing camera preview in a fixed mirror orientation. */
export function drawMirroredCameraPreview(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sourceRect: PreviewSourceRect,
  outputWidth: number,
  outputHeight: number,
): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, outputWidth, outputHeight);
  ctx.translate(outputWidth, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(
    source,
    sourceRect.sx,
    sourceRect.sy,
    sourceRect.sw,
    sourceRect.sh,
    0,
    0,
    outputWidth,
    outputHeight,
  );
  ctx.restore();
}
