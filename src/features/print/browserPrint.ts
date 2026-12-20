/**
 * Prints the 4R sheet on the laptop the booth runs on, through Chrome itself.
 *
 * Chrome started with `--kiosk-printing` prints without asking, on the system's
 * default printer. Chrome never reports whether the paper came out, so callers
 * must not claim that printing finished.
 */
import type { PrintJobState } from '../delivery/types';

/** Millimetres a borderless printer pushes off each edge of the paper. */
export interface PrintCrop {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const NO_CROP: PrintCrop = { top: 0, right: 0, bottom: 0, left: 0 };
/** Measured on the booth's HP Smart Tank 583 with borderless 4x6 photo paper. */
const DEFAULT_CROP: PrintCrop = { top: 1, right: 3.5, bottom: 4, left: 2 };
export const MAX_CROP_MM = 8;

/** `browser`: this laptop's own printer. `server`: the booth service's printer. */
export type PrintTarget = 'browser' | 'server';

const TARGET_KEY = 'cekreklabs-print-target';
const CROP_KEY = 'cekreklabs-print-crop';
const PRINTED_KEY = 'cekreklabs-printed-session';
const FRAME_LIFETIME_MS = 60_000;

// The sheet is fitted inside what the printer leaves visible. A full-size copy behind it
// fills the cut-off edge, so paper that feeds slightly askew shows no white line.
const sheetHtml = ({ top, right, bottom, left }: PrintCrop) => `<!DOCTYPE html>
<title>CekrekLabs 4R</title><style>
@page { size: 4in 6in; margin: 0 }
html, body { margin: 0 }
body { position: relative; width: 4in; height: 6in; overflow: hidden }
img { position: absolute; top: 0; left: 0; width: 4in; height: 6in }
img + img {
  top: ${top}mm; left: ${left}mm;
  width: calc(4in - ${left + right}mm); height: calc(6in - ${top + bottom}mm);
}
</style><img alt=""><img alt="">`;

export function getPrintTarget(): PrintTarget {
  try {
    return window.localStorage.getItem(TARGET_KEY) === 'browser' ? 'browser' : 'server';
  } catch {
    return 'server';
  }
}

export function setPrintTarget(target: PrintTarget) {
  window.localStorage.setItem(TARGET_KEY, target);
}

/** The desktop icon opens the booth with `?printer=laptop`; an admin's own choice wins. */
export function adoptLaptopPrinter(search = window.location.search) {
  if (new URLSearchParams(search).get('printer') !== 'laptop') return;
  try {
    if (!window.localStorage.getItem(TARGET_KEY)) setPrintTarget('browser');
  } catch {
    // Without storage the choice cannot be kept; Admin → Printer still works.
  }
}

export function getPrintCrop(): PrintCrop {
  try {
    const stored = JSON.parse(window.localStorage.getItem(CROP_KEY) ?? '{}') as Partial<PrintCrop>;
    const side = (key: keyof PrintCrop) => {
      const mm = stored?.[key];
      return typeof mm === 'number' && mm >= 0 && mm <= MAX_CROP_MM ? mm : DEFAULT_CROP[key];
    };
    return { top: side('top'), right: side('right'), bottom: side('bottom'), left: side('left') };
  } catch {
    return DEFAULT_CROP;
  }
}

export function setPrintCrop(crop: PrintCrop) {
  window.localStorage.setItem(CROP_KEY, JSON.stringify(crop));
}

/** Resolves once Chrome has taken the sheet, not once it is on paper. */
export async function printSheet(sheetUrl: string, crop = NO_CROP): Promise<void> {
  const frame = document.createElement('iframe');
  frame.title = 'Lembar cetak 4R';
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  // Chrome does not print frames that are display: none.
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0';
  document.body.append(frame);
  try {
    const doc = frame.contentDocument;
    if (!doc || !frame.contentWindow) throw new Error('Lembar cetak tidak bisa dibuka.');
    doc.open();
    doc.write(sheetHtml(crop));
    doc.close();
    await Promise.all(
      Array.from(doc.images, (image) => {
        image.src = sheetUrl;
        return image.decode();
      }),
    );
    frame.contentWindow.print();
  } catch (err) {
    frame.remove();
    throw err;
  }
  // Removing the frame right away can cancel a print Chrome is still reading.
  window.setTimeout(() => frame.remove(), FRAME_LIFETIME_MS);
}

/** Prints the 4R sheet kept in a customer's gallery on this laptop's printer. */
export async function printGallerySheet(galleryToken: string): Promise<void> {
  const res = await fetch(`/api/gallery/${encodeURIComponent(galleryToken)}/file/framed-photo`);
  if (!res.ok) {
    const { error } = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(error || `Foto tidak bisa diambil (${res.status}).`);
  }
  const url = URL.createObjectURL(await res.blob());
  try {
    await printSheet(url, getPrintCrop());
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), FRAME_LIFETIME_MS);
  }
}

/** Prints a customer's sheet once, even if the print button is used again. */
export async function printSessionSheet(
  sessionId: string,
  sheetUrl: string,
  onStatus: (partial: Partial<PrintJobState>) => void,
  { reprint = false } = {},
): Promise<void> {
  if (reprint || window.sessionStorage.getItem(PRINTED_KEY) !== sessionId) {
    window.sessionStorage.setItem(PRINTED_KEY, sessionId);
    onStatus({ status: 'printing', completionConfirmed: false, error: null });
    try {
      await printSheet(sheetUrl, getPrintCrop());
    } catch (err) {
      window.sessionStorage.removeItem(PRINTED_KEY);
      onStatus({
        status: 'error',
        completionConfirmed: false,
        error: err instanceof Error ? err.message : String(err),
      });
      return;
    }
  }
  onStatus({ status: 'unknown', completionConfirmed: false, error: null });
}
