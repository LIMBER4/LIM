import {
  type BasicSettings,
  type CalibrationSettings,
  type ColorGradingSettings,
  type ColorWheel,
  type DetailSettings,
  type ExtrasSettings,
  type GrainSettings,
  HSL_CHANNEL_NAMES,
  type HslChannel,
  type HslSettings,
  type LensBlurSettings,
  type MasksHint,
  RECIPE_LIMITS,
  type StyleRecipe,
  type ToneCurvePoint,
  type VignetteSettings,
  clamp,
  clampInt,
  createNeutralHsl,
  roundFloat,
} from './schema';

export interface ParseGeminiResult {
  recipe: StyleRecipe;
  warnings: string[];
}

type UnknownRecord = Record<string, unknown>;

const SMART_DOUBLE_QUOTES_RE = /[\u201C\u201D\u201E\u201F\u00AB\u00BB]/g;
const SMART_SINGLE_QUOTES_RE = /[\u2018\u2019]/g;
const INVISIBLE_BOUNDARY_RE = /^[\uFEFF\u200B-\u200D\u2060\s]+|[\uFEFF\u200B-\u200D\u2060\s]+$/g;
const FENCED_BLOCK_RE = /```(?:json|jsonc)?\s*\r?\n?([\s\S]*?)```/gi;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractBalancedObject(text: string): string | null {
  let start = -1;
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      if (depth === 0) {
        start = i;
      }
      depth++;
    } else if (ch === '}' && depth > 0) {
      depth--;
      if (depth === 0 && start !== -1) {
        return text.slice(start, i + 1);
      }
    }
  }
  return null;
}

function sanitizeJsonSyntax(raw: string): { cleaned: string; hadTrailingCommas: boolean; hadComments: boolean } {
  // Pass 1: strip // and /* */ comments outside strings
  let withoutComments = '';
  let inString = false;
  let escaped = false;
  let hadComments = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    const next = raw[i + 1];

    if (inString) {
      withoutComments += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      withoutComments += ch;
      continue;
    }

    if (ch === '/' && next === '/') {
      hadComments = true;
      i += 2;
      while (i < raw.length && raw[i] !== '\n') {
        i++;
      }
      if (i < raw.length) {
        withoutComments += '\n';
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      hadComments = true;
      i += 2;
      while (i < raw.length - 1 && !(raw[i] === '*' && raw[i + 1] === '/')) {
        i++;
      }
      i++;
      continue;
    }

    withoutComments += ch;
  }

  // Pass 2: remove trailing commas before } or ] outside strings
  let cleaned = '';
  inString = false;
  escaped = false;
  let hadTrailingCommas = false;

  for (let i = 0; i < withoutComments.length; i++) {
    const ch = withoutComments[i]!;
    if (inString) {
      cleaned += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }

    if (ch === ',') {
      let j = i + 1;
      while (j < withoutComments.length && /\s/.test(withoutComments[j]!)) {
        j++;
      }
      const lookahead = withoutComments[j];
      if (lookahead === '}' || lookahead === ']') {
        hadTrailingCommas = true;
        continue;
      }
    }

    cleaned += ch;
  }

  return { cleaned, hadTrailingCommas, hadComments };
}

function tryExtractAndParse(text: string): { parsed: UnknownRecord; notes: string[] } | null {
  const candidates: string[] = [];

  FENCED_BLOCK_RE.lastIndex = 0;
  let match: RegExpExecArray | null = FENCED_BLOCK_RE.exec(text);
  while (match !== null) {
    if (match[1]) {
      candidates.push(match[1].trim());
    }
    match = FENCED_BLOCK_RE.exec(text);
  }

  const balanced = extractBalancedObject(text);
  if (balanced) {
    candidates.push(balanced);
  }

  for (const candidate of candidates) {
    const objectSlice = extractBalancedObject(candidate) ?? candidate;
    const { cleaned, hadTrailingCommas, hadComments } = sanitizeJsonSyntax(objectSlice);
    try {
      const value: unknown = JSON.parse(cleaned);
      if (isRecord(value)) {
        const notes: string[] = [];
        if (hadTrailingCommas) {
          notes.push('Se eliminaron comas finales (trailing commas) del JSON.');
        }
        if (hadComments) {
          notes.push('Se eliminaron comentarios incrustados en el JSON.');
        }
        return { parsed: value, notes };
      }
    } catch {
      // Try next candidate or typographic-quote normalization pass
    }
  }

  return null;
}

function coerceNumber(
  raw: unknown,
  fallback: number,
  fieldPath: string,
  warnings: string[]
): number {
  if (raw === undefined || raw === null || raw === '') {
    return fallback;
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim().replace(',', '.');
    if (trimmed !== '') {
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }
  warnings.push(`Campo "${fieldPath}" inválido (${String(raw)}); se aplicó neutro (${fallback}).`);
  return fallback;
}

function parseClampedFloat(
  obj: UnknownRecord,
  key: string,
  fallback: number,
  min: number,
  max: number,
  decimals: number,
  prefix: string,
  warnings: string[]
): number {
  const path = `${prefix}.${key}`;
  const raw = obj[key];
  const num = coerceNumber(raw, fallback, path, warnings);
  const clamped = roundFloat(clamp(num, min, max), decimals);
  if (num < min || num > max) {
    warnings.push(`"${path}" fuera de rango (${num}); ajustado a ${clamped} [${min}..${max}].`);
  }
  return clamped;
}

function parseClampedInt(
  obj: UnknownRecord,
  key: string,
  fallback: number,
  min: number,
  max: number,
  prefix: string,
  warnings: string[]
): number {
  const path = `${prefix}.${key}`;
  const raw = obj[key];
  const num = coerceNumber(raw, fallback, path, warnings);
  const clamped = clampInt(num, min, max);
  if (num < min || num > max) {
    warnings.push(`"${path}" fuera de rango (${num}); ajustado a ${clamped} [${min}..${max}].`);
  }
  return clamped;
}

function parseToneCurve(raw: unknown, warnings: string[]): ToneCurvePoint[] {
  const fallback: ToneCurvePoint[] = [
    [0, 0],
    [255, 255],
  ];

  if (raw === undefined || raw === null) {
    warnings.push('Falta "tone_curve_rgb"; se aplicó curva lineal identidad [[0,0],[255,255]].');
    return fallback;
  }
  if (!Array.isArray(raw)) {
    warnings.push('"tone_curve_rgb" inválido; se aplicó curva lineal identidad.');
    return fallback;
  }

  const parsedPoints: ToneCurvePoint[] = [];
  let hadClamping = false;

  for (const item of raw) {
    if (!Array.isArray(item) || item.length < 2) {
      warnings.push('Se omitió un punto malformado en "tone_curve_rgb".');
      continue;
    }
    const rawX = Number(item[0]);
    const rawY = Number(item[1]);
    if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) {
      warnings.push('Se omitió un punto no numérico en "tone_curve_rgb".');
      continue;
    }
    const x = clampInt(rawX, RECIPE_LIMITS.curveValue.min, RECIPE_LIMITS.curveValue.max);
    const y = clampInt(rawY, RECIPE_LIMITS.curveValue.min, RECIPE_LIMITS.curveValue.max);
    if (rawX !== x || rawY !== y) {
      hadClamping = true;
    }
    parsedPoints.push([x, y]);
  }

  if (hadClamping) {
    warnings.push('Algunos puntos de "tone_curve_rgb" fueron ajustados al rango [0..255].');
  }

  if (parsedPoints.length < RECIPE_LIMITS.curveMinPoints) {
    warnings.push('"tone_curve_rgb" tiene menos de 2 puntos válidos; se aplicó identidad.');
    return fallback;
  }

  parsedPoints.sort((a, b) => a[0] - b[0]);

  const deduped: ToneCurvePoint[] = [];
  let hadDuplicates = false;
  for (const pt of parsedPoints) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev[0] === pt[0]) {
      deduped[deduped.length - 1] = pt;
      hadDuplicates = true;
    } else {
      deduped.push(pt);
    }
  }

  if (hadDuplicates) {
    warnings.push('Se eliminaron coordenadas X duplicadas en "tone_curve_rgb".');
  }

  if (deduped.length < RECIPE_LIMITS.curveMinPoints) {
    warnings.push('"tone_curve_rgb" quedó con menos de 2 puntos únicos; se aplicó identidad.');
    return fallback;
  }

  if (deduped.length > RECIPE_LIMITS.curveMaxPoints) {
    // Preserve first and last endpoints while evenly sampling interior points
    const sampled: ToneCurvePoint[] = [deduped[0]!];
    const maxInterior = RECIPE_LIMITS.curveMaxPoints - 2;
    const span = deduped.length - 1;
    for (let i = 1; i <= maxInterior; i++) {
      const idx = Math.round((i * span) / (RECIPE_LIMITS.curveMaxPoints - 1));
      const candidate = deduped[idx]!;
      const last = sampled[sampled.length - 1]!;
      if (candidate[0] > last[0] && candidate[0] < deduped[deduped.length - 1]![0]) {
        sampled.push(candidate);
      }
    }
    sampled.push(deduped[deduped.length - 1]!);
    warnings.push(
      `"tone_curve_rgb" superó ${RECIPE_LIMITS.curveMaxPoints} puntos (${deduped.length}); se redujo a ${sampled.length}.`
    );
    return sampled;
  }

  return deduped;
}

function parseHsl(raw: unknown, warnings: string[]): HslSettings {
  const hsl = createNeutralHsl();
  if (!isRecord(raw)) {
    if (raw !== undefined && raw !== null) {
      warnings.push('Sección "hsl" inválida; se aplicaron los 8 canales neutros.');
    }
    return hsl;
  }

  for (const name of HSL_CHANNEL_NAMES) {
    const chRaw = raw[name];
    if (!isRecord(chRaw)) {
      continue;
    }
    const ch: HslChannel = {
      hue: parseClampedInt(
        chRaw,
        'hue',
        0,
        RECIPE_LIMITS.slider.min,
        RECIPE_LIMITS.slider.max,
        `hsl.${name}`,
        warnings
      ),
      sat: parseClampedInt(
        chRaw,
        'sat',
        0,
        RECIPE_LIMITS.slider.min,
        RECIPE_LIMITS.slider.max,
        `hsl.${name}`,
        warnings
      ),
      lum: parseClampedInt(
        chRaw,
        'lum',
        0,
        RECIPE_LIMITS.slider.min,
        RECIPE_LIMITS.slider.max,
        `hsl.${name}`,
        warnings
      ),
    };
    hsl[name] = ch;
  }

  return hsl;
}

function parseColorWheel(raw: unknown, name: string, warnings: string[]): ColorWheel {
  if (!isRecord(raw)) {
    return { hue: 0, sat: 0, lum: 0 };
  }
  return {
    hue: parseClampedInt(
      raw,
      'hue',
      0,
      RECIPE_LIMITS.wheelHue.min,
      RECIPE_LIMITS.wheelHue.max,
      `color_grading.${name}`,
      warnings
    ),
    sat: parseClampedInt(
      raw,
      'sat',
      0,
      RECIPE_LIMITS.wheelSat.min,
      RECIPE_LIMITS.wheelSat.max,
      `color_grading.${name}`,
      warnings
    ),
    lum: parseClampedInt(
      raw,
      'lum',
      0,
      RECIPE_LIMITS.wheelLum.min,
      RECIPE_LIMITS.wheelLum.max,
      `color_grading.${name}`,
      warnings
    ),
  };
}

function parseColorGrading(raw: unknown, warnings: string[]): ColorGradingSettings {
  const obj: UnknownRecord = isRecord(raw) ? raw : {};
  return {
    shadows: parseColorWheel(obj['shadows'], 'shadows', warnings),
    midtones: parseColorWheel(obj['midtones'], 'midtones', warnings),
    highlights: parseColorWheel(obj['highlights'], 'highlights', warnings),
    blending: parseClampedInt(
      obj,
      'blending',
      50,
      RECIPE_LIMITS.blending.min,
      RECIPE_LIMITS.blending.max,
      'color_grading',
      warnings
    ),
    balance: parseClampedInt(
      obj,
      'balance',
      0,
      RECIPE_LIMITS.balance.min,
      RECIPE_LIMITS.balance.max,
      'color_grading',
      warnings
    ),
  };
}

function parseGrain(raw: unknown, warnings: string[]): GrainSettings {
  const obj: UnknownRecord = isRecord(raw) ? raw : {};
  return {
    amount: parseClampedInt(
      obj,
      'amount',
      0,
      RECIPE_LIMITS.grain.min,
      RECIPE_LIMITS.grain.max,
      'grain',
      warnings
    ),
    size: parseClampedInt(
      obj,
      'size',
      25,
      RECIPE_LIMITS.grain.min,
      RECIPE_LIMITS.grain.max,
      'grain',
      warnings
    ),
    roughness: parseClampedInt(
      obj,
      'roughness',
      50,
      RECIPE_LIMITS.grain.min,
      RECIPE_LIMITS.grain.max,
      'grain',
      warnings
    ),
  };
}

function parseMasksHint(raw: unknown, warnings: string[]): MasksHint {
  const obj: UnknownRecord = isRecord(raw) ? raw : {};
  let enabled = true;
  const rawEnabled = obj['enabled'];
  if (typeof rawEnabled === 'boolean') {
    enabled = rawEnabled;
  } else if (typeof rawEnabled === 'string') {
    const low = rawEnabled.trim().toLowerCase();
    if (low === 'false' || low === '0') {
      enabled = false;
    } else if (low === 'true' || low === '1') {
      enabled = true;
    } else {
      warnings.push(`"masks_hint.enabled" inválido (${rawEnabled}); se activó por defecto (true).`);
    }
  } else if (rawEnabled !== undefined && rawEnabled !== null) {
    warnings.push('"masks_hint.enabled" no es booleano; se activó por defecto (true).');
  }

  return {
    enabled,
    subject_exposure: parseClampedFloat(
      obj,
      'subject_exposure',
      0,
      RECIPE_LIMITS.maskExposure.min,
      RECIPE_LIMITS.maskExposure.max,
      2,
      'masks_hint',
      warnings
    ),
    subject_texture: parseClampedInt(
      obj,
      'subject_texture',
      0,
      RECIPE_LIMITS.maskSlider.min,
      RECIPE_LIMITS.maskSlider.max,
      'masks_hint',
      warnings
    ),
    subject_clarity: parseClampedInt(
      obj,
      'subject_clarity',
      0,
      RECIPE_LIMITS.maskSlider.min,
      RECIPE_LIMITS.maskSlider.max,
      'masks_hint',
      warnings
    ),
    background_exposure: parseClampedFloat(
      obj,
      'background_exposure',
      0,
      RECIPE_LIMITS.maskExposure.min,
      RECIPE_LIMITS.maskExposure.max,
      2,
      'masks_hint',
      warnings
    ),
    background_texture: parseClampedInt(
      obj,
      'background_texture',
      0,
      RECIPE_LIMITS.maskSlider.min,
      RECIPE_LIMITS.maskSlider.max,
      'masks_hint',
      warnings
    ),
    background_clarity: parseClampedInt(
      obj,
      'background_clarity',
      0,
      RECIPE_LIMITS.maskSlider.min,
      RECIPE_LIMITS.maskSlider.max,
      'masks_hint',
      warnings
    ),
  };
}

function parseBasic(raw: unknown, warnings: string[]): BasicSettings {
  const obj: UnknownRecord = isRecord(raw) ? raw : {};
  if (!isRecord(raw)) {
    warnings.push('Falta sección "basic"; se completó con valores neutros (0).');
  }

  return {
    exposure: parseClampedFloat(
      obj,
      'exposure',
      0,
      RECIPE_LIMITS.exposure.min,
      RECIPE_LIMITS.exposure.max,
      2,
      'basic',
      warnings
    ),
    temp_delta: parseClampedInt(
      obj,
      'temp_delta',
      0,
      RECIPE_LIMITS.slider.min,
      RECIPE_LIMITS.slider.max,
      'basic',
      warnings
    ),
    tint_delta: parseClampedInt(
      obj,
      'tint_delta',
      0,
      RECIPE_LIMITS.slider.min,
      RECIPE_LIMITS.slider.max,
      'basic',
      warnings
    ),
    contrast: parseClampedInt(
      obj,
      'contrast',
      0,
      RECIPE_LIMITS.slider.min,
      RECIPE_LIMITS.slider.max,
      'basic',
      warnings
    ),
    highlights: parseClampedInt(
      obj,
      'highlights',
      0,
      RECIPE_LIMITS.slider.min,
      RECIPE_LIMITS.slider.max,
      'basic',
      warnings
    ),
    shadows: parseClampedInt(
      obj,
      'shadows',
      0,
      RECIPE_LIMITS.slider.min,
      RECIPE_LIMITS.slider.max,
      'basic',
      warnings
    ),
    whites: parseClampedInt(
      obj,
      'whites',
      0,
      RECIPE_LIMITS.slider.min,
      RECIPE_LIMITS.slider.max,
      'basic',
      warnings
    ),
    blacks: parseClampedInt(
      obj,
      'blacks',
      0,
      RECIPE_LIMITS.slider.min,
      RECIPE_LIMITS.slider.max,
      'basic',
      warnings
    ),
    texture: parseClampedInt(
      obj,
      'texture',
      0,
      RECIPE_LIMITS.slider.min,
      RECIPE_LIMITS.slider.max,
      'basic',
      warnings
    ),
    clarity: parseClampedInt(
      obj,
      'clarity',
      0,
      RECIPE_LIMITS.slider.min,
      RECIPE_LIMITS.slider.max,
      'basic',
      warnings
    ),
    dehaze: parseClampedInt(
      obj,
      'dehaze',
      0,
      RECIPE_LIMITS.slider.min,
      RECIPE_LIMITS.slider.max,
      'basic',
      warnings
    ),
    vibrance: parseClampedInt(
      obj,
      'vibrance',
      0,
      RECIPE_LIMITS.slider.min,
      RECIPE_LIMITS.slider.max,
      'basic',
      warnings
    ),
    saturation: parseClampedInt(
      obj,
      'saturation',
      0,
      RECIPE_LIMITS.slider.min,
      RECIPE_LIMITS.slider.max,
      'basic',
      warnings
    ),
  };
}

function parseStringField(
  raw: unknown,
  fallback: string,
  maxLen: number,
  fieldName: string,
  warnings: string[],
  warnIfMissing: boolean
): string {
  if (typeof raw !== 'string') {
    if (warnIfMissing) {
      warnings.push(`Falta "${fieldName}"; se asignó "${fallback}".`);
    }
    return fallback;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    if (warnIfMissing) {
      warnings.push(`"${fieldName}" vacío; se asignó "${fallback}".`);
    }
    return fallback;
  }
  if (trimmed.length > maxLen) {
    warnings.push(`"${fieldName}" excedió ${maxLen} caracteres y fue recortado.`);
    return trimmed.slice(0, maxLen).trim();
  }
  return trimmed;
}

function parseTags(raw: unknown, warnings: string[]): string[] {
  if (raw === undefined || raw === null) {
    return [];
  }
  const source = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : null;
  if (!source) {
    warnings.push('"tags" inválido; se dejó vacío.');
    return [];
  }
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of source) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim().slice(0, RECIPE_LIMITS.tagMaxLen);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(cleaned);
    }
    if (result.length >= RECIPE_LIMITS.tagsMaxCount) {
      if (source.length > RECIPE_LIMITS.tagsMaxCount) {
        warnings.push(`"tags" se limitó a ${RECIPE_LIMITS.tagsMaxCount} etiquetas.`);
      }
      break;
    }
  }
  return result;
}

function parseManualExtras(raw: unknown, warnings: string[]): string[] | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  let items: unknown[];
  if (Array.isArray(raw)) {
    items = raw;
  } else if (typeof raw === 'string') {
    items = [raw];
    warnings.push('"manual_extras" llegó como texto único; se convirtió en lista.');
  } else {
    warnings.push('"manual_extras" tiene un formato inválido y fue omitido.');
    return undefined;
  }

  const cleaned: string[] = [];
  for (const item of items) {
    if (typeof item !== 'string') continue;
    let text = item.trim();
    if (!text) continue;
    if (text.length > RECIPE_LIMITS.manualExtraMaxLen) {
      text = text.slice(0, RECIPE_LIMITS.manualExtraMaxLen).trim();
      warnings.push(`Un ítem de "manual_extras" excedió ${RECIPE_LIMITS.manualExtraMaxLen} caracteres y fue recortado.`);
    }
    cleaned.push(text);
    if (cleaned.length >= RECIPE_LIMITS.manualExtrasMaxCount) {
      if (items.length > RECIPE_LIMITS.manualExtrasMaxCount) {
        warnings.push(`"manual_extras" se limitó a ${RECIPE_LIMITS.manualExtrasMaxCount} sugerencias.`);
      }
      break;
    }
  }

  return cleaned.length > 0 ? cleaned : undefined;
}

function parseStructuredExtras(raw: unknown, warnings: string[]): ExtrasSettings {
  const extras: ExtrasSettings = {};
  if (!isRecord(raw)) {
    return extras;
  }

  const rawVig = raw['vignette'];
  if (isRecord(rawVig)) {
    const amount = parseClampedInt(rawVig, 'amount', 0, -100, 100, 'extras.vignette', warnings);
    const styleNum = parseClampedInt(rawVig, 'style', 1, 1, 3, 'extras.vignette', warnings);
    if (amount !== 0) {
      extras.vignette = {
        amount,
        midpoint: parseClampedInt(rawVig, 'midpoint', 50, 0, 100, 'extras.vignette', warnings),
        feather: parseClampedInt(rawVig, 'feather', 50, 0, 100, 'extras.vignette', warnings),
        roundness: parseClampedInt(rawVig, 'roundness', 0, -100, 100, 'extras.vignette', warnings),
        style: (styleNum === 2 ? 2 : styleNum === 3 ? 3 : 1) as 1 | 2 | 3,
        highlights: parseClampedInt(rawVig, 'highlights', 0, 0, 100, 'extras.vignette', warnings),
      };
    }
  }

  const rawBlur = raw['lens_blur'];
  if (isRecord(rawBlur)) {
    const amount = parseClampedInt(rawBlur, 'amount', 0, 0, 100, 'extras.lens_blur', warnings);
    const enabled =
      typeof rawBlur['enabled'] === 'boolean' ? rawBlur['enabled'] : amount > 0;
    if (enabled && amount > 0) {
      extras.lens_blur = {
        enabled: true,
        amount,
        bokeh_shape: parseClampedInt(rawBlur, 'bokeh_shape', 0, 0, 4, 'extras.lens_blur', warnings),
        boost: parseClampedInt(rawBlur, 'boost', 50, 0, 100, 'extras.lens_blur', warnings),
      };
    }
  }

  const rawDetail = raw['detail'];
  if (isRecord(rawDetail)) {
    const detail: DetailSettings = {
      sharpness: parseClampedInt(rawDetail, 'sharpness', 0, 0, 150, 'extras.detail', warnings),
      sharpen_radius: parseClampedFloat(rawDetail, 'sharpen_radius', 1.0, 0.5, 3.0, 1, 'extras.detail', warnings),
      sharpen_detail: parseClampedInt(rawDetail, 'sharpen_detail', 25, 0, 100, 'extras.detail', warnings),
      sharpen_masking: parseClampedInt(rawDetail, 'sharpen_masking', 0, 0, 100, 'extras.detail', warnings),
      noise_luminance: parseClampedInt(rawDetail, 'noise_luminance', 0, 0, 100, 'extras.detail', warnings),
      noise_color: parseClampedInt(rawDetail, 'noise_color', 0, 0, 100, 'extras.detail', warnings),
    };
    if (
      detail.sharpness > 0 ||
      detail.noise_luminance > 0 ||
      detail.noise_color > 0
    ) {
      extras.detail = detail;
    }
  }

  const rawCal = raw['calibration'];
  if (isRecord(rawCal)) {
    const cal: CalibrationSettings = {
      shadow_tint: parseClampedInt(rawCal, 'shadow_tint', 0, -100, 100, 'extras.calibration', warnings),
      red_hue: parseClampedInt(rawCal, 'red_hue', 0, -100, 100, 'extras.calibration', warnings),
      red_sat: parseClampedInt(rawCal, 'red_sat', 0, -100, 100, 'extras.calibration', warnings),
      green_hue: parseClampedInt(rawCal, 'green_hue', 0, -100, 100, 'extras.calibration', warnings),
      green_sat: parseClampedInt(rawCal, 'green_sat', 0, -100, 100, 'extras.calibration', warnings),
      blue_hue: parseClampedInt(rawCal, 'blue_hue', 0, -100, 100, 'extras.calibration', warnings),
      blue_sat: parseClampedInt(rawCal, 'blue_sat', 0, -100, 100, 'extras.calibration', warnings),
    };
    if (Object.values(cal).some((v) => v !== 0)) {
      extras.calibration = cal;
    }
  }

  return extras;
}

function extractNumberAfter(text: string, pattern: RegExp): number | null {
  const m = text.match(pattern);
  if (!m || !m[1]) return null;
  const val = Number(m[1].replace(',', '.'));
  return Number.isFinite(val) ? val : null;
}

function extractExtrasFromManualItems(
  items: string[] | undefined,
  existing: ExtrasSettings
): { extras: ExtrasSettings | undefined; remainingManual: string[] | undefined } {
  const merged: ExtrasSettings = {
    ...(existing.vignette ? { vignette: { ...existing.vignette } } : {}),
    ...(existing.lens_blur ? { lens_blur: { ...existing.lens_blur } } : {}),
    ...(existing.detail ? { detail: { ...existing.detail } } : {}),
    ...(existing.calibration ? { calibration: { ...existing.calibration } } : {}),
  };

  if (!items || items.length === 0) {
    return {
      extras: Object.keys(merged).length > 0 ? merged : undefined,
      remainingManual: undefined,
    };
  }

  const remaining: string[] = [];

  for (const item of items) {
    const lower = item.toLowerCase();

    // 1. Viñeta posterior al recorte -> crs:PostCropVignette*
    if (/viñet|vinet|vignet/.test(lower)) {
      const amount =
        extractNumberAfter(item, /(?:cantidad|amount|viñeta[^:\d+-]*|vignette[^:\d+-]*)[:\s]+([+-]?\d+)/i) ??
        extractNumberAfter(item, /([+-]\d+)/);
      if (amount !== null && amount !== 0) {
        if (!merged.vignette) {
          const midpoint = extractNumberAfter(item, /(?:punto\s*medio|midpoint|medio)[:\s]+(\d+)/i);
          const feather = extractNumberAfter(item, /(?:desvanecer|calado|feather|suavidad)[:\s]+(\d+)/i);
          const roundness = extractNumberAfter(item, /(?:redondez|roundness)[:\s]+([+-]?\d+)/i);
          const highlights = extractNumberAfter(item, /(?:iluminaciones|altas\s*luces|highlights?)[:\s]+(\d+)/i);
          const vig: VignetteSettings = {
            amount: clampInt(amount, -100, 100),
            midpoint: midpoint !== null ? clampInt(midpoint, 0, 100) : 50,
            feather: feather !== null ? clampInt(feather, 0, 100) : 50,
            roundness: roundness !== null ? clampInt(roundness, -100, 100) : 0,
            style: 1,
            highlights: highlights !== null ? clampInt(highlights, 0, 100) : 0,
          };
          merged.vignette = vig;
        }
        continue;
      }
    }

    // 2. Desenfoque de lente / Lens Blur -> <crs:LensBlur>
    if (/desenfoque\s*de\s*lente|lens\s*blur|bokeh/.test(lower)) {
      const amount =
        extractNumberAfter(item, /(?:cantidad|amount|blur)[:\s]+(\d+)/i) ??
        extractNumberAfter(item, /:\s*(\d+)/);
      if (amount !== null && amount > 0) {
        if (!merged.lens_blur) {
          let bokehShape = 0;
          if (/burbuja|bubble/.test(lower)) bokehShape = 1;
          else if (/5\s*hojas|5-?blade|pentag/.test(lower)) bokehShape = 2;
          else if (/anillo|ring|donut/.test(lower)) bokehShape = 3;
          else if (/ojo\s*de\s*gato|cat[\s-]*eye/.test(lower)) bokehShape = 4;

          const boost = extractNumberAfter(item, /(?:boost|realce|brillo)[:\s]+(\d+)/i);
          const lb: LensBlurSettings = {
            enabled: true,
            amount: clampInt(amount, 0, 100),
            bokeh_shape: bokehShape,
            boost: boost !== null ? clampInt(boost, 0, 100) : 50,
          };
          merged.lens_blur = lb;
        }
        continue;
      }
    }

    // 3. Enfoque / Nitidez -> crs:Sharpness, SharpenRadius, SharpenDetail, SharpenEdgeMasking
    if (/enfoque|nitidez|sharpness|sharpen/.test(lower) && !/filtro|radial|pincel|m[aá]scara\s+en/.test(lower)) {
      const sharpness =
        extractNumberAfter(item, /(?:enfoque|nitidez|sharpness|cantidad)[:\s]+(\d+)/i) ??
        extractNumberAfter(item, /:\s*(\d+)/);
      if (sharpness !== null) {
        const radius = extractNumberAfter(item, /(?:radio|radius)[:\s]+(\d+(?:[.,]\d+)?)/i);
        const detail = extractNumberAfter(item, /(?:detalle|detail)[:\s]+(\d+)/i);
        const masking = extractNumberAfter(item, /(?:m[aá]scara|enmascarar|masking)[:\s]+(\d+)/i);
        const prev = merged.detail ?? {
          sharpness: 0,
          sharpen_radius: 1.0,
          sharpen_detail: 25,
          sharpen_masking: 0,
          noise_luminance: 0,
          noise_color: 0,
        };
        merged.detail = {
          ...prev,
          sharpness: clampInt(sharpness, 0, 150),
          sharpen_radius: radius !== null ? roundFloat(clamp(radius, 0.5, 3.0), 1) : prev.sharpen_radius,
          sharpen_detail: detail !== null ? clampInt(detail, 0, 100) : prev.sharpen_detail,
          sharpen_masking: masking !== null ? clampInt(masking, 0, 100) : prev.sharpen_masking,
        };
        continue;
      }
    }

    // 4. Reducción de ruido -> crs:LuminanceSmoothing, crs:ColorNoiseReduction
    if (/reducci[oó]n\s*de\s*ruido|noise\s*reduction|ruido/.test(lower) && !/grano|grain/.test(lower)) {
      const lum = extractNumberAfter(item, /(?:luminancia|luminance)[:\s]+(\d+)/i);
      const col = extractNumberAfter(item, /(?:color|croma)[:\s]+(\d+)/i);
      if (lum !== null || col !== null) {
        const prev = merged.detail ?? {
          sharpness: 0,
          sharpen_radius: 1.0,
          sharpen_detail: 25,
          sharpen_masking: 0,
          noise_luminance: 0,
          noise_color: 0,
        };
        merged.detail = {
          ...prev,
          noise_luminance: lum !== null ? clampInt(lum, 0, 100) : prev.noise_luminance,
          noise_color: col !== null ? clampInt(col, 0, 100) : prev.noise_color,
        };
        continue;
      }
    }

    remaining.push(item);
  }

  return {
    extras: Object.keys(merged).length > 0 ? merged : undefined,
    remainingManual: remaining.length > 0 ? remaining : undefined,
  };
}

const BOKEH_SHAPE_NAMES = ['Circular', 'Burbuja', '5 hojas', 'Anillo', 'Ojo de gato'] as const;

export function describeCompiledExtras(extras: ExtrasSettings | undefined): string[] {
  if (!extras) return [];
  const items: string[] = [];

  if (extras.vignette && extras.vignette.amount !== 0) {
    const v = extras.vignette;
    const sign = v.amount > 0 ? `+${v.amount}` : `${v.amount}`;
    items.push(`Viñeta ${sign} (Medio ${v.midpoint} · Desvanecer ${v.feather})`);
  }

  if (extras.lens_blur && extras.lens_blur.enabled && extras.lens_blur.amount > 0) {
    const lb = extras.lens_blur;
    const shape = BOKEH_SHAPE_NAMES[lb.bokeh_shape] ?? 'Circular';
    items.push(`Desenfoque de lente IA ${lb.amount} (${shape})`);
  }

  if (extras.detail) {
    const d = extras.detail;
    const parts: string[] = [];
    if (d.sharpness > 0) parts.push(`Enfoque ${d.sharpness} (R ${d.sharpen_radius.toFixed(1)})`);
    if (d.noise_luminance > 0) parts.push(`Ruido Lum ${d.noise_luminance}`);
    if (d.noise_color > 0) parts.push(`Ruido Color ${d.noise_color}`);
    if (parts.length > 0) items.push(parts.join(' · '));
  }

  if (extras.calibration && Object.values(extras.calibration).some((v) => v !== 0)) {
    items.push('Calibración de cámara (primarios RGB)');
  }

  return items;
}

export function parseGeminiJson(rawText: string): ParseGeminiResult {
  const warnings: string[] = [];
  const trimmed = rawText.replace(INVISIBLE_BOUNDARY_RE, '');
  if (!trimmed) {
    throw new Error('El texto pegado está vacío. Pega una respuesta JSON de Gemini.');
  }

  let extracted = tryExtractAndParse(trimmed);
  if (!extracted && (SMART_DOUBLE_QUOTES_RE.test(trimmed) || SMART_SINGLE_QUOTES_RE.test(trimmed))) {
    SMART_DOUBLE_QUOTES_RE.lastIndex = 0;
    SMART_SINGLE_QUOTES_RE.lastIndex = 0;
    const normalized = trimmed
      .replace(SMART_DOUBLE_QUOTES_RE, '"')
      .replace(SMART_SINGLE_QUOTES_RE, "'");
    extracted = tryExtractAndParse(normalized);
    if (extracted) {
      warnings.push('Se normalizaron comillas tipográficas en el JSON.');
    }
  }

  if (!extracted) {
    throw new Error('No se encontró un objeto JSON válido en la respuesta pegada.');
  }

  warnings.push(...extracted.notes);
  const data = extracted.parsed;

  const recipe: StyleRecipe = {
    name: parseStringField(data['name'], 'Preset sin título', RECIPE_LIMITS.nameMax, 'name', warnings, true),
    category: parseStringField(
      data['category'],
      'General',
      RECIPE_LIMITS.categoryMax,
      'category',
      warnings,
      false
    ),
    description: parseStringField(
      data['description'],
      '',
      RECIPE_LIMITS.descriptionMax,
      'description',
      warnings,
      false
    ),
    tags: parseTags(data['tags'], warnings),
    basic: parseBasic(data['basic'], warnings),
    tone_curve_rgb: parseToneCurve(data['tone_curve_rgb'], warnings),
    hsl: parseHsl(data['hsl'], warnings),
    color_grading: parseColorGrading(data['color_grading'], warnings),
    grain: parseGrain(data['grain'], warnings),
    masks_hint: parseMasksHint(data['masks_hint'], warnings),
  };

  const structuredExtras = parseStructuredExtras(data['extras'], warnings);
  const rawManualExtras = parseManualExtras(data['manual_extras'], warnings);
  const { extras: resolvedExtras, remainingManual } = extractExtrasFromManualItems(
    rawManualExtras,
    structuredExtras
  );

  if (resolvedExtras !== undefined) {
    recipe.extras = resolvedExtras;
  }
  if (remainingManual !== undefined) {
    recipe.manual_extras = remainingManual;
  }

  return { recipe, warnings };
}
