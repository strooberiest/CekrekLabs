// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const publicDir = path.join(root, 'public');

function publicFile(url) {
  return path.join(publicDir, String(url).split('?')[0].replace(/^\//, ''));
}

describe('UI media previews keep HD masters separate', () => {
  it('ships a lightweight preview for every bundled frame while retaining its master source', () => {
    const frames = JSON.parse(fs.readFileSync(path.join(root, 'src/data/frames.json'), 'utf8'));
    let masterBytes = 0;
    let previewBytes = 0;
    expect(frames.length).toBeGreaterThan(0);
    for (const frame of frames) {
      expect(frame.src).toMatch(/^\/frames\//);
      expect(frame.thumbnail).toMatch(/^\/frame-thumbnails\/.*\.webp$/);
      expect(frame.thumbnail).not.toBe(frame.src);
      expect(fs.existsSync(publicFile(frame.src))).toBe(true);
      expect(fs.existsSync(publicFile(frame.thumbnail))).toBe(true);
      masterBytes += fs.statSync(publicFile(frame.src)).size;
      previewBytes += fs.statSync(publicFile(frame.thumbnail)).size;
    }
    expect(previewBytes).toBeLessThan(masterBytes / 4);
  });

  it('uses pose thumbnails only for UI while every idol package still points at HD PNG masters', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(publicDir, 'idols/manifest.json'), 'utf8'));
    const poses = manifest.groups.flatMap((group) =>
      group.members.flatMap((member) => member.poses),
    );
    expect(poses.length).toBeGreaterThan(0);
    for (const pose of poses) {
      expect(pose.src).toMatch(/^\/idols\/.*\.png\?v=[a-f0-9]{12}$/);
      expect(pose.thumbnail).toMatch(
        /^\/idols\/thumbnails\/poses\/.*\.webp\?v=[a-f0-9]{12}$/,
      );
      expect(pose.thumbnail).not.toBe(pose.src);
      expect(fs.existsSync(publicFile(pose.src))).toBe(true);
      expect(fs.existsSync(publicFile(pose.thumbnail))).toBe(true);
    }
  });
});
