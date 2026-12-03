export type BrickTone =
  | 'red'
  | 'yellow'
  | 'blue'
  | 'green'
  | 'orange'
  | 'purple'
  | 'cream'
  | 'dark';

export type BrickColorState = 'muted' | 'hover' | 'vivid';

export interface BrickColorSpec {
  main: string;
  highlight: string;
  shadow: string;
  rimLight: string;
  rimDark: string;
  text: string;
}

type StatePaletteMap = Record<BrickColorState, BrickColorSpec>;

/**
 * Saturation-driven 3-state LEGO brick palette (100% opaque in all states!).
 * - muted (~50% saturation): default / unselected — retains true hue identity, never white/gray
 * - hover (~85% saturation): warmer, livelier on pointer hover
 * - vivid (100% saturation): full iconic LEGO color when selected or primary CTA
 *
 * Every state defines derived main, inner highlight, and inner shadow tones
 * (never pure black for stud shadows).
 */
export const BRICK_STATE_PALETTES: Record<BrickTone, StatePaletteMap> = {
  red: {
    muted: {
      main: '#C25B58',
      highlight: '#DA8683',
      shadow: '#943B38',
      rimLight: 'rgba(235, 168, 165, 0.5)',
      rimDark: 'rgba(122, 42, 39, 0.65)',
      text: '#FFF9EB',
    },
    hover: {
      main: '#DA3733',
      highlight: '#F36D69',
      shadow: '#A31F1C',
      rimLight: 'rgba(255, 158, 154, 0.55)',
      rimDark: 'rgba(135, 22, 19, 0.7)',
      text: '#FFF9EB',
    },
    vivid: {
      main: '#E52420',
      highlight: '#FF6B63',
      shadow: '#A81512',
      rimLight: 'rgba(255, 160, 155, 0.58)',
      rimDark: 'rgba(135, 14, 11, 0.74)',
      text: '#FFF9EB',
    },
  },
  yellow: {
    muted: {
      main: '#D9BF63',
      highlight: '#EAD892',
      shadow: '#AD943B',
      rimLight: 'rgba(248, 236, 178, 0.65)',
      rimDark: 'rgba(150, 126, 44, 0.58)',
      text: '#17222C',
    },
    hover: {
      main: '#F2C72E',
      highlight: '#FDE078',
      shadow: '#BD940D',
      rimLight: 'rgba(255, 240, 168, 0.72)',
      rimDark: 'rgba(166, 128, 8, 0.62)',
      text: '#17222C',
    },
    vivid: {
      main: '#FFCC13',
      highlight: '#FFE673',
      shadow: '#C79600',
      rimLight: 'rgba(255, 244, 178, 0.78)',
      rimDark: 'rgba(176, 130, 0, 0.66)',
      text: '#17222C',
    },
  },
  blue: {
    muted: {
      main: '#4B86B2',
      highlight: '#79ABD0',
      shadow: '#2D6087',
      rimLight: 'rgba(150, 198, 232, 0.48)',
      rimDark: 'rgba(34, 78, 112, 0.66)',
      text: '#FFF9EB',
    },
    hover: {
      main: '#1F7BBC',
      highlight: '#59A8E0',
      shadow: '#0D5487',
      rimLight: 'rgba(135, 202, 248, 0.54)',
      rimDark: 'rgba(12, 66, 108, 0.7)',
      text: '#FFF9EB',
    },
    vivid: {
      main: '#0872BE',
      highlight: '#4AA8EB',
      shadow: '#044C82',
      rimLight: 'rgba(135, 206, 255, 0.58)',
      rimDark: 'rgba(3, 60, 105, 0.74)',
      text: '#FFF9EB',
    },
  },
  green: {
    muted: {
      main: '#589C57',
      highlight: '#84BE83',
      shadow: '#387237',
      rimLight: 'rgba(156, 214, 155, 0.48)',
      rimDark: 'rgba(42, 94, 41, 0.66)',
      text: '#FFF9EB',
    },
    hover: {
      main: '#329C31',
      highlight: '#6BC96A',
      shadow: '#1C6E1B',
      rimLight: 'rgba(148, 232, 147, 0.54)',
      rimDark: 'rgba(22, 88, 21, 0.7)',
      text: '#FFF9EB',
    },
    vivid: {
      main: '#219B20',
      highlight: '#63CE62',
      shadow: '#126912',
      rimLight: 'rgba(148, 238, 147, 0.58)',
      rimDark: 'rgba(13, 84, 13, 0.74)',
      text: '#FFF9EB',
    },
  },
  orange: {
    muted: {
      main: '#D18B58',
      highlight: '#E6AF85',
      shadow: '#A36234',
      rimLight: 'rgba(244, 198, 160, 0.54)',
      rimDark: 'rgba(142, 82, 40, 0.62)',
      text: '#17222C',
    },
    hover: {
      main: '#EB7E31',
      highlight: '#FCA96E',
      shadow: '#B25412',
      rimLight: 'rgba(255, 198, 152, 0.58)',
      rimDark: 'rgba(152, 68, 12, 0.66)',
      text: '#17222C',
    },
    vivid: {
      main: '#F4771D',
      highlight: '#FFA966',
      shadow: '#B54E07',
      rimLight: 'rgba(255, 200, 150, 0.62)',
      rimDark: 'rgba(155, 65, 5, 0.7)',
      text: '#17222C',
    },
  },
  purple: {
    muted: {
      main: '#8D66B2',
      highlight: '#B191CF',
      shadow: '#644285',
      rimLight: 'rgba(198, 170, 224, 0.5)',
      rimDark: 'rgba(84, 52, 115, 0.66)',
      text: '#FFF9EB',
    },
    hover: {
      main: '#8348BD',
      highlight: '#B07EE0',
      shadow: '#58288A',
      rimLight: 'rgba(196, 155, 236, 0.54)',
      rimDark: 'rgba(72, 30, 116, 0.7)',
      text: '#FFF9EB',
    },
    vivid: {
      main: '#7D3AC1',
      highlight: '#B177EB',
      shadow: '#521D8A',
      rimLight: 'rgba(198, 150, 246, 0.58)',
      rimDark: 'rgba(66, 20, 114, 0.74)',
      text: '#FFF9EB',
    },
  },
  cream: {
    muted: {
      main: '#EFE8D8',
      highlight: '#FAF7EE',
      shadow: '#C7BDA7',
      rimLight: 'rgba(255, 255, 255, 0.8)',
      rimDark: 'rgba(175, 162, 136, 0.6)',
      text: '#17222C',
    },
    hover: {
      main: '#F8F2E4',
      highlight: '#FFFFFF',
      shadow: '#CFC3AA',
      rimLight: 'rgba(255, 255, 255, 0.88)',
      rimDark: 'rgba(178, 166, 138, 0.64)',
      text: '#17222C',
    },
    vivid: {
      main: '#FFF9EB',
      highlight: '#FFFFFF',
      shadow: '#D5C9AE',
      rimLight: 'rgba(255, 255, 255, 0.92)',
      rimDark: 'rgba(182, 168, 138, 0.66)',
      text: '#17222C',
    },
  },
  dark: {
    muted: {
      main: '#3B4856',
      highlight: '#5A6B7D',
      shadow: '#242F3B',
      rimLight: 'rgba(130, 150, 170, 0.35)',
      rimDark: 'rgba(20, 28, 36, 0.72)',
      text: '#FFF9EB',
    },
    hover: {
      main: '#2D3B49',
      highlight: '#4E6277',
      shadow: '#192430',
      rimLight: 'rgba(124, 148, 172, 0.4)',
      rimDark: 'rgba(14, 20, 28, 0.78)',
      text: '#FFF9EB',
    },
    vivid: {
      main: '#23303D',
      highlight: '#45596E',
      shadow: '#121B24',
      rimLight: 'rgba(120, 145, 170, 0.42)',
      rimDark: 'rgba(10, 16, 22, 0.82)',
      text: '#FFF9EB',
    },
  },
};

export function getBrickColorSpec(
  tone: BrickTone,
  state: BrickColorState = 'vivid',
): BrickColorSpec {
  return BRICK_STATE_PALETTES[tone][state];
}

/** Backwards-compatible map of 100% vivid specs */
export const BRICK_COLOR_SPECS: Record<BrickTone, BrickColorSpec> = {
  red: BRICK_STATE_PALETTES.red.vivid,
  yellow: BRICK_STATE_PALETTES.yellow.vivid,
  blue: BRICK_STATE_PALETTES.blue.vivid,
  green: BRICK_STATE_PALETTES.green.vivid,
  orange: BRICK_STATE_PALETTES.orange.vivid,
  purple: BRICK_STATE_PALETTES.purple.vivid,
  cream: BRICK_STATE_PALETTES.cream.vivid,
  dark: BRICK_STATE_PALETTES.dark.vivid,
};
