import { describe, expect, it } from 'vitest';
import {
  analyzeRecipe,
  scaleRecipeIntensity,
  softenAndProtectSkin,
} from '../src/core/preflight';
import { createNeutralRecipe } from '../src/core/schema';

describe('preflight (semáforo pre-vuelo, proteger piel e intensidad 0..1.5)', () => {
  it('reporta status "ok" para una receta equilibrada y segura', () => {
    const safe = createNeutralRecipe({
      name: 'Editorial Balanceado',
      basic: {
        exposure: 0.2,
        temp_delta: 4,
        tint_delta: -2,
        contrast: 12,
        highlights: -18,
        shadows: 14,
        whites: -6,
        blacks: -10,
        texture: 6,
        clarity: -4,
        dehaze: 4,
        vibrance: 8,
        saturation: -4,
      },
      tone_curve_rgb: [
        [0, 0],
        [64, 60],
        [128, 132],
        [192, 198],
        [255, 255],
      ],
      hsl: {
        ...createNeutralRecipe().hsl,
        orange: { hue: 2, sat: -6, lum: 6 },
      },
      masks_hint: {
        enabled: true,
        subject_exposure: 0.1,
        subject_texture: -5,
        subject_clarity: 5,
        background_exposure: -0.15,
        background_texture: -5,
        background_clarity: -10,
      },
    });

    const report = analyzeRecipe(safe);
    expect(report.status).toBe('ok');
    expect(report.issues).toHaveLength(0);
    expect(report.needsProtection).toBe(false);
  });

  it('detecta exposición alta (> +0.60 EV) combinada con sombras o negros muy hundidos (< -45)', () => {
    const recipe = createNeutralRecipe({
      basic: {
        ...createNeutralRecipe().basic,
        exposure: 0.85,
        shadows: -55,
        blacks: -50,
      },
    });

    const report = analyzeRecipe(recipe);
    expect(report.status).toBe('danger');
    expect(report.issues.some((i) => i.code === 'EXPOSURE_SHADOW_CONFLICT')).toBe(true);
    expect(report.needsProtection).toBe(true);
  });

  it('detecta piel en riesgo cuando hsl.orange.sat > +20 o hsl.orange.hue sale de [-12, +12]', () => {
    const oversatSkin = createNeutralRecipe({
      hsl: {
        ...createNeutralRecipe().hsl,
        orange: { hue: 0, sat: 26, lum: 0 },
      },
    });
    const shiftedSkin = createNeutralRecipe({
      hsl: {
        ...createNeutralRecipe().hsl,
        orange: { hue: -18, sat: 5, lum: 0 },
      },
    });

    const rep1 = analyzeRecipe(oversatSkin);
    expect(['warn', 'danger']).toContain(rep1.status);
    expect(rep1.issues.some((i) => i.code === 'SKIN_ORANGE_SAT')).toBe(true);

    const rep2 = analyzeRecipe(shiftedSkin);
    expect(['warn', 'danger']).toContain(rep2.status);
    expect(rep2.issues.some((i) => i.code === 'SKIN_ORANGE_HUE')).toBe(true);
  });

  it('detecta máscaras IA activas con subject_exposure < 0 pero no alerta si masks_hint.enabled es false', () => {
    const darkSubject = createNeutralRecipe({
      masks_hint: {
        enabled: true,
        subject_exposure: -0.35,
        subject_texture: 0,
        subject_clarity: 0,
        background_exposure: -0.2,
        background_texture: -5,
        background_clarity: -10,
      },
    });

    const repActive = analyzeRecipe(darkSubject);
    expect(['warn', 'danger']).toContain(repActive.status);
    expect(repActive.issues.some((i) => i.code === 'MASK_DARK_SUBJECT')).toBe(true);

    const disabledMasks = createNeutralRecipe({
      masks_hint: { ...darkSubject.masks_hint, enabled: false },
    });
    const repOff = analyzeRecipe(disabledMasks);
    expect(repOff.issues.some((i) => i.code === 'MASK_DARK_SUBJECT')).toBe(false);
  });

  it('detecta contraste/claridad/dehaze extremos y curva RGB aplastada', () => {
    const harsh = createNeutralRecipe({
      basic: {
        ...createNeutralRecipe().basic,
        contrast: 80,
        clarity: 70,
        dehaze: 68,
      },
      tone_curve_rgb: [
        [0, 50],
        [64, 52],
        [192, 165],
        [255, 175],
      ],
    });

    const report = analyzeRecipe(harsh);
    expect(report.status).toBe('danger');
    expect(report.issues.some((i) => i.code === 'EXTREME_MICROCONTRAST')).toBe(true);
    expect(report.issues.some((i) => i.code === 'CRUSHED_TONE_CURVE')).toBe(true);
  });

  it('softenAndProtectSkin corrige riesgos sin mutar el original ni arruinar el estilo del fondo', () => {
    const risky = createNeutralRecipe({
      name: 'Look Agresivo',
      basic: {
        ...createNeutralRecipe().basic,
        exposure: 0.95,
        shadows: -65,
        blacks: -60,
        contrast: 78,
        clarity: 68,
        dehaze: 62,
      },
      tone_curve_rgb: [
        [0, 40],
        [60, 42],
        [200, 175],
        [255, 180],
      ],
      hsl: {
        ...createNeutralRecipe().hsl,
        orange: { hue: -24, sat: 42, lum: -18 },
        blue: { hue: -12, sat: -30, lum: -15 },
      },
      color_grading: {
        shadows: { hue: 215, sat: 18, lum: -4 },
        midtones: { hue: 35, sat: 6, lum: 0 },
        highlights: { hue: 42, sat: 10, lum: 2 },
        blending: 65,
        balance: -10,
      },
      masks_hint: {
        enabled: true,
        subject_exposure: -0.4,
        subject_texture: 0,
        subject_clarity: 50,
        background_exposure: -0.35,
        background_texture: -15,
        background_clarity: -25,
      },
    });

    const protectedRecipe = softenAndProtectSkin(risky);

    // No muta el original
    expect(risky.hsl.orange.sat).toBe(42);
    expect(risky.masks_hint.subject_exposure).toBe(-0.4);

    // Corrige piel, exposición/sombras y sujeto >= 0
    expect(protectedRecipe.hsl.orange.sat).toBeLessThanOrEqual(15);
    expect(Math.abs(protectedRecipe.hsl.orange.hue)).toBeLessThanOrEqual(10);
    expect(protectedRecipe.basic.exposure).toBeLessThanOrEqual(0.55);
    expect(protectedRecipe.basic.shadows).toBeGreaterThanOrEqual(-40);
    expect(protectedRecipe.basic.blacks).toBeGreaterThanOrEqual(-40);
    expect(protectedRecipe.masks_hint.subject_exposure).toBeGreaterThanOrEqual(0);

    // Preserva el estilo del fondo intacto
    expect(protectedRecipe.masks_hint.background_exposure).toBe(-0.35);
    expect(protectedRecipe.masks_hint.background_texture).toBe(-15);
    expect(protectedRecipe.masks_hint.background_clarity).toBe(-25);
    expect(protectedRecipe.hsl.blue).toEqual({ hue: -12, sat: -30, lum: -15 });
    expect(protectedRecipe.color_grading.shadows.hue).toBe(215);

    // Debe pasar el semáforo en verde ("ok")
    expect(analyzeRecipe(protectedRecipe).status).toBe('ok');
  });

  it('scaleRecipeIntensity escala correctamente en 0.0, 0.5, 1.0 y 1.5 con clamping y curva interpolada', () => {
    const base = createNeutralRecipe({
      basic: {
        ...createNeutralRecipe().basic,
        exposure: 0.4,
        contrast: 20,
        highlights: -80,
        temp_delta: 10,
      },
      tone_curve_rgb: [
        [0, 12],
        [64, 50],
        [192, 210],
        [255, 245],
      ],
      hsl: {
        ...createNeutralRecipe().hsl,
        orange: { hue: 4, sat: -10, lum: 8 },
      },
      color_grading: {
        shadows: { hue: 210, sat: 20, lum: -10 },
        midtones: { hue: 35, sat: 10, lum: 4 },
        highlights: { hue: 45, sat: 80, lum: 6 },
        blending: 60,
        balance: -10,
      },
      grain: { amount: 20, size: 30, roughness: 50 },
      masks_hint: {
        enabled: true,
        subject_exposure: 0.2,
        subject_texture: -10,
        subject_clarity: 10,
        background_exposure: -1.6,
        background_texture: -20,
        background_clarity: -80,
      },
    });

    const zero = scaleRecipeIntensity(base, 0);
    expect(zero.basic.exposure).toBe(0);
    expect(zero.basic.contrast).toBe(0);
    expect(zero.basic.highlights).toBe(0);
    expect(zero.tone_curve_rgb).toEqual([
      [0, 0],
      [64, 64],
      [192, 192],
      [255, 255],
    ]);
    expect(zero.hsl.orange).toEqual({ hue: 0, sat: 0, lum: 0 });
    expect(zero.color_grading.shadows).toEqual({ hue: 210, sat: 0, lum: 0 });
    expect(zero.grain.amount).toBe(0);
    expect(zero.masks_hint.subject_exposure).toBe(0);
    expect(zero.masks_hint.background_clarity).toBe(0);

    const half = scaleRecipeIntensity(base, 0.5);
    expect(half.basic.exposure).toBe(0.2);
    expect(half.basic.contrast).toBe(10);
    expect(half.tone_curve_rgb).toEqual([
      [0, 6],
      [64, 57],
      [192, 201],
      [255, 250],
    ]);

    const boosted = scaleRecipeIntensity(base, 1.5);
    expect(boosted.basic.exposure).toBe(0.6);
    expect(boosted.basic.contrast).toBe(30);
    expect(boosted.basic.highlights).toBe(-100); // clamped from -120
    expect(boosted.color_grading.highlights.sat).toBe(100); // clamped from 120
    expect(boosted.masks_hint.background_exposure).toBe(-2.0); // clamped from -2.4
    expect(boosted.masks_hint.background_clarity).toBe(-100); // clamped from -120
    // Curva al 150% sigue en [0..255]
    for (const [, y] of boosted.tone_curve_rgb) {
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(255);
    }
  });
});
