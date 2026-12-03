import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  copyTextToClipboard,
  exportTextFile,
  readTextFromClipboard,
} from '../src/platform/nativeBridge';

describe('nativeBridge (Clipboard + descarga Web segura sin corrupción de extensión)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('descarga .xmp y .cube en modo web con MIME application/octet-stream y extensión intacta', async () => {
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

  it('copia y lee portapapeles usando navigator.clipboard cuando existe, y cae al fallback si falla', async () => {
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

    // Simular permiso denegado en lectura -> devuelve null sin lanzar
    readText.mockRejectedValueOnce(new Error('Permission denied'));
    expect(await readTextFromClipboard()).toBeNull();
  });
});
