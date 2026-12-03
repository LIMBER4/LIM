# SPEC.md — Preset Bridge (Android Offline APK)

**Preset Bridge** es una aplicación móvil Android **100 % offline** (Vite + TypeScript + Capacitor APK) que convierte recetas JSON generadas por Gemini en archivos de color listos para producción sin servidor Python ni conexión a internet:
- **Presets `.xmp`** nativos para **Adobe Lightroom Mobile** / Camera Raw (PV 15.4) con soporte de deslizador de intensidad (`SupportsAmount="True"`) y Máscaras IA (`SUJETO_AI` + `FONDO_AI` invertida).
- **LUTs 3D `.cube` (`33x33x33`)** para **CapCut** y **DaVinci Resolve**, evaluadas en TypeScript puro con `Float32Array`.

---

## 1. Stack Tecnológico y Restricciones

- **Frontend & Core:** Vite + **TypeScript estricto** (`strict: true`, `noUncheckedIndexedAccess: true`) + **CSS local puro** (**0 CDNs**, 0 fuentes remotas, 0 dependencias de red).
- **Motor Colorimétrico y Fotometría Local:** TypeScript puro con `Float32Array` (LUT 3D `33x33x33`) y **HTML5 Canvas 2D** local para diagnóstico fotométrico de fotos de referencia sin salir del dispositivo.
- **Plantilla XMP Offline:** `src/assets/base_template.xmp` importada directamente en el bundle de Vite (`import baseTemplateXmp from '../assets/base_template.xmp?raw'`).
- **Persistencia Local:** **IndexedDB** nativa (Bóveda de recetas, estados de checklist y Backup/Restore JSON).
- **Empaquetado Android:** **Capacitor** (Android 11–16 / API 30–36) con `@capacitor/filesystem`, `@capacitor/share` y `@capacitor/clipboard` (con fallback automático en navegador web).
- **Pruebas y Auditoría:** **Vitest** (`jsdom`) para pruebas unitarias/integración y **Playwright** en viewport móvil **`390x844`** (0 errores de consola, 0 peticiones externas, 0 overflow horizontal).

---

## 2. Sistema Visual (Interfaz Neutra de Colorista)

- **Paleta acromática estricta (`R === G === B`):**
  - `#121212` (fondo principal)
  - `#1A1A1A` (tarjetas, paneles, barra de pestañas)
  - `#242424` (inputs, botones secundarios, chips)
  - `#2E2E2E` (bordes, divisores, hover)
  - **Prohibido** usar paletas `slate` o grises azulados.
- **Legibilidad numérica:** `font-variant-numeric: tabular-nums` en todos los valores numéricos, EV, porcentajes, contadores e indicadores fotométricos.
- **Ergonomía móvil (`390x844`):** operación con una sola mano, barra de navegación inferior de 3 pestañas, `touch-action: none` en sliders táctiles, áreas táctiles `>= 44x44 px` y soporte de áreas seguras (`env(safe-area-inset-*)`).

---

## 3. Estructura de Directorios Objetivo

```text
c:\Proyectos\preset-bridge-apk
├── SPEC.md
├── .gitignore
├── package.json                    # (Fase 1) Vite, TypeScript, Vitest, Playwright, Capacitor
├── tsconfig.json                   # (Fase 1) strict: true
├── vite.config.ts                  # (Fase 1) Bundle offline
├── capacitor.config.ts             # (Fase 3) AppId, webDir: dist
├── .agent/
│   ├── rules/
│   │   └── project-standards.md
│   └── skills/
│       ├── lightroom-xmp-expert/
│       │   ├── SKILL.md
│       │   └── references/base_template.xmp
│       ├── cube-lut-ts/SKILL.md
│       ├── capacitor-android-files/SKILL.md
│       ├── impeccable/
│       ├── emil-design-eng/
│       ├── gestures/
│       ├── animation-performance/
│       ├── test-driven-development/
│       ├── systematic-debugging/
│       ├── verification-before-completion/
│       └── webapp-testing/
├── src/
│   ├── assets/
│   │   └── base_template.xmp       # Plantilla verificada Lightroom Android (import ?raw)
│   ├── core/                       # (Fase 1) Motores puros sin DOM obligatorio
│   │   ├── types.ts                # Contrato StyleRecipe (+ manual_extras?: string[])
│   │   ├── recipeParser.ts         # Parseo tolerante Gemini + clamping + warnings
│   │   ├── preflight.ts            # Semáforo pre-vuelo + Proteger Piel + Suavizar + Intensidad 0–150 %
│   │   ├── xmpGenerator.ts         # Generador y validador .xmp (Lightroom Mobile + Máscaras IA)
│   │   ├── cubeGenerator.ts        # Motor colorimétrico Float32Array 33x33x33 .cube
│   │   ├── photometry.ts           # Análisis fotométrico local HTML5 Canvas
│   │   └── promptBuilder.ts        # Constructor de prompt 1-Tap con fotometría y esquema JSON
│   ├── storage/                    # (Fase 2) Bóveda IndexedDB + Backup/Restore JSON
│   │   └── vaultDb.ts
│   ├── platform/                   # (Fase 2/3) Exportación dual Android + Clipboard + fallback Web
│   │   └── fileBridge.ts
│   ├── ui/                         # (Fase 2) Vistas de las 3 pestañas y componentes puros
│   ├── styles/                     # (Fase 2) CSS local puro (#121212..#2E2E2E, tabular-nums)
│   └── main.ts                     # (Fase 2) Entrada de la app
├── tests/                          # (Fase 1/2) Vitest (jsdom) + Playwright (390x844)
└── android/                        # (Fase 3) Proyecto nativo Capacitor Android
```

---

## 4. Arquitectura Funcional: 3 Pestañas + 4 Extras

### Pestaña 1 — **Convertir**
Flujo principal de transformación `JSON de Gemini → .xmp / .cube`:
1. **Entrada rápida de receta:**
   - Botón **"Pegar JSON"** (1-tap desde `@capacitor/clipboard` / web) + `<textarea>` editable y botón "Limpiar".
   - Parseo tolerante (bloques ```` ```json ````, texto conversacional envolvente, *trailing commas*, BOM/caracteres invisibles), completado de campos opcionales con neutros, clamping estricto y lista transparente de `warnings`.
2. **Extra 1 — Semáforo Pre-Vuelo + Suavizar / Proteger Piel + Intensidad `0–150 %`:**
   - **Semáforo Pre-Vuelo (Verde / Ámbar / Rojo):** evalúa riesgos de la receta antes de exportar:
     - **Piel:** alerta si `hsl.orange.sat > +25`, `|hsl.orange.hue| > 15` o `|hsl.red.hue| > 20` (riesgo fuera de la línea saludable de piel `15°–32°`).
     - **Exposición y Rango Dinámico:** alerta si `|exposure| > 1.5`, extremos de `blacks`/`whites`/`contrast` o curva RGB agresiva con riesgo de aplastamiento/quemado.
     - **Color y Máscaras:** alerta si saturación/vibrance o deltas locales `SUJETO_AI`/`FONDO_AI` son excesivos.
   - **Acciones 1-Tap no destructivas:**
     - **Proteger Piel:** recorta `hsl.orange.sat <= +15`, atenúa derivas agresivas de `hsl.orange.hue` / `hsl.red.hue` y equilibra luminancia naranja.
     - **Suavizar Look:** escala los ajustes intensos (~70 %) preservando el carácter cromático original.
     - **Restaurar Original:** vuelve exactamente a la receta parseada inicial.
   - **Slider de Intensidad (`0–150 %`, default `100 %`):** control táctil con `touch-action: none` y lectura en `tabular-nums`. Escala proporcionalmente los deltas de la receta efectiva (con clamping de seguridad por encima del `100 %`) tanto para `.xmp` como para `.cube`.
3. **Control de Máscaras IA (`SUJETO_AI` / `FONDO_AI`):**
   - Switch para activar/desactivar la inclusión de `<crs:MaskGroupBasedCorrections>` y vista resumida en `tabular-nums` de los deltas locales (`EV` y textura/claridad).
4. **Extra 4 — Checklist de `manual_extras`:**
   - Cuando `recipe.manual_extras` contiene ítems (viñeta, desenfoque de lente, filtros radiales, perfil de cámara u otras sugerencias de Gemini), se despliega una tarjeta interactiva con casillas marcables y contador `completados / total` (`tabular-nums`) para aplicar esos pasos manualmente en Lightroom/CapCut tras importar el preset.
5. **Acciones de Salida:**
   - **"Exportar .XMP (Lightroom)"**
   - **"Exportar .CUBE (Video)"**
   - **"Guardar en Bóveda"**

### Pestaña 2 — **Prompt**
Flujo de asistencia para obtener mejores JSONs de Gemini desde el teléfono:
1. **Extra 2 — Fotometría Local Canvas + Prompt 1-Tap:**
   - Selector local de foto de referencia (`image/*`) procesada en **HTML5 Canvas** 100 % offline (downscale acotado para velocidad y memoria en Android).
   - Extracción fotométrica local en `tabular-nums`:
     - Luminancia media y estimación de sesgo EV (subexpuesta / equilibrada / sobreexpuesta).
     - Porcentaje de píxeles en sombras, medios tonos y altas luces.
     - Clipping de negros (`< 3/255`, alerta `> 5.0 %`) y blancos (`> 252/255`, alerta `> 2.5 %`).
     - Temperatura/matiz estimado de la escena, saturación media y detección aproximada de presencia de tonos piel (`15°–32°`).
   - Opciones rápidas de intención creativa (retrato, editorial, cine, urbano, libre), toggle para solicitar Máscaras IA y toggle para solicitar `manual_extras`.
   - Vista previa del prompt generado (incluyendo telemetría fotométrica + contrato JSON exacto `StyleRecipe` con `manual_extras?: string[]`) y botón **"Copiar Prompt (1-Tap)"**.

### Pestaña 3 — **Bóveda**
Biblioteca personal 100 % offline del fotógrafo:
1. **Extra 3 — Bóveda IndexedDB con Backup / Restore:**
   - Base de datos **IndexedDB** local que guarda recetas con `id`, `createdAt`, `updatedAt`, `recipe`, `intensity`, `checkedExtras`, `favorite` y notas.
   - Búsqueda instantánea por nombre/categoría/tags y filtro de favoritos.
   - Acciones por receta: abrir en **Convertir**, exportar `.xmp` o `.cube` directamente, duplicar, marcar favorito o eliminar.
   - **Backup completo (.json):** exporta toda la Bóveda a un archivo JSON versionado (`schemaVersion: 1`) usando `fileBridge`.
   - **Restore (.json):** importa y valida un archivo de backup fusionando sin sobrescribir duplicados destructivamente y reportando el resumen (`importadas`, `actualizadas/omitidas`, `warnings`).

---

## 5. Reglas Exactas de Exportación (Contratos Inviolables)

### 5.1 Presets `.xmp` (Lightroom Mobile / ACR PV 15.4)
Detalle completo en `.agent/skills/lightroom-xmp-expert/SKILL.md`:
- Cabecera obligatoria en `<rdf:Description>`:
  - `crs:SupportsAmount="True"`
  - `crs:SupportsAmount2="True"`
  - `crs:ProcessVersion="15.4"`
  - `crs:PresetType="Normal"`, `crs:Cluster=""`, `crs:UUID="<UUIDv4 MAYÚSCULAS SIN GUIONES>"`, `crs:ToneCurveName2012="Custom"`, `crs:HasSettings="True"` y flags `Supports*`.
- **Balance de Blancos:**
  - `temp_delta === 0 && tint_delta === 0` → **omisión total** de atributos WB (`crs:WhiteBalance`, `crs:Temperature`, `crs:Tint`, `crs:IncrementalTemperature`, `crs:IncrementalTint`).
  - `temp_delta !== 0 || tint_delta !== 0` → emitir **solo** `crs:IncrementalTemperature` y `crs:IncrementalTint`, **sin `crs:WhiteBalance="Custom"`**.
- **Máscaras IA (`masks_hint.enabled === true`):**
  - Clonado **exclusivo** de `<crs:MaskGroupBasedCorrections>` desde `src/assets/base_template.xmp` (`?raw`).
  - Conversión de escala verificada:
    - `crs:LocalExposure2012` = `EV / 4.0`
    - `crs:LocalTexture` = `val / 100.0`
    - `crs:LocalClarity2012` = `val / 100.0`
  - Preservación estricta del casing en minúsculas:
    - `SUJETO_AI` → `crs:MaskInverted="false"`
    - `FONDO_AI` → `crs:MaskInverted="true"`
  - Si `masks_hint.enabled === false` → omitir por completo `<crs:MaskGroupBasedCorrections>`.
- **Validación XML obligatoria:** parsear con `DOMParser` y abortar si existe `<parsererror>`.

### 5.2 LUTs 3D `.cube` (`33x33x33`)
Detalle completo en `.agent/skills/cube-lut-ts/SKILL.md`:
- Motor en TypeScript puro (`Float32Array`), exactamente `35,937` puntos en orden estándar **R más rápido → G → B**.
- Pipeline: exposición linealizada (IEC 61966-2-1 + soft rolloff) + WB → recuperación tonal/dehaze/contraste → curva RGB PCHIP monótona (Fritsch-Carlson) → HSL 8 canales + vibrance con protección de piel + saturación → Color Grading 3 vías.
- **Exclusiones obligatorias:** jamás incluir `grain`, `masks_hint`, `texture`, `clarity` ni `manual_extras`.
- **Validación obligatoria:** cabecera (`TITLE`, `LUT_3D_SIZE 33`, `DOMAIN_MIN 0.0 0.0 0.0`, `DOMAIN_MAX 1.0 1.0 1.0`) y `35,937` tripletas con 6 decimales exactos en `[0.000000, 1.000000]`, sin `NaN` ni `-0.000000`.

### 5.3 Archivos y Portapapeles en Android 11–16 (Capacitor)
Detalle completo en `.agent/skills/capacitor-android-files/SKILL.md`:
- Sanitización de nombre garantizando extensión literal `.xmp` o `.cube` (nunca `.xmp.xml` ni `.cube.txt`).
- En Android nativo:
  1. Guardar copia persistente UTF-8 en `Directory.Documents` bajo `PresetBridge/<archivo>`.
  2. Guardar copia temporal UTF-8 en `Directory.Cache` y abrir menú nativo `@capacitor/share` con la URI de caché.
- En navegador web: descarga automática mediante `Blob` (`application/octet-stream` para `.xmp`/`.cube`) y `@capacitor/clipboard` con fallback automático (`navigator.clipboard` → `textarea` + `execCommand`).

---

## 6. Plan de Implementación por Fases

- [x] **Fase 0 — Preparación del Workspace, Skills, Reglas y SPEC**
  - Verificación de `node` (v20+), `npm` y `git`.
  - Migración de las 9 skills relevantes + copia de `src/assets/base_template.xmp`.
  - Creación de `cube-lut-ts` y `capacitor-android-files`; actualización de `lightroom-xmp-expert` (`manual_extras?: string[]`).
  - Creación de `.agent/rules/project-standards.md`, `SPEC.md`, `.gitignore` y commit inicial.
- [ ] **Fase 1 — Scaffold Vite + TypeScript Estricto + Motores Core (TDD con Vitest)**
  - Inicialización de proyecto Vite + TS + Vitest (`jsdom`).
  - Implementación y pruebas exhaustivas de `types.ts`, `recipeParser.ts`, `preflight.ts`, `xmpGenerator.ts`, `cubeGenerator.ts`, `photometry.ts` y `promptBuilder.ts`.
- [ ] **Fase 2 — UI Acromática Mobile-First (`390x844`), Bóveda IndexedDB y Auditoría Playwright**
  - Construcción de las 3 pestañas (**Convertir**, **Prompt**, **Bóveda**), CSS local puro (0 CDNs), `vaultDb.ts` (backup/restore) y `fileBridge.ts` (web + abstracción Capacitor).
  - Verificación completa Vitest + Playwright en `390x844` (0 errores consola/red, 0 overflow, flujos E2E).
- [ ] **Fase 3 — Integración Capacitor Android (API 30–36) y Empaquetado APK**
  - Instalación de `@capacitor/core`, `@capacitor/cli`, `@capacitor/android`, `@capacitor/filesystem`, `@capacitor/share`, `@capacitor/clipboard`.
  - Configuración `FileProvider` y `AndroidManifest.xml` (sin `MANAGE_EXTERNAL_STORAGE`), tests de contratos nativos y generación/verificación del proyecto Android APK.
