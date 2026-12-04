import { describe, expect, it } from 'vitest';
import { createNeutralRecipe } from '../src/core/schema';
import { buildXmpFilename, generateXmp, validateXmpXml } from '../src/core/xmpWriter';

const CRS_NS = 'http://ns.adobe.com/camera-raw-settings/1.0/';
const RDF_NS = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';

describe('xmpWriter (Adobe Lightroom Mobile / ACR PV 15.4)', () => {
  it('genera XML válido con cabecera obligatoria, SupportsAmount, Group Color Studio y omisión total de WB si deltas son 0', () => {
    const recipe = createNeutralRecipe({
      name: 'Editorial & Piel <2026>',
      basic: {
        ...createNeutralRecipe().basic,
        exposure: 0.25,
        temp_delta: 0,
        tint_delta: 0,
        contrast: 12,
        highlights: -18,
        shadows: 16,
        vibrance: 8,
        saturation: -4,
      },
      tone_curve_rgb: [
        [0, 0],
        [64, 58],
        [192, 200],
        [255, 255],
      ],
      hsl: {
        ...createNeutralRecipe().hsl,
        orange: { hue: 2, sat: -6, lum: 6 },
      },
      color_grading: {
        shadows: { hue: 205, sat: 8, lum: -2 },
        midtones: { hue: 35, sat: 5, lum: 1 },
        highlights: { hue: 42, sat: 6, lum: 1 },
        blending: 60,
        balance: -5,
      },
      grain: { amount: 12, size: 25, roughness: 50 },
    });

    const xmp = generateXmp(recipe);
    const doc = validateXmpXml(xmp);

    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);

    const desc = doc.getElementsByTagNameNS(RDF_NS, 'Description')[0];
    expect(desc).toBeDefined();

    // Cabecera obligatoria ACR PV 15.4
    expect(desc!.getAttributeNS(CRS_NS, 'PresetType')).toBe('Normal');
    expect(desc!.getAttributeNS(CRS_NS, 'SupportsAmount')).toBe('True');
    expect(desc!.getAttributeNS(CRS_NS, 'SupportsAmount2')).toBe('True');
    expect(desc!.getAttributeNS(CRS_NS, 'ProcessVersion')).toBe('15.4');
    expect(desc!.getAttributeNS(CRS_NS, 'ToneCurveName2012')).toBe('Custom');
    expect(desc!.getAttributeNS(CRS_NS, 'HasSettings')).toBe('True');
    expect(desc!.getAttributeNS(CRS_NS, 'UUID')).toMatch(/^[0-9A-F]{32}$/);

    // Ajustes básicos, HSL, Color Grading y Grano
    expect(desc!.getAttributeNS(CRS_NS, 'Exposure2012')).toBe('+0.25');
    expect(desc!.getAttributeNS(CRS_NS, 'Contrast2012')).toBe('+12');
    expect(desc!.getAttributeNS(CRS_NS, 'Highlights2012')).toBe('-18');
    expect(desc!.getAttributeNS(CRS_NS, 'HueAdjustmentOrange')).toBe('+2');
    expect(desc!.getAttributeNS(CRS_NS, 'SaturationAdjustmentOrange')).toBe('-6');
    expect(desc!.getAttributeNS(CRS_NS, 'LuminanceAdjustmentOrange')).toBe('+6');
    expect(desc!.getAttributeNS(CRS_NS, 'SplitToningShadowHue')).toBe('205');
    expect(desc!.getAttributeNS(CRS_NS, 'ColorGradeMidtoneHue')).toBe('35');
    expect(desc!.getAttributeNS(CRS_NS, 'ColorGradeBlending')).toBe('60');
    expect(desc!.getAttributeNS(CRS_NS, 'GrainAmount')).toBe('12');

    // Regla estricta WB: deltas 0 -> omisión total
    expect(desc!.hasAttributeNS(CRS_NS, 'WhiteBalance')).toBe(false);
    expect(desc!.hasAttributeNS(CRS_NS, 'Temperature')).toBe(false);
    expect(desc!.hasAttributeNS(CRS_NS, 'Tint')).toBe(false);
    expect(desc!.hasAttributeNS(CRS_NS, 'IncrementalTemperature')).toBe(false);
    expect(desc!.hasAttributeNS(CRS_NS, 'IncrementalTint')).toBe(false);

    // Nombre escapado y Group Color Studio
    const nameNode = doc.getElementsByTagNameNS(CRS_NS, 'Name')[0];
    expect(nameNode?.textContent?.trim()).toBe('Editorial & Piel <2026>');
    const groupNode = doc.getElementsByTagNameNS(CRS_NS, 'Group')[0];
    expect(groupNode?.textContent?.trim()).toBe('Color Studio');

    // Curva RGB
    const curveNode = doc.getElementsByTagNameNS(CRS_NS, 'ToneCurvePV2012')[0];
    const curveItems = Array.from(curveNode!.getElementsByTagNameNS(RDF_NS, 'li')).map(
      (li) => li.textContent?.trim()
    );
    expect(curveItems).toEqual(['0, 0', '64, 58', '192, 200', '255, 255']);
  });

  it('cuando temp_delta o tint_delta difieren de 0 escribe SOLO IncrementalTemperature e IncrementalTint sin WhiteBalance="Custom"', () => {
    const recipe = createNeutralRecipe({
      basic: {
        ...createNeutralRecipe().basic,
        temp_delta: 8,
        tint_delta: -3,
      },
    });

    const xmp = generateXmp(recipe);
    const doc = validateXmpXml(xmp);
    const desc = doc.getElementsByTagNameNS(RDF_NS, 'Description')[0]!;

    expect(desc.getAttributeNS(CRS_NS, 'IncrementalTemperature')).toBe('+8');
    expect(desc.getAttributeNS(CRS_NS, 'IncrementalTint')).toBe('-3');
    expect(desc.hasAttributeNS(CRS_NS, 'WhiteBalance')).toBe(false);
    expect(desc.hasAttributeNS(CRS_NS, 'Temperature')).toBe(false);
    expect(desc.hasAttributeNS(CRS_NS, 'Tint')).toBe(false);
    expect(xmp).not.toContain('WhiteBalance="Custom"');
  });

  it('clona MaskGroupBasedCorrections desde base_template.xmp, aplica escalas EV/4 y val/100 y preserva MaskInverted en minúsculas', () => {
    const recipe = createNeutralRecipe({
      masks_hint: {
        enabled: true,
        subject_exposure: 0.2,
        subject_texture: -5,
        subject_clarity: 10,
        background_exposure: -0.4,
        background_texture: 0,
        background_clarity: -15,
      },
    });

    const xmp = generateXmp(recipe);
    const doc = validateXmpXml(xmp);

    const maskGroups = doc.getElementsByTagNameNS(CRS_NS, 'MaskGroupBasedCorrections');
    expect(maskGroups).toHaveLength(1);

    const descriptions = Array.from(maskGroups[0]!.getElementsByTagNameNS(RDF_NS, 'Description'));
    const sujeto = descriptions.find(
      (d) => d.getAttributeNS(CRS_NS, 'CorrectionName') === 'SUJETO_AI'
    );
    const fondo = descriptions.find(
      (d) => d.getAttributeNS(CRS_NS, 'CorrectionName') === 'FONDO_AI'
    );

    expect(sujeto).toBeDefined();
    expect(fondo).toBeDefined();

    // Escalas exactas EV / 4.0 y val / 100.0 sin -0 ni notación científica
    expect(sujeto!.getAttributeNS(CRS_NS, 'LocalExposure2012')).toBe('0.05');
    expect(sujeto!.getAttributeNS(CRS_NS, 'LocalTexture')).toBe('-0.05');
    expect(sujeto!.getAttributeNS(CRS_NS, 'LocalClarity2012')).toBe('0.1');

    expect(fondo!.getAttributeNS(CRS_NS, 'LocalExposure2012')).toBe('-0.1');
    expect(fondo!.getAttributeNS(CRS_NS, 'LocalTexture')).toBe('0');
    expect(fondo!.getAttributeNS(CRS_NS, 'LocalClarity2012')).toBe('-0.15');

    // Integridad de atributos de máscara clonados de base_template.xmp
    const sujetoMask = sujeto!.getElementsByTagNameNS(RDF_NS, 'li')[0]!;
    const fondoMask = fondo!.getElementsByTagNameNS(RDF_NS, 'li')[0]!;

    expect(sujetoMask.getAttributeNS(CRS_NS, 'MaskSyncID')).toBe('E8986182E972493C9D2F037B12D2AAED');
    expect(sujetoMask.getAttributeNS(CRS_NS, 'MaskDigest')).toBe('CE378E89D97A1BA59D95AEDCFF320340');
    expect(sujetoMask.getAttributeNS(CRS_NS, 'MaskInverted')).toBe('false');

    expect(fondoMask.getAttributeNS(CRS_NS, 'MaskSyncID')).toBe('E8986182E972493C9D2F037B12D2AAED');
    expect(fondoMask.getAttributeNS(CRS_NS, 'MaskInverted')).toBe('true');
    expect(xmp).toContain('crs:MaskInverted="false"');
    expect(xmp).toContain('crs:MaskInverted="true"');
    expect(xmp).not.toContain('crs:MaskInverted="True"');
    expect(xmp).not.toContain('crs:MaskInverted="False"');
  });

  it('omite completamente MaskGroupBasedCorrections cuando masks_hint.enabled es false', () => {
    const recipe = createNeutralRecipe({
      masks_hint: {
        ...createNeutralRecipe().masks_hint,
        enabled: false,
        subject_exposure: 0.3,
        background_exposure: -0.3,
      },
    });

    const xmp = generateXmp(recipe);
    const doc = validateXmpXml(xmp);

    expect(doc.getElementsByTagNameNS(CRS_NS, 'MaskGroupBasedCorrections')).toHaveLength(0);
    expect(xmp).not.toContain('MaskGroupBasedCorrections');
    expect(xmp).not.toContain('SUJETO_AI');
    expect(xmp).not.toContain('FONDO_AI');
  });

  it('sanitiza el nombre de archivo garantizando extensión exacta .xmp sin doble extensión ni path traversal', () => {
    expect(buildXmpFilename('Editorial Cáli/da 2026!!')).toBe('Editorial_Cali_da_2026.xmp');
    expect(buildXmpFilename('../mi_look.xmp.xml')).toBe('mi_look.xmp');
    expect(buildXmpFilename('   ')).toBe('preset.xmp');
  });

  it('compila extras nativos (Viñeta, Desenfoque de lente IA, Detalle y Calibración) dentro del XML .xmp válido', () => {
    const recipe = createNeutralRecipe({
      name: 'Editorial Con Extras',
      extras: {
        vignette: {
          amount: -16,
          midpoint: 45,
          feather: 70,
          roundness: 10,
          style: 1,
          highlights: 15,
        },
        lens_blur: {
          enabled: true,
          amount: 28,
          bokeh_shape: 0,
          boost: 55,
        },
        detail: {
          sharpness: 45,
          sharpen_radius: 1.2,
          sharpen_detail: 30,
          sharpen_masking: 60,
          noise_luminance: 20,
          noise_color: 25,
        },
        calibration: {
          shadow_tint: -4,
          red_hue: 6,
          red_sat: -5,
          green_hue: 10,
          green_sat: -8,
          blue_hue: -12,
          blue_sat: 8,
        },
      },
    });

    const xmp = generateXmp(recipe);
    const doc = validateXmpXml(xmp);
    const desc = doc.getElementsByTagNameNS(RDF_NS, 'Description')[0]!;

    // Viñeta posterior al recorte
    expect(desc.getAttributeNS(CRS_NS, 'PostCropVignetteAmount')).toBe('-16');
    expect(desc.getAttributeNS(CRS_NS, 'PostCropVignetteMidpoint')).toBe('45');
    expect(desc.getAttributeNS(CRS_NS, 'PostCropVignetteFeather')).toBe('70');
    expect(desc.getAttributeNS(CRS_NS, 'PostCropVignetteRoundness')).toBe('+10');
    expect(desc.getAttributeNS(CRS_NS, 'PostCropVignetteStyle')).toBe('1');
    expect(desc.getAttributeNS(CRS_NS, 'PostCropVignetteHighlightContrast')).toBe('15');

    // Detalle (Enfoque y Ruido)
    expect(desc.getAttributeNS(CRS_NS, 'Sharpness')).toBe('45');
    expect(desc.getAttributeNS(CRS_NS, 'SharpenRadius')).toBe('+1.2');
    expect(desc.getAttributeNS(CRS_NS, 'SharpenDetail')).toBe('30');
    expect(desc.getAttributeNS(CRS_NS, 'SharpenEdgeMasking')).toBe('60');
    expect(desc.getAttributeNS(CRS_NS, 'LuminanceSmoothing')).toBe('20');
    expect(desc.getAttributeNS(CRS_NS, 'ColorNoiseReduction')).toBe('25');

    // Calibración de cámara
    expect(desc.getAttributeNS(CRS_NS, 'ShadowTint')).toBe('-4');
    expect(desc.getAttributeNS(CRS_NS, 'RedHue')).toBe('+6');
    expect(desc.getAttributeNS(CRS_NS, 'BlueHue')).toBe('-12');
    expect(desc.getAttributeNS(CRS_NS, 'BlueSaturation')).toBe('+8');

    // Desenfoque de lente IA (Lens Blur)
    const lensBlur = doc.getElementsByTagNameNS(CRS_NS, 'LensBlur')[0];
    expect(lensBlur).toBeDefined();
    const lbDesc = lensBlur!.getElementsByTagNameNS(RDF_NS, 'Description')[0]!;
    expect(lbDesc.getAttributeNS(CRS_NS, 'Version')).toBe('1');
    expect(lbDesc.getAttributeNS(CRS_NS, 'Active')).toBe('true');
    expect(lbDesc.getAttributeNS(CRS_NS, 'BlurAmount')).toBe('28');
    expect(lbDesc.getAttributeNS(CRS_NS, 'FocalRangeSource')).toBe('1');
    expect(lbDesc.getAttributeNS(CRS_NS, 'BokehShape')).toBe('0');
    expect(lbDesc.getAttributeNS(CRS_NS, 'HighlightsBoost')).toBe('55');
  });
});
