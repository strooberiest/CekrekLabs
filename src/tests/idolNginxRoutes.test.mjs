// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const nginx = fs.readFileSync(path.resolve(process.cwd(), 'deploy/nginx.conf'), 'utf8');

describe('idol SPA and static asset Nginx routing', () => {
  it('keeps /idols as the SPA route but serves nested HD/thumbnail files directly', () => {
    expect(nginx).toMatch(/location\s*=\s*\/idols\s*\{[\s\S]*?try_files\s+\/index\.html\s+=404;/);
    expect(nginx).toMatch(
      /location\s+\^~\s+\/idols\/\s*\{[\s\S]*?try_files\s+\$uri\s+=404;[\s\S]*?max-age=31536000/,
    );
    expect(nginx).not.toMatch(/location\s+~[^\n]*\|idols\|/);
  });
});
