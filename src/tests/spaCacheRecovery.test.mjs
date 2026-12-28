// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const nginx = fs.readFileSync(path.resolve(process.cwd(), 'deploy/nginx.conf'), 'utf8');
const dockerfile = fs.readFileSync(path.resolve(process.cwd(), 'deploy/Dockerfile'), 'utf8');

describe('SPA deployment cache recovery', () => {
  it('never caches index.html used by direct gallery and SPA navigation', () => {
    expect(nginx).toMatch(
      /location\s*=\s*\/index\.html\s*\{[\s\S]*?Cache-Control\s+"no-store, no-cache, must-revalidate, max-age=0"/,
    );
    expect(nginx).toMatch(/location\s+\/\s*\{[\s\S]*?try_files\s+\$uri\s+\$uri\/\s+\/index\.html;/);
  });

  it('recovers a stale HTML shell that requests a removed hashed entry bundle', () => {
    expect(dockerfile).toContain('dist/assets/app-current.js');
    expect(dockerfile).toContain('dist/assets/app-current.css');
    expect(nginx).toMatch(
      /location\s+~\s+\^\/assets\/index-\[A-Za-z0-9_-\]\+\\\.js\$[\s\S]*?try_files\s+\$uri\s+\/assets\/app-current\.js;/,
    );
    expect(nginx).toMatch(
      /location\s+~\s+\^\/assets\/index-\[A-Za-z0-9_-\]\+\\\.css\$[\s\S]*?try_files\s+\$uri\s+\/assets\/app-current\.css;/,
    );
  });
});
