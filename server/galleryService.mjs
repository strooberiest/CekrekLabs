/**
 * CekrekLabs — Private QR Gallery, Animated GIF Generator, Lossless ZIP Archiver & 7-Day Auto-Cleanup
 *
 * Security & Privacy Guarantees:
 * - 256-bit cryptographically secure random tokens (`crypto.randomBytes(32).toString('base64url')`).
 * - Stored indexed by SHA-256 hash so raw tokens are never exposed in directory listings or logs.
 * - Strictly private unlisted access: no gallery listing, no search, cross-session file access impossible.
 * - Backend validates overtime payment status before issuing or serving gallery assets.
 * - Per-IP rate limiting + `X-Robots-Tag: noindex, nofollow, noarchive`.
 * - Automatic 7-day (168h) expiration using official server time with physical media deletion.
 * - Lossless STORE ZIP builder (zero recompression of PNG, JPEG, GIF, or MP4).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { loadServerEnv, syncServerEnvIfChanged } from './envLoader.mjs';
import { resolveFfmpegBinary } from './ffmpegService.mjs';
import { checkOvertimeLockForOrder } from './paymentService.mjs';

const execFileAsync = promisify(execFile);

const ROOT_DIR = process.cwd();
const RUNTIME_DIR = path.resolve(ROOT_DIR, '.booth-runtime');
const SESSIONS_DIR = path.join(RUNTIME_DIR, 'sessions');
const GALLERIES_DIR = path.join(RUNTIME_DIR, 'galleries');
const GALLERY_TUNNEL_META_FILE = path.join(RUNTIME_DIR, 'gallery-tunnel.json');

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000; // 168 hours
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 90;

loadServerEnv(false);
fs.mkdirSync(GALLERIES_DIR, { recursive: true });

// Per-IP sliding-window rate limiter
const ipRequestTimestamps = new Map();

function isRateLimited(req) {
  const rawIp =
    req.headers?.['cf-connecting-ip'] ||
    req.headers?.['x-forwarded-for'] ||
    req.socket?.remoteAddress ||
    'local';
  const ip = String(Array.isArray(rawIp) ? rawIp[0] : rawIp).split(',')[0].trim();
  const now = Date.now();
  const prev = ipRequestTimestamps.get(ip) || [];
  const recent = prev.filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  recent.push(now);
  ipRequestTimestamps.set(ip, recent);
  return recent.length > RATE_LIMIT_MAX_REQUESTS;
}

function hashGalleryToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function isValidTokenSyntax(token) {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{22,128}$/.test(token);
}

function getGalleryRecordPath(tokenHash) {
  return path.join(GALLERIES_DIR, `${tokenHash}.json`);
}

function saveGalleryRecord(record) {
  fs.mkdirSync(GALLERIES_DIR, { recursive: true });
  record.updatedAt = Date.now();
  const filePath = getGalleryRecordPath(record.tokenHash);
  const tmpPath = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;
  fs.writeFileSync(tmpPath, JSON.stringify(record, null, 2));
  fs.renameSync(tmpPath, filePath);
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

export function findGalleryBySessionId(sessionId) {
  if (!sessionId || !fs.existsSync(GALLERIES_DIR)) return null;
  for (const file of fs.readdirSync(GALLERIES_DIR)) {
    if (!file.endsWith('.json')) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(GALLERIES_DIR, file), 'utf8'));
      if (parsed && parsed.sessionId === sessionId) return parsed;
    } catch {
      // Ignore corrupt record
    }
  }
  return null;
}

export function listAllGalleriesMetadata() {
  if (!fs.existsSync(GALLERIES_DIR)) return [];
  const cfg = getGalleryConfig();
  const now = Date.now();
  const out = [];
  for (const file of fs.readdirSync(GALLERIES_DIR)) {
    if (!file.endsWith('.json')) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(GALLERIES_DIR, file), 'utf8'));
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
        : rawToken && cfg.publicBaseUrl
          ? `${cfg.publicBaseUrl}/gallery/${rawToken}`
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
      // ignore corrupt gallery record
    }
  }
  out.sort((a, b) => b.createdAt - a.createdAt);
  return out;
}

export function deleteGalleryPhysicallyByTokenHash(tokenHash) {
  if (!tokenHash || !/^[a-f0-9]{16,128}$/i.test(String(tokenHash))) return false;
  const recordPath = getGalleryRecordPath(tokenHash);
  if (!fs.existsSync(recordPath)) return false;
  try {
    const parsed = JSON.parse(fs.readFileSync(recordPath, 'utf8'));
    const assetsDir = parsed?.assetsDir;
    if (assetsDir && fs.existsSync(assetsDir)) {
      fs.rmSync(assetsDir, { recursive: true, force: true });
    }
    if (parsed?.zipPath && fs.existsSync(parsed.zipPath)) {
      fs.rmSync(parsed.zipPath, { force: true });
    }
  } catch {
    // best-effort cleanup
  }
  fs.rmSync(recordPath, { force: true });
  return true;
}

export function getGalleryConfig() {
  syncServerEnvIfChanged();
  const retentionDays = Math.max(1, Number(process.env.GALLERY_RETENTION_DAYS || 7));
  const retentionMs = retentionDays * 24 * 60 * 60 * 1000;
  let publicBaseUrl = String(process.env.PUBLIC_GALLERY_BASE_URL || '')
    .trim()
    .replace(/\/+$/, '');

  // If no static domain is set, check if an isolated public gallery tunnel is running
  if (!publicBaseUrl && fs.existsSync(GALLERY_TUNNEL_META_FILE)) {
    try {
      const meta = JSON.parse(fs.readFileSync(GALLERY_TUNNEL_META_FILE, 'utf8'));
      if (typeof meta?.publicBaseUrl === 'string' && meta.publicBaseUrl.startsWith('https://')) {
        publicBaseUrl = meta.publicBaseUrl.replace(/\/+$/, '');
      }
    } catch {
      // Ignore
    }
  }

  const isPublicHttps =
    publicBaseUrl.startsWith('https://') &&
    !/^https:\/\/(localhost|127\.0\.0\.1|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(
      publicBaseUrl,
    );
  const isExplicitLocalhost = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(publicBaseUrl);
  const isUsableGalleryUrl = isPublicHttps || isExplicitLocalhost;

  const storageDriver = String(process.env.GALLERY_STORAGE_DRIVER || 'local')
    .trim()
    .toLowerCase();

  return {
    retentionDays,
    retentionMs: Number.isFinite(retentionMs) ? retentionMs : SEVEN_DAYS_MS,
    publicBaseUrl: isUsableGalleryUrl ? publicBaseUrl : null,
    publicHostConfigured: isUsableGalleryUrl,
    storageDriver,
    s3Configured: Boolean(
      storageDriver === 's3' &&
        process.env.GALLERY_S3_BUCKET &&
        process.env.GALLERY_S3_ACCESS_KEY_ID &&
        process.env.GALLERY_S3_SECRET_ACCESS_KEY,
    ),
  };
}

// ============================================================================
// ANIMATED GIF GENERATOR (FFmpeg two-pass palettegen/paletteuse, looping, no frame)
// ============================================================================

export async function generateAnimatedGifForSession(sessionId, acceptedPhotoFiles = []) {
  const sessionDir = path.join(SESSIONS_DIR, sessionId);
  if (!fs.existsSync(sessionDir)) return null;

  const existingInputs = acceptedPhotoFiles
    .map((f) => (path.isAbsolute(f) ? f : path.join(sessionDir, f)))
    .filter((p) => fs.existsSync(p));

  if (existingInputs.length === 0) return null;

  const ffmpegBin = resolveFfmpegBinary();
  if (!ffmpegBin) return null;

  const gifOutPath = path.join(sessionDir, 'animated-photo.gif');
  const concatListPath = path.join(sessionDir, '.gif-concat.txt');
  const palettePath = path.join(sessionDir, '.gif-palette.png');

  try {
    // 0.75s per pose for crisp, fun animated pose-sequence GIF; repeat last entry per FFmpeg concat demuxer spec
    const lines = [];
    for (const imgPath of existingInputs) {
      const escaped = imgPath.replace(/'/g, "'\\''");
      lines.push(`file '${escaped}'`);
      lines.push('duration 0.75');
    }
    const lastEscaped = existingInputs[existingInputs.length - 1].replace(/'/g, "'\\''");
    lines.push(`file '${lastEscaped}'`);
    fs.writeFileSync(concatListPath, `${lines.join('\n')}\n`, 'utf8');

    const scaleFilter =
      "scale=720:720:force_original_aspect_ratio=decrease:flags=lanczos,pad=ceil(iw/2)*2:ceil(ih/2)*2";

    await execFileAsync(
      ffmpegBin,
      [
        '-y',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        concatListPath,
        '-vf',
        `${scaleFilter},palettegen=stats_mode=diff`,
        palettePath,
      ],
      { timeout: 45_000 },
    );

    await execFileAsync(
      ffmpegBin,
      [
        '-y',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        concatListPath,
        '-i',
        palettePath,
        '-lavfi',
        `${scaleFilter} [x]; [x][1:v] paletteuse=dither=bayer:bayer_scale=3`,
        '-loop',
        '0',
        gifOutPath,
      ],
      { timeout: 60_000 },
    );

    if (fs.existsSync(gifOutPath) && fs.statSync(gifOutPath).size > 0) {
      return gifOutPath;
    }
    return null;
  } catch {
    return null;
  } finally {
    fs.rmSync(concatListPath, { force: true });
    fs.rmSync(palettePath, { force: true });
  }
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
 * Builds a lossless STORE (method 0) ZIP archive Buffer from `{ name, filePath }[]`.
 * Preserves 100% original byte quality of PNG, JPEG, GIF, and MP4 files.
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
    if (!entry.filePath || !fs.existsSync(entry.filePath)) continue;
    const data = fs.readFileSync(entry.filePath);
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const crc = computeCrc32(data);
    const size = data.length;

    // Local file header (30 bytes + name)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(0, 8); // compression method: 0 (STORE / lossless)
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(size, 18);
    localHeader.writeUInt32LE(size, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, data);

    // Central directory header (46 bytes + name)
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

// ============================================================================
// GALLERY ISSUANCE, REFRESH & 7-DAY PHYSICAL CLEANUP
// ============================================================================

function findAssetPreviewPath(sessionDir, asset) {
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
  return candidates
    .map((candidate) => path.resolve(sessionDir, candidate))
    .find((candidate) => candidate.startsWith(sessionDir + path.sep) && fs.existsSync(candidate)) || null;
}

function buildGalleryAssetsForSession(sessionId) {
  const sessionDir = path.join(SESSIONS_DIR, sessionId);
  const assets = [];

  // 1. Final Framed Photo
  const framedPath = path.join(sessionDir, 'digital.png');
  if (fs.existsSync(framedPath)) {
    assets.push({
      key: 'framed-photo',
      kind: 'framed_photo',
      label: 'Foto Bingkai',
      filename: 'Framed-Photo.png',
      zipPath: 'CekrekLabs-Session/Framed-Photo.png',
      relPath: 'digital.png',
      mimeType: 'image/png',
      size: fs.statSync(framedPath).size,
    });
  }

  // 2. Framed Live Photo (MP4) — ONLY Framed Live Photo (no separate RAW MP4 in customer gallery!)
  const liveFramedRel = fs.existsSync(path.join(sessionDir, 'cekreklabs-live-framed.mp4'))
    ? 'cekreklabs-live-framed.mp4'
    : fs.existsSync(path.join(sessionDir, 'live-framed.mp4'))
      ? 'live-framed.mp4'
      : null;
  if (liveFramedRel) {
    const liveFramedPath = path.join(sessionDir, liveFramedRel);
    if (fs.statSync(liveFramedPath).size > 0) {
      assets.push({
        key: 'framed-live-photo',
        kind: 'live_photo',
        badge: 'LIVE',
        label: 'Framed Live Photo',
        filename: 'Framed-Live-Photo.mp4',
        zipPath: 'CekrekLabs-Session/Framed-Live-Photo.mp4',
        relPath: liveFramedRel,
        mimeType: 'video/mp4',
        size: fs.statSync(liveFramedPath).size,
      });
    }
  }

  // 3. Animated GIF
  const gifPath = path.join(sessionDir, 'animated-photo.gif');
  if (fs.existsSync(gifPath) && fs.statSync(gifPath).size > 0) {
    assets.push({
      key: 'animated-gif',
      kind: 'gif',
      badge: 'GIF',
      label: 'Animated GIF',
      filename: 'Animated-Photo.gif',
      zipPath: 'CekrekLabs-Session/Animated-Photo.gif',
      relPath: 'animated-photo.gif',
      mimeType: 'image/gif',
      size: fs.statSync(gifPath).size,
    });
  }

  // 4. ALL Original Photos (accepted, rejected, retaken, removed) in chronological capture order
  const originalsDir = path.join(sessionDir, 'originals');
  if (fs.existsSync(originalsDir)) {
    const files = fs
      .readdirSync(originalsDir)
      .filter((f) => /\.(jpe?g|png|webp)$/i.test(f))
      .sort();
    files.forEach((file, idx) => {
      const fullPath = path.join(originalsDir, file);
      const ext = path.extname(file).toLowerCase() === '.png' ? '.png' : '.jpg';
      const mimeType = ext === '.png' ? 'image/png' : 'image/jpeg';
      const num = String(idx + 1).padStart(3, '0');
      const cleanName = `Photo-${num}${ext}`;
      assets.push({
        key: `original-${num}`,
        kind: 'original_photo',
        label: `Foto Asli #${idx + 1}`,
        filename: cleanName,
        zipPath: `CekrekLabs-Session/Original-Photos/${cleanName}`,
        relPath: path.join('originals', file),
        mimeType,
        size: fs.statSync(fullPath).size,
      });
    });
  }

  return assets;
}

/**
 * Creates (or refreshes) the private 256-bit token gallery for a completed photobox session.
 * Enforces backend overtime lock — never issues a gallery if unpaid overtime exists.
 */
export function createOrRefreshGalleryForSession({
  sessionId,
  frameName = 'CekrekLabs',
  paymentOrderId = null,
  sessionCode = null,
}) {
  if (paymentOrderId) {
    const lock = checkOvertimeLockForOrder(paymentOrderId);
    if (lock?.locked) {
      return {
        ok: false,
        statusCode: 402,
        code: 'OVERTIME_PAYMENT_REQUIRED',
        error: lock.error,
      };
    }
  }

  const cfg = getGalleryConfig();
  const now = Date.now();
  let existing = findGalleryBySessionId(sessionId);
  const assets = buildGalleryAssetsForSession(sessionId);

  if (existing) {
    existing.assets = assets;
    existing.assetCount = assets.length;
    existing.uploadStatus = 'ready';
    existing.galleryStatus = now >= existing.expiresAt ? 'expired' : 'active';
    existing.publicHostConfigured = cfg.publicHostConfigured;
    existing.publicUrl = cfg.publicBaseUrl
      ? `${cfg.publicBaseUrl}/gallery/${existing.galleryToken}`
      : null;
    existing.localPath = `/gallery/${existing.galleryToken}`;
    saveGalleryRecord(existing);
    return { ok: true, gallery: toPublicGalleryInfo(existing, true) };
  }

  const galleryToken = crypto.randomBytes(32).toString('base64url'); // 256-bit entropy
  const tokenHash = hashGalleryToken(galleryToken);
  const code =
    sessionCode ||
    `CL-${new Date(now).toISOString().slice(2, 10).replace(/-/g, '')}-${crypto
      .randomBytes(2)
      .toString('hex')
      .toUpperCase()}`;

  const record = {
    galleryToken,
    tokenHash,
    sessionId,
    sessionCode: code,
    frameName,
    paymentOrderId: paymentOrderId || null,
    createdAt: now,
    completedAt: now,
    expiresAt: now + cfg.retentionMs,
    uploadStatus: 'ready',
    galleryStatus: 'active',
    publicHostConfigured: cfg.publicHostConfigured,
    publicUrl: cfg.publicBaseUrl ? `${cfg.publicBaseUrl}/gallery/${galleryToken}` : null,
    localPath: `/gallery/${galleryToken}`,
    assets,
    assetCount: assets.length,
    updatedAt: now,
  };
  saveGalleryRecord(record);
  return { ok: true, gallery: toPublicGalleryInfo(record, true) };
}

function toPublicGalleryInfo(record, includeToken = false) {
  const cfg = getGalleryConfig();
  const publicUrl = cfg.publicBaseUrl
    ? `${cfg.publicBaseUrl}/gallery/${record.galleryToken}`
    : null;
  return {
    ...(includeToken ? { galleryToken: record.galleryToken } : {}),
    sessionCode: record.sessionCode,
    frameName: record.frameName,
    createdAt: record.createdAt,
    completedAt: record.completedAt,
    expiresAt: record.expiresAt,
    uploadStatus: record.uploadStatus,
    galleryStatus: record.galleryStatus,
    publicHostConfigured: cfg.publicHostConfigured,
    publicUrl,
    localPath: `/gallery/${record.galleryToken}`,
    assetCount: record.assets?.length ?? 0,
    assets: (record.assets || []).map((a) => {
      const sessionDir = path.resolve(SESSIONS_DIR, record.sessionId);
      const hasPreview = Boolean(findAssetPreviewPath(sessionDir, a));
      return {
        key: a.key,
        kind: a.kind,
        badge: a.badge || null,
        label: a.label,
        filename: a.filename,
        mimeType: a.mimeType,
        size: a.size,
        url: `/api/gallery/${encodeURIComponent(record.galleryToken)}/file/${encodeURIComponent(a.key)}`,
        thumbnailUrl: hasPreview
          ? `/api/gallery/${encodeURIComponent(record.galleryToken)}/preview/${encodeURIComponent(a.key)}`
          : null,
        downloadUrl: `/api/gallery/${encodeURIComponent(record.galleryToken)}/file/${encodeURIComponent(a.key)}?download=1`,
      };
    }),
    downloadAllUrl: `/api/gallery/${encodeURIComponent(record.galleryToken)}/download-all`,
  };
}

/**
 * Physically deletes all media files (originals, retakes, framed photo, MP4, GIF, thumbnails, ZIP)
 * for any gallery whose 7-day (168h) retention window has expired.
 * Financial payment records are preserved untouched.
 */
export function cleanupExpiredGalleries(now = Date.now()) {
  if (!fs.existsSync(GALLERIES_DIR)) return { cleaned: 0 };
  let cleaned = 0;

  for (const file of fs.readdirSync(GALLERIES_DIR)) {
    if (!file.endsWith('.json')) continue;
    const recPath = path.join(GALLERIES_DIR, file);
    try {
      const record = JSON.parse(fs.readFileSync(recPath, 'utf8'));
      if (!record || typeof record.expiresAt !== 'number') continue;
      if (now < record.expiresAt) continue;

      // Physically delete all session media files on disk
      if (record.sessionId) {
        const sessionDir = path.join(SESSIONS_DIR, record.sessionId);
        if (fs.existsSync(sessionDir)) {
          fs.rmSync(sessionDir, { recursive: true, force: true });
        }
      }

      if (record.galleryStatus !== 'expired' || (record.assets && record.assets.length > 0)) {
        record.galleryStatus = 'expired';
        record.assets = [];
        record.assetCount = 0;
        record.mediaDeletedAt = now;
        saveGalleryRecord(record);
        cleaned += 1;
      }
    } catch {
      // Ignore corrupt record
    }
  }
  return { cleaned };
}

// Run startup cleanup & periodic 10-minute cleanup (unref so Vitest/CLI exits cleanly)
cleanupExpiredGalleries();
const cleanupTimer = setInterval(() => {
  cleanupExpiredGalleries();
}, 10 * 60 * 1000);
cleanupTimer.unref?.();

// ============================================================================
// HTTP REQUEST HANDLER (/api/gallery/:token*)
// ============================================================================

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.end(JSON.stringify(payload));
}

export async function handleGalleryApiRequest(req, res) {
  const urlObj = new URL(req.url || '/', 'http://localhost');
  const pathname = urlObj.pathname;

  if (!pathname.startsWith('/api/gallery/')) {
    return false;
  }

  if (isRateLimited(req)) {
    sendJson(res, 429, { error: 'Terlalu banyak permintaan. Coba lagi sebentar.' });
    return true;
  }

  // Match /api/gallery/:token, /api/gallery/:token/file/:key, /api/gallery/:token/download-all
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

  // Enforce 7-day automatic expiry using official server time
  if (Date.now() >= record.expiresAt || record.galleryStatus === 'expired') {
    cleanupExpiredGalleries();
    sendJson(res, 410, {
      expired: true,
      error: 'Masa penyimpanan foto telah berakhir. Galeri ini sudah tidak tersedia.',
    });
    return true;
  }

  // Enforce backend overtime lock before serving any gallery metadata or file!
  if (record.paymentOrderId) {
    const lock = checkOvertimeLockForOrder(record.paymentOrderId);
    if (lock?.locked) {
      sendJson(res, 402, {
        code: 'OVERTIME_PAYMENT_REQUIRED',
        error: lock.error,
      });
      return true;
    }
  }

  // Refresh dynamic asset list in case Framed Live MP4 or Animated GIF just finished encoding
  const freshAssets = buildGalleryAssetsForSession(record.sessionId);
  if (freshAssets.length !== (record.assets?.length ?? 0)) {
    record.assets = freshAssets;
    record.assetCount = freshAssets.length;
    saveGalleryRecord(record);
  }

  // 1) GET /api/gallery/:token — Private gallery metadata & ordered asset list
  if (req.method === 'GET' && parts.length === 1) {
    sendJson(res, 200, {
      ok: true,
      gallery: toPublicGalleryInfo(record, false),
    });
    return true;
  }

  // 2) GET /api/gallery/:token/preview/:assetKey — Stream an existing lightweight preview.
  if (req.method === 'GET' && parts.length === 3 && parts[1] === 'preview') {
    const assetKey = decodeURIComponent(parts[2]);
    const asset = (record.assets || []).find((a) => a.key === assetKey);
    const sessionDir = path.resolve(SESSIONS_DIR, record.sessionId);
    const previewPath = asset ? findAssetPreviewPath(sessionDir, asset) : null;
    if (!previewPath) {
      sendJson(res, 404, { error: 'Preview tidak ditemukan pada galeri ini.' });
      return true;
    }
    const mimeByExt = {
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
    };
    const stat = fs.statSync(previewPath);
    res.statusCode = 200;
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Content-Type', mimeByExt[path.extname(previewPath).toLowerCase()] || 'application/octet-stream');
    res.setHeader('Content-Length', String(stat.size));
    fs.createReadStream(previewPath).pipe(res);
    return true;
  }

  // 3) GET /api/gallery/:token/file/:assetKey — Stream individual validated asset (with Range support for iOS/Android MP4!)
  if (req.method === 'GET' && parts.length === 3 && parts[1] === 'file') {
    const assetKey = decodeURIComponent(parts[2]);
    const asset = (record.assets || []).find((a) => a.key === assetKey);
    if (!asset) {
      sendJson(res, 404, { error: 'File tidak ditemukan pada galeri ini.' });
      return true;
    }

    const sessionDir = path.resolve(SESSIONS_DIR, record.sessionId);
    const fullPath = path.resolve(sessionDir, asset.relPath);
    if (!fullPath.startsWith(sessionDir) || !fs.existsSync(fullPath)) {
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
          const stream = fs.createReadStream(fullPath, { start, end });
          stream.pipe(res);
          return true;
        }
      }
    }

    res.statusCode = 200;
    res.setHeader('Content-Length', String(stat.size));
    const stream = fs.createReadStream(fullPath);
    stream.pipe(res);
    return true;
  }

  // 3) GET /api/gallery/:token/download-all — Lossless ZIP of all session assets
  if (req.method === 'GET' && parts.length === 2 && parts[1] === 'download-all') {
    const sessionDir = path.resolve(SESSIONS_DIR, record.sessionId);
    const entries = (record.assets || [])
      .map((a) => ({
        name: a.zipPath,
        filePath: path.resolve(sessionDir, a.relPath),
      }))
      .filter((e) => e.filePath.startsWith(sessionDir) && fs.existsSync(e.filePath));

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
