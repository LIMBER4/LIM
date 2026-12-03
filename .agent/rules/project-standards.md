# Estándares del Proyecto — Preset Bridge (Android Offline APK)

Estas reglas son obligatorias en todas las fases de desarrollo de **Preset Bridge**. Ninguna entrega, refactorización o cierre de fase puede violar ninguno de estos requisitos.

## 1. Stack 100 % Offline y TypeScript Estricto
- **Bundler y Lenguaje:** **Vite** + **TypeScript estricto** (`"strict": true`, `"noUncheckedIndexedAccess": true`, cero `any` implícito).
- **Estilos:** **CSS local puro** (variables CSS nativas, cero frameworks con CDNs, **0 peticiones de red externas**, 0 fuentes remotas). La app debe funcionar íntegra en modo avión.
- **Sin backend:** Prohibido depender de servidores Python, APIs externas o conectividad a internet en tiempo de ejecución. Todo cálculo colorimétrico, fotometría Canvas, parseo JSON, generación `.xmp`/`.cube` y persistencia IndexedDB corre localmente en el dispositivo.
- **Plantilla XMP embebida:** Importar `src/assets/base_template.xmp` offline en el bundle de Vite mediante `?raw`.
- **Empaquetado móvil:** **Capacitor Android** (Android 11–16, API 30–36).

## 2. Paleta Acromática Neutra de Colorista (Zero Color Cast)
- Toda la interfaz **DEBE** construirse exclusivamente sobre grises acromáticos puros (`R === G === B`):
  - `#121212` — fondo principal / lienzo
  - `#1A1A1A` — superficies, tarjetas y barra de navegación
  - `#242424` — controles elevados, campos de texto y botones secundarios
  - `#2E2E2E` — bordes, separadores y estados activos/hover
- **Prohibido** usar paletas `slate`, `zinc` azulado o cualquier tono frío/cálido en fondos o superficies, ya que distorsionan la percepción visual del colorista.
- **Tipografía numérica:** Aplicar **`font-variant-numeric: tabular-nums`** obligatoriamente a todos los valores de parámetros, porcentajes de intensidad (`0–150 %`), métricas de fotometría y contadores de la Bóveda.

## 3. Arquitectura de Interfaz Mobile-First (`390x844`)
- Navegación inferior fija pensada para operación con una sola mano en viewport **`390x844`** con exactamente **3 pestañas**:
  1. **Convertir** (parseo JSON de Gemini, Semáforo pre-vuelo, Suavizar/Proteger Piel, Intensidad `0–150 %`, Checklist de `manual_extras`, exportación `.xmp` y `.cube`).
  2. **Prompt** (fotometría local en HTML5 Canvas + generador y copiado de Prompt 1-Tap).
  3. **Bóveda** (almacenamiento IndexedDB local con búsqueda, gestión y Backup/Restore JSON).
- Aplicar **`touch-action: none`** en el slider de Intensidad y controles deslizantes táctiles; garantizar objetivos táctiles `>= 44x44 px`, respeto de `env(safe-area-inset-*)` y **cero overflow horizontal** (`document.documentElement.scrollWidth <= window.innerWidth`).

## 4. Contrato Estricto de Presets `.xmp` (Lightroom Mobile / ACR PV 15.4)
- Prohibido inventar atributos, namespaces o escalas de Adobe Camera Raw. Seguir 100 % `.agent/skills/lightroom-xmp-expert/SKILL.md`.
- **Atributos obligatorios:** `crs:SupportsAmount="True"`, `crs:SupportsAmount2="True"`, `crs:ProcessVersion="15.4"`, `crs:PresetType="Normal"`, `crs:HasSettings="True"`, `crs:ToneCurveName2012="Custom"` y `crs:UUID` en mayúsculas sin guiones.
- **Regla estricta de Balance de Blancos:**
  - Si `temp_delta === 0` y `tint_delta === 0`: **omitir totalmente** todos los atributos WB (`crs:WhiteBalance`, `crs:Temperature`, `crs:Tint`, `crs:IncrementalTemperature`, `crs:IncrementalTint`).
  - Si `temp_delta !== 0` o `tint_delta !== 0`: escribir **únicamente** `crs:IncrementalTemperature` y `crs:IncrementalTint`, **sin `crs:WhiteBalance="Custom"`**.
- **Regla estricta de Máscaras IA (`SUJETO_AI` / `FONDO_AI`):**
  - Cuando `masks_hint.enabled === true`, clonar **exclusivamente** `<crs:MaskGroupBasedCorrections>` desde `src/assets/base_template.xmp` (`?raw`).
  - Escalar estrictamente `crs:LocalExposure2012 = EV / 4.0`, `crs:LocalTexture = val / 100.0` y `crs:LocalClarity2012 = val / 100.0` (evitando `-0` y notación científica).
  - Preservar intactos todos los identificadores/digests de máscara y el casing exacto en minúsculas: `crs:MaskInverted="false"` en `SUJETO_AI` y `crs:MaskInverted="true"` en `FONDO_AI`.
  - Cuando `masks_hint.enabled === false`, omitir por completo `<crs:MaskGroupBasedCorrections>`.
- **Validación XML:** Todo `.xmp` generado DEBE validarse con `DOMParser` (sin `<parsererror>`) antes de guardarse o compartirse.

## 5. Contrato Estricto de LUTs 3D `.cube` (`33x33x33`)
- Seguir 100 % `.agent/skills/cube-lut-ts/SKILL.md`.
- Motor colorimétrico en TypeScript puro (`Float32Array`) evaluando exactamente **35,937 puntos** en orden estándar **R más rápido → G → B**.
- Incluir exposición linealizada, WB, contraste/tonos, curva RGB PCHIP monótona, HSL 8 canales y Color Grading 3 vías; **omitir siempre** grano, máscaras IA, textura/claridad espacial y `manual_extras`.
- Validar estrictamente antes de exportar: 6 decimales en `[0.000000, 1.000000]`, sin `NaN`, sin `Infinity`, sin `-0.000000`.

## 6. Exportación y Portapapeles en Android 11–16 (Capacitor)
- Seguir 100 % `.agent/skills/capacitor-android-files/SKILL.md`.
- Prohibido corromper extensiones (nunca generar `.xmp.xml` ni `.cube.txt`).
- En plataforma nativa: guardar copia persistente UTF-8 en `Directory.Documents` (`PresetBridge/`) y copia temporal en `Directory.Cache` para abrir `@capacitor/share`.
- En navegador web: fallback automático de descarga (`application/octet-stream` para `.xmp`/`.cube`) y `@capacitor/clipboard` con fallback automático (`navigator.clipboard` / `textarea` + `execCommand`).

## 7. Verificación Obligatoria de Cierre de Fase
Ninguna fase de implementación se considera completada sin evidencia ejecutada de:
1. Chequeo de tipos TypeScript estricto (`tsc --noEmit`) con 0 errores.
2. Suite **Vitest** (`jsdom`) 100 % en verde (0 fallos).
3. Build de producción **Vite** sin errores ni referencias externas/CDN.
4. Verificación **Playwright** en viewport móvil **`390x844`** con **0 errores de consola** (`console.error` / `pageerror`), **0 fallos de red / 0 peticiones externas** y **0 overflow horizontal**, validando los flujos clave de las 3 pestañas.
