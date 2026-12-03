---
name: capacitor-android-files
description: Android 11-16 (API 30-36) file export, native share, and clipboard rules for Capacitor apps (Preset Bridge). Prevents extension corruption (such as .xmp.xml or .cube.txt), saves persistent UTF-8 files in Directory.Documents/PresetBridge/, stages shareable copies in Directory.Cache for @capacitor/share, and provides automatic browser fallbacks for downloads and @capacitor/clipboard.
---

# Capacitor Android Files, Share & Clipboard (Android 11–16)

Esta skill define las reglas obligatorias de exportación de archivos (`.xmp`, `.cube`, backups `.json`), hoja nativa de compartir y portapapeles para **Preset Bridge** en **Android 11–16 (API 30–36)** con **Capacitor**, garantizando además fallback transparente en navegador web para desarrollo y pruebas Playwright.

---

## 1. Problema Crítico en Android: Corrupción de Extensiones (`.xmp.xml`, `.cube.txt`)

En Android 11–16, compartir o descargar archivos con MIME types genéricos de texto/XML hace que WebView, Chrome o gestores de descarga anexen una segunda extensión automática:
- `application/xml`, `text/xml` o `application/rdf+xml` → Android / navegadores renombran `preset.xmp` a **`preset.xmp.xml`**, lo que impide que **Adobe Lightroom Mobile** importe el archivo.
- `text/plain` → puede renombrar `look.cube` a **`look.cube.txt`**, rompiendo la importación en **CapCut** y **DaVinci Resolve**.

### Reglas estrictas para prevenir la corrupción
1. **Sanitización determinista del nombre:**
   - Normalizar acentos (`NFD` + eliminar diacríticos `[\u0300-\u036f]`).
   - Reemplazar espacios y caracteres no seguros por `_`, conservando solo `[A-Za-z0-9_-]`.
   - Eliminar cualquier intento de *path traversal* (`..`, `/`, `\`) y colapsar guiones bajos repetidos.
   - Anexar exactamente la extensión destino (`.xmp`, `.cube` o `.json`) una sola vez; nunca doble extensión.
2. **Escritura directa con extensión literal en UTF-8:**
   - En nativo (`@capacitor/filesystem`), escribir el contenido como texto `Encoding.UTF8` (sin BOM corrupto) en un archivo cuyo nombre termine exactamente en `.xmp` o `.cube`.
3. **MIME seguro en fallback Web:**
   - Para `.xmp` y `.cube`, crear `new Blob([content], { type: 'application/octet-stream' })` — **prohibido** usar `application/xml`, `text/xml` o `text/plain` en el `Blob` de descarga.
   - Para backups de Bóveda `.json`, usar `application/json;charset=utf-8`.

---

## 2. Flujo Dual Obligatorio en Android Nativo (`Capacitor.isNativePlatform()`)

Toda exportación de preset `.xmp` o LUT `.cube` en Android DEBE ejecutar dos escrituras complementarias antes de abrir el menú nativo:

### Paso 1 — Copia Persistente en `Directory.Documents` (`PresetBridge/`)
Guardar siempre una copia permanente accesible por el usuario desde su gestor de archivos del teléfono (`Documentos/PresetBridge/<archivo>`):

```ts
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';

const PERSISTENT_DIR = 'PresetBridge';
const persistentPath = `${PERSISTENT_DIR}/${safeFilename}`;

await Filesystem.writeFile({
  path: persistentPath,
  data: content,
  directory: Directory.Documents,
  encoding: Encoding.UTF8,
  recursive: true,
});
```

- **Resiliencia Scoped Storage (Android 11–16):**
  - En Android 11+, si el usuario reinstaló la APK y ya existe un archivo con el mismo nombre creado por una instalación anterior en `Documents/PresetBridge/`, `MediaStore`/Scoped Storage puede denegar la sobrescritura.
  - **Mitigación obligatoria:** Si `writeFile` en `Directory.Documents` falla por permiso/colisión, reintentar automáticamente con un sufijo único corto (`<base>_HHMMSS.<ext>`). Si aún falla en un OEM restrictivo, respaldar en `Directory.Data` (`PresetBridge/<archivo>`) y reportar la ruta real en el resultado para nunca perder el archivo ni bloquear la exportación.

### Paso 2 — Copia Temporal en `Directory.Cache` + Menú Nativo `@capacitor/share`
Para compartir con **Lightroom Mobile**, **CapCut**, **Files**, **Drive** u otra app sin errores `FileUriExposedException` ni `SecurityException`:

```ts
import { Share } from '@capacitor/share';

const cachePath = `share/${safeFilename}`;
const cached = await Filesystem.writeFile({
  path: cachePath,
  data: content,
  directory: Directory.Cache,
  encoding: Encoding.UTF8,
  recursive: true,
});

// Abrir hoja nativa de Android usando exclusivamente la URI del archivo en caché
await Share.share({
  title: safeFilename,
  dialogTitle: `Exportar ${safeFilename}`,
  files: [cached.uri],
});
```

### Reglas críticas de `@capacitor/share`
1. **Usar `Directory.Cache` para compartir:** `@capacitor/filesystem` + `FileProvider` otorgan permisos temporales `FLAG_GRANT_READ_URI_PERMISSION` de forma fiable desde `cache-path` hacia apps externas en Android 11–16.
2. **NO mezclar `text` largo ni `url` HTTP al compartir archivos:** Pasar solo `title`, `dialogTitle` y `files: [cached.uri]` (en versiones de `@capacitor/share` donde se requiera `url` para un único archivo local, usar `files: [cached.uri]` como primaria y validar compatibilidad en la versión instalada). Mezclar `text` provoca que algunas apps Android ignoren el archivo adjunto.
3. **Cancelación no es error fatal:** Si el usuario cierra la hoja de compartir (`"Share canceled"` o similar), capturar la excepción y devolver `{ mode: 'native', filename: safeFilename, savedPath: persistentPath, shared: false, cancelled: true }`. El usuario debe ver confirmación de que la copia persistente quedó guardada en `Documents/PresetBridge/`.
4. **No solicitar permisos invasivos:** Prohibido declarar `MANAGE_EXTERNAL_STORAGE` en `AndroidManifest.xml`. Si se declaran permisos legacy de almacenamiento, restringirlos estrictamente con `android:maxSdkVersion="29"`.

---

## 3. Fallback Automático en Navegador Web (`!Capacitor.isNativePlatform()`)

Cuando la app corre en navegador (desarrollo local Vite, pruebas Vitest/Playwright o uso PWA de escritorio):
1. Construir el `Blob` con `type: 'application/octet-stream'` (para `.xmp`/`.cube`) o `'application/json;charset=utf-8'` (para backup `.json`).
2. Crear `const url = URL.createObjectURL(blob)`.
3. Crear un elemento `<a>` temporal con `a.href = url`, `a.download = safeFilename`, `a.rel = 'noopener'`, `a.style.display = 'none'`.
4. Adjuntar a `document.body`, invocar `a.click()`, retirar del DOM y revocar `URL.revokeObjectURL(url)` diferido (`setTimeout(..., 1000)`) para evitar fallos en navegadores móviles lentos.
5. Devolver un contrato uniforme:
   ```ts
   export interface ExportFileResult {
     mode: 'native' | 'web';
     filename: string;
     savedPath: string;
     shared: boolean;
     cancelled: boolean;
   }
   ```

---

## 4. Portapapeles (`@capacitor/clipboard`) con Fallback Web Automático

### Escritura (`copyTextToClipboard(text: string): Promise<boolean>`)
Orden estricto de intento:
1. **Nativo (`Capacitor.isNativePlatform()`):**
   ```ts
   await Clipboard.write({ string: text });
   ```
2. **Web moderno (contexto seguro HTTPS / `localhost`):**
   ```ts
   if (navigator.clipboard?.writeText && window.isSecureContext) {
     await navigator.clipboard.writeText(text);
     return true;
   }
   ```
3. **Fallback universal (HTTP local, permisos restringidos o WebView sin Async Clipboard):**
   - Crear un `<textarea>` `readOnly` fuera de pantalla (`position: fixed; top: 0; left: 0; opacity: 0; pointer-events: none`), asignar `value = text`, añadir al DOM, ejecutar `focus()`, `select()`, `setSelectionRange(0, text.length)` y `document.execCommand('copy')`, y eliminar el nodo en `finally`.

### Lectura (`readTextFromClipboard(): Promise<string | null>`)
Usada en el botón **"Pegar JSON"** de la pestaña **Convertir**:
1. **Nativo:** `const { value } = await Clipboard.read(); return value ?? null;`
2. **Web:** intentar `await navigator.clipboard.readText()` dentro de `try/catch`; si el navegador bloquea la lectura sin gesto o permiso, devolver `null` y enfocar el `<textarea>` de entrada mostrando una pista clara al usuario (nunca lanzar un error no capturado).

---

## 5. Checklist de Verificación Obligatoria (Vitest)

Todo servicio que implemente esta skill debe incluir pruebas unitarias con mocks de `@capacitor/core`, `@capacitor/filesystem`, `@capacitor/share` y `@capacitor/clipboard` verificando:
1. Sanitización de nombres (acentos, espacios, `../`, doble extensión) conservando exactamente `.xmp` o `.cube` sin `.xml`/`.txt`.
2. Modo nativo: escritura UTF-8 en `Directory.Documents` (`PresetBridge/<archivo>`) + escritura UTF-8 en `Directory.Cache` + llamada a `Share.share` con la URI de caché y sin `text` contaminante.
3. Resiliencia: reintento con sufijo único si `Directory.Documents` lanza colisión, y manejo limpio de cancelación en `Share.share`.
4. Modo web: descarga mediante `Blob` con MIME `application/octet-stream` y revocación de `ObjectURL`.
5. Portapapeles: uso de `@capacitor/clipboard` en nativo, `navigator.clipboard` en web seguro y fallback `textarea` + `execCommand('copy')` cuando la API moderna no está disponible.
