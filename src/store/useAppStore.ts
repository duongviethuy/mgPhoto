/**
 * Zustand App Store tổng hợp của mgPhoto.
 *
 * NOTE (Kiến trúc):
 * File này chỉ đóng vai trò ghép nối 5 domain slice độc lập trong `src/store/slices/`:
 *  1. `albumSlice`        — Album, danh sách ảnh, đa chọn, preset/combo, trạng thái xuất
 *  2. `editSlice`         — Tham số chỉnh sửa, Undo/Redo, sao chép/dán, đồng bộ
 *  3. `aiAndFaceSlice`    — Danh mục mô hình AI, Auto-Develop, nhận diện & chọn khuôn mặt
 *  4. `maskAndColorSlice` — Mặt nạ cục bộ, Điểm màu 3D, LUT 3D, Soft Proofing & ICC
 *  5. `uiSlice`           — Trạng thái viewport, histogram, toast và modal
 *
 * Tất cả các export công khai (`useAppStore`, `ToastVariant`, `PasteCategories`,
 * `DEFAULT_PASTE_CATEGORIES`) giữ nguyên 100% tương thích ngược với toàn bộ component.
 */
import { create } from 'zustand';
import { createAiAndFaceSlice } from './slices/aiAndFaceSlice';
import { createAlbumSlice } from './slices/albumSlice';
import { createEditSlice } from './slices/editSlice';
import { createMaskAndColorSlice } from './slices/maskAndColorSlice';
import {
  AppStore,
  DEFAULT_PASTE_CATEGORIES,
  PasteCategories,
  ToastVariant,
} from './slices/types';
import { createUiSlice } from './slices/uiSlice';

export type { AppStore, PasteCategories, ToastVariant };
export { DEFAULT_PASTE_CATEGORIES };

export const useAppStore = create<AppStore>()((...args) => ({
  ...createAlbumSlice(...args),
  ...createEditSlice(...args),
  ...createAiAndFaceSlice(...args),
  ...createMaskAndColorSlice(...args),
  ...createUiSlice(...args),
}));
