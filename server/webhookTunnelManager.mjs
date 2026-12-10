/**
 * CekrekLabs — Automatic Isolated Webhook Server & Cloudflare Quick Tunnel Manager
 *
 * Ensures extreme simplicity and strict security isolation:
 * - Binds ONLY `createPublicWebhookServer()` on `127.0.0.1:4176` (`/api/webhooks/fintar` & `/healthz`).
 * - Never exposes Vite (`5173`), camera, printer, operator panel, or customer photos to the internet.
 * - Reuses an already-running `cloudflared` tunnel process across Vite restarts when alive so the
 *   `https://<subdomain>.trycloudflare.com/api/webhooks/fintar` URL stays stable during development.
 * - Persists non-secret tunnel metadata to `.booth-runtime/payments/webhook-tunnel.json`.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { loadServerEnv } from './envLoader.mjs';
import { getPaymentConfig } from './paymentService.mjs';
import { createPublicWebhookServer } from './webhookPublicServer.mjs';

loadServerEnv(false);

const ROOT_DIR = process.cwd();
const TUNNEL_META_FILE = path.resolve(
  ROOT_DIR,
  '.booth-runtime',
  'payments',
  'webhook-tunnel.json',
);

let inProcessWebhookServer = null;
let inProcessTunnelChild = null;
let startupPromise = null;

export function resolveCloudflaredBin() {
  const candidates = [
    process.env.CLOUDFLARED_PATH,
    path.resolve(ROOT_DIR, '.booth-runtime', 'bin', 'cloudflared'),
    '/usr/local/bin/cloudflared',
    '/opt/homebrew/bin/cloudflared',
  ].filter(Boolean);

  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  return 'cloudflared';
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function getActiveWebhookTunnelInfo() {
  try {
    if (!fs.existsSync(TUNNEL_META_FILE)) return null;
    const parsed = JSON.parse(fs.readFileSync(TUNNEL_META_FILE, 'utf8'));
    if (!parsed || typeof parsed.webhookUrl !== 'string') return null;
    const alive = isPidAlive(Number(parsed.tunnelPid));
    if (!alive) return null;
    return {
      tunnelBaseUrl: parsed.tunnelBaseUrl,
      webhookUrl: parsed.webhookUrl,
      localPort: parsed.localPort,
      tunnelPid: parsed.tunnelPid,
      serverPid: parsed.serverPid,
      startedAt: parsed.startedAt,
    };
  } catch {
    return null;
  }
}

function saveWebhookTunnelInfo(info) {
  try {
    fs.mkdirSync(path.dirname(TUNNEL_META_FILE), { recursive: true });
    fs.writeFileSync(TUNNEL_META_FILE, JSON.stringify(info, null, 2));
  } catch {
    // Best-effort metadata write
  }
}

async function isLocalWebhookPortHealthy(host, port) {
  try {
    const res = await fetch(`http://${host}:${port}/healthz`, {
      method: 'GET',
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return false;
    const data = await res.json().catch(() => null);
    return Boolean(data && data.ok && data.service === 'cekreklabs-fintar-webhook');
  } catch {
    return false;
  }
}

export async function ensureIsolatedWebhookAndTunnelStarted({
  silent = false,
  timeoutMs = 20_000,
} = {}) {
  if (process.env.VITEST) return null;
  if (startupPromise) return startupPromise;

  startupPromise = (async () => {
    const cfg = getPaymentConfig();
    if (!cfg.paymentEnabled) return null;

    const port = Number(process.env.WEBHOOK_SERVER_PORT || 4176);
    const host = '127.0.0.1';
    const localUrl = `http://${host}:${port}`;

    // 1) Ensure isolated local webhook server is listening on 127.0.0.1:4176
    const alreadyListening = await isLocalWebhookPortHealthy(host, port);
    if (!alreadyListening && !inProcessWebhookServer) {
      const server = createPublicWebhookServer();
      await new Promise((resolve, reject) => {
        server.once('error', (err) => {
          if (err && err.code === 'EADDRINUSE') {
            resolve();
          } else {
            reject(err);
          }
        });
        server.listen(port, host, () => {
          inProcessWebhookServer = server;
          resolve();
        });
      });
    }

    // 2) In Live Production (or when FINTAR_WEBHOOK_PUBLIC_URL is set), NEVER spawn a temporary trycloudflare tunnel!
    if (cfg.mode === 'live' || (cfg.webhookPublicUrl && cfg.webhookPublicUrl.startsWith('https://'))) {
      const prodUrl = cfg.webhookPublicUrl || 'https://cekreklabs.lab-ilkom.my.id/api/webhooks/fintar';
      if (!silent) {
        console.log('\n========================================================================');
        console.log(`CEKREKLABS — FINTAR WEBHOOK (${cfg.mode.toUpperCase()} MODE):`);
        console.log(`  ${prodUrl}`);
        console.log('========================================================================\n');
      }
      return {
        tunnelBaseUrl: prodUrl.replace(/\/api\/webhooks\/fintar$/, ''),
        webhookUrl: prodUrl,
        localPort: port,
        startedAt: new Date().toISOString(),
      };
    }

    // 3) Reuse existing active Cloudflare Quick Tunnel if still running (Sandbox dev only)
    const existing = getActiveWebhookTunnelInfo();
    if (existing && existing.localPort === port) {
      if (!silent) {
        console.log('\n========================================================================');
        console.log('CEKREKLABS — FINTAR WEBHOOK TUNNEL AKTIF:');
        console.log(`  ${existing.webhookUrl}`);
        console.log('  (Hanya endpoint webhook yang dipublikasikan; UI/kamera/printer privat)');
        console.log('========================================================================\n');
      }
      return existing;
    }

    // 3) Spawn isolated Cloudflare Quick Tunnel strictly pointing to 127.0.0.1:4176
    const bin = resolveCloudflaredBin();
    return await new Promise((resolve) => {
      let settled = false;
      const child = spawn(bin, ['tunnel', '--no-autoupdate', '--url', localUrl], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      inProcessTunnelChild = child;

      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      };

      const timer = setTimeout(() => {
        finish(null);
      }, timeoutMs);

      const onOutput = (chunk) => {
        const text = String(chunk);
        const match = /https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/i.exec(text);
        if (match) {
          const tunnelBaseUrl = match[0];
          const webhookUrl = `${tunnelBaseUrl}/api/webhooks/fintar`;
          const info = {
            tunnelBaseUrl,
            webhookUrl,
            localPort: port,
            tunnelPid: child.pid,
            serverPid: process.pid,
            startedAt: new Date().toISOString(),
          };
          saveWebhookTunnelInfo(info);
          if (!silent) {
            console.log('\n========================================================================');
            console.log('CEKREKLABS — URL WEBHOOK HTTPS UNTUK DASHBOARD FINTAR:');
            console.log(`  ${webhookUrl}`);
            console.log('  (Vite, kamera, printer, & foto pelanggan tetap 100% privat di localhost)');
            console.log('========================================================================\n');
          }
          finish(info);
        }
      };

      child.stdout.on('data', onOutput);
      child.stderr.on('data', onOutput);
      child.on('error', () => {
        if (!silent) {
          console.log(
            `[cekreklabs-webhook] Binary cloudflared belum ditemukan. Server webhook lokal aktif di ${localUrl}/api/webhooks/fintar`,
          );
        }
        finish(null);
      });
      child.on('exit', () => {
        if (inProcessTunnelChild === child) {
          inProcessTunnelChild = null;
        }
        finish(null);
      });
    });
  })().finally(() => {
    startupPromise = null;
  });

  return startupPromise;
}

export function stopInProcessWebhookAndTunnel() {
  if (inProcessTunnelChild) {
    try {
      inProcessTunnelChild.kill('SIGTERM');
    } catch {
      // Ignore
    }
    inProcessTunnelChild = null;
  }
  if (inProcessWebhookServer) {
    try {
      inProcessWebhookServer.close();
    } catch {
      // Ignore
    }
    inProcessWebhookServer = null;
  }
}
