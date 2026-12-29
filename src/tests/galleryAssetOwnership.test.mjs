// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPublicGalleryServer } from '../../server/galleryPublicServer.mjs';

let server;
let dir;
afterEach(async () => {
  if (server?.listening) await new Promise(resolve => server.close(resolve));
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

describe('gallery-owned SPA assets independent of web release', () => {
  it('serves namespaced bundles and imports without exposing arbitrary files or mutations', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-ui-'));
    fs.mkdirSync(path.join(dir, 'assets'));
    fs.writeFileSync(path.join(dir, 'assets/entry.js'), 'import "./chunk.js";');
    fs.writeFileSync(path.join(dir, 'assets/chunk.js'), 'export const gallery = true;');
    fs.writeFileSync(path.join(dir, 'index.html'), '<script type="module" src="/api/gallery/_ui/assets/entry.js"></script>');
    fs.writeFileSync(path.join(dir, 'private.txt'), 'not public');
    server = createPublicGalleryServer({ distDir: dir });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const shell = await fetch(`${base}/gallery/${'a'.repeat(43)}`);
    expect(shell.status).toBe(200);
    expect(shell.headers.get('cache-control')).toBe('no-store');
    expect(await shell.text()).toContain('/api/gallery/_ui/assets/entry.js');
    for (const file of ['entry.js', 'chunk.js']) {
      const res = await fetch(`${base}/api/gallery/_ui/assets/${file}`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('javascript');
      expect(await res.text()).not.toContain('<html');
    }
    for (const route of ['/api/gallery/_ui/private.txt', '/api/gallery/_ui/assets/missing.js', '/api/gallery/_ui/assets/%2e%2e%2fprivate.txt', '/admin', '/api/booth/capture']) {
      expect((await fetch(base + route)).status).toBe(404);
    }
    expect((await fetch(`${base}/api/gallery/_ui/assets/entry.js`, { method: 'POST' })).status).toBe(404);
  });
});
