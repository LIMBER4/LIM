# Cómo compilar e instalar **Preset Bridge** (`.apk`) en Android sin Android Studio

Este proyecto incluye un workflow automático en **GitHub Actions** (`.github/workflows/build-apk.yml`) que corre los tests, compila la app 100 % offline con Capacitor y genera el archivo instalable **`PresetBridge-android.apk`** gratis en la nube.

---

## Paso 1 — Crea un repositorio en GitHub (privado o público)

1. Entra a [github.com/new](https://github.com/new).
2. Ponle nombre, por ejemplo `preset-bridge-apk`.
3. Elige **Private** (privado) o **Public** (público) — GitHub Actions gratuito funciona en ambos.
4. **No** marques *Add a README*, *.gitignore* ni *License* (el proyecto ya tiene todo listo).
5. Haz clic en **Create repository** y copia la URL del repositorio (ej. `https://github.com/TU_USUARIO/preset-bridge-apk.git`).

---

## Paso 2 — Sube el proyecto desde PowerShell

Abre PowerShell en `C:\Proyectos\preset-bridge-apk` y ejecuta:

```powershell
git branch -M main
git remote add origin https://github.com/TU_USUARIO/preset-bridge-apk.git
git push -u origin main
```

---

## Paso 3 — Espera la compilación automática en GitHub Actions

1. Abre tu repositorio en GitHub y entra a la pestaña **Actions**.
2. Verás ejecutándose automáticamente el workflow **Build Android APK** (tarda aprox. 2–4 minutos).
   - También puedes lanzarlo manualmente cuando quieras desde **Actions → Build Android APK → Run workflow**.
3. Espera a que aparezca el check verde ✅ en **Build PresetBridge Debug APK**.

---

## Paso 4 — Descarga `PresetBridge-android.apk` a tu celular

1. Haz clic en la ejecución completada en verde dentro de **Actions**.
2. Baja hasta la sección **Artifacts**.
3. Haz clic en **`PresetBridge-android.apk`** para descargar el archivo `.zip` (GitHub empaqueta los artifacts en `.zip`).
4. Descomprime el `.zip` — dentro encontrarás **`PresetBridge-android.apk`**.
5. Pásalo a tu teléfono (por USB, Drive, Telegram o descárgalo directamente desde el navegador del celular).

---

## Paso 5 — Instala en Android (Android 11–16)

1. En tu celular, abre **Mis Archivos** / **Files** y toca **`PresetBridge-android.apk`**.
2. Si Android te pide permiso la primera vez, toca **Ajustes** y activa **Permitir desde esta fuente** (*Instalar aplicaciones desconocidas*).
3. Toca **Instalar** y luego **Abrir**.
4. *(Nota: al ser un APK firmado en modo debug compilado por ti mismo, Google Play Protect puede mostrar un aviso de "App desconocida"; toca **Más detalles → Instalar de todas formas**).*

---

## Uso diario 100 % Offline en tu celular

- **Pegar JSON en 1 toque:** en la pestaña **Convertir**, el botón **Pegar JSON de Gemini** lee directamente el portapapeles nativo (`@capacitor/clipboard`).
- **Exportar `.xmp` y `.cube` sin corromper extensiones:**
  - Cada exportación guarda una copia permanente en **`Documentos/PresetBridge/`** (accesible desde *Mis Archivos*).
  - Además abre automáticamente la hoja nativa de **Compartir** de Android para enviar directo a **Lightroom Mobile** (`.xmp` con Máscaras IA `SUJETO_AI` + `FONDO_AI`) o **CapCut / DaVinci Resolve** (`.cube` `33x33x33`).
  - Si cierras el menú de compartir, puedes volver a abrirlo al instante desde el botón **Compartir** del aviso superior.
- **Bóveda offline:** tus presets quedan almacenados localmente en el teléfono y puedes respaldarlos o restaurarlos con un archivo `.json` en cualquier momento.
