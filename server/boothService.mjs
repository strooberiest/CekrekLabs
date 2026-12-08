/**
 * CekrekLabs Local Silent Print & Google SMTP Email Delivery Service
 *
 * Security & Reliability Guarantees:
 * - Isolated per-session storage (.booth-runtime/sessions/<sessionId>/)
 * - Per-session cryptographic authorization token (X-Booth-Session-Token, stored as SHA-256 hash)
 *   so Customer B can never access, poll, or email Customer A's photos
 * - Silent printing to Epson L3110 via OS spooler (CUPS lp/lpstat on macOS/Linux,
 *   PowerShell PrintDocument on Windows) with real honest status tracking
 * - Strictly prevents duplicate print jobs & duplicate email sends
 * - Never auto-retries when previous print status is unknown; operator-only retry on explicit error
 * - Sends ONLY the session's original HD `digital.png` as `cekreklabs-framed.png` directly via
 *   Google SMTP (Nodemailer) — NEVER exposes an arbitrary open SMTP relay endpoint
 * - Automatic retention cleanup that NEVER deletes files while print or email jobs are active
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  LIVE_FRAMED_MP4_ATTACHMENT_FILENAME,
  LIVE_RAW_MP4_ATTACHMENT_FILENAME,
  buildOriginalFilename,
  detectImageMimeFromBuffer,
  getSmtpConfig,
  isSmtpReady,
  loadServerEnv,
  mimeTypeToExtension,
  sendSessionDigitalPhoto,
  syncServerEnvIfChanged,
  validateMp4AttachmentBuffer,
  validateRecipientEmail,
} from './emailService.mjs';
import {
  analyzeVideoMotionQuality,
  checkFfmpegAvailable,
  encodeFramedSequenceToMp4,
  encodeRawSessionMp4,
  extractSlotFramesWithFfmpeg,
  probeMediaFile,
} from './ffmpegService.mjs';
import {
  consumePaidOrderForSession,
  handlePaymentApiRequest,
  verifyAndBindPaidOrderForBoothSession,
} from './paymentService.mjs';

const execFileAsync = promisify(execFile);

const ROOT_DIR = process.cwd();
const RUNTIME_DIR = path.resolve(ROOT_DIR, '.booth-runtime');
const SESSIONS_DIR = path.join(RUNTIME_DIR, 'sessions');

loadServerEnv(false);

export function getBoothConfig() {
  syncServerEnvIfChanged();
  return {
    printerName: process.env.BOOTH_PRINTER_NAME || 'Epson_L3110',
    printMode: (process.env.BOOTH_PRINT_MODE || 'auto').toLowerCase(), // 'auto' | 'simulate'
    operatorPin: (process.env.BOOTH_OPERATOR_PIN || '').trim(),
    retentionMinutes: Math.max(1, Number(process.env.BOOTH_RETENTION_MINUTES || 15)),
  };
}

export function verifyOperatorPin(providedPin, expectedPin) {
  const actual = typeof providedPin === 'string' ? providedPin.trim() : '';
  const expected = typeof expectedPin === 'string' ? expectedPin.trim() : '';
  if (!actual || !expected) return false;
  const actualBuf = Buffer.from(actual, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

fs.mkdirSync(SESSIONS_DIR, { recursive: true });

const sessions = new Map();
const activePollers = new Map();
const activeRawEncodes = new Map();

function sanitizeSessionId(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim();
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(cleaned)) return null;
  return cleaned;
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function verifySessionToken(record, providedToken) {
  if (!record?.sessionTokenHash || typeof providedToken !== 'string' || !providedToken.trim()) {
    return false;
  }
  const actualBuf = Buffer.from(hashToken(providedToken.trim()), 'hex');
  const expectedBuf = Buffer.from(record.sessionTokenHash, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function getHeaderSessionToken(req) {
  const headers = req.headers || {};
  const raw = headers['x-booth-session-token'] ?? headers['X-Booth-Session-Token'];
  return Array.isArray(raw) ? raw[0] : raw || '';
}

function getSessionDir(sessionId) {
  return path.join(SESSIONS_DIR, sessionId);
}

function persistSession(record) {
  const dir = getSessionDir(record.sessionId);
  fs.mkdirSync(dir, { recursive: true });
  const metaPath = path.join(dir, 'meta.json');
  fs.writeFileSync(metaPath, JSON.stringify(record, null, 2));
}

function loadSession(sessionId) {
  if (sessions.has(sessionId)) return sessions.get(sessionId);
  const metaPath = path.join(getSessionDir(sessionId), 'meta.json');
  if (!fs.existsSync(metaPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    sessions.set(sessionId, parsed);
    return parsed;
  } catch {
    return null;
  }
}

function stripDataUrlPrefix(dataUrl) {
  const idx = dataUrl.indexOf(',');
  return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
}

function isJobActive(status) {
  return (
    status === 'preparing' ||
    status === 'queued' ||
    status === 'printing' ||
    status === 'sending' ||
    status === 'rendering' ||
    status === 'encoding' ||
    status === 'uploading'
  );
}

function toPublicSessionState(record) {
  return {
    sessionId: record.sessionId,
    frameName: record.frameName,
    createdAt: record.createdAt,
    printJob: { ...record.printJob },
    emailJob: { ...record.emailJob },
    ...(record.liveVideoJob ? { liveVideoJob: { ...record.liveVideoJob } } : {}),
    customerClosed: Boolean(record.customerClosed),
  };
}

// ============================================================================
// REAL OS PRINTER INTEGRATION (CUPS Epson L3110 + Honest Status Polling)
// ============================================================================

async function detectTargetPrinter(preferredName) {
  if (process.platform === 'win32') {
    return preferredName || 'EPSON L3110 Series';
  }
  try {
    const { stdout } = await execFileAsync('lpstat', ['-p'], { timeout: 3000 });
    const lines = stdout.split(/\r?\n/);
    const installed = [];
    for (const line of lines) {
      const m = /^printer\s+(\S+)\s+/i.exec(line);
      if (m) installed.push(m[1]);
    }
    if (installed.length === 0) return null;
    const exact = installed.find((p) => p.toLowerCase() === preferredName.toLowerCase());
    if (exact) return exact;
    const l3110 = installed.find((p) => /l3110/i.test(p) || (/epson/i.test(p) && /3110/i.test(p)));
    if (l3110) return l3110;
    return null;
  } catch {
    return null;
  }
}

function stopPoller(sessionId) {
  const timer = activePollers.get(sessionId);
  if (timer) {
    clearInterval(timer);
    activePollers.delete(sessionId);
  }
}

function startCupsStatusPoller(record, printerName, cupsJobId) {
  stopPoller(record.sessionId);
  const startedAt = Date.now();
  const MAX_POLL_MS = 5 * 60 * 1000;

  const timer = setInterval(async () => {
    try {
      if (Date.now() - startedAt > MAX_POLL_MS) {
        record.printJob.status = 'unknown';
        record.printJob.completionConfirmed = false;
        record.printJob.message = 'Printer status timed out. Operator should verify physical tray.';
        record.printJob.updatedAt = Date.now();
        persistSession(record);
        stopPoller(record.sessionId);
        return;
      }

      const activeOut = await execFileAsync('lpstat', ['-W', 'not-completed', '-o', printerName], {
        timeout: 3000,
      })
        .then((r) => r.stdout)
        .catch(() => '');

      if (activeOut.includes(cupsJobId)) {
        const pStatus = await execFileAsync('lpstat', ['-p', printerName], { timeout: 3000 })
          .then((r) => r.stdout)
          .catch(() => '');

        if (/disabled|stopped|offline|error/i.test(pStatus)) {
          record.printJob.status = 'error';
          record.printJob.completionConfirmed = false;
          record.printJob.error = `Printer ${printerName} is stopped or offline.`;
          record.printJob.message = 'Printer needs operator attention.';
          record.printJob.updatedAt = Date.now();
          persistSession(record);
          stopPoller(record.sessionId);
          return;
        }

        const isActivelyPrinting =
          pStatus.includes(cupsJobId) || /now printing/i.test(pStatus);
        record.printJob.status = isActivelyPrinting ? 'printing' : 'queued';
        record.printJob.completionConfirmed = false;
        record.printJob.message = isActivelyPrinting
          ? `Printing on ${printerName}...`
          : `Queued on ${printerName}...`;
        record.printJob.updatedAt = Date.now();
        persistSession(record);
        return;
      }

      const doneOut = await execFileAsync('lpstat', ['-W', 'completed', '-o', printerName], {
        timeout: 3000,
      })
        .then((r) => r.stdout)
        .catch(() => '');

      if (doneOut.includes(cupsJobId)) {
        record.printJob.status = 'completed';
        record.printJob.completionConfirmed = true;
        record.printJob.completedAt = Date.now();
        record.printJob.message = `Completed on ${printerName}.`;
        record.printJob.updatedAt = Date.now();
        persistSession(record);
        stopPoller(record.sessionId);
        return;
      }

      record.printJob.status = 'unknown';
      record.printJob.completionConfirmed = false;
      record.printJob.message = 'Print job left queue without completion confirmation.';
      record.printJob.updatedAt = Date.now();
      persistSession(record);
      stopPoller(record.sessionId);
    } catch {
      // Keep polling on transient lpstat hiccup
    }
  }, 1500);

  activePollers.set(record.sessionId, timer);
}

async function dispatchPrintJob(record, printFilePath) {
  const cfg = getBoothConfig();
  record.printJob.status = 'preparing';
  record.printJob.completionConfirmed = false;
  record.printJob.error = null;
  record.printJob.message = 'Preparing 4R dual-strip print sheet...';
  record.printJob.updatedAt = Date.now();
  persistSession(record);

  if (cfg.printMode === 'simulate') {
    record.printJob.printerName = `${cfg.printerName} (Simulated)`;
    record.printJob.status = 'queued';
    record.printJob.message = 'Queued on Epson L3110 (simulation)...';
    record.printJob.updatedAt = Date.now();
    persistSession(record);

    setTimeout(() => {
      if (record.printJob.status !== 'queued') return;
      record.printJob.status = 'printing';
      record.printJob.message = 'Printing 4R dual-strip photo...';
      record.printJob.updatedAt = Date.now();
      persistSession(record);
    }, 1800);

    setTimeout(() => {
      if (record.printJob.status !== 'printing') return;
      record.printJob.status = 'completed';
      record.printJob.completionConfirmed = true;
      record.printJob.completedAt = Date.now();
      record.printJob.message = 'Print completed.';
      record.printJob.updatedAt = Date.now();
      persistSession(record);
    }, 6500);
    return;
  }

  const detectedPrinter = await detectTargetPrinter(cfg.printerName);
  if (!detectedPrinter) {
    record.printJob.status = 'error';
    record.printJob.completionConfirmed = false;
    record.printJob.error = `Printer "${cfg.printerName}" is not connected or installed in OS print spooler.`;
    record.printJob.message = 'Printer offline — operator attention needed.';
    record.printJob.updatedAt = Date.now();
    persistSession(record);
    return;
  }

  record.printJob.printerName = detectedPrinter;

  try {
    if (process.platform === 'win32') {
      const safePrinter = detectedPrinter.replace(/'/g, "''");
      const safeFile = printFilePath.replace(/'/g, "''");
      const psScript = `
        Add-Type -AssemblyName System.Drawing
        $doc = New-Object System.Drawing.Printing.PrintDocument
        $doc.PrinterSettings.PrinterName = '${safePrinter}'
        if (-not $doc.PrinterSettings.IsValid) { throw "Invalid printer: ${safePrinter}" }
        $doc.DefaultPageSettings.Landscape = $false
        $img = [System.Drawing.Image]::FromFile('${safeFile}')
        $doc.add_PrintPage({
          param($s, $e)
          $e.Graphics.DrawImage($img, $e.PageBounds)
          $e.HasMorePages = $false
        })
        $doc.Print()
        $img.Dispose()
      `;
      record.printJob.status = 'printing';
      record.printJob.message = `Sending 4R sheet to ${detectedPrinter}...`;
      record.printJob.updatedAt = Date.now();
      persistSession(record);

      await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
        timeout: 30000,
      });

      record.printJob.status = 'queued';
      record.printJob.completionConfirmed = false;
      record.printJob.message = `Sent to ${detectedPrinter} print queue.`;
      record.printJob.updatedAt = Date.now();
      persistSession(record);
      return;
    }

    const { stdout } = await execFileAsync(
      'lp',
      [
        '-d',
        detectedPrinter,
        '-t',
        `cekreklabs-${record.sessionId}`,
        '-o',
        'media=4x6',
        '-o',
        'fit-to-page',
        printFilePath,
      ],
      { timeout: 15000 },
    );

    const match = /request id is\s+(\S+)/i.exec(stdout);
    const cupsJobId = match ? match[1] : null;
    record.printJob.spoolerJobId = cupsJobId;
    record.printJob.status = 'queued';
    record.printJob.completionConfirmed = false;
    record.printJob.message = `Queued on ${detectedPrinter}...`;
    record.printJob.updatedAt = Date.now();
    persistSession(record);

    if (cupsJobId) {
      startCupsStatusPoller(record, detectedPrinter, cupsJobId);
    }
  } catch (err) {
    record.printJob.status = 'error';
    record.printJob.completionConfirmed = false;
    record.printJob.error = err instanceof Error ? err.message : 'Failed to submit print job.';
    record.printJob.message = 'Printing failed — operator retry required.';
    record.printJob.updatedAt = Date.now();
    persistSession(record);
  }
}

// ============================================================================
// DATA RETENTION SWEEPER (Never deletes files while print or email is active!)
// ============================================================================

export function sweepExpiredSessions(now = Date.now()) {
  const cfg = getBoothConfig();
  const maxAgeMs = cfg.retentionMinutes * 60 * 1000;
  let removed = 0;

  if (!fs.existsSync(SESSIONS_DIR)) return 0;

  for (const entry of fs.readdirSync(SESSIONS_DIR)) {
    const sessionId = sanitizeSessionId(entry);
    if (!sessionId) continue;
    const record = loadSession(sessionId);
    if (!record) continue;

    if (
      isJobActive(record.printJob?.status) ||
      isJobActive(record.emailJob?.status) ||
      isJobActive(record.liveVideoJob?.status)
    ) {
      continue;
    }

    const lastActivity = Math.max(
      record.createdAt || 0,
      record.printJob?.updatedAt || 0,
      record.emailJob?.updatedAt || 0,
      record.liveVideoJob?.updatedAt || 0,
      record.customerClosedAt || 0,
    );

    if (now - lastActivity >= maxAgeMs) {
      stopPoller(sessionId);
      sessions.delete(sessionId);
      fs.rmSync(getSessionDir(sessionId), { recursive: true, force: true });
      removed += 1;
    }
  }
  return removed;
}

const retentionTimer = setInterval(() => {
  try {
    sweepExpiredSessions();
  } catch {
    // Ignore sweep errors
  }
}, 60 * 1000);
retentionTimer.unref?.();

// ============================================================================
// HTTP REQUEST HANDLER (Mounted in Vite middleware OR standalone server)
// ============================================================================

function readJsonBody(req, maxBytes = 40 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error('Invalid JSON payload.'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

export async function handleBoothApiRequest(req, res) {
  const urlObj = new URL(req.url || '/', 'http://localhost');
  const pathname = urlObj.pathname;

  if (pathname.startsWith('/api/payments') || pathname === '/api/webhooks/fintar') {
    return handlePaymentApiRequest(req, res);
  }

  if (!pathname.startsWith('/api/booth')) {
    return false;
  }

  try {
    // GET /api/booth/health (never exposes SMTP_PASS or secrets!)
    if (req.method === 'GET' && pathname === '/api/booth/health') {
      const cfg = getBoothConfig();
      const smtpCfg = getSmtpConfig();
      const detected = await detectTargetPrinter(cfg.printerName);
      const ffmpegStatus = await checkFfmpegAvailable();
      sendJson(res, 200, {
        ok: true,
        configuredPrinter: cfg.printerName,
        detectedPrinter: detected,
        printMode: cfg.printMode,
        emailEnabled: smtpCfg.enabled,
        smtpHost: smtpCfg.host,
        smtpConfigured: isSmtpReady(),
        ffmpegAvailable: ffmpegStatus.available,
        retentionMinutes: cfg.retentionMinutes,
      });
      return true;
    }

    // POST /api/booth/print — Store final HD digital PNG, untouched originals, inline previews & 4R sheet
    if (req.method === 'POST' && pathname === '/api/booth/print') {
      const body = await readJsonBody(req, 80 * 1024 * 1024);
      const sessionId = sanitizeSessionId(body.sessionId);
      if (!sessionId) {
        sendJson(res, 400, { error: 'Invalid or missing sessionId.' });
        return true;
      }

      const existing = loadSession(sessionId);
      if (existing) {
        // Strict duplicate print prevention: require valid token to read existing session
        const providedToken = getHeaderSessionToken(req);
        if (!verifySessionToken(existing, providedToken)) {
          sendJson(res, 409, { error: 'Session ID already exists.' });
          return true;
        }
        sendJson(res, 200, {
          deduplicated: true,
          session: toPublicSessionState(existing),
        });
        return true;
      }

      if (typeof body.digitalPng !== 'string' || typeof body.printSheet4RPng !== 'string') {
        sendJson(res, 400, { error: 'Both digitalPng and printSheet4RPng are required.' });
        return true;
      }

      // Enforce verified single-use Fintar QRIS paid session when PAYMENT_ENABLED=true
      const paymentOrderId =
        body.paymentOrderId ||
        req.headers?.['x-payment-order-id'] ||
        req.headers?.['X-Payment-Order-Id'] ||
        null;
      const paidSessionToken =
        body.paidSessionToken ||
        req.headers?.['x-payment-session-token'] ||
        req.headers?.['X-Payment-Session-Token'] ||
        null;
      const paymentCheck = verifyAndBindPaidOrderForBoothSession({
        orderId: Array.isArray(paymentOrderId) ? paymentOrderId[0] : paymentOrderId,
        paidSessionToken: Array.isArray(paidSessionToken) ? paidSessionToken[0] : paidSessionToken,
        boothSessionId: sessionId,
      });
      if (!paymentCheck.ok) {
        sendJson(res, paymentCheck.statusCode || 402, {
          error: paymentCheck.error || 'Pembayaran QRIS belum terverifikasi.',
          ...(paymentCheck.code ? { code: paymentCheck.code } : {}),
          ...(paymentCheck.overtimeFee ? { overtimeFee: paymentCheck.overtimeFee } : {}),
          ...(paymentCheck.overtimeSeconds ? { overtimeSeconds: paymentCheck.overtimeSeconds } : {}),
        });
        return true;
      }

      const dir = getSessionDir(sessionId);
      fs.mkdirSync(dir, { recursive: true });
      const digitalPath = path.join(dir, 'digital.png');
      const printPath = path.join(dir, 'print-4r.png');

      fs.writeFileSync(digitalPath, Buffer.from(stripDataUrlPrefix(body.digitalPng), 'base64'));
      fs.writeFileSync(printPath, Buffer.from(stripDataUrlPrefix(body.printSheet4RPng), 'base64'));

      // Store lightweight inline preview for the framed strip separately from HD digital.png
      let framedPreviewMeta = null;
      if (body.framedPreview && typeof body.framedPreview.dataUrl === 'string') {
        const previewBuf = Buffer.from(stripDataUrlPrefix(body.framedPreview.dataUrl), 'base64');
        const previewMime = detectImageMimeFromBuffer(previewBuf);
        if (previewMime) {
          const previewExt = mimeTypeToExtension(previewMime);
          const previewFile = `framed-preview.${previewExt}`;
          fs.writeFileSync(path.join(dir, previewFile), previewBuf);
          framedPreviewMeta = {
            file: previewFile,
            mimeType: previewMime,
            width: Number(body.framedPreview.width) || 0,
            height: Number(body.framedPreview.height) || 0,
          };
        }
      }

      // Store untouched original raw captures & their lightweight previews in isolated session folders
      const savedOriginals = [];
      if (Array.isArray(body.originals) && body.originals.length > 0) {
        const originalsDir = path.join(dir, 'originals');
        const previewsDir = path.join(dir, 'previews');
        fs.mkdirSync(originalsDir, { recursive: true });
        fs.mkdirSync(previewsDir, { recursive: true });

        const maxOriginals = 16;
        for (let i = 0; i < Math.min(body.originals.length, maxOriginals); i++) {
          const item = body.originals[i];
          if (!item || typeof item.dataUrl !== 'string') continue;
          const rawBuf = Buffer.from(stripDataUrlPrefix(item.dataUrl), 'base64');
          const rawMime = detectImageMimeFromBuffer(rawBuf);
          if (!rawMime) continue;

          const shotIndex = i + 1;
          const filename = buildOriginalFilename(shotIndex, rawMime);
          fs.writeFileSync(path.join(originalsDir, filename), rawBuf);

          let previewFile = null;
          let previewMime = null;
          if (typeof item.previewDataUrl === 'string') {
            const pBuf = Buffer.from(stripDataUrlPrefix(item.previewDataUrl), 'base64');
            const pMime = detectImageMimeFromBuffer(pBuf);
            if (pMime) {
              previewMime = pMime;
              previewFile = `original-${String(shotIndex).padStart(2, '0')}-preview.${mimeTypeToExtension(pMime)}`;
              fs.writeFileSync(path.join(previewsDir, previewFile), pBuf);
            }
          }

          savedOriginals.push({
            index: shotIndex,
            filename,
            mimeType: rawMime,
            size: rawBuf.length,
            width: Number(item.width) || 0,
            height: Number(item.height) || 0,
            previewFile,
            previewMime,
          });
        }
      }

      // Mint per-session authorization token (stored only as SHA-256 hash on disk)
      const sessionToken = crypto.randomBytes(32).toString('hex');
      const now = Date.now();
      const record = {
        sessionId,
        sessionTokenHash: hashToken(sessionToken),
        frameName: typeof body.frameName === 'string' ? body.frameName : 'CekrekLabs Strip',
        framedPreview: framedPreviewMeta,
        originals: savedOriginals,
        createdAt: now,
        customerClosed: false,
        customerClosedAt: null,
        printJob: {
          jobId: `prt-${sessionId}-${crypto.randomBytes(3).toString('hex')}`,
          idempotencyKey:
            typeof body.idempotencyKey === 'string' ? body.idempotencyKey : sessionId,
          status: 'preparing',
          completionConfirmed: false,
          attempts: 1,
          printerName: getBoothConfig().printerName,
          spoolerJobId: null,
          message: 'Preparing 4R dual-strip print job...',
          error: null,
          createdAt: now,
          updatedAt: now,
          completedAt: null,
        },
        emailJob: {
          status: 'idle',
          recipient: null,
          deliveryMode: null,
          smtpAccepted: false,
          messageId: null,
          messageIds: [],
          accepted: [],
          rejected: [],
          smtpResponse: null,
          envelopeFrom: null,
          envelopeTo: [],
          attachmentFilename: null,
          attachmentSize: null,
          attachments: [],
          originalCount: savedOriginals.length,
          partCount: 1,
          completedParts: [],
          error: null,
          sentAt: null,
          updatedAt: now,
        },
        liveVideoJob: {
          status: 'idle',
          progress: 0,
          framedFilename: LIVE_FRAMED_MP4_ATTACHMENT_FILENAME,
          rawFilename: LIVE_RAW_MP4_ATTACHMENT_FILENAME,
          framedWidth: 0,
          framedHeight: 0,
          framedFps: 0,
          framedFrameCount: 0,
          framedDurationMs: 0,
          framedSizeBytes: 0,
          rawWidth: 0,
          rawHeight: 0,
          rawFps: 0,
          rawFrameCount: 0,
          rawDurationMs: 0,
          rawSizeBytes: 0,
          cameraWidth: 0,
          cameraHeight: 0,
          cameraFps: 0,
          encodingMs: 0,
          error: null,
          updatedAt: now,
        },
      };

      sessions.set(sessionId, record);
      persistSession(record);

      // Fire background silent printing immediately without blocking response
      void dispatchPrintJob(record, printPath);

      sendJson(res, 202, {
        deduplicated: false,
        sessionToken,
        session: toPublicSessionState(record),
      });
      return true;
    }

    // POST /api/booth/print/retry — Operator-only retry strictly when previous print failed with error
    if (req.method === 'POST' && pathname === '/api/booth/print/retry') {
      const body = await readJsonBody(req);
      const sessionId = sanitizeSessionId(body.sessionId);
      if (!sessionId) {
        sendJson(res, 400, { error: 'Invalid sessionId.' });
        return true;
      }

      const cfg = getBoothConfig();
      if (!verifyOperatorPin(body.operatorPin, cfg.operatorPin)) {
        sendJson(res, 403, { error: 'Invalid operator PIN.' });
        return true;
      }

      const record = loadSession(sessionId);
      if (!record) {
        sendJson(res, 404, { error: 'Session not found.' });
        return true;
      }

      if (record.printJob.status !== 'error') {
        sendJson(res, 409, {
          error: `Cannot retry print job in "${record.printJob.status}" state. Retry is only allowed after an explicit error.`,
          session: toPublicSessionState(record),
        });
        return true;
      }

      const printPath = path.join(getSessionDir(sessionId), 'print-4r.png');
      if (!fs.existsSync(printPath)) {
        sendJson(res, 410, { error: 'Print sheet file is no longer available.' });
        return true;
      }

      record.printJob.attempts += 1;
      record.printJob.error = null;
      record.printJob.updatedAt = Date.now();
      persistSession(record);

      void dispatchPrintJob(record, printPath);

      sendJson(res, 202, { session: toPublicSessionState(record) });
      return true;
    }

    // POST /api/booth/session/:id/raw-video — Authorized upload of high-res MediaRecorder video
    // Starts async FFmpeg encoding for cekreklabs-live-raw.mp4 (H.264 yuv420p +faststart, no audio)
    // while extracting crisp source-FPS per-slot frames for edited framed MP4 compositing.
    const sessionRawVideoMatch = /^\/api\/booth\/session\/([a-zA-Z0-9_-]+)\/raw-video$/.exec(pathname);
    if (req.method === 'POST' && sessionRawVideoMatch) {
      const sessionId = sanitizeSessionId(sessionRawVideoMatch[1]);
      if (!sessionId) {
        sendJson(res, 400, { error: 'Invalid sessionId.' });
        return true;
      }

      const record = loadSession(sessionId);
      if (!record) {
        sendJson(res, 404, { error: 'Session not found or expired.' });
        return true;
      }

      const token = getHeaderSessionToken(req);
      if (!verifySessionToken(record, token)) {
        sendJson(res, 401, { error: 'Unauthorized session token.' });
        return true;
      }

      const ffmpegStatus = await checkFfmpegAvailable();
      if (!ffmpegStatus.available) {
        sendJson(res, 200, {
          ffmpegAvailable: false,
          sourceFps: 0,
          slotFrames: {},
          session: toPublicSessionState(record),
        });
        return true;
      }

      const body = await readJsonBody(req, 120 * 1024 * 1024);
      if (typeof body.videoBase64 !== 'string' || body.videoBase64.length < 128) {
        sendJson(res, 400, { error: 'Valid videoBase64 payload is required.' });
        return true;
      }

      const sessionDir = getSessionDir(sessionId);
      const workDir = path.join(sessionDir, 'work');
      fs.mkdirSync(workDir, { recursive: true });

      const mimeStr = String(body.videoMimeType || 'video/webm').toLowerCase();
      const rawExt = mimeStr.includes('mp4') ? 'mp4' : 'webm';
      const rawSourcePath = path.join(workDir, `raw-source.${rawExt}`);
      fs.writeFileSync(rawSourcePath, Buffer.from(stripDataUrlPrefix(body.videoBase64), 'base64'));

      const sourceProbe = await probeMediaFile(rawSourcePath).catch(() => null);
      const mirrored = Boolean(body.mirrored);
      const rawMp4Path = path.join(sessionDir, LIVE_RAW_MP4_ATTACHMENT_FILENAME);

      record.liveVideoJob = {
        ...(record.liveVideoJob || {}),
        status: 'encoding',
        progress: 20,
        framedFilename: LIVE_FRAMED_MP4_ATTACHMENT_FILENAME,
        rawFilename: LIVE_RAW_MP4_ATTACHMENT_FILENAME,
        cameraWidth: sourceProbe?.width || Number(body.cameraWidth) || 0,
        cameraHeight: sourceProbe?.height || Number(body.cameraHeight) || 0,
        cameraFps:
          sourceProbe && sourceProbe.effectiveFps > 0 && sourceProbe.effectiveFps <= 120
            ? sourceProbe.effectiveFps
            : Number(body.cameraFps) || 30,
        error: null,
        updatedAt: Date.now(),
      };
      persistSession(record);

      // Encode cekreklabs-live-raw.mp4 FIRST sequentially (zero CPU core thrashing on Intel MacBooks!)
      // so per-slot extraction reads frame-accurately from clean H.264 90 kHz PTS without WebM keyframe drift.
      const rawEncodePromise = (async () => {
        const mp4Res = await encodeRawSessionMp4({
          inputPath: rawSourcePath,
          outputPath: rawMp4Path,
          mirrored,
        });
        record.liveVideoJob = {
          ...(record.liveVideoJob || {}),
          rawSizeBytes: mp4Res.sizeBytes,
          rawWidth: mp4Res.width,
          rawHeight: mp4Res.height,
          rawFps: mp4Res.effectiveFps,
          rawFrameCount: mp4Res.frameCount,
          rawDurationMs: mp4Res.durationMs,
          encodingMs: (record.liveVideoJob?.encodingMs || 0) + mp4Res.encodingMs,
          updatedAt: Date.now(),
        };
        persistSession(record);
        return mp4Res;
      })();

      activeRawEncodes.set(sessionId, rawEncodePromise);
      let rawMp4Result = null;
      try {
        rawMp4Result = await rawEncodePromise;
      } catch (err) {
        console.error('[booth-service] Raw MP4 FFmpeg encoding error:', err?.message || err);
      } finally {
        if (activeRawEncodes.get(sessionId) === rawEncodePromise) {
          activeRawEncodes.delete(sessionId);
        }
      }

      const rawTrueFps =
        (rawMp4Result && rawMp4Result.effectiveFps > 0 && rawMp4Result.effectiveFps <= 120
          ? rawMp4Result.effectiveFps
          : sourceProbe && sourceProbe.effectiveFps > 0 && sourceProbe.effectiveFps <= 120
            ? sourceProbe.effectiveFps
            : Number(body.cameraFps) || 30);
      const actualSourceFps = Math.max(5, Math.min(30, Math.round(rawTrueFps * 100) / 100));

      // Extract frame-accurate, native-FPS per-slot frames (ZERO fake frame duplication, ZERO hardcoded 90-frame cap!)
      const slotFrames = {};
      const slotFrameFps = {};
      const slotAlreadyMirrored = {};
      const useCleanRawMp4 = Boolean(rawMp4Result && fs.existsSync(rawMp4Path));
      const windows = Array.isArray(body.slotWindows) ? body.slotWindows.slice(0, 16) : [];
      for (const win of windows) {
        const slotId = Number(win?.slotId);
        if (!Number.isInteger(slotId) || slotId < 0 || slotId > 15) continue;
        let sourceForSlot = useCleanRawMp4 ? rawMp4Path : rawSourcePath;
        let slotSourceFps = actualSourceFps;
        let isRetake = false;
        if (typeof win.retakeVideoBase64 === 'string' && win.retakeVideoBase64.length >= 128) {
          isRetake = true;
          const retakeMime = String(win.retakeMimeType || 'video/webm').toLowerCase();
          const retakeExt = retakeMime.includes('mp4') ? 'mp4' : 'webm';
          sourceForSlot = path.join(workDir, `retake-slot-${slotId}.${retakeExt}`);
          fs.writeFileSync(
            sourceForSlot,
            Buffer.from(stripDataUrlPrefix(win.retakeVideoBase64), 'base64'),
          );
          slotSourceFps = 0; // probe retake clip's true PTS FPS
        }
        const slotOutDir = path.join(workDir, `slot-${slotId}`);
        try {
          const extracted = await extractSlotFramesWithFfmpeg({
            videoPath: sourceForSlot,
            outDir: slotOutDir,
            startMs: Number(win.startTimeMs) || 0,
            endMs: Number(win.endTimeMs) || 3000,
            targetMaxFps: 30,
            sourceFps: slotSourceFps,
            maxFrames: 180,
            maxLongSide: 960,
          });
          slotFrames[slotId] = extracted.files;
          slotFrameFps[slotId] = extracted.fps;
          // Non-retake slots extracted from cekreklabs-live-raw.mp4 already have `mirrored` baked in
          slotAlreadyMirrored[slotId] = !isRetake && useCleanRawMp4 && mirrored;
        } catch {
          slotFrames[slotId] = [];
          slotFrameFps[slotId] = actualSourceFps;
          slotAlreadyMirrored[slotId] = false;
        }
      }

      sendJson(res, 200, {
        ffmpegAvailable: true,
        sourceFps: actualSourceFps,
        slotFrames,
        slotFrameFps,
        slotAlreadyMirrored,
        session: toPublicSessionState(record),
      });
      return true;
    }

    // GET /api/booth/session/:id/slot-frame/:slot/:file — Serve extracted slot frame JPEG (token-authenticated)
    const slotFrameMatch =
      /^\/api\/booth\/session\/([a-zA-Z0-9_-]+)\/slot-frame\/(\d{1,2})\/(frame-\d{3,4}\.jpg)$/.exec(
        pathname,
      );
    if (req.method === 'GET' && slotFrameMatch) {
      const sessionId = sanitizeSessionId(slotFrameMatch[1]);
      const slotId = Number(slotFrameMatch[2]);
      const filename = slotFrameMatch[3];
      if (!sessionId || !Number.isInteger(slotId) || slotId < 0 || slotId > 15) {
        sendJson(res, 400, { error: 'Invalid slot frame request.' });
        return true;
      }
      const record = loadSession(sessionId);
      if (!record) {
        sendJson(res, 404, { error: 'Session not found.' });
        return true;
      }
      const token = getHeaderSessionToken(req);
      if (!verifySessionToken(record, token)) {
        sendJson(res, 401, { error: 'Unauthorized session token.' });
        return true;
      }
      const filePath = path.join(getSessionDir(sessionId), 'work', `slot-${slotId}`, filename);
      if (!fs.existsSync(filePath)) {
        sendJson(res, 404, { error: 'Slot frame not found.' });
        return true;
      }
      const buf = fs.readFileSync(filePath);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'no-store');
      res.end(buf);
      return true;
    }

    // POST /api/booth/session/:id/framed-frames — Encode composited HD strip frames into cekreklabs-live-framed.mp4
    const framedFramesMatch =
      /^\/api\/booth\/session\/([a-zA-Z0-9_-]+)\/framed-frames$/.exec(pathname);
    if (req.method === 'POST' && framedFramesMatch) {
      const sessionId = sanitizeSessionId(framedFramesMatch[1]);
      if (!sessionId) {
        sendJson(res, 400, { error: 'Invalid sessionId.' });
        return true;
      }
      const record = loadSession(sessionId);
      if (!record) {
        sendJson(res, 404, { error: 'Session not found or expired.' });
        return true;
      }
      const token = getHeaderSessionToken(req);
      if (!verifySessionToken(record, token)) {
        sendJson(res, 401, { error: 'Unauthorized session token.' });
        return true;
      }

      const body = await readJsonBody(req, 90 * 1024 * 1024);
      const frames = Array.isArray(body.framesBase64) ? body.framesBase64 : [];
      if (frames.length < 2 || frames.length > 240) {
        sendJson(res, 400, { error: 'Between 2 and 240 composited frames are required.' });
        return true;
      }

      const sessionDir = getSessionDir(sessionId);
      const workDir = path.join(sessionDir, 'work');
      const framedDir = path.join(workDir, 'framed');
      fs.rmSync(framedDir, { recursive: true, force: true });
      fs.mkdirSync(framedDir, { recursive: true });

      for (let i = 0; i < frames.length; i++) {
        const b64 = frames[i];
        if (typeof b64 !== 'string' || b64.length < 32) continue;
        const idxStr = String(i + 1).padStart(4, '0');
        fs.writeFileSync(
          path.join(framedDir, `frame-${idxStr}.jpg`),
          Buffer.from(stripDataUrlPrefix(b64), 'base64'),
        );
      }

      // Preserve exact fractional source FPS (e.g. 29.97 or 24.5) instead of snapping to 30
      const rawFpsNum = Number(body.fps);
      const fps = Math.min(30, Math.max(5, Number.isFinite(rawFpsNum) && rawFpsNum > 0 ? Math.round(rawFpsNum * 100) / 100 : 30));
      const framedMp4Path = path.join(sessionDir, LIVE_FRAMED_MP4_ATTACHMENT_FILENAME);

      const framedRes = await encodeFramedSequenceToMp4({
        framesDir: framedDir,
        outputPath: framedMp4Path,
        fps,
      });

      // Ensure background cekreklabs-live-raw.mp4 encoding has also completed before cleaning up workDir
      const pendingRaw = activeRawEncodes.get(sessionId);
      if (pendingRaw) {
        await pendingRaw.catch(() => null);
      }

      // Clean up temporary work frames & raw source video immediately
      fs.rmSync(workDir, { recursive: true, force: true });

      record.liveVideoJob = {
        ...(record.liveVideoJob || {}),
        status: 'ready',
        progress: 100,
        framedFilename: LIVE_FRAMED_MP4_ATTACHMENT_FILENAME,
        rawFilename: LIVE_RAW_MP4_ATTACHMENT_FILENAME,
        framedWidth: framedRes.width,
        framedHeight: framedRes.height,
        framedFps: framedRes.effectiveFps || fps,
        framedFrameCount: framedRes.frameCount,
        framedDurationMs: framedRes.durationMs,
        framedSizeBytes: framedRes.sizeBytes,
        encodingMs: (record.liveVideoJob?.encodingMs || 0) + framedRes.encodingMs,
        error: null,
        updatedAt: Date.now(),
      };
      persistSession(record);

      sendJson(res, 200, { session: toPublicSessionState(record) });
      return true;
    }

    // POST /api/booth/email — Authorized session-bound HD photo delivery via Google SMTP (Nodemailer)
    // Strictly rejects arbitrary subject/html/attachment payloads; NEVER acts as an open SMTP relay.
    if (req.method === 'POST' && pathname === '/api/booth/email') {
      const body = await readJsonBody(req, 16 * 1024);
      const sessionId = sanitizeSessionId(body.sessionId);
      const validEmail = validateRecipientEmail(body.email);

      if (!sessionId) {
        sendJson(res, 400, { error: 'Invalid sessionId.' });
        return true;
      }
      if (!validEmail) {
        sendJson(res, 400, { error: 'Please enter a valid email address.' });
        return true;
      }

      const record = loadSession(sessionId);
      if (!record) {
        sendJson(res, 404, { error: 'Session not found or expired.' });
        return true;
      }

      // Enforce per-session authorization so customer photos can NEVER be mixed or relayed
      const token = getHeaderSessionToken(req);
      if (!verifySessionToken(record, token)) {
        sendJson(res, 401, { error: 'Unauthorized session token.' });
        return true;
      }

      // Prevent duplicate email sends: check both active status AND confirmed prior SMTP acceptance!
      if (
        record.emailJob.status === 'sending' ||
        (record.emailJob.status === 'sent' && record.emailJob.smtpAccepted === true) ||
        Boolean(record.emailJob.smtpAccepted && record.emailJob.messageId)
      ) {
        sendJson(res, 200, {
          deduplicated: true,
          session: toPublicSessionState(record),
        });
        return true;
      }

      const sessionDir = getSessionDir(sessionId);
      const digitalPath = path.join(sessionDir, 'digital.png');
      if (!fs.existsSync(digitalPath)) {
        sendJson(res, 410, { error: 'Original HD digital photo is no longer available.' });
        return true;
      }

      // Reset completedParts only if customer corrected recipient address after a previous error
      if (
        record.emailJob.recipient &&
        record.emailJob.recipient.toLowerCase() !== validEmail.toLowerCase()
      ) {
        record.emailJob.completedParts = [];
      }

      record.emailJob.status = 'sending';
      record.emailJob.recipient = validEmail;
      record.emailJob.smtpAccepted = false;
      record.emailJob.error = null;
      record.emailJob.updatedAt = Date.now();
      persistSession(record);

      try {
        const pngBuffer = fs.readFileSync(digitalPath);

        // Load lightweight inline preview of final framed strip (if stored for this session)
        let framedPreview = null;
        if (record.framedPreview?.file) {
          const fp = path.join(sessionDir, record.framedPreview.file);
          if (fs.existsSync(fp)) {
            framedPreview = {
              buffer: fs.readFileSync(fp),
              width: record.framedPreview.width || 0,
              height: record.framedPreview.height || 0,
            };
          }
        }

        // Load all untouched original raw captures & their lightweight inline previews from THIS session only
        const originalsDir = path.join(sessionDir, 'originals');
        const previewsDir = path.join(sessionDir, 'previews');
        const originals = [];
        if (Array.isArray(record.originals)) {
          for (const meta of record.originals) {
            const origPath = path.join(originalsDir, meta.filename);
            if (!fs.existsSync(origPath)) continue;
            let previewBuffer = null;
            if (meta.previewFile) {
              const pPath = path.join(previewsDir, meta.previewFile);
              if (fs.existsSync(pPath)) {
                previewBuffer = fs.readFileSync(pPath);
              }
            }
            originals.push({
              index: meta.index,
              filename: meta.filename,
              buffer: fs.readFileSync(origPath),
              previewBuffer,
            });
          }
        }

        // Wait briefly if background FFmpeg cekreklabs-live-raw.mp4 encoding is still finishing
        const pendingRaw = activeRawEncodes.get(sessionId);
        if (pendingRaw) {
          await Promise.race([
            pendingRaw.catch(() => null),
            new Promise((r) => setTimeout(r, 45_000)),
          ]);
        }

        // Load session-isolated HD MP4 Live Photo videos (`cekreklabs-live-framed.mp4` & `cekreklabs-live-raw.mp4`)
        let framedMp4 = null;
        const framedMp4Path = path.join(sessionDir, LIVE_FRAMED_MP4_ATTACHMENT_FILENAME);
        if (fs.existsSync(framedMp4Path)) {
          try {
            const mp4Buffer = fs.readFileSync(framedMp4Path);
            validateMp4AttachmentBuffer(mp4Buffer);
            framedMp4 = { buffer: mp4Buffer };
          } catch {
            framedMp4 = null;
          }
        }

        let rawMp4 = null;
        const rawMp4Path = path.join(sessionDir, LIVE_RAW_MP4_ATTACHMENT_FILENAME);
        if (fs.existsSync(rawMp4Path)) {
          try {
            const mp4Buffer = fs.readFileSync(rawMp4Path);
            validateMp4AttachmentBuffer(mp4Buffer);
            rawMp4 = { buffer: mp4Buffer };
          } catch {
            rawMp4 = null;
          }
        }

        const receipt = await sendSessionDigitalPhoto({
          to: validEmail,
          pngBuffer,
          framedPreview,
          framedMp4,
          rawMp4,
          originals,
          frameName: record.frameName,
          sessionId,
          alreadySentParts: Array.isArray(record.emailJob.completedParts)
            ? record.emailJob.completedParts
            : [],
        });

        // Mark sent ONLY after Google SMTP explicitly accepted the target recipient
        record.emailJob.status = 'sent';
        record.emailJob.deliveryMode = 'smtp';
        record.emailJob.smtpAccepted = true;
        record.emailJob.messageId = receipt.messageId;
        record.emailJob.messageIds = receipt.messageIds || [];
        record.emailJob.accepted = receipt.accepted;
        record.emailJob.rejected = receipt.rejected;
        record.emailJob.smtpResponse = receipt.smtpResponse;
        record.emailJob.envelopeFrom = receipt.envelopeFrom;
        record.emailJob.envelopeTo = receipt.envelopeTo;
        record.emailJob.attachmentFilename = receipt.attachmentFilename;
        record.emailJob.attachmentSize = receipt.attachmentSize;
        record.emailJob.attachments = receipt.attachments || [];
        record.emailJob.originalCount = receipt.originalCount ?? originals.length;
        record.emailJob.partCount = receipt.partCount ?? 1;
        record.emailJob.completedParts = receipt.completedParts || [1];
        record.emailJob.sentAt = Date.now();
        record.emailJob.updatedAt = Date.now();
        persistSession(record);

        sendJson(res, 200, {
          deduplicated: false,
          session: toPublicSessionState(record),
        });
      } catch (err) {
        record.emailJob.status = 'error';
        record.emailJob.smtpAccepted = false;
        if (Array.isArray(err?.completedParts)) {
          record.emailJob.completedParts = err.completedParts;
        }
        record.emailJob.error = err instanceof Error ? err.message : 'Failed to send email.';
        record.emailJob.updatedAt = Date.now();
        persistSession(record);

        const httpStatus = err?.statusCode === 429 ? 429 : 502;
        if (httpStatus === 429 && err?.retryAfterSec) {
          res.setHeader('Retry-After', String(err.retryAfterSec));
        }
        sendJson(res, httpStatus, {
          error: record.emailJob.error,
          session: toPublicSessionState(record),
        });
      }
      return true;
    }

    // GET /api/booth/session/:id — Poll authorized session's independent print & email status
    const sessionGetMatch = /^\/api\/booth\/session\/([a-zA-Z0-9_-]+)$/.exec(pathname);
    if (req.method === 'GET' && sessionGetMatch) {
      const sessionId = sanitizeSessionId(sessionGetMatch[1]);
      if (!sessionId) {
        sendJson(res, 400, { error: 'Invalid sessionId.' });
        return true;
      }
      const record = loadSession(sessionId);
      if (!record) {
        sendJson(res, 404, { error: 'Session not found.' });
        return true;
      }
      const token = getHeaderSessionToken(req);
      if (!verifySessionToken(record, token)) {
        sendJson(res, 401, { error: 'Unauthorized session token.' });
        return true;
      }
      sendJson(res, 200, { session: toPublicSessionState(record) });
      return true;
    }

    // POST /api/booth/diagnostics/analyze — Local diagnostic analyzer for TEST A/B/C/D motion-quality verification
    if (req.method === 'POST' && pathname === '/api/booth/diagnostics/analyze') {
      const ffmpegStatus = await checkFfmpegAvailable();
      if (!ffmpegStatus.available) {
        sendJson(res, 503, { error: 'FFmpeg tidak tersedia untuk mode diagnostik.' });
        return true;
      }
      const body = await readJsonBody(req, 120 * 1024 * 1024);
      if (typeof body.videoBase64 !== 'string' || body.videoBase64.length < 128) {
        sendJson(res, 400, { error: 'Valid videoBase64 is required.' });
        return true;
      }
      const diagDir = path.join(RUNTIME_DIR, 'diagnostics', `diag-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`);
      fs.mkdirSync(diagDir, { recursive: true });
      try {
        const mimeStr = String(body.videoMimeType || 'video/webm').toLowerCase();
        const ext = mimeStr.includes('mp4') ? 'mp4' : 'webm';
        const srcPath = path.join(diagDir, `source.${ext}`);
        const mp4Path = path.join(diagDir, 'transcoded.mp4');
        fs.writeFileSync(srcPath, Buffer.from(stripDataUrlPrefix(body.videoBase64), 'base64'));

        const sourceAnalysis = await analyzeVideoMotionQuality(srcPath);
        const encodeRes = await encodeRawSessionMp4({
          inputPath: srcPath,
          outputPath: mp4Path,
          mirrored: Boolean(body.mirrored),
        });
        const mp4Analysis = await analyzeVideoMotionQuality(mp4Path);

        sendJson(res, 200, {
          ok: true,
          source: sourceAnalysis,
          transcodedMp4: {
            ...mp4Analysis,
            encodingMs: encodeRes.encodingMs,
          },
        });
      } finally {
        fs.rmSync(diagDir, { recursive: true, force: true });
      }
      return true;
    }

    // POST /api/booth/session/:id/close — Mark customer UI finished & consume single-use payment (never cancels active print/email!)
    const sessionCloseMatch = /^\/api\/booth\/session\/([a-zA-Z0-9_-]+)\/close$/.exec(pathname);
    if (req.method === 'POST' && sessionCloseMatch) {
      const sessionId = sanitizeSessionId(sessionCloseMatch[1]);
      const record = sessionId ? loadSession(sessionId) : null;
      if (record && verifySessionToken(record, getHeaderSessionToken(req))) {
        record.customerClosed = true;
        record.customerClosedAt = Date.now();
        persistSession(record);
        consumePaidOrderForSession({ boothSessionId: sessionId });
      }
      sendJson(res, 200, { ok: true });
      return true;
    }

    sendJson(res, 404, { error: 'Unknown booth API endpoint.' });
    return true;
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Internal booth service error.',
    });
    return true;
  }
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isDirectRun) {
  const port = Number(process.env.BOOTH_SERVICE_PORT || 4175);
  const server = http.createServer((req, res) => {
    void handleBoothApiRequest(req, res).then((handled) => {
      if (!handled) {
        sendJson(res, 404, { error: 'Not found' });
      }
    });
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(
      `[booth-service] Silent Print & Google SMTP Email Service running on http://127.0.0.1:${port}`,
    );
  });
}
