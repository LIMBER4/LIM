import { Clipboard } from '@capacitor/clipboard';
import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { StatusBar, Style } from '@capacitor/status-bar';
import { sanitizeFilenameSegment } from '../core/xmpWriter';

export type ExportFileKind = 'xmp' | 'cube' | 'json';

export interface ExportFileResult {
  mode: 'native' | 'web';
  filename: string;
  savedPath: string;
  cacheUri?: string;
  shared: boolean;
  cancelled: boolean;
}

const PERSISTENT_FOLDER = 'PresetBridge';
const CACHE_SHARE_FOLDER = 'share';

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

function buildSafeBase(rawName: string, kind: ExportFileKind): string {
  return sanitizeFilenameSegment(rawName, kind === 'json' ? 'preset_bridge_backup' : 'preset');
}

function formatTimeSuffix(): string {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}${mm}${ss}`;
}

export async function initNativeStatusBar(): Promise<void> {
  if (!isNativeApp()) return;

  try {
    await StatusBar.setStyle({ style: Style.Dark });
  } catch {
    // Ignore on unsupported devices
  }
  try {
    await StatusBar.setBackgroundColor({ color: '#121212' });
  } catch {
    // Not supported on Android 15+ edge-to-edge
  }
  try {
    await StatusBar.setOverlaysWebView({ overlay: false });
  } catch {
    // Not supported on Android 15+ edge-to-edge
  }
}

export async function shareCachedFile(
  cacheUri: string,
  filename: string
): Promise<{ shared: boolean; cancelled: boolean }> {
  try {
    await Share.share({
      title: filename,
      dialogTitle: `Compartir ${filename}`,
      files: [cacheUri],
    });
    return { shared: true, cancelled: false };
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
    if (msg.includes('cancel') || msg.includes('dismiss') || msg.includes('abort')) {
      return { shared: false, cancelled: true };
    }
    return { shared: false, cancelled: true };
  }
}

async function writePersistentAndroidFile(
  baseName: string,
  kind: ExportFileKind,
  content: string
): Promise<{ filename: string; savedPath: string }> {
  const initialName = `${baseName}.${kind}`;
  const initialPath = `${PERSISTENT_FOLDER}/${initialName}`;

  try {
    await Filesystem.writeFile({
      path: initialPath,
      data: content,
      directory: Directory.Documents,
      encoding: Encoding.UTF8,
      recursive: true,
    });
    return {
      filename: initialName,
      savedPath: `Documentos/${initialPath}`,
    };
  } catch {
    // Mitigación Scoped Storage Android 11–16: reintento con sufijo único si existía colisión de ownership
    const uniqueName = `${baseName}_${formatTimeSuffix()}.${kind}`;
    const uniquePath = `${PERSISTENT_FOLDER}/${uniqueName}`;
    try {
      await Filesystem.writeFile({
        path: uniquePath,
        data: content,
        directory: Directory.Documents,
        encoding: Encoding.UTF8,
        recursive: true,
      });
      return {
        filename: uniqueName,
        savedPath: `Documentos/${uniquePath}`,
      };
    } catch {
      // Último respaldo seguro en almacenamiento interno privado de la app
      await Filesystem.writeFile({
        path: uniquePath,
        data: content,
        directory: Directory.Data,
        encoding: Encoding.UTF8,
        recursive: true,
      });
      return {
        filename: uniqueName,
        savedPath: `AppData/${uniquePath}`,
      };
    }
  }
}

export async function exportTextFile(
  rawFilename: string,
  content: string,
  kind: ExportFileKind
): Promise<ExportFileResult> {
  const baseName = buildSafeBase(rawFilename, kind);
  const safeFilename = `${baseName}.${kind}`;

  if (isNativeApp()) {
    // 1. Copia persistente UTF-8 en Directory.Documents/PresetBridge/
    const persisted = await writePersistentAndroidFile(baseName, kind, content);

    // 2. Copia temporal UTF-8 en Directory.Cache/share/ para compartir vía FileProvider sin romper extensión
    const cachePath = `${CACHE_SHARE_FOLDER}/${persisted.filename}`;
    const cached = await Filesystem.writeFile({
      path: cachePath,
      data: content,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
      recursive: true,
    });

    let cacheUri = cached.uri;
    if (!cacheUri) {
      const uriRes = await Filesystem.getUri({
        directory: Directory.Cache,
        path: cachePath,
      });
      cacheUri = uriRes.uri;
    }

    // 3. Envío directo vía @capacitor/share usando únicamente la URI del archivo (sin `text`)
    const shareOutcome = await shareCachedFile(cacheUri, persisted.filename);

    return {
      mode: 'native',
      filename: persisted.filename,
      savedPath: persisted.savedPath,
      cacheUri,
      shared: shareOutcome.shared,
      cancelled: shareOutcome.cancelled,
    };
  }

  // Fallback Web: application/octet-stream para .xmp y .cube evita extensiones dobles (.xmp.xml / .cube.txt)
  const mimeType =
    kind === 'json' ? 'application/json;charset=utf-8' : 'application/octet-stream';
  const blob = new Blob([content], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = safeFilename;
  link.rel = 'noopener';
  link.style.display = 'none';

  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
    }, 1000);
  }

  return {
    mode: 'web',
    filename: safeFilename,
    savedPath: safeFilename,
    shared: false,
    cancelled: false,
  };
}

function legacyCopyText(text: string): boolean {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.readOnly = true;
  textarea.setAttribute('aria-hidden', 'true');
  textarea.style.position = 'fixed';
  textarea.style.top = '0';
  textarea.style.left = '0';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';

  document.body.appendChild(textarea);
  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    textarea.remove();
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (isNativeApp()) {
    try {
      await Clipboard.write({ string: text });
      return true;
    } catch {
      return false;
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback a execCommand
    }
  }

  return legacyCopyText(text);
}

export async function readTextFromClipboard(): Promise<string | null> {
  if (isNativeApp()) {
    try {
      const { value } = await Clipboard.read();
      return typeof value === 'string' && value.length > 0 ? value : null;
    } catch {
      return null;
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
    try {
      const value = await navigator.clipboard.readText();
      return typeof value === 'string' ? value : null;
    } catch {
      return null;
    }
  }

  return null;
}
