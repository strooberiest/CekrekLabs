/**
 * CekrekLabs — Dedicated Isolated Public Gallery HTTP Server
 *
 * Security boundary:
 * Exposes ONLY:
 * - `GET /healthz`
 * - `GET /api/gallery/:secureToken*` (validated private unlisted gallery API, files, lossless ZIP)
 * - `GET /gallery/:secureToken` + built static `dist/assets/*` for rendering the Private Gallery SPA
 *
 * NEVER exposes camera, booth APIs, printing endpoints, admin/operator PIN, internal payments,
 * Fintar credentials, or environment variables!
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { handleGalleryApiRequest } from './galleryService.mjs';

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
};

export function createPublicGalleryServer() {
  return http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', 'http://localhost');
    const pathname = urlObj.pathname;

    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (req.method === 'GET' && pathname === '/healthz') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ ok: true, service: 'cekreklabs-public-gallery' }));
      return;
    }

    if (pathname.startsWith('/api/gallery/')) {
      const handled = await handleGalleryApiRequest(req, res);
      if (handled) return;
    }

    // Serve built static assets needed to render `/gallery/:secureToken` SPA
    if (req.method === 'GET' && pathname.startsWith('/assets/')) {
      const safePath = path.resolve(DIST_DIR, pathname.replace(/^\/+/, ''));
      if (safePath.startsWith(path.join(DIST_DIR, 'assets')) && fs.existsSync(safePath)) {
        const ext = path.extname(safePath).toLowerCase();
        res.statusCode = 200;
        res.setHeader('Content-Type', STATIC_MIME[ext] || 'application/octet-stream');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        fs.createReadStream(safePath).pipe(res);
        return;
      }
    }

    // Serve SPA shell ONLY for `/gallery/:secureToken`
    if (req.method === 'GET' && /^\/gallery\/[A-Za-z0-9_-]{22,128}$/.test(pathname)) {
      const indexPath = path.join(DIST_DIR, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        fs.createReadStream(indexPath).pipe(res);
        return;
      }
    }

    // Strictly deny all other paths (/, /booth, /payment, /api/booth/*, /api/payments/*, etc.)
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Not found.' }));
  });
}
