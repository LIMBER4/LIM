import { parseGeminiJson } from '../core/parser';
import { type StyleRecipe, cloneRecipe } from '../core/schema';

export interface VaultEntry {
  id: string;
  name: string;
  category: string;
  createdAt: string;
  updatedAt: string;
  recipe: StyleRecipe;
}

export interface VaultBackupPayload {
  app: 'PresetBridge';
  schemaVersion: 1;
  exportedAt: string;
  entries: VaultEntry[];
}

export interface VaultImportResult {
  imported: number;
  skipped: number;
  warnings: string[];
  entries: VaultEntry[];
}

const DB_NAME = 'preset-bridge-vault';
const DB_VERSION = 1;
const STORE_NAME = 'presets';
const FALLBACK_KEY = 'preset-bridge-vault-v1';

function generateEntryId(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `pb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function sortEntries(entries: VaultEntry[]): VaultEntry[] {
  return [...entries].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function hasIndexedDb(): boolean {
  try {
    return typeof globalThis.indexedDB !== 'undefined' && globalThis.indexedDB !== null;
  } catch {
    return false;
  }
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = globalThis.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('No se pudo abrir IndexedDB.'));
  });
}

async function idbGetAll(): Promise<VaultEntry[]> {
  const db = await openVaultDb();
  try {
    return await new Promise<VaultEntry[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as VaultEntry[]) ?? []);
      req.onerror = () => reject(req.error ?? new Error('Error leyendo IndexedDB.'));
    });
  } finally {
    db.close();
  }
}

async function idbPut(entry: VaultEntry): Promise<void> {
  const db = await openVaultDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Error escribiendo en IndexedDB.'));
    });
  } finally {
    db.close();
  }
}

async function idbDelete(id: string): Promise<void> {
  const db = await openVaultDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Error eliminando en IndexedDB.'));
    });
  } finally {
    db.close();
  }
}

async function idbClear(): Promise<void> {
  const db = await openVaultDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Error limpiando IndexedDB.'));
    });
  } finally {
    db.close();
  }
}

function lsReadAll(): VaultEntry[] {
  try {
    const raw = globalThis.localStorage?.getItem(FALLBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as VaultEntry[]) : [];
  } catch {
    return [];
  }
}

function lsWriteAll(entries: VaultEntry[]): void {
  try {
    globalThis.localStorage?.setItem(FALLBACK_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota errors in restricted environments
  }
}

export async function listVaultEntries(): Promise<VaultEntry[]> {
  if (hasIndexedDb()) {
    try {
      const items = await idbGetAll();
      return sortEntries(items.map((e) => ({ ...e, recipe: cloneRecipe(e.recipe) })));
    } catch {
      // Fallback to localStorage
    }
  }
  return sortEntries(lsReadAll().map((e) => ({ ...e, recipe: cloneRecipe(e.recipe) })));
}

export async function saveVaultEntry(
  recipe: StyleRecipe,
  existingId?: string
): Promise<VaultEntry> {
  const now = new Date().toISOString();
  const cleanRecipe = cloneRecipe(recipe);
  const current = await listVaultEntries();
  const existing = existingId ? current.find((e) => e.id === existingId) : undefined;

  const entry: VaultEntry = {
    id: existing ? existing.id : generateEntryId(),
    name: cleanRecipe.name,
    category: cleanRecipe.category,
    createdAt: existing ? existing.createdAt : now,
    updatedAt: now,
    recipe: cleanRecipe,
  };

  if (hasIndexedDb()) {
    try {
      await idbPut(entry);
      return { ...entry, recipe: cloneRecipe(entry.recipe) };
    } catch {
      // Fallback to localStorage
    }
  }

  const next = current.filter((e) => e.id !== entry.id);
  next.push(entry);
  lsWriteAll(next);
  return { ...entry, recipe: cloneRecipe(entry.recipe) };
}

export async function duplicateVaultEntry(id: string): Promise<VaultEntry | null> {
  const all = await listVaultEntries();
  const source = all.find((e) => e.id === id);
  if (!source) return null;

  const copyRecipe = cloneRecipe(source.recipe);
  const baseName = copyRecipe.name.replace(/\s*\(copia\)$/i, '').trim();
  copyRecipe.name = `${baseName} (copia)`.slice(0, 80);

  return saveVaultEntry(copyRecipe);
}

export async function deleteVaultEntry(id: string): Promise<boolean> {
  const all = await listVaultEntries();
  const exists = all.some((e) => e.id === id);
  if (!exists) return false;

  if (hasIndexedDb()) {
    try {
      await idbDelete(id);
      return true;
    } catch {
      // Fallback to localStorage
    }
  }

  lsWriteAll(all.filter((e) => e.id !== id));
  return true;
}

export async function clearVaultEntries(): Promise<void> {
  if (hasIndexedDb()) {
    try {
      await idbClear();
    } catch {
      // Fall through to clear fallback as well
    }
  }
  lsWriteAll([]);
}

export async function exportVaultBackup(): Promise<string> {
  const entries = await listVaultEntries();
  const payload: VaultBackupPayload = {
    app: 'PresetBridge',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    entries,
  };
  return JSON.stringify(payload, null, 2);
}

export async function importVaultBackup(rawJson: string): Promise<VaultImportResult> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('El archivo de respaldo no contiene JSON válido.');
  }

  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('El respaldo JSON tiene una estructura inválida.');
  }

  const obj = parsed as Record<string, unknown>;
  const rawEntries = Array.isArray(parsed) ? parsed : obj['entries'];
  if (!Array.isArray(rawEntries)) {
    throw new Error('El respaldo JSON no contiene una lista válida de "entries".');
  }

  const existing = await listVaultEntries();
  const existingIds = new Set(existing.map((e) => e.id));
  const warnings: string[] = [];
  let imported = 0;
  let skipped = 0;

  for (let i = 0; i < rawEntries.length; i++) {
    const rawItem = rawEntries[i];
    if (typeof rawItem !== 'object' || rawItem === null) {
      warnings.push(`Entrada #${i + 1} ignorada por formato inválido.`);
      skipped++;
      continue;
    }

    const item = rawItem as Record<string, unknown>;
    const candidateId =
      typeof item['id'] === 'string' && item['id'].trim() ? item['id'].trim() : generateEntryId();

    if (existingIds.has(candidateId)) {
      skipped++;
      continue;
    }

    const recipeSource = item['recipe'] ?? item;
    try {
      const { recipe, warnings: parseWarnings } = parseGeminiJson(JSON.stringify(recipeSource));
      if (parseWarnings.length > 0) {
        warnings.push(`"${recipe.name}": ${parseWarnings.length} ajuste(s) al normalizar.`);
      }
      const now = new Date().toISOString();
      const entry: VaultEntry = {
        id: candidateId,
        name: recipe.name,
        category: recipe.category,
        createdAt: typeof item['createdAt'] === 'string' ? item['createdAt'] : now,
        updatedAt: typeof item['updatedAt'] === 'string' ? item['updatedAt'] : now,
        recipe,
      };

      if (hasIndexedDb()) {
        try {
          await idbPut(entry);
        } catch {
          const fallbackAll = lsReadAll();
          fallbackAll.push(entry);
          lsWriteAll(fallbackAll);
        }
      } else {
        const fallbackAll = lsReadAll();
        fallbackAll.push(entry);
        lsWriteAll(fallbackAll);
      }

      existingIds.add(candidateId);
      imported++;
    } catch {
      warnings.push(`Entrada #${i + 1} omitida: receta incompatible.`);
      skipped++;
    }
  }

  const entries = await listVaultEntries();
  return { imported, skipped, warnings, entries };
}
