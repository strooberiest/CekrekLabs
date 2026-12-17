/**
 * CekrekLabs — Dedicated Isolated Public Admin & Catalog Sync HTTP Server
 *
 * Security boundary:
 * - Fails closed at startup if `ADMIN_SESSION_SECRET` or `ADMIN_ENCRYPTION_KEY`
 *   is missing or uses a weak/placeholder value.
 * - NEVER imports or starts `boothService.mjs`, `paymentService.mjs`,
 *   `ffmpegService.mjs`, or `galleryService.mjs`.
 * - NEVER opens booth/hardware routes (`/api/booth/*`, `/api/admin/camera*`,
 *   `/api/admin/printer*`, SMTP, FFmpeg, operator PIN, or general filesystem).
 * - Uses an explicit route allowlist; every other path returns HTTP 404.
 *
 * Explicit Allowlist:
 * - `GET  /healthz`
 * - `GET  /api/catalog/sync` (read-only public catalog & pricing)
 * - `GET  /api/admin/uploads/:category/:filename` (validated PNG/WebP/LUT assets)
 * - `/api/admin/*` (strictly RBAC-protected, excluding hardware routes)
 */
import http from 'node:http';
import { loadServerEnv } from './envLoader.mjs';
import { assertAdminSecretsConfigured } from './adminDb.mjs';
import { handleAdminApiRequest } from './adminApi.mjs';

loadServerEnv(false);

const UPLOAD_ASSET_PATH = /^\/api\/admin\/uploads\/(frames|stickers|idols|luts|branding)\/[a-zA-Z0-9._-]+$/;
const CASH_CODE_ACTION_PATH = /^\/api\/admin\/cash-codes\/[a-zA-Z0-9_-]+\/(?:cancel|replace)$/;
const SESSION_ACTION_PATH = /^\/api\/admin\/sessions\/[a-zA-Z0-9_-]+\/(?:extend|waive-overtime|end)$/;
const FRAME_ITEM_PATH = /^\/api\/admin\/frames\/[a-zA-Z0-9_-]+$/;
const STICKER_ITEM_PATH = /^\/api\/admin\/stickers\/[a-zA-Z0-9_-]+$/;
const IDOL_ITEM_PATH = /^\/api\/admin\/idols\/[a-zA-Z0-9_-]+$/;
const GALLERY_ITEM_PATH = /^\/api\/admin\/galleries\/[a-fA-F0-9]{16,128}$/;
const USER_ITEM_PATH = /^\/api\/admin\/users\/[a-zA-Z0-9_-]+$/;

export function isAllowedAdminPublicRoute(method, pathname) {
  const m = String(method || '').toUpperCase();

  if (pathname === '/api/catalog/sync') return m === 'GET';
  if (pathname === '/api/payments/cash/redeem') return m === 'POST';
  if (UPLOAD_ASSET_PATH.test(pathname)) return m === 'GET';

  if (pathname === '/api/admin/auth/bootstrap-status') return m === 'GET';
  if (pathname === '/api/admin/auth/login') return m === 'POST';
  if (pathname === '/api/admin/auth/logout') return m === 'POST';
  if (pathname === '/api/admin/auth/me') return m === 'GET';

  if (pathname === '/api/admin/overview') return m === 'GET';

  if (pathname === '/api/admin/cash-codes') return m === 'GET' || m === 'POST';
  if (CASH_CODE_ACTION_PATH.test(pathname)) return m === 'POST';

  if (pathname === '/api/admin/transactions') return m === 'GET';
  if (pathname === '/api/admin/transactions/export') return m === 'GET';

  if (pathname === '/api/admin/sessions/active') return m === 'GET';
  if (SESSION_ACTION_PATH.test(pathname)) return m === 'POST';

  if (pathname === '/api/admin/frames') return m === 'GET' || m === 'POST';
  if (FRAME_ITEM_PATH.test(pathname)) return m === 'PUT' || m === 'DELETE';

  if (pathname === '/api/admin/filters') return m === 'GET' || m === 'POST';

  if (pathname === '/api/admin/stickers') return m === 'GET' || m === 'POST';
  if (STICKER_ITEM_PATH.test(pathname)) return m === 'PUT' || m === 'DELETE';

  if (pathname === '/api/admin/idols') return m === 'GET' || m === 'POST';
  if (IDOL_ITEM_PATH.test(pathname)) return m === 'PUT' || m === 'DELETE';

  if (pathname === '/api/admin/galleries') return m === 'GET';
  if (GALLERY_ITEM_PATH.test(pathname)) return m === 'DELETE';

  if (pathname === '/api/admin/settings') return m === 'GET' || m === 'PUT';

  if (pathname === '/api/admin/users') return m === 'GET' || m === 'POST';
  if (USER_ITEM_PATH.test(pathname)) return m === 'PUT' || m === 'DELETE';

  if (pathname === '/api/admin/audit-logs') return m === 'GET';

  return false;
}

export function createAdminPublicServer() {
  // Fail closed before binding any socket if mandatory admin secrets are absent or weak
  assertAdminSecretsConfigured(process.env);

  return http.createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');

    const url = new URL(req.url || '/', 'http://localhost');
    const method = String(req.method || 'GET').toUpperCase();

    if (method === 'GET' && url.pathname === '/healthz') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({ ok: true, service: 'cekreklabs-admin' }));
      return;
    }

    if (isAllowedAdminPublicRoute(method, url.pathname)) {
      void handleAdminApiRequest(req, res, {
        isolatedPublicMode: true,
        allowCashRedemption: url.pathname === '/api/payments/cash/redeem',
      });
      return;
    }

    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ error: 'Not found.' }));
  });
}

const isDirectRun =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop() || '__none__');

if (isDirectRun) {
  try {
    const server = createAdminPublicServer();
    const port = Number(process.env.ADMIN_SERVER_PORT || 4178);
    const host = process.env.ADMIN_SERVER_HOST || '0.0.0.0';
    server.listen(port, host, () => {
      console.log(`[cekreklabs-admin] listening on http://${host}:${port}`);
    });
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
