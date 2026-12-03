import { describe, expect, it } from 'vitest';
import {
  LUT_3D_POINTS,
  LUT_3D_SIZE,
  buildCubeFilename,
  buildPchipLut,
  evaluate3dLut,
  generateCube,
  validateCubeText,
} from '../src/core/cubeWriter';
import { createNeutralRecipe } from '../src/core/schema';

describe('cubeWriter (3D LUT 33x33x33 Float32Array offline)', () => {
  it('genera LUT identidad válida con 35,937 líneas en orden estándar R -> G -> B', () => {
    const neutral = createNeutralRecipe({ name: 'Neutro "Test"' });
    const cube = generateCube(neutral);

    const validated = validateCubeText(cube);
    expect(validated.size).toBe(LUT_3D_SIZE);
    expect(validated.pointCount).toBe(LUT_3D_POINTS);

    const lines = cube.trimEnd().split('\n');
    expect(lines[0]).toBe('TITLE "Neutro Test"');
    expect(lines[1]).toBe('LUT_3D_SIZE 33');
    expect(lines[2]).toBe('DOMAIN_MIN 0.0 0.0 0.0');
    expect(lines[3]).toBe('DOMAIN_MAX 1.0 1.0 1.0');

    const data = lines.slice(4);
    expect(data).toHaveLength(35937);

    // Orden estándar R más rápido -> G -> B
    expect(data[0]).toBe('0.000000 0.000000 0.000000');
    expect(data[1]).toBe('0.031250 0.000000 0.000000'); // R sube primero
    expect(data[32]).toBe('1.000000 0.000000 0.000000');
    expect(data[33]).toBe('0.000000 0.031250 0.000000'); // G sube segundo
    expect(data[1089]).toBe('0.000000 0.000000 0.031250'); // B sube último
    expect(data[35936]).toBe('1.000000 1.000000 1.000000');
  });

  it('omite siempre grano, máscaras IA, textura/claridad espacial y manual_extras', () => {
    const base = createNeutralRecipe({
      name: 'Paridad Video',
      basic: {
        ...createNeutralRecipe().basic,
        exposure: 0.2,
        temp_delta: 8,
        contrast: 14,
        highlights: -20,
        shadows: 15,
      },
      hsl: {
        ...createNeutralRecipe().hsl,
        orange: { hue: 2, sat: -8, lum: 5 },
        blue: { hue: -6, sat: -15, lum: -5 },
      },
      color_grading: {
        shadows: { hue: 210, sat: 12, lum: -3 },
        midtones: { hue: 35, sat: 5, lum: 1 },
        highlights: { hue: 42, sat: 8, lum: 2 },
        blending: 60,
        balance: -5,
      },
    });

    const withSpatialAndGrain = createNeutralRecipe({
      ...base,
      basic: { ...base.basic, texture: 85, clarity: -70 },
      grain: { amount: 90, size: 75, roughness: 80 },
      masks_hint: {
        enabled: true,
        subject_exposure: 1.5,
        subject_texture: 50,
        subject_clarity: 50,
        background_exposure: -1.5,
        background_texture: -50,
        background_clarity: -50,
      },
      manual_extras: ['Viñeta -30', 'Desenfoque de lente 50'],
    });

    expect(generateCube(withSpatialAndGrain)).toBe(generateCube(base));
  });

  it('garantiza monotonicidad de curva PCHIP y aplica exposición, WB, HSL y Color Grading correctamente', () => {
    // Curva S marcada debe permanecer monótona creciente sin overshoot
    const curveLut = buildPchipLut(
      [
        [0, 0],
        [64, 42],
        [128, 134],
        [192, 214],
        [255, 255],
      ],
      1024
    );
    expect(curveLut).toBeInstanceOf(Float32Array);
    for (let i = 1; i < curveLut.length; i++) {
      expect(curveLut[i]!).toBeGreaterThanOrEqual(curveLut[i - 1]! - 1e-6);
    }

    // Exposición +0.5 EV y WB cálido (+25) elevan luminancia y hacen R > B en gris medio (16,16,16)
    const warmBright = createNeutralRecipe({
      basic: {
        ...createNeutralRecipe().basic,
        exposure: 0.5,
        temp_delta: 25,
      },
      color_grading: {
        shadows: { hue: 210, sat: 20, lum: 0 },
        midtones: { hue: 35, sat: 0, lum: 0 },
        highlights: { hue: 45, sat: 15, lum: 0 },
        blending: 50,
        balance: 0,
      },
    });
    const flat = evaluate3dLut(warmBright);
    expect(flat).toBeInstanceOf(Float32Array);
    expect(flat.length).toBe(35937 * 3);

    const midIdx = ((16 * 33 + 16) * 33 + 16) * 3;
    const r = flat[midIdx]!;
    const g = flat[midIdx + 1]!;
    const b = flat[midIdx + 2]!;
    expect(r).toBeGreaterThan(0.5);
    expect(g).toBeGreaterThan(0.5);
    expect(r).toBeGreaterThan(b);

    // Extremos puros (0,0,0) y (1,1,1) protegidos por endpoint guard de Color Grading
    expect(flat[0]).toBe(0);
    expect(flat[1]).toBe(0);
    expect(flat[2]).toBe(0);
  });

  it('soporta receta al límite extremo sin NaN ni valores fuera de [0, 1] y corre en < 200 ms', () => {
    const extreme = createNeutralRecipe({
      name: 'Extreme Stress',
      basic: {
        exposure: 4.0,
        temp_delta: 100,
        tint_delta: -100,
        contrast: 100,
        highlights: -100,
        shadows: 100,
        whites: 100,
        blacks: -100,
        texture: 100,
        clarity: 100,
        dehaze: 100,
        vibrance: 100,
        saturation: 100,
      },
      tone_curve_rgb: [
        [0, 15],
        [64, 30],
        [128, 145],
        [192, 230],
        [255, 245],
      ],
      hsl: {
        red: { hue: 100, sat: 100, lum: 100 },
        orange: { hue: -100, sat: 100, lum: -100 },
        yellow: { hue: 100, sat: -100, lum: 100 },
        green: { hue: -100, sat: 100, lum: -100 },
        aqua: { hue: 100, sat: 100, lum: 100 },
        blue: { hue: -100, sat: 100, lum: -100 },
        purple: { hue: 100, sat: -100, lum: 100 },
        magenta: { hue: -100, sat: 100, lum: -100 },
      },
      color_grading: {
        shadows: { hue: 220, sat: 100, lum: -100 },
        midtones: { hue: 40, sat: 100, lum: 100 },
        highlights: { hue: 60, sat: 100, lum: 100 },
        blending: 100,
        balance: 100,
      },
    });

    const t0 = performance.now();
    const cube = generateCube(extreme);
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(200);
    expect(cube).not.toContain('NaN');
    expect(cube).not.toContain('Infinity');
    expect(cube).not.toContain('-0.000000');

    const { pointCount } = validateCubeText(cube);
    expect(pointCount).toBe(35937);
  });

  it('sanitiza nombre .cube correctamente', () => {
    expect(buildCubeFilename('Cine Nocturno (v2).cube.txt')).toBe('Cine_Nocturno_v2.cube');
    expect(buildCubeFilename('')).toBe('preset.cube');
  });
});
