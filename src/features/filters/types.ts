import type { BrickTone } from '../../components/brick-system/palette';

export type FilterCategoryId = 'featured' | 'all' | 'monochrome' | 'vintage' | 'color' | 'lens';

export type PhotoFilterId =
  | 'normal'
  // A. Monochrome & Classic (11)
  | 'bw'
  | 'monochrome'
  | 'grayscale'
  | 'noir'
  | 'high-contrast-bw'
  | 'silvertone'
  | 'sepia'
  | 'cyanotype'
  | 'duotone'
  | 'tritone'
  | 'halftone'
  // B. Vintage, Retro & Analog (20)
  | 'vintage'
  | 'retro'
  | 'analog'
  | 'film'
  | 'kodak-portra'
  | 'kodak-gold'
  | 'fujifilm-superia'
  | 'ilford-hp5'
  | 'polaroid'
  | 'instant'
  | 'disposable'
  | 'lomography'
  | 'cross-process'
  | 'faded'
  | 'matte'
  | 'old-photo'
  | '90s'
  | '80s'
  | '70s'
  | 'vhs-camcorder'
  // C. Color Temperature & Mood (21)
  | 'warm'
  | 'golden-hour'
  | 'sunset'
  | 'amber'
  | 'cool'
  | 'winter'
  | 'arctic'
  | 'moody'
  | 'dark-moody'
  | 'dramatic'
  | 'cinematic'
  | 'teal-orange'
  | 'pastel'
  | 'soft'
  | 'airy'
  | 'bright-clean'
  | 'vibrant'
  | 'vivid'
  | 'muted'
  | 'earthy'
  | 'sage-green'
  // D. Lighting, Lens & Texture (21)
  | 'hdr'
  | 'vignette'
  | 'bokeh'
  | 'blur'
  | 'motion-blur'
  | 'radial-blur'
  | 'gaussian-blur'
  | 'grain'
  | 'noise'
  | 'dust-scratches'
  | 'light-leak'
  | 'sun-flare'
  | 'prism'
  | 'kaleidoscope'
  | 'fisheye'
  | 'glitch'
  | 'chromatic-aberration'
  | 'pixelate'
  | 'posterize'
  | 'solarize'
  | 'invert';

export type FilterPerformanceTier = 'fast' | 'medium' | 'heavy';

export type FilterParameterId = 'intensity' | 'seed';

export interface SlotFilterConfig {
  filterId: PhotoFilterId;
  intensity: number; // 0..100
  seed: number;
  params?: Record<string, number>;
}

export interface FilterColorGrade {
  grayscale?: number; // 0..1
  contrast?: number; // 1 = neutral
  brightness?: number; // 1 = neutral
  exposure?: number; // -1..1
  saturation?: number; // 1 = neutral
  temperature?: number; // -1..1 (cool..warm)
  tint?: number; // -1..1 (green..magenta)
  fade?: number; // 0..0.4 (lift blacks)
  matteCrush?: number; // 0..0.3 (compress highlights)
  sepiaAmount?: number; // 0..1
  hueShiftDeg?: number; // degrees
  redGain?: number;
  greenGain?: number;
  blueGain?: number;
  shadowTint?: [number, number, number];
  highlightTint?: [number, number, number];
  monoWeights?: [number, number, number]; // custom luminance mix
  duotoneColors?: [[number, number, number], [number, number, number]];
  tritoneColors?: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
  ];
  crossProcess?: number; // 0..1 S-curve + split channels
  vignette?: number; // 0..1
  grainAmount?: number; // 0..1
}

export type FilterSpecialEffect =
  | 'none'
  | 'halftone'
  | 'soft-glow'
  | 'hdr-tone'
  | 'bokeh'
  | 'blur'
  | 'gaussian-blur'
  | 'motion-blur'
  | 'radial-blur'
  | 'grain'
  | 'noise'
  | 'dust-scratches'
  | 'light-leak'
  | 'sun-flare'
  | 'prism'
  | 'kaleidoscope'
  | 'fisheye'
  | 'glitch'
  | 'chromatic-aberration'
  | 'pixelate'
  | 'posterize'
  | 'solarize'
  | 'invert'
  | 'vhs';

export interface FilterRecipe {
  grade?: FilterColorGrade;
  effect?: FilterSpecialEffect;
  effectAmount?: number; // 0..1
}

export interface FilterRegistryEntry {
  id: PhotoFilterId;
  name: string;
  category: Exclude<FilterCategoryId, 'all'>;
  description: string;
  tags: string[];
  brickTone: BrickTone;
  defaultIntensity: number;
  supportsIntensity: boolean;
  supportedParameters: FilterParameterId[];
  performanceTier: FilterPerformanceTier;
  cssFallback: string;
  recipe: FilterRecipe;
}
