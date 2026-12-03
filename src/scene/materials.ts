import * as THREE from 'three';

/**
 * V3 Design System color tokens from docs/DESIGN_SYSTEM.md & top-view-layout.png
 */
export const BRICK_PALETTE = {
  yellow: '#FFCC13',
  baseYellow: '#F3C521',
  blue: '#0872BE',
  baseBlue: '#087AB5',
  red: '#E52420',
  green: '#219B20',
  orange: '#F4771D',
  cream: '#FFF9EB',
  charcoal: '#17222C',
  white: '#FFF9EB',
  lightGray: '#D4DBE2',
  darkGray: '#3B4652',
  lensOuter: '#17222C',
  lensGlass: '#0F1C2A',
} as const;

export type BrickColorKey = keyof typeof BRICK_PALETTE;

export const BRICK_METRICS = {
  studPitch: 1.0,
  studRadius: 0.31, // 0.62 * pitch diameter
  studHeight: 0.16, // 0.12 - 0.18 * pitch
  plateHeight: 0.36,
  brickHeight: 0.48, // 0.35 - 0.55 * pitch
  bevelRadius: 0.012, // micro-bevel <= 0.015 * pitch (sharp 90° from overhead)
} as const;

const materialCache = new Map<string, THREE.MeshPhysicalMaterial>();
let sharedGrainTexture: THREE.CanvasTexture | null = null;

/**
 * Generates a subtle fine plastic grain Data/Canvas texture (~3% variance)
 * to reproduce satin/matte ABS plastic micro-texture without harsh noise.
 */
function getSharedPlasticGrainTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  if (sharedGrainTexture) return sharedGrainTexture;

  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    // Subtle satin micro-grain centered around 128
    const n = 120 + Math.floor(Math.random() * 17);
    img.data[i] = n;
    img.data[i + 1] = n;
    img.data[i + 2] = n;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 8);
  tex.needsUpdate = true;
  sharedGrainTexture = tex;
  return tex;
}

/**
 * Shared cached PBR satin/matte ABS plastic material (roughness 0.40–0.48,
 * gentle clearcoat, fine micro-grain bump) per docs/DESIGN_SYSTEM.md v3.
 */
export function getPlasticMaterial(
  colorHex: string,
  options?: { roughness?: number; clearcoat?: number },
): THREE.MeshPhysicalMaterial {
  const roughness = options?.roughness ?? 0.42;
  const clearcoat = options?.clearcoat ?? 0.14;
  const key = `${colorHex}|${roughness}|${clearcoat}`;

  const existing = materialCache.get(key);
  if (existing) return existing;

  const grain = getSharedPlasticGrainTexture();

  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(colorHex),
    roughness,
    metalness: 0.0,
    clearcoat,
    clearcoatRoughness: 0.42,
    reflectivity: 0.35,
    bumpMap: grain ?? undefined,
    bumpScale: 0.004,
  });

  materialCache.set(key, mat);
  return mat;
}

let sharedStudGeometry: THREE.CylinderGeometry | null = null;

/**
 * Shared cylindrical stud geometry with subtle top rim taper so overhead
 * lighting catches the inner top-left rim and casts a short bottom-right shadow.
 */
export function getSharedStudGeometry(): THREE.CylinderGeometry {
  if (!sharedStudGeometry) {
    sharedStudGeometry = new THREE.CylinderGeometry(
      BRICK_METRICS.studRadius * 0.94,
      BRICK_METRICS.studRadius,
      BRICK_METRICS.studHeight,
      24,
      1,
    );
  }
  return sharedStudGeometry;
}

export function disposeSharedSceneResources(): void {
  materialCache.forEach((mat) => mat.dispose());
  materialCache.clear();
  if (sharedStudGeometry) {
    sharedStudGeometry.dispose();
    sharedStudGeometry = null;
  }
  if (sharedGrainTexture) {
    sharedGrainTexture.dispose();
    sharedGrainTexture = null;
  }
}
