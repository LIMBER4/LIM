import { clamp, roundFloat } from './schema';

export type TemperatureLabel = 'muy_fria' | 'fria' | 'neutra' | 'calida' | 'muy_calida';

export interface DominantColor {
  name: string;
  hue: number;
  sat: number;
  val: number;
  percent: number;
}

export interface PhotometryReport {
  width: number;
  height: number;
  pixelCount: number;
  meanLuminance: number;
  meanLuminancePct: number;
  shadowsPct: number;
  highlightsPct: number;
  temperatureBias: number;
  estimatedKelvin: number;
  temperatureLabel: TemperatureLabel;
  dominantColors: DominantColor[];
  hasSkinTones: boolean;
  skinTonesPct: number;
}

export interface MasterPromptOptions {
  photometry?: PhotometryReport;
  targetMood?: string;
  hasReferenceImage?: boolean;
}

interface ColorBin {
  count: number;
  sinSum: number;
  cosSum: number;
  satSum: number;
  valSum: number;
  isAchromatic: boolean;
}

const HUE_BIN_NAMES: readonly string[] = [
  'Rojo',
  'Naranja/Piel',
  'Amarillo',
  'Lima',
  'Verde',
  'Verde agua',
  'Cian',
  'Azul cielo',
  'Azul',
  'Índigo',
  'Púrpura',
  'Magenta',
];

const TEMPERATURE_TEXT: Record<TemperatureLabel, string> = {
  muy_fria: 'Muy fría',
  fria: 'Fría',
  neutra: 'Neutra',
  calida: 'Cálida',
  muy_calida: 'Muy cálida',
};

function classifyTemperature(bias: number): { kelvin: number; label: TemperatureLabel } {
  const kelvin = Math.round(clamp(5500 + bias * 3500, 2500, 10000));
  let label: TemperatureLabel = 'neutra';
  if (bias <= -0.22) label = 'muy_fria';
  else if (bias <= -0.07) label = 'fria';
  else if (bias >= 0.22) label = 'muy_calida';
  else if (bias >= 0.07) label = 'calida';
  return { kelvin, label };
}

function achromaticName(meanValPct: number): string {
  if (meanValPct < 22) return 'Negro/Sombras';
  if (meanValPct > 82) return 'Blanco/Altas luces';
  return 'Gris neutro';
}

export function analyzeImagePixels(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): PhotometryReport {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`Dimensiones de imagen inválidas: ${width}x${height}`);
  }
  const totalPixels = width * height;
  const requiredBytes = totalPixels * 4;
  if (rgba.length < requiredBytes) {
    throw new Error(
      `Buffer RGBA insuficiente: se esperaban al menos ${requiredBytes} bytes, recibidos ${rgba.length}.`
    );
  }

  let visibleCount = 0;
  let lumSum = 0;
  let shadowCount = 0;
  let highlightCount = 0;
  let tempBiasSum = 0;
  let tempSampleCount = 0;
  let fallbackTempSum = 0;
  let skinCount = 0;

  const bins: ColorBin[] = Array.from({ length: 13 }, (_, idx) => ({
    count: 0,
    sinSum: 0,
    cosSum: 0,
    satSum: 0,
    valSum: 0,
    isAchromatic: idx === 12,
  }));

  for (let i = 0; i < totalPixels; i++) {
    const o = i * 4;
    const a = rgba[o + 3]!;
    if (a === 0) continue;

    visibleCount++;
    const r = rgba[o]! / 255.0;
    const g = rgba[o + 1]! / 255.0;
    const b = rgba[o + 2]! / 255.0;

    // Luminancia Rec.709
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    lumSum += y;
    if (y < 0.05) shadowCount++;
    if (y > 0.98) highlightCount++;

    const rbDiff = r - b;
    fallbackTempSum += rbDiff;
    if (y >= 0.05 && y <= 0.95) {
      tempBiasSum += rbDiff;
      tempSampleCount++;
    }

    // RGB -> HSV
    const max = r > g ? (r > b ? r : b) : g > b ? g : b;
    const min = r < g ? (r < b ? r : b) : g < b ? g : b;
    const d = max - min;
    const s = max > 1e-7 ? d / max : 0;
    const v = max;

    let h = 0;
    if (d > 1e-7) {
      if (max === r) {
        h = ((g - b) / d) % 6;
      } else if (max === g) {
        h = (b - r) / d + 2;
      } else {
        h = (r - g) / d + 4;
      }
      h *= 60;
      if (h < 0) h += 360;
    }

    // Detección orientativa de tonos piel (15°–32° HSV)
    if (h >= 15 && h <= 32 && s >= 0.15 && s <= 0.75 && v >= 0.2 && v <= 0.95) {
      skinCount++;
    }

    if (s >= 0.12 && v >= 0.08) {
      const binIdx = Math.min(11, Math.floor(h / 30));
      const bin = bins[binIdx]!;
      const rad = (h * Math.PI) / 180;
      bin.count++;
      bin.sinSum += Math.sin(rad);
      bin.cosSum += Math.cos(rad);
      bin.satSum += s;
      bin.valSum += v;
    } else {
      const neutralBin = bins[12]!;
      neutralBin.count++;
      neutralBin.satSum += s;
      neutralBin.valSum += v;
    }
  }

  const denom = visibleCount > 0 ? visibleCount : totalPixels;
  const meanLuminance = roundFloat(lumSum / denom, 4);
  const meanLuminancePct = roundFloat(meanLuminance * 100, 1);
  const shadowsPct = roundFloat((shadowCount / denom) * 100, 1);
  const highlightsPct = roundFloat((highlightCount / denom) * 100, 1);
  const skinTonesPct = roundFloat((skinCount / denom) * 100, 1);

  const rawBias =
    tempSampleCount > 0 ? tempBiasSum / tempSampleCount : fallbackTempSum / denom;
  const temperatureBias = roundFloat(clamp(rawBias, -1, 1), 3);
  const { kelvin: estimatedKelvin, label: temperatureLabel } = classifyTemperature(temperatureBias);

  const ranked = bins
    .map((bin, idx) => ({ bin, idx }))
    .filter(({ bin }) => bin.count > 0)
    .sort((a, b) => b.bin.count - a.bin.count);

  // Priorizar colores cromáticos si existen, rellenando hasta 3 con neutro si corresponde
  const chromatic = ranked.filter(({ bin }) => !bin.isAchromatic);
  const selected =
    chromatic.length >= 3
      ? chromatic.slice(0, 3)
      : [...chromatic, ...ranked.filter(({ bin }) => bin.isAchromatic)].slice(0, 3);

  const dominantColors: DominantColor[] = selected.map(({ bin, idx }) => {
    const percent = roundFloat((bin.count / denom) * 100, 1);
    const sat = Math.round((bin.satSum / bin.count) * 100);
    const val = Math.round((bin.valSum / bin.count) * 100);
    if (bin.isAchromatic) {
      return {
        name: achromaticName(val),
        hue: 0,
        sat,
        val,
        percent,
      };
    }
    let avgHue = (Math.atan2(bin.sinSum, bin.cosSum) * 180) / Math.PI;
    if (avgHue < 0) avgHue += 360;
    return {
      name: HUE_BIN_NAMES[idx] ?? 'Color',
      hue: Math.round(avgHue) % 360,
      sat,
      val,
      percent,
    };
  });

  return {
    width,
    height,
    pixelCount: denom,
    meanLuminance,
    meanLuminancePct,
    shadowsPct,
    highlightsPct,
    temperatureBias,
    estimatedKelvin,
    temperatureLabel,
    dominantColors,
    hasSkinTones: skinTonesPct >= 3.0,
    skinTonesPct,
  };
}

export function buildGeminiMasterPrompt(options: MasterPromptOptions = {}): string {
  const { photometry, targetMood, hasReferenceImage } = options;

  const sections: string[] = [
    'Actúa como colorista senior de Adobe Lightroom Mobile (ACR PV 15.4) y DaVinci Resolve.',
    'Responde ÚNICAMENTE con un bloque de JSON puro (sin explicaciones fuera del bloque) que siga exactamente el esquema `StyleRecipe` + `manual_extras`.',
  ];

  if (hasReferenceImage) {
    sections.push(
      'Contexto visual: te adjunto una imagen de referencia. Analiza su paleta, contraste, atmósfera y separación sujeto/fondo para diseñar un preset transferible sin copiar recortes ni sobreexposición.'
    );
  }

  if (targetMood && targetMood.trim()) {
    sections.push(`Estilo / mood objetivo: ${targetMood.trim()}.`);
  }

  if (photometry) {
    const colorsSummary = photometry.dominantColors
      .map((c) => `${c.name} (H:${c.hue}° S:${c.sat}% V:${c.val}%, ${c.percent.toFixed(1)}%)`)
      .join(', ');
    sections.push(
      [
        'Diagnóstico fotométrico local de la foto:',
        `- Luminancia media: ${photometry.meanLuminancePct.toFixed(1)}%`,
        `- Sombras profundas (<5%): ${photometry.shadowsPct.toFixed(1)}% | Altas luces (>98%): ${photometry.highlightsPct.toFixed(1)}%`,
        `- Temperatura estimada: ~${photometry.estimatedKelvin}K (${TEMPERATURE_TEXT[photometry.temperatureLabel]})`,
        `- Colores dominantes HSV: ${colorsSummary || 'Neutro'}`,
        `- Presencia de piel (15°–32°): ${photometry.hasSkinTones ? `Sí (${photometry.skinTonesPct.toFixed(1)}%)` : 'Baja/Nula'}`,
      ].join('\n')
    );
  }

  sections.push(
    [
      'Reglas técnicas obligatorias:',
      '- Proteger tonos de piel (15°–32°): mantener `hsl.orange.sat <= +15` y `hsl.orange.hue` dentro de `[-8, +8]` para no empastar rostros ni volver la piel naranja.',
      '- Evitar sobreexponer fondos o quemar altas luces: no combinar `basic.exposure > +0.60` con `shadows < -45` ni `blacks < -45`; mantener `tone_curve_rgb` estrictamente monótona (2..8 puntos `[x,y]` en `0..255`).',
      '- Balance de blancos relativo: deja `temp_delta: 0` y `tint_delta: 0` si no se requiere viraje global.',
      '- Máscaras IA (`masks_hint`): `subject_exposure >= 0` para no oscurecer al sujeto; separación sutil en `background_*` (EV en `-2.0..2.0`, texture/clarity en `-100..100`).',
      '- Incluye `extras` (`vignette`, `lens_blur`, `detail`) para ajustes que se compilan automáticamente dentro del `.xmp` de Lightroom Mobile, y reserva `manual_extras` solo para pasos dependientes de posición (ej. filtro radial en ojos o recorte).',
    ].join('\n')
  );

  sections.push(
    `Esquema JSON exacto requerido:
\`\`\`json
{
  "name": "Nombre del Preset",
  "category": "Retrato",
  "description": "Resumen breve del look",
  "tags": ["tag1", "tag2"],
  "basic": {
    "exposure": 0.15,
    "temp_delta": 0,
    "tint_delta": 0,
    "contrast": 10,
    "highlights": -18,
    "shadows": 14,
    "whites": -6,
    "blacks": -8,
    "texture": 4,
    "clarity": -4,
    "dehaze": 4,
    "vibrance": 8,
    "saturation": -4
  },
  "tone_curve_rgb": [[0, 0], [64, 58], [128, 132], [192, 198], [255, 255]],
  "hsl": {
    "red": { "hue": 0, "sat": 0, "lum": 0 },
    "orange": { "hue": 2, "sat": -6, "lum": 6 },
    "yellow": { "hue": -6, "sat": -10, "lum": 0 },
    "green": { "hue": 4, "sat": -12, "lum": -4 },
    "aqua": { "hue": 0, "sat": -5, "lum": 0 },
    "blue": { "hue": -4, "sat": -8, "lum": -4 },
    "purple": { "hue": 0, "sat": 0, "lum": 0 },
    "magenta": { "hue": 0, "sat": 0, "lum": 0 }
  },
  "color_grading": {
    "shadows": { "hue": 205, "sat": 8, "lum": -2 },
    "midtones": { "hue": 35, "sat": 4, "lum": 1 },
    "highlights": { "hue": 42, "sat": 6, "lum": 1 },
    "blending": 60,
    "balance": -5
  },
  "grain": { "amount": 10, "size": 25, "roughness": 50 },
  "masks_hint": {
    "enabled": true,
    "subject_exposure": 0.10,
    "subject_texture": -5,
    "subject_clarity": 5,
    "background_exposure": -0.15,
    "background_texture": -5,
    "background_clarity": -10
  },
  "extras": {
    "vignette": { "amount": -12, "midpoint": 45, "feather": 70, "roundness": 0, "style": 1, "highlights": 0 },
    "lens_blur": { "enabled": true, "amount": 25, "bokeh_shape": 0, "boost": 50 },
    "detail": { "sharpness": 35, "sharpen_radius": 1.2, "sharpen_detail": 25, "sharpen_masking": 50, "noise_luminance": 15, "noise_color": 20 }
  },
  "manual_extras": [
    "Filtro radial suave sobre ojos: Exposición +0.15 EV, Claridad +8"
  ]
}
\`\`\``
  );

  return sections.join('\n\n');
}
