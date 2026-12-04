import { describe, expect, it } from 'vitest';
import { parseGeminiJson } from '../src/core/parser';
import { HSL_CHANNEL_NAMES } from '../src/core/schema';

describe('parseGeminiJson (parser tolerante + clamping)', () => {
  it('extrae JSON válido envuelto en texto conversacional y bloque fenced ```json', () => {
    const raw = `
¡Claro! Aquí tienes el preset optimizado para tu retrato editorial:

\`\`\`json
{
  "name": "Editorial Skin Warm",
  "category": "Retrato",
  "description": "Piel limpia y fondo ligeramente frío.",
  "tags": ["retrato", "editorial"],
  "basic": {
    "exposure": 0.25,
    "temp_delta": 6,
    "tint_delta": -2,
    "contrast": 10,
    "highlights": -20,
    "shadows": 15,
    "whites": -5,
    "blacks": -8,
    "texture": 4,
    "clarity": -4,
    "dehaze": 5,
    "vibrance": 10,
    "saturation": -4
  },
  "tone_curve_rgb": [[0, 0], [64, 58], [128, 132], [255, 255]],
  "hsl": {
    "orange": { "hue": 2, "sat": -6, "lum": 6 },
    "blue": { "hue": -5, "sat": -10, "lum": -4 }
  },
  "color_grading": {
    "shadows": { "hue": 210, "sat": 10, "lum": -2 },
    "midtones": { "hue": 35, "sat": 4, "lum": 1 },
    "highlights": { "hue": 45, "sat": 6, "lum": 0 },
    "blending": 65,
    "balance": -5
  },
  "grain": { "amount": 12, "size": 25, "roughness": 50 },
  "masks_hint": {
    "enabled": true,
    "subject_exposure": 0.15,
    "subject_texture": -5,
    "subject_clarity": 5,
    "background_exposure": -0.20,
    "background_texture": -5,
    "background_clarity": -10
  },
  "manual_extras": [
    "Viñeta: -14",
    "Desenfoque de lente: 25"
  ]
}
\`\`\`

Espero que te funcione genial en Lightroom Mobile.
`;

    const { recipe, warnings } = parseGeminiJson(raw);

    expect(recipe.name).toBe('Editorial Skin Warm');
    expect(recipe.category).toBe('Retrato');
    expect(recipe.basic.exposure).toBe(0.25);
    expect(recipe.basic.temp_delta).toBe(6);
    expect(recipe.hsl.orange).toEqual({ hue: 2, sat: -6, lum: 6 });
    expect(recipe.hsl.blue).toEqual({ hue: -5, sat: -10, lum: -4 });
    // Completa los 8 canales HSL aunque Gemini omita los neutros
    for (const ch of HSL_CHANNEL_NAMES) {
      expect(recipe.hsl[ch]).toBeDefined();
    }
    expect(recipe.hsl.green).toEqual({ hue: 0, sat: 0, lum: 0 });
    expect(recipe.masks_hint.enabled).toBe(true);
    expect(recipe.masks_hint.subject_exposure).toBe(0.15);
    expect(recipe.extras?.vignette?.amount).toBe(-14);
    expect(recipe.extras?.lens_blur?.amount).toBe(25);
    expect(recipe.manual_extras).toBeUndefined();
    expect(Array.isArray(warnings)).toBe(true);
  });

  it('tolera comillas tipográficas, trailing commas, BOM y texto libre sin code fences', () => {
    const dirty = `\uFEFFAquí va tu receta lista para pegar:
    {
      “name”: “Cine Nocturno”,
      “category”: “Cine”,
      “tags”: [“noche”, “neon”, ],
      “basic”: {
        “exposure”: “+0.35”,
        “contrast”: 18,
      },
      “manual_extras”: [“Filtro radial en rostro +0.15 EV”, ],
    }
    Nota final: ajusta la viñeta a gusto.`;

    const { recipe, warnings } = parseGeminiJson(dirty);

    expect(recipe.name).toBe('Cine Nocturno');
    expect(recipe.category).toBe('Cine');
    expect(recipe.tags).toEqual(['noche', 'neon']);
    expect(recipe.basic.exposure).toBe(0.35);
    expect(recipe.basic.contrast).toBe(18);
    expect(recipe.basic.shadows).toBe(0);
    expect(recipe.tone_curve_rgb).toEqual([
      [0, 0],
      [255, 255],
    ]);
    expect(recipe.masks_hint.enabled).toBe(true);
    expect(recipe.manual_extras).toEqual(['Filtro radial en rostro +0.15 EV']);
    expect(warnings.length).toBeGreaterThan(0);
  });

  it('aplica clamping estricto a rangos fuera de límite y reporta warnings explícitos', () => {
    const outOfRange = JSON.stringify({
      name: 'Extremo',
      basic: {
        exposure: 6.5,
        temp_delta: 250,
        tint_delta: -180,
        contrast: 150,
        saturation: -140,
      },
      tone_curve_rgb: [
        [255, 300],
        [128, 140],
        [128, 150],
        [-10, -20],
        [30, 25],
        [60, 55],
        [90, 95],
        [160, 170],
        [200, 210],
        [230, 240],
      ],
      hsl: {
        orange: { hue: 190, sat: 145, lum: -200 },
      },
      color_grading: {
        shadows: { hue: 420, sat: 130, lum: -150 },
        blending: 140,
        balance: -150,
      },
      grain: { amount: 200, size: -10, roughness: 999 },
      masks_hint: {
        enabled: true,
        subject_exposure: 3.5,
        subject_texture: -180,
        background_exposure: -4.0,
        background_clarity: 150,
      },
      manual_extras: 'Viñeta suave -10',
    });

    const { recipe, warnings } = parseGeminiJson(outOfRange);

    expect(recipe.basic.exposure).toBe(4.0);
    expect(recipe.basic.temp_delta).toBe(100);
    expect(recipe.basic.tint_delta).toBe(-100);
    expect(recipe.basic.contrast).toBe(100);
    expect(recipe.basic.saturation).toBe(-100);

    expect(recipe.tone_curve_rgb.length).toBeLessThanOrEqual(8);
    expect(recipe.tone_curve_rgb.length).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < recipe.tone_curve_rgb.length; i++) {
      const [x, y] = recipe.tone_curve_rgb[i]!;
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(255);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(255);
      if (i > 0) {
        expect(x).toBeGreaterThan(recipe.tone_curve_rgb[i - 1]![0]);
      }
    }

    expect(recipe.hsl.orange).toEqual({ hue: 100, sat: 100, lum: -100 });
    expect(recipe.color_grading.shadows).toEqual({ hue: 360, sat: 100, lum: -100 });
    expect(recipe.color_grading.blending).toBe(100);
    expect(recipe.color_grading.balance).toBe(-100);
    expect(recipe.grain).toEqual({ amount: 100, size: 0, roughness: 100 });
    expect(recipe.masks_hint.subject_exposure).toBe(2.0);
    expect(recipe.masks_hint.subject_texture).toBe(-100);
    expect(recipe.masks_hint.background_exposure).toBe(-2.0);
    expect(recipe.masks_hint.background_clarity).toBe(100);
    expect(recipe.extras?.vignette?.amount).toBe(-10);
    expect(recipe.manual_extras).toBeUndefined();
    expect(warnings.length).toBeGreaterThanOrEqual(8);
  });

  it('lanza error claro cuando el texto no contiene ningún objeto JSON', () => {
    expect(() => parseGeminiJson('Hola, no hay JSON aquí.')).toThrow(/JSON/i);
    expect(() => parseGeminiJson('   ')).toThrow(/vacío|JSON/i);
  });

  it('extrae automáticamente viñeta, desenfoque de lente, enfoque y ruido desde manual_extras hacia recipe.extras', () => {
    const raw = JSON.stringify({
      name: 'Retrato Con Extras',
      manual_extras: [
        'Viñeta posterior al recorte: -14 (Punto medio 45, Desvanecer 70)',
        'Desenfoque de lente (Lens Blur): Cantidad 28, Bokeh burbuja',
        'Enfoque: 45, Radio 1.2, Detalle 30, Máscara 60',
        'Reducción de ruido: Luminancia 20, Color 25',
        'Filtro radial suave sobre ojos: Exposición +0.15 EV',
      ],
    });

    const { recipe } = parseGeminiJson(raw);

    expect(recipe.extras?.vignette).toEqual({
      amount: -14,
      midpoint: 45,
      feather: 70,
      roundness: 0,
      style: 1,
      highlights: 0,
    });
    expect(recipe.extras?.lens_blur).toEqual({
      enabled: true,
      amount: 28,
      bokeh_shape: 1,
      boost: 50,
    });
    expect(recipe.extras?.detail).toEqual({
      sharpness: 45,
      sharpen_radius: 1.2,
      sharpen_detail: 30,
      sharpen_masking: 60,
      noise_luminance: 20,
      noise_color: 25,
    });
    // Solo el filtro radial dependiente de coordenadas permanece como pendiente manual
    expect(recipe.manual_extras).toEqual(['Filtro radial suave sobre ojos: Exposición +0.15 EV']);
  });
});
