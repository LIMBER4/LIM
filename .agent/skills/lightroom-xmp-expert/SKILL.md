---
name: lightroom-xmp-expert
description: Expert specification for generating, parsing, validating, and calibrating Adobe Lightroom Mobile / Camera Raw (.xmp) presets with AI Subject and Inverted Background masks (SUJETO_AI / FONDO_AI), the StyleRecipe JSON contract for the Gemini Pro bridge, color engine simulation parity, and skin-tone/clipping quality guardrails.
---

# Lightroom XMP Expert & StyleRecipe Contract

Esta skill define la única fuente de verdad técnica para:
1. El contrato JSON `StyleRecipe` usado por **Preset Bridge** (UI TypeScript estricta, Bóveda IndexedDB, exportación `.xmp`/`.cube` y puente con Gemini).
2. La generación exacta y verificada de presets `.xmp` compatibles con **Adobe Lightroom Mobile** y **Adobe Camera Raw (PV 15.4)**, incluyendo las dos máscaras IA (`SUJETO_AI` + `FONDO_AI` invertida) clonadas exclusivamente desde `src/assets/base_template.xmp` (copia offline de `references/base_template.xmp` importada con `?raw` en Vite).
3. Las reglas de validación XML, guardrails de piel/clipping y parseo tolerante de respuestas JSON provenientes de Gemini.

**Regla de oro:** Prohibido inventar etiquetas, namespaces o escalas de Adobe Camera Raw. Todo `.xmp` generado DEBE parsear sin errores (`DOMParser` sin `<parsererror>` en navegador/jsdom).

---

## 1. Contrato JSON `StyleRecipe` (Exacto)

Todo estilo (UI, Bóveda IndexedDB, exportación `.xmp`/`.cube` y puente Gemini) se representa con este esquema TypeScript estricto:

```json
{
  "name": "Editorial Skin Warm",
  "category": "Retrato",
  "description": "Contraste suave con pieles protegidas y separación sutil sujeto/fondo.",
  "tags": ["retrato", "editorial", "piel-natural"],
  "basic": {
    "exposure": 0.15,
    "temp_delta": 4,
    "tint_delta": -2,
    "contrast": 8,
    "highlights": -18,
    "shadows": 16,
    "whites": -6,
    "blacks": -8,
    "texture": 5,
    "clarity": -4,
    "dehaze": 4,
    "vibrance": 8,
    "saturation": -5
  },
  "tone_curve_rgb": [
    [0, 0],
    [64, 58],
    [128, 132],
    [192, 198],
    [255, 255]
  ],
  "hsl": {
    "red":     { "hue": 0,  "sat": 0,  "lum": 0  },
    "orange":  { "hue": 2,  "sat": -6, "lum": 6  },
    "yellow":  { "hue": -8, "sat": -10, "lum": 0 },
    "green":   { "hue": 4,  "sat": -12, "lum": -4 },
    "aqua":    { "hue": 0,  "sat": -5, "lum": 0  },
    "blue":    { "hue": -4, "sat": -8, "lum": -4 },
    "purple":  { "hue": 0,  "sat": 0,  "lum": 0  },
    "magenta": { "hue": 0,  "sat": 0,  "lum": 0  }
  },
  "color_grading": {
    "shadows":    { "hue": 205, "sat": 8, "lum": -2 },
    "midtones":   { "hue": 35,  "sat": 5, "lum": 1  },
    "highlights": { "hue": 42,  "sat": 6, "lum": 1  },
    "blending": 60,
    "balance": -5
  },
  "grain": {
    "amount": 10,
    "size": 25,
    "roughness": 50
  },
  "masks_hint": {
    "enabled": true,
    "subject_exposure": 0.10,
    "subject_texture": -5,
    "subject_clarity": 5,
    "background_exposure": -0.10,
    "background_texture": -5,
    "background_clarity": -10
  },
  "manual_extras": [
    "Viñeta posterior al recorte: -14 (Punto medio 45, Desvanecer 70)",
    "Desenfoque de lente (Lens Blur): Cantidad 28, Bokeh circular",
    "Filtro radial suave sobre ojos: Exposición +0.15 EV, Claridad +8"
  ]
}
```

### Rangos y restricciones obligatorias del esquema

| Sección | Campo | Tipo | Rango | Notas |
|---|---|---|---|---|
| Raíz | `name` | `string` | 1..80 chars | Nombre visible del preset en UI y `<crs:Name>` |
| Raíz | `category` | `string` | 1..40 chars | Ej. `"Retrato"`, `"Editorial"`, `"Cine"`, `"Urbano"` |
| Raíz | `description` | `string` | 0..300 chars | Resumen breve del look |
| Raíz | `tags` | `string[]` | 0..10 items | Etiquetas cortas |
| Raíz | `manual_extras?` | `string[]` | Opcional, 0..12 items (máx. 180 chars c/u) | Ajustes manuales sugeridos por Gemini que Lightroom/CapCut requieren aplicar aparte (viñeta, desenfoque de lente, filtros radiales, recorte, etc.). Se muestra como checklist accionable en UI y **no** se inyecta en `.xmp` ni `.cube`. |
| `basic` | `exposure` | `number` | `-4.0 .. 4.0` | Pasos EV |
| `basic` | `temp_delta` | `number` (int) | `-100 .. 100` | Delta relativo de temperatura (`0` = sin tocar WB) |
| `basic` | `tint_delta` | `number` (int) | `-100 .. 100` | Delta relativo de matiz (`0` = sin tocar WB) |
| `basic` | `contrast`, `highlights`, `shadows`, `whites`, `blacks`, `texture`, `clarity`, `dehaze`, `vibrance`, `saturation` | `number` (int) | `-100 .. 100` | Sliders estándar ACR |
| `tone_curve_rgb` | pares `[x, y]` | `[number, number][]` | 2..8 puntos, `x, y ∈ 0..255` | Estrictamente ordenados por `x` ascendente sin `x` duplicados |
| `hsl` | `red`, `orange`, `yellow`, `green`, `aqua`, `blue`, `purple`, `magenta` | `{ hue, sat, lum }` | `-100 .. 100` cada uno | Los 8 canales siempre presentes |
| `color_grading` | `shadows`, `midtones`, `highlights` | `{ hue, sat, lum }` | `hue: 0..360`, `sat: 0..100`, `lum: -100..100` | Ruedas de color de 3 vías |
| `color_grading` | `blending` | `number` (int) | `0 .. 100` | Fusión entre zonas |
| `color_grading` | `balance` | `number` (int) | `-100 .. 100` | Balance sombras/altas luces |
| `grain` | `amount`, `size`, `roughness` | `number` (int) | `0 .. 100` | Textura de grano fílmico |
| `masks_hint` | `enabled` | `boolean` | default `true` | Controla inclusión de `<crs:MaskGroupBasedCorrections>` |
| `masks_hint` | `subject_exposure`, `background_exposure` | `number` | `-2.0 .. 2.0` | **En pasos EV reales de UI** (se dividen por `4.0` al exportar XMP) |
| `masks_hint` | `subject_texture`, `subject_clarity`, `background_texture`, `background_clarity` | `number` (int) | `-100 .. 100` | **En escala UI -100..100** (se dividen por `100.0` al exportar XMP) |

---

## 2. Mapeo Exacto Adobe Camera Raw (`.xmp`)

### 2.1 Cabecera obligatoria en `<rdf:Description>`
El contenedor raíz debe usar UTF-8 (sin BOM externo corrupto) con namespaces estándar:
- `xmlns:x="adobe:ns:meta/"`
- `xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"`
- `xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"`

Atributos **obligatorios** en `<rdf:Description rdf:about="">`:
- `crs:PresetType="Normal"`
- `crs:Cluster=""`
- `crs:UUID="<UUIDv4 sin guiones en MAYÚSCULAS>"` (ej. `crypto.randomUUID().replace(/-/g, '').toUpperCase()`)
- `crs:SupportsAmount2="True"`
- `crs:SupportsAmount="True"`
- `crs:SupportsColor="True"`
- `crs:SupportsMonochrome="True"`
- `crs:SupportsHighDynamicRange="True"`
- `crs:SupportsNormalDynamicRange="True"`
- `crs:SupportsSceneReferred="True"`
- `crs:SupportsOutputReferred="True"`
- `crs:ProcessVersion="15.4"`
- `crs:ToneCurveName2012="Custom"`
- `crs:HasSettings="True"`

### 2.2 Ajustes Básicos (`basic`)
- `crs:Exposure2012`: **siempre con signo y 2 decimales**, ej. `"+0.25"`, `"-0.30"`, `"+0.00"` (`f"{val:+.2f}"`).
- Enteros con signo explícito cuando son positivos (`+5`, `-5`, `0`):
  - `crs:Contrast2012` ← `basic.contrast`
  - `crs:Highlights2012` ← `basic.highlights`
  - `crs:Shadows2012` ← `basic.shadows`
  - `crs:Whites2012` ← `basic.whites`
  - `crs:Blacks2012` ← `basic.blacks`
  - `crs:Texture` ← `basic.texture`
  - `crs:Clarity2012` ← `basic.clarity`
  - `crs:Dehaze` ← `basic.dehaze`
  - `crs:Vibrance` ← `basic.vibrance`
  - `crs:Saturation` ← `basic.saturation`

### 2.3 Regla estricta de Balance de Blancos (`temp_delta`, `tint_delta`)
- **Si `temp_delta === 0` y `tint_delta === 0`:** **OMITIR TOTALMENTE** cualquier atributo de balance de blancos (`crs:WhiteBalance`, `crs:Temperature`, `crs:Tint`, `crs:IncrementalTemperature` y `crs:IncrementalTint`). Así el preset respeta el balance de blancos original de cada fotografía al aplicarlo en Lightroom Mobile.
- **Si `temp_delta !== 0` o `tint_delta !== 0`:** escribir **ÚNICAMENTE** los deltas relativos `crs:IncrementalTemperature` (`temp_delta`) y `crs:IncrementalTint` (`tint_delta`), **SIN incluir `crs:WhiteBalance="Custom"`** (ni `crs:Temperature` / `crs:Tint` absolutos). Esto preserva ajustes relativos seguros sobre fotos RAW/DNG y JPEG en Lightroom Mobile.

### 2.4 HSL (8 canales)
Para cada `{Color}` en `[Red, Orange, Yellow, Green, Aqua, Blue, Purple, Magenta]`:
- `crs:HueAdjustment{Color}` ← `hsl.{color}.hue`
- `crs:SaturationAdjustment{Color}` ← `hsl.{color}.sat`
- `crs:LuminanceAdjustment{Color}` ← `hsl.{color}.lum`

### 2.5 Color Grading (3 vías + Blending + Balance)
- Sombras:
  - `crs:SplitToningShadowHue` ← `color_grading.shadows.hue` (`0..360`)
  - `crs:SplitToningShadowSaturation` ← `color_grading.shadows.sat` (`0..100`)
  - `crs:ColorGradeShadowLum` ← `color_grading.shadows.lum` (`-100..100`)
- Medios tonos:
  - `crs:ColorGradeMidtoneHue` ← `color_grading.midtones.hue` (`0..360`)
  - `crs:ColorGradeMidtoneSat` ← `color_grading.midtones.sat` (`0..100`)
  - `crs:ColorGradeMidtoneLum` ← `color_grading.midtones.lum` (`-100..100`)
- Altas luces:
  - `crs:SplitToningHighlightHue` ← `color_grading.highlights.hue` (`0..360`)
  - `crs:SplitToningHighlightSaturation` ← `color_grading.highlights.sat` (`0..100`)
  - `crs:ColorGradeHighlightLum` ← `color_grading.highlights.lum` (`-100..100`)
- Fusión y balance:
  - `crs:ColorGradeBlending` ← `color_grading.blending` (`0..100`)
  - `crs:SplitToningBalance` ← `color_grading.balance` (`-100..100`)

### 2.6 Grano (`grain`)
- `crs:GrainAmount` ← `grain.amount`
- `crs:GrainSize` ← `grain.size`
- `crs:GrainFrequency` ← `grain.roughness`

### 2.7 Curva RGB y Metadatos del Preset (elementos hijo de `<rdf:Description>`)
```xml
<crs:Name>
 <rdf:Alt>
  <rdf:li xml:lang="x-default">Editorial Skin Warm</rdf:li>
 </rdf:Alt>
</crs:Name>
<crs:Group>
 <rdf:Alt>
  <rdf:li xml:lang="x-default">Preset Bridge</rdf:li>
 </rdf:Alt>
</crs:Group>
<crs:ToneCurvePV2012>
 <rdf:Seq>
  <rdf:li>0, 0</rdf:li>
  <rdf:li>126, 132</rdf:li>
  <rdf:li>255, 255</rdf:li>
 </rdf:Seq>
</crs:ToneCurvePV2012>
```

### 2.8 Extras Nativos Compilables (`extras`)
Además de `manual_extras` (solo para pasos dependientes de posición como filtros radiales en ojos o recorte), `StyleRecipe.extras` compila directamente en `.xmp` las etiquetas verificadas de Camera Raw:
- **Viñeta posterior al recorte (`extras.vignette`, si `amount !== 0`):**
  - `crs:PostCropVignetteAmount` (`-100..100`), `crs:PostCropVignetteMidpoint` (`0..100`), `crs:PostCropVignetteFeather` (`0..100`), `crs:PostCropVignetteRoundness` (`-100..100`), `crs:PostCropVignetteStyle` (`1|2|3`), `crs:PostCropVignetteHighlightContrast` (`0..100`).
- **Desenfoque de lente IA (`extras.lens_blur`, si `enabled && amount > 0`):**
  - Bloque hijo `<crs:LensBlur><rdf:Description crs:Version="1" crs:Active="true" crs:BlurAmount="..." crs:FocalRange="0 0 100 100" crs:FocalRangeSource="1" crs:BokehShape="0..4" crs:BokehShapeDetail="0" crs:HighlightsThreshold="50" crs:HighlightsBoost="..." crs:CatEyeAmount="0" crs:CatEyeScale="100" crs:BokehAspect="0" crs:BokehRotation="0" crs:SphericalAberration="0"/></crs:LensBlur>` (`FocalRangeSource="1"` activa detección IA de sujeto en cada foto).
- **Detalle (`extras.detail`):**
  - `crs:Sharpness` (`0..150`), `crs:SharpenRadius` (`+0.5..+3.0`), `crs:SharpenDetail` (`0..100`), `crs:SharpenEdgeMasking` (`0..100`), `crs:LuminanceSmoothing` (`0..100`), `crs:ColorNoiseReduction` (`0..100`).
- **Calibración (`extras.calibration`):**
  - `crs:ShadowTint`, `crs:RedHue`, `crs:RedSaturation`, `crs:GreenHue`, `crs:GreenSaturation`, `crs:BlueHue`, `crs:BlueSaturation` (`-100..100`).
- **Compatibilidad retroactiva:** `parseGeminiJson` extrae automáticamente viñeta, desenfoque de lente, enfoque y reducción de ruido si Gemini los entrega como texto dentro de `manual_extras`, dejándolos compilables en `.xmp`.

---

## 3. Regla Estricta y Verificada de Máscaras IA (`SUJETO_AI` y `FONDO_AI` invertida)

Esta estructura fue extraída y verificada empíricamente desde `entradas/plantilla_lr.dng` (Adobe Lightroom 12.0.11 Android, Camera Raw 19.0.1, ProcessVersion 15.4) y almacenada en `references/base_template.xmp`.

1. **Cuando `masks_hint.enabled === true`:**
   - Cargar y clonar **exclusivamente** el elemento `<crs:MaskGroupBasedCorrections>` desde `src/assets/base_template.xmp` (importado offline en Vite con `?raw`; réplica exacta de `references/base_template.xmp`). **Prohibido** construir el bloque de máscaras a mano o inventar digests/IDs.
   - Localizar los dos `<rdf:Description>` dentro de `<crs:MaskGroupBasedCorrections><rdf:Seq><rdf:li>` mediante su atributo:
     - `crs:CorrectionName="SUJETO_AI"`
     - `crs:CorrectionName="FONDO_AI"`
   - **PROHIBIDO modificar jamás** los siguientes atributos de las máscaras internas (`<crs:CorrectionMasks><rdf:Seq><rdf:li .../>`):
     - `crs:What="Mask/Image"`
     - `crs:MaskName="Sujeto 1"`
     - `crs:MaskSubType="1"`
     - `crs:MaskSyncID` (`"E8986182E972493C9D2F037B12D2AAED"`)
     - `crs:MaskActive="true"`
     - **Casing exacto en minúsculas de inversión:**
       - En `SUJETO_AI`: `crs:MaskInverted="false"` (minúsculas)
       - En `FONDO_AI`: `crs:MaskInverted="true"` (minúsculas — **NUNCA** cambiar a `"True"` ni quitar el atributo)
   - **Actualizar únicamente** los 3 parámetros locales en cada corrección usando la **conversión de escala real verificada en `base_template.xmp`**:
     - `crs:LocalExposure2012` = `round(exposure_ev / 4.0, 4)`
       - Ejemplo verificado: `+0.10 EV` → `"0.025"`, `-0.10 EV` → `"-0.025"`, `+0.40 EV` → `"0.1"`.
     - `crs:LocalTexture` = `round(texture_ui / 100.0, 4)`
       - Ejemplo verificado: `-5` → `"-0.05"`, `+10` → `"0.1"`.
     - `crs:LocalClarity2012` = `round(clarity_ui / 100.0, 4)`
       - Ejemplo verificado: `+5` → `"0.05"`, `-10` → `"-0.1"`.
   - Formatear cada número evitando `-0.0` y notación científica (ej. `0` → `"0"`, `0.025` → `"0.025"`, `-0.1` → `"-0.1"`).

2. **Cuando `masks_hint.enabled == false`:**
   - **Omitir completamente** el elemento `<crs:MaskGroupBasedCorrections>` del `.xmp` resultante.

### 3.1 Bloque XML de fallback limpio (si `references/base_template.xmp` no existe)
```xml
<crs:MaskGroupBasedCorrections>
 <rdf:Seq>
  <rdf:li>
   <rdf:Description
    crs:What="Correction"
    crs:CorrectionAmount="1"
    crs:CorrectionActive="true"
    crs:CorrectionName="SUJETO_AI"
    crs:CorrectionSyncID="40215735B4994127A131790A2783F556"
    crs:LocalExposure2012="0.025"
    crs:LocalClarity2012="0.05"
    crs:LocalTexture="-0.05"
    crs:LocalCurveRefineSaturation="100">
    <crs:CorrectionMasks>
     <rdf:Seq>
      <rdf:li
       crs:What="Mask/Image"
       crs:MaskActive="true"
       crs:MaskName="Sujeto 1"
       crs:MaskBlendMode="0"
       crs:MaskInverted="false"
       crs:MaskSyncID="E8986182E972493C9D2F037B12D2AAED"
       crs:MaskValue="1"
       crs:MaskVersion="1"
       crs:MaskSubType="1"
       crs:ReferencePoint="0.787109 0.111979"
       crs:InputDigest="754489D1EF2230A944173A8424E87D82"
       crs:InputDigestVersion="2"
       crs:LocalInputDigest="F377B94B17490A5FD99B37E4BA0D05AE"
       crs:LocalInputDigestVersion="1"
       crs:MaskDigest="CE378E89D97A1BA59D95AEDCFF320340"
       crs:WholeImageArea="0/1,0/1,1920/1,2560/1"
       crs:Origin="547,0"
       crs:FullMaskSize="2560,1920"
       crs:ModelVersion="318769633"/>
     </rdf:Seq>
    </crs:CorrectionMasks>
   </rdf:Description>
  </rdf:li>
  <rdf:li>
   <rdf:Description
    crs:What="Correction"
    crs:CorrectionAmount="1"
    crs:CorrectionActive="true"
    crs:CorrectionName="FONDO_AI"
    crs:CorrectionSyncID="6B8E84A741C14004B39D4FC914C14F45"
    crs:LocalExposure2012="-0.025"
    crs:LocalClarity2012="-0.1"
    crs:LocalTexture="-0.05"
    crs:LocalCurveRefineSaturation="100">
    <crs:CorrectionMasks>
     <rdf:Seq>
      <rdf:li
       crs:What="Mask/Image"
       crs:MaskActive="true"
       crs:MaskName="Sujeto 1"
       crs:MaskBlendMode="0"
       crs:MaskInverted="true"
       crs:MaskSyncID="E8986182E972493C9D2F037B12D2AAED"
       crs:MaskValue="1"
       crs:MaskVersion="1"
       crs:MaskSubType="1"
       crs:ReferencePoint="0.787109 0.111979"
       crs:InputDigest="754489D1EF2230A944173A8424E87D82"
       crs:InputDigestVersion="2"
       crs:LocalInputDigest="F377B94B17490A5FD99B37E4BA0D05AE"
       crs:LocalInputDigestVersion="1"
       crs:MaskDigest="CE378E89D97A1BA59D95AEDCFF320340"
       crs:WholeImageArea="0/1,0/1,1920/1,2560/1"
       crs:Origin="547,0"
       crs:FullMaskSize="2560,1920"
       crs:ModelVersion="318769633"/>
     </rdf:Seq>
    </crs:CorrectionMasks>
   </rdf:Description>
  </rdf:li>
 </rdf:Seq>
</crs:MaskGroupBasedCorrections>
```

### 3.2 Validación XML Obligatoria
Antes de escribir en `Directory.Documents`, `Directory.Cache` o descargar como `Blob` (`application/octet-stream`):
```ts
const parsed = new DOMParser().parseFromString(xmpXmlStr, 'application/xml');
if (parsed.getElementsByTagName('parsererror').length > 0) {
  throw new Error('Generated XMP XML failed strict DOMParser validation');
}
```
Si falla el parseo o alguna aserción de integridad (`crs:SupportsAmount="True"`, `crs:SupportsAmount2="True"`, `crs:ProcessVersion="15.4"`, regla WB o casing de `crs:MaskInverted`), abortar la exportación con error explícito y nunca entregar un `.xmp` malformado.

---

## 4. Simulación de Color y Guardrails de Calidad

### 4.1 Orden del pipeline colorimétrico (`.cube` / TypeScript `Float32Array`)
Para mantener coherencia visual entre la exportación `.xmp` en Lightroom Mobile y la LUT 3D `.cube` (`33x33x33`, ver `.agent/skills/cube-lut-ts/SKILL.md`):
1. Conversión a `Float32Array` lineal / sRGB normalizado `[0.0, 1.0]`.
2. Exposición (`2 ** exposure`) con *soft highlight rolloff* y Balance de Blancos (`temp_delta`, `tint_delta`).
3. Recuperación tonal (`highlights`, `shadows`, `whites`, `blacks`) + `dehaze` + `contrast`.
4. Curva tonal RGB (`tone_curve_rgb`, interpolación PCHIP monótona Fritsch-Carlson para evitar inversiones de tono).
5. Ajustes HSL de 8 canales con transición coseno suave en espacio HSV continuo + `vibrance` (protegiendo tonos piel) + `saturation`.
6. Color Grading de 3 vías (`shadows`, `midtones`, `highlights`, `blending`, `balance`).
7. Grano orgánico (`grain`), microcontraste espacial (`texture`, `clarity`), máscaras IA (`masks_hint`) y `manual_extras` se **excluyen siempre** de la LUT 3D `.cube`.

### 4.2 Guardrails de Calidad (Telemetría + Semáforo)
- **Protección de Piel (Skin-Tone Line):**
  - Rango saludable de matiz de piel: **`15°–32°`** en rueda HSV/vectorscopio.
  - Disparar **alerta de piel** si el matiz medio del rostro/piel sale de `15°–32°` **o** si `hsl.orange.sat > +25`.
  - Acción "Auto-Proteger Piel": recorta `hsl.orange.sat` a un máximo seguro (≤ `+15`), atenúa derivas extremas de `hsl.orange.hue` / `hsl.red.hue` y devuelve el matiz facial al rango `15°–32°`.
- **Clipping de Negros:**
  - Píxeles con luminancia `< 3/255` (`< 0.0118`).
  - Disparar **alerta de negros aplastados** si supera **`5.0 %`** de la imagen.
- **Clipping de Blancos:**
  - Píxeles con luminancia `> 252/255` (`> 0.9882`).
  - Disparar **alerta de altas luces quemadas** si supera **`2.5 %`** de la imagen.

---

## 5. Parseo Robusto para el Puente con Gemini Pro

Cuando el usuario pega texto proveniente de Gemini Pro en el modal "Gemini Pro Bridge", el parser DEBE tolerar ruido conversacional sin fallar ni silenciar cambios:

1. **Extracción de JSON:**
   - Si existe bloque fenced ```` ```json ... ``` ```` o ```` ``` ... ``` ````, extraer primero ese contenido.
   - Si hay texto libre antes/después sin fences, localizar el primer objeto JSON balanceado `{ ... }` respetando comillas y escapes.
2. **Saneamiento sintáctico:**
   - Eliminar *trailing commas* antes de `}` o `]` fuera de strings literales.
   - Eliminar BOM o caracteres invisibles de control al inicio/fin.
3. **Normalización, Clamping y Reporte de Warnings:**
   - Completar campos opcionales faltantes con valores neutros del contrato (`0`, `masks_hint.enabled = true`, curva `[[0, 0], [255, 255]]`, los 8 canales HSL).
   - Normalizar `manual_extras`: campo opcional (`string[]`). Si falta o es `null`, omitirlo o devolver `[]`; si llega como `string` único, envolverlo en arreglo; recortar espacios, descartar entradas vacías, limitar a un máximo de `12` elementos y `180` caracteres por ítem reportando `warning` si se recorta.
   - Aplicar **clamping** estricto a cada campo numérico fuera de rango (ej. `exposure = 6.0` → `4.0`, `hsl.orange.sat = 140` → `100`, `subject_exposure = 3.5` → `2.0`).
   - Ordenar `tone_curve_rgb` por `x`, eliminar `x` duplicados y limitar a `2..8` puntos en `0..255`.
   - Devolver siempre `{ recipe: StyleRecipe, warnings: string[] }` indicando exactamente cada ajuste, clamping o corrección aplicada para transparencia total del usuario.
