/**
 * CekrekLabs Admin & CASH Payment Code SQLite Database (sql.js WASM SQLite 3)
 *
 * Guarantees:
 * - Real SQLite relational schema with UNIQUE constraints & indexes
 * - Atomic synchronous transactions (`withAtomicTransaction`) serialized in Node
 *   so concurrent CASH code redemptions can never double-redeem
 * - Crash-safe atomic persistence (write .tmp -> fs.renameSync)
 * - AES-256-GCM encryption for active 6-digit CASH codes at rest (never plaintext in DB/logs)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import initSqlJs from 'sql.js';
import { getBuiltinFrames, getBuiltinIdols, getBuiltinStickers } from './builtinCatalog.mjs';
import { loadServerEnv } from './envLoader.mjs';

loadServerEnv(false);

const ROOT_DIR = process.cwd();
const DEFAULT_ADMIN_DIR = path.resolve(ROOT_DIR, '.booth-runtime', 'admin');

export const DEFAULT_APP_SETTINGS = {
  businessName: 'CekrekLabs',
  logoUrl: '/cekreklabs-logo.png',
  basicPrice: 27000,
  premiumPrice: 30000,
  sessionDurationSeconds: 600,
  cameraCountdownSeconds: 5,
  overtimeToleranceSeconds: 300,
  redVignetteSeconds: 120,
  overtimeFee: 5000,
  filterUpgradeFee: 5000,
  cashCodeExpiryMinutes: 10,
  galleryRetentionDays: 7,
  printCopies: 1,
  qrisEnabled: true,
  cashEnabled: true,
  maintenanceMode: false,
  cameraConfig: {
    sourceType: 'webcam', // 'webcam' | 'canon_eos_m10'
    deviceId: '',
    deviceLabel: 'Kamera Default',
    resolution: '1280x720',
    targetFps: 30,
    mirrorPreview: false,
    iso: 'auto',
    shutterSpeed: 'auto',
    aperture: 'auto',
    exposureCompensation: 0,
  },
  printerConfig: {
    printerName: process.env.BOOTH_PRINTER_NAME || 'Epson_L3110',
    paperSize: '4R (4x6 inch)',
    orientation: 'portrait',
    copies: 1,
    marginMm: 0,
    scaling: 'fit',
    silentMode: true,
  },
};

let sqlJsModulePromise = null;
const dbInstances = new Map();

const PLACEHOLDER_SECRET_PATTERNS = [
  /^change[-_ ]?me/i,
  /^replace[-_ ]?with/i,
  /^your[-_ ]?/i,
  /^example/i,
  /^default/i,
  /^test[-_ ]?secret$/i,
  /^secret$/i,
];

function isStrongConfiguredSecret(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length < 16) return false;
  return !PLACEHOLDER_SECRET_PATTERNS.some((re) => re.test(trimmed));
}

export function assertAdminSecretsConfigured(env = process.env) {
  const missing = [];
  if (!isStrongConfiguredSecret(env.ADMIN_SESSION_SECRET)) {
    missing.push('ADMIN_SESSION_SECRET');
  }
  if (!isStrongConfiguredSecret(env.ADMIN_ENCRYPTION_KEY)) {
    missing.push('ADMIN_ENCRYPTION_KEY');
  }
  if (missing.length > 0) {
    throw new Error(
      `[cekreklabs-admin] Fail-closed: konfigurasi secret wajib tidak tersedia atau terlalu lemah (${missing.join(', ')}). Minimal 16 karakter acak.`,
    );
  }
}

export function getAdminDbFilePath() {
  if (process.env.CEKREKLABS_ADMIN_DB_PATH) {
    return path.resolve(process.env.CEKREKLABS_ADMIN_DB_PATH);
  }
  return path.join(DEFAULT_ADMIN_DIR, 'cekreklabs.sqlite');
}

export function getAdminUploadsRoot() {
  if (process.env.CEKREKLABS_ADMIN_UPLOADS_DIR) {
    return path.resolve(process.env.CEKREKLABS_ADMIN_UPLOADS_DIR);
  }
  if (process.env.CEKREKLABS_ADMIN_DB_PATH) {
    return path.join(path.dirname(path.resolve(process.env.CEKREKLABS_ADMIN_DB_PATH)), 'uploads');
  }
  return path.resolve(ROOT_DIR, '.booth-runtime', 'admin-uploads');
}

function getDbFilePath() {
  return getAdminDbFilePath();
}

function getEncryptionKey() {
  const secret = process.env.ADMIN_ENCRYPTION_KEY;
  if (!isStrongConfiguredSecret(secret)) {
    throw new Error(
      '[cekreklabs-admin] ADMIN_ENCRYPTION_KEY wajib dikonfigurasi (minimal 16 karakter acak, tanpa fallback hardcoded).',
    );
  }
  return crypto.createHash('sha256').update(String(secret).trim()).digest();
}

export function hashSessionToken(rawToken) {
  const sessionSecret = process.env.ADMIN_SESSION_SECRET;
  if (isStrongConfiguredSecret(sessionSecret)) {
    return crypto
      .createHmac('sha256', String(sessionSecret).trim())
      .update(String(rawToken))
      .digest('hex');
  }
  throw new Error(
    '[cekreklabs-admin] ADMIN_SESSION_SECRET wajib dikonfigurasi (minimal 16 karakter acak).',
  );
}

export function encryptSensitiveText(plainText) {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSensitiveText(payload) {
  if (!payload || typeof payload !== 'string') return null;
  const parts = payload.split(':');
  if (parts.length !== 3) return null;
  try {
    const key = getEncryptionKey();
    const iv = Buffer.from(parts[0], 'hex');
    const tag = Buffer.from(parts[1], 'hex');
    const data = Buffer.from(parts[2], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export function hashSecretValue(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

async function getSqlJs() {
  if (!sqlJsModulePromise) {
    sqlJsModulePromise = initSqlJs({});
  }
  return sqlJsModulePromise;
}

/**
 * Make shipped catalog assets first-class managed records. Stable `builtin-*`
 * IDs let the existing PUT endpoints update them without a parallel path.
 * Conflict handling deliberately preserves Super Admin changes on later boots.
 */
function seedManagedBuiltinCatalog(db) {
  const now = Date.now();
  let didMutate = false;

  const findId = (table, id) => {
    const stmt = db.prepare(`SELECT id FROM ${table} WHERE id = ?`);
    try {
      stmt.bind([id]);
      return stmt.step() ? stmt.getAsObject() : null;
    } finally {
      stmt.free();
    }
  };

  const migrateLegacyFrameId = (frame) => {
    const legacyId = frame.id.replace(/^builtin-frame-/, '');
    const legacy = findId('custom_frames', legacyId);
    if (!legacy) return;
    const managed = findId('custom_frames', frame.id);
    if (managed) {
      // Remove only obsolete duplicate metadata; never remove any asset file.
      db.run('DELETE FROM custom_frames WHERE id = ?', [legacyId]);
    } else {
      db.run('UPDATE custom_frames SET id = ? WHERE id = ?', [frame.id, legacyId]);
    }
    didMutate = true;
  };

  for (const frame of getBuiltinFrames()) {
    migrateLegacyFrameId(frame);
    db.run(
      `INSERT INTO custom_frames
       (id, name, category, file_path, public_url, width, height, print_size_preset, dpi, slots_json, sort_order, is_active, is_featured, version, created_at, updated_at)
       VALUES (?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO NOTHING`,
      [frame.id, frame.name, frame.category, frame.publicUrl, frame.width, frame.height, frame.printSizePreset, frame.dpi, JSON.stringify(frame.slots), frame.sortOrder, frame.isActive ? 1 : 0, frame.isFeatured ? 1 : 0, frame.version, now, now],
    );
    didMutate = true;
  }

  for (const sticker of getBuiltinStickers()) {
    db.run(
      `INSERT INTO custom_stickers
       (id, name, category, file_path, public_url, default_scale, sort_order, is_active, created_at, updated_at)
       VALUES (?, ?, ?, '', ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO NOTHING`,
      [sticker.id, sticker.name, sticker.category, sticker.publicUrl, sticker.defaultScale, sticker.sortOrder, sticker.isActive ? 1 : 0, now, now],
    );
    didMutate = true;
  }

  for (const idol of getBuiltinIdols()) {
    db.run(
      `INSERT INTO custom_idols
       (id, name, group_name, file_path, public_url, default_scale, default_x, default_y, sort_order, is_active, created_at, updated_at)
       VALUES (?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO NOTHING`,
      [idol.id, idol.name, idol.groupName, idol.publicUrl, idol.defaultScale, idol.defaultX, idol.defaultY, idol.sortOrder, idol.isActive ? 1 : 0, now, now],
    );
    didMutate = true;
  }

  return didMutate;
}

function runSchemaMigrations(db) {
  let didMutate = false;
  db.run(`
    CREATE TABLE IF NOT EXISTS admin_users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('SUPER_ADMIN', 'OPERATOR')),
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      last_login_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS admin_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      ip_address TEXT,
      user_agent TEXT,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      revoked_at INTEGER,
      FOREIGN KEY (user_id) REFERENCES admin_users(id)
    );
    CREATE INDEX IF NOT EXISTS idx_admin_sessions_token ON admin_sessions(token_hash);

    CREATE TABLE IF NOT EXISTS cash_transactions (
      id TEXT PRIMARY KEY,
      package_id TEXT NOT NULL,
      amount INTEGER NOT NULL,
      payment_method TEXT NOT NULL CHECK(payment_method IN ('CASH', 'COMPLIMENTARY', 'OVERTIME_CASH', 'FILTER_UPGRADE_CASH')),
      cash_received_at INTEGER NOT NULL,
      created_by_user_id TEXT NOT NULL,
      created_by_name TEXT NOT NULL,
      linked_code_id TEXT,
      booth_session_id TEXT,
      order_id TEXT,
      notes TEXT,
      mode TEXT NOT NULL DEFAULT 'live'
    );
    CREATE INDEX IF NOT EXISTS idx_cash_tx_received ON cash_transactions(cash_received_at);

    CREATE TABLE IF NOT EXISTS cash_codes (
      id TEXT PRIMARY KEY,
      code_hash TEXT NOT NULL UNIQUE,
      code_encrypted TEXT NOT NULL,
      code_masked TEXT NOT NULL,
      package_id TEXT NOT NULL CHECK(package_id IN ('BASIC', 'PREMIUM', 'OVERTIME', 'FILTER_UPGRADE', 'FREE')),
      amount INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('ACTIVE', 'USED', 'EXPIRED', 'CANCELLED')),
      transaction_id TEXT NOT NULL,
      booth_session_id TEXT,
      target_session_id TEXT,
      replaced_from_code_id TEXT,
      reason TEXT,
      created_by_user_id TEXT NOT NULL,
      created_by_name TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      used_at INTEGER,
      cancelled_at INTEGER,
      FOREIGN KEY (transaction_id) REFERENCES cash_transactions(id)
    );
    CREATE INDEX IF NOT EXISTS idx_cash_codes_status ON cash_codes(status);
    CREATE INDEX IF NOT EXISTS idx_cash_codes_hash ON cash_codes(code_hash);
    CREATE INDEX IF NOT EXISTS idx_cash_codes_tx ON cash_codes(transaction_id);

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      updated_by TEXT
    );

    CREATE TABLE IF NOT EXISTS custom_frames (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      file_path TEXT NOT NULL,
      public_url TEXT NOT NULL,
      width INTEGER NOT NULL,
      height INTEGER NOT NULL,
      print_size_preset TEXT NOT NULL DEFAULT '4x6',
      dpi INTEGER NOT NULL DEFAULT 300,
      slots_json TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      is_featured INTEGER NOT NULL DEFAULT 0,
      version INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS filter_overrides (
      filter_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      default_intensity REAL NOT NULL DEFAULT 1.0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      is_featured INTEGER NOT NULL DEFAULT 0,
      featured_order INTEGER NOT NULL DEFAULT 0,
      lut_path TEXT,
      is_custom INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS custom_stickers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      file_path TEXT NOT NULL,
      public_url TEXT NOT NULL,
      default_scale REAL NOT NULL DEFAULT 0.22,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS custom_idols (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      group_name TEXT NOT NULL,
      file_path TEXT NOT NULL,
      public_url TEXT NOT NULL,
      default_scale REAL NOT NULL DEFAULT 0.72,
      default_x REAL NOT NULL DEFAULT 0.5,
      default_y REAL NOT NULL DEFAULT 0.55,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_audit_logs (
      id TEXT PRIMARY KEY,
      actor_user_id TEXT,
      actor_username TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT,
      details_json TEXT,
      ip_address TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_created ON admin_audit_logs(created_at);
  `);

  // One-time migration: reset legacy saved `cameraConfig.mirrorPreview: true` to non-mirror default (`false`)
  try {
    const migStmt = db.prepare(`SELECT value_json FROM app_settings WHERE key = 'camera_mirror_v2_migrated'`);
    const alreadyMigrated = migStmt.step();
    migStmt.free();
    if (!alreadyMigrated) {
      const camStmt = db.prepare(`SELECT value_json FROM app_settings WHERE key = 'cameraConfig'`);
      if (camStmt.step()) {
        const row = camStmt.getAsObject();
        camStmt.free();
        try {
          const parsed = JSON.parse(row.value_json || '{}');
          if (parsed && parsed.mirrorPreview === true) {
            parsed.mirrorPreview = false;
            db.run(
              `UPDATE app_settings SET value_json = ?, updated_at = ?, updated_by = 'migration-non-mirror' WHERE key = 'cameraConfig'`,
              [JSON.stringify(parsed), Date.now()],
            );
          }
        } catch {
          // ignore malformed JSON
        }
      } else {
        camStmt.free();
      }
      db.run(
        `INSERT OR REPLACE INTO app_settings (key, value_json, updated_at, updated_by) VALUES ('camera_mirror_v2_migrated', 'true', ?, 'system')`,
        [Date.now()],
      );
    }
  } catch {
    // ignore migration error on fresh/read-only DB
  }

  // Migration: add is_featured & featured_order to filter_overrides on existing DBs
  try {
    db.run(`ALTER TABLE filter_overrides ADD COLUMN is_featured INTEGER NOT NULL DEFAULT 0`);
  } catch {
    // column already exists
  }
  try {
    db.run(`ALTER TABLE filter_overrides ADD COLUMN featured_order INTEGER NOT NULL DEFAULT 0`);
  } catch {
    // column already exists
  }

  // One-time seed of default 5 Featured Filters (BNW, Vintage, Sepia, Old Photo, Pastel)
  try {
    const seedStmt = db.prepare(`SELECT value_json FROM app_settings WHERE key = 'featured_filters_seeded_v1'`);
    const alreadySeeded = seedStmt.step();
    seedStmt.free();
    if (!alreadySeeded) {
      const now = Date.now();
      const defaults = [
        { id: 'bw', name: 'Black & White', category: 'monochrome', order: 1 },
        { id: 'vintage', name: 'Vintage', category: 'vintage', order: 2 },
        { id: 'sepia', name: 'Sepia', category: 'monochrome', order: 3 },
        { id: 'old-photo', name: 'Old Photo', category: 'vintage', order: 4 },
        { id: 'pastel', name: 'Pastel', category: 'color', order: 5 },
      ];
      for (const f of defaults) {
        db.run(
          `INSERT INTO filter_overrides (filter_id, name, category, default_intensity, sort_order, is_active, is_featured, featured_order, is_custom, updated_at)
           VALUES (?, ?, ?, 1.0, ?, 1, 1, ?, 0, ?)
           ON CONFLICT(filter_id) DO UPDATE SET is_featured = 1, featured_order = excluded.featured_order`,
          [f.id, f.name, f.category, f.order, f.order, now],
        );
      }
      db.run(
        `INSERT OR REPLACE INTO app_settings (key, value_json, updated_at, updated_by) VALUES ('featured_filters_seeded_v1', 'true', ?, 'system')`,
        [now],
      );
    }
  } catch {
    // ignore seed error
  }

  // One-time seed of all built-in frames from src/data/frames.json (bingkai v2)
  // so /admin/frames shows and manages the full frame catalog immediately.
  try {
    const frameSeedStmt = db.prepare(`SELECT value_json FROM app_settings WHERE key = 'builtin_frames_v2_seeded'`);
    const alreadySeededFrames = frameSeedStmt.step();
    frameSeedStmt.free();
    if (!alreadySeededFrames) {
      const manifestPath = path.resolve(ROOT_DIR, 'src', 'data', 'frames.json');
      if (fs.existsSync(manifestPath)) {
        const parsedFrames = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        if (Array.isArray(parsedFrames) && parsedFrames.length > 0) {
          const now = Date.now();
          // Remove any legacy built-in frame entries (those pointing to /frames/...) before seeding v2
          db.run(`DELETE FROM custom_frames WHERE public_url LIKE '/frames/%'`);
          parsedFrames.forEach((frame, idx) => {
            if (!frame || !frame.id || !frame.src || !Array.isArray(frame.slots)) return;
            const w = Math.max(1, Number(frame.width) || 664);
            const h = Math.max(1, Number(frame.height) || 1992);
            const normalizedSlots = frame.slots.map((s, sIdx) => ({
              id: `slot-${sIdx + 1}`,
              order: sIdx + 1,
              x: Number(Math.max(0, Math.min(1, Number(s.x) / w)).toFixed(4)),
              y: Number(Math.max(0, Math.min(1, Number(s.y) / h)).toFixed(4)),
              width: Number(Math.max(0.05, Math.min(1, Number(s.width) / w)).toFixed(4)),
              height: Number(Math.max(0.05, Math.min(1, Number(s.height) / h)).toFixed(4)),
              rotation: 0,
              cropMode: 'cover',
              maskShape: 'rect',
              layer: 'under',
            }));
            db.run(
              `INSERT OR REPLACE INTO custom_frames
               (id, name, category, file_path, public_url, width, height, print_size_preset, dpi, slots_json, sort_order, is_active, is_featured, version, created_at, updated_at)
               VALUES (?, ?, ?, '', ?, ?, ?, '2x6', 300, ?, ?, 1, ?, 1, ?, ?)`,
              [
                String(frame.id),
                String(frame.name || frame.id),
                String(frame.category || 'Basic'),
                String(frame.src),
                w,
                h,
                JSON.stringify(normalizedSlots),
                idx,
                frame.isFeatured ? 1 : 0,
                now,
                now,
              ],
            );
          });
          db.run(
            `INSERT OR REPLACE INTO app_settings (key, value_json, updated_at, updated_by) VALUES ('builtin_frames_v2_seeded', 'true', ?, 'system')`,
            [now],
          );
          didMutate = true;
        }
      }
    }
  } catch {
    // ignore built-in frame seed error
  }

  // One-time sync of featured flags & sort_order from src/data/frames.json (UNMUH + 1 per Prodi + category featured)
  try {
    const featStmt = db.prepare(`SELECT value_json FROM app_settings WHERE key = 'featured_frames_v2_seeded'`);
    const alreadyFeatured = featStmt.step();
    featStmt.free();
    if (!alreadyFeatured) {
      const manifestPath = path.resolve(ROOT_DIR, 'src', 'data', 'frames.json');
      if (fs.existsSync(manifestPath)) {
        const parsedFrames = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        if (Array.isArray(parsedFrames) && parsedFrames.length > 0) {
          const now = Date.now();
          parsedFrames.forEach((frame, idx) => {
            if (!frame || !frame.id) return;
            db.run(
              `UPDATE custom_frames SET is_featured = ?, sort_order = ?, updated_at = ? WHERE id = ?`,
              [frame.isFeatured ? 1 : 0, idx, now, String(frame.id)],
            );
          });
          db.run(
            `INSERT OR REPLACE INTO app_settings (key, value_json, updated_at, updated_by) VALUES ('featured_frames_v2_seeded', 'true', ?, 'system')`,
            [now],
          );
          didMutate = true;
        }
      }
    }
  } catch {
    // ignore featured frame seed error
  }

  // Repeatable managed-catalog migration: later releases can add assets while
  // existing Super Admin edits remain intact.
  try {
    didMutate = seedManagedBuiltinCatalog(db) || didMutate;
  } catch {
    // Minimal build/test environments without catalog metadata recover on a
    // later successful startup; do not prevent access to existing admin data.
  }

  // One-time migration: expand CHECK constraints on cash_transactions & cash_codes to allow FILTER_UPGRADE
  try {
    const chkStmt = db.prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name='cash_codes'`);
    let needsCashMigration = false;
    if (chkStmt.step()) {
      const row = chkStmt.getAsObject();
      if (typeof row.sql === 'string' && !row.sql.includes('FILTER_UPGRADE')) {
        needsCashMigration = true;
      }
    }
    chkStmt.free();
    if (needsCashMigration) {
      db.run('PRAGMA foreign_keys=OFF');
      db.run(`
        CREATE TABLE cash_transactions_new (
          id TEXT PRIMARY KEY,
          package_id TEXT NOT NULL,
          amount INTEGER NOT NULL,
          payment_method TEXT NOT NULL CHECK(payment_method IN ('CASH', 'COMPLIMENTARY', 'OVERTIME_CASH', 'FILTER_UPGRADE_CASH')),
          cash_received_at INTEGER NOT NULL,
          created_by_user_id TEXT NOT NULL,
          created_by_name TEXT NOT NULL,
          linked_code_id TEXT,
          booth_session_id TEXT,
          order_id TEXT,
          notes TEXT,
          mode TEXT NOT NULL DEFAULT 'live'
        );
        INSERT INTO cash_transactions_new SELECT * FROM cash_transactions;
        DROP TABLE cash_transactions;
        ALTER TABLE cash_transactions_new RENAME TO cash_transactions;
        CREATE INDEX IF NOT EXISTS idx_cash_tx_received ON cash_transactions(cash_received_at);

        CREATE TABLE cash_codes_new (
          id TEXT PRIMARY KEY,
          code_hash TEXT NOT NULL UNIQUE,
          code_encrypted TEXT NOT NULL,
          code_masked TEXT NOT NULL,
          package_id TEXT NOT NULL CHECK(package_id IN ('BASIC', 'PREMIUM', 'OVERTIME', 'FILTER_UPGRADE', 'FREE')),
          amount INTEGER NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('ACTIVE', 'USED', 'EXPIRED', 'CANCELLED')),
          transaction_id TEXT NOT NULL,
          booth_session_id TEXT,
          target_session_id TEXT,
          replaced_from_code_id TEXT,
          reason TEXT,
          created_by_user_id TEXT NOT NULL,
          created_by_name TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          used_at INTEGER,
          cancelled_at INTEGER,
          FOREIGN KEY (transaction_id) REFERENCES cash_transactions(id)
        );
        INSERT INTO cash_codes_new SELECT * FROM cash_codes;
        DROP TABLE cash_codes;
        ALTER TABLE cash_codes_new RENAME TO cash_codes;
        CREATE INDEX IF NOT EXISTS idx_cash_codes_status ON cash_codes(status);
        CREATE INDEX IF NOT EXISTS idx_cash_codes_hash ON cash_codes(code_hash);
        CREATE INDEX IF NOT EXISTS idx_cash_codes_tx ON cash_codes(transaction_id);
      `);
      db.run('PRAGMA foreign_keys=ON');
    }
  } catch {
    // ignore migration error
  }
  return didMutate;
}

function getFileMtimeMs(filePath) {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return 0;
  }
}

function persistDb(db, filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const binary = Buffer.from(db.export());
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, binary);
  fs.renameSync(tmpPath, filePath);
  return getFileMtimeMs(filePath);
}

export async function getAdminDb() {
  const filePath = getDbFilePath();
  const cached = dbInstances.get(filePath);
  if (cached) {
    const currentMtime = getFileMtimeMs(filePath);
    if (currentMtime <= cached.loadedMtimeMs) {
      return cached;
    }
    // Another process (e.g. `npm run admin:create-user` CLI) updated the SQLite file on disk — reload!
    try {
      cached.raw.close();
    } catch {
      // ignore close error
    }
    dbInstances.delete(filePath);
  }

  const SQL = await getSqlJs();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  let db;
  let loadedMtimeMs = 0;
  if (fs.existsSync(filePath)) {
    const fileBuf = fs.readFileSync(filePath);
    db = new SQL.Database(fileBuf);
    const didMutate = runSchemaMigrations(db);
    loadedMtimeMs = didMutate ? persistDb(db, filePath) : getFileMtimeMs(filePath);
  } else {
    db = new SQL.Database();
    runSchemaMigrations(db);
    loadedMtimeMs = persistDb(db, filePath);
  }

  const wrapper = {
    filePath,
    raw: db,
    loadedMtimeMs,
    persist() {
      wrapper.loadedMtimeMs = persistDb(db, filePath);
    },
    run(sql, params = []) {
      db.run(sql, params);
    },
    get(sql, params = []) {
      const stmt = db.prepare(sql);
      try {
        stmt.bind(params);
        if (!stmt.step()) return null;
        return stmt.getAsObject();
      } finally {
        stmt.free();
      }
    },
    all(sql, params = []) {
      const stmt = db.prepare(sql);
      const rows = [];
      try {
        stmt.bind(params);
        while (stmt.step()) {
          rows.push(stmt.getAsObject());
        }
        return rows;
      } finally {
        stmt.free();
      }
    },
    /**
     * Synchronous atomic SQLite transaction (BEGIN IMMEDIATE ... COMMIT / ROLLBACK).
     * Because Node.js JS execution is single-threaded and the callback is strictly
     * synchronous, no interleaved request can observe or modify intermediate state.
     */
    withAtomicTransaction(fn) {
      db.run('BEGIN IMMEDIATE');
      try {
        const result = fn(wrapper);
        db.run('COMMIT');
        wrapper.loadedMtimeMs = persistDb(db, filePath);
        return result;
      } catch (err) {
        try {
          db.run('ROLLBACK');
        } catch {
          // ignore rollback error if transaction wasn't active
        }
        throw err;
      }
    },
  };

  dbInstances.set(filePath, wrapper);
  return wrapper;
}

export function resetAdminDbCacheForTesting() {
  for (const wrapper of dbInstances.values()) {
    try {
      wrapper.raw.close();
    } catch {
      // ignore
    }
  }
  dbInstances.clear();
}

export async function getAllAppSettings() {
  const db = await getAdminDb();
  const rows = db.all('SELECT key, value_json FROM app_settings');
  const merged = structuredClone(DEFAULT_APP_SETTINGS);
  for (const row of rows) {
    try {
      const val = JSON.parse(row.value_json);
      if (row.key in merged && typeof merged[row.key] === 'object' && merged[row.key] !== null && !Array.isArray(merged[row.key])) {
        merged[row.key] = { ...merged[row.key], ...val };
      } else {
        merged[row.key] = val;
      }
    } catch {
      // ignore malformed JSON
    }
  }
  return merged;
}

export async function updateAppSettings(patch, updatedBy = 'system') {
  const db = await getAdminDb();
  const current = await getAllAppSettings();
  const now = Date.now();
  const allowedKeys = Object.keys(DEFAULT_APP_SETTINGS);

  db.withAtomicTransaction(() => {
    for (const key of allowedKeys) {
      if (!(key in patch) || patch[key] === undefined) continue;
      let nextVal = patch[key];
      if (typeof DEFAULT_APP_SETTINGS[key] === 'object' && DEFAULT_APP_SETTINGS[key] !== null) {
        nextVal = { ...current[key], ...(typeof nextVal === 'object' && nextVal !== null ? nextVal : {}) };
      }
      db.run(
        `INSERT INTO app_settings (key, value_json, updated_at, updated_by)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
        [key, JSON.stringify(nextVal), now, updatedBy],
      );
    }
  });

  return getAllAppSettings();
}

export async function writeAdminAuditLog({
  actorUserId = null,
  actorUsername = 'system',
  actorRole = 'SYSTEM',
  action,
  targetType,
  targetId = null,
  details = null,
  ipAddress = null,
}) {
  const db = await getAdminDb();
  const id = `aud-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  db.withAtomicTransaction(() => {
    db.run(
      `INSERT INTO admin_audit_logs
       (id, actor_user_id, actor_username, actor_role, action, target_type, target_id, details_json, ip_address, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        actorUserId,
        actorUsername,
        actorRole,
        action,
        targetType,
        targetId,
        details ? JSON.stringify(details) : null,
        ipAddress,
        Date.now(),
      ],
    );
  });
  return id;
}

export function getAdminDbSchemaSummary() {
  return [
    'admin_users (id, username UNIQUE, password_hash bcrypt, display_name, role SUPER_ADMIN|OPERATOR, is_active, timestamps)',
    'admin_sessions (id, user_id FK, token_hash UNIQUE, ip_address, user_agent, created_at, expires_at, revoked_at)',
    'cash_transactions (id, package_id, amount, payment_method CASH|COMPLIMENTARY|OVERTIME_CASH, cash_received_at, created_by, linked_code_id, booth_session_id, order_id, notes, mode)',
    'cash_codes (id, code_hash UNIQUE, code_encrypted AES-256-GCM, code_masked, package_id BASIC|PREMIUM|OVERTIME|FREE, amount, status ACTIVE|USED|EXPIRED|CANCELLED, transaction_id FK, booth_session_id, target_session_id, replaced_from_code_id, reason, created_by, timestamps)',
    'app_settings (key PK, value_json, updated_at, updated_by)',
    'custom_frames (id, name, category, file_path, public_url, width, height, print_size_preset, dpi, slots_json, sort_order, is_active, is_featured, version, timestamps)',
    'filter_overrides (filter_id PK, name, category, default_intensity, sort_order, is_active, lut_path, is_custom, updated_at)',
    'custom_stickers (id, name, category, file_path, public_url, default_scale, sort_order, is_active, timestamps)',
    'custom_idols (id, name, group_name, file_path, public_url, default_scale, default_x, default_y, sort_order, is_active, timestamps)',
    'admin_audit_logs (id, actor_user_id, actor_username, actor_role, action, target_type, target_id, details_json, ip_address, created_at)',
  ];
}
