import { describe, expect, it } from 'vitest';
import { sharpenPixels } from '../features/export/sharpen';

function gray(rows: number[][]): Uint8ClampedArray {
  return new Uint8ClampedArray(rows.flat().flatMap((v) => [v, v, v, 255]));
}

describe('sharpenPixels', () => {
  it('raises contrast at an edge and leaves flat areas and opacity alone', () => {
    const row = [60, 60, 60, 60, 60, 160, 160, 160, 160, 160];
    const data = gray([row, row, row, row, row]);
    sharpenPixels(data, 10, 5);
    const at = (x: number) => data[(2 * 10 + x) * 4];
    expect(at(4)).toBeLessThan(60);
    expect(at(5)).toBeGreaterThan(160);
    expect([at(0), at(9)]).toEqual([60, 160]);
    expect(data[(2 * 10 + 4) * 4 + 3]).toBe(255);
  });

  it('does not amplify faint noise', () => {
    const data = gray([
      [100, 102, 100, 102],
      [102, 100, 102, 100],
      [100, 102, 100, 102],
    ]);
    const before = Array.from(data);
    sharpenPixels(data, 4, 3);
    expect(Array.from(data)).toEqual(before);
  });
});
