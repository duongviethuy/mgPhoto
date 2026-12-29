/**
 * Mask, Point Color, 3D LUT & Color Management Slice
 * Quản lý mặt nạ cục bộ (Radial / Rectangle / Linear), mẫu Điểm màu 3D (tối đa 8 mẫu),
 * Bộ màu 3D `.cube` lưu trong IndexedDB, và trạng thái Soft Proofing / không gian màu ICC.
 *
 * NOTE:
 * - Bật công cụ vẽ mặt nạ hoặc ống hút Điểm màu sẽ tự động tắt các chế độ xung đột
 *   (`cropMode`, `manualFaceMode`) để con trỏ chuột trên Viewport không bị tranh chấp.
 * - Các thao tác kéo liên tục (`updateLocalMaskGeometry`, `updateLocalMaskAdjustments`,
 *   `updatePointColorSwatch`) dùng debounce IndexedDB để giữ 60fps trên mọi thiết bị.
 */
import { deleteLUTFromDB, saveLUTToDB } from '../../db/catalogDb';
import {
  LocalMask,
  MaskType,
  PointColorSwatch,
  cloneMask,
  createDefaultEdit,
  createDefaultMaskAdjustments,
  createDefaultMaskGeometry,
} from '../../types';
import { SliceCreator, cloneEdit, savePhotoEditNow, scheduleSavePhotoEdit } from './types';

export type MaskAndColorSlice = Pick<
  import('./types').AppStore,
  | 'activeMaskTool'
  | 'selectedMaskId'
  | 'showMaskOverlay'
  | 'pointColorEyedropperActive'
  | 'selectedPointColorId'
  | 'softProofEnabled'
  | 'softProofProfile'
  | 'softProofGamutWarning'
  | 'assumedInputProfile'
  | 'activeColorProfileInfo'
  | 'customLUTs'
  | 'activeLutId'
  | 'lutStrength'
  | 'setActiveMaskTool'
  | 'setSelectedMaskId'
  | 'setShowMaskOverlay'
  | 'addLocalMask'
  | 'updateLocalMask'
  | 'updateLocalMaskGeometry'
  | 'updateLocalMaskAdjustments'
  | 'duplicateLocalMask'
  | 'deleteLocalMask'
  | 'setPointColorEyedropperActive'
  | 'setSelectedPointColorId'
  | 'addPointColorSwatch'
  | 'updatePointColorSwatch'
  | 'deletePointColorSwatch'
  | 'setSoftProofEnabled'
  | 'setSoftProofProfile'
  | 'setSoftProofGamutWarning'
  | 'setAssumedInputProfile'
  | 'setActiveColorProfileInfo'
  | 'setCustomLUTs'
  | 'addCustomLUT'
  | 'removeCustomLUT'
  | 'setActiveLutId'
  | 'setLutStrength'
>;

export const createMaskAndColorSlice: SliceCreator<MaskAndColorSlice> = (set, get) => ({
  activeMaskTool: null,
  selectedMaskId: null,
  showMaskOverlay: true,
  pointColorEyedropperActive: false,
  selectedPointColorId: null,
  softProofEnabled: false,
  softProofProfile: 'srgb',
  softProofGamutWarning: false,
  assumedInputProfile: 'srgb',
  activeColorProfileInfo: null,
  customLUTs: [],
  activeLutId: null,
  lutStrength: 80,

  setActiveMaskTool: (tool) =>
    set((s) => ({
      activeMaskTool: tool,
      cropMode: tool ? false : s.cropMode,
      manualFaceMode: tool ? false : s.manualFaceMode,
      pointColorEyedropperActive: tool ? false : s.pointColorEyedropperActive,
    })),

  setSelectedMaskId: (id) => set({ selectedMaskId: id }),

  setShowMaskOverlay: (v) => set({ showMaskOverlay: v }),

  addLocalMask: (type, geometry) => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto } = get();
    if (!activePhotoId) return null;
    const prev = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const cur = cloneEdit(prev);
    const labelByType: Record<MaskType, string> = {
      radial: 'Vùng tròn / Elip',
      rectangle: 'Vùng chữ nhật',
      linear: 'Chuyển sắc tuyến tính',
    };
    const count = cur.masks.length + 1;
    const newMask: LocalMask = {
      id: `mask_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: `${labelByType[type]} ${count}`,
      type,
      enabled: true,
      visible: true,
      inverted: false,
      opacity: 100,
      feather: 50,
      show_overlay: true,
      geometry: { ...createDefaultMaskGeometry(type), ...(geometry || {}) },
      adjustments: createDefaultMaskAdjustments(),
    };
    cur.masks = [...cur.masks, newMask];
    const prevStack = (undoStackByPhoto[activePhotoId] || []).slice(-19);
    set((s) => ({
      editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: cur },
      selectedMaskId: newMask.id,
      activeMaskTool: null,
      undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: [...prevStack, prev] },
      redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: [] },
      saveStatus: 'saving',
    }));
    savePhotoEditNow(activePhotoId, cur, () =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
    return newMask;
  },

  updateLocalMask: (maskId, patch, pushUndo = false) => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto } = get();
    if (!activePhotoId) return;
    const prev = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const cur = cloneEdit(prev);
    cur.masks = cur.masks.map((m) => (m.id === maskId ? { ...m, ...patch } : m));
    const prevStack = (undoStackByPhoto[activePhotoId] || []).slice(-19);
    set((s) => ({
      editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: cur },
      ...(pushUndo
        ? {
            undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: [...prevStack, prev] },
            redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: [] },
          }
        : {}),
      saveStatus: 'saving',
    }));
    scheduleSavePhotoEdit(activePhotoId, cur, () =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
  },

  updateLocalMaskGeometry: (maskId, patch, pushUndo = false) => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto } = get();
    if (!activePhotoId) return;
    const prev = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const cur = cloneEdit(prev);
    cur.masks = cur.masks.map((m) =>
      m.id === maskId ? { ...m, geometry: { ...m.geometry, ...patch } } : m
    );
    const prevStack = (undoStackByPhoto[activePhotoId] || []).slice(-19);
    set((s) => ({
      editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: cur },
      ...(pushUndo
        ? {
            undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: [...prevStack, prev] },
            redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: [] },
          }
        : {}),
      saveStatus: 'saving',
    }));
    scheduleSavePhotoEdit(activePhotoId, cur, () =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
  },

  updateLocalMaskAdjustments: (maskId, patch, pushUndo = false) => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto } = get();
    if (!activePhotoId) return;
    const prev = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const cur = cloneEdit(prev);
    cur.masks = cur.masks.map((m) =>
      m.id === maskId ? { ...m, adjustments: { ...m.adjustments, ...patch } } : m
    );
    const prevStack = (undoStackByPhoto[activePhotoId] || []).slice(-19);
    set((s) => ({
      editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: cur },
      ...(pushUndo
        ? {
            undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: [...prevStack, prev] },
            redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: [] },
          }
        : {}),
      saveStatus: 'saving',
    }));
    scheduleSavePhotoEdit(activePhotoId, cur, () =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
  },

  duplicateLocalMask: (maskId) => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto } = get();
    if (!activePhotoId) return;
    const prev = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const src = prev.masks.find((m) => m.id === maskId);
    if (!src) return;
    const cur = cloneEdit(prev);
    const copy = cloneMask(src);
    copy.id = `mask_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    copy.name = `${src.name} (Bản sao)`;
    copy.geometry.cx = Math.min(0.95, copy.geometry.cx + 0.03);
    copy.geometry.cy = Math.min(0.95, copy.geometry.cy + 0.03);
    cur.masks = [...cur.masks, copy];
    const prevStack = (undoStackByPhoto[activePhotoId] || []).slice(-19);
    set((s) => ({
      editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: cur },
      selectedMaskId: copy.id,
      undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: [...prevStack, prev] },
      redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: [] },
      saveStatus: 'saving',
    }));
    savePhotoEditNow(activePhotoId, cur, () =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
    get().showToast(`Đã nhân bản mặt nạ "${src.name}".`);
  },

  deleteLocalMask: (maskId) => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto, selectedMaskId } = get();
    if (!activePhotoId) return;
    const prev = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const targetMask = prev.masks.find((m) => m.id === maskId);
    const cur = cloneEdit(prev);
    cur.masks = cur.masks.filter((m) => m.id !== maskId);
    const prevStack = (undoStackByPhoto[activePhotoId] || []).slice(-19);
    set((s) => ({
      editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: cur },
      selectedMaskId: selectedMaskId === maskId ? (cur.masks[0]?.id ?? null) : selectedMaskId,
      undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: [...prevStack, prev] },
      redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: [] },
      saveStatus: 'saving',
    }));
    savePhotoEditNow(activePhotoId, cur, () =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
    get().showToast(
      targetMask
        ? `Đã xóa mặt nạ "${targetMask.name}" (Ctrl+Z để hoàn tác).`
        : 'Đã xóa mặt nạ (Ctrl+Z để hoàn tác).'
    );
  },

  setPointColorEyedropperActive: (v) =>
    set((s) => ({
      pointColorEyedropperActive: v,
      cropMode: v ? false : s.cropMode,
      manualFaceMode: v ? false : s.manualFaceMode,
      activeMaskTool: v ? null : s.activeMaskTool,
    })),

  setSelectedPointColorId: (id) => set({ selectedPointColorId: id }),

  addPointColorSwatch: (swatch) => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto } = get();
    if (!activePhotoId) return null;
    const prev = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const cur = cloneEdit(prev);
    const list = [...(cur.xmp.point_colors || [])];
    if (list.length >= 8) {
      get().showToast('Tối đa 8 mẫu Điểm màu cho mỗi ảnh.', 'warning');
      return null;
    }
    const created: PointColorSwatch = {
      id: `pc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: swatch.name || `Màu ${list.length + 1}`,
      enabled: swatch.enabled ?? true,
      src_hue: swatch.src_hue,
      src_sat: swatch.src_sat,
      src_lum: swatch.src_lum,
      hue_shift: swatch.hue_shift ?? 0,
      sat_shift: swatch.sat_shift ?? 0,
      lum_shift: swatch.lum_shift ?? 0,
      hue_range: swatch.hue_range ?? 50,
      sat_range: swatch.sat_range ?? 50,
      lum_range: swatch.lum_range ?? 50,
    };
    list.push(created);
    cur.xmp.point_colors = list;
    const prevStack = (undoStackByPhoto[activePhotoId] || []).slice(-19);
    set((s) => ({
      editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: cur },
      selectedPointColorId: created.id,
      pointColorEyedropperActive: false,
      undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: [...prevStack, prev] },
      redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: [] },
      saveStatus: 'saving',
    }));
    savePhotoEditNow(activePhotoId, cur, () =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
    return created;
  },

  updatePointColorSwatch: (id, patch) => {
    const { activePhotoId, editsByPhoto } = get();
    if (!activePhotoId) return;
    const cur = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    cur.xmp.point_colors = (cur.xmp.point_colors || []).map((pc) =>
      pc.id === id ? { ...pc, ...patch } : pc
    );
    set((s) => ({
      editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: cur },
      saveStatus: 'saving',
    }));
    scheduleSavePhotoEdit(activePhotoId, cur, () =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
  },

  deletePointColorSwatch: (id) => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto, selectedPointColorId } = get();
    if (!activePhotoId) return;
    const prev = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const cur = cloneEdit(prev);
    cur.xmp.point_colors = (cur.xmp.point_colors || []).filter((pc) => pc.id !== id);
    const prevStack = (undoStackByPhoto[activePhotoId] || []).slice(-19);
    set((s) => ({
      editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: cur },
      selectedPointColorId:
        selectedPointColorId === id ? cur.xmp.point_colors?.[0]?.id ?? null : selectedPointColorId,
      undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: [...prevStack, prev] },
      redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: [] },
      saveStatus: 'saving',
    }));
    savePhotoEditNow(activePhotoId, cur, () =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
  },

  setSoftProofEnabled: (v) => set({ softProofEnabled: v }),
  setSoftProofProfile: (p) => set({ softProofProfile: p }),
  setSoftProofGamutWarning: (v) => set({ softProofGamutWarning: v }),
  setAssumedInputProfile: (p) => set({ assumedInputProfile: p }),
  setActiveColorProfileInfo: (info) => set({ activeColorProfileInfo: info }),

  setCustomLUTs: (luts) => set({ customLUTs: luts }),
  addCustomLUT: (lut) => {
    set((s) => ({
      customLUTs: [lut, ...s.customLUTs.filter((x) => x.id !== lut.id)],
      activeLutId: lut.id,
    }));
    void saveLUTToDB({
      id: lut.id,
      name: lut.name,
      size: lut.size,
      data: lut.floatData,
      createdAt: Date.now(),
    });
  },
  removeCustomLUT: (id) => {
    set((s) => ({
      customLUTs: s.customLUTs.filter((x) => x.id !== id),
      activeLutId: s.activeLutId === id ? null : s.activeLutId,
    }));
    void deleteLUTFromDB(id);
  },
  setActiveLutId: (id) => set({ activeLutId: id }),
  setLutStrength: (v) => set({ lutStrength: v }),
});
