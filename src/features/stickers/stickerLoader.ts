import { id } from '../../i18n';

export const BLOCKPHOTO_STICKER_MIME = 'application/x-blockphoto-sticker';

export interface LoadedStickerAsset {
  src: string;
  name: string;
  naturalWidth: number;
  naturalHeight: number;
  catalogId?: string;
}

const MAX_STICKER_BYTES = 10 * 1024 * 1024;

function decodeDataUrlDimensions(
  dataUrl: string,
  name: string,
): Promise<LoadedStickerAsset> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve({
        src: dataUrl,
        name,
        naturalWidth: Math.max(1, img.naturalWidth),
        naturalHeight: Math.max(1, img.naturalHeight),
      });
    };
    img.onerror = () => reject(new Error(id.editor.stickers.loader.decodeFailed(name)));
    img.src = dataUrl;
  });
}

/**
 * Converts a local image File or Blob (PNG, WebP, GIF, JPG) into a local
 * CORS-safe data URL while preserving full alpha transparency.
 */
export function loadStickerFromBlob(
  blob: Blob,
  fallbackName = 'Stiker',
): Promise<LoadedStickerAsset> {
  return new Promise((resolve, reject) => {
    if (blob.type && !blob.type.startsWith('image/')) {
      reject(new Error(id.editor.stickers.loader.unsupportedFile(fallbackName)));
      return;
    }
    if (blob.size > MAX_STICKER_BYTES) {
      reject(new Error(id.editor.stickers.loader.tooLarge(fallbackName)));
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (!dataUrl.startsWith('data:image/')) {
        reject(new Error(id.editor.stickers.loader.invalidImage(fallbackName)));
        return;
      }
      decodeDataUrlDimensions(dataUrl, fallbackName).then(resolve, reject);
    };
    reader.onerror = () => reject(new Error(id.editor.stickers.loader.readFailed(fallbackName)));
    reader.readAsDataURL(blob);
  });
}

/**
 * Loads an image URL into a local CORS-safe data URL so Canvas 2D export never
 * becomes tainted. If the remote host blocks CORS, throws an actionable message.
 */
export async function loadStickerFromUrl(
  url: string,
  fallbackName = 'Dropped Sticker',
): Promise<LoadedStickerAsset> {
  const trimmed = url.trim();
  if (!trimmed) {
    throw new Error('Empty sticker URL.');
  }

  if (trimmed.startsWith('data:image/')) {
    return decodeDataUrlDimensions(trimmed, fallbackName);
  }

  if (!/^https?:\/\//i.test(trimmed) && !trimmed.startsWith('blob:')) {
    throw new Error('Unsupported sticker URL scheme.');
  }

  // Attempt 1: CORS fetch -> Blob -> Data URL (preserves PNG/WebP alpha cleanly)
  try {
    const res = await fetch(trimmed, { mode: 'cors' });
    if (res.ok) {
      const blob = await res.blob();
      if (blob.type.startsWith('image/')) {
        const fileName = trimmed.split('/').pop()?.split('?')[0] || fallbackName;
        return await loadStickerFromBlob(blob, fileName);
      }
    }
  } catch {
    // Fall through to crossOrigin Image attempt
  }

  // Attempt 2: <img crossOrigin="anonymous"> -> offscreen PNG data URL
  try {
    return await new Promise<LoadedStickerAsset>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, img.naturalWidth);
          canvas.height = Math.max(1, img.naturalHeight);
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('Canvas context unavailable.'));
            return;
          }
          ctx.drawImage(img, 0, 0);
          const dataUrl = canvas.toDataURL('image/png');
          resolve({
            src: dataUrl,
            name: fallbackName,
            naturalWidth: canvas.width,
            naturalHeight: canvas.height,
          });
        } catch {
          reject(new Error('CORS_BLOCKED'));
        }
      };
      img.onerror = () => reject(new Error('CORS_BLOCKED'));
      img.src = trimmed;
    });
  } catch {
    throw new Error(
      'This cross-origin image blocks direct CORS access for Canvas export. Right-click "Copy Image" on Seukku, then press Ctrl+V / Cmd+V (or click Paste Sticker) here.',
    );
  }
}

/**
 * Extracts an image URL from a browser DataTransfer payload (`text/html`,
 * `text/uri-list`, or `text/plain`).
 */
export function extractImageUrlFromDataTransfer(dt: DataTransfer): string | null {
  const html = dt.getData?.('text/html') ?? '';
  if (html) {
    const srcMatch = html.match(/<img[^>]+src=["']([^"']+)["']/i);
    if (srcMatch?.[1]) {
      return srcMatch[1].replace(/&amp;/g, '&');
    }
  }

  const uriList = dt.getData?.('text/uri-list') ?? '';
  if (uriList) {
    const firstUri = uriList
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line && !line.startsWith('#'));
    if (firstUri && (/^https?:\/\//i.test(firstUri) || firstUri.startsWith('data:image/'))) {
      return firstUri;
    }
  }

  const plain = (dt.getData?.('text/plain') ?? '').trim();
  if (
    plain &&
    (/^data:image\//i.test(plain) ||
      (/^https?:\/\/\S+$/i.test(plain) && /\.(png|webp|gif|jpe?g|svg)(\?.*)?$/i.test(plain)))
  ) {
    return plain;
  }

  return null;
}

/**
 * Extracts and converts dropped image files, clipboard blobs, or accessible
 * image URLs from a DataTransfer into CORS-safe local sticker assets.
 */
export async function loadStickersFromDataTransfer(
  dt: DataTransfer,
): Promise<LoadedStickerAsset[]> {
  const assets: LoadedStickerAsset[] = [];

  const catalogPayload = dt.getData?.(BLOCKPHOTO_STICKER_MIME) ?? '';
  if (catalogPayload) {
    try {
      const parsed = JSON.parse(catalogPayload) as {
        id?: string;
        src?: string;
        name?: string;
        w?: number;
        h?: number;
      };
      if (parsed.src) {
        return [
          {
            src: parsed.src,
            name: parsed.name || 'Sticker',
            naturalWidth: Math.max(1, parsed.w || 360),
            naturalHeight: Math.max(1, parsed.h || 360),
            catalogId: parsed.id,
          },
        ];
      }
    } catch {
      // Ignore malformed custom drag payload
    }
  }

  if (dt.files && dt.files.length > 0) {
    for (const file of Array.from(dt.files)) {
      if (file.type.startsWith('image/')) {
        assets.push(await loadStickerFromBlob(file, file.name || 'Sticker'));
      }
    }
    if (assets.length > 0) return assets;
  }

  if (dt.items && dt.items.length > 0) {
    for (const item of Array.from(dt.items)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const blob = item.getAsFile();
        if (blob) {
          assets.push(await loadStickerFromBlob(blob, 'Pasted Sticker'));
        }
      }
    }
    if (assets.length > 0) return assets;
  }

  const extractedUrl = extractImageUrlFromDataTransfer(dt);
  if (extractedUrl) {
    assets.push(await loadStickerFromUrl(extractedUrl, 'Dropped Sticker'));
  }

  return assets;
}

/**
 * Reads an image or image URL from the system Clipboard API (for the Paste Sticker button).
 */
export async function loadStickerFromClipboardApi(): Promise<LoadedStickerAsset | null> {
  if (typeof navigator === 'undefined' || !navigator.clipboard) {
    throw new Error(
      'Clipboard API is unavailable in this browser context. Press Ctrl+V / Cmd+V directly on this page instead.',
    );
  }

  if (typeof navigator.clipboard.read === 'function') {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const imgType = item.types.find((t) => t.startsWith('image/'));
      if (imgType) {
        const blob = await item.getType(imgType);
        return loadStickerFromBlob(blob, 'Pasted Sticker');
      }
    }
  }

  if (typeof navigator.clipboard.readText === 'function') {
    const text = (await navigator.clipboard.readText()).trim();
    if (/^(https?:\/\/|data:image\/)/i.test(text)) {
      return loadStickerFromUrl(text, 'Pasted Sticker');
    }
  }

  return null;
}
