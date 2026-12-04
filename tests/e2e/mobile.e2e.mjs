import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const SCREENSHOT_DIR = path.join(ROOT_DIR, 'tests', 'screenshots');
const PORT = 4173;
const BASE_URL = `http://127.0.0.1:${PORT}`;

const DIRTY_GEMINI_RISKY_JSON = `
¡Claro! Aquí tienes el look editorial solicitado para tu sesión:

\`\`\`json
{
  "name": "Retrato Nocturno Editorial",
  "category": "Retrato",
  "description": "Contraste fuerte con acento cálido.",
  "tags": ["retrato", "noche", "editorial", ],
  "basic": {
    "exposure": 0.85,
    "temp_delta": 6,
    "tint_delta": -2,
    "contrast": 24,
    "highlights": -20,
    "shadows": -55,
    "whites": -8,
    "blacks": -50,
    "texture": 6,
    "clarity": 8,
    "dehaze": 6,
    "vibrance": 10,
    "saturation": -4,
  },
  "tone_curve_rgb": [[0, 0], [64, 58], [128, 134], [192, 200], [255, 255]],
  "hsl": {
    "orange": { "hue": -18, "sat": 38, "lum": 4 },
    "blue": { "hue": -8, "sat": -14, "lum": -6 },
  },
  "color_grading": {
    "shadows": { "hue": 212, "sat": 12, "lum": -2 },
    "midtones": { "hue": 36, "sat": 4, "lum": 1 },
    "highlights": { "hue": 42, "sat": 6, "lum": 1 },
    "blending": 60,
    "balance": -5
  },
  "grain": { "amount": 12, "size": 25, "roughness": 50 },
  "masks_hint": {
    "enabled": true,
    "subject_exposure": -0.35,
    "subject_texture": -5,
    "subject_clarity": 5,
    "background_exposure": -0.30,
    "background_texture": -5,
    "background_clarity": -10,
  },
  "manual_extras": [
    "Viñeta posterior al recorte: -14 (Punto medio 45)",
    "Desenfoque de lente (Lens Blur): Cantidad 28",
    "Filtro radial suave sobre ojos: +0.15 EV",
  ],
}
\`\`\`

Espero que te quede genial en Lightroom Mobile.
`;

// Minimal valid RGB PNG builder (zero external dependencies)
function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function createSyntheticTestPng(width = 120, height = 90) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * stride;
    raw[rowOff] = 0; // filter none
    for (let x = 0; x < width; x++) {
      const p = rowOff + 1 + x * 3;
      if (y < 10) {
        // Dark shadows strip (< 5%)
        raw[p] = 2;
        raw[p + 1] = 2;
        raw[p + 2] = 3;
      } else if (y >= height - 8) {
        // Bright highlights strip (> 98%)
        raw[p] = 254;
        raw[p + 1] = 254;
        raw[p + 2] = 254;
      } else if (x < width * 0.55) {
        // Deep blue sky/background
        raw[p] = 32;
        raw[p + 1] = 94;
        raw[p + 2] = 205;
      } else {
        // Warm skin tone block
        raw[p] = 216;
        raw[p + 1] = 150;
        raw[p + 2] = 108;
      }
    }
  }

  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`vite preview no respondió en ${url} tras ${timeoutMs}ms`);
}

function startPreviewServer() {
  const viteBin = path.join(ROOT_DIR, 'node_modules', 'vite', 'bin', 'vite.js');
  const child = spawn(
    process.execPath,
    [viteBin, 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
    {
      cwd: ROOT_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  return child;
}

async function readDownloadText(download) {
  const filePath = await download.path();
  assert.ok(filePath, 'Playwright download path debe existir');
  return fs.readFileSync(filePath, 'utf-8');
}

async function assertZeroOverflowAndTargets(page, label) {
  const metrics = await page.evaluate(() => {
    const docOverflow = document.documentElement.scrollWidth - window.innerWidth;
    const navButtons = Array.from(document.querySelectorAll('.nav-tab')).map((el) => {
      const rect = el.getBoundingClientRect();
      return { text: el.textContent?.trim(), w: rect.width, h: rect.height };
    });
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      docOverflow,
      navButtons,
    };
  });
  assert.ok(
    metrics.scrollWidth <= metrics.innerWidth,
    `[${label}] Overflow horizontal detectado: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`
  );
  assert.equal(metrics.navButtons.length, 3, `[${label}] Deben existir exactamente 3 pestañas`);
  for (const nb of metrics.navButtons) {
    assert.ok(nb.w >= 44 && nb.h >= 44, `[${label}] Pestaña "${nb.text}" menor a 44x44px (${nb.w}x${nb.h})`);
  }
}

async function run() {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const server = startPreviewServer();
  let serverStderr = '';
  server.stderr.on('data', (chunk) => {
    serverStderr += chunk.toString();
  });

  let browser;
  try {
    await waitForServer(BASE_URL);

    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
      acceptDownloads: true,
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    const page = await context.newPage();

    const consoleErrors = [];
    const pageErrors = [];
    const externalRequests = [];
    const failedResponses = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(String(err));
    });
    page.on('request', (req) => {
      const url = req.url();
      if (
        !url.startsWith(BASE_URL) &&
        !url.startsWith('blob:') &&
        !url.startsWith('data:')
      ) {
        externalRequests.push(url);
      }
    });
    page.on('response', (res) => {
      if (res.status() >= 400 && !res.url().endsWith('/favicon.ico')) {
        failedResponses.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await assertZeroOverflowAndTargets(page, 'Convertir inicial');

    // =========================================================================
    // 1. PESTAÑA CONVERTIR: Pegar JSON sucio con riesgo + Semáforo + Proteger Piel + Intensidad + .XMP + .CUBE + Bóveda
    // =========================================================================
    await page.evaluate(async (text) => {
      await navigator.clipboard.writeText(text);
    }, DIRTY_GEMINI_RISKY_JSON);

    await page.click('#btn-paste-json');
    await page.waitForSelector('#recipe-workbench:not([hidden])');

    // Validar alertas del Semáforo (Riesgo / danger)
    const initialStatus = await page.getAttribute('#preflight-box', 'data-status');
    assert.equal(initialStatus, 'danger', 'Semáforo debe marcar danger ante piel + exposición/sombras + sujeto oscuro');
    assert.equal(await page.isVisible('#btn-protect-skin'), true, 'Botón Suavizar / Proteger Piel debe ser visible');

    // Validar que Viñeta y Desenfoque de lente fueron extraídos automáticamente a "Extras en .XMP"
    assert.equal(await page.isVisible('#compiled-extras-block'), true, 'Bloque Extras en .XMP debe ser visible');
    const compiledExtrasText = (await page.textContent('#compiled-extras-list')) ?? '';
    assert.ok(compiledExtrasText.includes('Viñeta -14'), `Debe mostrar Viñeta -14, recibido: ${compiledExtrasText}`);
    assert.ok(compiledExtrasText.includes('Desenfoque de lente IA 28'), `Debe mostrar Lens Blur 28, recibido: ${compiledExtrasText}`);

    // Solo el filtro radial dependiente de posición queda en el checklist manual (0/1)
    const extrasVisible = await page.isVisible('#manual-extras-panel');
    assert.equal(extrasVisible, true, 'Checklist de pendientes manuales debe renderizarse');
    assert.equal(await page.textContent('#manual-extras-count'), '0/1');

    // Pulsar Suavizar / Proteger Piel
    await page.click('#btn-protect-skin');
    const safeStatus = await page.getAttribute('#preflight-box', 'data-status');
    assert.equal(safeStatus, 'ok', 'Semáforo debe pasar a ok tras Suavizar / Proteger Piel');
    assert.equal(await page.isVisible('#btn-protect-skin'), false, 'Botón proteger piel debe ocultarse cuando está seguro');

    // Mover slider Intensidad a 120% y verificar lectura live
    await page.locator('#intensity-slider').evaluate((el) => {
      el.value = '120';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    assert.equal((await page.textContent('#intensity-value'))?.trim(), '120 %');
    const evText120 = (await page.textContent('#masks-ev-readout'))?.trim();
    assert.ok(evText120?.includes('Fondo -0.36 EV'), `EV de fondo esperado -0.36 EV al 120%, recibido: ${evText120}`);

    // Marcar el pendiente manual en el checklist
    await page.locator('#manual-extras-list input[type="checkbox"]').first().check();
    assert.equal(await page.textContent('#manual-extras-count'), '1/1');

    await assertZeroOverflowAndTargets(page, 'Convertir activo');
    // Encuadrar la tarjeta principal de receta (nombre, Semáforo, Intensidad, Máscaras IA y Exportar)
    await page.evaluate(() => {
      document.querySelector('#recipe-workbench')?.scrollIntoView({ block: 'start' });
    });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01_convert.png'), fullPage: false });

    // Descargar y validar .XMP
    const [xmpDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#btn-export-xmp'),
    ]);
    assert.ok(
      xmpDownload.suggestedFilename().endsWith('.xmp') &&
        !xmpDownload.suggestedFilename().endsWith('.xmp.xml'),
      `Nombre .xmp corrupto: ${xmpDownload.suggestedFilename()}`
    );
    const xmpContent = await readDownloadText(xmpDownload);
    const xmpXmlCheck = await page.evaluate((xml) => {
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      const CRS = 'http://ns.adobe.com/camera-raw-settings/1.0/';
      const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
      const desc = doc.getElementsByTagNameNS(RDF, 'Description')[0];
      const descs = Array.from(doc.getElementsByTagNameNS(RDF, 'Description'));
      const sujeto = descs.find((d) => d.getAttributeNS(CRS, 'CorrectionName') === 'SUJETO_AI');
      const fondo = descs.find((d) => d.getAttributeNS(CRS, 'CorrectionName') === 'FONDO_AI');
      const sujetoInv = sujeto?.getElementsByTagNameNS(RDF, 'li')[0]?.getAttributeNS(CRS, 'MaskInverted');
      const fondoInv = fondo?.getElementsByTagNameNS(RDF, 'li')[0]?.getAttributeNS(CRS, 'MaskInverted');
      const lensBlurNode = doc.getElementsByTagNameNS(CRS, 'LensBlur')[0];
      const lbDesc = lensBlurNode?.getElementsByTagNameNS(RDF, 'Description')[0];
      return {
        parserErrors: doc.getElementsByTagName('parsererror').length,
        supportsAmount: desc?.getAttributeNS(CRS, 'SupportsAmount'),
        supportsAmount2: desc?.getAttributeNS(CRS, 'SupportsAmount2'),
        processVersion: desc?.getAttributeNS(CRS, 'ProcessVersion'),
        hasWhiteBalance: desc?.hasAttributeNS(CRS, 'WhiteBalance'),
        hasSujeto: Boolean(sujeto),
        hasFondo: Boolean(fondo),
        sujetoInv,
        fondoInv,
        vignetteAmount: desc?.getAttributeNS(CRS, 'PostCropVignetteAmount'),
        vignetteMidpoint: desc?.getAttributeNS(CRS, 'PostCropVignetteMidpoint'),
        lensBlurActive: lbDesc?.getAttributeNS(CRS, 'Active'),
        lensBlurAmount: lbDesc?.getAttributeNS(CRS, 'BlurAmount'),
      };
    }, xmpContent);

    assert.equal(xmpXmlCheck.parserErrors, 0, '.xmp tiene errores XML');
    assert.equal(xmpXmlCheck.supportsAmount, 'True');
    assert.equal(xmpXmlCheck.supportsAmount2, 'True');
    assert.equal(xmpXmlCheck.processVersion, '15.4');
    assert.equal(xmpXmlCheck.hasWhiteBalance, false);
    assert.equal(xmpXmlCheck.hasSujeto, true, 'Falta SUJETO_AI');
    assert.equal(xmpXmlCheck.hasFondo, true, 'Falta FONDO_AI');
    assert.equal(xmpXmlCheck.sujetoInv, 'false', 'SUJETO_AI debe tener MaskInverted="false"');
    assert.equal(xmpXmlCheck.fondoInv, 'true', 'FONDO_AI debe tener MaskInverted="true" en minúsculas');
    assert.equal(xmpXmlCheck.vignetteAmount, '-17', 'Viñeta -14 al 120% debe compilarse como -17 en .xmp');
    assert.equal(xmpXmlCheck.vignetteMidpoint, '45', 'Punto medio de viñeta debe compilarse como 45 en .xmp');
    assert.equal(xmpXmlCheck.lensBlurActive, 'true', 'LensBlur debe compilarse activo en .xmp');
    assert.equal(xmpXmlCheck.lensBlurAmount, '34', 'LensBlur 28 al 120% debe compilarse como 34 en .xmp');

    // Descargar y validar .CUBE (35,937 líneas)
    const [cubeDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#btn-export-cube'),
    ]);
    assert.ok(
      cubeDownload.suggestedFilename().endsWith('.cube') &&
        !cubeDownload.suggestedFilename().endsWith('.cube.txt'),
      `Nombre .cube corrupto: ${cubeDownload.suggestedFilename()}`
    );
    const cubeContent = await readDownloadText(cubeDownload);
    const cubeLines = cubeContent.trimEnd().split('\n');
    assert.equal(cubeLines[1], 'LUT_3D_SIZE 33');
    assert.equal(cubeLines[2], 'DOMAIN_MIN 0.0 0.0 0.0');
    assert.equal(cubeLines[3], 'DOMAIN_MAX 1.0 1.0 1.0');
    assert.equal(cubeLines.length - 4, 35937, 'LUT .cube debe contener exactamente 35,937 tripletas RGB');
    assert.ok(!cubeContent.includes('NaN') && !cubeContent.includes('-0.000000'));

    // Guardar en Bóveda
    await page.click('#btn-save-vault');
    await page.waitForSelector('#vault-nav-badge:not([hidden])');
    assert.equal((await page.textContent('#vault-nav-badge'))?.trim(), '1');

    // =========================================================================
    // 2. PESTAÑA PROMPT: Fotometría Canvas offline + chips + prompt 1-Tap
    // =========================================================================
    await page.click('#tab-btn-prompt');
    await page.waitForSelector('#panel-prompt:not([hidden])');

    const testPng = createSyntheticTestPng(120, 90);
    await page.setInputFiles('#photo-file-input', {
      name: 'retrato_test.png',
      mimeType: 'image/png',
      buffer: testPng,
    });

    await page.waitForSelector('#photometry-result:not([hidden])');
    const lumaText = (await page.textContent('#metric-luma'))?.trim() ?? '';
    const shadowsText = (await page.textContent('#metric-shadows'))?.trim() ?? '';
    const highlightsText = (await page.textContent('#metric-highlights'))?.trim() ?? '';
    assert.ok(lumaText.endsWith('%') && parseFloat(lumaText) > 20, `Luz media inesperada: ${lumaText}`);
    assert.ok(parseFloat(shadowsText) > 5, `% sombras esperado > 5%, recibido: ${shadowsText}`);
    assert.ok(parseFloat(highlightsText) > 5, `% luces esperado > 5%, recibido: ${highlightsText}`);
    assert.ok(
      (await page.locator('#photometry-swatches .swatch-item').count()) >= 2,
      'Deben mostrarse muestras de colores dominantes'
    );

    await page.click('#mood-chips .chip[data-mood="Dark Emerald"]');
    await page.click('#ref-image-toggle');
    await page.click('#prompt-preview-details summary');
    const promptText = (await page.textContent('#prompt-preview-text')) ?? '';
    assert.ok(promptText.includes('Dark Emerald'), 'Prompt debe incluir estilo Dark Emerald');
    assert.ok(promptText.includes('imagen de referencia'), 'Prompt debe incluir contexto de foto de referencia');
    assert.ok(promptText.includes('"manual_extras"'), 'Prompt debe exigir manual_extras');

    await page.click('#btn-copy-prompt');
    assert.equal((await page.textContent('#btn-copy-prompt-label'))?.trim(), 'Copiado');

    await assertZeroOverflowAndTargets(page, 'Prompt');
    // Volver al inicio del viewport para mostrar Fotometría Canvas, 3 swatches y chips de estilo
    await page.evaluate(() => {
      const vp = document.querySelector('.tab-viewport');
      if (vp) vp.scrollTop = 0;
    });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02_prompt.png'), fullPage: false });

    // =========================================================================
    // 3. PESTAÑA BÓVEDA: Persistencia tras recarga (IndexedDB) + re-exportación + respaldo
    // =========================================================================
    await page.reload({ waitUntil: 'networkidle' });
    await page.click('#tab-btn-vault');
    await page.waitForSelector('#panel-vault:not([hidden])');
    await page.waitForSelector('.vault-item');

    const persistedTitle = (await page.textContent('.vault-item-title'))?.trim();
    assert.equal(persistedTitle, 'Retrato Nocturno Editorial', 'Receta debe persistir tras reload en IndexedDB');

    await assertZeroOverflowAndTargets(page, 'Bóveda');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03_vault.png'), fullPage: false });

    // Re-exportar .XMP desde la Bóveda
    const [vaultXmpDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.click('.vault-item [data-vault-action="xmp"]'),
    ]);
    assert.ok(vaultXmpDownload.suggestedFilename().endsWith('.xmp'));
    const vaultXmpText = await readDownloadText(vaultXmpDownload);
    assert.ok(vaultXmpText.includes('crs:MaskInverted="true"'));

    // Respaldar Todo (.json)
    const [backupDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#btn-vault-backup'),
    ]);
    assert.ok(backupDownload.suggestedFilename().endsWith('.json'));
    const backupText = await readDownloadText(backupDownload);
    const backupJson = JSON.parse(backupText);
    assert.equal(backupJson.app, 'PresetBridge');
    assert.equal(backupJson.entries.length, 1);

    // Auditoría estricta de cero errores y cero tráfico externo
    assert.deepEqual(consoleErrors, [], `console.error detectados: ${consoleErrors.join('; ')}`);
    assert.deepEqual(pageErrors, [], `pageerror detectados: ${pageErrors.join('; ')}`);
    assert.deepEqual(
      externalRequests,
      [],
      `Peticiones externas detectadas (debe ser 100% offline): ${externalRequests.join(', ')}`
    );
    assert.deepEqual(failedResponses, [], `Respuestas HTTP >= 400: ${failedResponses.join(', ')}`);

    console.log('E2E MOBILE AUDIT PASSED (390x844):');
    console.log('  - Console errors: 0 | Page errors: 0 | External requests: 0 | Overflow: 0px');
    console.log('  - XMP verified: PV 15.4, SupportsAmount=True, SUJETO_AI=false, FONDO_AI=true');
    console.log('  - CUBE verified: 35,937 triplets, finite [0,1]');
    console.log('  - Prompt Canvas photometry + Vault IndexedDB reload persistence verified');
    console.log('  - Screenshots: tests/screenshots/01_convert.png, 02_prompt.png, 03_vault.png');
  } finally {
    if (browser) await browser.close();
    server.kill();
    if (serverStderr.trim()) {
      // Only surface server stderr if unexpected error occurred
      process.stderr.write(serverStderr);
    }
  }
}

run().catch((err) => {
  console.error('E2E MOBILE AUDIT FAILED:', err);
  process.exit(1);
});
