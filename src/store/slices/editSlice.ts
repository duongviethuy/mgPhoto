/**
 * Edit & History Slice — Quản lý toàn bộ thông số chỉnh sửa phi phá hủy (`editsByPhoto`),
 * Undo/Redo (tối đa 20 bước mỗi ảnh), áp Bộ màu/Bộ chỉnh sửa, Sao chép/Dán có chọn lọc
 * và Đồng bộ thông số cho nhiều ảnh hoặc toàn bộ album.
 *
 * NOTE (Hiệu năng):
 * - Các hàm cập nhật thanh trượt liên tục (`updateActiveXMP`, `updateActiveHSL`, `updateActiveAdjust`,
 *   `updateActiveBeauty`, `updateActiveEnhance`) dùng `scheduleSavePhotoEdit` (debounce 220ms)
 *   để kéo thanh trượt mượt mà ở 60fps trên mọi cấu hình đĩa/CPU.
 * - Khi đồng bộ/dán thông số sang ảnh khác, luôn giữ nguyên Crop/Rotate và vùng khuôn mặt riêng
 *   của từng ảnh đích để tránh cắt sai bố cục hoặc áp nhầm tọa độ mặt.
 */
import {
  PhotoEditState,
  cloneMask,
  cloneXMP,
  createDefaultEdit,
  createDefaultXMP,
} from '../../types';
import {
  RECENT_PRESETS_KEY,
  SliceCreator,
  cloneEdit,
  savePhotoEditNow,
  scheduleSavePhotoEdit,
  writeStringList,
} from './types';

export type EditSlice = Pick<
  import('./types').AppStore,
  | 'editsByPhoto'
  | 'undoStackByPhoto'
  | 'redoStackByPhoto'
  | 'clipboardEdit'
  | 'saveStatus'
  | 'lastSavedAt'
  | 'getEdit'
  | 'applyPresetToActive'
  | 'applyPresetToAlbum'
  | 'applyComboToActive'
  | 'applyComboToAlbum'
  | 'updateActiveXMP'
  | 'updateActiveHSL'
  | 'updateActiveAdjust'
  | 'updateActiveBeauty'
  | 'updateActiveEnhance'
  | 'resetActiveEdit'
  | 'resetPhotoEdit'
  | 'undoActiveEdit'
  | 'redoActiveEdit'
  | 'pushActiveUndoSnapshot'
  | 'syncActiveToSelected'
  | 'syncActiveToAlbum'
  | 'copyActiveEdit'
  | 'pasteEditToSelected'
  | 'pasteEditCategoriesToSelected'
>;

export const createEditSlice: SliceCreator<EditSlice> = (set, get) => ({
  editsByPhoto: {},
  undoStackByPhoto: {},
  redoStackByPhoto: {},
  clipboardEdit: null,
  saveStatus: 'saved',
  lastSavedAt: null,

  getEdit: (photoId) => {
    if (!photoId) return createDefaultEdit();
    return get().editsByPhoto[photoId] || createDefaultEdit();
  },

  pushActiveUndoSnapshot: () => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto } = get();
    if (!activePhotoId) return;
    const prev = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const prevStack = (undoStackByPhoto[activePhotoId] || []).slice(-19);
    set((s) => ({
      undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: [...prevStack, prev] },
      redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: [] },
    }));
  },

  applyPresetToActive: (preset) => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto } = get();
    if (!activePhotoId) return;
    const prev = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const current = cloneEdit(prev);
    current.preset_id = preset ? preset.id : null;
    current.preset_name = preset ? preset.name : null;
    current.xmp = preset?.params ? cloneXMP(preset.params) : createDefaultXMP();
    if (preset && current.adjust.preset_amount === 0) {
      current.adjust.preset_amount = 100;
    }
    const prevStack = (undoStackByPhoto[activePhotoId] || []).slice(-19);
    const nextRecent = preset
      ? [preset.id, ...get().recentPresetIds.filter((id) => id !== preset.id)].slice(0, 12)
      : get().recentPresetIds;
    if (preset) writeStringList(RECENT_PRESETS_KEY, nextRecent);

    set((s) => {
      const nextPre = { ...s.preAiXmpByPhoto };
      const nextRep = { ...s.autoDevelopByPhoto };
      delete nextPre[activePhotoId];
      delete nextRep[activePhotoId];
      return {
        editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: current },
        recentPresetIds: nextRecent,
        previewPreset: null,
        preAiXmpByPhoto: nextPre,
        autoDevelopByPhoto: nextRep,
        undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: [...prevStack, prev] },
        redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: [] },
        saveStatus: 'saving',
      };
    });
    savePhotoEditNow(activePhotoId, current, () =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
  },

  applyPresetToAlbum: (preset) => {
    const { photos, editsByPhoto } = get();
    if (photos.length === 0) return;
    const next = { ...editsByPhoto };
    for (const p of photos) {
      const cur = cloneEdit(next[p.id] || createDefaultEdit());
      cur.preset_id = preset ? preset.id : null;
      cur.preset_name = preset ? preset.name : null;
      cur.xmp = preset?.params ? cloneXMP(preset.params) : createDefaultXMP();
      if (preset && cur.adjust.preset_amount === 0) {
        cur.adjust.preset_amount = 100;
      }
      next[p.id] = cur;
      savePhotoEditNow(p.id, cur);
    }
    set({ editsByPhoto: next });
    get().showToast(
      preset
        ? `Đã áp bộ màu "${preset.name}" cho toàn bộ ${photos.length} ảnh!`
        : `Đã gỡ bộ màu khỏi toàn bộ ${photos.length} ảnh.`
    );
  },

  applyComboToActive: (combo) => {
    const { activePhotoId, editsByPhoto } = get();
    if (!activePhotoId) return;
    const current = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const { rotate_deg, crop_x, crop_y, crop_w, crop_h } = current.adjust;
    const applied: PhotoEditState = {
      preset_id: combo.preset_id,
      preset_name: combo.preset_name,
      xmp: cloneXMP(combo.xmp),
      adjust: { ...combo.adjust, rotate_deg, crop_x, crop_y, crop_w, crop_h },
      beauty: {
        ...combo.beauty,
        manual_faces: current.beauty.manual_faces || [],
        excluded_faces: current.beauty.excluded_faces || [],
        unselected_faces: current.beauty.unselected_faces || [],
      },
      enhance: { ...combo.enhance },
      masks: current.masks || [],
    };
    set({ editsByPhoto: { ...editsByPhoto, [activePhotoId]: applied } });
    savePhotoEditNow(activePhotoId, applied);
  },

  applyComboToAlbum: (combo) => {
    const { photos, editsByPhoto } = get();
    if (photos.length === 0) return;
    const next = { ...editsByPhoto };
    for (const p of photos) {
      const cur = cloneEdit(next[p.id] || createDefaultEdit());
      const { rotate_deg, crop_x, crop_y, crop_w, crop_h } = cur.adjust;
      next[p.id] = {
        preset_id: combo.preset_id,
        preset_name: combo.preset_name,
        xmp: cloneXMP(combo.xmp),
        adjust: { ...combo.adjust, rotate_deg, crop_x, crop_y, crop_w, crop_h },
        beauty: {
          ...combo.beauty,
          manual_faces: cur.beauty.manual_faces || [],
          excluded_faces: cur.beauty.excluded_faces || [],
          unselected_faces: cur.beauty.unselected_faces || [],
        },
        enhance: { ...combo.enhance },
        masks: cur.masks || [],
      };
      savePhotoEditNow(p.id, next[p.id]);
    }
    set({ editsByPhoto: next });
    get().showToast(`Đã áp bộ chỉnh sửa "${combo.name}" cho toàn bộ ${photos.length} ảnh!`);
  },

  updateActiveXMP: (patch) => {
    const { activePhotoId, editsByPhoto } = get();
    if (!activePhotoId) return;
    const cur = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    cur.xmp = { ...cur.xmp, ...patch };
    set({ editsByPhoto: { ...editsByPhoto, [activePhotoId]: cur }, saveStatus: 'saving' });
    scheduleSavePhotoEdit(activePhotoId, cur, () =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
  },

  updateActiveHSL: (kind, channel, val) => {
    const { activePhotoId, editsByPhoto } = get();
    if (!activePhotoId) return;
    const cur = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    cur.xmp = {
      ...cur.xmp,
      [kind]: { ...cur.xmp[kind], [channel]: val },
    };
    set({ editsByPhoto: { ...editsByPhoto, [activePhotoId]: cur }, saveStatus: 'saving' });
    scheduleSavePhotoEdit(activePhotoId, cur, () =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
  },

  updateActiveAdjust: (patch) => {
    const { activePhotoId, editsByPhoto } = get();
    if (!activePhotoId) return;
    const cur = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    cur.adjust = { ...cur.adjust, ...patch };
    set({ editsByPhoto: { ...editsByPhoto, [activePhotoId]: cur }, saveStatus: 'saving' });
    scheduleSavePhotoEdit(activePhotoId, cur, () =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
  },

  updateActiveBeauty: (patch) => {
    const { activePhotoId, editsByPhoto } = get();
    if (!activePhotoId) return;
    const cur = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    cur.beauty = { ...cur.beauty, ...patch };
    set({ editsByPhoto: { ...editsByPhoto, [activePhotoId]: cur }, saveStatus: 'saving' });
    scheduleSavePhotoEdit(activePhotoId, cur, () =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
  },

  updateActiveEnhance: (patch) => {
    const { activePhotoId, editsByPhoto } = get();
    if (!activePhotoId) return;
    const cur = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    cur.enhance = { ...cur.enhance, ...patch };
    set({ editsByPhoto: { ...editsByPhoto, [activePhotoId]: cur }, saveStatus: 'saving' });
    scheduleSavePhotoEdit(activePhotoId, cur, () =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
  },

  resetActiveEdit: () => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto } = get();
    if (!activePhotoId) return;
    const prev = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const def = createDefaultEdit();
    const prevStack = (undoStackByPhoto[activePhotoId] || []).slice(-19);
    set((s) => {
      const nextPre = { ...s.preAiXmpByPhoto };
      const nextRep = { ...s.autoDevelopByPhoto };
      delete nextPre[activePhotoId];
      delete nextRep[activePhotoId];
      return {
        editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: def },
        preAiXmpByPhoto: nextPre,
        autoDevelopByPhoto: nextRep,
        selectedMaskId: null,
        activeMaskTool: null,
        undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: [...prevStack, prev] },
        redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: [] },
      };
    });
    savePhotoEditNow(activePhotoId, def);
    get().showToast('Đã đặt lại ảnh hiện tại về gốc.');
  },

  resetPhotoEdit: (photoId) => {
    const { editsByPhoto } = get();
    const def = createDefaultEdit();
    set({ editsByPhoto: { ...editsByPhoto, [photoId]: def } });
    savePhotoEditNow(photoId, def);
    get().showToast('Đã đặt lại ảnh về gốc.');
  },

  undoActiveEdit: () => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto, redoStackByPhoto } = get();
    if (!activePhotoId) return;
    const stack = undoStackByPhoto[activePhotoId] || [];
    if (stack.length === 0) return;
    const previous = stack[stack.length - 1];
    const current = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const nextRedo = [...(redoStackByPhoto[activePhotoId] || []).slice(-19), current];
    set((s) => ({
      editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: cloneEdit(previous) },
      undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: stack.slice(0, -1) },
      redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: nextRedo },
    }));
    savePhotoEditNow(activePhotoId, previous);
    get().showToast('Đã hoàn tác (Undo).');
  },

  redoActiveEdit: () => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto, redoStackByPhoto } = get();
    if (!activePhotoId) return;
    const rStack = redoStackByPhoto[activePhotoId] || [];
    if (rStack.length === 0) return;
    const restored = rStack[rStack.length - 1];
    const current = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const nextUndo = [...(undoStackByPhoto[activePhotoId] || []).slice(-19), current];
    set((s) => ({
      editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: cloneEdit(restored) },
      undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: nextUndo },
      redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: rStack.slice(0, -1) },
    }));
    savePhotoEditNow(activePhotoId, restored);
    get().showToast('Đã làm lại (Redo).');
  },

  syncActiveToSelected: () => {
    const { activePhotoId, selectedPhotoIds, editsByPhoto } = get();
    if (!activePhotoId || selectedPhotoIds.length === 0) return;
    const src = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const next = { ...editsByPhoto };
    for (const id of selectedPhotoIds) {
      const existing = next[id] || createDefaultEdit();
      next[id] = {
        preset_id: src.preset_id,
        preset_name: src.preset_name,
        xmp: cloneXMP(src.xmp),
        adjust: {
          ...src.adjust,
          rotate_deg: existing.adjust.rotate_deg,
          crop_x: existing.adjust.crop_x,
          crop_y: existing.adjust.crop_y,
          crop_w: existing.adjust.crop_w,
          crop_h: existing.adjust.crop_h,
        },
        beauty: {
          ...src.beauty,
          manual_faces: existing.beauty.manual_faces || [],
          excluded_faces: existing.beauty.excluded_faces || [],
          unselected_faces: existing.beauty.unselected_faces || [],
        },
        enhance: { ...src.enhance },
        masks: (src.masks || []).map(cloneMask),
      };
      savePhotoEditNow(id, next[id]);
    }
    set({ editsByPhoto: next });
    get().showToast(`Đã đồng bộ chỉnh sửa cho ${selectedPhotoIds.length} ảnh đang chọn!`);
  },

  syncActiveToAlbum: () => {
    const { activePhotoId, photos, editsByPhoto } = get();
    if (!activePhotoId || photos.length === 0) return;
    const src = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const next = { ...editsByPhoto };
    for (const p of photos) {
      const existing = next[p.id] || createDefaultEdit();
      next[p.id] = {
        preset_id: src.preset_id,
        preset_name: src.preset_name,
        xmp: cloneXMP(src.xmp),
        adjust: {
          ...src.adjust,
          rotate_deg: existing.adjust.rotate_deg,
          crop_x: existing.adjust.crop_x,
          crop_y: existing.adjust.crop_y,
          crop_w: existing.adjust.crop_w,
          crop_h: existing.adjust.crop_h,
        },
        beauty: {
          ...src.beauty,
          manual_faces: existing.beauty.manual_faces || [],
          excluded_faces: existing.beauty.excluded_faces || [],
          unselected_faces: existing.beauty.unselected_faces || [],
        },
        enhance: { ...src.enhance },
        masks: (src.masks || []).map(cloneMask),
      };
      savePhotoEditNow(p.id, next[p.id]);
    }
    set({ editsByPhoto: next });
    get().showToast(`Đã đồng bộ toàn bộ cài đặt màu & AI cho ${photos.length} ảnh!`);
  },

  copyActiveEdit: () => {
    const { activePhotoId, editsByPhoto } = get();
    if (!activePhotoId) return;
    set({ clipboardEdit: cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit()) });
    get().showToast('Đã sao chép cài đặt ảnh.');
  },

  pasteEditToSelected: () => {
    const { clipboardEdit, selectedPhotoIds, editsByPhoto } = get();
    if (!clipboardEdit || selectedPhotoIds.length === 0) return;
    const next = { ...editsByPhoto };
    for (const id of selectedPhotoIds) {
      const existing = next[id] || createDefaultEdit();
      next[id] = {
        preset_id: clipboardEdit.preset_id,
        preset_name: clipboardEdit.preset_name,
        xmp: cloneXMP(clipboardEdit.xmp),
        adjust: {
          ...clipboardEdit.adjust,
          rotate_deg: existing.adjust.rotate_deg,
          crop_x: existing.adjust.crop_x,
          crop_y: existing.adjust.crop_y,
          crop_w: existing.adjust.crop_w,
          crop_h: existing.adjust.crop_h,
        },
        beauty: {
          ...clipboardEdit.beauty,
          manual_faces: existing.beauty.manual_faces || [],
          excluded_faces: existing.beauty.excluded_faces || [],
          unselected_faces: existing.beauty.unselected_faces || [],
        },
        enhance: { ...clipboardEdit.enhance },
        masks: (clipboardEdit.masks || []).map(cloneMask),
      };
      savePhotoEditNow(id, next[id]);
    }
    set({ editsByPhoto: next });
    get().showToast(`Đã dán cài đặt cho ${selectedPhotoIds.length} ảnh đã chọn.`, 'success');
  },

  pasteEditCategoriesToSelected: (categories) => {
    const { clipboardEdit, selectedPhotoIds, editsByPhoto } = get();
    if (!clipboardEdit || selectedPhotoIds.length === 0) return;
    const next = { ...editsByPhoto };
    for (const id of selectedPhotoIds) {
      const existing = cloneEdit(next[id] || createDefaultEdit());
      if (categories.preset) {
        existing.preset_id = clipboardEdit.preset_id;
        existing.preset_name = clipboardEdit.preset_name;
        existing.adjust.preset_amount = clipboardEdit.adjust.preset_amount;
      }
      if (categories.toneColor) {
        existing.xmp = {
          ...existing.xmp,
          auto_tone: clipboardEdit.xmp.auto_tone,
          convert_to_grayscale: clipboardEdit.xmp.convert_to_grayscale,
          camera_profile: clipboardEdit.xmp.camera_profile,
          wb_mode: clipboardEdit.xmp.wb_mode,
          wb_kelvin: clipboardEdit.xmp.wb_kelvin,
          temp: clipboardEdit.xmp.temp,
          tint: clipboardEdit.xmp.tint,
          exposure: clipboardEdit.xmp.exposure,
          contrast: clipboardEdit.xmp.contrast,
          highlights: clipboardEdit.xmp.highlights,
          shadows: clipboardEdit.xmp.shadows,
          whites: clipboardEdit.xmp.whites,
          blacks: clipboardEdit.xmp.blacks,
          vibrance: clipboardEdit.xmp.vibrance,
          saturation: clipboardEdit.xmp.saturation,
          parametric_shadows: clipboardEdit.xmp.parametric_shadows,
          parametric_darks: clipboardEdit.xmp.parametric_darks,
          parametric_lights: clipboardEdit.xmp.parametric_lights,
          parametric_highlights: clipboardEdit.xmp.parametric_highlights,
          tone_curve_rgb: clipboardEdit.xmp.tone_curve_rgb.map(([x, y]) => [x, y]),
          tone_curve_red: clipboardEdit.xmp.tone_curve_red.map(([x, y]) => [x, y]),
          tone_curve_green: clipboardEdit.xmp.tone_curve_green.map(([x, y]) => [x, y]),
          tone_curve_blue: clipboardEdit.xmp.tone_curve_blue.map(([x, y]) => [x, y]),
        };
      }
      if (categories.hslGrading) {
        existing.xmp = {
          ...existing.xmp,
          hsl_hue: { ...clipboardEdit.xmp.hsl_hue },
          hsl_sat: { ...clipboardEdit.xmp.hsl_sat },
          hsl_lum: { ...clipboardEdit.xmp.hsl_lum },
          point_colors: (clipboardEdit.xmp.point_colors || []).map((pc) => ({ ...pc })),
          split_shadow_hue: clipboardEdit.xmp.split_shadow_hue,
          split_shadow_sat: clipboardEdit.xmp.split_shadow_sat,
          split_highlight_hue: clipboardEdit.xmp.split_highlight_hue,
          split_highlight_sat: clipboardEdit.xmp.split_highlight_sat,
          split_balance: clipboardEdit.xmp.split_balance,
          cg_midtone_hue: clipboardEdit.xmp.cg_midtone_hue,
          cg_midtone_sat: clipboardEdit.xmp.cg_midtone_sat,
          cg_shadow_lum: clipboardEdit.xmp.cg_shadow_lum,
          cg_midtone_lum: clipboardEdit.xmp.cg_midtone_lum,
          cg_highlight_lum: clipboardEdit.xmp.cg_highlight_lum,
          cg_blending: clipboardEdit.xmp.cg_blending,
          cg_global_hue: clipboardEdit.xmp.cg_global_hue,
          cg_global_sat: clipboardEdit.xmp.cg_global_sat,
          cg_global_lum: clipboardEdit.xmp.cg_global_lum,
          shadow_tint: clipboardEdit.xmp.shadow_tint,
          cal_red_hue: clipboardEdit.xmp.cal_red_hue,
          cal_red_sat: clipboardEdit.xmp.cal_red_sat,
          cal_green_hue: clipboardEdit.xmp.cal_green_hue,
          cal_green_sat: clipboardEdit.xmp.cal_green_sat,
          cal_blue_hue: clipboardEdit.xmp.cal_blue_hue,
          cal_blue_sat: clipboardEdit.xmp.cal_blue_sat,
        };
      }
      if (categories.detail) {
        existing.xmp = {
          ...existing.xmp,
          texture: clipboardEdit.xmp.texture,
          clarity: clipboardEdit.xmp.clarity,
          dehaze: clipboardEdit.xmp.dehaze,
          sharpness: clipboardEdit.xmp.sharpness,
          sharpen_edge_masking: clipboardEdit.xmp.sharpen_edge_masking,
          vignette_amount: clipboardEdit.xmp.vignette_amount,
        };
      }
      if (categories.beauty) {
        existing.beauty = {
          ...clipboardEdit.beauty,
          manual_faces: existing.beauty.manual_faces || [],
          excluded_faces: existing.beauty.excluded_faces || [],
          unselected_faces: existing.beauty.unselected_faces || [],
        };
      }
      if (categories.enhance) {
        existing.enhance = { ...clipboardEdit.enhance };
      }
      if (categories.masks) {
        existing.masks = (clipboardEdit.masks || []).map(cloneMask);
      }
      next[id] = existing;
      savePhotoEditNow(id, existing);
    }
    set({ editsByPhoto: next, saveStatus: 'saved', lastSavedAt: Date.now() });
    get().showToast(`Đã dán nhóm chỉnh sửa đã chọn cho ${selectedPhotoIds.length} ảnh.`, 'success');
  },
});
