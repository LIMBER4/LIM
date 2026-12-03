import { describe, expect, it } from 'vitest';
import {
  analyzeImagePixels,
  buildGeminiMasterPrompt,
} from '../src/core/promptBuilder';

function makeSolidImage(
  width: number,
  height: number,
  r: number,
  g: number,
  b: number
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    buf[o] = r;
    buf[o + 1] = g;
    buf[o + 2] = b;
    buf[o + 3] = 255;
  }
  return buf;
}

describe('promptBuilder (fotometría local Canvas + Master Prompt Gemini)', () => {
  it('calcula luminancia media, % sombras (< 5%), % altas luces (> 98%) y top 3 colores dominantes HSV', () => {
    // 100 píxeles (10x10):
    // 50 azul intenso, 30 naranja piel, 10 negro puro (<5%), 10 blanco puro (>98%)
    const width = 10;
    const height = 10;
    const rgba = new Uint8ClampedArray(width * height * 4);

    const setPixel = (idx: number, r: number, g: number, b: number) => {
      const o = idx * 4;
      rgba[o] = r;
      rgba[o + 1] = g;
      rgba[o + 2] = b;
      rgba[o + 3] = 255;
    };

    for (let i = 0; i < 50; i++) setPixel(i, 30, 90, 210); // azul
    for (let i = 50; i < 80; i++) setPixel(i, 218, 152, 108); // tono piel/naranja
    for (let i = 80; i < 90; i++) setPixel(i, 2, 2, 2); // sombras < 5%
    for (let i = 90; i < 100; i++) setPixel(i, 254, 254, 254); // altas luces > 98%

    const report = analyzeImagePixels(rgba, width, height);

    expect(report.pixelCount).toBe(100);
    expect(report.meanLuminance).toBeGreaterThan(0.3);
    expect(report.meanLuminance).toBeLessThan(0.7);
    expect(report.shadowsPct).toBeCloseTo(10, 1);
    expect(report.highlightsPct).toBeCloseTo(10, 1);
    expect(report.hasSkinTones).toBe(true);
    expect(report.skinTonesPct).toBeCloseTo(30, 1);

    expect(report.dominantColors.length).toBeGreaterThanOrEqual(2);
    expect(report.dominantColors.length).toBeLessThanOrEqual(3);
    // El primer color dominante debe ser el azul (50%) y el segundo naranja/piel (30%)
    const first = report.dominantColors[0]!;
    const second = report.dominantColors[1]!;
    expect(first.percent).toBeGreaterThan(second.percent);
    expect(first.hue).toBeGreaterThanOrEqual(200);
    expect(first.hue).toBeLessThanOrEqual(240);
    expect(second.hue).toBeGreaterThanOrEqual(15);
    expect(second.hue).toBeLessThanOrEqual(40);
  });

  it('estima temperatura cálida vs fría correctamente y valida buffer inválido', () => {
    const warm = analyzeImagePixels(makeSolidImage(8, 8, 235, 185, 115), 8, 8);
    const cool = analyzeImagePixels(makeSolidImage(8, 8, 110, 165, 235), 8, 8);

    expect(warm.estimatedKelvin).toBeGreaterThan(5800);
    expect(['calida', 'muy_calida']).toContain(warm.temperatureLabel);

    expect(cool.estimatedKelvin).toBeLessThan(5000);
    expect(['fria', 'muy_fria']).toContain(cool.temperatureLabel);

    expect(() => analyzeImagePixels(new Uint8ClampedArray(8), 4, 4)).toThrow(/buffer|RGBA/i);
    expect(() => analyzeImagePixels(new Uint8ClampedArray(0), 0, 4)).toThrow(/dimensiones/i);
  });

  it('buildGeminiMasterPrompt exige JSON puro StyleRecipe + manual_extras, protege piel y evita sobreexponer fondos o empastar rostros', () => {
    const basePrompt = buildGeminiMasterPrompt();

    expect(basePrompt).toMatch(/JSON puro/i);
    expect(basePrompt).toContain('"basic"');
    expect(basePrompt).toContain('"tone_curve_rgb"');
    expect(basePrompt).toContain('"hsl"');
    expect(basePrompt).toContain('"color_grading"');
    expect(basePrompt).toContain('"masks_hint"');
    expect(basePrompt).toContain('"manual_extras"');
    expect(basePrompt).toMatch(/piel/i);
    expect(basePrompt).toMatch(/sobreexponer/i);
    expect(basePrompt).toMatch(/empastar/i);
  });

  it('inyecta telemetría fotométrica, targetMood e instrucciones de referencia cuando se proveen', () => {
    const photometry = analyzeImagePixels(makeSolidImage(8, 8, 220, 160, 120), 8, 8);
    const prompt = buildGeminiMasterPrompt({
      photometry,
      targetMood: 'Cine Editorial Cálido',
      hasReferenceImage: true,
    });

    expect(prompt).toContain('Cine Editorial Cálido');
    expect(prompt).toMatch(/imagen de referencia/i);
    expect(prompt).toContain(`${photometry.estimatedKelvin}K`);
    expect(prompt).toContain(`${photometry.shadowsPct.toFixed(1)}%`);
    expect(prompt).toContain(`${photometry.highlightsPct.toFixed(1)}%`);
  });
});
