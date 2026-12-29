/**
 * CekrekLabs — Dedicated Isolated Public Private-Gallery HTTP Server
 *
 * Security boundary:
 * - Zero imports of `boothService.mjs`, `ffmpegService.mjs`, `paymentService.mjs`,
 *   or `adminApi.mjs`.
 * - Read-only, token-based unlisted gallery access backed by explicit bind-mounted
 *   storage (`CEKREKLABS_GALLERY_DIR` / `GALLERY_DATA_DIR`).
 * - No public upload endpoint, no directory listing, no booth/hardware/admin routes.
 *
 * Explicit Allowlist:
 * - `GET /healthz`
 * - `GET /api/gallery/:secureToken`
 * - `GET /api/gallery/:secureToken/file/:assetKey`
 * - `GET /api/gallery/:secureToken/download-all`
 * - `GET /gallery/:secureToken` (SPA shell for valid token syntax only)
 * - `GET /assets/*` + minimal static branding assets (`dist/`) needed for gallery SPA
 *
 * All other routes and methods strictly return HTTP 404 (or 405 on gallery API mutations).
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { loadServerEnv } from './envLoader.mjs';
import { handlePublicGalleryApiRequest, isValidTokenSyntax } from './galleryStore.mjs';

loadServerEnv(false);

const DIST_DIR = path.resolve(process.cwd(), 'dist');

const STATIC_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
};

const ALLOWED_ROOT_STATIC_FILES = new Set([
  '/cekreklabs-logo.png',
  '/favicon.ico',
  '/favicon.svg',
]);

export function createPublicGalleryServer({ distDir = DIST_DIR } = {}) {
  // Each gallery image owns its HTML and hashed chunks. Never depend on the
  // independently deployed main web image for this shell's JavaScript.
  const galleryDistDir = path.resolve(distDir);
  return http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', 'http://localhost');
    const pathname = urlObj.pathname;
    const method = String(req.method || 'GET').toUpperCase();

    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');

    if (method === 'GET' && pathname === '/healthz') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({ ok: true, service: 'cekreklabs-public-gallery' }));
      return;
    }

    // Existing explicit gallery proxy allowlist already routes this namespace
    // here. Restrict it to built assets; never map arbitrary runtime files.
    if (pathname.startsWith('/api/gallery/_ui/')) {
      const relative = pathname.slice('/api/gallery/_ui/'.length);
      const assetPath = path.resolve(galleryDistDir, relative);
      const assetsRoot = path.join(galleryDistDir, 'assets') + path.sep;
      if (method === 'GET' && assetPath.startsWith(assetsRoot) &&
          fs.existsSync(assetPath) && fs.statSync(assetPath).isFile()) {
        res.statusCode = 200;
        res.setHeader('Content-Type', STATIC_MIME[path.extname(assetPath).toLowerCase()] || 'application/octet-stream');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        fs.createReadStream(assetPath).pipe(res);
        return;
      }
      res.statusCode = 404;
      res.setHeader('Cache-Control', 'no-store');
      res.end('Not found.');
      return;
    }

    if (pathname.startsWith('/api/gallery/')) {
      const handled = await handlePublicGalleryApiRequest(req, res);
      if (handled) return;
    }

    // Serve built static assets needed to render `/gallery/:secureToken` SPA
    if (method === 'GET' && pathname.startsWith('/assets/')) {
      const safePath = path.resolve(galleryDistDir, pathname.replace(/^\/+/, ''));
      const assetsDir = path.join(galleryDistDir, 'assets') + path.sep;
      if (safePath.startsWith(assetsDir) && fs.existsSync(safePath) && fs.statSync(safePath).isFile()) {
        const ext = path.extname(safePath).toLowerCase();
        res.statusCode = 200;
        res.setHeader('Content-Type', STATIC_MIME[ext] || 'application/octet-stream');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        fs.createReadStream(safePath).pipe(res);
        return;
      }
    }

    if (method === 'GET' && ALLOWED_ROOT_STATIC_FILES.has(pathname)) {
      const safePath = path.resolve(galleryDistDir, pathname.replace(/^\/+/, ''));
      if (safePath.startsWith(galleryDistDir + path.sep) && fs.existsSync(safePath) && fs.statSync(safePath).isFile()) {
        const ext = path.extname(safePath).toLowerCase();
        res.statusCode = 200;
        res.setHeader('Content-Type', STATIC_MIME[ext] || 'application/octet-stream');
        res.setHeader('Cache-Control', 'public, max-age=86400');
        fs.createReadStream(safePath).pipe(res);
        return;
      }
    }

    // Serve SPA shell ONLY for `/gallery/:secureToken` with valid token syntax
    const galleryMatch = pathname.match(/^\/gallery\/([^/]+)$/);
    if (method === 'GET' && galleryMatch && isValidTokenSyntax(galleryMatch[1])) {
      const indexPath = path.join(galleryDistDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        fs.createReadStream(indexPath).pipe(res);
        return;
      }
    }

    // Strictly deny all other paths (/, /admin, /booth, /payment, /api/booth/*, /api/admin/*, /api/payments/*, etc.)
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
  const port = Number(process.env.GALLERY_SERVER_PORT || 4177);
  const host = process.env.GALLERY_SERVER_HOST || '0.0.0.0';
  createPublicGalleryServer().listen(port, host, () => {
    console.log(`[cekreklabs-public-gallery] listening on http://${host}:${port}`);
  });
}
