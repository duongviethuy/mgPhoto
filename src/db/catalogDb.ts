/**
 * Local Lightroom-style Catalog Persistence using Dexie.js + IndexedDB.
 * Stores per-photo edits (XMP, 3D LUT, AI settings, manual faces), custom combos,
 * and recent albums offline in IndexedDB for instant 0ms restore across sessions.
 */

import Dexie, { type Table } from 'dexie';
import { PhotoEditState } from '../types';

export interface StoredPhotoEdit {
  photoId: string;
  edit: PhotoEditState;
  updatedAt: number;
}

export interface StoredLUT {
  id: string;
  name: string;
  size: number;
  data: Float32Array;
  createdAt: number;
}

export interface StoredPreference {
  key: string;
  value: unknown;
}

class MgPhotoCatalogDB extends Dexie {
  photoEdits!: Table<StoredPhotoEdit, string>;
  luts!: Table<StoredLUT, string>;
  prefs!: Table<StoredPreference, string>;

  constructor() {
    super('mgPhotoCatalogDB');
    this.version(1).stores({
      photoEdits: 'photoId, updatedAt',
      luts: 'id, name, createdAt',
      prefs: 'key',
    });
  }
}

export const catalogDb = new MgPhotoCatalogDB();

export async function savePhotoEditToDB(photoId: string, edit: PhotoEditState): Promise<void> {
  try {
    await catalogDb.photoEdits.put({
      photoId,
      edit,
      updatedAt: Date.now(),
    });
  } catch {
    // IndexedDB quota or private mode fallback
  }
}

export async function loadAllPhotoEditsForAlbum(
  photoIds: string[]
): Promise<Record<string, PhotoEditState>> {
  const map: Record<string, PhotoEditState> = {};
  if (photoIds.length === 0) return map;
  try {
    const rows = await catalogDb.photoEdits.bulkGet(photoIds);
    for (const row of rows) {
      if (row && row.photoId && row.edit) {
        // Backward-compatible migration: ensure masks array exists on older saved edits
        map[row.photoId] = {
          ...row.edit,
          masks: Array.isArray(row.edit.masks) ? row.edit.masks : [],
        };
      }
    }
  } catch {
    // ignore
  }
  return map;
}

export async function saveLUTToDB(lut: StoredLUT): Promise<void> {
  try {
    await catalogDb.luts.put(lut);
  } catch {
    // ignore
  }
}

export async function loadAllLUTsFromDB(): Promise<StoredLUT[]> {
  try {
    return await catalogDb.luts.orderBy('createdAt').reverse().toArray();
  } catch {
    return [];
  }
}

export async function deleteLUTFromDB(id: string): Promise<void> {
  try {
    await catalogDb.luts.delete(id);
  } catch {
    // ignore
  }
}

/** Store renderer preferences without touching catalog edits or personal LUTs. */
export async function loadPreferencesFromDB<T>(key: string): Promise<T | undefined> {
  try {
    return (await catalogDb.prefs.get(key))?.value as T | undefined;
  } catch {
    return undefined;
  }
}

export async function savePreferencesToDB<T>(key: string, value: T): Promise<void> {
  await catalogDb.prefs.put({ key, value });
}
