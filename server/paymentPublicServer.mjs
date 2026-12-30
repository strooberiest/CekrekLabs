/**
 * Public-facing CekrekLabs payment API.
 *
 * This process exposes the QRIS payment contract, the verified Fintar webhook,
 * and the paid booth-session contract. Keeping payment verification and booth
 * session binding in one process avoids two file-backed runtimes racing over
 * the same order. The edge proxy must still explicitly allowlist /api/booth/*;
 * admin and public-gallery routes remain isolated in their own services.
 */
import http from 'node:http';
import { loadServerEnv } from './envLoader.mjs';
import { handleFintarWebhookRequest, handlePaymentApiRequest } from './paymentService.mjs';
import { handleBoothApiRequest } from './boothService.mjs';

loadServerEnv(false);

const WEBHOOK_PATH = '/api/webhooks/fintar';
const ORDER_PATH = /^\/api\/payments\/orders(?:\/ord_[a-zA-Z0-9_-]+(?:\/(?:stream|abandon))?)?$/;
const OVERTIME_PATH = /^\/api\/payments\/overtime\/orders(?:\/ord_ot_[a-zA-Z0-9_-]+)?$/;
const SESSION_PATH = /^\/api\/payments\/session\/(?:activate|verify|stop-timer|consume)$/;
const CONFIG_PATH = '/api/payments/config';
const OPERATOR_RECOVERY_PATH = '/api/payments/operator/recover';
const ORDER_CREATE_WINDOW_MS = 10 * 60 * 1000;
const ORDER_CREATE_LIMIT = 12;
const orderCreateRequests = new Map();

function clientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '')
    .split(',')[0]
    .trim();
  return forwarded || req.socket.remoteAddress || 'unknown';
}

function permitOrderCreation(req) {
  const key = clientIp(req);
  const now = Date.now();
  const fresh = (orderCreateRequests.get(key) || []).filter((ts) => ts > now - ORDER_CREATE_WINDOW_MS);
  if (fresh.length >= ORDER_CREATE_LIMIT) return false;
  fresh.push(now);
  orderCreateRequests.set(key, fresh);
  return true;
}

function isPublicPaymentRoute(method, pathname) {
  if (pathname === CONFIG_PATH) return method === 'GET';
  if (pathname === OPERATOR_RECOVERY_PATH) return method === 'POST';
  if (ORDER_PATH.test(pathname)) {
    return (pathname === '/api/payments/orders' && method === 'POST') ||
      (/\/stream$/.test(pathname) && method === 'GET') ||
      (/\/abandon$/.test(pathname) && method === 'POST') ||
      (/^\/api\/payments\/orders\/ord_/.test(pathname) && method === 'GET');
  }
  if (OVERTIME_PATH.test(pathname)) {
    return (pathname === '/api/payments/overtime/orders' && method === 'POST') ||
      (/^\/api\/payments\/overtime\/orders\/ord_ot_/.test(pathname) && method === 'GET');
  }
  if (SESSION_PATH.test(pathname)) {
    return (pathname.endsWith('/verify') && (method === 'GET' || method === 'POST')) ||
      (/(?:activate|stop-timer|consume)$/.test(pathname) && method === 'POST');
  }
  return false;
}

export function createPaymentPublicServer() {
  return http.createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cache-Control', 'no-store');

    const url = new URL(req.url || '/', 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/healthz') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ ok: true, service: 'cekreklabs-payment' }));
      return;
    }

    if (url.pathname === WEBHOOK_PATH && req.method === 'POST') {
      void handleFintarWebhookRequest(req, res);
      return;
    }

    if (url.pathname.startsWith('/api/booth/')) {
      void handleBoothApiRequest(req, res);
      return;
    }

    if (isPublicPaymentRoute(req.method || '', url.pathname)) {
      if (
        req.method === 'POST' &&
        (url.pathname === '/api/payments/orders' || url.pathname === '/api/payments/overtime/orders') &&
        !permitOrderCreation(req)
      ) {
        res.statusCode = 429;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Retry-After', '600');
        res.end(JSON.stringify({ error: 'Terlalu banyak permintaan pembayaran. Coba lagi nanti.' }));
        return;
      }
      void handlePaymentApiRequest(req, res);
      return;
    }

    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Not found.' }));
  });
}

const isDirectRun =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop() || '__none__');

if (isDirectRun) {
  const port = Number(process.env.PAYMENT_SERVER_PORT || 4176);
  const host = process.env.PAYMENT_SERVER_HOST || '0.0.0.0';
  createPaymentPublicServer().listen(port, host, () => {
    console.log(`[cekreklabs-payment] listening on http://${host}:${port}`);
  });
}
