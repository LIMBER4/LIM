import {
  HSL_CHANNEL_NAMES,
  RECIPE_LIMITS,
  type StyleRecipe,
  type ToneCurvePoint,
  clamp,
  clampInt,
  cloneRecipe,
  roundFloat,
} from './schema';

export type PreflightStatus = 'ok' | 'warn' | 'danger';

export type PreflightIssueCode =
  | 'EXPOSURE_SHADOW_CONFLICT'
  | 'EXTREME_EXPOSURE'
  | 'SKIN_ORANGE_SAT'
  | 'SKIN_ORANGE_HUE'
  | 'SKIN_RED_HUE'
  | 'MASK_DARK_SUBJECT'
  | 'EXTREME_MICROCONTRAST'
  | 'CRUSHED_TONE_CURVE';

export interface PreflightIssue {
  code: PreflightIssueCode;
  severity: 'warn' | 'danger';
  title: string;
  message: string;
  fields: string[];
}

export interface PreflightReport {
  status: PreflightStatus;
  issues: PreflightIssue[];
  summary: string;
  needsProtection: boolean;
}

function inspectToneCurve(curve: ToneCurvePoint[]): { severity: 'warn' | 'danger'; detail: string } | null {
  if (curve.length < 2) {
    return null;
  }

  let minY = 255;
  let maxY = 0;

  for (let i = 0; i < curve.length; i++) {
    const [x, y] = curve[i]!;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;

    if (i > 0) {
      const [prevX, prevY] = curve[i - 1]!;
      if (y < prevY) {
        return {
          severity: 'danger',
          detail: `Curva RGB invertida entre x=${prevX} (y=${prevY}) y x=${x} (y=${y}).`,
        };
      }
      const dx = x - prevX;
      const dy = y - prevY;
      if (dx >= 45 && dy <= 4) {
        return {
          severity: dx >= 60 ? 'danger' : 'warn',
          detail: `Tramo plano en curva RGB entre x=${prevX} y x=${x} (aplasta contraste tonal).`,
        };
      }
    }

    if (x >= 40 && y <= 8) {
      return {
        severity: 'danger',
        detail: `Negros aplastados en curva RGB (punto [${x}, ${y}]).`,
      };
    }
    if (x <= 215 && y >= 248) {
      return {
        severity: 'danger',
        detail: `Altas luces quemadas en curva RGB (punto [${x}, ${y}]).`,
      };
    }
  }

  const range = maxY - minY;
  if (range < 150) {
    return {
      severity: 'danger',
      detail: `Rango dinámico severamente comprimido en curva RGB (${range}/255).`,
    };
  }
  if (range < 195) {
    return {
      severity: 'warn',
      detail: `Curva RGB con contraste comprimido (rango ${range}/255).`,
    };
  }

  return null;
}

export function analyzeRecipe(recipe: StyleRecipe): PreflightReport {
  const issues: PreflightIssue[] = [];
  const { basic, hsl, masks_hint, tone_curve_rgb } = recipe;

  // 1. Exposición alta (> +0.60 EV) combinada con Sombras/Negros muy hundidos (< -45)
  const deepShadowsOrBlacks = basic.shadows < -45 || basic.blacks < -45;
  if (basic.exposure > 0.6 && deepShadowsOrBlacks) {
    issues.push({
      code: 'EXPOSURE_SHADOW_CONFLICT',
      severity: 'danger',
      title: 'Exposición alta con sombras hundidas',
      message: `Exposición +${basic.exposure.toFixed(2)} EV combinada con sombras (${basic.shadows}) / negros (${basic.blacks}) aplasta tonos medios y quema fondos.`,
      fields: ['basic.exposure', 'basic.shadows', 'basic.blacks'],
    });
  } else if (Math.abs(basic.exposure) > 1.2) {
    issues.push({
      code: 'EXTREME_EXPOSURE',
      severity: Math.abs(basic.exposure) > 1.6 ? 'danger' : 'warn',
      title: 'Exposición extrema',
      message: `Exposición global (${basic.exposure >= 0 ? '+' : ''}${basic.exposure.toFixed(2)} EV) puede sobreexponer o subexponer severamente.`,
      fields: ['basic.exposure'],
    });
  }

  // 2. Piel en riesgo (canal naranja / rojo)
  if (hsl.orange.sat > 20) {
    issues.push({
      code: 'SKIN_ORANGE_SAT',
      severity: hsl.orange.sat > 30 ? 'danger' : 'warn',
      title: 'Saturación de piel elevada',
      message: `hsl.orange.sat en +${hsl.orange.sat} supera el umbral seguro (+20) y puede volver la piel anaranjada.`,
      fields: ['hsl.orange.sat'],
    });
  }

  if (hsl.orange.hue < -12 || hsl.orange.hue > 12) {
    issues.push({
      code: 'SKIN_ORANGE_HUE',
      severity: Math.abs(hsl.orange.hue) > 18 ? 'danger' : 'warn',
      title: 'Desviación de matiz en piel',
      message: `hsl.orange.hue (${hsl.orange.hue > 0 ? '+' : ''}${hsl.orange.hue}) sale del rango natural [-12, +12].`,
      fields: ['hsl.orange.hue'],
    });
  }

  if (Math.abs(hsl.red.hue) > 25) {
    issues.push({
      code: 'SKIN_RED_HUE',
      severity: 'warn',
      title: 'Desviación fuerte en rojos',
      message: `hsl.red.hue (${hsl.red.hue > 0 ? '+' : ''}${hsl.red.hue}) puede alterar labios y subtonos cálidos del rostro.`,
      fields: ['hsl.red.hue'],
    });
  }

  // 3. Máscaras IA activas con sujeto oscurecido
  if (masks_hint.enabled && masks_hint.subject_exposure < 0) {
    issues.push({
      code: 'MASK_DARK_SUBJECT',
      severity: masks_hint.subject_exposure <= -0.25 ? 'danger' : 'warn',
      title: 'Sujeto IA oscurecido',
      message: `SUJETO_AI tiene exposición negativa (${masks_hint.subject_exposure.toFixed(2)} EV), lo que apaga el rostro.`,
      fields: ['masks_hint.subject_exposure'],
    });
  }

  // 4. Contraste / Claridad / Dehaze extremos
  const harshFields: string[] = [];
  let harshDanger = false;
  if (Math.abs(basic.contrast) > 55) {
    harshFields.push('basic.contrast');
    if (Math.abs(basic.contrast) > 70) harshDanger = true;
  }
  if (Math.abs(basic.clarity) > 45) {
    harshFields.push('basic.clarity');
    if (Math.abs(basic.clarity) > 60) harshDanger = true;
  }
  if (Math.abs(basic.dehaze) > 45) {
    harshFields.push('basic.dehaze');
    if (Math.abs(basic.dehaze) > 60) harshDanger = true;
  }
  if (harshFields.length > 0) {
    issues.push({
      code: 'EXTREME_MICROCONTRAST',
      severity: harshDanger ? 'danger' : 'warn',
      title: 'Contraste o microcontraste extremo',
      message: `Valores agresivos en ${harshFields.join(', ')} pueden endurecer textura de piel y generar halos.`,
      fields: harshFields,
    });
  }

  // 5. Curva RGB aplastada o invertida
  const curveIssue = inspectToneCurve(tone_curve_rgb);
  if (curveIssue) {
    issues.push({
      code: 'CRUSHED_TONE_CURVE',
      severity: curveIssue.severity,
      title: 'Curva RGB agresiva o aplastada',
      message: curveIssue.detail,
      fields: ['tone_curve_rgb'],
    });
  }

  const hasDanger = issues.some((i) => i.severity === 'danger');
  const hasWarn = issues.some((i) => i.severity === 'warn');
  const status: PreflightStatus = hasDanger ? 'danger' : hasWarn ? 'warn' : 'ok';

  const summary =
    status === 'ok'
      ? 'Receta equilibrada: piel protegida, tonos limpios y lista para exportar.'
      : status === 'danger'
        ? `${issues.length} alerta(s) críticas detectadas. Usa "Suavizar y Proteger Piel" antes de exportar.`
        : `${issues.length} advertencia(s) detectadas. Revisa los parámetros o aplica protección rápida.`;

  return {
    status,
    issues,
    summary,
    needsProtection: status !== 'ok',
  };
}

function softenToneCurve(curve: ToneCurvePoint[]): ToneCurvePoint[] {
  let candidate = curve.map(([x, y]) => [x, y] as ToneCurvePoint);
  const factors = [0.4, 0.2, 0.0];

  for (const factor of factors) {
    if (!inspectToneCurve(candidate)) {
      return candidate;
    }
    const next: ToneCurvePoint[] = [];
    let prevY = 0;
    for (let i = 0; i < curve.length; i++) {
      const [x, y] = curve[i]!;
      let blendedY = clampInt(x + (y - x) * factor, 0, 255);
      if (i > 0 && blendedY < prevY) {
        blendedY = prevY;
      }
      next.push([x, blendedY]);
      prevY = blendedY;
    }
    candidate = next;
  }

  return candidate;
}

export function softenAndProtectSkin(recipe: StyleRecipe): StyleRecipe {
  const next = cloneRecipe(recipe);

  // 1. Proteger canal de piel (naranja y rojos) sin tocar fondo ni resto de canales
  if (next.hsl.orange.sat > 12) {
    next.hsl.orange.sat = 12;
  }
  next.hsl.orange.hue = clampInt(next.hsl.orange.hue, -8, 8);
  next.hsl.orange.lum = clampInt(next.hsl.orange.lum, -10, 25);
  next.hsl.red.hue = clampInt(next.hsl.red.hue, -15, 15);

  // 2. Equilibrar exposición y sombras/negros
  if (next.basic.exposure > 0.55) {
    next.basic.exposure = 0.5;
  } else if (next.basic.exposure < -1.0) {
    next.basic.exposure = -1.0;
  }
  if (next.basic.shadows < -35) {
    next.basic.shadows = -35;
  }
  if (next.basic.blacks < -35) {
    next.basic.blacks = -35;
  }

  // 3. Suavizar contraste, claridad y dehaze extremos
  next.basic.contrast = clampInt(next.basic.contrast, -45, 45);
  next.basic.clarity = clampInt(next.basic.clarity, -35, 35);
  next.basic.dehaze = clampInt(next.basic.dehaze, -35, 35);

  // 4. Rescatar curva RGB si estaba aplastada o invertida
  if (inspectToneCurve(next.tone_curve_rgb)) {
    next.tone_curve_rgb = softenToneCurve(next.tone_curve_rgb);
  }

  // 5. Asegurar sujeto >= 0 EV y claridad facial controlada, manteniendo intacto FONDO_AI
  if (next.masks_hint.enabled) {
    if (next.masks_hint.subject_exposure < 0) {
      next.masks_hint.subject_exposure = 0;
    }
    if (next.masks_hint.subject_clarity > 25) {
      next.masks_hint.subject_clarity = 25;
    }
  }

  return next;
}

export function scaleRecipeIntensity(recipe: StyleRecipe, rawIntensity: number): StyleRecipe {
  const factor = Number.isFinite(rawIntensity) ? clamp(rawIntensity, 0, 1.5) : 1.0;
  const next = cloneRecipe(recipe);

  if (Math.abs(factor - 1.0) < 1e-9) {
    return next;
  }

  // Basic
  next.basic.exposure = roundFloat(
    clamp(next.basic.exposure * factor, RECIPE_LIMITS.exposure.min, RECIPE_LIMITS.exposure.max),
    2
  );
  next.basic.temp_delta = clampInt(next.basic.temp_delta * factor, -100, 100);
  next.basic.tint_delta = clampInt(next.basic.tint_delta * factor, -100, 100);
  next.basic.contrast = clampInt(next.basic.contrast * factor, -100, 100);
  next.basic.highlights = clampInt(next.basic.highlights * factor, -100, 100);
  next.basic.shadows = clampInt(next.basic.shadows * factor, -100, 100);
  next.basic.whites = clampInt(next.basic.whites * factor, -100, 100);
  next.basic.blacks = clampInt(next.basic.blacks * factor, -100, 100);
  next.basic.texture = clampInt(next.basic.texture * factor, -100, 100);
  next.basic.clarity = clampInt(next.basic.clarity * factor, -100, 100);
  next.basic.dehaze = clampInt(next.basic.dehaze * factor, -100, 100);
  next.basic.vibrance = clampInt(next.basic.vibrance * factor, -100, 100);
  next.basic.saturation = clampInt(next.basic.saturation * factor, -100, 100);

  // Curva RGB interpolada hacia la identidad (x, x)
  const wasMonotone = next.tone_curve_rgb.every(
    (pt, idx, arr) => idx === 0 || pt[1] >= arr[idx - 1]![1]
  );
  let prevY = 0;
  next.tone_curve_rgb = next.tone_curve_rgb.map(([x, y], idx) => {
    let scaledY = clampInt(x + (y - x) * factor, 0, 255);
    if (wasMonotone && idx > 0 && scaledY < prevY) {
      scaledY = prevY;
    }
    prevY = scaledY;
    return [x, scaledY] as ToneCurvePoint;
  });

  // HSL 8 canales
  for (const ch of HSL_CHANNEL_NAMES) {
    next.hsl[ch].hue = clampInt(next.hsl[ch].hue * factor, -100, 100);
    next.hsl[ch].sat = clampInt(next.hsl[ch].sat * factor, -100, 100);
    next.hsl[ch].lum = clampInt(next.hsl[ch].lum * factor, -100, 100);
  }

  // Color Grading (conserva ángulos hue; escala sat y lum)
  for (const wheel of [
    next.color_grading.shadows,
    next.color_grading.midtones,
    next.color_grading.highlights,
  ]) {
    wheel.sat = clampInt(wheel.sat * factor, 0, 100);
    wheel.lum = clampInt(wheel.lum * factor, -100, 100);
  }

  // Grano (escala cantidad, mantiene tamaño y rugosidad)
  next.grain.amount = clampInt(next.grain.amount * factor, 0, 100);

  // Máscaras IA (mantiene enabled; escala deltas locales)
  next.masks_hint.subject_exposure = roundFloat(
    clamp(
      next.masks_hint.subject_exposure * factor,
      RECIPE_LIMITS.maskExposure.min,
      RECIPE_LIMITS.maskExposure.max
    ),
    2
  );
  next.masks_hint.subject_texture = clampInt(next.masks_hint.subject_texture * factor, -100, 100);
  next.masks_hint.subject_clarity = clampInt(next.masks_hint.subject_clarity * factor, -100, 100);
  next.masks_hint.background_exposure = roundFloat(
    clamp(
      next.masks_hint.background_exposure * factor,
      RECIPE_LIMITS.maskExposure.min,
      RECIPE_LIMITS.maskExposure.max
    ),
    2
  );
  next.masks_hint.background_texture = clampInt(
    next.masks_hint.background_texture * factor,
    -100,
    100
  );
  next.masks_hint.background_clarity = clampInt(
    next.masks_hint.background_clarity * factor,
    -100,
    100
  );

  // Extras compilables a .XMP (escala cantidad manteniendo parámetros de forma)
  if (next.extras) {
    if (next.extras.vignette) {
      next.extras.vignette.amount = clampInt(next.extras.vignette.amount * factor, -100, 100);
    }
    if (next.extras.lens_blur) {
      const scaledAmount = clampInt(next.extras.lens_blur.amount * factor, 0, 100);
      next.extras.lens_blur.amount = scaledAmount;
      next.extras.lens_blur.enabled = next.extras.lens_blur.enabled && scaledAmount > 0;
    }
    if (next.extras.detail) {
      next.extras.detail.sharpness = clampInt(next.extras.detail.sharpness * factor, 0, 150);
      next.extras.detail.noise_luminance = clampInt(next.extras.detail.noise_luminance * factor, 0, 100);
      next.extras.detail.noise_color = clampInt(next.extras.detail.noise_color * factor, 0, 100);
    }
    if (next.extras.calibration) {
      next.extras.calibration.shadow_tint = clampInt(next.extras.calibration.shadow_tint * factor, -100, 100);
      next.extras.calibration.red_hue = clampInt(next.extras.calibration.red_hue * factor, -100, 100);
      next.extras.calibration.red_sat = clampInt(next.extras.calibration.red_sat * factor, -100, 100);
      next.extras.calibration.green_hue = clampInt(next.extras.calibration.green_hue * factor, -100, 100);
      next.extras.calibration.green_sat = clampInt(next.extras.calibration.green_sat * factor, -100, 100);
      next.extras.calibration.blue_hue = clampInt(next.extras.calibration.blue_hue * factor, -100, 100);
      next.extras.calibration.blue_sat = clampInt(next.extras.calibration.blue_sat * factor, -100, 100);
    }
  }

  return next;
}
