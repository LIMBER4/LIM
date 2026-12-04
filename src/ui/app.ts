import { buildCubeFilename, generateCube } from '../core/cubeWriter';
import { describeCompiledExtras, parseGeminiJson } from '../core/parser';
import {
  type PreflightReport,
  analyzeRecipe,
  scaleRecipeIntensity,
  softenAndProtectSkin,
} from '../core/preflight';
import {
  type PhotometryReport,
  analyzeImagePixels,
  buildGeminiMasterPrompt,
} from '../core/promptBuilder';
import { type StyleRecipe, cloneRecipe } from '../core/schema';
import { buildXmpFilename, generateXmp } from '../core/xmpWriter';
import {
  type ExportFileResult,
  copyTextToClipboard,
  exportTextFile,
  readTextFromClipboard,
  shareCachedFile,
} from '../platform/nativeBridge';
import {
  type VaultEntry,
  deleteVaultEntry,
  duplicateVaultEntry,
  exportVaultBackup,
  importVaultBackup,
  listVaultEntries,
  saveVaultEntry,
} from '../storage/vault';
import { ICONS } from './icons';
import { SAMPLE_GEMINI_JSON } from './sampleRecipe';
import { ToastController } from './toast';

type TabId = 'convert' | 'prompt' | 'vault';

const STYLE_MOODS: readonly string[] = [
  'Dark Moody',
  'Dark Emerald',
  'Cinematográfico',
  'Vintage Film',
  'Retrato Limpio',
  'Noche',
];

const TEMPERATURE_LABELS: Record<PhotometryReport['temperatureLabel'], string> = {
  muy_fria: 'Muy fría',
  fria: 'Fría',
  neutra: 'Neutra',
  calida: 'Cálida',
  muy_calida: 'Muy cálida',
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtSignedEv(ev: number): string {
  const clean = Math.abs(ev) < 1e-6 ? 0 : ev;
  return `${clean >= 0 ? '+' : ''}${clean.toFixed(2)} EV`;
}

function hsvToCssRgb(hDeg: number, sPct: number, vPct: number): string {
  const s = Math.max(0, Math.min(1, sPct / 100));
  const v = Math.max(0, Math.min(1, vPct / 100));
  const c = v * s;
  const h = (((hDeg % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const m = v - c;
  let r = 0;
  let g = 0;
  let b = 0;

  if (h < 1) {
    r = c;
    g = x;
  } else if (h < 2) {
    r = x;
    g = c;
  } else if (h < 3) {
    g = c;
    b = x;
  } else if (h < 4) {
    g = x;
    b = c;
  } else if (h < 5) {
    r = x;
    b = c;
  } else {
    r = c;
    b = x;
  }

  return `rgb(${Math.round((r + m) * 255)}, ${Math.round((g + m) * 255)}, ${Math.round((b + m) * 255)})`;
}

function formatDateShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('No se pudo decodificar la imagen seleccionada.'));
    };
    img.src = url;
  });
}

export function mountApp(root: HTMLElement): void {
  // App state
  let activeTab: TabId = 'convert';
  let workingRecipe: StyleRecipe | null = null;
  let activeVaultId: string | undefined;
  let parseWarnings: string[] = [];
  let parseError: string | null = null;
  let intensityPct = 100;
  let includeExtrasInXmp = true;
  let checkedExtras = new Set<number>();

  // Prompt state
  let photometry: PhotometryReport | undefined;
  let photoFilename = '';
  let targetMood = '';
  let hasReferenceImage = false;
  let copyFeedbackTimer: number | null = null;

  // Vault state
  let vaultEntries: VaultEntry[] = [];
  let vaultSearch = '';
  let vaultCategory = 'Todas';

  // Double-tap tracker for Intensity slider
  let lastSliderTapTs = 0;

  root.innerHTML = `
    <div class="app-shell">
      <header class="top-bar">
        <div class="brand">
          <div class="brand-mark">${ICONS.convert}</div>
          <h1 class="brand-title">Preset Bridge</h1>
        </div>
        <span class="offline-badge" aria-label="Modo 100 por ciento offline">
          <span class="offline-dot" aria-hidden="true"></span>
          Offline
        </span>
      </header>

      <main class="tab-viewport">
        <!-- PESTAÑA 1: CONVERTIR -->
        <section id="panel-convert" class="tab-panel" role="tabpanel" aria-labelledby="tab-btn-convert">
          <div class="panel">
            <div class="action-row">
              <button type="button" id="btn-paste-json" class="btn btn-primary btn-grow">
                ${ICONS.clipboard}
                <span>Pegar JSON de Gemini</span>
              </button>
              <button type="button" id="btn-clear-json" class="btn btn-ghost">
                Limpiar
              </button>
            </div>

            <details id="manual-paste-details" class="disclosure">
              <summary>
                <span>Pegado manual</span>
                <span class="chevron">${ICONS.chevron}</span>
              </summary>
              <div class="disclosure-body">
                <textarea
                  id="manual-json-input"
                  class="json-textarea"
                  placeholder="Pega aquí la respuesta de Gemini (acepta texto alrededor, bloques markdown o JSON puro)..."
                  aria-label="JSON de Gemini"
                ></textarea>
                <button type="button" id="btn-apply-manual-json" class="btn btn-secondary btn-sm btn-block">
                  Analizar JSON
                </button>
              </div>
            </details>

            <div id="parse-error-banner" class="inline-error" role="alert" hidden>
              <span class="inline-error-icon">${ICONS.alertDanger}</span>
              <span id="parse-error-text"></span>
            </div>
          </div>

          <div id="empty-convert-state" class="empty-hint">
            <h2 class="empty-hint-title">Listo para compilar tu preset</h2>
            <p class="empty-hint-body">
              Pega el JSON generado por Gemini para auditar tonos de piel y exportar archivos .XMP (Lightroom Mobile con Máscaras IA) y LUTs .CUBE (CapCut / DaVinci).
            </p>
            <button type="button" id="btn-load-sample" class="btn btn-secondary btn-sm">
              Cargar ejemplo
            </button>
          </div>

          <div id="recipe-workbench" hidden>
            <div class="panel">
              <div class="recipe-header">
                <input
                  type="text"
                  id="preset-name-input"
                  class="recipe-name-input"
                  maxlength="80"
                  aria-label="Nombre del preset"
                />
                <div class="meta-row">
                  <span id="recipe-category-chip" class="pill">General</span>
                  <span id="parse-warnings-badge" class="pill pill-warn tabular" hidden></span>
                </div>
                <details id="parse-warnings-details" class="disclosure" hidden>
                  <summary>
                    <span>Ver ajustes de normalización</span>
                    <span class="chevron">${ICONS.chevron}</span>
                  </summary>
                  <div class="disclosure-body">
                    <ul id="parse-warnings-list" class="issue-list"></ul>
                  </div>
                </details>
              </div>

              <div id="preflight-box" class="preflight-box" data-status="ok" aria-live="polite">
                <div class="preflight-head">
                  <span id="preflight-badge" class="preflight-badge"></span>
                </div>
                <p id="preflight-summary" class="preflight-summary"></p>
                <ul id="preflight-issues" class="issue-list" hidden></ul>
                <button type="button" id="btn-protect-skin" class="btn btn-protect" hidden>
                  ${ICONS.sparkleProtect}
                  <span>Suavizar / Proteger Piel</span>
                </button>
              </div>

              <div class="divider"></div>

              <div class="control-block">
                <div class="control-header">
                  <label for="intensity-slider" class="control-label">Intensidad</label>
                  <span id="intensity-value" class="control-value tabular">100 %</span>
                </div>
                <div id="intensity-slider-wrap" class="slider-wrap">
                  <span class="slider-tick-100" aria-hidden="true"></span>
                  <input
                    type="range"
                    id="intensity-slider"
                    class="intensity-range"
                    min="0"
                    max="150"
                    step="1"
                    value="100"
                    aria-label="Intensidad del preset en porcentaje"
                  />
                </div>
                <div class="slider-scale">
                  <span>0 %</span>
                  <span>Doble toque = 100 %</span>
                  <span>150 %</span>
                </div>
              </div>

              <div class="divider"></div>

              <div class="switch-row">
                <div class="switch-copy">
                  <span class="control-label">Máscaras IA (Sujeto + Fondo)</span>
                  <span id="masks-ev-readout" class="switch-ev tabular">Sujeto +0.00 EV · Fondo +0.00 EV</span>
                </div>
                <button
                  type="button"
                  id="masks-toggle"
                  class="switch-btn"
                  role="switch"
                  aria-checked="true"
                  aria-label="Activar Máscaras IA de Sujeto y Fondo"
                ></button>
              </div>

              <div id="compiled-extras-block" class="compiled-extras" hidden>
                <div class="divider"></div>
                <div class="switch-row">
                  <div class="switch-copy">
                    <span class="control-label">Extras en .XMP (Lightroom)</span>
                    <span class="switch-ev">Se cargan automáticamente al importar el preset</span>
                  </div>
                  <button
                    type="button"
                    id="extras-toggle"
                    class="switch-btn"
                    role="switch"
                    aria-checked="true"
                    aria-label="Incluir Viñeta, Desenfoque de lente y Detalle en el archivo XMP"
                  ></button>
                </div>
                <div id="compiled-extras-list" class="meta-row"></div>
              </div>

              <div class="divider"></div>

              <div class="export-stack">
                <button type="button" id="btn-export-xmp" class="btn btn-primary btn-block">
                  ${ICONS.download}
                  <span>Exportar .XMP (Lightroom)</span>
                </button>
                <button type="button" id="btn-export-cube" class="btn btn-secondary btn-block">
                  ${ICONS.download}
                  <span>Exportar LUT .CUBE (CapCut / DaVinci)</span>
                </button>
                <button type="button" id="btn-save-vault" class="btn btn-ghost btn-block">
                  ${ICONS.bookmark}
                  <span>Guardar en Bóveda</span>
                </button>
              </div>
            </div>

            <div id="manual-extras-panel" class="panel" style="margin-top:14px" hidden>
              <div class="checklist-header">
                <h2 class="section-heading">Pendientes manuales en Lightroom</h2>
                <span id="manual-extras-count" class="pill tabular">0/0</span>
              </div>
              <p class="section-subtext">
                Ajustes dependientes de la posición del rostro o encuadre que no pueden fijarse en un .XMP universal.
              </p>
              <div id="manual-extras-list" class="checklist"></div>
            </div>
          </div>
        </section>

        <!-- PESTAÑA 2: PROMPT -->
        <section id="panel-prompt" class="tab-panel" role="tabpanel" aria-labelledby="tab-btn-prompt" hidden>
          <div class="panel">
            <h2 class="section-heading">Fotometría local (Canvas offline)</h2>
            <p class="section-subtext">
              Analiza una foto en tu teléfono sin subirla a internet para inyectar exposición, sombras, altas luces y paleta dominante al prompt.
            </p>
            <label for="photo-file-input" class="upload-trigger">
              ${ICONS.image}
              <span>Seleccionar foto local (opcional)</span>
            </label>
            <input
              type="file"
              id="photo-file-input"
              class="sr-file-input"
              accept="image/*"
            />
            <canvas id="photometry-canvas" hidden></canvas>

            <div id="photometry-result" hidden>
              <div class="meta-row" style="justify-content:space-between;margin-bottom:10px">
                <span id="photometry-temp-pill" class="pill tabular"></span>
                <button type="button" id="btn-clear-photo" class="btn btn-ghost btn-sm">Quitar foto</button>
              </div>
              <div class="metrics-grid" style="margin-bottom:10px">
                <div class="metric-cell">
                  <span class="metric-label">Luz media</span>
                  <span id="metric-luma" class="metric-value tabular">0 %</span>
                </div>
                <div class="metric-cell">
                  <span class="metric-label">Sombras &lt;5%</span>
                  <span id="metric-shadows" class="metric-value tabular">0 %</span>
                </div>
                <div class="metric-cell">
                  <span class="metric-label">Luces &gt;98%</span>
                  <span id="metric-highlights" class="metric-value tabular">0 %</span>
                </div>
              </div>
              <div id="photometry-swatches" class="swatch-row"></div>
            </div>
          </div>

          <div class="panel">
            <h2 class="section-heading">Estilo objetivo</h2>
            <div id="mood-chips" class="chip-group">
              ${STYLE_MOODS.map(
                (mood) =>
                  `<button type="button" class="chip" data-mood="${escapeHtml(mood)}" aria-pressed="false">${escapeHtml(mood)}</button>`
              ).join('')}
            </div>

            <div class="divider"></div>

            <div class="switch-row">
              <div class="switch-copy">
                <span class="control-label">Adjuntaré foto de referencia</span>
                <span class="switch-ev">Pide a Gemini analizar paleta y atmósfera sin copiar quemados</span>
              </div>
              <button
                type="button"
                id="ref-image-toggle"
                class="switch-btn"
                role="switch"
                aria-checked="false"
                aria-label="Adjuntaré foto de referencia"
              ></button>
            </div>
          </div>

          <div class="panel">
            <details id="prompt-preview-details" class="disclosure">
              <summary>
                <span>Vista previa del prompt</span>
                <span class="chevron">${ICONS.chevron}</span>
              </summary>
              <div class="disclosure-body">
                <pre id="prompt-preview-text" class="prompt-pre"></pre>
              </div>
            </details>

            <button type="button" id="btn-copy-prompt" class="btn btn-primary btn-block">
              ${ICONS.copy}
              <span id="btn-copy-prompt-label">Copiar Prompt para Gemini</span>
            </button>
          </div>
        </section>

        <!-- PESTAÑA 3: BÓVEDA -->
        <section id="panel-vault" class="tab-panel" role="tabpanel" aria-labelledby="tab-btn-vault" hidden>
          <div class="action-row">
            <button type="button" id="btn-vault-backup" class="btn btn-secondary btn-sm btn-grow">
              ${ICONS.download}
              <span>Respaldar Todo (.json)</span>
            </button>
            <button type="button" id="btn-vault-restore" class="btn btn-secondary btn-sm btn-grow">
              ${ICONS.upload}
              <span>Importar Respaldo</span>
            </button>
            <input
              type="file"
              id="vault-restore-input"
              class="sr-file-input"
              accept=".json,application/json"
            />
          </div>

          <div class="search-wrap">
            <span class="search-icon">${ICONS.search}</span>
            <input
              type="search"
              id="vault-search-input"
              class="search-input"
              placeholder="Buscar presets guardados..."
              aria-label="Buscar presets en la Bóveda"
            />
          </div>

          <div id="vault-category-chips" class="chip-scroll" role="group" aria-label="Filtrar por categoría"></div>

          <div id="vault-list" class="vault-list"></div>

          <div id="vault-empty" class="empty-hint" hidden>
            <h2 class="empty-hint-title">Tu Bóveda está vacía</h2>
            <p id="vault-empty-text" class="empty-hint-body">
              Guarda tus recetas compiladas desde Convertir para re-exportarlas offline cuando quieras.
            </p>
            <button type="button" id="btn-vault-go-convert" class="btn btn-secondary btn-sm">
              Ir a Convertir
            </button>
          </div>
        </section>
      </main>

      <div id="app-toast" class="toast" role="status" aria-live="polite" data-visible="false"></div>

      <nav class="bottom-nav" role="tablist" aria-label="Navegación principal">
        <button
          type="button"
          id="tab-btn-convert"
          class="nav-tab"
          role="tab"
          aria-selected="true"
          aria-controls="panel-convert"
          data-tab="convert"
        >
          ${ICONS.convert}
          <span>Convertir</span>
        </button>
        <button
          type="button"
          id="tab-btn-prompt"
          class="nav-tab"
          role="tab"
          aria-selected="false"
          aria-controls="panel-prompt"
          data-tab="prompt"
        >
          ${ICONS.prompt}
          <span>Prompt</span>
        </button>
        <button
          type="button"
          id="tab-btn-vault"
          class="nav-tab"
          role="tab"
          aria-selected="false"
          aria-controls="panel-vault"
          data-tab="vault"
        >
          ${ICONS.vault}
          <span>Bóveda</span>
          <span id="vault-nav-badge" class="nav-badge tabular" hidden>0</span>
        </button>
      </nav>
    </div>
  `;

  // DOM refs
  const toast = new ToastController(root.querySelector<HTMLElement>('#app-toast')!);

  const panels: Record<TabId, HTMLElement> = {
    convert: root.querySelector<HTMLElement>('#panel-convert')!,
    prompt: root.querySelector<HTMLElement>('#panel-prompt')!,
    vault: root.querySelector<HTMLElement>('#panel-vault')!,
  };
  const navTabs = Array.from(root.querySelectorAll<HTMLButtonElement>('.nav-tab'));
  const vaultNavBadge = root.querySelector<HTMLElement>('#vault-nav-badge')!;

  // Convert refs
  const btnPasteJson = root.querySelector<HTMLButtonElement>('#btn-paste-json')!;
  const btnClearJson = root.querySelector<HTMLButtonElement>('#btn-clear-json')!;
  const manualPasteDetails = root.querySelector<HTMLDetailsElement>('#manual-paste-details')!;
  const manualJsonInput = root.querySelector<HTMLTextAreaElement>('#manual-json-input')!;
  const btnApplyManualJson = root.querySelector<HTMLButtonElement>('#btn-apply-manual-json')!;
  const parseErrorBanner = root.querySelector<HTMLElement>('#parse-error-banner')!;
  const parseErrorText = root.querySelector<HTMLElement>('#parse-error-text')!;
  const emptyConvertState = root.querySelector<HTMLElement>('#empty-convert-state')!;
  const btnLoadSample = root.querySelector<HTMLButtonElement>('#btn-load-sample')!;
  const recipeWorkbench = root.querySelector<HTMLElement>('#recipe-workbench')!;
  const presetNameInput = root.querySelector<HTMLInputElement>('#preset-name-input')!;
  const recipeCategoryChip = root.querySelector<HTMLElement>('#recipe-category-chip')!;
  const parseWarningsBadge = root.querySelector<HTMLElement>('#parse-warnings-badge')!;
  const parseWarningsDetails = root.querySelector<HTMLDetailsElement>('#parse-warnings-details')!;
  const parseWarningsList = root.querySelector<HTMLUListElement>('#parse-warnings-list')!;
  const preflightBox = root.querySelector<HTMLElement>('#preflight-box')!;
  const preflightBadge = root.querySelector<HTMLElement>('#preflight-badge')!;
  const preflightSummary = root.querySelector<HTMLElement>('#preflight-summary')!;
  const preflightIssues = root.querySelector<HTMLUListElement>('#preflight-issues')!;
  const btnProtectSkin = root.querySelector<HTMLButtonElement>('#btn-protect-skin')!;
  const intensitySlider = root.querySelector<HTMLInputElement>('#intensity-slider')!;
  const intensityValue = root.querySelector<HTMLElement>('#intensity-value')!;
  const masksToggle = root.querySelector<HTMLButtonElement>('#masks-toggle')!;
  const masksEvReadout = root.querySelector<HTMLElement>('#masks-ev-readout')!;
  const compiledExtrasBlock = root.querySelector<HTMLElement>('#compiled-extras-block')!;
  const extrasToggle = root.querySelector<HTMLButtonElement>('#extras-toggle')!;
  const compiledExtrasList = root.querySelector<HTMLElement>('#compiled-extras-list')!;
  const btnExportXmp = root.querySelector<HTMLButtonElement>('#btn-export-xmp')!;
  const btnExportCube = root.querySelector<HTMLButtonElement>('#btn-export-cube')!;
  const btnSaveVault = root.querySelector<HTMLButtonElement>('#btn-save-vault')!;
  const manualExtrasPanel = root.querySelector<HTMLElement>('#manual-extras-panel')!;
  const manualExtrasCount = root.querySelector<HTMLElement>('#manual-extras-count')!;
  const manualExtrasList = root.querySelector<HTMLElement>('#manual-extras-list')!;

  // Prompt refs
  const photoFileInput = root.querySelector<HTMLInputElement>('#photo-file-input')!;
  const photometryCanvas = root.querySelector<HTMLCanvasElement>('#photometry-canvas')!;
  const photometryResult = root.querySelector<HTMLElement>('#photometry-result')!;
  const photometryTempPill = root.querySelector<HTMLElement>('#photometry-temp-pill')!;
  const btnClearPhoto = root.querySelector<HTMLButtonElement>('#btn-clear-photo')!;
  const metricLuma = root.querySelector<HTMLElement>('#metric-luma')!;
  const metricShadows = root.querySelector<HTMLElement>('#metric-shadows')!;
  const metricHighlights = root.querySelector<HTMLElement>('#metric-highlights')!;
  const photometrySwatches = root.querySelector<HTMLElement>('#photometry-swatches')!;
  const moodChips = Array.from(root.querySelectorAll<HTMLButtonElement>('#mood-chips .chip'));
  const refImageToggle = root.querySelector<HTMLButtonElement>('#ref-image-toggle')!;
  const promptPreviewText = root.querySelector<HTMLElement>('#prompt-preview-text')!;
  const btnCopyPrompt = root.querySelector<HTMLButtonElement>('#btn-copy-prompt')!;
  const btnCopyPromptLabel = root.querySelector<HTMLElement>('#btn-copy-prompt-label')!;

  // Vault refs
  const btnVaultBackup = root.querySelector<HTMLButtonElement>('#btn-vault-backup')!;
  const btnVaultRestore = root.querySelector<HTMLButtonElement>('#btn-vault-restore')!;
  const vaultRestoreInput = root.querySelector<HTMLInputElement>('#vault-restore-input')!;
  const vaultSearchInput = root.querySelector<HTMLInputElement>('#vault-search-input')!;
  const vaultCategoryChips = root.querySelector<HTMLElement>('#vault-category-chips')!;
  const vaultList = root.querySelector<HTMLElement>('#vault-list')!;
  const vaultEmpty = root.querySelector<HTMLElement>('#vault-empty')!;
  const vaultEmptyText = root.querySelector<HTMLElement>('#vault-empty-text')!;
  const btnVaultGoConvert = root.querySelector<HTMLButtonElement>('#btn-vault-go-convert')!;

  // Helpers
  function getEffectiveRecipe(): StyleRecipe | null {
    if (!workingRecipe) return null;
    const scaled = scaleRecipeIntensity(workingRecipe, intensityPct / 100);
    if (!includeExtrasInXmp) {
      delete scaled.extras;
    }
    return scaled;
  }

  function switchTab(next: TabId): void {
    if (activeTab === next) return;
    activeTab = next;
    for (const [id, panel] of Object.entries(panels) as Array<[TabId, HTMLElement]>) {
      const show = id === next;
      panel.hidden = !show;
      if (show) {
        panel.classList.add('entering');
        window.requestAnimationFrame(() => {
          panel.classList.remove('entering');
        });
      }
    }
    for (const btn of navTabs) {
      btn.setAttribute('aria-selected', String(btn.dataset['tab'] === next));
    }
    if (next === 'vault') {
      void refreshVault();
    } else if (next === 'prompt') {
      renderPromptTab();
    }
  }

  function renderPreflight(report: PreflightReport): void {
    preflightBox.dataset['status'] = report.status;
    if (report.status === 'ok') {
      preflightBadge.innerHTML = `${ICONS.shieldOk}<span>Semáforo: Seguro</span>`;
    } else if (report.status === 'warn') {
      preflightBadge.innerHTML = `${ICONS.alertWarn}<span>Semáforo: Revisar</span>`;
    } else {
      preflightBadge.innerHTML = `${ICONS.alertDanger}<span>Semáforo: Riesgo</span>`;
    }
    preflightSummary.textContent = report.summary;

    if (report.issues.length > 0) {
      preflightIssues.hidden = false;
      preflightIssues.innerHTML = report.issues
        .map(
          (issue) =>
            `<li><strong>${escapeHtml(issue.title)}:</strong> ${escapeHtml(issue.message)}</li>`
        )
        .join('');
    } else {
      preflightIssues.hidden = true;
      preflightIssues.innerHTML = '';
    }

    btnProtectSkin.hidden = !report.needsProtection;
  }

  function renderDynamicRecipeControls(): void {
    const effective = getEffectiveRecipe();
    if (!effective) return;

    intensityValue.textContent = `${intensityPct} %`;
    masksToggle.setAttribute('aria-checked', String(effective.masks_hint.enabled));

    if (effective.masks_hint.enabled) {
      masksEvReadout.textContent = `Sujeto ${fmtSignedEv(effective.masks_hint.subject_exposure)} · Fondo ${fmtSignedEv(effective.masks_hint.background_exposure)}`;
    } else {
      masksEvReadout.textContent = 'Desactivadas · solo ajustes globales en .xmp';
    }

    const baseExtrasSummaries = describeCompiledExtras(workingRecipe?.extras);
    if (baseExtrasSummaries.length > 0) {
      compiledExtrasBlock.hidden = false;
      extrasToggle.setAttribute('aria-checked', String(includeExtrasInXmp));
      const activeSummaries = includeExtrasInXmp
        ? describeCompiledExtras(effective.extras)
        : [];
      compiledExtrasList.innerHTML = includeExtrasInXmp
        ? (activeSummaries.length > 0
            ? activeSummaries
                .map((txt) => `<span class="pill pill-ok tabular">${escapeHtml(txt)}</span>`)
                .join('')
            : '<span class="pill">Intensidad 0 % · sin extras activos</span>')
        : '<span class="pill">Desactivados · no se escriben en .xmp</span>';
    } else {
      compiledExtrasBlock.hidden = true;
      compiledExtrasList.innerHTML = '';
    }

    renderPreflight(analyzeRecipe(effective));
  }

  function renderManualExtras(): void {
    const extras = workingRecipe?.manual_extras ?? [];
    if (extras.length === 0) {
      manualExtrasPanel.hidden = true;
      manualExtrasList.innerHTML = '';
      return;
    }

    manualExtrasPanel.hidden = false;
    manualExtrasCount.textContent = `${checkedExtras.size}/${extras.length}`;
    manualExtrasList.innerHTML = extras
      .map((item, idx) => {
        const isChecked = checkedExtras.has(idx);
        return `
          <label class="check-item${isChecked ? ' checked' : ''}">
            <input type="checkbox" data-extra-idx="${idx}"${isChecked ? ' checked' : ''} />
            <span>${escapeHtml(item)}</span>
          </label>
        `;
      })
      .join('');
  }

  function renderConvertTab(): void {
    if (parseError) {
      parseErrorBanner.hidden = false;
      parseErrorText.textContent = parseError;
    } else {
      parseErrorBanner.hidden = true;
      parseErrorText.textContent = '';
    }

    if (!workingRecipe) {
      emptyConvertState.hidden = false;
      recipeWorkbench.hidden = true;
      return;
    }

    emptyConvertState.hidden = true;
    recipeWorkbench.hidden = false;

    if (document.activeElement !== presetNameInput) {
      presetNameInput.value = workingRecipe.name;
    }
    recipeCategoryChip.textContent = workingRecipe.category;

    if (parseWarnings.length > 0) {
      parseWarningsBadge.hidden = false;
      parseWarningsBadge.textContent = `${parseWarnings.length} ajuste${parseWarnings.length === 1 ? '' : 's'}`;
      parseWarningsDetails.hidden = false;
      parseWarningsList.innerHTML = parseWarnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('');
    } else {
      parseWarningsBadge.hidden = true;
      parseWarningsDetails.hidden = true;
      parseWarningsDetails.open = false;
      parseWarningsList.innerHTML = '';
    }

    intensitySlider.value = String(intensityPct);
    renderDynamicRecipeControls();
    renderManualExtras();
  }

  function applyRawJson(rawText: string, silentIfEmpty = false): boolean {
    if (!rawText.trim()) {
      if (!silentIfEmpty) {
        parseError = 'El texto está vacío. Pega una respuesta JSON de Gemini.';
        renderConvertTab();
      }
      return false;
    }

    try {
      const result = parseGeminiJson(rawText);
      workingRecipe = result.recipe;
      activeVaultId = undefined;
      parseWarnings = result.warnings;
      parseError = null;
      intensityPct = 100;
      includeExtrasInXmp = true;
      checkedExtras = new Set<number>();
      manualPasteDetails.open = false;
      renderConvertTab();
      toast.show(`Receta "${workingRecipe.name}" cargada`, 'ok');
      return true;
    } catch (err) {
      parseError = err instanceof Error ? err.message : 'No se pudo leer el JSON pegado.';
      renderConvertTab();
      return false;
    }
  }

  function loadRecipeIntoConvert(recipe: StyleRecipe, vaultId?: string): void {
    workingRecipe = cloneRecipe(recipe);
    activeVaultId = vaultId;
    parseWarnings = [];
    parseError = null;
    intensityPct = 100;
    includeExtrasInXmp = true;
    checkedExtras = new Set<number>();
    manualJsonInput.value = JSON.stringify(workingRecipe, null, 2);
    manualPasteDetails.open = false;
    renderConvertTab();
    switchTab('convert');
  }

  function notifyExportSuccess(res: ExportFileResult, suffix = ''): void {
    if (res.mode === 'native') {
      const shareAction = res.cacheUri
        ? {
            label: 'Compartir',
            onClick: () => {
              void shareCachedFile(res.cacheUri!, res.filename);
            },
          }
        : undefined;
      toast.show(`Guardado en ${res.savedPath}`, 'ok', 5500, shareAction);
    } else {
      toast.show(`Exportado ${res.filename}${suffix}`, 'ok');
    }
  }

  async function triggerExportXmp(recipe: StyleRecipe): Promise<void> {
    try {
      const xmp = generateXmp(recipe);
      const filename = buildXmpFilename(recipe.name);
      const res = await exportTextFile(filename, xmp, 'xmp');
      notifyExportSuccess(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al compilar .XMP';
      toast.show(msg, 'danger', 3400);
    }
  }

  async function triggerExportCube(recipe: StyleRecipe): Promise<void> {
    try {
      const cube = generateCube(recipe);
      const filename = buildCubeFilename(recipe.name);
      const res = await exportTextFile(filename, cube, 'cube');
      notifyExportSuccess(res, ' (33x33x33)');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al compilar .CUBE';
      toast.show(msg, 'danger', 3400);
    }
  }

  // Prompt tab rendering
  function renderPromptTab(): void {
    if (photometry) {
      photometryResult.hidden = false;
      const tempText = TEMPERATURE_LABELS[photometry.temperatureLabel];
      photometryTempPill.textContent = `${photoFilename ? `${photoFilename} · ` : ''}~${photometry.estimatedKelvin}K · ${tempText}`;
      metricLuma.textContent = `${photometry.meanLuminancePct.toFixed(1)} %`;
      metricShadows.textContent = `${photometry.shadowsPct.toFixed(1)} %`;
      metricHighlights.textContent = `${photometry.highlightsPct.toFixed(1)} %`;

      photometrySwatches.innerHTML = photometry.dominantColors
        .map((c) => {
          const cssColor = hsvToCssRgb(c.hue, c.sat, c.val);
          return `
            <div class="swatch-item">
              <span class="swatch-dot" style="background:${cssColor}"></span>
              <div class="swatch-meta">
                <span class="swatch-name">${escapeHtml(c.name)}</span>
                <span class="swatch-pct tabular">${c.percent.toFixed(1)} %</span>
              </div>
            </div>
          `;
        })
        .join('');
    } else {
      photometryResult.hidden = true;
    }

    for (const chip of moodChips) {
      chip.setAttribute('aria-pressed', String(chip.dataset['mood'] === targetMood));
    }
    refImageToggle.setAttribute('aria-checked', String(hasReferenceImage));

    promptPreviewText.textContent = buildGeminiMasterPrompt({
      photometry,
      targetMood: targetMood || undefined,
      hasReferenceImage,
    });
  }

  // Vault tab rendering
  function updateVaultBadge(): void {
    if (vaultEntries.length > 0) {
      vaultNavBadge.hidden = false;
      vaultNavBadge.textContent = String(vaultEntries.length);
    } else {
      vaultNavBadge.hidden = true;
    }
  }

  function renderVaultTab(): void {
    updateVaultBadge();

    const categories = ['Todas', ...Array.from(new Set(vaultEntries.map((e) => e.category))).sort()];
    if (!categories.includes(vaultCategory)) {
      vaultCategory = 'Todas';
    }

    vaultCategoryChips.innerHTML = categories
      .map(
        (cat) =>
          `<button type="button" class="chip" data-vault-cat="${escapeHtml(cat)}" aria-pressed="${String(cat === vaultCategory)}">${escapeHtml(cat)}</button>`
      )
      .join('');

    const q = vaultSearch.trim().toLowerCase();
    const filtered = vaultEntries.filter((entry) => {
      if (vaultCategory !== 'Todas' && entry.category !== vaultCategory) {
        return false;
      }
      if (!q) return true;
      const inName = entry.name.toLowerCase().includes(q);
      const inCat = entry.category.toLowerCase().includes(q);
      const inTags = entry.recipe.tags.some((t) => t.toLowerCase().includes(q));
      return inName || inCat || inTags;
    });

    if (filtered.length === 0) {
      vaultList.innerHTML = '';
      vaultEmpty.hidden = false;
      vaultEmptyText.textContent =
        vaultEntries.length === 0
          ? 'Guarda tus recetas compiladas desde Convertir para re-exportarlas offline cuando quieras.'
          : 'Ningún preset coincide con tu búsqueda o categoría activa.';
      return;
    }

    vaultEmpty.hidden = true;
    vaultList.innerHTML = filtered
      .map((entry) => {
        const compiledCount = describeCompiledExtras(entry.recipe.extras).length;
        const manualCount = entry.recipe.manual_extras?.length ?? 0;
        return `
          <article class="vault-item" data-entry-id="${escapeHtml(entry.id)}">
            <div class="vault-item-head">
              <div style="min-width:0;display:flex;flex-direction:column;gap:4px">
                <h3 class="vault-item-title">${escapeHtml(entry.name)}</h3>
                <div class="meta-row">
                  <span class="pill">${escapeHtml(entry.category)}</span>
                  ${entry.recipe.masks_hint.enabled ? '<span class="pill">Máscaras IA</span>' : ''}
                  ${compiledCount > 0 ? `<span class="pill pill-ok tabular">${compiledCount} en .XMP</span>` : ''}
                  ${manualCount > 0 ? `<span class="pill tabular">${manualCount} manual</span>` : ''}
                </div>
              </div>
              <span class="vault-item-date tabular">${escapeHtml(formatDateShort(entry.updatedAt))}</span>
            </div>
            <div class="vault-actions">
              <button type="button" class="btn btn-primary btn-sm" data-vault-action="open" data-entry-id="${escapeHtml(entry.id)}">Abrir</button>
              <button type="button" class="btn btn-secondary btn-sm" data-vault-action="xmp" data-entry-id="${escapeHtml(entry.id)}">.XMP</button>
              <button type="button" class="btn btn-secondary btn-sm" data-vault-action="cube" data-entry-id="${escapeHtml(entry.id)}">.CUBE</button>
            </div>
            <div class="vault-actions-secondary">
              <button type="button" class="btn btn-ghost btn-sm" data-vault-action="duplicate" data-entry-id="${escapeHtml(entry.id)}">Duplicar</button>
              <button type="button" class="btn btn-danger-ghost btn-sm" data-vault-action="delete" data-entry-id="${escapeHtml(entry.id)}">${ICONS.trash}<span>Borrar</span></button>
            </div>
          </article>
        `;
      })
      .join('');
  }

  async function refreshVault(): Promise<void> {
    vaultEntries = await listVaultEntries();
    renderVaultTab();
  }

  // Event wiring — Navigation
  for (const btn of navTabs) {
    btn.addEventListener('click', () => {
      const target = btn.dataset['tab'] as TabId | undefined;
      if (target) switchTab(target);
    });
  }

  // Event wiring — Convert Tab
  btnPasteJson.addEventListener('click', async () => {
    const text = await readTextFromClipboard();
    if (text && text.trim()) {
      manualJsonInput.value = text;
      applyRawJson(text);
    } else {
      manualPasteDetails.open = true;
      manualJsonInput.focus();
      toast.show('Pega el JSON de Gemini en el campo manual', 'neutral');
    }
  });

  btnClearJson.addEventListener('click', () => {
    workingRecipe = null;
    activeVaultId = undefined;
    parseWarnings = [];
    parseError = null;
    intensityPct = 100;
    checkedExtras = new Set<number>();
    manualJsonInput.value = '';
    manualPasteDetails.open = false;
    renderConvertTab();
    toast.show('Espacio limpio', 'neutral');
  });

  btnApplyManualJson.addEventListener('click', () => {
    applyRawJson(manualJsonInput.value);
  });

  manualJsonInput.addEventListener('paste', () => {
    window.setTimeout(() => {
      if (manualJsonInput.value.includes('{') && manualJsonInput.value.includes('}')) {
        applyRawJson(manualJsonInput.value, true);
      }
    }, 0);
  });

  btnLoadSample.addEventListener('click', () => {
    manualJsonInput.value = SAMPLE_GEMINI_JSON;
    applyRawJson(SAMPLE_GEMINI_JSON);
  });

  presetNameInput.addEventListener('input', () => {
    if (!workingRecipe) return;
    const trimmed = presetNameInput.value.trim();
    workingRecipe.name = trimmed || 'Preset sin título';
  });

  btnProtectSkin.addEventListener('click', () => {
    if (!workingRecipe) return;
    workingRecipe = softenAndProtectSkin(workingRecipe);
    intensityPct = Math.min(intensityPct, 100);
    intensitySlider.value = String(intensityPct);
    renderDynamicRecipeControls();
    toast.show('Piel protegida y tonos equilibrados', 'ok');
  });

  intensitySlider.addEventListener('input', () => {
    intensityPct = Number(intensitySlider.value);
    renderDynamicRecipeControls();
  });

  const resetIntensityTo100 = () => {
    intensityPct = 100;
    intensitySlider.value = '100';
    renderDynamicRecipeControls();
    toast.show('Intensidad restablecida a 100 %', 'neutral', 1600);
  };

  intensitySlider.addEventListener('dblclick', resetIntensityTo100);
  intensitySlider.addEventListener('pointerup', (ev) => {
    if (ev.pointerType === 'touch') {
      const now = Date.now();
      if (now - lastSliderTapTs < 320) {
        resetIntensityTo100();
        lastSliderTapTs = 0;
      } else {
        lastSliderTapTs = now;
      }
    }
  });

  masksToggle.addEventListener('click', () => {
    if (!workingRecipe) return;
    workingRecipe.masks_hint.enabled = !workingRecipe.masks_hint.enabled;
    renderDynamicRecipeControls();
  });

  extrasToggle.addEventListener('click', () => {
    if (!workingRecipe) return;
    includeExtrasInXmp = !includeExtrasInXmp;
    renderDynamicRecipeControls();
  });

  btnExportXmp.addEventListener('click', async () => {
    const effective = getEffectiveRecipe();
    if (!effective) return;
    await triggerExportXmp(effective);
  });

  btnExportCube.addEventListener('click', async () => {
    const effective = getEffectiveRecipe();
    if (!effective) return;
    await triggerExportCube(effective);
  });

  btnSaveVault.addEventListener('click', async () => {
    const effective = getEffectiveRecipe();
    if (!effective) return;
    const saved = await saveVaultEntry(effective, activeVaultId);
    activeVaultId = saved.id;
    vaultEntries = await listVaultEntries();
    updateVaultBadge();
    toast.show(`"${saved.name}" guardado en Bóveda`, 'ok');
  });

  manualExtrasList.addEventListener('change', (ev) => {
    const target = ev.target as HTMLInputElement | null;
    if (!target || target.type !== 'checkbox') return;
    const idx = Number(target.dataset['extraIdx']);
    if (!Number.isInteger(idx)) return;
    if (target.checked) {
      checkedExtras.add(idx);
    } else {
      checkedExtras.delete(idx);
    }
    const label = target.closest('.check-item');
    if (label) {
      label.classList.toggle('checked', target.checked);
    }
    const total = workingRecipe?.manual_extras?.length ?? 0;
    manualExtrasCount.textContent = `${checkedExtras.size}/${total}`;
  });

  // Event wiring — Prompt Tab
  photoFileInput.addEventListener('change', async () => {
    const file = photoFileInput.files?.[0];
    if (!file) return;
    try {
      const img = await loadImageElement(file);
      const maxDim = 400;
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
      const w = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
      const h = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));

      photometryCanvas.width = w;
      photometryCanvas.height = h;
      const ctx = photometryCanvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        throw new Error('Contexto Canvas 2D no disponible.');
      }
      ctx.drawImage(img, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);
      photometry = analyzeImagePixels(imageData.data, w, h);
      photoFilename = file.name.slice(0, 26);
      renderPromptTab();
      toast.show('Fotometría calculada offline', 'ok');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo analizar la foto.';
      toast.show(msg, 'danger', 3200);
    }
  });

  btnClearPhoto.addEventListener('click', () => {
    photometry = undefined;
    photoFilename = '';
    photoFileInput.value = '';
    renderPromptTab();
  });

  for (const chip of moodChips) {
    chip.addEventListener('click', () => {
      const mood = chip.dataset['mood'] ?? '';
      targetMood = targetMood === mood ? '' : mood;
      renderPromptTab();
    });
  }

  refImageToggle.addEventListener('click', () => {
    hasReferenceImage = !hasReferenceImage;
    renderPromptTab();
  });

  btnCopyPrompt.addEventListener('click', async () => {
    const prompt = buildGeminiMasterPrompt({
      photometry,
      targetMood: targetMood || undefined,
      hasReferenceImage,
    });
    const copied = await copyTextToClipboard(prompt);
    if (copied) {
      btnCopyPromptLabel.textContent = 'Copiado';
      if (copyFeedbackTimer !== null) window.clearTimeout(copyFeedbackTimer);
      copyFeedbackTimer = window.setTimeout(() => {
        btnCopyPromptLabel.textContent = 'Copiar Prompt para Gemini';
        copyFeedbackTimer = null;
      }, 2000);
      toast.show('Prompt copiado para Gemini', 'ok');
    } else {
      toast.show('No se pudo acceder al portapapeles; abre la vista previa', 'warn', 3200);
    }
  });

  // Event wiring — Vault Tab
  vaultSearchInput.addEventListener('input', () => {
    vaultSearch = vaultSearchInput.value;
    renderVaultTab();
  });

  vaultCategoryChips.addEventListener('click', (ev) => {
    const btn = (ev.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-vault-cat]');
    if (!btn) return;
    vaultCategory = btn.dataset['vaultCat'] ?? 'Todas';
    renderVaultTab();
  });

  vaultList.addEventListener('click', async (ev) => {
    const btn = (ev.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-vault-action]');
    if (!btn) return;
    const action = btn.dataset['vaultAction'];
    const id = btn.dataset['entryId'];
    if (!action || !id) return;

    const entry = vaultEntries.find((e) => e.id === id);
    if (!entry) return;

    if (action === 'open') {
      loadRecipeIntoConvert(entry.recipe, entry.id);
      toast.show(`"${entry.name}" abierto en Convertir`, 'neutral');
    } else if (action === 'xmp') {
      await triggerExportXmp(entry.recipe);
    } else if (action === 'cube') {
      await triggerExportCube(entry.recipe);
    } else if (action === 'duplicate') {
      const dup = await duplicateVaultEntry(id);
      if (dup) {
        await refreshVault();
        toast.show(`Duplicado como "${dup.name}"`, 'ok');
      }
    } else if (action === 'delete') {
      await deleteVaultEntry(id);
      if (activeVaultId === id) activeVaultId = undefined;
      await refreshVault();
      toast.show(`"${entry.name}" borrado`, 'neutral');
    }
  });

  btnVaultBackup.addEventListener('click', async () => {
    const backup = await exportVaultBackup();
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const res = await exportTextFile(`PresetBridge_Backup_${today}`, backup, 'json');
    notifyExportSuccess(res);
  });

  btnVaultRestore.addEventListener('click', () => {
    vaultRestoreInput.click();
  });

  vaultRestoreInput.addEventListener('change', async () => {
    const file = vaultRestoreInput.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const result = await importVaultBackup(text);
      vaultEntries = result.entries;
      renderVaultTab();
      toast.show(
        `Importados: ${result.imported} · Omitidos: ${result.skipped}`,
        result.imported > 0 ? 'ok' : 'neutral'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Respaldo inválido.';
      toast.show(msg, 'danger', 3400);
    } finally {
      vaultRestoreInput.value = '';
    }
  });

  btnVaultGoConvert.addEventListener('click', () => {
    switchTab('convert');
  });

  // Initial render
  renderConvertTab();
  renderPromptTab();
  void refreshVault();
}
