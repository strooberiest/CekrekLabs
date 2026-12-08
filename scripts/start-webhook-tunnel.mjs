#!/usr/bin/env node
/**
 * CekrekLabs — Standalone Isolated Fintar Webhook Server + Cloudflare Quick Tunnel Daemon
 *
 * Exposes ONLY `http://127.0.0.1:4176` (`/api/webhooks/fintar` & `/healthz`) over HTTPS
 * via Cloudflare Quick Tunnel so Vite, camera, Epson L3110 printer, admin, and customer photos
 * are NEVER accessible from the public internet.
 */
import {
  ensureIsolatedWebhookAndTunnelStarted,
  stopInProcessWebhookAndTunnel,
} from '../server/webhookTunnelManager.mjs';

async function main() {
  const info = await ensureIsolatedWebhookAndTunnelStarted({ silent: false, timeoutMs: 25_000 });
  if (!info) {
    console.error('[cekreklabs-webhook] Gagal mendapatkan URL Cloudflare Quick Tunnel.');
    process.exit(1);
  }

  // Keep daemon alive until terminated
  const keepAlive = setInterval(() => {}, 60_000);
  const shutdown = () => {
    clearInterval(keepAlive);
    stopInProcessWebhookAndTunnel();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[cekreklabs-webhook] Error:', err.message || err);
  process.exit(1);
});
