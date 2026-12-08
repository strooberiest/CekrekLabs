/**
 * CekrekLabs — Dedicated Public Webhook Receiver Server (for Cloudflare Tunnel)
 *
 * Security Isolation (Requirement 7):
 * - Exposes ONLY `POST /api/webhooks/fintar` (and minimal `GET /healthz`) on a separate local port
 *   (default `127.0.0.1:4176`).
 * - NEVER exposes the Vite dev server, camera booth UI, Epson L3110 printer controls,
 *   operator pages, SMTP endpoints, or customer photos/videos to the public internet.
 * - Point Cloudflare Tunnel strictly to `http://127.0.0.1:4176` (`npm run payment:tunnel`).
 */
import http from 'node:http';
import { loadServerEnv } from './emailService.mjs';
import { handleFintarWebhookRequest } from './paymentService.mjs';

loadServerEnv(false);

export function createPublicWebhookServer() {
  return http.createServer((req, res) => {
    // Hardening headers on public-facing tunnel socket
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cache-Control', 'no-store');

    const urlObj = new URL(req.url || '/', 'http://localhost');

    if (req.method === 'GET' && urlObj.pathname === '/healthz') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ ok: true, service: 'cekreklabs-fintar-webhook' }));
      return;
    }

    if (urlObj.pathname === '/api/webhooks/fintar') {
      void handleFintarWebhookRequest(req, res);
      return;
    }

    // Reject ALL other paths with 404 so Vite, printer, camera, and customer files stay 100% private
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Not found.' }));
  });
}

const isDirectRun =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop() || '__none__');

if (isDirectRun) {
  const port = Number(process.env.WEBHOOK_SERVER_PORT || 4176);
  const host = process.env.WEBHOOK_SERVER_HOST || '127.0.0.1';
  const server = createPublicWebhookServer();
  server.listen(port, host, () => {
    console.log(
      `[cekreklabs-webhook] Isolated Fintar Webhook Receiver listening on http://${host}:${port}/api/webhooks/fintar`,
    );
  });
}
