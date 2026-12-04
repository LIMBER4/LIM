import {
  type BasicSettings,
  type ColorGradingSettings,
  HSL_CHANNEL_NAMES,
  type HslChannelName,
  type HslSettings,
  type StyleRecipe,
  type ToneCurvePoint,
} from './schema';
import { sanitizeFilenameSegment } from './xmpWriter';

export const LUT_3D_SIZE = 33;
export const LUT_3D_POINTS = LUT_3D_SIZE ** 3; // 35,937

const HSL_CENTERS: ReadonlyArray<readonly [HslChannelName, number]> = [
  ['red', 0],
  ['orange', 30],
  ['yellow', 60],
  ['green', 120],
  ['aqua', 180],
  ['blue', 240],
  ['purple', 280],
  ['magenta', 320],
];

const TITLE_CLEAN_RE = /[\r\n\t"]+/g;

// Precomputed 8 x 360 cosine basis weights + 360-degree skin protection LUT (computed once)
const HSL_BASIS_360: Float32Array = (() => {
  const n = HSL_CENTERS.length;
  const basis = new Float32Array(n * 360);
  for (let i = 0; i < n; i++) {
    const c = HSL_CENTERS[i]![1];
    const prevC = HSL_CENTERS[(i - 1 + n) % n]![1];
    const nextC = HSL_CENTERS[(i + 1) % n]![1];
    const leftSpan = (c - prevC + 360) % 360;
    const rightSpan = (nextC - c + 360) % 360;
    const rowOffset = i * 360;

    for (let deg = 0; deg < 360; deg++) {
      let signed = ((deg - c + 180) % 360 + 360) % 360 - 180;
      if (signed === -180) signed = 180;
      let w = 0;
      if (signed < 0 && signed > -leftSpan) {
        const t = 1 + signed / leftSpan;
        w = 0.5 - 0.5 * Math.cos(Math.PI * t);
      } else if (signed >= 0 && signed < rightSpan) {
        const t = 1 - signed / rightSpan;
        w = 0.5 - 0.5 * Math.cos(Math.PI * t);
      }
      basis[rowOffset + deg] = w;
    }
  }
  return basis;
})();

const SKIN_WEIGHT_360: Float32Array = (() => {
  const lut = new Float32Array(360);
  for (let deg = 0; deg < 360; deg++) {
    const diff = Math.abs(deg - 24);
    const dist = Math.min(diff, 360 - diff);
    const ratio = dist / 16;
    lut[deg] = 1.0 - 0.65 * Math.exp(-0.5 * ratio * ratio);
  }
  return lut;
})();

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(lin: number): number {
  const c = clamp01(lin);
  return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
}

function isCurveIdentity(points: ToneCurvePoint[]): boolean {
  if (points.length < 2) return true;
  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i]!;
    if (x !== y) return false;
  }
  return true;
}

function isHslNeutral(hsl: HslSettings): boolean {
  for (const ch of HSL_CHANNEL_NAMES) {
    const c = hsl[ch];
    if (c.hue !== 0 || c.sat !== 0 || c.lum !== 0) return false;
  }
  return true;
}

function isColorGradingNeutral(cg: ColorGradingSettings): boolean {
  return (
    cg.shadows.sat === 0 &&
    cg.shadows.lum === 0 &&
    cg.midtones.sat === 0 &&
    cg.midtones.lum === 0 &&
    cg.highlights.sat === 0 &&
    cg.highlights.lum === 0
  );
}

function isChromaticNeutral(recipe: StyleRecipe): boolean {
  const b = recipe.basic;
  return (
    b.exposure === 0 &&
    b.temp_delta === 0 &&
    b.tint_delta === 0 &&
    b.contrast === 0 &&
    b.highlights === 0 &&
    b.shadows === 0 &&
    b.whites === 0 &&
    b.blacks === 0 &&
    b.dehaze === 0 &&
    b.vibrance === 0 &&
    b.saturation === 0 &&
    isCurveIdentity(recipe.tone_curve_rgb) &&
    isHslNeutral(recipe.hsl) &&
    isColorGradingNeutral(recipe.color_grading)
  );
}

export function buildPchipLut(points: ToneCurvePoint[], size = 1024): Float32Array {
  const out = new Float32Array(size);
  const n = points.length;
  if (n < 2) {
    for (let i = 0; i < size; i++) {
      out[i] = i / (size - 1);
    }
    return out;
  }

  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    xs[i] = points[i]![0] / 255.0;
    ys[i] = points[i]![1] / 255.0;
  }

  if (n === 2) {
    const x0 = xs[0]!;
    const x1 = xs[1]!;
    const y0 = ys[0]!;
    const y1 = ys[1]!;
    const dx = Math.max(x1 - x0, 1e-12);
    for (let i = 0; i < size; i++) {
      const gx = i / (size - 1);
      if (gx <= x0) {
        out[i] = clamp01(y0);
      } else if (gx >= x1) {
        out[i] = clamp01(y1);
      } else {
        out[i] = clamp01(y0 + ((gx - x0) / dx) * (y1 - y0));
      }
    }
    return out;
  }

  const h = new Float64Array(n - 1);
  const delta = new Float64Array(n - 1);
  for (let k = 0; k < n - 1; k++) {
    h[k] = Math.max(xs[k + 1]! - xs[k]!, 1e-12);
    delta[k] = (ys[k + 1]! - ys[k]!) / h[k]!;
  }

  const m = new Float64Array(n);
  for (let k = 1; k < n - 1; k++) {
    const dPrev = delta[k - 1]!;
    const dCurr = delta[k]!;
    if (dPrev * dCurr > 0) {
      const w1 = 2 * h[k]! + h[k - 1]!;
      const w2 = h[k]! + 2 * h[k - 1]!;
      m[k] = (w1 + w2) / (w1 / dPrev + w2 / dCurr);
    } else {
      m[k] = 0;
    }
  }

  const sign = (v: number): number => (v > 0 ? 1 : v < 0 ? -1 : 0);

  let m0 = ((2 * h[0]! + h[1]!) * delta[0]! - h[0]! * delta[1]!) / (h[0]! + h[1]!);
  if (sign(m0) !== sign(delta[0]!)) {
    m0 = 0;
  } else if (sign(delta[0]!) !== sign(delta[1]!) && Math.abs(m0) > Math.abs(3 * delta[0]!)) {
    m0 = 3 * delta[0]!;
  }
  m[0] = m0;

  const last = n - 2;
  let mEnd =
    ((2 * h[last]! + h[last - 1]!) * delta[last]! - h[last]! * delta[last - 1]!) /
    (h[last]! + h[last - 1]!);
  if (sign(mEnd) !== sign(delta[last]!)) {
    mEnd = 0;
  } else if (sign(delta[last]!) !== sign(delta[last - 1]!) && Math.abs(mEnd) > Math.abs(3 * delta[last]!)) {
    mEnd = 3 * delta[last]!;
  }
  m[n - 1] = mEnd;

  let seg = 0;
  for (let i = 0; i < size; i++) {
    const gx = i / (size - 1);
    if (gx <= xs[0]!) {
      out[i] = clamp01(ys[0]!);
      continue;
    }
    if (gx >= xs[n - 1]!) {
      out[i] = clamp01(ys[n - 1]!);
      continue;
    }
    while (seg < n - 2 && gx >= xs[seg + 1]!) {
      seg++;
    }
    const hk = h[seg]!;
    const t = (gx - xs[seg]!) / hk;
    const t2 = t * t;
    const t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1;
    const h10 = t3 - 2 * t2 + t;
    const h01 = -2 * t3 + 3 * t2;
    const h11 = t3 - t2;

    const val = h00 * ys[seg]! + h10 * hk * m[seg]! + h01 * ys[seg + 1]! + h11 * hk * m[seg + 1]!;
    out[i] = clamp01(val);
  }

  return out;
}

function sampleLut1D(lut: Float32Array, x: number): number {
  const maxIdx = lut.length - 1;
  const pos = clamp01(x) * maxIdx;
  const i0 = Math.floor(pos);
  const i1 = i0 < maxIdx ? i0 + 1 : maxIdx;
  const frac = pos - i0;
  return lut[i0]! + (lut[i1]! - lut[i0]!) * frac;
}

function applyToneShapingScalar(val: number, b: BasicSettings): number {
  const y = val;
  let yOut = y;

  if (b.shadows !== 0) {
    const s = b.shadows / 100.0;
    const inv = 1.0 - y;
    const wShadow = inv * inv * (1.0 - inv ** 6) * 2.2;
    yOut += s * 0.28 * wShadow;
  }

  if (b.highlights !== 0) {
    const hi = b.highlights / 100.0;
    const wHi = y * y * (1.0 - y ** 6) * 2.2;
    yOut += hi * 0.28 * wHi;
  }

  if (b.blacks !== 0) {
    const inv = 1.0 - y;
    yOut += (b.blacks / 100.0) * 0.16 * (inv * inv * inv);
  }

  if (b.whites !== 0) {
    yOut += (b.whites / 100.0) * 0.16 * (y * y * y);
  }

  if (b.dehaze !== 0) {
    const d = b.dehaze / 100.0;
    yOut -= d * 0.1 * (1.0 - y) ** 1.8;
    yOut += d * 0.12 * y * (1.0 - y) * (y - 0.45);
  }

  yOut = clamp01(yOut);

  if (b.contrast !== 0) {
    const c = b.contrast / 100.0;
    yOut = clamp01(yOut + c * 0.85 * yOut * (1.0 - yOut) * (yOut - 0.5));
  }

  return yOut;
}

function hueSatToRgbTint(hueDeg: number, satPct: number): [number, number, number] {
  if (satPct <= 0) {
    return [0, 0, 0];
  }
  const h = (((hueDeg % 360) + 360) % 360) / 60.0;
  const x = 1.0 - Math.abs((h % 2.0) - 1.0);
  let r = 0;
  let g = 0;
  let b = 0;

  if (h < 1.0) {
    r = 1;
    g = x;
  } else if (h < 2.0) {
    r = x;
    g = 1;
  } else if (h < 3.0) {
    g = 1;
    b = x;
  } else if (h < 4.0) {
    g = x;
    b = 1;
  } else if (h < 5.0) {
    r = x;
    b = 1;
  } else {
    r = 1;
    b = x;
  }

  const mean = (r + g + b) / 3.0;
  const scale = (satPct / 100.0) * 0.28;
  return [(r - mean) * scale, (g - mean) * scale, (b - mean) * scale];
}

export function evaluate3dLut(recipe: StyleRecipe, size = LUT_3D_SIZE): Float32Array {
  if (size < 2 || !Number.isInteger(size)) {
    throw new Error(`Tamaño LUT inválido: ${size}`);
  }

  const pointCount = size * size * size;
  const out = new Float32Array(pointCount * 3);
  const denom = size - 1;

  // Fast-path identidad cuando no hay ajustes cromáticos/tonales activos
  if (isChromaticNeutral(recipe)) {
    let offset = 0;
    for (let bi = 0; bi < size; bi++) {
      const bv = bi / denom;
      for (let gi = 0; gi < size; gi++) {
        const gv = gi / denom;
        for (let ri = 0; ri < size; ri++) {
          out[offset++] = ri / denom;
          out[offset++] = gv;
          out[offset++] = bv;
        }
      }
    }
    return out;
  }

  const b = recipe.basic;

  // Etapas 1 + 2 + 3 precalculadas por canal sobre los `size` nodos exactos del eje
  const expWbActive = b.exposure !== 0 || b.temp_delta !== 0 || b.tint_delta !== 0;
  const tonalActive =
    b.contrast !== 0 ||
    b.highlights !== 0 ||
    b.shadows !== 0 ||
    b.whites !== 0 ||
    b.blacks !== 0 ||
    b.dehaze !== 0;
  const curveActive = !isCurveIdentity(recipe.tone_curve_rgb);
  const curveLut = curveActive ? buildPchipLut(recipe.tone_curve_rgb, 1024) : null;

  const evGain = b.exposure !== 0 ? 2.0 ** b.exposure : 1.0;
  const tWb = b.temp_delta / 100.0;
  const nWb = b.tint_delta / 100.0;
  const rWb = Math.max(0.25, 1.0 + 0.35 * tWb + 0.12 * nWb);
  const gWb = Math.max(0.25, 1.0 - 0.18 * nWb);
  const bWb = Math.max(0.25, 1.0 - 0.35 * tWb + 0.12 * nWb);
  const wbNorm = 0.2126 * rWb + 0.7152 * gWb + 0.0722 * bWb;
  const chGains: readonly [number, number, number] = [
    (rWb / wbNorm) * evGain,
    (gWb / wbNorm) * evGain,
    (bWb / wbNorm) * evGain,
  ];

  const rTable = new Float32Array(size);
  const gTable = new Float32Array(size);
  const bTable = new Float32Array(size);
  const tables: readonly [Float32Array, Float32Array, Float32Array] = [rTable, gTable, bTable];

  for (let c = 0; c < 3; c++) {
    const gain = chGains[c]!;
    const table = tables[c]!;
    for (let i = 0; i < size; i++) {
      let v = i / denom;
      if (expWbActive) {
        let lin = srgbToLinear(v) * gain;
        if (evGain > 1.0 && lin > 0.92) {
          const excess = lin - 0.92;
          lin = 0.92 + 0.08 * (excess / (excess + 0.08));
        }
        v = linearToSrgb(lin);
      }
      if (tonalActive) {
        v = applyToneShapingScalar(v, b);
      }
      if (curveLut !== null) {
        v = sampleLut1D(curveLut, v);
      }
      table[i] = clamp01(v);
    }
  }

  // Precomputar tablas angulares de 360° para Etapa 4 (HSL 8 canales + Vibrance + Saturation)
  const hslActive = !isHslNeutral(recipe.hsl);
  const dehazeSat = b.dehaze !== 0 ? b.dehaze * 0.15 : 0;
  const totalSat = (b.saturation + dehazeSat) / 100.0;
  const satFactor = Math.max(0, 1.0 + totalSat);
  const pass2Active = hslActive || b.vibrance !== 0 || totalSat !== 0;

  let dhLut: Float32Array | null = null;
  let dsLut: Float32Array | null = null;
  let dlLut: Float32Array | null = null;

  if (hslActive) {
    dhLut = new Float32Array(360);
    dsLut = new Float32Array(360);
    dlLut = new Float32Array(360);
    for (let i = 0; i < HSL_CENTERS.length; i++) {
      const ch = recipe.hsl[HSL_CENTERS[i]![0]];
      if (ch.hue === 0 && ch.sat === 0 && ch.lum === 0) continue;
      const rowOffset = i * 360;
      const hScale = ch.hue * 0.3;
      const sScale = ch.sat * 0.0085;
      const lScale = ch.lum * 0.0045;
      for (let deg = 0; deg < 360; deg++) {
        const w = HSL_BASIS_360[rowOffset + deg]!;
        if (w !== 0) {
          dhLut[deg]! += w * hScale;
          dsLut[deg]! += w * sScale;
          dlLut[deg]! += w * lScale;
        }
      }
    }
  }

  // Precomputar Etapa 5 (Color Grading 3 vías)
  const cg = recipe.color_grading;
  const cgActive = !isColorGradingNeutral(cg);
  const midCenter = 0.5 - (cg.balance / 100.0) * 0.25;
  const invMidDenom = 1.0 / Math.max(midCenter, 0.15);
  const invHiDenom = 1.0 / Math.max(1.0 - midCenter, 0.15);
  const blendExp = 1.2 + (100 - cg.blending) * 0.025;
  const [shR, shG, shB] = cgActive ? hueSatToRgbTint(cg.shadows.hue, cg.shadows.sat) : [0, 0, 0];
  const [midR, midG, midB] = cgActive
    ? hueSatToRgbTint(cg.midtones.hue, cg.midtones.sat)
    : [0, 0, 0];
  const [hiR, hiG, hiB] = cgActive
    ? hueSatToRgbTint(cg.highlights.hue, cg.highlights.sat)
    : [0, 0, 0];
  const shLum = (cg.shadows.lum / 100.0) * 0.14;
  const midLum = (cg.midtones.lum / 100.0) * 0.14;
  const hiLum = (cg.highlights.lum / 100.0) * 0.14;
  const vibNorm = (b.vibrance / 100.0) * 0.55;

  // Evaluación principal sobre la malla 3D (orden R más rápido -> G -> B)
  let offset = 0;
  for (let bi = 0; bi < size; bi++) {
    const b1 = bTable[bi]!;
    for (let gi = 0; gi < size; gi++) {
      const g1 = gTable[gi]!;
      for (let ri = 0; ri < size; ri++) {
        let r = rTable[ri]!;
        let g = g1;
        let bl = b1;

        // Etapa 4: HSL 8 canales + Vibrance + Saturation
        if (pass2Active) {
          const max = r > g ? (r > bl ? r : bl) : g > bl ? g : bl;
          const min = r < g ? (r < bl ? r : bl) : g < bl ? g : bl;
          const d = max - min;
          let h = 0;
          let s = max > 1e-7 ? d / max : 0;
          let v = max;

          if (d > 1e-7) {
            if (max === r) {
              h = ((g - bl) / d) % 6;
            } else if (max === g) {
              h = (bl - r) / d + 2;
            } else {
              h = (r - g) / d + 4;
            }
            h *= 60;
            if (h < 0) h += 360;
          }

          if (hslActive && d > 1e-7) {
            const hIdx = Math.floor(h) % 360;
            const hNext = (hIdx + 1) % 360;
            const hFrac = h - Math.floor(h);

            const dh = dhLut![hIdx]! + (dhLut![hNext]! - dhLut![hIdx]!) * hFrac;
            const ds = dsLut![hIdx]! + (dsLut![hNext]! - dsLut![hIdx]!) * hFrac;
            const dl = dlLut![hIdx]! + (dlLut![hNext]! - dlLut![hIdx]!) * hFrac;

            h = (h + dh) % 360;
            if (h < 0) h += 360;

            const chromaW = s * 1.5 < 1.0 ? s * 1.5 : 1.0;
            s = clamp01(s * (1.0 + ds));
            v = clamp01(v + dl * chromaW);
          }

          if (vibNorm !== 0 && s > 1e-7) {
            const skinW = SKIN_WEIGHT_360[Math.floor(h) % 360]!;
            s = clamp01(s + vibNorm * s * (1.0 - s) * skinW);
          }

          if (totalSat !== 0) {
            s = clamp01(s * satFactor);
          }

          // HSV -> RGB
          const c = v * s;
          const hSec = h / 60.0;
          const x = c * (1.0 - Math.abs((hSec % 2.0) - 1.0));
          const m = v - c;
          if (hSec < 1.0) {
            r = c + m;
            g = x + m;
            bl = m;
          } else if (hSec < 2.0) {
            r = x + m;
            g = c + m;
            bl = m;
          } else if (hSec < 3.0) {
            r = m;
            g = c + m;
            bl = x + m;
          } else if (hSec < 4.0) {
            r = m;
            g = x + m;
            bl = c + m;
          } else if (hSec < 5.0) {
            r = x + m;
            g = m;
            bl = c + m;
          } else {
            r = c + m;
            g = m;
            bl = x + m;
          }
        }

        // Etapa 5: Color Grading 3 vías
        if (cgActive) {
          const y = 0.299 * r + 0.587 * g + 0.114 * bl;
          const sinPiY = Math.sin(Math.PI * y);
          if (sinPiY > 1e-7) {
            const endGuard = Math.sqrt(sinPiY);
            const rawSh = (midCenter - y) * invMidDenom;
            const rawHi = (y - midCenter) * invHiDenom;
            const wSh = rawSh > 0 ? (rawSh >= 1 ? 1 : rawSh ** blendExp) : 0;
            const wHi = rawHi > 0 ? (rawHi >= 1 ? 1 : rawHi ** blendExp) : 0;
            const wMid = clamp01(1.0 - wSh - wHi);

            const dyLum = (wSh * shLum + wMid * midLum + wHi * hiLum) * endGuard;
            const dR = (wSh * shR + wMid * midR + wHi * hiR) * endGuard + dyLum;
            const dG = (wSh * shG + wMid * midG + wHi * hiG) * endGuard + dyLum;
            const dB = (wSh * shB + wMid * midB + wHi * hiB) * endGuard + dyLum;

            r = clamp01(r + dR);
            g = clamp01(g + dG);
            bl = clamp01(bl + dB);
          }
        }

        r = clamp01(r);
        g = clamp01(g);
        bl = clamp01(bl);

        out[offset++] = Math.abs(r) < 1e-7 ? 0 : r;
        out[offset++] = Math.abs(g) < 1e-7 ? 0 : g;
        out[offset++] = Math.abs(bl) < 1e-7 ? 0 : bl;
      }
    }
  }

  return out;
}

function sanitizeCubeTitle(name: string): string {
  const cleaned = (name || '').replace(TITLE_CLEAN_RE, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.slice(0, 80) || 'Preset Bridge Look';
}

export function buildCubeFilename(presetName: string): string {
  return `${sanitizeFilenameSegment(presetName, 'preset')}.cube`;
}

function isValidCubeFloatToken(line: string, start: number): boolean {
  // Exact 8-char token: "1.000000" or "0.dddddd"
  const c0 = line.charCodeAt(start);
  if (line.charCodeAt(start + 1) !== 46) return false; // '.'
  if (c0 === 49) {
    // '1' -> must be "1.000000"
    for (let k = 2; k < 8; k++) {
      if (line.charCodeAt(start + k) !== 48) return false;
    }
    return true;
  }
  if (c0 === 48) {
    // '0' -> 6 ASCII digits
    for (let k = 2; k < 8; k++) {
      const d = line.charCodeAt(start + k);
      if (d < 48 || d > 57) return false;
    }
    return true;
  }
  return false;
}

function isValidCubeTripletLine(line: string): boolean {
  return (
    line.length === 26 &&
    line.charCodeAt(8) === 32 &&
    line.charCodeAt(17) === 32 &&
    isValidCubeFloatToken(line, 0) &&
    isValidCubeFloatToken(line, 9) &&
    isValidCubeFloatToken(line, 18)
  );
}

export function validateCubeText(
  cubeText: string,
  expectedSize = LUT_3D_SIZE
): { size: number; pointCount: number } {
  const lines = cubeText.split('\n');
  let hasTitle = false;
  let lutSize: number | null = null;
  let hasDomainMin = false;
  let hasDomainMax = false;
  let pointCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    if (isValidCubeTripletLine(raw)) {
      pointCount++;
      continue;
    }
    const line = raw.trim();
    if (!line || line.charCodeAt(0) === 35) continue; // '#'

    if (line.startsWith('TITLE ')) {
      hasTitle = true;
      continue;
    }
    if (line.startsWith('LUT_3D_SIZE ')) {
      const parsed = Number(line.slice('LUT_3D_SIZE '.length).trim());
      if (!Number.isInteger(parsed)) {
        throw new Error(`Línea LUT_3D_SIZE malformada: "${line}".`);
      }
      lutSize = parsed;
      continue;
    }
    if (line === 'DOMAIN_MIN 0.0 0.0 0.0') {
      hasDomainMin = true;
      continue;
    }
    if (line === 'DOMAIN_MAX 1.0 1.0 1.0') {
      hasDomainMax = true;
      continue;
    }

    if (!isValidCubeTripletLine(line)) {
      throw new Error(`Tripleta RGB inválida en línea ${i + 1}: "${line}".`);
    }
    pointCount++;
  }

  if (!hasTitle) throw new Error('Falta cabecera TITLE en archivo .cube.');
  if (lutSize !== expectedSize) {
    throw new Error(`LUT_3D_SIZE esperado ${expectedSize}, recibido ${String(lutSize)}.`);
  }
  if (!hasDomainMin || !hasDomainMax) {
    throw new Error('Falta DOMAIN_MIN o DOMAIN_MAX en archivo .cube.');
  }

  const expectedPoints = expectedSize ** 3;
  if (pointCount !== expectedPoints) {
    throw new Error(`Se esperaban ${expectedPoints} puntos RGB, recibidos ${pointCount}.`);
  }

  return { size: lutSize, pointCount };
}

function fmtCubeChannel(val: number): string {
  if (!Number.isFinite(val)) {
    throw new Error(`Valor no finito en LUT 3D: ${val}`);
  }
  if (val <= 5e-7) return '0.000000';
  if (val >= 0.9999995) return '1.000000';
  const scaled = Math.round(val * 1_000_000);
  if (scaled <= 0) return '0.000000';
  if (scaled >= 1_000_000) return '1.000000';
  const s = String(scaled);
  switch (s.length) {
    case 6:
      return `0.${s}`;
    case 5:
      return `0.0${s}`;
    case 4:
      return `0.00${s}`;
    case 3:
      return `0.000${s}`;
    case 2:
      return `0.0000${s}`;
    default:
      return `0.00000${s}`;
  }
}

export function generateCube(recipe: StyleRecipe, size = LUT_3D_SIZE): string {
  const flat = evaluate3dLut(recipe, size);
  const expectedPoints = size ** 3;
  const lines = new Array<string>(4 + expectedPoints);

  lines[0] = `TITLE "${sanitizeCubeTitle(recipe.name)}"`;
  lines[1] = `LUT_3D_SIZE ${size}`;
  lines[2] = 'DOMAIN_MIN 0.0 0.0 0.0';
  lines[3] = 'DOMAIN_MAX 1.0 1.0 1.0';

  for (let i = 0; i < expectedPoints; i++) {
    const base = i * 3;
    lines[4 + i] =
      `${fmtCubeChannel(flat[base]!)} ${fmtCubeChannel(flat[base + 1]!)} ${fmtCubeChannel(flat[base + 2]!)}`;
  }

  const cubeText = `${lines.join('\n')}\n`;
  validateCubeText(cubeText, size);
  return cubeText;
}
