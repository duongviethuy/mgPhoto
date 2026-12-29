/**
 * UI & Modals Slice — Quản lý trạng thái giao diện chung: so sánh Trước/Sau,
 * chế độ Cắt ảnh (Crop), biểu đồ sáng Histogram, thông báo Toast, các hộp thoại
 * (Xuất ảnh, Cài đặt, Phím tắt) và sự kiện tiến trình trực tiếp.
 */
import { SliceCreator, ToastVariant } from './types';

export type UiSlice = Pick<
  import('./types').AppStore,
  | 'compareMode'
  | 'cropMode'
  | 'histogram'
  | 'toastMessage'
  | 'toastVariant'
  | 'exportModalOpen'
  | 'settingsModalOpen'
  | 'shortcutsModalOpen'
  | 'exportProgress'
  | 'autoDevelopProgress'
  | 'setCompareMode'
  | 'setCropMode'
  | 'setHistogram'
  | 'showToast'
  | 'setExportModalOpen'
  | 'setSettingsModalOpen'
  | 'setShortcutsModalOpen'
  | 'setExportProgress'
  | 'setAutoDevelopProgress'
>;

export const createUiSlice: SliceCreator<UiSlice> = (set, get) => ({
  compareMode: false,
  cropMode: false,
  histogram: null,
  toastMessage: null,
  toastVariant: 'info',

  exportModalOpen: false,
  settingsModalOpen: false,
  shortcutsModalOpen: false,
  exportProgress: null,
  autoDevelopProgress: null,

  setCompareMode: (v) => set({ compareMode: v }),

  setCropMode: (v) =>
    set((s) => ({
      cropMode: v,
      manualFaceMode: v ? false : s.manualFaceMode,
      activeMaskTool: v ? null : s.activeMaskTool,
      pointColorEyedropperActive: v ? false : s.pointColorEyedropperActive,
    })),

  setHistogram: (h) => set({ histogram: h }),

  showToast: (msg, variant) => {
    const inferred: ToastVariant =
      variant ??
      (/^(lỗi|không thể|thất bại)/i.test(msg)
        ? 'error'
        : /^(cảnh báo|chú ý|vui lòng)/i.test(msg)
        ? 'warning'
        : /^(đã |hoàn tất|khôi phục)/i.test(msg)
        ? 'success'
        : 'info');
    set({ toastMessage: msg, toastVariant: inferred });
    setTimeout(() => {
      if (get().toastMessage === msg) {
        set({ toastMessage: null });
      }
    }, 3200);
  },

  setExportModalOpen: (v) => set({ exportModalOpen: v }),
  setSettingsModalOpen: (v) => set({ settingsModalOpen: v }),
  setShortcutsModalOpen: (v) => set({ shortcutsModalOpen: v }),
  setExportProgress: (ev) => set({ exportProgress: ev }),
  setAutoDevelopProgress: (ev) => set({ autoDevelopProgress: ev }),
});
