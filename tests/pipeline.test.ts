import { describe, expect, it } from 'vitest';
import { evaluate3dLut, generateCube, validateCubeText } from '../src/core/cubeWriter';
import { parseGeminiJson } from '../src/core/parser';
import {
  analyzeRecipe,
  scaleRecipeIntensity,
  softenAndProtectSkin,
} from '../src/core/preflight';
import { buildGeminiMasterPrompt } from '../src/core/promptBuilder';
import { createNeutralRecipe } from '../src/core/schema';
import { generateXmp, validateXmpXml } from '../src/core/xmpWriter';

describe('Fase 1 — Integración completa del núcleo compilador offline', () => {
  it('el esquema de ejemplo dentro de buildGeminiMasterPrompt compila de punta a punta a .xmp y .cube sin alertas', () => {
    const prompt = buildGeminiMasterPrompt({ targetMood: 'Retrato Editorial' });
    const { recipe, warnings } = parseGeminiJson(prompt);

    expect(warnings).toHaveLength(0);
    expect(recipe.extras?.vignette?.amount).toBe(-12);
    expect(recipe.extras?.lens_blur?.amount).toBe(25);
    expect(recipe.extras?.detail?.sharpness).toBe(35);
    expect(recipe.manual_extras?.length).toBeGreaterThanOrEqual(1);
    expect(analyzeRecipe(recipe).status).toBe('ok');

    const xmp = generateXmp(recipe);
    validateXmpXml(xmp);
    expect(xmp).toContain('crs:MaskInverted="true"');
    expect(xmp).toContain('crs:PostCropVignetteAmount="-12"');
    expect(xmp).toContain('<crs:LensBlur>');

    const cube = generateCube(recipe);
    const check = validateCubeText(cube);
    expect(check.pointCount).toBe(35937);
  });

  it('scaleRecipeIntensity(0) genera una LUT .cube idéntica a la receta neutra', () => {
    const prompt = buildGeminiMasterPrompt();
    const { recipe } = parseGeminiJson(prompt);
    const zeroed = scaleRecipeIntensity(recipe, 0);
    const neutral = createNeutralRecipe({ name: zeroed.name });

    expect(generateCube(zeroed)).toBe(generateCube(neutral));
  });

  it('xmpWriter evita -0 y notación científica en máscaras IA con valores diminutos y no duplica atributos', () => {
    const tiny = createNeutralRecipe({
      masks_hint: {
        enabled: true,
        subject_exposure: -0.00001,
        subject_texture: -0,
        subject_clarity: 0,
        background_exposure: 0.0004, // 0.0004 / 4 = 0.0001 (sin 1e-4)
        background_texture: 0,
        background_clarity: 0,
      },
    });

    const xmp = generateXmp(tiny);
    validateXmpXml(xmp);
    expect(xmp).not.toMatch(/LocalExposure2012="-0(?:\.0*)?"/);
    expect(xmp).not.toMatch(/LocalExposure2012="[^"]*e-/i);
    expect(xmp).toContain('crs:LocalExposure2012="0.0001"');

    // Exactamente 2 atributos LocalExposure2012 en todo el documento (uno para SUJETO_AI y otro para FONDO_AI)
    const matches = xmp.match(/crs:LocalExposure2012="/g) ?? [];
    expect(matches).toHaveLength(2);
  });

  it('HSL de 8 canales en cubeWriter modifica naranja puro sin contaminar azul puro', () => {
    const orangeShift = createNeutralRecipe({
      hsl: {
        ...createNeutralRecipe().hsl,
        orange: { hue: 0, sat: -80, lum: 20 },
      },
    });

    const flat = evaluate3dLut(orangeShift);
    // Naranja puro en malla 33: r=32 (1.0), g=16 (0.5), b=0 (0.0)
    const orangeIdx = ((0 * 33 + 16) * 33 + 32) * 3;
    // Azul puro en malla 33: r=0 (0.0), g=0 (0.0), b=32 (1.0)
    const blueIdx = ((32 * 33 + 0) * 33 + 0) * 3;

    // Naranja pierde saturación (su canal B sube desde 0 al desaturar)
    expect(flat[orangeIdx + 2]!).toBeGreaterThan(0.2);

    // Azul puro permanece intacto (0, 0, 1)
    expect(flat[blueIdx]).toBeCloseTo(0, 5);
    expect(flat[blueIdx + 1]).toBeCloseTo(0, 5);
    expect(flat[blueIdx + 2]).toBeCloseTo(1, 5);
  });

  it('flujo rescate: JSON sucio riesgoso -> parse -> preflight danger -> softenAndProtectSkin -> ok -> .xmp + .cube válidos', () => {
    const messyRisky = `Respuesta de Gemini:
    {
      "name": "Contraste Salvaje",
      "basic": { "exposure": 1.1, "shadows": -70, "blacks": -60, "contrast": 80, },
      "hsl": { "orange": { "hue": -22, "sat": 45, "lum": 0 } },
      "masks_hint": { "enabled": true, "subject_exposure": -0.5, "background_exposure": -0.25 }
    }`;

    const { recipe } = parseGeminiJson(messyRisky);
    expect(analyzeRecipe(recipe).status).toBe('danger');

    const safe = softenAndProtectSkin(recipe);
    expect(analyzeRecipe(safe).status).toBe('ok');
    expect(safe.masks_hint.background_exposure).toBe(-0.25);

    const xmp = generateXmp(safe);
    validateXmpXml(xmp);
    const cube = generateCube(safe);
    expect(validateCubeText(cube).pointCount).toBe(35937);
  });
});
