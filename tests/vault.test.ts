import { beforeEach, describe, expect, it } from 'vitest';
import { createNeutralRecipe } from '../src/core/schema';
import {
  clearVaultEntries,
  deleteVaultEntry,
  duplicateVaultEntry,
  exportVaultBackup,
  importVaultBackup,
  listVaultEntries,
  saveVaultEntry,
} from '../src/storage/vault';

describe('vault (IndexedDB con fallback localStorage + Backup/Restore)', () => {
  beforeEach(async () => {
    await clearVaultEntries();
  });

  it('guarda, lista, duplica y borra recetas preservando metadatos y deep-clone', async () => {
    const r1 = createNeutralRecipe({
      name: 'Dark Moody 01',
      category: 'Moody',
      manual_extras: ['Viñeta -15'],
    });
    const saved = await saveVaultEntry(r1);
    expect(saved.id).toBeTruthy();
    expect(saved.name).toBe('Dark Moody 01');
    expect(saved.category).toBe('Moody');
    expect(saved.createdAt).toBeTruthy();
    expect(saved.updatedAt).toBeTruthy();
    expect(saved.recipe.manual_extras).toEqual(['Viñeta -15']);

    // Mutar r1 externo no altera lo guardado
    r1.name = 'Mutado';
    const all1 = await listVaultEntries();
    expect(all1).toHaveLength(1);
    expect(all1[0]!.name).toBe('Dark Moody 01');

    // Duplicar crea entrada independiente con "(copia)"
    const dup = await duplicateVaultEntry(saved.id);
    expect(dup).not.toBeNull();
    expect(dup!.id).not.toBe(saved.id);
    expect(dup!.name).toContain('Dark Moody 01');
    expect(dup!.name).toContain('copia');

    const all2 = await listVaultEntries();
    expect(all2).toHaveLength(2);

    // Borrar elimina solo el id indicado
    const removed = await deleteVaultEntry(saved.id);
    expect(removed).toBe(true);
    const all3 = await listVaultEntries();
    expect(all3).toHaveLength(1);
    expect(all3[0]!.id).toBe(dup!.id);
  });

  it('exporta respaldo JSON y restaura sin duplicar entradas existentes', async () => {
    const a = await saveVaultEntry(createNeutralRecipe({ name: 'Look A', category: 'Cine' }));
    await saveVaultEntry(createNeutralRecipe({ name: 'Look B', category: 'Retrato' }));

    const backupJson = await exportVaultBackup();
    const parsed = JSON.parse(backupJson) as { app: string; schemaVersion: number; entries: unknown[] };
    expect(parsed.app).toBe('PresetBridge');
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.entries).toHaveLength(2);

    // Borramos todo y restauramos
    await clearVaultEntries();
    expect(await listVaultEntries()).toHaveLength(0);

    const res1 = await importVaultBackup(backupJson);
    expect(res1.imported).toBe(2);
    expect(res1.skipped).toBe(0);
    expect(res1.entries).toHaveLength(2);

    // Re-importar el mismo respaldo omite duplicados por id
    const res2 = await importVaultBackup(backupJson);
    expect(res2.imported).toBe(0);
    expect(res2.skipped).toBe(2);
    expect(res2.entries.some((e) => e.id === a.id)).toBe(true);
  });

  it('rechaza un respaldo JSON inválido con error claro', async () => {
    await expect(importVaultBackup('no es json')).rejects.toThrow(/respaldo|JSON/i);
    await expect(importVaultBackup('{"entries": "mal"}')).rejects.toThrow(/entries|respaldo/i);
  });
});
