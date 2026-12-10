import { describe, expect, it } from 'vitest';
import { applyFilterToImageData } from '../features/filters/engine';
import { getExampleImageUrl } from '../features/filters/exampleImage';
import {
  FILTER_CATEGORIES,
  FILTER_REGISTRY,
  getFilterById,
  searchFilters,
} from '../features/filters/registry';

function makeSyntheticImageData(width = 32, height = 32): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      data[i] = Math.round((x / (width - 1)) * 220) + 20; // R gradient
      data[i + 1] = Math.round((y / (height - 1)) * 200) + 25; // G gradient
      data[i + 2] = Math.round((((x + y) % width) / width) * 180) + 40; // B pattern
      data[i + 3] = 255;
    }
  }
  return { data, width, height, colorSpace: 'srgb' } as ImageData;
}

function bufferDiffSum(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let diff = 0;
  for (let i = 0; i < a.length; i += 4) {
    diff += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
  }
  return diff;
}

describe('Unified 74-Filter Registry & Pixel Engine', () => {
  it('registers all 74 unique filters across all categories', () => {
    expect(FILTER_REGISTRY).toHaveLength(74);
    const ids = new Set(FILTER_REGISTRY.map((f) => f.id));
    expect(ids.size).toBe(74);
    expect(FILTER_CATEGORIES.map((c) => c.id)).toEqual([
      'featured',
      'all',
      'monochrome',
      'vintage',
      'color',
      'lens',
    ]);
    expect(searchFilters('', 'featured').map((f) => f.id)).toEqual([
      'bw',
      'vintage',
      'sepia',
      'old-photo',
      'pastel',
    ]);
  });

  it('keeps Normal and 0% intensity non-destructive', () => {
    const base = makeSyntheticImageData();
    const copyNormal = new Uint8ClampedArray(base.data);
    applyFilterToImageData(base, { filterId: 'normal', intensity: 100, seed: 1337 });
    expect(bufferDiffSum(base.data, copyNormal)).toBe(0);

    const baseZero = makeSyntheticImageData();
    applyFilterToImageData(baseZero, { filterId: 'bw', intensity: 0, seed: 1337 });
    expect(bufferDiffSum(baseZero.data, copyNormal)).toBe(0);
  });

  it('produces a real non-zero pixel transformation for every non-normal filter', () => {
    const reference = makeSyntheticImageData();

    for (const entry of FILTER_REGISTRY) {
      if (entry.id === 'normal') continue;

      const sample = makeSyntheticImageData();
      applyFilterToImageData(sample, {
        filterId: entry.id,
        intensity: 100,
        seed: 1337,
      });

      const diff = bufferDiffSum(reference.data, sample.data);
      expect(diff, `Filter "${entry.id}" produced zero pixel change`).toBeGreaterThan(0);
    }
  });

  it('produces distinct pixel outputs for filters within the same family', () => {
    const a = makeSyntheticImageData();
    const b = makeSyntheticImageData();
    const c = makeSyntheticImageData();
    applyFilterToImageData(a, { filterId: 'kodak-portra', intensity: 100, seed: 1337 });
    applyFilterToImageData(b, { filterId: 'kodak-gold', intensity: 100, seed: 1337 });
    applyFilterToImageData(c, { filterId: 'fujifilm-superia', intensity: 100, seed: 1337 });

    expect(bufferDiffSum(a.data, b.data)).toBeGreaterThan(500);
    expect(bufferDiffSum(b.data, c.data)).toBeGreaterThan(500);
    expect(bufferDiffSum(a.data, c.data)).toBeGreaterThan(500);
  });

  it('is 100% deterministic for seeded effects (grain, noise, dust-scratches, glitch)', () => {
    for (const filterId of ['grain', 'noise', 'dust-scratches', 'glitch'] as const) {
      const run1 = makeSyntheticImageData();
      const run2 = makeSyntheticImageData();
      applyFilterToImageData(run1, { filterId, intensity: 100, seed: 4242 });
      applyFilterToImageData(run2, { filterId, intensity: 100, seed: 4242 });
      expect(bufferDiffSum(run1.data, run2.data)).toBe(0);
    }
  });

  it('supports search and category lookups', () => {
    expect(getFilterById('kodak-portra').name).toBe('Kodak Portra');
    expect(searchFilters('vhs').map((f) => f.id)).toContain('vhs-camcorder');
    expect(searchFilters('', 'monochrome').length).toBeGreaterThanOrEqual(11);
  });

  it('resolves assets/example.jpeg for filter thumbnails', () => {
    const url = getExampleImageUrl();
    expect(url).toBeTruthy();
    expect(url).toContain('example.jpeg');
  });
});
