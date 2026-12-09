#!/usr/bin/env node
/**
 * CekrekLabs — Isolated Public Private-Gallery Server + Cloudflare Quick Tunnel
 *
 * Security Isolation:
 * - Listens ONLY on 127.0.0.1:4177 (`createPublicGalleryServer()`).
 * - Exposes ONLY `/healthz`, `/gallery/:secureToken`, `/api/gallery/:secureToken*`, and `dist/assets/*`.
 * - NEVER exposes camera, booth UI, admin/operator PIN, Epson L3110 printer, or Fintar payment APIs.
 * - Writes active public HTTPS URL to `.booth-runtime/gallery-tunnel.json` so `galleryService.mjs`
 *   automatically generates scannable public QR codes without restarting Vite.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createPublicGalleryServer } from '../server/galleryPublicServer.mjs';
import { loadServerEnv } from '../server/envLoader.mjs';

loadServerEnv(false);

const PORT = Number(process.env.GALLERY_SERVER_PORT || 4177);
const RUNTIME_DIR = path.resolve(process.cwd(), '.booth-runtime');
const META_FILE = path.join(RUNTIME_DIR, 'gallery-tunnel.json');
const CLOUDFLARED_BIN = fs.existsSync(path.join(RUNTIME_DIR, 'bin', 'cloudflared'))
  ? path.join(RUNTIME_DIR, 'bin', 'cloudflared')
  : 'cloudflared';

fs.mkdirSync(RUNTIME_DIR, { recursive: true });

const server = createPublicGalleryServer();
server.listen(PORT, '127.0.0.1', () => {
  console.log(`[Gallery Server] Isolated public gallery listening on http://127.0.0.1:${PORT}`);

  const cf = spawn(
    CLOUDFLARED_BIN,
    ['tunnel', '--url', `http://127.0.0.1:${PORT}`, '--no-autoupdate'],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );

  let savedUrl = null;
  const handleOutput = (chunk) => {
    const text = chunk.toString('utf8');
    const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
    if (match && !savedUrl) {
      savedUrl = match[0];
      fs.writeFileSync(
        META_FILE,
        JSON.stringify(
          {
            publicBaseUrl: savedUrl,
            port: PORT,
            startedAt: new Date().toISOString(),
          },
          null,
          2,
        ),
      );
      console.log('========================================================================');
      console.log('CEKREKLABS — PRIVATE QR GALLERY PUBLIC TUNNEL AKTIF');
      console.log(`Public Base URL : ${savedUrl}`);
      console.log(`Health Check    : ${savedUrl}/healthz`);
      console.log('========================================================================');
    }
  };

  cf.stdout.on('data', handleOutput);
  cf.stderr.on('data', handleOutput);
  cf.on('exit', (code) => {
    console.error(`[Gallery Tunnel] cloudflared exited with code ${code}`);
    process.exit(code || 1);
  });

  const shutdown = () => {
    cf.kill('SIGTERM');
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
});
