---
name: cube-lut-ts
description: Pure TypeScript (Float32Array) 3D LUT (.cube) colorimetric engine specification for Preset Bridge. Generates validated 33x33x33 (35,937 points, R-fastest -> G -> B order) Adobe/IRIDAS .cube LUTs compatible with CapCut and DaVinci Resolve completely offline, covering linearized exposure, white balance, tonal shaping/contrast, monotone Fritsch-Carlson PCHIP RGB curve, 8-channel HSL, and 3-way Color Grading while always omitting grain, masks, and spatial ops.
---

# Cube LUT 3D Engine (TypeScript Puro / `Float32Array`)

Esta skill define el motor colorimétrico 100 % offline en **TypeScript estricto** para generar archivos LUT 3D estándar Adobe/IRIDAS `.cube` (`33x33x33`) compatibles con **CapCut**, **DaVinci Resolve**, **Premiere Pro** y **Final Cut Pro**, ejecutándose directamente en WebView Android / navegador sin servidor Python ni dependencias externas.

**Regla de oro:** Un archivo `.cube` representa una función puntual $f: [0, 1]^3 \to [0, 1]^3$. **SIEMPRE** omitir operaciones espaciales o dependientes de segmentación (`grain`, `masks_hint`, `basic.texture`, `basic.clarity` y `manual_extras`) y validar estrictamente el texto `.cube` resultante antes de guardarlo o compartirlo.

---

## 1. Contrato de la Malla 3D (`33x33x33`)

- **Tamaño fijo:** `LUT_3D_SIZE = 33` → $33^3 = 35{,}937$ puntos RGB.
- **Buffer contiguo:** `Float32Array(35_937 * 3)` (`107_811` floats ≈ 431 KB en memoria).
- **Eje normalizado:** Para `i = 0..32`, `axis[i] = i / 32` (exactamente `0.0` en `i = 0` y `1.0` en `i = 32`).
- **Orden estándar obligatorio (R más rápido → G → B):**
  ```ts
  // Índice plano del punto (r, g, b):
  // idx = (b * size + g) * size + r
  // Offset en Float32Array: base = idx * 3
  for (let b = 0; b < size; b++) {
    const bv = b / (size - 1);
    for (let g = 0; g < size; g++) {
      const gv = g / (size - 1);
      for (let r = 0; r < size; r++) {
        const rv = r / (size - 1);
        const base = ((b * size + g) * size + r) * 3;
        lattice[base] = rv;
        lattice[base + 1] = gv;
        lattice[base + 2] = bv;
      }
    }
  }
  ```
- **Invariantes verificables de orden:**
  - Punto `0` (`r=0, g=0, b=0`): `(0.000000, 0.000000, 0.000000)`
  - Punto `1` (`r=1, g=0, b=0`): `(0.031250, 0.000000, 0.000000)` — **R varía primero**
  - Punto `33` (`r=0, g=1, b=0`): `(0.000000, 0.031250, 0.000000)` — **G varía segundo**
  - Punto `1089` (`r=0, g=0, b=1`): `(0.000000, 0.000000, 0.031250)` — **B varía último**
  - Punto `35936` (`r=32, g=32, b=32`): `(1.000000, 1.000000, 1.000000)`

---

## 2. Exclusiones Obligatorias y Fast-Path Neutro

Antes de evaluar el pipeline sobre la malla:
1. **Siempre ignorar:**
   - `recipe.grain` (`amount`, `size`, `roughness`)
   - `recipe.masks_hint` (`enabled`, `subject_*`, `background_*`)
   - `recipe.basic.texture` y `recipe.basic.clarity` (operadores espaciales)
   - `recipe.manual_extras` (instrucciones manuales)
2. **Escalado de intensidad (`0 % – 150 %`):**
   - Si el usuario seleccionó una intensidad distinta de `100 %`, aplicar el escalado sobre la receta efectiva (o interpolación lineal punto a punto entre identidad y LUT evaluada si está entre `0..100 %`, evitando inversiones cuando `> 100 %` escalando los parámetros de la receta con clamping seguro antes de evaluar el motor).
3. **Fast-path identidad:**
   - Si todos los parámetros cromáticos/tonales activos están en su valor neutro (`exposure === 0`, `temp_delta === 0`, `tint_delta === 0`, `contrast === 0`, `highlights === 0`, `shadows === 0`, `whites === 0`, `blacks === 0`, `dehaze === 0`, `vibrance === 0`, `saturation === 0`, curva identidad `[[0, 0], [255, 255]]`, HSL todo `0` y Color Grading con `sat === 0` y `lum === 0` en las 3 ruedas), devolver directamente la malla identidad sin introducir errores numéricos.

---

## 3. Pipeline Colorimétrico Exacto (`Float32Array`)

Cada punto `(r, g, b)` en `[0.0, 1.0]` atraviesa exactamente estas **5 etapas en orden fijo**, operando en aritmética flotante continua (sin cuantización intermedia a `uint8`):

### Etapa 1 — Exposición Linealizada y Balance de Blancos (sRGB ↔ Lineal)
1. **Transferencia IEC 61966-2-1 sRGB → Lineal:**
   - Para cada canal $c \in [0, 1]$:
     $$c_{\text{lin}} = \begin{cases} c / 12.92 & \text{si } c \le 0.04045 \\ ((c + 0.055) / 1.055)^{2.4} & \text{si } c > 0.04045 \end{cases}$$
2. **Ganancia EV y ganancias relativas de Balance de Blancos normalizadas por luminancia Rec. 709:**
   - $\text{evGain} = 2^{\text{exposure}}$
   - $t = \text{temp\_delta} / 100$, $n = \text{tint\_delta} / 100$
   - $g_R = \max(0.25, 1 + 0.35 t + 0.12 n)$
   - $g_G = \max(0.25, 1 - 0.18 n)$
   - $g_B = \max(0.25, 1 - 0.35 t + 0.12 n)$
   - $\text{norm} = 0.2126 g_R + 0.7152 g_G + 0.0722 g_B$
   - Ganancia final por canal: $K_c = (g_c / \text{norm}) \cdot \text{evGain}$.
3. **Aplicación y *soft highlight rolloff*:**
   - $c_{\text{lin}}' = c_{\text{lin}} \cdot K_c$.
   - Si $\text{evGain} > 1.0$ y $c_{\text{lin}}' > 0.92$:
     $$e = c_{\text{lin}}' - 0.92, \quad c_{\text{lin}}' = 0.92 + 0.08 \cdot \frac{e}{e + 0.08}$$
4. **Transferencia Lineal → sRGB:**
   - Clamping previo a $[0, 1]$, luego:
     $$c_{\text{srgb}} = \begin{cases} 12.92 \cdot c & \text{si } c \le 0.0031308 \\ 1.055 \cdot c^{1/2.4} - 0.055 & \text{si } c > 0.0031308 \end{cases}$$

### Etapa 2 — Recuperación Tonal, Dehaze Tonal y Contraste
Para cada canal $y \in [0, 1]$ (orden exacto):
1. **Shadows** (`shadows !== 0`):
   - $s = \text{shadows} / 100$
   - $y \leftarrow y + s \cdot 0.28 \cdot (1 - y)^2 \cdot (1 - (1 - y)^6) \cdot 2.2$
2. **Highlights** (`highlights !== 0`):
   - $hi = \text{highlights} / 100$
   - $y \leftarrow y + hi \cdot 0.28 \cdot y^2 \cdot (1 - y^6) \cdot 2.2$
3. **Blacks** (`blacks !== 0`):
   - $y \leftarrow y + (\text{blacks} / 100) \cdot 0.16 \cdot (1 - y)^3$
4. **Whites** (`whites !== 0`):
   - $y \leftarrow y + (\text{whites} / 100) \cdot 0.16 \cdot y^3$
5. **Dehaze (componente tonal)** (`dehaze !== 0`):
   - $d = \text{dehaze} / 100$
   - $y \leftarrow y - d \cdot 0.10 \cdot (1 - y)^{1.8} + d \cdot 0.12 \cdot y \cdot (1 - y) \cdot (y - 0.45)$
6. Clamp a $[0, 1]$.
7. **Contrast** (`contrast !== 0`):
   - $c = \text{contrast} / 100$
   - $y \leftarrow \text{clamp}(y + c \cdot 0.85 \cdot y \cdot (1 - y) \cdot (y - 0.5), 0, 1)$.

### Etapa 3 — Curva Tonal RGB (`tone_curve_rgb`, PCHIP Monótona)
- Normalizar los $N \in [2, 8]$ puntos $(x_k, y_k)$ de `0..255` a `[0.0, 1.0]` (estrictamente crecientes en $x$).
- Si $N = 2$: interpolación lineal acotada entre $(x_0, y_0)$ y $(x_1, y_1)$.
- Si $N \ge 3$: implementar **Fritsch-Carlson PCHIP** (Piecewise Cubic Hermite Interpolating Polynomial):
  - $h_k = x_{k+1} - x_k$, $\delta_k = (y_{k+1} - y_k) / \max(h_k, 10^{-12})$.
  - Pendientes interiores ($k = 1 \dots N-2$): si $\delta_{k-1} \cdot \delta_k > 0$, media armónica ponderada con $w_1 = 2 h_k + h_{k-1}$, $w_2 = h_k + 2 h_{k-1}$, $m_k = (w_1 + w_2) / (w_1 / \delta_{k-1} + w_2 / \delta_k)$; en caso contrario $m_k = 0$.
  - Pendientes en bordes ($m_0$, $m_{N-1}$): fórmula no centrada de 3 puntos; forzar $0$ si cambia de signo respecto a $\delta$ adyacente y acotar a $|3 \delta|$ si $\text{sign}(\delta_0) \neq \text{sign}(\delta_1)$.
  - Evaluar en cada segmento con las bases de Hermite ($h_{00}, h_{10}, h_{01}, h_{11}$) sobre $t = (x - x_k) / h_k$, clampeando extremos ($x \le x_0 \Rightarrow y_0$, $x \ge x_{N-1} \Rightarrow y_{N-1}$) y salida en $[0, 1]$.
- **Precomputación recomendada:** Precalcular una LUT 1D `Float32Array(1024)` (o evaluar el polinomio PCHIP directamente con fusión de Etapas 1–3 por canal) asegurando interpolación lineal suave entre muestras y **0 inversiones de tono**.

### Etapa 4 — HSL de 8 Canales + Vibrance (con Protección de Piel) + Saturation
Si algún canal HSL es distinto de `0` o `vibrance !== 0` o `saturation !== 0` o `dehaze !== 0`:
1. Convertir `(r, g, b)` en $[0, 1]$ a **HSV continuo**: $H \in [0, 360)$, $S \in [0, 1]$, $V \in [0, 1]$.
2. **Centros ACR de 8 canales** (en grados):
   `red: 0`, `orange: 30`, `yellow: 60`, `green: 120`, `aqua: 180`, `blue: 240`, `purple: 280`, `magenta: 320`.
3. **Base de pesos coseno suave:**
   - Para cada canal $i$ con vecinos cíclicos $c_{\text{prev}}$ y $c_{\text{next}}$, distancia angular con signo $\Delta \in (-180, 180]$:
     - Lado izquierdo ($-\text{leftSpan} < \Delta < 0$): $w_i = 0.5 - 0.5 \cos(\pi (1 + \Delta / \text{leftSpan}))$.
     - Lado derecho ($0 \le \Delta < \text{rightSpan}$): $w_i = 0.5 - 0.5 \cos(\pi (1 - \Delta / \text{rightSpan}))$.
     - Fuera del intervalo: $w_i = 0$.
   - (Se puede precalcular una tabla `Float32Array(8 * 360)` de resolución 1° con interpolación angular para velocidad constante.)
4. **Aplicación HSL:**
   - **Hue:** $H \leftarrow (H + \sum_i w_i \cdot \text{hue}_i \cdot 0.30) \bmod 360$ (siempre positivo en $[0, 360)$).
   - **Saturation:** $S \leftarrow \text{clamp}(S \cdot (1 + \sum_i w_i \cdot \text{sat}_i \cdot 0.0085), 0, 1)$.
   - **Luminance:** ponderada por croma $w_{\text{chroma}} = \min(1, S \cdot 1.5)$ para mantener grises neutros sin contaminación:
     $V \leftarrow \text{clamp}(V + (\sum_i w_i \cdot \text{lum}_i \cdot 0.0045) \cdot w_{\text{chroma}}, 0, 1)$.
5. **Vibrance con protección de tonos de piel (`15°–32°`):**
   - Distancia circular $d_{\text{skin}} = \min(|H - 24|, 360 - |H - 24|)$.
   - $w_{\text{skin}} = 1 - 0.65 \cdot \exp(-0.5 \cdot (d_{\text{skin}} / 16)^2)$.
   - $S \leftarrow \text{clamp}(S + (\text{vibrance} / 100) \cdot 0.55 \cdot S \cdot (1 - S) \cdot w_{\text{skin}}, 0, 1)$.
6. **Saturation global + aporte cromático de Dehaze:**
   - $\text{totalSat} = (\text{saturation} + \text{dehaze} \cdot 0.15) / 100$.
   - $S \leftarrow \text{clamp}(S \cdot \max(0, 1 + \text{totalSat}), 0, 1)$.
7. Reconvertir `(H, S, V)` → `(r, g, b)` en $[0, 1]$.

### Etapa 5 — Color Grading de 3 Vías (`shadows`, `midtones`, `highlights`)
Si alguna rueda tiene `sat > 0` o `lum !== 0`:
1. Luminancia BT.601: $Y = 0.299 r + 0.587 g + 0.114 b$.
2. Pesos zonales con `balance` (`-100..100`) y `blending` (`0..100`):
   - $\text{midCenter} = 0.5 - (\text{balance} / 100) \cdot 0.25$
   - $\text{blendExp} = 1.2 + (100 - \text{blending}) \cdot 0.025$
   - $w_{\text{sh}} = \text{clamp}((\text{midCenter} - Y) / \max(\text{midCenter}, 0.15), 0, 1)^{\text{blendExp}}$
   - $w_{\text{hi}} = \text{clamp}((Y - \text{midCenter}) / \max(1 - \text{midCenter}, 0.15), 0, 1)^{\text{blendExp}}$
   - $w_{\text{mid}} = \text{clamp}(1 - w_{\text{sh}} - w_{\text{hi}}, 0, 1)$
   - Guarda de extremos (protege negro `0` y blanco `1` puros):
     $g_{\text{end}} = \sqrt{\max(0, \sin(\pi Y))}$.
3. Vector de tinte RGB de media cero por rueda `(hue, sat)`:
   - Convertir `(hue % 360, 1, 1)` a RGB puro, restar su media aritmética `(r + g + b) / 3` para que el tinte no desplace la luminancia media, y escalar por `(sat / 100) * 0.28`.
4. Desplazamiento cromático y de luminancia:
   - $\Delta \text{rgb} = (w_{\text{sh}} \vec{T}_{\text{sh}} + w_{\text{mid}} \vec{T}_{\text{mid}} + w_{\text{hi}} \vec{T}_{\text{hi}}) \cdot g_{\text{end}}$
   - $\Delta L = (w_{\text{sh}} \frac{\text{lum}_{\text{sh}}}{100} + w_{\text{mid}} \frac{\text{lum}_{\text{mid}}}{100} + w_{\text{hi}} \frac{\text{lum}_{\text{hi}}}{100}) \cdot 0.14 \cdot g_{\text{end}}$
5. Salida final:
   - $r' = \text{clamp}(r + \Delta r + \Delta L, 0, 1)$ (análogo para $g', b'$).

---

## 4. Formato de Salida `.cube` y Validación Obligatoria

### 4.1 Cabecera y Serialización
```text
TITLE "Editorial Skin Warm"
LUT_3D_SIZE 33
DOMAIN_MIN 0.0 0.0 0.0
DOMAIN_MAX 1.0 1.0 1.0
0.000000 0.000000 0.000000
... (35,937 líneas en total)
1.000000 1.000000 1.000000
```
- Sanitizar `TITLE`: eliminar `\r`, `\n`, `\t`, `"` y colapsar espacios, truncando a máximo 80 caracteres (fallback `"Preset Bridge Look"`).
- Formateo de cada canal:
  ```ts
  function fmtCubeChannel(val: number): string {
    if (!Number.isFinite(val)) {
      throw new Error(`Non-finite LUT value: ${val}`);
    }
    const clamped = val <= 0 ? 0 : val >= 1 ? 1 : val;
    const clean = Math.abs(clamped) < 1e-7 ? 0 : clamped;
    return clean.toFixed(6);
  }
  ```
- Usar exclusivamente saltos de línea LF (`\n`) y terminar el archivo con `\n` en UTF-8 sin BOM.

### 4.2 Validador Estricto (`validateCubeText`)
Antes de guardar en disco, compartir o devolver el `.cube`, ejecutar obligatoriamente una validación que compruebe:
1. Cabecera presente y válida: `TITLE`, `LUT_3D_SIZE 33`, `DOMAIN_MIN 0.0 0.0 0.0`, `DOMAIN_MAX 1.0 1.0 1.0`.
2. Conteo exacto de **`35,937`** líneas de datos RGB.
3. Cada línea de datos tiene exactamente 3 tokens que cumplen `/^(?:0\.\d{6}|1\.000000)$/`:
   - Exactamente **6 decimales**.
   - Estrictamente dentro de **`[0.000000, 1.000000]`**.
   - **Cero `NaN`**, **cero `Infinity`**, **cero `-0.000000`**.
4. Si cualquier verificación falla, lanzar un error explícito y abortar la exportación.

---

## 5. Pruebas Unitarias Obligatorias (Vitest)

Toda implementación del motor `.cube` debe cubrir con tests automatizados:
1. **Identidad exacta:** Receta neutra produce `35,937` líneas idénticas a la malla de entrada (`error < 1e-6`).
2. **Orden R → G → B:** Verificar índices `0`, `1`, `32`, `33`, `1089` y `35936`.
3. **Exclusión garantizada:** Cambiar `grain`, `masks_hint`, `basic.texture`, `basic.clarity` o `manual_extras` produce exactamente la misma cadena `.cube` bit a bit.
4. **Monotonicidad PCHIP:** Evaluar curvas S pronunciadas y confirmar que la rampa acromática ($r = g = b$) no presenta inversiones de luminancia.
5. **Estabilidad extrema:** Recetas con todos los controles al máximo/mínimo (`exposure: ±4`, `contrast: ±100`, `hsl: ±100`, `color_grading.sat: 100`) pasan `validateCubeText` sin `NaN` ni valores fuera de `[0.000000, 1.000000]`.
6. **Rendimiento:** Generación y validación completa de `33x33x33` en tiempo fluido sin bloquear la UI.
