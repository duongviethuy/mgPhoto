import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckSquare,
  ChevronDown,
  Clipboard,
  ClipboardPaste,
  Layers,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  WandSparkles,
} from 'lucide-react';
import { AutoDevelopEngine } from '../ai/AutoDevelopEngine';
import { api } from '../api/client';
import {
  DEFAULT_PASTE_CATEGORIES,
  PasteCategories,
  useAppStore,
} from '../store/useAppStore';
import { readSynchronousPreferences } from '../store/preferences';
import { PhotoEditState } from '../types';

function hasManualEdits(edit?: PhotoEditState): boolean {
  if (!edit) return false;
  if (edit.preset_id) return true;
  if (Array.isArray(edit.masks) && edit.masks.some((m) => m.enabled)) return true;
  const x = edit.xmp;
  if (
    x.auto_tone ||
    x.convert_to_grayscale ||
    x.exposure !== 0 ||
    x.contrast !== 0 ||
    x.highlights !== 0 ||
    x.shadows !== 0 ||
    x.whites !== 0 ||
    x.blacks !== 0 ||
    x.temp !== 0 ||
    x.tint !== 0 ||
    x.vibrance !== 0 ||
    x.saturation !== 0 ||
    x.texture !== 0 ||
    x.clarity !== 0 ||
    x.dehaze !== 0 ||
    x.sharpness !== 0 ||
    x.vignette_amount !== 0
  ) {
    return true;
  }
  const a = edit.adjust;
  if (Math.abs(a.rotate_deg) > 0.01 || a.crop_w < 0.999 || a.crop_h < 0.999) return true;
  return false;
}

const ITEM_WIDTH = 90;
const ITEM_GAP = 8;
const ITEM_STRIDE = ITEM_WIDTH + ITEM_GAP;
const PADDING_X = 12;
const OVERSCAN = 6;

export const Filmstrip: React.FC = () => {
  const [showStrip, setShowStrip] = useState(() => readSynchronousPreferences().showFilmstrip);
  const [tooltipsEnabled, setTooltipsEnabled] = useState(() => readSynchronousPreferences().tooltips);
  useEffect(() => {
    const sync = (e: Event) => { setShowStrip((e as CustomEvent).detail.showFilmstrip); setTooltipsEnabled((e as CustomEvent).detail.tooltips); };
    window.addEventListener('mgphoto-preferences-changed', sync);
    return () => window.removeEventListener('mgphoto-preferences-changed', sync);
  }, []);
  // Targeted Zustand selectors: slider drags on active photo do NOT re-render the filmstrip
  const photos = useAppStore((s) => s.photos);
  const activePhotoId = useAppStore((s) => s.activePhotoId);
  const selectedPhotoIds = useAppStore((s) => s.selectedPhotoIds);
  const editsByPhoto = useAppStore((s) => s.editsByPhoto);
  const exportedPhotoIds = useAppStore((s) => s.exportedPhotoIds);
  const failedExportPhotoIds = useAppStore((s) => s.failedExportPhotoIds);
  const analysisByPhoto = useAppStore((s) => s.analysisByPhoto);
  const autoDevelopByPhoto = useAppStore((s) => s.autoDevelopByPhoto);
  const clipboardEdit = useAppStore((s) => s.clipboardEdit);
  const exportModalOpen = useAppStore((s) => s.exportModalOpen);
  const settingsModalOpen = useAppStore((s) => s.settingsModalOpen);

  const selectPhoto = useAppStore((s) => s.selectPhoto);
  const setSelectedPhotoIds = useAppStore((s) => s.setSelectedPhotoIds);
  const selectAllPhotos = useAppStore((s) => s.selectAllPhotos);
  const clearMultiSelection = useAppStore((s) => s.clearMultiSelection);
  const reorderPhoto = useAppStore((s) => s.reorderPhoto);
  const removeSelectedPhotos = useAppStore((s) => s.removeSelectedPhotos);
  const syncActiveToSelected = useAppStore((s) => s.syncActiveToSelected);
  const syncActiveToAlbum = useAppStore((s) => s.syncActiveToAlbum);
  const copyActiveEdit = useAppStore((s) => s.copyActiveEdit);
  const pasteEditToSelected = useAppStore((s) => s.pasteEditToSelected);
  const pasteEditCategoriesToSelected = useAppStore((s) => s.pasteEditCategoriesToSelected);
  const undoActiveEdit = useAppStore((s) => s.undoActiveEdit);
  const redoActiveEdit = useAppStore((s) => s.redoActiveEdit);
  const resetPhotoEdit = useAppStore((s) => s.resetPhotoEdit);
  const applyAutoDevelopReport = useAppStore((s) => s.applyAutoDevelopReport);
  const showToast = useAppStore((s) => s.showToast);

  const [pasteMenuOpen, setPasteMenuOpen] = useState(false);
  const [pasteCats, setPasteCats] = useState<PasteCategories>(DEFAULT_PASTE_CATEGORIES);

  const stripRef = useRef<HTMLDivElement>(null);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [viewportWidth, setViewportWidth] = useState(1200);
  const scrollRafRef = useRef<number | null>(null);

  // Drag-and-drop reorder state
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  // Marquee / sweep-select state
  const [sweepMode, setSweepMode] = useState(false);
  const [marquee, setMarquee] = useState<{
    startX: number;
    startY: number;
    curX: number;
    curY: number;
  } | null>(null);
  const marqueeRafRef = useRef<number | null>(null);
  const lastMarqueeSelectionRef = useRef('');

  // Right-click context menu state
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    photoId: string;
    photoPath: string;
  } | null>(null);

  const selectedSet = useMemo(() => new Set(selectedPhotoIds), [selectedPhotoIds]);

  // Track strip viewport width for horizontal virtualization
  useEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    const updateWidth = () => {
      const width = el.clientWidth || 1200;
      setViewportWidth((current) => current === width ? current : width);
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, [photos.length > 0]);

  const handleScroll = useCallback(() => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      if (stripRef.current) {
        setScrollLeft(stripRef.current.scrollLeft);
      }
    });
  }, []);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
    };
  }, []);

  const scrollToPhotoIndex = useCallback((idx: number) => {
    const el = stripRef.current;
    if (!el || idx < 0) return;
    const itemLeft = PADDING_X + idx * ITEM_STRIDE;
    const itemRight = itemLeft + ITEM_WIDTH;
    if (itemLeft < el.scrollLeft + PADDING_X) {
      el.scrollTo({ left: Math.max(0, itemLeft - PADDING_X), behavior: 'smooth' });
    } else if (itemRight > el.scrollLeft + el.clientWidth - PADDING_X) {
      el.scrollTo({
        left: Math.max(0, itemRight - el.clientWidth + PADDING_X),
        behavior: 'smooth',
      });
    }
  }, []);

  // Compute virtualized visible slice [startIdx, endIdx]
  const { startIdx, endIdx, visibleStart, visibleEnd, totalWidth } = useMemo(() => {
    const count = photos.length;
    const totW = Math.max(viewportWidth, PADDING_X * 2 + count * ITEM_STRIDE);
    const visStart = Math.max(0, Math.floor((scrollLeft - PADDING_X) / ITEM_STRIDE));
    const visEnd = Math.min(
      count - 1,
      Math.ceil((scrollLeft + viewportWidth - PADDING_X) / ITEM_STRIDE)
    );
    return {
      startIdx: Math.max(0, visStart - OVERSCAN),
      endIdx: Math.min(count - 1, visEnd + OVERSCAN),
      visibleStart: visStart,
      visibleEnd: visEnd,
      totalWidth: totW,
    };
  }, [photos.length, scrollLeft, viewportWidth]);

  // Close context menu on any outside click
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [contextMenu]);

  // Standard Desktop App Keyboard Shortcuts for Filmstrip
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (photos.length === 0 || exportModalOpen || settingsModalOpen) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }

      const mod = e.ctrlKey || e.metaKey;

      if (e.key === 'Delete' || e.key === 'Backspace') {
        const st = useAppStore.getState();
        const activeMasks = st.activePhotoId
          ? (st.editsByPhoto[st.activePhotoId]?.masks || [])
          : [];
        const hasSelectedMask = Boolean(
          st.selectedMaskId && activeMasks.some((m) => m.id === st.selectedMaskId)
        );

        // Ưu tiên 1: Nếu đang chọn mặt nạ (mask), phím Delete/Backspace CHỈ xóa mặt nạ đó — tuyệt đối không xóa ảnh.
        if (hasSelectedMask && st.selectedMaskId) {
          e.preventDefault();
          st.deleteLocalMask(st.selectedMaskId);
          return;
        }

        // Ưu tiên 2: Đang ở chế độ vẽ mặt nạ, cắt ảnh, focus trong bảng chỉnh sửa, hoặc đang mở tab Mặt nạ (mà không focus ở dải ảnh) thì không xóa ảnh.
        const activeEl = (document.activeElement as HTMLElement | null) || target;
        const inFilmstrip = Boolean(activeEl?.closest?.('[data-filmstrip="true"]'));
        const inAdjustPanel = Boolean(activeEl?.closest?.('[data-adjust-panel="true"]'));
        const maskPanelOpen = Boolean(document.querySelector('[data-mask-panel="true"]'));

        if (st.activeMaskTool || st.cropMode || inAdjustPanel || (maskPanelOpen && !inFilmstrip)) {
          return;
        }

        if (selectedPhotoIds.length > 0) {
          e.preventDefault();
          removeSelectedPhotos();
        }
        return;
      }

      if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        selectAllPhotos();
        return;
      }

      if (mod && e.key.toLowerCase() === 'c') {
        if (activePhotoId) {
          e.preventDefault();
          copyActiveEdit();
        }
        return;
      }

      if (mod && e.key.toLowerCase() === 'v') {
        if (clipboardEdit && selectedPhotoIds.length > 0) {
          e.preventDefault();
          pasteEditToSelected();
        }
        return;
      }

      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        undoActiveEdit();
        return;
      }
      if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
        e.preventDefault();
        redoActiveEdit();
        return;
      }

      if (e.key === 'Escape') {
        const st = useAppStore.getState();
        if (st.activeMaskTool) {
          st.setActiveMaskTool(null);
          return;
        }
        if (st.selectedMaskId) {
          st.setSelectedMaskId(null);
          return;
        }
        setSweepMode(false);
        setContextMenu(null);
        if (selectedPhotoIds.length > 1) {
          clearMultiSelection();
        }
        return;
      }

      if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        const targetIdx = e.key === 'Home' ? 0 : photos.length - 1;
        const targetPhoto = photos[targetIdx];
        if (targetPhoto) {
          selectPhoto(targetPhoto.id, false, e.shiftKey);
          scrollToPhotoIndex(targetIdx);
        }
        return;
      }

      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const idx = photos.findIndex((p) => p.id === activePhotoId);
        const delta = e.key === 'ArrowRight' ? 1 : -1;
        const nextIdx = Math.max(0, Math.min(photos.length - 1, (idx < 0 ? 0 : idx) + delta));
        const nextPhoto = photos[nextIdx];
        if (nextPhoto) {
          selectPhoto(nextPhoto.id, false, e.shiftKey);
          scrollToPhotoIndex(nextIdx);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    photos,
    activePhotoId,
    selectedPhotoIds,
    clipboardEdit,
    exportModalOpen,
    settingsModalOpen,
    selectPhoto,
    selectAllPhotos,
    clearMultiSelection,
    removeSelectedPhotos,
    copyActiveEdit,
    pasteEditToSelected,
    undoActiveEdit,
    redoActiveEdit,
    scrollToPhotoIndex,
  ]);

  const handleWheel = (e: React.WheelEvent) => {
    if (!stripRef.current) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      stripRef.current.scrollLeft += e.deltaY;
    }
  };

  const handleStripMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0 || !stripRef.current) return;
    const clickedOnCard = (e.target as HTMLElement).closest('[data-photo-card="true"]');
    if (clickedOnCard && !sweepMode && !e.altKey) return;

    e.preventDefault();
    const rect = stripRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left + stripRef.current.scrollLeft;
    const y = e.clientY - rect.top;
    lastMarqueeSelectionRef.current = '';
    setMarquee({ startX: x, startY: y, curX: x, curY: y });
  };

  const handleStripMouseMove = (e: React.MouseEvent) => {
    if (!marquee || !stripRef.current) return;
    const rect = stripRef.current.getBoundingClientRect();
    const curX = e.clientX - rect.left + stripRef.current.scrollLeft;
    const curY = e.clientY - rect.top;
    const nextMarquee = { ...marquee, curX, curY };
    if (marqueeRafRef.current === null) {
      marqueeRafRef.current = requestAnimationFrame(() => {
        marqueeRafRef.current = null;
        setMarquee(nextMarquee);
      });
    }

    // O(1) math-based hit test works across 1000+ virtualized items!
    const minX = Math.min(nextMarquee.startX, nextMarquee.curX);
    const maxX = Math.max(nextMarquee.startX, nextMarquee.curX);
    const firstHit = Math.max(0, Math.floor((minX - PADDING_X) / ITEM_STRIDE));
    const lastHit = Math.min(photos.length - 1, Math.floor((maxX - PADDING_X) / ITEM_STRIDE));

    const hitIds: string[] = [];
    for (let i = firstHit; i <= lastHit; i++) {
      const left = PADDING_X + i * ITEM_STRIDE;
      const right = left + ITEM_WIDTH;
      if (right >= minX && left <= maxX) {
        hitIds.push(photos[i].id);
      }
    }
    const selectionKey = hitIds.join('\u0000');
    if (hitIds.length > 0 && selectionKey !== lastMarqueeSelectionRef.current) {
      lastMarqueeSelectionRef.current = selectionKey;
      setSelectedPhotoIds(hitIds, hitIds[hitIds.length - 1]);
    }
  };

  const handleStripMouseUp = () => {
    if (marqueeRafRef.current !== null) {
      cancelAnimationFrame(marqueeRafRef.current);
      marqueeRafRef.current = null;
    }
    if (marquee) setMarquee(null);
  };

  if (photos.length === 0) return null;

  const visibleSlice = photos.slice(startIdx, endIdx + 1);

  return (
    showStrip && <div data-filmstrip="true" tabIndex={-1} className="h-[122px] shrink-0 bg-[#161B22] border-t border-[#262E3D] flex flex-col select-none outline-none" data-tooltips={tooltipsEnabled}>
      {/* Mini Toolbar */}
      <div className="h-8 px-3 border-b border-[var(--border)] flex items-center justify-between text-[11px] text-[var(--text-secondary)] gap-2 overflow-hidden">
        <div className="flex items-center gap-2.5 min-w-0 overflow-hidden">
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            Album: <b className="text-[var(--text-primary)]">{photos.length}</b> • Chọn:{' '}
            <b className="text-[#38bdf8]">{selectedPhotoIds.length}</b>
          </span>

          <button
            onClick={selectAllPhotos}
            className="hidden sm:inline text-[#60A5FA] hover:underline font-medium shrink-0 whitespace-nowrap"
          >
            Chọn tất cả
          </button>

          <button
            onClick={() => setSweepMode((v) => !v)}
            className={`hidden sm:flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium transition-colors shrink-0 whitespace-nowrap ${
              sweepMode
                ? 'bg-[var(--accent)] text-white border-[var(--accent)]'
                : 'bg-[var(--panel-elevated)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border-[var(--border)]'
            }`}
            title="Bật chế độ Quét chọn: kéo chuột qua nhiều ảnh để chọn nhanh hàng loạt"
          >
            <CheckSquare className="w-3 h-3" />
            {sweepMode ? 'Đang quét chọn' : 'Quét chọn'}
          </button>

          <span className="hidden 2xl:inline text-[10px] text-[#6B7280] truncate">
            {sweepMode
              ? 'Kéo chuột qua dải ảnh để quét chọn • Esc để thoát'
              : 'Del: Gỡ khỏi album • Ctrl+A: Chọn hết • Ctrl+C/V: Chép/Dán • Chuột phải: Tùy chọn'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {selectedPhotoIds.length > 1 && (
            <button
              onClick={syncActiveToSelected}
              className="mg-btn flex items-center gap-1 px-2 py-0.5 rounded bg-[#1E3A5F]/60 hover:bg-[#1E3A5F] text-[#93C5FD] font-medium whitespace-nowrap"
              title="Áp cài đặt màu & AI của ảnh hiện tại cho các ảnh đang chọn"
            >
              <Layers className="w-3 h-3" />
              Áp cho {selectedPhotoIds.length} ảnh
            </button>
          )}
          <button
            disabled={!activePhotoId}
            onClick={copyActiveEdit}
            className="mg-btn flex items-center gap-1 px-2 py-0.5 rounded hover:bg-[#1E2530] text-[#D1D5DB] disabled:opacity-35 whitespace-nowrap"
            title="Sao chép thông số chỉnh sửa của ảnh hiện tại (Ctrl+C)"
          >
            <Clipboard className="w-3 h-3" />
            Sao chép
          </button>
          <div className="relative flex items-center">
            <button
              disabled={!clipboardEdit || selectedPhotoIds.length === 0}
              onClick={pasteEditToSelected}
              className="mg-btn flex items-center gap-1 px-2 py-0.5 rounded-l hover:bg-[#1E3A5F]/50 text-[#60A5FA] font-medium disabled:opacity-35 whitespace-nowrap"
              title="Dán toàn bộ chỉnh sửa vào ảnh đang chọn (Ctrl+V)"
            >
              <ClipboardPaste className="w-3 h-3" />
              Dán ({selectedPhotoIds.length})
            </button>
            <button
              disabled={!clipboardEdit || selectedPhotoIds.length === 0}
              onClick={() => setPasteMenuOpen((v) => !v)}
              aria-label="Chọn nhóm chỉnh sửa để dán"
              className="mg-btn px-1 py-0.5 rounded-r hover:bg-[#1E3A5F]/50 text-[#60A5FA] disabled:opacity-35"
              title="Dán chọn lọc từng nhóm thông số (Ánh sáng, HSL, Làm đẹp AI...)"
            >
              <ChevronDown className="w-3 h-3" />
            </button>

            {pasteMenuOpen && clipboardEdit && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setPasteMenuOpen(false)} />
                <div className="mg-dropdown absolute right-0 bottom-full mb-1.5 w-60 rounded-xl bg-[#161B22] border border-[#364152] shadow-2xl z-50 p-2.5 space-y-2 text-xs text-[#E5E7EB]">
                  <div className="font-bold text-[11px] text-[#F3F4F6]">
                    Dán chọn lọc cho {selectedPhotoIds.length} ảnh
                  </div>
                  <div className="space-y-1.5 text-[11px]">
                    {(
                      [
                        ['preset', 'Bộ màu & Cường độ'],
                        ['toneColor', 'Ánh sáng, Cân bằng trắng & Màu sắc'],
                        ['hslGrading', 'Điều chỉnh màu & Phân màu'],
                        ['detail', 'Chi tiết, Độ nét & Tối 4 góc'],
                        ['beauty', 'Làm đẹp chân dung'],
                        ['enhance', 'Khử nhiễu & Phục hồi khuôn mặt'],
                        ['masks', 'Mặt nạ cục bộ'],
                      ] as Array<[keyof PasteCategories, string]>
                    ).map(([k, lbl]) => (
                      <label
                        key={k}
                        htmlFor={`paste-cat-${k}`}
                        className="flex items-center gap-2 cursor-pointer hover:text-white"
                      >
                        <input
                          id={`paste-cat-${k}`}
                          name={`paste-cat-${k}`}
                          type="checkbox"
                          checked={pasteCats[k]}
                          onChange={(e) =>
                            setPasteCats((prev) => ({ ...prev, [k]: e.target.checked }))
                          }
                          className="rounded accent-[#3B82F6]"
                        />
                        <span>{lbl}</span>
                      </label>
                    ))}
                  </div>
                  <button
                    onClick={() => {
                      pasteEditCategoriesToSelected(pasteCats);
                      setPasteMenuOpen(false);
                    }}
                    className="mg-btn w-full py-1.5 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] text-white text-[11px] font-semibold"
                  >
                    Dán nhóm đã chọn
                  </button>
                </div>
              </>
            )}
          </div>
          <button
            disabled={selectedPhotoIds.length === 0}
            onClick={removeSelectedPhotos}
            aria-label="Gỡ ảnh đang chọn khỏi album"
            className="mg-btn flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-red-500/15 text-[#6B7280] hover:text-red-400 disabled:opacity-35"
            title="Gỡ ảnh đang chọn khỏi album hiện tại (tệp ảnh gốc trên máy tính vẫn được giữ nguyên)"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Virtualized Horizontal Thumbnails with Priority Loading, Drag-Reorder & Marquee Sweep */}
      <div
        ref={stripRef}
        onScroll={handleScroll}
        onWheel={handleWheel}
        onMouseDown={handleStripMouseDown}
        onMouseMove={handleStripMouseMove}
        onMouseUp={handleStripMouseUp}
        onMouseLeave={handleStripMouseUp}
        className={`relative flex-1 overflow-x-auto overflow-y-hidden ${
          sweepMode ? 'cursor-crosshair' : ''
        }`}
      >
        <div
          className="relative h-full"
          style={{ width: `${totalWidth}px` }}
        >
          {visibleSlice.map((photo, offset) => {
            const idx = startIdx + offset;
            const isActive = photo.id === activePhotoId;
            const isSelected = selectedSet.has(photo.id);
            const edit = editsByPhoto[photo.id];
            const isAnalyzed = !!analysisByPhoto[photo.id] || !!autoDevelopByPhoto[photo.id];
            const isEdited = hasManualEdits(edit);
            const isExported = !!exportedPhotoIds[photo.id];
            const isExportFailed = !!failedExportPhotoIds[photo.id];
            const hasAI =
              !!edit &&
              (edit.beauty.enabled || edit.enhance.denoise > 0 || edit.enhance.face_restore > 0);
            const isDragOver = dragOverId === photo.id && draggedId !== photo.id;
            const isInViewport = idx >= visibleStart && idx <= visibleEnd;
            const leftPx = PADDING_X + idx * ITEM_STRIDE;

            return (
              <div
                key={photo.id}
                data-photo-card="true"
                draggable={!sweepMode}
                style={{
                  transform: `translate3d(${leftPx}px, 0, 0)`,
                  width: `${ITEM_WIDTH}px`,
                }}
                onDragStart={(e) => {
                  if (sweepMode) return;
                  setDraggedId(photo.id);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', photo.id);
                }}
                onDragOver={(e) => {
                  if (!draggedId || draggedId === photo.id) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  setDragOverId(photo.id);
                }}
                onDragLeave={() => {
                  if (dragOverId === photo.id) setDragOverId(null);
                }}
                onDrop={(e) => {
                  if (!draggedId) return;
                  e.preventDefault();
                  e.stopPropagation();
                  reorderPhoto(draggedId, photo.id);
                  setDraggedId(null);
                  setDragOverId(null);
                }}
                onDragEnd={() => {
                  setDraggedId(null);
                  setDragOverId(null);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  if (!selectedSet.has(photo.id)) {
                    selectPhoto(photo.id, false, false);
                  }
                  const menuW = 225;
                  const menuH = 240;
                  const x = Math.min(e.clientX, window.innerWidth - menuW - 8);
                  const y = Math.max(8, e.clientY - menuH);
                  setContextMenu({ x, y, photoId: photo.id, photoPath: photo.path });
                }}
                onClick={(e) => {
                  if (sweepMode) {
                    selectPhoto(photo.id, true, false);
                  } else {
                    selectPhoto(photo.id, e.ctrlKey || e.metaKey, e.shiftKey);
                  }
                }}
                className={`absolute top-2 h-[72px] rounded-xl overflow-hidden cursor-pointer border-2 transition-all duration-150 bg-[var(--input-bg)] ${
                  isDragOver
                    ? 'border-[#38bdf8] ring-2 ring-[#38bdf8]/40'
                    : isActive
                    ? 'border-[#38bdf8] z-10'
                    : isSelected
                    ? 'border-[var(--accent)]'
                    : 'border-[var(--border)] hover:border-[var(--border-strong)]'
                } ${draggedId === photo.id ? 'opacity-45' : ''}`}
                title={`${idx + 1}. ${photo.name}${photo.is_raw ? ' • Ảnh RAW' : ''}${isEdited ? (edit?.preset_name ? ` • Đã chỉnh (Bộ màu: ${edit.preset_name})` : ' • Đã chỉnh sửa') : ''}${isAnalyzed || hasAI ? ' • Đã cân chỉnh tự động' : ''}${isExported ? ' • Đã xuất ảnh' : ''}${isExportFailed ? ' • Xuất ảnh gặp lỗi' : ''}`}
              >
                <img
                  src={api.thumbUrl(photo.path, 180)}
                  alt={photo.name}
                  loading={isActive || isInViewport ? 'eager' : 'lazy'}
                  decoding="async"
                  fetchPriority={isActive || isInViewport ? 'high' : 'low'}
                  draggable={false}
                  className="w-full h-full object-cover pointer-events-none"
                />

                {/* Số thứ tự khung ảnh & trạng thái RAW gọn sắc nét */}
                <div className="absolute top-1 left-1 flex items-center gap-1 pointer-events-none">
                  <span className="px-1 py-[0.5px] rounded bg-[#0b1220]/80 text-[#f8fafc] text-[10px] font-bold tabular-nums">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  {selectedPhotoIds.length > 1 && isSelected && (
                    <span className="w-3.5 h-3.5 rounded bg-[var(--accent)] text-white flex items-center justify-center">
                      <Check className="w-2.5 h-2.5" />
                    </span>
                  )}
                  {photo.is_raw && (
                    <span className="px-1 py-[0.5px] rounded bg-amber-500/90 text-[#1c1202] text-[10px] font-bold">
                      RAW
                    </span>
                  )}
                </div>

                {/* Simplified Status Badge: Edited state only (secondary states moved into tooltip) */}
                {(isEdited || isAnalyzed || hasAI) && (
                  <div className="absolute top-1 right-1 pointer-events-none">
                    <span
                      className={`w-3.5 h-3.5 rounded-full text-white flex items-center justify-center shadow ${
                        isAnalyzed || hasAI ? 'bg-[#06B6D4]' : 'bg-[#3B82F6]'
                      }`}
                    >
                      <SlidersHorizontal className="w-2 h-2" />
                    </span>
                  </div>
                )}

                <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/70 to-transparent px-1 py-0.5 text-[10px] text-white truncate pointer-events-none">
                  {photo.name}
                </div>
              </div>
            );
          })}

          {/* Translucent Blue Marquee Sweep Box */}
          {marquee && (
            <div
              style={{
                left: Math.min(marquee.startX, marquee.curX),
                top: Math.min(marquee.startY, marquee.curY),
                width: Math.abs(marquee.curX - marquee.startX),
                height: Math.max(12, Math.abs(marquee.curY - marquee.startY)),
              }}
              className="absolute bg-[#2563EB]/20 border border-[#2563EB] rounded pointer-events-none z-20"
            />
          )}
        </div>
      </div>

      {/* Right-Click Context Menu */}
      {contextMenu && (
        <div
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-56 rounded-xl bg-[#161B22] border border-[#364152] shadow-2xl py-1.5 text-xs text-[#E5E7EB]"
        >
          <button
            onClick={() => {
              copyActiveEdit();
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-[#1E2530] flex items-center justify-between"
          >
            <span className="flex items-center gap-2">
              <Clipboard className="w-3.5 h-3.5 text-[#9CA3AF]" />
              Sao chép chỉnh sửa
            </span>
            <span className="text-[10px] text-[#6B7280]">Ctrl+C</span>
          </button>

          <button
            disabled={!clipboardEdit}
            onClick={() => {
              pasteEditToSelected();
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-[#1E2530] flex items-center justify-between disabled:opacity-40"
          >
            <span className="flex items-center gap-2">
              <ClipboardPaste className="w-3.5 h-3.5 text-[#60A5FA]" />
              Dán cho {selectedPhotoIds.length} ảnh
            </span>
            <span className="text-[10px] text-[#6B7280]">Ctrl+V</span>
          </button>

          <button
            onClick={() => {
              if (selectedPhotoIds.length > 1) {
                syncActiveToSelected();
              } else if (window.confirm(`Áp dụng thông số chỉnh sửa của ảnh hiện tại cho toàn bộ ${photos.length} ảnh trong album?`)) {
                syncActiveToAlbum();
              }
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-[#1E2530] flex items-center gap-2"
          >
            <Layers className="w-3.5 h-3.5 text-[#3B82F6]" />
            {selectedPhotoIds.length > 1
              ? `Áp dụng cho ${selectedPhotoIds.length} ảnh đang chọn`
              : `Áp dụng cho toàn bộ album (${photos.length})`}
          </button>

          <div className="my-1 border-t border-[#262E3D]" />

          <button
            onClick={async () => {
              const { photoId, photoPath } = contextMenu;
              setContextMenu(null);
              try {
                const report = await AutoDevelopEngine.run(api.originalUrl(photoPath, 600), 'auto', {
                  imagePath: photoPath,
                  qualityMode: 'balanced',
                });
                applyAutoDevelopReport(photoId, report, 100);
                showToast(
                  report.preservedOriginal
                    ? 'Ảnh đã cân bằng tốt — giữ nguyên ảnh gốc.'
                    : `Đã tự động cân chỉnh ảnh (${Math.round(report.elapsedMs)} ms).`,
                  'success'
                );
              } catch (err: any) {
                showToast(`Lỗi tự động cân chỉnh: ${err.message || err}`, 'error');
              }
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-[#06B6D4]/15 text-[#22D3EE] font-medium flex items-center gap-2"
          >
            <WandSparkles className="w-3.5 h-3.5 text-[#06B6D4]" />
            Tự động cân chỉnh ảnh này
          </button>

          <button
            onClick={() => {
              resetPhotoEdit(contextMenu.photoId);
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-[#1E2530] flex items-center gap-2"
          >
            <RotateCcw className="w-3.5 h-3.5 text-[#9CA3AF]" />
            Đặt lại ảnh về gốc
          </button>

          <div className="my-1 border-t border-[#262E3D]" />

          <button
            onClick={() => {
              removeSelectedPhotos();
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-red-500/15 text-red-400 font-medium flex items-center justify-between"
            title="Chỉ gỡ khỏi album đang mở, không xóa tệp ảnh gốc trên máy tính"
          >
            <span className="flex items-center gap-2">
              <Trash2 className="w-3.5 h-3.5" />
              Gỡ khỏi album ({selectedPhotoIds.length})
            </span>
            <span className="text-[10px] text-red-400/70">Del</span>
          </button>
        </div>
      )}
    </div>
  );
};
