import baseTemplateRaw from '../assets/base_template.xmp?raw';
import { type HslChannelName, type StyleRecipe, cleanZero } from './schema';

export const X_NS = 'adobe:ns:meta/';
export const RDF_NS = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
export const CRS_NS = 'http://ns.adobe.com/camera-raw-settings/1.0/';

const HSL_EXPORT_MAP: ReadonlyArray<readonly [HslChannelName, string]> = [
  ['red', 'Red'],
  ['orange', 'Orange'],
  ['yellow', 'Yellow'],
  ['green', 'Green'],
  ['aqua', 'Aqua'],
  ['blue', 'Blue'],
  ['purple', 'Purple'],
  ['magenta', 'Magenta'],
];

const IMMUTABLE_MASK_ASSERTIONS: ReadonlyArray<readonly [string, string]> = [
  ['What', 'Mask/Image'],
  ['MaskName', 'Sujeto 1'],
  ['MaskSubType', '1'],
  ['MaskSyncID', 'E8986182E972493C9D2F037B12D2AAED'],
  ['MaskActive', 'true'],
];

export interface GenerateXmpOptions {
  uuid?: string;
  groupName?: string;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function generateUppercaseUuidV4(): string {
  if (typeof globalThis.crypto !== 'undefined') {
    if (typeof globalThis.crypto.randomUUID === 'function') {
      return globalThis.crypto.randomUUID().replace(/-/g, '').toUpperCase();
    }
    if (typeof globalThis.crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      globalThis.crypto.getRandomValues(bytes);
      bytes[6] = (bytes[6]! & 0x0f) | 0x40;
      bytes[8] = (bytes[8]! & 0x3f) | 0x80;
      let hex = '';
      for (const b of bytes) {
        hex += b.toString(16).padStart(2, '0');
      }
      return hex.toUpperCase();
    }
  }
  // Fallback RFC4122 v4 hex without hyphens
  let hex = '';
  for (let i = 0; i < 32; i++) {
    const nibble =
      i === 12
        ? 4
        : i === 16
          ? (Math.floor(Math.random() * 4) + 8)
          : Math.floor(Math.random() * 16);
    hex += nibble.toString(16);
  }
  return hex.toUpperCase();
}

function fmtExposure(val: number): string {
  const clean = cleanZero(val);
  const abs = Math.abs(clean).toFixed(2);
  return clean < 0 ? `-${abs}` : `+${abs}`;
}

function fmtSignedInt(val: number): string {
  const n = Math.round(cleanZero(val));
  if (n > 0) return `+${n}`;
  if (n === 0) return '0';
  return String(n);
}

function fmtSignedRadius(val: number): string {
  const clean = Math.max(0.5, Math.min(3.0, Math.round(val * 10) / 10));
  return `+${clean.toFixed(1)}`;
}

function fmtLocalFloat(val: number): string {
  const rounded = Math.round(val * 10000) / 10000;
  if (Math.abs(rounded) < 1e-9) {
    return '0';
  }
  const formatted = rounded.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
  return formatted === '' || formatted === '-0' ? '0' : formatted;
}

export function sanitizeFilenameSegment(input: string, fallback = 'preset'): string {
  const stripped = input
    .trim()
    .replace(/^(?:\.\.[\\/])+/, '')
    .replace(/(?:\.(?:xmp|xml|cube|txt|json))+$/i, '')
    .replace(/\.\.+/g, '_');

  const ascii = stripped
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, 64);

  return ascii || fallback;
}

export function buildXmpFilename(presetName: string): string {
  return `${sanitizeFilenameSegment(presetName, 'preset')}.xmp`;
}

function serializeDomElement(el: Element, indent: string): string {
  const tagName = el.tagName;
  const attrs: string[] = [];
  for (let i = 0; i < el.attributes.length; i++) {
    const attr = el.attributes[i]!;
    if (attr.name === 'xmlns' || attr.name.startsWith('xmlns:')) {
      continue;
    }
    attrs.push(`${attr.name}="${escapeXml(attr.value)}"`);
  }

  const childElements: Element[] = [];
  for (let i = 0; i < el.childNodes.length; i++) {
    const child = el.childNodes[i]!;
    if (child.nodeType === 1) {
      childElements.push(child as Element);
    }
  }

  const attrBlock =
    attrs.length === 0
      ? ''
      : attrs.length === 1
        ? ` ${attrs[0]}`
        : `\n${attrs.map((a) => `${indent} ${a}`).join('\n')}`;

  if (childElements.length === 0) {
    const text = (el.textContent ?? '').trim();
    if (!text) {
      return `${indent}<${tagName}${attrBlock}/>`;
    }
    return `${indent}<${tagName}${attrBlock}>${escapeXml(text)}</${tagName}>`;
  }

  const inner = childElements
    .map((child) => serializeDomElement(child, `${indent} `))
    .join('\n');
  return `${indent}<${tagName}${attrBlock}>\n${inner}\n${indent}</${tagName}>`;
}

function cloneAndPatchMaskGroup(recipe: StyleRecipe): string {
  const match = baseTemplateRaw.match(/<x:xmpmeta\b[\s\S]*<\/x:xmpmeta>/);
  const xmlBody = match ? match[0] : baseTemplateRaw.trim();
  const templateDoc = new DOMParser().parseFromString(xmlBody, 'application/xml');
  if (templateDoc.getElementsByTagName('parsererror').length > 0) {
    throw new Error('base_template.xmp no pudo parsearse como XML válido.');
  }

  const maskGroupOrig = templateDoc.getElementsByTagNameNS(CRS_NS, 'MaskGroupBasedCorrections')[0];
  if (!maskGroupOrig) {
    throw new Error('base_template.xmp no contiene <crs:MaskGroupBasedCorrections>.');
  }

  const maskGroup = maskGroupOrig.cloneNode(true) as Element;
  const descriptions = Array.from(maskGroup.getElementsByTagNameNS(RDF_NS, 'Description'));

  let sujeto: Element | undefined;
  let fondo: Element | undefined;
  for (const desc of descriptions) {
    const cname = desc.getAttributeNS(CRS_NS, 'CorrectionName');
    if (cname === 'SUJETO_AI') sujeto = desc;
    if (cname === 'FONDO_AI') fondo = desc;
  }

  if (!sujeto || !fondo) {
    throw new Error('La plantilla base_template.xmp carece de SUJETO_AI o FONDO_AI.');
  }

  const mh = recipe.masks_hint;
  sujeto.setAttributeNS(CRS_NS, 'crs:LocalExposure2012', fmtLocalFloat(mh.subject_exposure / 4.0));
  sujeto.setAttributeNS(CRS_NS, 'crs:LocalTexture', fmtLocalFloat(mh.subject_texture / 100.0));
  sujeto.setAttributeNS(CRS_NS, 'crs:LocalClarity2012', fmtLocalFloat(mh.subject_clarity / 100.0));

  fondo.setAttributeNS(CRS_NS, 'crs:LocalExposure2012', fmtLocalFloat(mh.background_exposure / 4.0));
  fondo.setAttributeNS(CRS_NS, 'crs:LocalTexture', fmtLocalFloat(mh.background_texture / 100.0));
  fondo.setAttributeNS(CRS_NS, 'crs:LocalClarity2012', fmtLocalFloat(mh.background_clarity / 100.0));

  // Verificación estricta de integridad sobre los nodos clonados
  const verifyMaskNode = (corr: Element, expectedInverted: 'false' | 'true', label: string): void => {
    const masksWrap = corr.getElementsByTagNameNS(CRS_NS, 'CorrectionMasks')[0];
    const maskLi = masksWrap?.getElementsByTagNameNS(RDF_NS, 'li')[0];
    if (!maskLi) {
      throw new Error(`Falta <crs:CorrectionMasks>/<rdf:Seq>/<rdf:li> en ${label}.`);
    }
    for (const [attrLocal, expectedValue] of IMMUTABLE_MASK_ASSERTIONS) {
      const actual = maskLi.getAttributeNS(CRS_NS, attrLocal);
      if (actual !== expectedValue) {
        throw new Error(
          `Integridad de máscara alterada en ${label}: crs:${attrLocal}="${String(actual)}" != "${expectedValue}".`
        );
      }
    }
    const inv = maskLi.getAttributeNS(CRS_NS, 'MaskInverted');
    if (inv !== expectedInverted) {
      throw new Error(
        `${label} debe preservar crs:MaskInverted="${expectedInverted}" (recibido "${String(inv)}").`
      );
    }
  };

  verifyMaskNode(sujeto, 'false', 'SUJETO_AI');
  verifyMaskNode(fondo, 'true', 'FONDO_AI');

  return serializeDomElement(maskGroup, '   ');
}

export function validateXmpXml(xmpXml: string): Document {
  const doc = new DOMParser().parseFromString(xmpXml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error('El XML .xmp generado falló la validación estricta de DOMParser.');
  }
  const desc = doc.getElementsByTagNameNS(RDF_NS, 'Description')[0];
  if (!desc) {
    throw new Error('El XML .xmp generado no contiene <rdf:Description>.');
  }
  if (
    desc.getAttributeNS(CRS_NS, 'SupportsAmount') !== 'True' ||
    desc.getAttributeNS(CRS_NS, 'SupportsAmount2') !== 'True' ||
    desc.getAttributeNS(CRS_NS, 'ProcessVersion') !== '15.4'
  ) {
    throw new Error('El XML .xmp generado incumple la cabecera obligatoria ACR PV 15.4.');
  }
  if (desc.hasAttributeNS(CRS_NS, 'WhiteBalance')) {
    throw new Error('El XML .xmp no debe incluir crs:WhiteBalance.');
  }
  return doc;
}

export function generateXmp(recipe: StyleRecipe, options?: GenerateXmpOptions): string {
  const uuid = (options?.uuid ?? generateUppercaseUuidV4()).replace(/-/g, '').toUpperCase();
  if (!/^[0-9A-F]{32}$/.test(uuid)) {
    throw new Error(`UUID inválido para preset XMP: "${uuid}".`);
  }
  const groupName = options?.groupName?.trim() || 'Color Studio';

  const b = recipe.basic;
  const cg = recipe.color_grading;

  const attrs: Array<[string, string]> = [
    ['rdf:about', ''],
    ['crs:PresetType', 'Normal'],
    ['crs:Cluster', ''],
    ['crs:UUID', uuid],
    ['crs:SupportsAmount2', 'True'],
    ['crs:SupportsAmount', 'True'],
    ['crs:SupportsColor', 'True'],
    ['crs:SupportsMonochrome', 'True'],
    ['crs:SupportsHighDynamicRange', 'True'],
    ['crs:SupportsNormalDynamicRange', 'True'],
    ['crs:SupportsSceneReferred', 'True'],
    ['crs:SupportsOutputReferred', 'True'],
    ['crs:ProcessVersion', '15.4'],
    ['crs:ToneCurveName2012', 'Custom'],
    ['crs:HasSettings', 'True'],
    // Ajustes básicos
    ['crs:Exposure2012', fmtExposure(b.exposure)],
    ['crs:Contrast2012', fmtSignedInt(b.contrast)],
    ['crs:Highlights2012', fmtSignedInt(b.highlights)],
    ['crs:Shadows2012', fmtSignedInt(b.shadows)],
    ['crs:Whites2012', fmtSignedInt(b.whites)],
    ['crs:Blacks2012', fmtSignedInt(b.blacks)],
    ['crs:Texture', fmtSignedInt(b.texture)],
    ['crs:Clarity2012', fmtSignedInt(b.clarity)],
    ['crs:Dehaze', fmtSignedInt(b.dehaze)],
    ['crs:Vibrance', fmtSignedInt(b.vibrance)],
    ['crs:Saturation', fmtSignedInt(b.saturation)],
  ];

  // Regla estricta de Balance de Blancos:
  // - temp_delta === 0 && tint_delta === 0 -> omitir TODOS los atributos WB
  // - en caso contrario -> SOLO IncrementalTemperature e IncrementalTint (sin WhiteBalance="Custom")
  if (b.temp_delta !== 0 || b.tint_delta !== 0) {
    attrs.push(['crs:IncrementalTemperature', fmtSignedInt(b.temp_delta)]);
    attrs.push(['crs:IncrementalTint', fmtSignedInt(b.tint_delta)]);
  }

  // HSL 8 canales
  for (const [key, acrName] of HSL_EXPORT_MAP) {
    const ch = recipe.hsl[key];
    attrs.push([`crs:HueAdjustment${acrName}`, fmtSignedInt(ch.hue)]);
    attrs.push([`crs:SaturationAdjustment${acrName}`, fmtSignedInt(ch.sat)]);
    attrs.push([`crs:LuminanceAdjustment${acrName}`, fmtSignedInt(ch.lum)]);
  }

  // Color Grading 3 vías + Blending + Balance
  attrs.push(['crs:SplitToningShadowHue', String(Math.round(cg.shadows.hue))]);
  attrs.push(['crs:SplitToningShadowSaturation', String(Math.round(cg.shadows.sat))]);
  attrs.push(['crs:ColorGradeShadowLum', fmtSignedInt(cg.shadows.lum)]);
  attrs.push(['crs:ColorGradeMidtoneHue', String(Math.round(cg.midtones.hue))]);
  attrs.push(['crs:ColorGradeMidtoneSat', String(Math.round(cg.midtones.sat))]);
  attrs.push(['crs:ColorGradeMidtoneLum', fmtSignedInt(cg.midtones.lum)]);
  attrs.push(['crs:SplitToningHighlightHue', String(Math.round(cg.highlights.hue))]);
  attrs.push(['crs:SplitToningHighlightSaturation', String(Math.round(cg.highlights.sat))]);
  attrs.push(['crs:ColorGradeHighlightLum', fmtSignedInt(cg.highlights.lum)]);
  attrs.push(['crs:ColorGradeBlending', String(Math.round(cg.blending))]);
  attrs.push(['crs:SplitToningBalance', String(Math.round(cg.balance))]);

  // Grano
  attrs.push(['crs:GrainAmount', String(Math.round(recipe.grain.amount))]);
  attrs.push(['crs:GrainSize', String(Math.round(recipe.grain.size))]);
  attrs.push(['crs:GrainFrequency', String(Math.round(recipe.grain.roughness))]);

  // Extras nativos ACR (Viñeta, Detalle, Calibración)
  const extras = recipe.extras;
  if (extras?.vignette && extras.vignette.amount !== 0) {
    const v = extras.vignette;
    attrs.push(['crs:PostCropVignetteAmount', fmtSignedInt(v.amount)]);
    attrs.push(['crs:PostCropVignetteMidpoint', String(Math.round(v.midpoint))]);
    attrs.push(['crs:PostCropVignetteFeather', String(Math.round(v.feather))]);
    attrs.push(['crs:PostCropVignetteRoundness', fmtSignedInt(v.roundness)]);
    attrs.push(['crs:PostCropVignetteStyle', String(v.style)]);
    attrs.push(['crs:PostCropVignetteHighlightContrast', String(Math.round(v.highlights))]);
  }

  if (extras?.detail) {
    const d = extras.detail;
    if (d.sharpness > 0) {
      attrs.push(['crs:Sharpness', String(Math.round(d.sharpness))]);
      attrs.push(['crs:SharpenRadius', fmtSignedRadius(d.sharpen_radius)]);
      attrs.push(['crs:SharpenDetail', String(Math.round(d.sharpen_detail))]);
      attrs.push(['crs:SharpenEdgeMasking', String(Math.round(d.sharpen_masking))]);
    }
    if (d.noise_luminance > 0) {
      attrs.push(['crs:LuminanceSmoothing', String(Math.round(d.noise_luminance))]);
    }
    if (d.noise_color > 0) {
      attrs.push(['crs:ColorNoiseReduction', String(Math.round(d.noise_color))]);
    }
  }

  if (extras?.calibration && Object.values(extras.calibration).some((v) => v !== 0)) {
    const c = extras.calibration;
    attrs.push(['crs:ShadowTint', fmtSignedInt(c.shadow_tint)]);
    attrs.push(['crs:RedHue', fmtSignedInt(c.red_hue)]);
    attrs.push(['crs:RedSaturation', fmtSignedInt(c.red_sat)]);
    attrs.push(['crs:GreenHue', fmtSignedInt(c.green_hue)]);
    attrs.push(['crs:GreenSaturation', fmtSignedInt(c.green_sat)]);
    attrs.push(['crs:BlueHue', fmtSignedInt(c.blue_hue)]);
    attrs.push(['crs:BlueSaturation', fmtSignedInt(c.blue_sat)]);
  }

  const attrLines = attrs.map(([k, v]) => `   ${k}="${escapeXml(v)}"`).join('\n');

  const curveLines = recipe.tone_curve_rgb
    .map(([x, y]) => `     <rdf:li>${Math.round(x)}, ${Math.round(y)}</rdf:li>`)
    .join('\n');

  const maskBlock = recipe.masks_hint.enabled ? `\n${cloneAndPatchMaskGroup(recipe)}` : '';

  const lensBlurBlock =
    extras?.lens_blur && extras.lens_blur.enabled && extras.lens_blur.amount > 0
      ? `\n   <crs:LensBlur>
    <rdf:Description
     crs:Version="1"
     crs:Active="true"
     crs:BlurAmount="${Math.round(extras.lens_blur.amount)}"
     crs:FocalRange="0 0 100 100"
     crs:FocalRangeSource="1"
     crs:BokehShape="${Math.round(extras.lens_blur.bokeh_shape)}"
     crs:BokehShapeDetail="0"
     crs:HighlightsThreshold="50"
     crs:HighlightsBoost="${Math.round(extras.lens_blur.boost)}"
     crs:CatEyeAmount="0"
     crs:CatEyeScale="100"
     crs:BokehAspect="0"
     crs:BokehRotation="0"
     crs:SphericalAberration="0"/>
   </crs:LensBlur>`
      : '';

  const xmp = `<x:xmpmeta xmlns:x="${X_NS}" x:xmptk="Adobe XMP Core 7.0-c000 1.000000, 0000/00/00-00:00:00        ">
 <rdf:RDF xmlns:rdf="${RDF_NS}">
  <rdf:Description
   xmlns:crs="${CRS_NS}"
${attrLines}>
   <crs:Name>
    <rdf:Alt>
     <rdf:li xml:lang="x-default">${escapeXml(recipe.name)}</rdf:li>
    </rdf:Alt>
   </crs:Name>
   <crs:Group>
    <rdf:Alt>
     <rdf:li xml:lang="x-default">${escapeXml(groupName)}</rdf:li>
    </rdf:Alt>
   </crs:Group>
   <crs:ToneCurvePV2012>
    <rdf:Seq>
${curveLines}
    </rdf:Seq>
   </crs:ToneCurvePV2012>${maskBlock}${lensBlurBlock}
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
`;

  validateXmpXml(xmp);
  return xmp;
}
