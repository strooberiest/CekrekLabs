/**
 * CekrekLabs Admin Authentication & Role-Based Access Control (RBAC)
 *
 * - Bcrypt password hashing (bcryptjs, cost 10 — never plaintext)
 * - Cryptographically secure HTTP-only session cookie (`cekreklabs_admin_session`)
 * - Brute-force rate limiter (max 5 failed attempts per 15 min -> HTTP 429)
 * - Roles: SUPER_ADMIN (full access) & OPERATOR (operational CASH codes, sessions, assistance)
 */
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { getAdminDb, hashSessionToken, writeAdminAuditLog } from './adminDb.mjs';

export const ADMIN_COOKIE_NAME = 'cekreklabs_admin_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const BCRYPT_ROUNDS = 10;

// Brute-force login protection: 5 failures per 15 minutes per IP+username
const MAX_LOGIN_ATTEMPTS = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const loginFailures = new Map();

export function resetAdminLoginRateLimitForTesting() {
  loginFailures.clear();
}

export function getClientIp(req) {
  const fwd = req?.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req?.socket?.remoteAddress || '127.0.0.1';
}

export function parseCookies(cookieHeader) {
  const out = {};
  if (typeof cookieHeader !== 'string' || !cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function buildSessionCookieHeader(token, req, maxAgeSeconds = Math.floor(SESSION_TTL_MS / 1000)) {
  const explicitSecure = String(process.env.ADMIN_COOKIE_SECURE || '').trim().toLowerCase();
  const isHttps =
    explicitSecure === 'true'
      ? true
      : explicitSecure === 'false'
        ? false
        : req?.headers?.['x-forwarded-proto'] === 'https' ||
          Boolean(req?.socket?.encrypted) ||
          process.env.NODE_ENV === 'production';
  const parts = [
    `${ADMIN_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

function checkLoginLockout(key) {
  const now = Date.now();
  const entry = loginFailures.get(key);
  if (!entry) return { locked: false, retryAfterSeconds: 0 };
  if (now >= entry.resetAt) {
    loginFailures.delete(key);
    return { locked: false, retryAfterSeconds: 0 };
  }
  if (entry.count >= MAX_LOGIN_ATTEMPTS) {
    return {
      locked: true,
      retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }
  return { locked: false, retryAfterSeconds: 0 };
}

function recordLoginFailure(key) {
  const now = Date.now();
  const entry = loginFailures.get(key);
  if (!entry || now >= entry.resetAt) {
    loginFailures.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearLoginFailures(key) {
  loginFailures.delete(key);
}

export function normalizeUsername(raw) {
  return String(raw || '').trim().toLowerCase();
}

export function validatePasswordStrength(password) {
  if (typeof password !== 'string' || password.length < 8) {
    return 'Password minimal 8 karakter.';
  }
  if (password.length > 128) {
    return 'Password maksimal 128 karakter.';
  }
  return null;
}

export async function createAdminUser({
  username,
  password,
  displayName,
  role = 'OPERATOR',
  actor = null,
  ipAddress = null,
}) {
  const cleanUser = normalizeUsername(username);
  if (!/^[a-z0-9._-]{3,32}$/.test(cleanUser)) {
    throw new Error('Username harus 3–32 karakter (huruf kecil, angka, titik, garis bawah, atau tanda hubung).');
  }
  const pwErr = validatePasswordStrength(password);
  if (pwErr) throw new Error(pwErr);

  const normalizedRole = role === 'SUPER_ADMIN' ? 'SUPER_ADMIN' : 'OPERATOR';
  const cleanDisplay = String(displayName || cleanUser).trim().slice(0, 64) || cleanUser;

  const db = await getAdminDb();
  const existing = db.get('SELECT id FROM admin_users WHERE username = ?', [cleanUser]);
  if (existing) {
    throw new Error(`Username "${cleanUser}" sudah terdaftar.`);
  }

  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const now = Date.now();
  const id = `usr-${now.toString(36)}-${crypto.randomBytes(4).toString('hex')}`;

  db.withAtomicTransaction(() => {
    db.run(
      `INSERT INTO admin_users (id, username, password_hash, display_name, role, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
      [id, cleanUser, passwordHash, cleanDisplay, normalizedRole, now, now],
    );
  });

  await writeAdminAuditLog({
    actorUserId: actor?.id || id,
    actorUsername: actor?.username || 'cli-bootstrap',
    actorRole: actor?.role || 'SUPER_ADMIN',
    action: 'ADMIN_USER_CREATED',
    targetType: 'admin_user',
    targetId: id,
    details: { username: cleanUser, role: normalizedRole, displayName: cleanDisplay },
    ipAddress,
  });

  return {
    id,
    username: cleanUser,
    displayName: cleanDisplay,
    role: normalizedRole,
    isActive: true,
    createdAt: now,
  };
}

export async function countAdminUsers() {
  const db = await getAdminDb();
  const row = db.get('SELECT COUNT(*) AS cnt FROM admin_users');
  return Number(row?.cnt || 0);
}

export async function authenticateAdminLogin(req, username, password) {
  const ip = getClientIp(req);
  const cleanUser = normalizeUsername(username);
  const rateKey = `${ip}:${cleanUser || 'unknown'}`;
  const lock = checkLoginLockout(rateKey);
  if (lock.locked) {
    return {
      ok: false,
      statusCode: 429,
      retryAfterSeconds: lock.retryAfterSeconds,
      error: `Terlalu banyak percobaan login gagal. Coba lagi dalam ${Math.ceil(lock.retryAfterSeconds / 60)} menit.`,
    };
  }

  if (!cleanUser || typeof password !== 'string' || !password) {
    recordLoginFailure(rateKey);
    return { ok: false, statusCode: 400, error: 'Username dan password wajib diisi.' };
  }

  const db = await getAdminDb();
  const user = db.get('SELECT * FROM admin_users WHERE username = ?', [cleanUser]);
  if (!user || !user.is_active) {
    // Constant-time dummy bcrypt check to avoid timing user enumeration
    await bcrypt.compare(password, '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234');
    recordLoginFailure(rateKey);
    return { ok: false, statusCode: 401, error: 'Username atau password salah.' };
  }

  const matched = await bcrypt.compare(password, user.password_hash);
  if (!matched) {
    recordLoginFailure(rateKey);
    await writeAdminAuditLog({
      actorUserId: user.id,
      actorUsername: user.username,
      actorRole: user.role,
      action: 'ADMIN_LOGIN_FAILED',
      targetType: 'admin_session',
      ipAddress: ip,
    });
    return { ok: false, statusCode: 401, error: 'Username atau password salah.' };
  }

  clearLoginFailures(rateKey);

  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(rawToken);
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  const sessionId = `adm-${now.toString(36)}-${crypto.randomBytes(5).toString('hex')}`;
  const userAgent = String(req?.headers?.['user-agent'] || '').slice(0, 200);

  db.withAtomicTransaction(() => {
    db.run(
      `INSERT INTO admin_sessions (id, user_id, token_hash, ip_address, user_agent, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [sessionId, user.id, tokenHash, ip, userAgent, now, expiresAt],
    );
    db.run('UPDATE admin_users SET last_login_at = ?, updated_at = ? WHERE id = ?', [now, now, user.id]);
  });

  await writeAdminAuditLog({
    actorUserId: user.id,
    actorUsername: user.username,
    actorRole: user.role,
    action: 'ADMIN_LOGIN_SUCCESS',
    targetType: 'admin_session',
    targetId: sessionId,
    ipAddress: ip,
  });

  return {
    ok: true,
    statusCode: 200,
    cookieHeader: buildSessionCookieHeader(rawToken, req),
    user: {
      id: user.id,
      username: user.username,
      displayName: user.display_name,
      role: user.role,
    },
  };
}

export async function getAuthenticatedAdminFromRequest(req) {
  const cookies = parseCookies(req?.headers?.cookie || '');
  const rawToken = cookies[ADMIN_COOKIE_NAME];
  if (!rawToken || typeof rawToken !== 'string') return null;

  const tokenHash = hashSessionToken(rawToken);
  const db = await getAdminDb();
  const now = Date.now();
  const row = db.get(
    `SELECT s.id AS session_id, s.expires_at, s.revoked_at,
            u.id AS user_id, u.username, u.display_name, u.role, u.is_active
     FROM admin_sessions s
     JOIN admin_users u ON u.id = s.user_id
     WHERE s.token_hash = ?`,
    [tokenHash],
  );
  if (!row || row.revoked_at || !row.is_active || now >= Number(row.expires_at)) {
    return null;
  }

  return {
    sessionId: row.session_id,
    id: row.user_id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
  };
}

export async function logoutAdminSession(req) {
  const admin = await getAuthenticatedAdminFromRequest(req);
  if (admin) {
    const db = await getAdminDb();
    const now = Date.now();
    db.withAtomicTransaction(() => {
      db.run('UPDATE admin_sessions SET revoked_at = ? WHERE id = ?', [now, admin.sessionId]);
    });
    await writeAdminAuditLog({
      actorUserId: admin.id,
      actorUsername: admin.username,
      actorRole: admin.role,
      action: 'ADMIN_LOGOUT',
      targetType: 'admin_session',
      targetId: admin.sessionId,
      ipAddress: getClientIp(req),
    });
  }
  return buildSessionCookieHeader('', req, 0);
}

export async function listAdminUsers() {
  const db = await getAdminDb();
  const rows = db.all(
    `SELECT id, username, display_name, role, is_active, created_at, updated_at, last_login_at
     FROM admin_users ORDER BY created_at ASC`,
  );
  return rows.map((r) => ({
    id: r.id,
    username: r.username,
    displayName: r.display_name,
    role: r.role,
    isActive: Boolean(r.is_active),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    lastLoginAt: r.last_login_at ? Number(r.last_login_at) : null,
  }));
}

export async function updateAdminUser(targetId, patch, actor, ipAddress) {
  const db = await getAdminDb();
  const existing = db.get('SELECT * FROM admin_users WHERE id = ?', [targetId]);
  if (!existing) throw new Error('Pengguna admin tidak ditemukan.');

  const nextDisplay = patch.displayName ? String(patch.displayName).trim().slice(0, 64) : existing.display_name;
  const nextRole =
    patch.role === 'SUPER_ADMIN' || patch.role === 'OPERATOR' ? patch.role : existing.role;
  const nextActive = typeof patch.isActive === 'boolean' ? (patch.isActive ? 1 : 0) : existing.is_active;

  if (existing.id === actor.id && !nextActive) {
    throw new Error('Tidak dapat menonaktifkan akun sendiri.');
  }

  let nextPasswordHash = existing.password_hash;
  if (typeof patch.password === 'string' && patch.password.trim()) {
    const pwErr = validatePasswordStrength(patch.password);
    if (pwErr) throw new Error(pwErr);
    nextPasswordHash = await bcrypt.hash(patch.password, BCRYPT_ROUNDS);
  }

  const now = Date.now();
  db.withAtomicTransaction(() => {
    db.run(
      `UPDATE admin_users
       SET display_name = ?, role = ?, is_active = ?, password_hash = ?, updated_at = ?
       WHERE id = ?`,
      [nextDisplay, nextRole, nextActive, nextPasswordHash, now, targetId],
    );
    if (!nextActive) {
      db.run('UPDATE admin_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [
        now,
        targetId,
      ]);
    }
  });

  await writeAdminAuditLog({
    actorUserId: actor.id,
    actorUsername: actor.username,
    actorRole: actor.role,
    action: 'ADMIN_USER_UPDATED',
    targetType: 'admin_user',
    targetId,
    details: { displayName: nextDisplay, role: nextRole, isActive: Boolean(nextActive), passwordChanged: nextPasswordHash !== existing.password_hash },
    ipAddress,
  });

  return {
    id: targetId,
    username: existing.username,
    displayName: nextDisplay,
    role: nextRole,
    isActive: Boolean(nextActive),
    updatedAt: now,
  };
}

export async function deleteAdminUser(targetId, actor, ipAddress) {
  if (targetId === actor.id) {
    throw new Error('Tidak dapat menghapus akun yang sedang digunakan.');
  }
  const db = await getAdminDb();
  const existing = db.get('SELECT * FROM admin_users WHERE id = ?', [targetId]);
  if (!existing) throw new Error('Pengguna admin tidak ditemukan.');

  db.withAtomicTransaction(() => {
    db.run('DELETE FROM admin_sessions WHERE user_id = ?', [targetId]);
    db.run('DELETE FROM admin_users WHERE id = ?', [targetId]);
  });

  await writeAdminAuditLog({
    actorUserId: actor.id,
    actorUsername: actor.username,
    actorRole: actor.role,
    action: 'ADMIN_USER_DELETED',
    targetType: 'admin_user',
    targetId,
    details: { username: existing.username, role: existing.role },
    ipAddress,
  });
}
