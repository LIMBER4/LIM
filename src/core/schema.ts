export type ToneCurvePoint = [number, number];

export type HslChannelName =
  | 'red'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'aqua'
  | 'blue'
  | 'purple'
  | 'magenta';

export const HSL_CHANNEL_NAMES: readonly HslChannelName[] = [
  'red',
  'orange',
  'yellow',
  'green',
  'aqua',
  'blue',
  'purple',
  'magenta',
] as const;

export interface HslChannel {
  hue: number;
  sat: number;
  lum: number;
}

export type HslSettings = Record<HslChannelName, HslChannel>;

export interface BasicSettings {
  exposure: number;
  temp_delta: number;
  tint_delta: number;
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  texture: number;
  clarity: number;
  dehaze: number;
  vibrance: number;
  saturation: number;
}

export interface ColorWheel {
  hue: number;
  sat: number;
  lum: number;
}

export interface ColorGradingSettings {
  shadows: ColorWheel;
  midtones: ColorWheel;
  highlights: ColorWheel;
  blending: number;
  balance: number;
}

export interface GrainSettings {
  amount: number;
  size: number;
  roughness: number;
}

export interface MasksHint {
  enabled: boolean;
  subject_exposure: number;
  subject_texture: number;
  subject_clarity: number;
  background_exposure: number;
  background_texture: number;
  background_clarity: number;
}

export interface VignetteSettings {
  amount: number;
  midpoint: number;
  feather: number;
  roundness: number;
  style: 1 | 2 | 3;
  highlights: number;
}

export interface LensBlurSettings {
  enabled: boolean;
  amount: number;
  bokeh_shape: number;
  boost: number;
}

export interface DetailSettings {
  sharpness: number;
  sharpen_radius: number;
  sharpen_detail: number;
  sharpen_masking: number;
  noise_luminance: number;
  noise_color: number;
}

export interface CalibrationSettings {
  shadow_tint: number;
  red_hue: number;
  red_sat: number;
  green_hue: number;
  green_sat: number;
  blue_hue: number;
  blue_sat: number;
}

export interface ExtrasSettings {
  vignette?: VignetteSettings;
  lens_blur?: LensBlurSettings;
  detail?: DetailSettings;
  calibration?: CalibrationSettings;
}

export interface StyleRecipe {
  name: string;
  category: string;
  description: string;
  tags: string[];
  basic: BasicSettings;
  tone_curve_rgb: ToneCurvePoint[];
  hsl: HslSettings;
  color_grading: ColorGradingSettings;
  grain: GrainSettings;
  masks_hint: MasksHint;
  extras?: ExtrasSettings;
  manual_extras?: string[];
}

export const RECIPE_LIMITS = {
  nameMax: 80,
  categoryMax: 40,
  descriptionMax: 300,
  tagsMaxCount: 10,
  tagMaxLen: 32,
  manualExtrasMaxCount: 12,
  manualExtraMaxLen: 180,
  exposure: { min: -4.0, max: 4.0 },
  slider: { min: -100, max: 100 },
  curveMinPoints: 2,
  curveMaxPoints: 8,
  curveValue: { min: 0, max: 255 },
  wheelHue: { min: 0, max: 360 },
  wheelSat: { min: 0, max: 100 },
  wheelLum: { min: -100, max: 100 },
  blending: { min: 0, max: 100 },
  balance: { min: -100, max: 100 },
  grain: { min: 0, max: 100 },
  maskExposure: { min: -2.0, max: 2.0 },
  maskSlider: { min: -100, max: 100 },
} as const;

export function cleanZero(value: number): number {
  return Object.is(value, -0) || Math.abs(value) < 1e-12 ? 0 : value;
}

export function clamp(value: number, min: number, max: number): number {
  const clamped = value < min ? min : value > max ? max : value;
  return cleanZero(clamped);
}

export function clampInt(value: number, min: number, max: number): number {
  return clamp(Math.round(value), min, max);
}

export function roundFloat(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return cleanZero(Math.round(value * factor) / factor);
}

export function createNeutralHsl(): HslSettings {
  return {
    red: { hue: 0, sat: 0, lum: 0 },
    orange: { hue: 0, sat: 0, lum: 0 },
    yellow: { hue: 0, sat: 0, lum: 0 },
    green: { hue: 0, sat: 0, lum: 0 },
    aqua: { hue: 0, sat: 0, lum: 0 },
    blue: { hue: 0, sat: 0, lum: 0 },
    purple: { hue: 0, sat: 0, lum: 0 },
    magenta: { hue: 0, sat: 0, lum: 0 },
  };
}

export function createNeutralRecipe(overrides?: Partial<StyleRecipe>): StyleRecipe {
  const base: StyleRecipe = {
    name: 'Preset sin título',
    category: 'General',
    description: '',
    tags: [],
    basic: {
      exposure: 0,
      temp_delta: 0,
      tint_delta: 0,
      contrast: 0,
      highlights: 0,
      shadows: 0,
      whites: 0,
      blacks: 0,
      texture: 0,
      clarity: 0,
      dehaze: 0,
      vibrance: 0,
      saturation: 0,
    },
    tone_curve_rgb: [
      [0, 0],
      [255, 255],
    ],
    hsl: createNeutralHsl(),
    color_grading: {
      shadows: { hue: 0, sat: 0, lum: 0 },
      midtones: { hue: 0, sat: 0, lum: 0 },
      highlights: { hue: 0, sat: 0, lum: 0 },
      blending: 50,
      balance: 0,
    },
    grain: {
      amount: 0,
      size: 25,
      roughness: 50,
    },
    masks_hint: {
      enabled: true,
      subject_exposure: 0,
      subject_texture: 0,
      subject_clarity: 0,
      background_exposure: 0,
      background_texture: 0,
      background_clarity: 0,
    },
  };

  if (!overrides) {
    return base;
  }

  return cloneRecipe({
    ...base,
    ...overrides,
    basic: { ...base.basic, ...overrides.basic },
    hsl: overrides.hsl
      ? {
          red: { ...base.hsl.red, ...overrides.hsl.red },
          orange: { ...base.hsl.orange, ...overrides.hsl.orange },
          yellow: { ...base.hsl.yellow, ...overrides.hsl.yellow },
          green: { ...base.hsl.green, ...overrides.hsl.green },
          aqua: { ...base.hsl.aqua, ...overrides.hsl.aqua },
          blue: { ...base.hsl.blue, ...overrides.hsl.blue },
          purple: { ...base.hsl.purple, ...overrides.hsl.purple },
          magenta: { ...base.hsl.magenta, ...overrides.hsl.magenta },
        }
      : base.hsl,
    color_grading: overrides.color_grading
      ? {
          shadows: { ...base.color_grading.shadows, ...overrides.color_grading.shadows },
          midtones: { ...base.color_grading.midtones, ...overrides.color_grading.midtones },
          highlights: { ...base.color_grading.highlights, ...overrides.color_grading.highlights },
          blending: overrides.color_grading.blending ?? base.color_grading.blending,
          balance: overrides.color_grading.balance ?? base.color_grading.balance,
        }
      : base.color_grading,
    grain: { ...base.grain, ...overrides.grain },
    masks_hint: { ...base.masks_hint, ...overrides.masks_hint },
  });
}

export function cloneExtras(extras: ExtrasSettings | undefined): ExtrasSettings | undefined {
  if (!extras) return undefined;
  const cloned: ExtrasSettings = {};
  if (extras.vignette) cloned.vignette = { ...extras.vignette };
  if (extras.lens_blur) cloned.lens_blur = { ...extras.lens_blur };
  if (extras.detail) cloned.detail = { ...extras.detail };
  if (extras.calibration) cloned.calibration = { ...extras.calibration };
  return Object.keys(cloned).length > 0 ? cloned : undefined;
}

export function cloneRecipe(recipe: StyleRecipe): StyleRecipe {
  const cloned: StyleRecipe = {
    name: recipe.name,
    category: recipe.category,
    description: recipe.description,
    tags: [...recipe.tags],
    basic: { ...recipe.basic },
    tone_curve_rgb: recipe.tone_curve_rgb.map(([x, y]) => [x, y] as ToneCurvePoint),
    hsl: {
      red: { ...recipe.hsl.red },
      orange: { ...recipe.hsl.orange },
      yellow: { ...recipe.hsl.yellow },
      green: { ...recipe.hsl.green },
      aqua: { ...recipe.hsl.aqua },
      blue: { ...recipe.hsl.blue },
      purple: { ...recipe.hsl.purple },
      magenta: { ...recipe.hsl.magenta },
    },
    color_grading: {
      shadows: { ...recipe.color_grading.shadows },
      midtones: { ...recipe.color_grading.midtones },
      highlights: { ...recipe.color_grading.highlights },
      blending: recipe.color_grading.blending,
      balance: recipe.color_grading.balance,
    },
    grain: { ...recipe.grain },
    masks_hint: { ...recipe.masks_hint },
  };
  const extrasCopy = cloneExtras(recipe.extras);
  if (extrasCopy !== undefined) {
    cloned.extras = extrasCopy;
  }
  if (recipe.manual_extras !== undefined) {
    cloned.manual_extras = [...recipe.manual_extras];
  }
  return cloned;
}
