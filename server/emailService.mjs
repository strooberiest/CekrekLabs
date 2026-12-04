/**
 * CekrekLabs Google SMTP Email Service (Nodemailer direct SMTP client)
 *
 * - Connects directly to smtp.gmail.com (port 465, SSL/TLS) via Nodemailer.
 * - Server-side ONLY: reads non-VITE_ env variables from .env / .env.local.
 * - Aligns From & Envelope sender with the authenticated Google SMTP account.
 * - NEVER uses mock/simulation email delivery, external email APIs, or fake auth headers.
 * - NEVER logs SMTP_PASS or raw photo binary/base64 contents.
 * - Embeds lightweight aspect-ratio-preserving inline CID previews for the final photo strip
 *   and all original shots directly inside a minimalist Gmail-compatible HTML email.
 * - Attaches full-resolution `cekreklabs-framed.png`, untouched original captures
 *   (`cekreklabs-raw-01.jpg`, `cekreklabs-raw-02.jpg`, ...), and HD MP4 videos
 *   (`cekreklabs-live-framed.mp4`, `cekreklabs-live-raw.mp4`) without re-compression.
 * - Checks full MIME + base64 encoded message size against Gmail's 25 MB limit and safely
 *   splits into sequential emails if needed so customer photos are NEVER silently dropped.
 * - Enforces sliding-window rate limiting and strict SMTP acceptance verification.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import nodemailer from 'nodemailer';

const ROOT_DIR = process.cwd();
const PNG_MAGIC = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
const RIFF_MAGIC = Buffer.from('RIFF', 'ascii');
const WEBP_MAGIC = Buffer.from('WEBP', 'ascii');
const FTYP_MAGIC = Buffer.from('ftyp', 'ascii');

export const FRAMED_ATTACHMENT_FILENAME = 'cekreklabs-framed.png';
export const LIVE_FRAMED_MP4_ATTACHMENT_FILENAME = 'cekreklabs-live-framed.mp4';
export const LIVE_RAW_MP4_ATTACHMENT_FILENAME = 'cekreklabs-live-raw.mp4';
export const DEFAULT_EMAIL_SUBJECT = 'Hasil fotomu dari CekrekLabs sudah siap!';
export const GMAIL_SMTP_HARD_LIMIT_BYTES = 25 * 1024 * 1024; // 25 MiB
export const SAFE_EMAIL_MIME_BUDGET_BYTES = 22 * 1024 * 1024; // 22 MiB safety buffer

const RATE_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const RATE_LIMIT_FILE = path.resolve(ROOT_DIR, '.booth-runtime', 'email-rate-limit.json');
const recipientSendTimestamps = new Map();
const globalSendTimestamps = [];
let rateLimitStateLoaded = false;

function hashRecipientKey(email) {
  return crypto.createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex').slice(0, 24);
}

function loadRateLimitState(now = Date.now()) {
  if (rateLimitStateLoaded) return;
  rateLimitStateLoaded = true;
  if (process.env.VITEST) return;
  try {
    if (!fs.existsSync(RATE_LIMIT_FILE)) return;
    const parsed = JSON.parse(fs.readFileSync(RATE_LIMIT_FILE, 'utf8'));
    const cutoff = now - RATE_WINDOW_MS;
    if (Array.isArray(parsed.global)) {
      for (const ts of parsed.global) {
        if (typeof ts === 'number' && ts >= cutoff) globalSendTimestamps.push(ts);
      }
    }
    if (parsed.recipients && typeof parsed.recipients === 'object') {
      for (const [k, arr] of Object.entries(parsed.recipients)) {
        if (!Array.isArray(arr)) continue;
        const fresh = arr.filter((ts) => typeof ts === 'number' && ts >= cutoff);
        if (fresh.length > 0) recipientSendTimestamps.set(k, fresh);
      }
    }
  } catch {
    // Ignore unreadable state file and start clean
  }
}

function persistRateLimitState(now = Date.now()) {
  if (process.env.VITEST) return;
  try {
    const cutoff = now - RATE_WINDOW_MS;
    const recipientsObj = {};
    for (const [k, arr] of recipientSendTimestamps.entries()) {
      const fresh = arr.filter((ts) => ts >= cutoff);
      if (fresh.length > 0) recipientsObj[k] = fresh;
    }
    const payload = {
      updatedAt: now,
      global: globalSendTimestamps.filter((ts) => ts >= cutoff),
      recipients: recipientsObj,
    };
    fs.mkdirSync(path.dirname(RATE_LIMIT_FILE), { recursive: true });
    fs.writeFileSync(RATE_LIMIT_FILE, JSON.stringify(payload, null, 2));
  } catch {
    // Best-effort persistence
  }
}

let lastEnvMtimes = '';

function getEnvFilesSignature() {
  return ['.env', '.env.local']
    .map((name) => {
      const fp = path.join(ROOT_DIR, name);
      if (!fs.existsSync(fp)) return `${name}:missing`;
      const stat = fs.statSync(fp);
      return `${name}:${stat.mtimeMs}:${stat.size}`;
    })
    .join('|');
}

export function loadServerEnv(override = false) {
  for (const name of ['.env', '.env.local']) {
    const fp = path.join(ROOT_DIR, name);
    if (!fs.existsSync(fp)) continue;
    const lines = fs.readFileSync(fp, 'utf8').split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (override || !(key in process.env) || process.env[key] === '') {
        process.env[key] = val;
      }
    }
  }
  lastEnvMtimes = getEnvFilesSignature();
}

export function syncServerEnvIfChanged() {
  const currentSig = getEnvFilesSignature();
  if (currentSig !== lastEnvMtimes) {
    loadServerEnv(true);
    return true;
  }
  return false;
}

loadServerEnv(false);

export function getSmtpConfig() {
  if (!syncServerEnvIfChanged() && !process.env.SMTP_PASS) {
    loadServerEnv(false);
  }

  const host = (process.env.SMTP_HOST || 'smtp.gmail.com').trim();
  const port = Number(process.env.SMTP_PORT || 465);
  const secure = (process.env.SMTP_SECURE ?? 'true').toLowerCase() !== 'false';
  const user = (process.env.SMTP_USER || 'cekreklabs@gmail.com').trim();
  // Google App Passwords are often pasted with spaces (e.g. "abcd efgh ijkl mnop")
  const pass = (process.env.SMTP_PASS || '').replace(/\s+/g, '');
  const fromName = (process.env.SMTP_FROM_NAME || 'CekrekLabs').trim() || 'CekrekLabs';
  // Strictly align From address with the authenticated Google SMTP user for SPF/DKIM/DMARC alignment
  const configuredFrom = (process.env.SMTP_FROM_EMAIL || user).trim();
  const fromEmail =
    configuredFrom.toLowerCase() === user.toLowerCase() ? configuredFrom : user;
  const enabled = (process.env.EMAIL_ENABLED ?? 'true').toLowerCase() !== 'false';
  const maxPerRecipient = Math.max(
    1,
    Number(process.env.EMAIL_RATE_LIMIT_PER_RECIPIENT || 3),
  );
  const maxGlobal = Math.max(1, Number(process.env.EMAIL_RATE_LIMIT_GLOBAL || 20));
  const minRecipientCooldownSec = Math.max(
    0,
    Number(process.env.EMAIL_MIN_RECIPIENT_COOLDOWN_SEC || 20),
  );

  return {
    host,
    port,
    secure,
    user,
    pass,
    fromName,
    fromEmail,
    enabled,
    maxPerRecipient,
    maxGlobal,
    minRecipientCooldownSec,
  };
}

export function isSmtpReady() {
  const cfg = getSmtpConfig();
  return Boolean(cfg.enabled && cfg.host && cfg.user && cfg.pass);
}

/**
 * Strict recipient email validation (blocks header injection & multi-recipient abuse).
 */
export function validateRecipientEmail(raw) {
  if (typeof raw !== 'string') return null;
  const email = raw.trim();
  if (!email || email.length > 254) return null;
  if (/[\r\n,;<>]/.test(email)) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return null;
  return email;
}

/**
 * Persistent sliding-window rate limiter + burst cooldown to protect Google SMTP reputation.
 * Stores only SHA-256 hashed recipient keys on disk (never raw customer email addresses).
 */
export function checkAndRecordRateLimit(recipientEmail, { record = true, now = Date.now() } = {}) {
  loadRateLimitState(now);
  const cfg = getSmtpConfig();
  const cutoff = now - RATE_WINDOW_MS;

  while (globalSendTimestamps.length > 0 && globalSendTimestamps[0] < cutoff) {
    globalSendTimestamps.shift();
  }
  if (globalSendTimestamps.length >= cfg.maxGlobal) {
    const retryAfterSec = Math.max(
      1,
      Math.ceil((globalSendTimestamps[0] + RATE_WINDOW_MS - now) / 1000),
    );
    const err = new Error(
      `Email rate limit reached. Please wait ${retryAfterSec}s before sending again.`,
    );
    err.statusCode = 429;
    err.retryAfterSec = retryAfterSec;
    throw err;
  }

  const key = hashRecipientKey(recipientEmail);
  const list = (recipientSendTimestamps.get(key) || []).filter((ts) => ts >= cutoff);

  // Enforce short per-recipient cooldown to prevent back-to-back burst triggers in Gmail ML
  if (list.length > 0 && cfg.minRecipientCooldownSec > 0) {
    const lastTs = list[list.length - 1];
    const elapsedMs = now - lastTs;
    const cooldownMs = cfg.minRecipientCooldownSec * 1000;
    if (elapsedMs < cooldownMs) {
      const retryAfterSec = Math.max(1, Math.ceil((cooldownMs - elapsedMs) / 1000));
      const err = new Error(
        `An email was just sent to ${recipientEmail}. Please wait ${retryAfterSec}s before sending another.`,
      );
      err.statusCode = 429;
      err.retryAfterSec = retryAfterSec;
      throw err;
    }
  }

  if (list.length >= cfg.maxPerRecipient) {
    const retryAfterSec = Math.max(1, Math.ceil((list[0] + RATE_WINDOW_MS - now) / 1000));
    const err = new Error(
      `Too many emails sent to ${recipientEmail} recently. Please wait ${retryAfterSec}s before trying again.`,
    );
    err.statusCode = 429;
    err.retryAfterSec = retryAfterSec;
    throw err;
  }

  if (record) {
    list.push(now);
    recipientSendTimestamps.set(key, list);
    globalSendTimestamps.push(now);
    persistRateLimitState(now);
  } else if (list.length > 0) {
    recipientSendTimestamps.set(key, list);
  } else {
    recipientSendTimestamps.delete(key);
  }
}

export function resetEmailRateLimiter() {
  recipientSendTimestamps.clear();
  globalSendTimestamps.length = 0;
  rateLimitStateLoaded = true;
}

/**
 * Detects real image MIME type directly from magic bytes (never trusts extensions blindly).
 */
export function detectImageMimeFromBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf.subarray(0, 8).equals(PNG_MAGIC)) return 'image/png';
  if (buf.subarray(0, 3).equals(JPEG_MAGIC)) return 'image/jpeg';
  if (buf.subarray(0, 4).equals(RIFF_MAGIC) && buf.subarray(8, 12).equals(WEBP_MAGIC)) {
    return 'image/webp';
  }
  return null;
}

/**
 * Detects real media MIME type (image or MP4 video) directly from binary magic bytes.
 */
export function detectMediaMimeFromBuffer(buf) {
  const imgMime = detectImageMimeFromBuffer(buf);
  if (imgMime) return imgMime;
  if (Buffer.isBuffer(buf) && buf.length >= 12 && buf.subarray(4, 8).equals(FTYP_MAGIC)) {
    return 'video/mp4';
  }
  return null;
}

export function mimeTypeToExtension(mimeType) {
  const m = String(mimeType || '').toLowerCase();
  if (m === 'image/png') return 'png';
  if (m === 'image/webp') return 'webp';
  if (m === 'video/mp4') return 'mp4';
  return 'jpg';
}

export function buildOriginalFilename(oneBasedIndex, mimeType) {
  const num = String(Math.max(1, Number(oneBasedIndex) || 1)).padStart(2, '0');
  return `cekreklabs-raw-${num}.${mimeTypeToExtension(mimeType)}`;
}

/**
 * Validates that framed digital attachment buffer is a real non-empty PNG.
 */
export function validatePngAttachmentBuffer(pngBuffer) {
  if (!Buffer.isBuffer(pngBuffer) || pngBuffer.length < 32) {
    throw new Error('Framed digital photo attachment is missing or empty.');
  }
  if (!pngBuffer.subarray(0, 8).equals(PNG_MAGIC)) {
    throw new Error('Framed digital photo attachment is not a valid PNG file.');
  }
  return pngBuffer.length;
}

/**
 * Reads pixel dimensions directly from PNG/JPEG/WebP binary headers so we can verify
 * every embedded preview and downloadable attachment is a real, non-corrupt image.
 */
export function readImageDimensions(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) return null;
  const mime = detectImageMimeFromBuffer(buf);
  if (mime === 'image/png') {
    if (buf.length < 24 || buf.subarray(12, 16).toString('ascii') !== 'IHDR') return null;
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    return width > 0 && height > 0 ? { width, height, mime } : null;
  }
  if (mime === 'image/jpeg') {
    let i = 2;
    while (i + 3 < buf.length) {
      if (buf[i] !== 0xff) {
        i += 1;
        continue;
      }
      while (i < buf.length && buf[i] === 0xff) i += 1;
      if (i >= buf.length) break;
      const marker = buf[i];
      i += 1;
      if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
      if (i + 1 >= buf.length) break;
      const segLen = buf.readUInt16BE(i);
      if (segLen < 2 || i + segLen > buf.length) break;
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        if (i + 6 < buf.length) {
          const height = buf.readUInt16BE(i + 3);
          const width = buf.readUInt16BE(i + 5);
          return width > 0 && height > 0 ? { width, height, mime } : null;
        }
      }
      i += segLen;
    }
    return null;
  }
  if (mime === 'image/webp' && buf.length >= 30) {
    const chunk = buf.subarray(12, 16).toString('ascii');
    if (chunk === 'VP8X' && buf.length >= 30) {
      const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      return { width, height, mime };
    }
  }
  return null;
}

/**
 * Validates that an MP4 video buffer is a real ISO BMFF (`ftyp`) file.
 */
export function validateMp4AttachmentBuffer(mp4Buffer) {
  if (!Buffer.isBuffer(mp4Buffer) || mp4Buffer.length < 64) {
    throw new Error('Live Photo MP4 attachment is missing or empty.');
  }
  if (!mp4Buffer.subarray(4, 8).equals(FTYP_MAGIC)) {
    throw new Error('Live Photo MP4 attachment is not a valid MP4 video file.');
  }
  return mp4Buffer.length;
}

/**
 * Validates any image buffer (PNG/JPEG/WebP) and returns detected canonical MIME type.
 */
export function validateImageBuffer(buf, label = 'Photo attachment') {
  if (!Buffer.isBuffer(buf) || buf.length < 32) {
    throw new Error(`${label} is missing or empty.`);
  }
  const detected = detectImageMimeFromBuffer(buf);
  if (!detected) {
    throw new Error(`${label} is not a valid PNG, JPEG, or WebP image.`);
  }
  return detected;
}

/**
 * Strictly verifies that every `src="cid:..."` in HTML has a matching valid inline
 * attachment in `attachments`, every inline/downloadable part has a valid image Buffer
 * matching its declared Content-Type and extension, and no forbidden URLs appear in HTML.
 * Throws a clear error before `sendMail()` if any CID or attachment is broken/missing.
 */
export function assertEmailBatchIntegrity(batch) {
  if (!batch || typeof batch.html !== 'string' || !batch.html.trim()) {
    throw new Error('Email batch integrity failed: HTML body is empty.');
  }
  if (/src=["'](?:https?:\/\/localhost|blob:|data:image\/|file:\/\/)/i.test(batch.html)) {
    throw new Error(
      'Email batch integrity failed: HTML contains forbidden localhost, blob, file, or data URI image src.',
    );
  }
  if (/<video\b/i.test(batch.html)) {
    throw new Error(
      'Email batch integrity failed: HTML must not embed <video> tags (Gmail does not support HTML video players).',
    );
  }

  const attachments = Array.isArray(batch.attachments) ? batch.attachments : [];
  const inlineMap = new Map();

  for (const part of attachments) {
    if (!Buffer.isBuffer(part.content) || part.content.length < 32) {
      throw new Error(
        `Email batch integrity failed: attachment "${part.filename || part.cid || 'unknown'}" has empty or invalid Buffer.`,
      );
    }
    const realMime = part.cid
      ? detectImageMimeFromBuffer(part.content)
      : detectMediaMimeFromBuffer(part.content);
    if (!realMime) {
      throw new Error(
        `Email batch integrity failed: attachment "${part.filename || part.cid || 'unknown'}" is not a valid binary media file.`,
      );
    }
    if (part.contentType && part.contentType.toLowerCase() !== realMime) {
      throw new Error(
        `Email batch integrity failed: "${part.filename}" declared Content-Type "${part.contentType}" but binary header is "${realMime}".`,
      );
    }
    if (part.filename) {
      const expectedExt = mimeTypeToExtension(realMime);
      const actualExt = part.filename.split('.').pop()?.toLowerCase();
      if (actualExt !== expectedExt) {
        throw new Error(
          `Email batch integrity failed: "${part.filename}" extension ".${actualExt}" does not match binary format ".${expectedExt}".`,
        );
      }
    }
    if (part.cid) {
      if (part.contentDisposition !== 'inline') {
        throw new Error(
          `Email batch integrity failed: CID part "${part.cid}" must have Content-Disposition "inline".`,
        );
      }
      if (inlineMap.has(part.cid)) {
        throw new Error(`Email batch integrity failed: duplicate Content-ID "${part.cid}".`);
      }
      inlineMap.set(part.cid, part);
    } else if (part.contentDisposition !== 'attachment') {
      throw new Error(
        `Email batch integrity failed: downloadable file "${part.filename}" must have Content-Disposition "attachment".`,
      );
    }
  }

  const htmlCidRefs = [...batch.html.matchAll(/src=["']cid:([^"']+)["']/gi)].map((m) => m[1]);
  if ((batch.partNumber ?? 1) === 1 && htmlCidRefs.length === 0) {
    throw new Error('Email batch integrity failed: HTML contains no CID inline image references.');
  }

  for (const ref of htmlCidRefs) {
    if (!inlineMap.has(ref)) {
      throw new Error(
        `Email batch integrity failed: HTML references missing CID "cid:${ref}" not present in inline attachments.`,
      );
    }
  }

  return {
    htmlCidCount: htmlCidRefs.length,
    inlineCount: inlineMap.size,
    attachmentCount: attachments.length - inlineMap.size,
  };
}

/**
 * Estimates exact MIME encoded byte footprint of a single binary attachment:
 * base64 expands 3 bytes -> 4 chars, plus CRLF every 76 chars, plus part MIME headers.
 */
export function estimateEncodedAttachmentBytes(buf) {
  if (!Buffer.isBuffer(buf)) return 0;
  const base64Chars = Math.ceil(buf.length / 3) * 4;
  const crlfBytes = Math.ceil(base64Chars / 76) * 2;
  const partHeaderBytes = 512;
  return base64Chars + crlfBytes + partHeaderBytes;
}

/**
 * Estimates total RFC 2822 / MIME email size including headers, HTML, plain text,
 * inline CID previews, and all binary attachments with base64 overhead.
 */
export function estimateMimeMessageBytes({ html = '', text = '', attachments = [] }) {
  const envelopeOverhead = 2048;
  const htmlBytes = Buffer.byteLength(html, 'utf8');
  const textBytes = Buffer.byteLength(text, 'utf8');
  const attachmentBytes = attachments.reduce(
    (sum, att) => sum + estimateEncodedAttachmentBytes(att.content),
    0,
  );
  return envelopeOverhead + htmlBytes + textBytes + attachmentBytes;
}

/**
 * Strips SMTP password from any error message so secrets can never leak to logs or clients.
 */
export function sanitizeSmtpError(err) {
  const cfg = getSmtpConfig();
  let msg = err instanceof Error ? err.message : String(err || 'SMTP delivery failed.');
  if (cfg.pass) {
    msg = msg.split(cfg.pass).join('[REDACTED]');
  }
  if (/invalid login|535|username and password not accepted/i.test(msg)) {
    return 'Google SMTP authentication failed. Please check SMTP_USER and Google App Password in .env.';
  }
  if (/EAUTH/i.test(msg)) {
    return 'Google SMTP authentication error. Verify your 16-character Google App Password.';
  }
  if (/ECONNECTION|ETIMEDOUT|ENOTFOUND|EAI_AGAIN/i.test(msg)) {
    return 'Could not connect to smtp.gmail.com. Check internet connection on the booth.';
  }
  if (/552|message size exceeds/i.test(msg)) {
    return 'Total email size exceeded Gmail SMTP 25 MB limit.';
  }
  return msg;
}

export function createGoogleSmtpTransporter() {
  const cfg = getSmtpConfig();
  if (!cfg.enabled) {
    throw new Error('Email delivery is disabled (EMAIL_ENABLED=false).');
  }
  if (!cfg.pass) {
    throw new Error(
      'Google SMTP App Password (SMTP_PASS) is not set in .env yet. Please add your App Password to .env.',
    );
  }

  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    requireTLS: !cfg.secure,
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
    tls: {
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
      servername: cfg.host,
    },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 45000,
  });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatByteSize(bytes) {
  if (bytes >= 1024 * 1024) return `${bytes} bytes (${(bytes / (1024 * 1024)).toFixed(2)} MB)`;
  if (bytes >= 1024) return `${bytes} bytes (${(bytes / 1024).toFixed(1)} KB)`;
  return `${bytes} bytes`;
}

function normalizeRecipientList(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((entry) => {
      if (typeof entry === 'string') return entry;
      if (entry && typeof entry === 'object' && 'address' in entry) {
        return String(entry.address);
      }
      return String(entry);
    })
    .filter(Boolean);
}

function logSmtpDeliveryResult(telemetry, isError = false) {
  const logger = isError ? console.error : console.log;
  const header = isError
    ? '[cekreklabs][SMTP][FAILED]'
    : '[cekreklabs][SMTP][DELIVERED]';
  const attachmentSummary =
    Array.isArray(telemetry.attachments) && telemetry.attachments.length > 0
      ? telemetry.attachments
          .map((a) => `${a.filename} (${formatByteSize(a.size)})`)
          .join(', ')
      : `${telemetry.attachmentFilename || FRAMED_ATTACHMENT_FILENAME} (${formatByteSize(telemetry.attachmentSize || 0)})`;

  logger(
    [
      header,
      `  Timestamp           : ${telemetry.timestamp}`,
      `  Session ID          : ${telemetry.sessionId || 'cli-test'}`,
      ...(telemetry.totalParts > 1
        ? [`  Batch Part          : ${telemetry.partNumber}/${telemetry.totalParts}`]
        : []),
      `  Subject             : ${telemetry.subject || DEFAULT_EMAIL_SUBJECT}`,
      `  SMTP Account        : ${telemetry.smtpUser}`,
      `  Message ID          : ${telemetry.messageId || '(none)'}`,
      `  Accepted recipients : ${telemetry.accepted.length > 0 ? telemetry.accepted.join(', ') : '(none)'}`,
      `  Rejected recipients : ${telemetry.rejected.length > 0 ? telemetry.rejected.join(', ') : '(none)'}`,
      `  SMTP response       : ${telemetry.smtpResponse || '(none)'}`,
      `  Envelope sender     : ${telemetry.envelopeFrom || '(none)'}`,
      `  Envelope recipient  : ${telemetry.envelopeTo.length > 0 ? telemetry.envelopeTo.join(', ') : '(none)'}`,
      `  Inline CID previews : ${telemetry.inlinePreviewCount ?? 0}`,
      `  Attachment filename : ${telemetry.attachmentFilename || FRAMED_ATTACHMENT_FILENAME}`,
      `  Attachment size     : ${formatByteSize(telemetry.attachmentSize || 0)}`,
      `  All attachments     : ${attachmentSummary}`,
      `  Estimated MIME size : ${formatByteSize(telemetry.estimatedMimeBytes || 0)}`,
      ...(telemetry.error ? [`  Error               : ${telemetry.error}`] : []),
    ].join('\n'),
  );
}

/**
 * Responsive, Gmail Android / iOS / Desktop compatible HTML email:
 * - Table-based layout with `table-layout:fixed`, `width:100%`, `max-width:600px`, mobile padding `16px`.
 * - ZERO fixed pixel widths on `<img>` so narrow phone screens (320px-412px) never clip or overflow horizontally.
 * - Light & Dark mode friendly contrast, NO CSS Grid, NO JS, NO iframe, NO external CSS, NO tracking pixels.
 * - Compact lines keep every `src="cid:..."` completely unbroken in Quoted-Printable MIME.
 */
export function buildCekrekLabsEmailHtml({
  framedCid,
  framedPreviewWidth,
  framedPreviewHeight,
  hasFramedMp4Attachment = false,
  hasRawMp4Attachment = false,
  originalPreviews = [],
  frameName = '',
  sessionDateLabel = '',
  partNumber = 1,
  totalParts = 1,
  attachedFilenames = [],
}) {
  // Responsive max-width cap for centered framed strip (always shrinks cleanly to 100% on narrow phones)
  let stripMaxWidth = 340;
  if (framedPreviewWidth > 0 && framedPreviewHeight > 0) {
    const ratio = framedPreviewWidth / framedPreviewHeight;
    stripMaxWidth = ratio >= 0.9 ? 480 : ratio >= 0.6 ? 400 : 320;
  }

  const hasAnyLiveVideo = Boolean(hasFramedMp4Attachment || hasRawMp4Attachment);

  const liveVideoListItems = [];
  if (hasFramedMp4Attachment) {
    liveVideoListItems.push(
      `<tr><td style="padding:6px 0;font-size:13px;line-height:1.5;color:#17222C;"><strong>Video Live Photo dengan Bingkai:</strong> <span style="color:#475569;">${LIVE_FRAMED_MP4_ATTACHMENT_FILENAME} (versi bergerak lengkap dengan bingkai &amp; hasil edit)</span></td></tr>`,
    );
  }
  if (hasRawMp4Attachment) {
    liveVideoListItems.push(
      `<tr><td style="padding:6px 0;font-size:13px;line-height:1.5;color:#17222C;"><strong>Video Live Photo Raw (Satu Sesi Utuh):</strong> <span style="color:#475569;">${LIVE_RAW_MP4_ATTACHMENT_FILENAME} (rekaman kamera asli utuh tanpa bingkai)</span></td></tr>`,
    );
  }

  const liveVideoSectionHtml = hasAnyLiveVideo
    ? [
        '<tr><td align="center" style="padding:8px 16px 20px;word-break:break-word;overflow-wrap:break-word;">',
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;"><tr>',
        '<td align="center" style="padding:0 0 12px;">',
        '<div style="width:36px;height:3px;background-color:#E52420;margin:0 auto 10px;font-size:0;line-height:0;">&nbsp;</div>',
        '<h2 style="margin:0 0 6px;font-size:17px;line-height:1.3;font-weight:800;color:#17222C;letter-spacing:-0.2px;">Video Live Photo HD (MP4)</h2>',
        '<p style="margin:0;font-size:13px;line-height:1.55;color:#475569;">Video Live Photo kualitas HD tersedia pada lampiran di bawah email ini dan siap diputar di Android, iPhone, Windows, maupun macOS.</p>',
        '</td></tr>',
        '<tr><td style="background-color:#FAF8F2;border:1px solid #E5DFD0;padding:12px 16px;">',
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;">',
        liveVideoListItems.join('\n'),
        '</table></td></tr>',
        '</table>',
        '</td></tr>',
      ].join('\n')
    : '';

  // Responsive table-based 2-column grid for "Foto Aslimu" (zero fixed img width -> zero mobile overflow)
  let originalsGridHtml = '';
  if (originalPreviews.length > 0) {
    const rows = [];
    for (let i = 0; i < originalPreviews.length; i += 2) {
      const left = originalPreviews[i];
      const right = originalPreviews[i + 1];

      if (left && right) {
        rows.push(
          [
            '<tr>',
            '<td width="50%" valign="top" style="width:50%;padding:4px;box-sizing:border-box;">',
            '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;table-layout:fixed;background-color:#FAF8F2;border:1px solid #E5DFD0;border-collapse:collapse;">',
            '<tr><td align="center" style="padding:5px;">',
            `<img src="cid:${escapeHtml(left.cid)}" alt="Foto Asli ${String(left.index).padStart(2, '0')}" style="display:block;width:100%;max-width:100%;height:auto;border:0;outline:none;text-decoration:none;" />`,
            '</td></tr></table></td>',
            '<td width="50%" valign="top" style="width:50%;padding:4px;box-sizing:border-box;">',
            '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;table-layout:fixed;background-color:#FAF8F2;border:1px solid #E5DFD0;border-collapse:collapse;">',
            '<tr><td align="center" style="padding:5px;">',
            `<img src="cid:${escapeHtml(right.cid)}" alt="Foto Asli ${String(right.index).padStart(2, '0')}" style="display:block;width:100%;max-width:100%;height:auto;border:0;outline:none;text-decoration:none;" />`,
            '</td></tr></table></td>',
            '</tr>',
          ].join('\n'),
        );
      } else if (left) {
        rows.push(
          [
            '<tr>',
            '<td colspan="2" align="center" valign="top" style="padding:4px;box-sizing:border-box;">',
            '<table role="presentation" width="50%" cellpadding="0" cellspacing="0" style="width:50%;max-width:260px;table-layout:fixed;background-color:#FAF8F2;border:1px solid #E5DFD0;border-collapse:collapse;margin:0 auto;">',
            '<tr><td align="center" style="padding:5px;">',
            `<img src="cid:${escapeHtml(left.cid)}" alt="Foto Asli ${String(left.index).padStart(2, '0')}" style="display:block;width:100%;max-width:100%;height:auto;border:0;outline:none;text-decoration:none;" />`,
            '</td></tr></table></td>',
            '</tr>',
          ].join('\n'),
        );
      }
    }

    originalsGridHtml = [
      '<tr><td style="padding:8px 16px 20px;word-break:break-word;overflow-wrap:break-word;">',
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;">',
      '<tr><td align="center" style="padding:0 0 12px;">',
      '<div style="width:36px;height:3px;background-color:#0872BE;margin:0 auto 10px;font-size:0;line-height:0;">&nbsp;</div>',
      '<h2 style="margin:0 0 6px;font-size:17px;line-height:1.3;font-weight:800;color:#17222C;letter-spacing:-0.2px;">Versi Asli / Raw</h2>',
      '<p style="margin:0;font-size:13px;line-height:1.5;color:#475569;">Foto asli tiap slot tanpa bingkai ikut terlampir utuh dengan kualitas penuh.</p>',
      '</td></tr></table>',
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;table-layout:fixed;border-collapse:collapse;">',
      rows.join('\n'),
      '</table></td></tr>',
    ].join('\n');
  }

  const splitNoticeHtml =
    totalParts > 1
      ? `<p style="margin:10px 0 0;font-size:13px;line-height:1.5;color:#475569;word-break:break-word;">Bagian ${partNumber} dari ${totalParts} &middot; Terlampir di email ini: ${escapeHtml(attachedFilenames.join(', '))}</p>`
      : '';

  const headHtml = [
    '<head>',
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0" />',
    '<meta name="color-scheme" content="light dark" />',
    '<meta name="supported-color-schemes" content="light dark" />',
    `<title>${DEFAULT_EMAIL_SUBJECT}</title>`,
    '</head>',
  ].join('\n');

  const topBarHtml = [
    '<tr><td style="padding:0;">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;table-layout:fixed;border-collapse:collapse;"><tr>',
    '<td width="25%" height="4" style="background-color:#E52420;font-size:0;line-height:0;">&nbsp;</td>',
    '<td width="25%" height="4" style="background-color:#FFCC13;font-size:0;line-height:0;">&nbsp;</td>',
    '<td width="25%" height="4" style="background-color:#219B20;font-size:0;line-height:0;">&nbsp;</td>',
    '<td width="25%" height="4" style="background-color:#0872BE;font-size:0;line-height:0;">&nbsp;</td>',
    '</tr></table></td></tr>',
  ].join('\n');

  const currentYear = new Date().getFullYear();

  const brandBadgeHtml = [
    '<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 16px;border-collapse:collapse;"><tr>',
    '<td style="background-color:#FFCC13;padding:7px 16px;border-top:2px solid #FFF2A6;border-left:2px solid #FFF2A6;border-right:2px solid #C99B00;border-bottom:3px solid #C99B00;">',
    '<span style="font-size:13px;font-weight:900;letter-spacing:2px;color:#17222C;text-transform:uppercase;">CEKREKLABS</span>',
    '</td></tr></table>',
  ].join('\n');

  // Continuation email (Part 2..N when total attachment size exceeds Gmail 25 MB limit)
  if (partNumber > 1) {
    const continuationTitle = hasAnyLiveVideo
      ? 'Video Live Photo HD (MP4) & Lanjutan Lampiran'
      : 'Lanjutan Versi Asli / Raw';
    const continuationDesc = hasAnyLiveVideo
      ? 'Agar seluruh foto HD dan video MP4 tetap tajam tanpa penurunan kualitas sesuai batas ukuran email, file ini kami kirimkan terpisah di email ini.'
      : 'Agar semua foto tetap dalam resolusi HD penuh sesuai batas ukuran email, sisa foto asli (raw) kamu kami lampirkan di email ini.';
    return [
      '<!DOCTYPE html>',
      '<html lang="id">',
      headHtml,
      '<body style="margin:0;padding:0;width:100%;background-color:#F4F6F9;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;color:#17222C;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">',
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;background-color:#F4F6F9;border-collapse:collapse;">',
      '<tr><td align="center" style="padding:16px 12px;">',
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;table-layout:fixed;background-color:#FFFFFF;border:1px solid #E2E8F0;border-collapse:collapse;margin:0 auto;">',
      topBarHtml,
      '<tr><td align="center" style="padding:24px 16px 12px;word-break:break-word;overflow-wrap:break-word;">',
      brandBadgeHtml,
      `<h1 style="margin:0 0 8px;font-size:21px;line-height:1.3;font-weight:800;color:#17222C;">${continuationTitle}</h1>`,
      `<p style="margin:0;font-size:14px;line-height:1.6;color:#475569;">${continuationDesc}</p>`,
      splitNoticeHtml,
      '</td></tr>',
      liveVideoSectionHtml,
      originalsGridHtml,
      '<tr><td align="center" style="padding:16px;border-top:1px solid #E2E8F0;word-break:break-word;">',
      '<p style="margin:0 0 6px;font-size:13px;line-height:1.5;color:#475569;">Terima kasih sudah mengabadikan momen bersama CekrekLabs.</p>',
      `<p style="margin:0;font-size:12px;font-weight:600;color:#64748B;">&copy; ${currentYear} Chalisa Riani Putri &mdash; CekrekLabs.</p>`,
      '</td></tr>',
      '</table></td></tr></table>',
      '</body></html>',
    ].join('\n');
  }

  const sessionMetaHtml =
    frameName || sessionDateLabel
      ? `<p style="margin:8px 0 0;font-size:13px;line-height:1.5;color:#64748B;word-break:break-word;">${escapeHtml(
          [frameName, sessionDateLabel].filter(Boolean).join(' · '),
        )}</p>`
      : '';

  return [
    '<!DOCTYPE html>',
    '<html lang="id">',
    headHtml,
    '<body style="margin:0;padding:0;width:100%;background-color:#F4F6F9;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;color:#17222C;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;background-color:#F4F6F9;border-collapse:collapse;">',
    '<tr><td align="center" style="padding:16px 12px;">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;table-layout:fixed;background-color:#FFFFFF;border:1px solid #E2E8F0;border-collapse:collapse;margin:0 auto;">',
    topBarHtml,
    '<tr><td align="center" style="padding:24px 16px 14px;word-break:break-word;overflow-wrap:break-word;">',
    brandBadgeHtml,
    '<h1 style="margin:0 0 8px;font-size:22px;line-height:1.3;font-weight:800;color:#17222C;letter-spacing:-0.2px;">Kenanganmu sudah siap!</h1>',
    '<p style="margin:0;font-size:14px;line-height:1.6;color:#475569;">Terima kasih sudah berfoto bersama CekrekLabs. Kamu mendapatkan <strong>paket lengkap kualitas HD</strong>: hasil akhir dengan bingkai, seluruh foto asli (raw), serta Video Live Photo HD (MP4) pada lampiran email ini!</p>',
    sessionMetaHtml,
    splitNoticeHtml,
    '</td></tr>',
    '<tr><td align="center" style="padding:8px 16px 20px;">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;"><tr>',
    '<td align="center" style="padding:0 0 12px;">',
    '<h2 style="margin:0;font-size:17px;line-height:1.3;font-weight:800;color:#17222C;letter-spacing:-0.2px;">Hasil Fotomu dengan Bingkai</h2>',
    '</td></tr></table>',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;table-layout:fixed;background-color:#FAF8F2;border:1px solid #E5DFD0;border-collapse:collapse;"><tr>',
    '<td align="center" style="padding:12px;">',
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;max-width:${stripMaxWidth}px;margin:0 auto;table-layout:fixed;border-collapse:collapse;"><tr><td align="center">`,
    `<img src="cid:${escapeHtml(framedCid)}" alt="Hasil foto dengan bingkai CekrekLabs" style="display:block;width:100%;max-width:100%;height:auto;margin:0 auto;border:0;outline:none;text-decoration:none;" />`,
    '</td></tr></table>',
    '</td></tr></table>',
    '</td></tr>',
    liveVideoSectionHtml,
    originalsGridHtml,
    '<tr><td align="center" style="padding:16px;border-top:1px solid #E2E8F0;word-break:break-word;overflow-wrap:break-word;">',
    attachedFilenames.length > 0
      ? `<p style="margin:0 0 6px;font-size:13px;line-height:1.55;color:#475569;">File lengkap (termasuk hasil bingkai HD, foto asli, dan video Live Photo MP4) tersedia pada lampiran di bawah email ini: <strong>${escapeHtml(attachedFilenames.join(', '))}</strong>.</p>`
      : '<p style="margin:0 0 6px;font-size:13px;line-height:1.55;color:#475569;">Seluruh file foto HD, foto asli, dan video Live Photo MP4 tersedia pada lampiran di bawah email ini.</p>',
    '<p style="margin:0 0 4px;font-size:13px;line-height:1.5;color:#475569;">Terima kasih sudah mengabadikan momen bersama CekrekLabs.</p>',
    `<p style="margin:0;font-size:12px;font-weight:600;color:#64748B;">&copy; ${currentYear} Chalisa Riani Putri &mdash; CekrekLabs.</p>`,
    '</td></tr>',
    '</table></td></tr></table>',
    '</body></html>',
  ].join('\n');
}

export function buildCekrekLabsEmailText({
  frameName,
  sessionDateLabel = '',
  attachedFilenames = [],
  hasFramedMp4 = false,
  hasRawMp4 = false,
  partNumber = 1,
  totalParts = 1,
}) {
  const currentYear = new Date().getFullYear();
  const lines = [
    partNumber === 1
      ? 'Kenanganmu sudah siap!'
      : `Lanjutan Foto & Video dari CekrekLabs (Bagian ${partNumber} dari ${totalParts})`,
    '',
    partNumber === 1
      ? 'Terima kasih sudah berfoto bersama CekrekLabs! Kamu menerima hasil akhir HD dengan bingkai, seluruh foto asli (raw), serta Video Live Photo HD (MP4).'
      : 'Agar seluruh foto HD dan video MP4 tetap tajam sesuai batas ukuran email, sisa file sesimu kami lampirkan di email ini.',
  ];
  if (partNumber === 1) {
    lines.push('', 'Hasil Fotomu dengan Bingkai');
  }
  if (hasFramedMp4 || hasRawMp4) {
    lines.push(
      '',
      'Video Live Photo HD (MP4)',
      ...(hasFramedMp4
        ? [`- Video Live Photo dengan bingkai (${LIVE_FRAMED_MP4_ATTACHMENT_FILENAME})`]
        : []),
      ...(hasRawMp4
        ? [`- Video Live Photo raw satu sesi utuh (${LIVE_RAW_MP4_ATTACHMENT_FILENAME})`]
        : []),
    );
  }
  if (attachedFilenames.some((fn) => fn.startsWith('cekreklabs-raw-'))) {
    lines.push('', 'Versi Asli / Raw', 'Semua foto asli tiap slot tanpa bingkai terlampir utuh.');
  }
  if (partNumber === 1 && (frameName || sessionDateLabel)) {
    lines.push('', `Sesi: ${[frameName, sessionDateLabel].filter(Boolean).join(' · ')}`);
  }
  if (attachedFilenames.length > 0) {
    lines.push('', 'File HD tersedia pada lampiran:');
    for (const fn of attachedFilenames) {
      lines.push(`- ${fn}`);
    }
  }
  lines.push(
    '',
    'Kalau ada kendala dengan fotomu, balas saja email ini ya.',
    '',
    'Terima kasih sudah mengabadikan momen bersama CekrekLabs.',
    `© ${currentYear} Chalisa Riani Putri — CekrekLabs.`,
  );
  return lines.join('\n');
}

/**
 * Normalizes and validates framed photo, optional lightweight inline previews,
 * and untouched original photos, then plans 1 or more SMTP email batches that
 * strictly respect Gmail's 25 MB total MIME + base64 size limit without ever
 * dropping a customer photo.
 */
export function planEmailBatches({
  pngBuffer,
  framedPreview = null,
  framedMp4 = null,
  rawMp4 = null,
  originals = [],
  frameName = '',
  sessionId = null,
  sessionDateLabel = '',
  cidDomain = null,
  maxMimeBytes = SAFE_EMAIL_MIME_BUDGET_BYTES,
}) {
  validatePngAttachmentBuffer(pngBuffer);

  const resolvedCidDomain =
    (cidDomain && String(cidDomain).trim()) || 'cekreklabs.id';
  const resolvedDateLabel =
    sessionDateLabel ||
    new Date().toLocaleString('id-ID', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

  const cidSeed = crypto
    .createHash('sha256')
    .update(`${sessionId || 'session'}-${Date.now()}-${Math.random()}`)
    .digest('hex')
    .slice(0, 8);

  // Prepare lightweight inline preview for the final framed photo strip
  let framedPreviewBuf = pngBuffer;
  let framedPreviewMime = 'image/png';
  let framedPreviewWidth = 0;
  let framedPreviewHeight = 0;
  if (framedPreview?.buffer && Buffer.isBuffer(framedPreview.buffer) && framedPreview.buffer.length >= 32) {
    framedPreviewMime = validateImageBuffer(framedPreview.buffer, 'Framed inline preview');
    framedPreviewBuf = framedPreview.buffer;
    framedPreviewWidth = Number(framedPreview.width) || 0;
    framedPreviewHeight = Number(framedPreview.height) || 0;
  }

  const framedCid = `hasil-${cidSeed}@${resolvedCidDomain}`;
  const framedInlinePart = {
    filename: `preview-hasil.${mimeTypeToExtension(framedPreviewMime)}`,
    content: framedPreviewBuf,
    contentType: framedPreviewMime,
    cid: framedCid,
    contentDisposition: 'inline',
    headers: {
      'X-Attachment-Id': framedCid,
    },
  };

  const framedAttachment = {
    filename: FRAMED_ATTACHMENT_FILENAME,
    content: pngBuffer,
    contentType: 'image/png',
    contentDisposition: 'attachment',
  };

  const singlePartReserve = Math.min(256 * 1024, Math.floor(maxMimeBytes * 0.15));

  if (estimateEncodedAttachmentBytes(pngBuffer) > maxMimeBytes - singlePartReserve) {
    throw new Error(
      `Final framed photo (${formatByteSize(pngBuffer.length)}) exceeds Gmail SMTP 25 MB limit.`,
    );
  }

  // Helper to validate an optional HD MP4 video attachment (`cekreklabs-live-framed.mp4` or `cekreklabs-live-raw.mp4`)
  const normalizeMp4Input = (input, filename, label) => {
    if (!input?.buffer || !Buffer.isBuffer(input.buffer) || input.buffer.length < 64) return null;
    validateMp4AttachmentBuffer(input.buffer);
    if (estimateEncodedAttachmentBytes(input.buffer) > maxMimeBytes - singlePartReserve) {
      throw new Error(
        `${label} (${formatByteSize(input.buffer.length)}) exceeds Gmail SMTP 25 MB limit.`,
      );
    }
    return {
      attachmentPart: {
        filename,
        content: input.buffer,
        contentType: 'video/mp4',
        contentDisposition: 'attachment',
      },
    };
  };

  const normalizedFramedMp4 = normalizeMp4Input(
    framedMp4,
    LIVE_FRAMED_MP4_ATTACHMENT_FILENAME,
    'Framed Live Photo MP4',
  );
  const normalizedRawMp4 = normalizeMp4Input(
    rawMp4,
    LIVE_RAW_MP4_ATTACHMENT_FILENAME,
    'Raw Live Photo MP4',
  );

  // Validate each untouched original photo + prepare separate lightweight inline CID preview
  const normalizedOriginals = originals.map((item, idx) => {
    const shotIndex = Number(item.index) || idx + 1;
    const rawMime = validateImageBuffer(item.buffer, `Original photo ${shotIndex}`);
    const filename = buildOriginalFilename(shotIndex, rawMime);

    if (estimateEncodedAttachmentBytes(item.buffer) > maxMimeBytes - singlePartReserve) {
      throw new Error(
        `Original photo ${filename} (${formatByteSize(item.buffer.length)}) exceeds Gmail SMTP 25 MB limit.`,
      );
    }

    let previewBuf = item.buffer;
    let previewMime = rawMime;
    if (
      item.previewBuffer &&
      Buffer.isBuffer(item.previewBuffer) &&
      item.previewBuffer.length >= 32
    ) {
      previewMime = validateImageBuffer(item.previewBuffer, `Original preview ${shotIndex}`);
      previewBuf = item.previewBuffer;
    }

    const paddedIdx = String(shotIndex).padStart(2, '0');
    const cid = `asli-${paddedIdx}-${cidSeed}@${resolvedCidDomain}`;
    return {
      index: shotIndex,
      filename,
      attachmentPart: {
        filename,
        content: item.buffer,
        contentType: rawMime,
        contentDisposition: 'attachment',
      },
      inlinePart: {
        filename: `preview-asli-${paddedIdx}.${mimeTypeToExtension(previewMime)}`,
        content: previewBuf,
        contentType: previewMime,
        cid,
        contentDisposition: 'inline',
        headers: {
          'X-Attachment-Id': cid,
        },
      },
      previewMeta: {
        index: shotIndex,
        cid,
      },
    };
  });

  // 1) Try fitting everything into ONE clean email first (photo thumbnails inline + HD PNG, MP4s, and originals attached)
  const allAttachmentParts = [
    framedAttachment,
    ...(normalizedFramedMp4 ? [normalizedFramedMp4.attachmentPart] : []),
    ...(normalizedRawMp4 ? [normalizedRawMp4.attachmentPart] : []),
    ...normalizedOriginals.map((o) => o.attachmentPart),
  ];
  const allFilenames = allAttachmentParts.map((a) => a.filename);
  const singleInlineParts = [
    framedInlinePart,
    ...normalizedOriginals.map((o) => o.inlinePart),
  ];

  const singleHtml = buildCekrekLabsEmailHtml({
    framedCid,
    framedPreviewWidth,
    framedPreviewHeight,
    hasFramedMp4Attachment: Boolean(normalizedFramedMp4),
    hasRawMp4Attachment: Boolean(normalizedRawMp4),
    originalPreviews: normalizedOriginals.map((o) => o.previewMeta),
    frameName,
    sessionDateLabel: resolvedDateLabel,
    partNumber: 1,
    totalParts: 1,
    attachedFilenames: allFilenames,
  });
  const singleText = buildCekrekLabsEmailText({
    frameName,
    sessionDateLabel: resolvedDateLabel,
    attachedFilenames: allFilenames,
    hasFramedMp4: Boolean(normalizedFramedMp4),
    hasRawMp4: Boolean(normalizedRawMp4),
    partNumber: 1,
    totalParts: 1,
  });
  const singleEstimatedBytes = estimateMimeMessageBytes({
    html: singleHtml,
    text: singleText,
    attachments: [...singleInlineParts, ...allAttachmentParts],
  });

  if (singleEstimatedBytes <= maxMimeBytes) {
    const singleBatch = {
      partNumber: 1,
      totalParts: 1,
      subject: DEFAULT_EMAIL_SUBJECT,
      html: singleHtml,
      text: singleText,
      inlineParts: singleInlineParts,
      attachmentParts: allAttachmentParts,
      attachments: [...singleInlineParts, ...allAttachmentParts],
      estimatedMimeBytes: singleEstimatedBytes,
    };
    assertEmailBatchIntegrity(singleBatch);
    return [singleBatch];
  }

  // 2) Exceeds Gmail safe 22 MB MIME budget -> split cleanly into sequential parts (NEVER drop or degrade any photo/video!)
  const draftBatches = [];

  const baseOverhead = 24 * 1024;
  const part1InlineParts = [framedInlinePart];
  const part1OriginalPreviews = [];
  let part1HasFramedMp4Att = false;
  let part1HasRawMp4Att = false;
  let overflowFramedMp4 = normalizedFramedMp4;
  let overflowRawMp4 = normalizedRawMp4;
  let part1Bytes =
    baseOverhead +
    estimateEncodedAttachmentBytes(framedInlinePart.content) +
    estimateEncodedAttachmentBytes(framedAttachment.content);

  const part1Attachments = [framedAttachment];

  if (normalizedFramedMp4) {
    const mp4Bytes = estimateEncodedAttachmentBytes(normalizedFramedMp4.attachmentPart.content);
    if (part1Bytes + mp4Bytes <= maxMimeBytes) {
      part1Attachments.push(normalizedFramedMp4.attachmentPart);
      part1Bytes += mp4Bytes;
      part1HasFramedMp4Att = true;
      overflowFramedMp4 = null;
    }
  }

  if (normalizedRawMp4) {
    const mp4Bytes = estimateEncodedAttachmentBytes(normalizedRawMp4.attachmentPart.content);
    if (part1Bytes + mp4Bytes <= maxMimeBytes) {
      part1Attachments.push(normalizedRawMp4.attachmentPart);
      part1Bytes += mp4Bytes;
      part1HasRawMp4Att = true;
      overflowRawMp4 = null;
    }
  }

  // Include lightweight original inline previews in Part 1 when they fit comfortably
  const totalPreviewBytes = normalizedOriginals.reduce(
    (s, o) => s + estimateEncodedAttachmentBytes(o.inlinePart.content),
    0,
  );
  if (part1Bytes + totalPreviewBytes <= maxMimeBytes - singlePartReserve) {
    for (const o of normalizedOriginals) {
      part1InlineParts.push(o.inlinePart);
      part1OriginalPreviews.push(o.previewMeta);
    }
    part1Bytes += totalPreviewBytes;
  }

  const overflowOriginals = [];

  for (const o of normalizedOriginals) {
    const attSize = estimateEncodedAttachmentBytes(o.attachmentPart.content);
    if (overflowOriginals.length === 0 && part1Bytes + attSize <= maxMimeBytes) {
      part1Attachments.push(o.attachmentPart);
      part1Bytes += attSize;
    } else {
      overflowOriginals.push(o);
    }
  }

  draftBatches.push({
    isMain: true,
    inlineParts: part1InlineParts,
    hasFramedMp4Att: part1HasFramedMp4Att,
    hasRawMp4Att: part1HasRawMp4Att,
    originalPreviews: part1OriginalPreviews,
    attachmentParts: part1Attachments,
  });

  // Pack overflow MP4 videos and raw originals cleanly into continuation parts (NEVER dropped!)
  let curBatch = null;
  let curBytes = baseOverhead;

  const startContinuationBatch = () => {
    curBatch = {
      isMain: false,
      inlineParts: [],
      hasFramedMp4Att: false,
      hasRawMp4Att: false,
      originalPreviews: [],
      attachmentParts: [],
    };
    draftBatches.push(curBatch);
    curBytes = baseOverhead;
  };

  if (overflowFramedMp4) {
    const mp4AttBytes = estimateEncodedAttachmentBytes(overflowFramedMp4.attachmentPart.content);
    if (!curBatch || curBytes + mp4AttBytes > maxMimeBytes) {
      startContinuationBatch();
    }
    curBatch.attachmentParts.push(overflowFramedMp4.attachmentPart);
    curBatch.hasFramedMp4Att = true;
    curBytes += mp4AttBytes;
  }

  if (overflowRawMp4) {
    const mp4AttBytes = estimateEncodedAttachmentBytes(overflowRawMp4.attachmentPart.content);
    if (!curBatch || curBytes + mp4AttBytes > maxMimeBytes) {
      startContinuationBatch();
    }
    curBatch.attachmentParts.push(overflowRawMp4.attachmentPart);
    curBatch.hasRawMp4Att = true;
    curBytes += mp4AttBytes;
  }

  for (const o of overflowOriginals) {
    const attSize = estimateEncodedAttachmentBytes(o.attachmentPart.content);
    const previewSize =
      part1OriginalPreviews.length === 0
        ? estimateEncodedAttachmentBytes(o.inlinePart.content)
        : 0;
    const itemSize = attSize + previewSize;

    if (!curBatch || curBytes + itemSize > maxMimeBytes) {
      startContinuationBatch();
    }

    if (part1OriginalPreviews.length === 0) {
      curBatch.inlineParts.push(o.inlinePart);
      curBatch.originalPreviews.push(o.previewMeta);
    }
    curBatch.attachmentParts.push(o.attachmentPart);
    curBytes += itemSize;
  }

  const totalParts = draftBatches.length;
  return draftBatches.map((batch, idx) => {
    const partNumber = idx + 1;
    const subject =
      totalParts > 1
        ? `${DEFAULT_EMAIL_SUBJECT} (${partNumber}/${totalParts})`
        : DEFAULT_EMAIL_SUBJECT;
    const attachedFilenames = batch.attachmentParts.map((a) => a.filename);
    const html = buildCekrekLabsEmailHtml({
      framedCid,
      framedPreviewWidth,
      framedPreviewHeight,
      hasFramedMp4Attachment: Boolean(batch.hasFramedMp4Att),
      hasRawMp4Attachment: Boolean(batch.hasRawMp4Att),
      originalPreviews: batch.originalPreviews,
      frameName,
      sessionDateLabel: resolvedDateLabel,
      partNumber,
      totalParts,
      attachedFilenames,
    });
    const text = buildCekrekLabsEmailText({
      frameName,
      sessionDateLabel: resolvedDateLabel,
      attachedFilenames,
      hasFramedMp4: Boolean(
        batch.hasFramedMp4Att || attachedFilenames.includes(LIVE_FRAMED_MP4_ATTACHMENT_FILENAME),
      ),
      hasRawMp4: Boolean(
        batch.hasRawMp4Att || attachedFilenames.includes(LIVE_RAW_MP4_ATTACHMENT_FILENAME),
      ),
      partNumber,
      totalParts,
    });
    const attachments = [...batch.inlineParts, ...batch.attachmentParts];
    const built = {
      partNumber,
      totalParts,
      subject,
      html,
      text,
      inlineParts: batch.inlineParts,
      attachmentParts: batch.attachmentParts,
      attachments,
      estimatedMimeBytes: estimateMimeMessageBytes({ html, text, attachments }),
    };
    assertEmailBatchIntegrity(built);
    return built;
  });
}

/**
 * Compiles a planned email batch into raw RFC 2822 / MIME (.eml) bytes via Nodemailer
 * streamTransport without sending over the network. Used to inspect & test exact MIME
 * boundaries, From headers, CID matching, inline disposition, and HD attachments.
 */
export async function compileEmailBatchToRawMime({
  to,
  batch,
  fromName,
  fromEmail,
}) {
  assertEmailBatchIntegrity(batch);
  const cfg = getSmtpConfig();
  const resolvedFrom = {
    name: (fromName || cfg.fromName || 'CekrekLabs').trim(),
    address: (fromEmail || cfg.fromEmail || cfg.user).trim(),
  };
  const streamTransporter = nodemailer.createTransport({
    streamTransport: true,
    newline: 'unix',
    buffer: true,
  });
  const info = await streamTransporter.sendMail({
    from: resolvedFrom,
    replyTo: resolvedFrom,
    to,
    subject: batch.subject,
    text: batch.text,
    html: batch.html,
    attachments: batch.attachments,
  });
  return info.message.toString('utf8');
}

export async function verifySmtpConnection() {
  const transporter = createGoogleSmtpTransporter();
  try {
    await transporter.verify();
    return { ok: true };
  } catch (err) {
    throw new Error(sanitizeSmtpError(err));
  } finally {
    transporter.close();
  }
}

/**
 * Sends final HD framed photo (`cekreklabs-framed.png`), untouched original raw captures
 * (`cekreklabs-raw-01.jpg`, ...), and HD MP4 Live Photo videos (`cekreklabs-live-framed.mp4`,
 * `cekreklabs-live-raw.mp4`) with lightweight CID still thumbnails directly via Google SMTP.
 * Strictly awaits `transporter.sendMail()`, verifies Google SMTP acceptance for the exact
 * recipient, logs sanitized telemetry to terminal, and safely handles multi-part splitting
 * when total MIME size exceeds Gmail's 25 MB limit.
 */
export async function sendSessionDigitalPhoto({
  to,
  pngBuffer,
  framedPreview = null,
  framedMp4 = null,
  rawMp4 = null,
  originals = [],
  frameName = '',
  sessionId = null,
  skipRateLimit = false,
  alreadySentParts = [],
}) {
  const validTo = validateRecipientEmail(to);
  if (!validTo) {
    throw new Error('Please enter a valid email address.');
  }

  if (!skipRateLimit) {
    checkAndRecordRateLimit(validTo, { record: false });
  }

  const batches = planEmailBatches({
    pngBuffer,
    framedPreview,
    framedMp4,
    rawMp4,
    originals,
    frameName,
    sessionId,
  });

  const cfg = getSmtpConfig();
  const transporter = createGoogleSmtpTransporter();
  const sentSet = new Set(Array.isArray(alreadySentParts) ? alreadySentParts : []);
  const partReceipts = [];

  try {
    for (const batch of batches) {
      if (sentSet.has(batch.partNumber)) {
        continue;
      }

      const timestamp = new Date().toISOString();
      assertEmailBatchIntegrity(batch);
      const attachmentMeta = batch.attachmentParts.map((a) => ({
        filename: a.filename,
        size: a.content.length,
        contentType: a.contentType,
      }));
      const totalAttachmentSize = attachmentMeta.reduce((sum, a) => sum + a.size, 0);
      const primaryFilename = attachmentMeta[0]?.filename || FRAMED_ATTACHMENT_FILENAME;

      const fromAddress = { name: cfg.fromName, address: cfg.fromEmail };
      const info = await transporter.sendMail({
        from: fromAddress,
        replyTo: fromAddress,
        to: validTo,
        envelope: {
          from: cfg.user,
          to: validTo,
        },
        subject: batch.subject,
        text: batch.text,
        html: batch.html,
        attachments: batch.attachments,
      });

      const accepted = normalizeRecipientList(info.accepted);
      const rejected = normalizeRecipientList(info.rejected);
      const envelopeFrom = info.envelope?.from || cfg.user;
      const envelopeTo = normalizeRecipientList(info.envelope?.to || [validTo]);
      const messageId = info.messageId || null;
      const smtpResponse = typeof info.response === 'string' ? info.response : '';

      const recipientAccepted = accepted.some(
        (addr) => addr.toLowerCase() === validTo.toLowerCase(),
      );
      const hasRejections = rejected.length > 0;
      const has250Ack = /\b250\b/.test(smtpResponse) || Boolean(messageId);

      const telemetry = {
        timestamp,
        sessionId,
        partNumber: batch.partNumber,
        totalParts: batch.totalParts,
        subject: batch.subject,
        smtpUser: cfg.user,
        messageId,
        accepted,
        rejected,
        smtpResponse,
        envelopeFrom,
        envelopeTo,
        inlinePreviewCount: batch.inlineParts.length,
        attachmentFilename: primaryFilename,
        attachmentSize: totalAttachmentSize,
        attachments: attachmentMeta,
        estimatedMimeBytes: batch.estimatedMimeBytes,
        smtpAccepted: Boolean(recipientAccepted && !hasRejections && has250Ack),
        deliveryMode: 'smtp',
      };

      if (!telemetry.smtpAccepted) {
        const reason = hasRejections
          ? `Google SMTP rejected recipient(s): ${rejected.join(', ')}`
          : `Google SMTP did not confirm acceptance for ${validTo} (response: ${smtpResponse || 'empty'}).`;
        logSmtpDeliveryResult({ ...telemetry, error: reason }, true);
        const failErr = new Error(reason);
        failErr.completedParts = [...sentSet, ...partReceipts.map((r) => r.partNumber)];
        failErr.partReceipts = partReceipts;
        throw failErr;
      }

      logSmtpDeliveryResult(telemetry, false);
      partReceipts.push(telemetry);
    }

    if (!skipRateLimit && partReceipts.length > 0) {
      checkAndRecordRateLimit(validTo, { record: true });
    }

    const lastReceipt = partReceipts[partReceipts.length - 1] || null;
    const allAttachments = batches.flatMap((b) =>
      b.attachmentParts.map((a) => ({
        filename: a.filename,
        size: a.content.length,
        contentType: a.contentType,
      })),
    );
    const totalAttachmentBytes = allAttachments.reduce((s, a) => s + a.size, 0);

    return {
      timestamp: lastReceipt?.timestamp || new Date().toISOString(),
      sessionId,
      smtpUser: cfg.user,
      subject: batches[0]?.subject || DEFAULT_EMAIL_SUBJECT,
      messageId: partReceipts[0]?.messageId || null,
      messageIds: partReceipts.map((r) => r.messageId).filter(Boolean),
      accepted: lastReceipt?.accepted || [validTo],
      rejected: [],
      smtpResponse: lastReceipt?.smtpResponse || '',
      envelopeFrom: lastReceipt?.envelopeFrom || cfg.user,
      envelopeTo: lastReceipt?.envelopeTo || [validTo],
      inlinePreviewCount: batches.reduce((s, b) => s + b.inlineParts.length, 0),
      attachmentFilename: FRAMED_ATTACHMENT_FILENAME,
      attachmentSize: totalAttachmentBytes,
      attachments: allAttachments,
      originalCount: originals.length,
      hasFramedMp4: Boolean(framedMp4?.buffer),
      framedMp4Size: framedMp4?.buffer?.length || 0,
      hasRawMp4: Boolean(rawMp4?.buffer),
      rawMp4Size: rawMp4?.buffer?.length || 0,
      partCount: batches.length,
      completedParts: batches.map((b) => b.partNumber),
      estimatedMimeBytes: batches.reduce((s, b) => s + b.estimatedMimeBytes, 0),
      smtpAccepted: true,
      deliveryMode: 'smtp',
    };
  } catch (err) {
    const safeMsg = sanitizeSmtpError(err);
    if (
      !(err instanceof Error && /Google SMTP (rejected|did not confirm)/i.test(err.message)) &&
      err?.statusCode !== 429
    ) {
      logSmtpDeliveryResult(
        {
          timestamp: new Date().toISOString(),
          sessionId,
          partNumber: 1,
          totalParts: batches.length,
          subject: DEFAULT_EMAIL_SUBJECT,
          smtpUser: cfg.user,
          messageId: null,
          accepted: [],
          rejected: [validTo],
          smtpResponse: '',
          envelopeFrom: cfg.user,
          envelopeTo: [validTo],
          inlinePreviewCount: 0,
          attachmentFilename: FRAMED_ATTACHMENT_FILENAME,
          attachmentSize: pngBuffer.length,
          estimatedMimeBytes: 0,
          error: safeMsg,
        },
        true,
      );
    }
    const wrapped = new Error(safeMsg);
    if (err?.statusCode) wrapped.statusCode = err.statusCode;
    if (err?.retryAfterSec) wrapped.retryAfterSec = err.retryAfterSec;
    if (err?.completedParts) wrapped.completedParts = err.completedParts;
    if (err?.partReceipts) wrapped.partReceipts = err.partReceipts;
    throw wrapped;
  } finally {
    transporter.close();
  }
}
