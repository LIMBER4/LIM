import { sanitizeFilenameSegment } from '../core/xmpWriter';

export type ExportFileKind = 'xmp' | 'cube' | 'json';

export interface ExportFileResult {
  mode: 'native' | 'web';
  filename: string;
  savedPath: string;
  shared: boolean;
  cancelled: boolean;
}

export interface NativePlatformAdapter {
  isNativePlatform(): boolean;
  exportFile(filename: string, content: string, kind: ExportFileKind): Promise<ExportFileResult>;
  copyText(text: string): Promise<boolean>;
  readText(): Promise<string | null>;
}

let registeredAdapter: NativePlatformAdapter | null = null;

export function registerNativePlatformAdapter(adapter: NativePlatformAdapter | null): void {
  registeredAdapter = adapter;
}

export function isNativeApp(): boolean {
  return registeredAdapter?.isNativePlatform() ?? false;
}

function buildSafeFilename(rawName: string, kind: ExportFileKind): string {
  const base = sanitizeFilenameSegment(rawName, kind === 'json' ? 'preset_bridge_backup' : 'preset');
  return `${base}.${kind}`;
}

export async function exportTextFile(
  rawFilename: string,
  content: string,
  kind: ExportFileKind
): Promise<ExportFileResult> {
  const safeFilename = buildSafeFilename(rawFilename, kind);

  if (registeredAdapter?.isNativePlatform()) {
    return registeredAdapter.exportFile(safeFilename, content, kind);
  }

  // En navegador web: application/octet-stream para .xmp y .cube evita que Chrome/Android agreguen .xml o .txt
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
  if (registeredAdapter?.isNativePlatform()) {
    return registeredAdapter.copyText(text);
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
  if (registeredAdapter?.isNativePlatform()) {
    return registeredAdapter.readText();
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
