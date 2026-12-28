export interface PreviewSourceRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * Customer files follow the untouched camera/original orientation. The live and
 * confirmation previews may stay mirror-like for posing, but final frame,
 * print, gallery originals, and Live Photo must agree with the original file.
 */
export const CUSTOMER_OUTPUT_MIRRORED = false;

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
