/**
 * Album & Preset Slice — Quản lý danh sách ảnh trong album, chọn nhiều ảnh,
 * sắp xếp filmstrip, trạng thái đã xuất và danh mục bộ màu (Preset / Combo).
 *
 * NOTE:
 * - Khi mở album mới (`setAlbum`), slice tự động khôi phục các chỉnh sửa đã lưu
 *   từ IndexedDB (`loadAllPhotoEditsForAlbum`) theo cơ chế bất đồng bộ để không chặn UI.
 * - Khi đổi ảnh đang xem (`selectPhoto`), các trạng thái gắn với ảnh cũ như
 *   `detectedFaces`, `selectedMaskId`, `activeMaskTool` được reset để tránh áp nhầm.
 */
import { loadAllPhotoEditsForAlbum } from '../../db/catalogDb';
import {
  FAV_PRESETS_KEY,
  RECENT_PRESETS_KEY,
  SliceCreator,
  readStringList,
  writeStringList,
} from './types';

export type AlbumSlice = Pick<
  import('./types').AppStore,
  | 'albumFolder'
  | 'albumName'
  | 'subAlbums'
  | 'recentAlbums'
  | 'photos'
  | 'activePhotoId'
  | 'selectedPhotoIds'
  | 'presetFolder'
  | 'presets'
  | 'combos'
  | 'favoritePresetIds'
  | 'recentPresetIds'
  | 'previewPreset'
  | 'exportedPhotoIds'
  | 'failedExportPhotoIds'
  | 'setAlbum'
  | 'addPhotos'
  | 'setRecentAlbums'
  | 'selectPhoto'
  | 'setSelectedPhotoIds'
  | 'selectAllPhotos'
  | 'clearMultiSelection'
  | 'reorderPhoto'
  | 'removeSelectedPhotos'
  | 'setPresets'
  | 'setCombos'
  | 'toggleFavoritePreset'
  | 'setPreviewPreset'
  | 'markPhotosExported'
>;

export const createAlbumSlice: SliceCreator<AlbumSlice> = (set, get) => ({
  albumFolder: '',
  albumName: '',
  subAlbums: [],
  recentAlbums: [],
  photos: [],
  activePhotoId: null,
  selectedPhotoIds: [],

  presetFolder: '',
  presets: [],
  combos: [],
  favoritePresetIds: readStringList(FAV_PRESETS_KEY),
  recentPresetIds: readStringList(RECENT_PRESETS_KEY),
  previewPreset: null,

  exportedPhotoIds: {},
  failedExportPhotoIds: {},

  setAlbum: (folder, photos, albumName, subAlbums, recentAlbums) => {
    const firstId = photos.length > 0 ? photos[0].id : null;
    set((s) => ({
      albumFolder: folder,
      albumName: albumName || folder.split(/[\\/]/).filter(Boolean).pop() || 'Album',
      subAlbums: subAlbums ?? s.subAlbums,
      recentAlbums: recentAlbums ?? s.recentAlbums,
      photos,
      activePhotoId: firstId,
      selectedPhotoIds: firstId ? [firstId] : [],
      editsByPhoto: {},
      exportedPhotoIds: {},
      failedExportPhotoIds: {},
      analysisByPhoto: {},
      autoDevelopByPhoto: {},
      preAiXmpByPhoto: {},
      aiIntensityByPhoto: {},
      undoStackByPhoto: {},
      redoStackByPhoto: {},
      detectedFaces: [],
      selectedMaskId: null,
      activeMaskTool: null,
    }));

    // Khôi phục thông số chỉnh sửa đã lưu trước đó trong IndexedDB mà không chặn khung hình đầu tiên
    if (photos.length > 0) {
      loadAllPhotoEditsForAlbum(photos.map((p) => p.id)).then((restored) => {
        if (Object.keys(restored).length > 0) {
          set((s) => ({ editsByPhoto: { ...restored, ...s.editsByPhoto } }));
        }
      });
    }
  },

  addPhotos: (newPhotos) => {
    if (newPhotos.length === 0) return;
    const { photos, activePhotoId, albumName } = get();
    const existingIds = new Set(photos.map((p) => p.id));
    const uniqueNew = newPhotos.filter((p) => !existingIds.has(p.id));
    const merged = [...photos, ...uniqueNew];
    const nextActive = activePhotoId || merged[0]?.id || null;
    set({
      photos: merged,
      albumName: albumName || 'Ảnh tải lên',
      activePhotoId: nextActive,
      selectedPhotoIds: nextActive ? [nextActive] : [],
    });
  },

  setRecentAlbums: (albums) => set({ recentAlbums: albums }),

  selectPhoto: (id, multi = false, range = false) => {
    const { photos, activePhotoId, selectedPhotoIds } = get();
    if (range && activePhotoId) {
      const idxA = photos.findIndex((p) => p.id === activePhotoId);
      const idxB = photos.findIndex((p) => p.id === id);
      if (idxA >= 0 && idxB >= 0) {
        const [lo, hi] = idxA < idxB ? [idxA, idxB] : [idxB, idxA];
        const rangeIds = photos.slice(lo, hi + 1).map((p) => p.id);
        set({ activePhotoId: id, selectedPhotoIds: rangeIds });
        return;
      }
    }
    if (multi) {
      const exists = selectedPhotoIds.includes(id);
      const next = exists
        ? selectedPhotoIds.filter((x) => x !== id)
        : [...selectedPhotoIds, id];
      set({
        activePhotoId: id,
        selectedPhotoIds: next.length > 0 ? next : [id],
      });
      return;
    }
    set({
      activePhotoId: id,
      selectedPhotoIds: [id],
      detectedFaces: [],
      selectedMaskId: null,
      activeMaskTool: null,
    });
  },

  setSelectedPhotoIds: (ids, activeId) => {
    if (ids.length === 0) return;
    set((s) => ({
      selectedPhotoIds: ids,
      activePhotoId: activeId || (ids.includes(s.activePhotoId || '') ? s.activePhotoId : ids[0]),
    }));
  },

  selectAllPhotos: () => {
    const { photos } = get();
    set({ selectedPhotoIds: photos.map((p) => p.id) });
  },

  clearMultiSelection: () => {
    const { activePhotoId } = get();
    set({ selectedPhotoIds: activePhotoId ? [activePhotoId] : [] });
  },

  reorderPhoto: (fromId, toId) => {
    if (fromId === toId) return;
    const { photos } = get();
    const fromIdx = photos.findIndex((p) => p.id === fromId);
    const toIdx = photos.findIndex((p) => p.id === toId);
    if (fromIdx < 0 || toIdx < 0) return;
    const next = [...photos];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    set({ photos: next });
  },

  removeSelectedPhotos: () => {
    const { photos, selectedPhotoIds, activePhotoId } = get();
    if (selectedPhotoIds.length === 0) return;
    const removeSet = new Set(selectedPhotoIds);
    const remaining = photos.filter((p) => !removeSet.has(p.id));
    const nextActive =
      activePhotoId && !removeSet.has(activePhotoId)
        ? activePhotoId
        : remaining[0]?.id || null;
    set({
      photos: remaining,
      activePhotoId: nextActive,
      selectedPhotoIds: nextActive ? [nextActive] : [],
      selectedMaskId: null,
      activeMaskTool: null,
    });
    get().showToast(`Đã loại ${removeSet.size} ảnh khỏi danh sách review.`);
  },

  setPresets: (folder, presets) => set({ presetFolder: folder, presets }),
  setCombos: (combos) => set({ combos }),

  toggleFavoritePreset: (presetId) => {
    const cur = get().favoritePresetIds;
    const exists = cur.includes(presetId);
    const next = exists ? cur.filter((id) => id !== presetId) : [presetId, ...cur];
    writeStringList(FAV_PRESETS_KEY, next);
    set({ favoritePresetIds: next });
  },

  setPreviewPreset: (preset) => set({ previewPreset: preset }),

  markPhotosExported: (exportedIds, failedIds = []) => {
    set((s) => {
      const nextExp = { ...s.exportedPhotoIds };
      const nextFail = { ...s.failedExportPhotoIds };
      for (const id of exportedIds) {
        nextExp[id] = true;
        delete nextFail[id];
      }
      for (const id of failedIds) {
        nextFail[id] = true;
      }
      return { exportedPhotoIds: nextExp, failedExportPhotoIds: nextFail };
    });
  },
});
