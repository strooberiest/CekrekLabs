/**
 * CekrekLabs — Isolated Gallery Storage & Read-Only Public Serving
 *
 * Zero coupling to `boothService.mjs`, `ffmpegService.mjs`, or `paymentService.mjs`.
 * Safe for import by `galleryPublicServer.mjs` and `adminPublicServer.mjs`.
 *
 * Storage root resolution (never assumes `.booth-runtime` in container deployments):
 *   1. `CEKREKLABS_GALLERY_DIR` (preferred explicit HDD bind mount, e.g. `/app/.gallery-runtime`)
 *   2. `GALLERY_DATA_DIR` (alias)
 *   3. Local booth fallback: `<cwd>/.booth-runtime` (local Mac development only)
 *
 * Layout inside storage root:
 *   - `<root>/galleries/<tokenHash>.json`
 *   - `<root>/sessions/<sessionId>/*`
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 180;
const rateBuckets = new Map();

export function getGalleryPaths() {
  const explicitRoot = process.env.CEKREKLABS_GALLERY_DIR || process.env.GALLERY_DATA_DIR;
  const baseDir = explicitRoot
    ? path.resolve(explicitRoot)
    : path.resolve(process.cwd(), '.booth-runtime');
  return {
    baseDir,
    galleriesDir: path.join(baseDir, 'galleries'),
    sessionsDir: path.join(baseDir, 'sessions'),
    isExplicitMount: Boolean(explicitRoot),
  };
}

export function hashGalleryToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

export function isValidTokenSyntax(token) {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{22,128}$/.test(token);
}

export function getGalleryRecordPath(tokenHash) {
  const { galleriesDir } = getGalleryPaths();
  return path.join(galleriesDir, `${tokenHash}.json`);
}

export function loadGalleryByToken(token) {
  if (!isValidTokenSyntax(token)) return null;
  const tokenHash = hashGalleryToken(token);
  const filePath = getGalleryRecordPath(tokenHash);
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

export function listAllGalleriesMetadata() {
  const { galleriesDir } = getGalleryPaths();
  if (!fs.existsSync(galleriesDir)) return [];
  const now = Date.now();
  const publicBaseUrl = String(process.env.PUBLIC_GALLERY_BASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const out = [];
  for (const file of fs.readdirSync(galleriesDir)) {
    if (!file.endsWith('.json')) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(galleriesDir, file), 'utf8'));
      if (!parsed || !parsed.tokenHash) continue;
      const assets = Array.isArray(parsed.assets) ? parsed.assets : [];
      const totalBytes = assets.reduce((sum, a) => sum + (Number(a.sizeBytes ?? a.size) || 0), 0);
      const isExpired = Boolean(parsed.expiresAt && now >= Number(parsed.expiresAt));
      const rawToken =
        typeof parsed.galleryToken === 'string' && isValidTokenSyntax(parsed.galleryToken)
          ? parsed.galleryToken
          : null;
      const localPath = isExpired
        ? null
        : rawToken
          ? `/gallery/${rawToken}`
          : typeof parsed.localPath === 'string' && parsed.localPath.startsWith('/gallery/')
            ? parsed.localPath
            : null;
      const publicUrl = isExpired
        ? null
        : rawToken && publicBaseUrl
          ? `${publicBaseUrl}/gallery/${rawToken}`
          : typeof parsed.publicUrl === 'string' && parsed.publicUrl.trim()
            ? parsed.publicUrl.trim()
            : null;
      out.push({
        tokenHash: parsed.tokenHash,
        sessionId: parsed.sessionId,
        sessionCode: typeof parsed.sessionCode === 'string' ? parsed.sessionCode : null,
        frameName: typeof parsed.frameName === 'string' ? parsed.frameName : null,
        createdAt: Number(parsed.createdAt || 0),
        completedAt: Number(parsed.completedAt || parsed.createdAt || 0),
        expiresAt: Number(parsed.expiresAt || 0),
        fileCount: assets.length,
        totalBytes,
        uploadStatus: parsed.uploadStatus || 'ready',
        galleryStatus: isExpired ? 'expired' : parsed.galleryStatus || 'active',
        publicUrl,
        localPath,
        autoDeleteScheduled: true,
      });
    } catch {
      // Ignore corrupt gallery record
    }
  }
  out.sort((a, b) => b.createdAt - a.createdAt);
  return out;
}

export function deleteGalleryPhysicallyByTokenHash(tokenHash) {
  if (!tokenHash || !/^[a-f0-9]{16,128}$/i.test(String(tokenHash))) return false;
  const recordPath = getGalleryRecordPath(tokenHash);
  if (!fs.existsSync(recordPath)) return false;
  const { sessionsDir } = getGalleryPaths();
  try {
    const parsed = JSON.parse(fs.readFileSync(recordPath, 'utf8'));
    if (parsed?.sessionId) {
      const sessionDir = path.resolve(sessionsDir, String(parsed.sessionId));
      if (sessionDir.startsWith(sessionsDir + path.sep) && fs.existsSync(sessionDir)) {
        fs.rmSync(sessionDir, { recursive: true, force: true });
      }
    }
  } catch {
    // Best-effort cleanup
  }
  fs.rmSync(recordPath, { force: true });
  return true;
}

// ============================================================================
// LOSSLESS STORE ZIP ARCHIVER (Zero Recompression — Pure Node.js)
// ============================================================================

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Builds a lossless STORE (method 0) ZIP archive Buffer from
 * `{ name, filePath }[]` or `{ name, data: Buffer }[]`.
 */
export function buildLosslessZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  for (const entry of entries) {
    let data = null;
    if (Buffer.isBuffer(entry.data)) {
      data = entry.data;
    } else if (entry.filePath && fs.existsSync(entry.filePath)) {
      data = fs.readFileSync(entry.filePath);
    }
    if (!data) continue;

    const nameBuf = Buffer.from(entry.name, 'utf8');
    const crc = computeCrc32(data);
    const size = data.length;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(size, 18);
    localHeader.writeUInt32LE(size, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, data);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(size, 20);
    centralHeader.writeUInt32LE(size, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + data.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(centralParts.length / 2, 8);
  eocd.writeUInt16LE(centralParts.length / 2, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

function getClientIp(req) {
  const xff = req?.headers?.['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0].trim();
  return req?.socket?.remoteAddress || '127.0.0.1';
}

function isRateLimited(req) {
  const ip = getClientIp(req);
  const now = Date.now();
  const entry = rateBuckets.get(ip);
  if (!entry || now > entry.resetAt) {
    rateBuckets.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_LIMIT_MAX_REQUESTS;
}

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.end(JSON.stringify(payload));
}

const PREVIEW_MIME_BY_EXT = new Map([
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.png', 'image/png'],
  ['.webp', 'image/webp'],
]);

/** Resolve an existing lightweight preview while keeping filesystem paths private. */
function resolveAssetPreview(sessionDir, asset) {
  const candidates = [];
  if (asset?.kind === 'framed_photo') {
    candidates.push('framed-preview.webp', 'framed-preview.jpg', 'framed-preview.jpeg', 'framed-preview.png');
  } else if (asset?.kind === 'original_photo') {
    const match = /^original-(\d+)$/.exec(String(asset.key || ''));
    if (match) {
      const number = String(Number(match[1])).padStart(2, '0');
      for (const ext of ['webp', 'jpg', 'jpeg', 'png']) {
        candidates.push(path.join('previews', `original-${number}-preview.${ext}`));
      }
    }
  }

  for (const relPath of candidates) {
    const fullPath = path.resolve(sessionDir, relPath);
    if (!fullPath.startsWith(sessionDir + path.sep) || !fs.existsSync(fullPath)) continue;
    const mimeType = PREVIEW_MIME_BY_EXT.get(path.extname(fullPath).toLowerCase());
    if (mimeType) return { fullPath, mimeType };
  }
  return null;
}

export function toPublicGalleryPayload(record, rawToken) {
  const now = Date.now();
  const remainingMs = Math.max(0, Number(record.expiresAt || 0) - now);
  const { sessionsDir } = getGalleryPaths();
  const safeSessionId = path.basename(String(record.sessionId || ''));
  const sessionDir = path.resolve(sessionsDir, safeSessionId);
  return {
    sessionId: record.sessionId,
    frameName: record.frameName || 'CekrekLabs',
    createdAt: record.createdAt,
    completedAt: record.completedAt || record.createdAt,
    expiresAt: record.expiresAt,
    remainingMs,
    expired: now >= Number(record.expiresAt || 0) || record.galleryStatus === 'expired',
    assetCount: Array.isArray(record.assets) ? record.assets.length : 0,
    assets: (record.assets || []).map((a) => {
      const hasPreview = Boolean(safeSessionId && resolveAssetPreview(sessionDir, a));
      return {
        key: a.key,
        kind: a.kind,
        badge: a.badge || null,
        label: a.label,
        filename: a.filename,
        mimeType: a.mimeType,
        size: a.size,
        url: `/api/gallery/${encodeURIComponent(rawToken)}/file/${encodeURIComponent(a.key)}`,
        thumbnailUrl: hasPreview
          ? `/api/gallery/${encodeURIComponent(rawToken)}/preview/${encodeURIComponent(a.key)}`
          : null,
        downloadUrl: `/api/gallery/${encodeURIComponent(rawToken)}/file/${encodeURIComponent(a.key)}?download=1`,
      };
    }),
    downloadAllUrl: `/api/gallery/${encodeURIComponent(rawToken)}/download-all`,
  };
}

/**
 * Pure read-only handler for `/api/gallery/:secureToken*`.
 * Never accepts uploads or mutations. Never imports FFmpeg or paymentService.
 */
export async function handlePublicGalleryApiRequest(req, res) {
  const urlObj = new URL(req.url || '/', 'http://localhost');
  const pathname = urlObj.pathname;

  if (!pathname.startsWith('/api/gallery/')) {
    return false;
  }

  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method tidak diizinkan.' });
    return true;
  }

  if (isRateLimited(req)) {
    sendJson(res, 429, { error: 'Terlalu banyak permintaan. Coba lagi sebentar.' });
    return true;
  }

  const parts = pathname.replace(/^\/api\/gallery\//, '').split('/').filter(Boolean);
  const rawToken = decodeURIComponent(parts[0] || '');

  if (!isValidTokenSyntax(rawToken)) {
    sendJson(res, 404, { error: 'Galeri tidak ditemukan.' });
    return true;
  }

  const record = loadGalleryByToken(rawToken);
  if (!record) {
    sendJson(res, 404, { error: 'Galeri tidak ditemukan.' });
    return true;
  }

  if (Date.now() >= Number(record.expiresAt || 0) || record.galleryStatus === 'expired') {
    sendJson(res, 410, {
      expired: true,
      error: 'Masa penyimpanan foto telah berakhir. Galeri ini sudah tidak tersedia.',
    });
    return true;
  }

  if (record.overtimeLocked === true) {
    sendJson(res, 402, {
      code: 'OVERTIME_PAYMENT_REQUIRED',
      error: 'Pembayaran overtime diperlukan sebelum membuka galeri ini.',
    });
    return true;
  }

  const { sessionsDir } = getGalleryPaths();
  const safeSessionId = path.basename(String(record.sessionId || ''));
  const sessionDir = path.resolve(sessionsDir, safeSessionId);
  if (!safeSessionId || !sessionDir.startsWith(sessionsDir + path.sep)) {
    sendJson(res, 404, { error: 'Galeri tidak ditemukan.' });
    return true;
  }

  // 1) GET /api/gallery/:token
  if (parts.length === 1) {
    sendJson(res, 200, {
      ok: true,
      gallery: toPublicGalleryPayload(record, rawToken),
    });
    return true;
  }

  // 2) GET /api/gallery/:token/preview/:assetKey
  if (parts.length === 3 && parts[1] === 'preview') {
    const assetKey = decodeURIComponent(parts[2]);
    const asset = (record.assets || []).find((a) => a.key === assetKey);
    const preview = asset ? resolveAssetPreview(sessionDir, asset) : null;
    if (!preview) {
      sendJson(res, 404, { error: 'Preview tidak ditemukan pada galeri ini.' });
      return true;
    }

    const stat = fs.statSync(preview.fullPath);
    res.statusCode = 200;
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Content-Type', preview.mimeType);
    res.setHeader('Content-Length', String(stat.size));
    fs.createReadStream(preview.fullPath).pipe(res);
    return true;
  }

  // 3) GET /api/gallery/:token/file/:assetKey
  if (parts.length === 3 && parts[1] === 'file') {
    const assetKey = decodeURIComponent(parts[2]);
    const asset = (record.assets || []).find((a) => a.key === assetKey);
    if (!asset) {
      sendJson(res, 404, { error: 'File tidak ditemukan pada galeri ini.' });
      return true;
    }

    const fullPath = path.resolve(sessionDir, asset.relPath);
    if (!fullPath.startsWith(sessionDir + path.sep) || !fs.existsSync(fullPath)) {
      sendJson(res, 404, { error: 'File media sudah tidak tersedia.' });
      return true;
    }

    const stat = fs.statSync(fullPath);
    const forceDownload = urlObj.searchParams.get('download') === '1';

    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', asset.mimeType);
    if (forceDownload) {
      res.setHeader('Content-Disposition', `attachment; filename="${asset.filename}"`);
    }

    const rangeHeader = req.headers?.range;
    if (rangeHeader && typeof rangeHeader === 'string') {
      const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (m) {
        const start = m[1] ? Number(m[1]) : 0;
        const end = m[2] ? Math.min(stat.size - 1, Number(m[2])) : stat.size - 1;
        if (start >= 0 && start <= end && end < stat.size) {
          res.statusCode = 206;
          res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
          res.setHeader('Content-Length', String(end - start + 1));
          fs.createReadStream(fullPath, { start, end }).pipe(res);
          return true;
        }
      }
    }

    res.statusCode = 200;
    res.setHeader('Content-Length', String(stat.size));
    fs.createReadStream(fullPath).pipe(res);
    return true;
  }

  // 3) GET /api/gallery/:token/download-all
  if (parts.length === 2 && parts[1] === 'download-all') {
    const entries = (record.assets || [])
      .map((a) => ({
        name: a.zipPath,
        filePath: path.resolve(sessionDir, a.relPath),
      }))
      .filter((e) => e.filePath.startsWith(sessionDir + path.sep) && fs.existsSync(e.filePath));

    if (entries.length === 0) {
      sendJson(res, 404, { error: 'Belum ada file yang tersedia untuk diunduh.' });
      return true;
    }

    const zipBuf = buildLosslessZipBuffer(entries);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="CekrekLabs-Session.zip"');
    res.setHeader('Content-Length', String(zipBuf.length));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.end(zipBuf);
    return true;
  }

  sendJson(res, 404, { error: 'Endpoint galeri tidak ditemukan.' });
  return true;
}
