import fs from 'node:fs';
import path from 'node:path';

let lastEnvMtimeMs = 0;

/**
 * Loads key=value pairs from `.env` into `process.env` without ever overwriting
 * existing environment variables (unless `override = true`).
 */
export function loadServerEnv(override = false) {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  try {
    const stat = fs.statSync(envPath);
    lastEnvMtimeMs = stat.mtimeMs;
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const rawLine of raw.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (override || process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  } catch {
    // Ignore unreadable .env
  }
}

/**
 * Reloads `.env` only when its modification timestamp changes.
 */
export function syncServerEnvIfChanged() {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  try {
    const stat = fs.statSync(envPath);
    if (stat.mtimeMs !== lastEnvMtimeMs) {
      loadServerEnv(true);
    }
  } catch {
    // Ignore stat errors
  }
}
