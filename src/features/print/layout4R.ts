/**
 * SUN Crack 'N Share 4R Dual-Strip Print Sheet Composer
 *
 * Physical paper: 4R = 4 × 6 inches (pre-perforated vertically down the middle
 * into two identical 2 × 6 inch photo strips).
 * Native 300 DPI canvas: 1200 × 1800 px.
 *
 * This 4R dual-strip layout is used for BOTH printing
 * and the final digital framed photo (`Framed-Photo.png`) in the Private QR Gallery.
 */

export const SHEET_4R_WIDTH = 1200;
export const SHEET_4R_HEIGHT = 1800;

/**
 * 2× archival/download resolution. Printing keeps the native 300-PPI
 * 1200×1800 sheet, while the customer gallery retains more source-photo
 * detail for zooming, sharing, and future reprints.
 */
export const DIGITAL_SHEET_4R_WIDTH = 2400;
export const DIGITAL_SHEET_4R_HEIGHT = 3600;

export interface StripPlacementRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DualStrip4RLayout {
  sheetWidth: number;
  sheetHeight: number;
  leftStrip: StripPlacementRect;
  rightStrip: StripPlacementRect;
}

/**
 * Pure placement geometry placing two identical copies of the final photostrip
 * cleanly edge-to-edge inside the left (0..600) and right (600..1200) halves
 * of a 4R sheet. Photostrip assets are normalized to the matching 1:3 ratio.
 */
export function computeDualStrip4RLayout(
  _stripWidth: number,
  _stripHeight: number,
  sheetWidth = SHEET_4R_WIDTH,
  sheetHeight = SHEET_4R_HEIGHT,
): DualStrip4RLayout {
  const leftWidth = Math.floor(sheetWidth / 2);
  const rightWidth = sheetWidth - leftWidth;

  // Photostrip templates are normalized to a 1:3 ratio, matching each 2×6-inch
  // half of a 4R sheet. Fill both halves edge-to-edge; printer borderless handling
  // belongs to the print driver and must not be baked in as white canvas padding.
  return {
    sheetWidth,
    sheetHeight,
    leftStrip: {
      x: 0,
      y: 0,
      width: leftWidth,
      height: sheetHeight,
    },
    rightStrip: {
      x: leftWidth,
      y: 0,
      width: rightWidth,
      height: sheetHeight,
    },
  };
}

/**
 * Returns the exact pixel dimensions available to one strip on the final 4R sheet.
 * Final compositing must render directly at this size instead of first rendering at
 * a low-resolution frame asset size and enlarging the flattened result afterwards.
 */
export function computePrintStripRenderSize(
  stripWidth: number,
  stripHeight: number,
): { width: number; height: number } {
  const { leftStrip } = computeDualStrip4RLayout(stripWidth, stripHeight);
  return { width: leftStrip.width, height: leftStrip.height };
}

/** Returns the 2× render size for one downloadable/gallery strip. */
export function computeDigitalStripRenderSize(
  stripWidth: number,
  stripHeight: number,
): { width: number; height: number } {
  const { leftStrip } = computeDualStrip4RLayout(
    stripWidth,
    stripHeight,
    DIGITAL_SHEET_4R_WIDTH,
    DIGITAL_SHEET_4R_HEIGHT,
  );
  return { width: leftStrip.width, height: leftStrip.height };
}

/**
 * Composes two identical HD copies of `stripCanvas` onto a 1200×1800px 4R sheet.
 */
export function composeDualStrip4RCanvas(
  stripCanvas: HTMLCanvasElement,
  sheetWidth = SHEET_4R_WIDTH,
  sheetHeight = SHEET_4R_HEIGHT,
): HTMLCanvasElement {
  const layout = computeDualStrip4RLayout(
    stripCanvas.width,
    stripCanvas.height,
    sheetWidth,
    sheetHeight,
  );

  const sheet = document.createElement('canvas');
  sheet.width = layout.sheetWidth;
  sheet.height = layout.sheetHeight;

  const ctx = sheet.getContext('2d');
  if (!ctx) {
    throw new Error('2D Canvas context unavailable for 4R print sheet layout.');
  }

  // Crisp white glossy photo paper base
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, sheet.width, sheet.height);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const { leftStrip, rightStrip } = layout;
  ctx.drawImage(stripCanvas, leftStrip.x, leftStrip.y, leftStrip.width, leftStrip.height);
  ctx.drawImage(stripCanvas, rightStrip.x, rightStrip.y, rightStrip.width, rightStrip.height);

  return sheet;
}
