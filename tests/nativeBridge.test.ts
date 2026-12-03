import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => ({
  isNative: false,
  writeFile: vi.fn(),
  getUri: vi.fn(),
  share: vi.fn(),
  clipboardWrite: vi.fn(),
  clipboardRead: vi.fn(),
  statusBarSetStyle: vi.fn(),
  statusBarSetBackgroundColor: vi.fn(),
  statusBarSetOverlaysWebView: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => mockState.isNative,
  },
}));

vi.mock('@capacitor/filesystem', () => ({
  Directory: {
    Documents: 'DOCUMENTS',
    Cache: 'CACHE',
    Data: 'DATA',
  },
  Encoding: {
    UTF8: 'utf8',
  },
  Filesystem: {
    writeFile: mockState.writeFile,
    getUri: mockState.getUri,
  },
}));

vi.mock('@capacitor/share', () => ({
  Share: {
    share: mockState.share,
  },
}));

vi.mock('@capacitor/clipboard', () => ({
  Clipboard: {
    write: mockState.clipboardWrite,
    read: mockState.clipboardRead,
  },
}));

vi.mock('@capacitor/status-bar', () => ({
  Style: {
    Dark: 'DARK',
    Light: 'LIGHT',
    Default: 'DEFAULT',
  },
  StatusBar: {
    setStyle: mockState.statusBarSetStyle,
    setBackgroundColor: mockState.statusBarSetBackgroundColor,
    setOverlaysWebView: mockState.statusBarSetOverlaysWebView,
  },
}));

import {
  copyTextToClipboard,
  exportTextFile,
  initNativeStatusBar,
  readTextFromClipboard,
  shareCachedFile,
} from '../src/platform/nativeBridge';

describe('nativeBridge (Capacitor Android 11–16 + fallback Web)', () => {
  beforeEach(() => {
    mockState.isNative = false;
    mockState.writeFile.mockReset();
    mockState.getUri.mockReset();
    mockState.share.mockReset();
    mockState.clipboardWrite.mockReset();
    mockState.clipboardRead.mockReset();
    mockState.statusBarSetStyle.mockReset();
    mockState.statusBarSetBackgroundColor.mockReset();
    mockState.statusBarSetOverlaysWebView.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('en navegador web descarga .xmp y .cube con application/octet-stream y extensión intacta', async () => {
    const createdBlobs: Blob[] = [];
    const createObjectURL = vi.fn((blob: Blob) => {
      createdBlobs.push(blob);
      return 'blob:preset-bridge-test';
    });
    const revokeObjectURL = vi.fn();

    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL,
      revokeObjectURL,
    });

    const clickedLinks: Array<{ download: string; href: string }> = [];
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = origCreate(tag);
      if (tag.toLowerCase() === 'a') {
        vi.spyOn(el as HTMLAnchorElement, 'click').mockImplementation(() => {
          clickedLinks.push({
            download: (el as HTMLAnchorElement).download,
            href: (el as HTMLAnchorElement).href,
          });
        });
      }
      return el;
    });

    const xmpRes = await exportTextFile('Mi Look.xmp.xml', '<x:xmpmeta/>', 'xmp');
    expect(xmpRes.mode).toBe('web');
    expect(xmpRes.filename).toBe('Mi_Look.xmp');
    expect(createdBlobs[0]?.type).toBe('application/octet-stream');
    expect(clickedLinks[0]?.download).toBe('Mi_Look.xmp');

    const cubeRes = await exportTextFile('Cine 01.cube.txt', 'TITLE "Cine"\n', 'cube');
    expect(cubeRes.filename).toBe('Cine_01.cube');
    expect(createdBlobs[1]?.type).toBe('application/octet-stream');

    const jsonRes = await exportTextFile('backup_2026', '{"entries":[]}', 'json');
    expect(jsonRes.filename).toBe('backup_2026.json');
    expect(createdBlobs[2]?.type).toContain('application/json');
  });

  it('en web usa navigator.clipboard y cae silenciosamente a null si se deniega lectura', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const readText = vi.fn().mockResolvedValue('{"name":"Desde Clipboard"}');
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText, readText },
    });
    Object.defineProperty(window, 'isSecureContext', {
      configurable: true,
      value: true,
    });

    expect(await copyTextToClipboard('hola gemini')).toBe(true);
    expect(writeText).toHaveBeenCalledWith('hola gemini');
    expect(await readTextFromClipboard()).toBe('{"name":"Desde Clipboard"}');

    readText.mockRejectedValueOnce(new Error('Permission denied'));
    expect(await readTextFromClipboard()).toBeNull();
  });

  it('en Android nativo guarda UTF-8 en Documents/PresetBridge y Cache, y abre Share sin texto contaminante', async () => {
    mockState.isNative = true;
    mockState.writeFile
      .mockResolvedValueOnce({ uri: 'file:///storage/emulated/0/Documents/PresetBridge/Editorial_Warm.xmp' })
      .mockResolvedValueOnce({ uri: 'file:///data/user/0/com.limav.presetbridge/cache/share/Editorial_Warm.xmp' });
    mockState.share.mockResolvedValueOnce({ activityType: 'com.adobe.lrmobile' });

    const res = await exportTextFile('Editorial Warm.xmp.xml', '<x:xmpmeta/>', 'xmp');

    expect(res.mode).toBe('native');
    expect(res.filename).toBe('Editorial_Warm.xmp');
    expect(res.savedPath).toBe('Documentos/PresetBridge/Editorial_Warm.xmp');
    expect(res.cacheUri).toBe('file:///data/user/0/com.limav.presetbridge/cache/share/Editorial_Warm.xmp');
    expect(res.shared).toBe(true);
    expect(res.cancelled).toBe(false);

    expect(mockState.writeFile).toHaveBeenNthCalledWith(1, {
      path: 'PresetBridge/Editorial_Warm.xmp',
      data: '<x:xmpmeta/>',
      directory: 'DOCUMENTS',
      encoding: 'utf8',
      recursive: true,
    });
    expect(mockState.writeFile).toHaveBeenNthCalledWith(2, {
      path: 'share/Editorial_Warm.xmp',
      data: '<x:xmpmeta/>',
      directory: 'CACHE',
      encoding: 'utf8',
      recursive: true,
    });
    expect(mockState.share).toHaveBeenCalledWith({
      title: 'Editorial_Warm.xmp',
      dialogTitle: 'Compartir Editorial_Warm.xmp',
      files: ['file:///data/user/0/com.limav.presetbridge/cache/share/Editorial_Warm.xmp'],
    });
    // Garantiza que no se pase `text` junto con `files`
    expect(mockState.share.mock.calls[0]?.[0]).not.toHaveProperty('text');
  });

  it('en Android nativo reintenta con sufijo único ante colisión de Scoped Storage y tolera cancelación de Share', async () => {
    mockState.isNative = true;
    mockState.writeFile
      .mockRejectedValueOnce(new Error('EACCES: File owned by previous install'))
      .mockResolvedValueOnce({ uri: 'file:///storage/emulated/0/Documents/PresetBridge/Look_123456.cube' })
      .mockResolvedValueOnce({ uri: 'file:///cache/share/Look_123456.cube' });
    mockState.share.mockRejectedValueOnce(new Error('Share canceled'));

    const res = await exportTextFile('Look.cube.txt', 'TITLE "Look"\n', 'cube');

    expect(res.mode).toBe('native');
    expect(res.filename).toMatch(/^Look_\d{6}\.cube$/);
    expect(res.savedPath).toMatch(/^Documentos\/PresetBridge\/Look_\d{6}\.cube$/);
    expect(res.cacheUri).toBe('file:///cache/share/Look_123456.cube');
    expect(res.shared).toBe(false);
    expect(res.cancelled).toBe(true);

    // Re-compartir desde el botón directo del toast funciona
    mockState.share.mockResolvedValueOnce({ activityType: 'com.lemon.lvoverseas' });
    const reShared = await shareCachedFile(res.cacheUri!, res.filename);
    expect(reShared.shared).toBe(true);
    expect(reShared.cancelled).toBe(false);
  });

  it('en Android nativo usa @capacitor/clipboard y configura @capacitor/status-bar en oscuro #121212', async () => {
    mockState.isNative = true;
    mockState.clipboardWrite.mockResolvedValueOnce(undefined);
    mockState.clipboardRead.mockResolvedValueOnce({ value: '{"name":"Nativo"}', type: 'text/plain' });
    mockState.statusBarSetStyle.mockResolvedValueOnce(undefined);
    mockState.statusBarSetBackgroundColor.mockResolvedValueOnce(undefined);
    mockState.statusBarSetOverlaysWebView.mockResolvedValueOnce(undefined);

    expect(await copyTextToClipboard('prompt nativo')).toBe(true);
    expect(mockState.clipboardWrite).toHaveBeenCalledWith({ string: 'prompt nativo' });

    expect(await readTextFromClipboard()).toBe('{"name":"Nativo"}');
    expect(mockState.clipboardRead).toHaveBeenCalledTimes(1);

    await initNativeStatusBar();
    expect(mockState.statusBarSetStyle).toHaveBeenCalledWith({ style: 'DARK' });
    expect(mockState.statusBarSetBackgroundColor).toHaveBeenCalledWith({ color: '#121212' });
    expect(mockState.statusBarSetOverlaysWebView).toHaveBeenCalledWith({ overlay: false });
  });
});
