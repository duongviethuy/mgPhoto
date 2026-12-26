import React, { useEffect, useRef, useState } from 'react';
import {
  CheckSquare,
  Clipboard,
  ClipboardPaste,
  Layers,
  RotateCcw,
  ScanSearch,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { AutoDevelopEngine } from '../ai/AutoDevelopEngine';
import { api } from '../api/client';
import { useAppStore } from '../store/useAppStore';

export const Filmstrip: React.FC = () => {
  const {
    photos,
    activePhotoId,
    selectedPhotoIds,
    editsByPhoto,
    analysisByPhoto,
    autoDevelopByPhoto,
    clipboardEdit,
    exportModalOpen,
    settingsModalOpen,
    selectPhoto,
    setSelectedPhotoIds,
    selectAllPhotos,
    clearMultiSelection,
    reorderPhoto,
    removeSelectedPhotos,
    syncActiveToSelected,
    syncActiveToAlbum,
    copyActiveEdit,
    pasteEditToSelected,
    undoActiveEdit,
    redoActiveEdit,
    resetPhotoEdit,
    applyAutoDevelopReport,
    showToast,
  } = useAppStore();

  const stripRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Drag-and-drop reorder state
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  // Marquee / sweep-select state ("quét chọn nhiều ảnh")
  const [sweepMode, setSweepMode] = useState(false);
  const [marquee, setMarquee] = useState<{
    startX: number;
    startY: number;
    curX: number;
    curY: number;
  } | null>(null);

  // Right-click context menu state
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    photoId: string;
    photoPath: string;
  } | null>(null);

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

      // Delete / Backspace: remove selected photos from review strip
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedPhotoIds.length > 0) {
          e.preventDefault();
          removeSelectedPhotos();
        }
        return;
      }

      // Ctrl+A: Select all photos
      if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        selectAllPhotos();
        return;
      }

      // Ctrl+C: Copy active photo edits
      if (mod && e.key.toLowerCase() === 'c') {
        if (activePhotoId) {
          e.preventDefault();
          copyActiveEdit();
        }
        return;
      }

      // Ctrl+V: Paste edits to selected photos
      if (mod && e.key.toLowerCase() === 'v') {
        if (clipboardEdit && selectedPhotoIds.length > 0) {
          e.preventDefault();
          pasteEditToSelected();
        }
        return;
      }

      // Ctrl+Z / Ctrl+Y: Undo / Redo active photo edits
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

      // Escape: Exit sweep mode, close context menu & collapse multi-selection
      if (e.key === 'Escape') {
        setSweepMode(false);
        setContextMenu(null);
        if (selectedPhotoIds.length > 1) {
          clearMultiSelection();
        }
        return;
      }

      // Home / End: Jump to first / last photo
      if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        const targetPhoto = e.key === 'Home' ? photos[0] : photos[photos.length - 1];
        if (targetPhoto) {
          selectPhoto(targetPhoto.id, false, e.shiftKey);
          itemRefs.current[targetPhoto.id]?.scrollIntoView({
            behavior: 'smooth',
            block: 'nearest',
            inline: 'nearest',
          });
        }
        return;
      }

      // ArrowLeft / ArrowRight (+ Shift range select)
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const idx = photos.findIndex((p) => p.id === activePhotoId);
        const delta = e.key === 'ArrowRight' ? 1 : -1;
        const nextIdx = Math.max(0, Math.min(photos.length - 1, (idx < 0 ? 0 : idx) + delta));
        const nextPhoto = photos[nextIdx];
        if (nextPhoto) {
          selectPhoto(nextPhoto.id, false, e.shiftKey);
          itemRefs.current[nextPhoto.id]?.scrollIntoView({
            behavior: 'smooth',
            block: 'nearest',
            inline: 'nearest',
          });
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
  ]);

  // Smooth mouse-wheel horizontal scrolling on Filmstrip
  const handleWheel = (e: React.WheelEvent) => {
    if (!stripRef.current) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      stripRef.current.scrollLeft += e.deltaY;
    }
  };

  // Start marquee sweep when dragging on empty background OR when Sweep Mode is active
  const handleStripMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0 || !stripRef.current) return;
    const clickedOnCard = (e.target as HTMLElement).closest('[data-photo-card="true"]');
    if (clickedOnCard && !sweepMode && !e.altKey) return;

    e.preventDefault();
    const rect = stripRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left + stripRef.current.scrollLeft;
    const y = e.clientY - rect.top;
    setMarquee({ startX: x, startY: y, curX: x, curY: y });
  };

  const handleStripMouseMove = (e: React.MouseEvent) => {
    if (!marquee || !stripRef.current) return;
    const rect = stripRef.current.getBoundingClientRect();
    const curX = e.clientX - rect.left + stripRef.current.scrollLeft;
    const curY = e.clientY - rect.top;
    const nextMarquee = { ...marquee, curX, curY };
    setMarquee(nextMarquee);

    // Compute intersecting thumbnails in real time
    const minX = Math.min(nextMarquee.startX, nextMarquee.curX);
    const maxX = Math.max(nextMarquee.startX, nextMarquee.curX);

    const hitIds: string[] = [];
    for (const p of photos) {
      const el = itemRefs.current[p.id];
      if (!el) continue;
      const left = el.offsetLeft;
      const right = left + el.offsetWidth;
      if (right >= minX && left <= maxX) {
        hitIds.push(p.id);
      }
    }
    if (hitIds.length > 0) {
      setSelectedPhotoIds(hitIds, hitIds[hitIds.length - 1]);
    }
  };

  const handleStripMouseUp = () => {
    if (marquee) setMarquee(null);
  };

  if (photos.length === 0) return null;

  return (
    <div className="h-[126px] shrink-0 bg-white border-t border-[#E5E7EB] flex flex-col select-none">
      {/* Mini Toolbar */}
      <div className="h-8 px-3 border-b border-[#F1F3F6] flex items-center justify-between text-[11px] text-[#6B7280] gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="shrink-0">
            Album: <b className="text-[#111827]">{photos.length}</b> • Đang chọn:{' '}
            <b className="text-[#2563EB]">{selectedPhotoIds.length}</b>
          </span>

          <button
            onClick={selectAllPhotos}
            className="text-[#2563EB] hover:underline font-medium shrink-0"
          >
            Chọn tất cả
          </button>

          <button
            onClick={() => setSweepMode((v) => !v)}
            className={`flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium transition-colors shrink-0 ${
              sweepMode
                ? 'bg-[#2563EB] text-white border-[#2563EB]'
                : 'bg-[#F7F8FA] hover:bg-[#F1F3F6] text-[#374151] border-[#E5E7EB]'
            }`}
            title="Bật chế độ Quét chọn: kéo chuột qua nhiều ảnh để chọn nhanh hàng loạt"
          >
            <CheckSquare className="w-3 h-3" />
            {sweepMode ? 'Đang quét chọn' : 'Quét chọn'}
          </button>

          <span className="hidden xl:inline text-[10px] text-[#9CA3AF] truncate">
            {sweepMode
              ? 'Kéo chuột qua dải ảnh để quét chọn • Esc để thoát'
              : 'Del: Xóa • Ctrl+A: Chọn hết • Ctrl+C/V: Chép/Dán • Chuột phải: Menu'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {selectedPhotoIds.length > 1 && (
            <button
              onClick={syncActiveToSelected}
              className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] font-medium"
              title="Áp cài đặt màu & AI của ảnh hiện tại cho các ảnh đang chọn"
            >
              <Layers className="w-3 h-3" />
              Áp cho {selectedPhotoIds.length} ảnh
            </button>
          )}
          <button
            disabled={!activePhotoId}
            onClick={copyActiveEdit}
            className="flex items-center gap-1 px-2 py-0.5 rounded hover:bg-[#F1F3F6] text-[#374151] disabled:opacity-40"
          >
            <Clipboard className="w-3 h-3" />
            Sao chép
          </button>
          <button
            disabled={!clipboardEdit || selectedPhotoIds.length === 0}
            onClick={pasteEditToSelected}
            className="flex items-center gap-1 px-2 py-0.5 rounded hover:bg-[#EFF6FF] text-[#2563EB] font-medium disabled:opacity-40"
          >
            <ClipboardPaste className="w-3 h-3" />
            Dán ({selectedPhotoIds.length})
          </button>
          <button
            disabled={selectedPhotoIds.length === 0}
            onClick={removeSelectedPhotos}
            className="flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-red-50 text-[#9CA3AF] hover:text-red-600 disabled:opacity-40"
            title="Loại ảnh đang chọn khỏi danh sách review (không xóa file gốc trên máy)"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Horizontal Thumbnails with Drag-Reorder & Marquee Sweep */}
      <div
        ref={stripRef}
        onWheel={handleWheel}
        onMouseDown={handleStripMouseDown}
        onMouseMove={handleStripMouseMove}
        onMouseUp={handleStripMouseUp}
        onMouseLeave={handleStripMouseUp}
        className={`relative flex-1 overflow-x-auto overflow-y-hidden px-3 py-2 flex items-center gap-2 ${
          sweepMode ? 'cursor-crosshair' : ''
        }`}
      >
        {photos.map((photo, idx) => {
          const isActive = photo.id === activePhotoId;
          const isSelected = selectedPhotoIds.includes(photo.id);
          const edit = editsByPhoto[photo.id];
          const isAnalyzed = !!analysisByPhoto[photo.id] || !!autoDevelopByPhoto[photo.id];
          const hasPreset = !!edit?.preset_id;
          const hasAI =
            !!edit &&
            (edit.beauty.enabled || edit.enhance.denoise > 0 || edit.enhance.face_restore > 0);
          const isDragOver = dragOverId === photo.id && draggedId !== photo.id;

          return (
            <div
              key={photo.id}
              ref={(el) => {
                itemRefs.current[photo.id] = el;
              }}
              data-photo-card="true"
              draggable={!sweepMode}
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
                if (!selectedPhotoIds.includes(photo.id)) {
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
              className={`relative shrink-0 w-[90px] h-[74px] rounded-lg overflow-hidden cursor-pointer border-2 transition-all bg-[#F1F3F6] ${
                isDragOver
                  ? 'border-[#2563EB] ring-2 ring-[#2563EB]/40 -translate-y-0.5'
                  : isActive
                  ? 'border-[#2563EB] shadow-md scale-[1.03]'
                  : isSelected
                  ? 'border-[#60A5FA] ring-1 ring-[#60A5FA]/40'
                  : 'border-transparent hover:border-[#D1D5DB]'
              } ${draggedId === photo.id ? 'opacity-45' : ''}`}
              title={`${idx + 1}. ${photo.name}`}
            >
              <img
                src={api.thumbUrl(photo.path, 180)}
                alt={photo.name}
                loading="lazy"
                draggable={false}
                className="w-full h-full object-cover pointer-events-none"
              />

              {/* Index & RAW Badge */}
              <div className="absolute top-1 left-1 flex items-center gap-0.5 pointer-events-none">
                <span className="px-1 py-[0.5px] rounded bg-black/55 text-white text-[9px] font-semibold">
                  {idx + 1}
                </span>
                {photo.is_raw && (
                  <span className="px-1 py-[0.5px] rounded bg-amber-500/90 text-white text-[9px] font-bold">
                    RAW
                  </span>
                )}
              </div>

              {/* Preset, AI Analysis & AI Local Badges */}
              <div className="absolute top-1 right-1 flex items-center gap-0.5 pointer-events-none">
                {isAnalyzed && (
                  <span
                    className="w-2.5 h-2.5 rounded-full bg-emerald-500 border border-white shadow"
                    title="Đã phân tích & cân màu AI"
                  />
                )}
                {hasPreset && (
                  <span
                    className="w-2.5 h-2.5 rounded-full bg-[#2563EB] border border-white shadow"
                    title={`Preset: ${edit.preset_name}`}
                  />
                )}
                {hasAI && (
                  <span
                    className="w-3.5 h-3.5 rounded-full bg-violet-600 text-white flex items-center justify-center shadow"
                    title="Đã bật AI Local"
                  >
                    <Sparkles className="w-2 h-2" />
                  </span>
                )}
              </div>

              <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/70 to-transparent px-1 py-0.5 text-[9px] text-white truncate pointer-events-none">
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

      {/* Right-Click Context Menu */}
      {contextMenu && (
        <div
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-56 rounded-xl bg-white border border-[#E5E7EB] shadow-xl py-1.5 text-xs text-[#111827]"
        >
          <button
            onClick={() => {
              copyActiveEdit();
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-[#F3F4F6] flex items-center justify-between"
          >
            <span className="flex items-center gap-2">
              <Clipboard className="w-3.5 h-3.5 text-[#6B7280]" />
              Sao chép chỉnh sửa
            </span>
            <span className="text-[10px] text-[#9CA3AF]">Ctrl+C</span>
          </button>

          <button
            disabled={!clipboardEdit}
            onClick={() => {
              pasteEditToSelected();
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-[#F3F4F6] flex items-center justify-between disabled:opacity-40"
          >
            <span className="flex items-center gap-2">
              <ClipboardPaste className="w-3.5 h-3.5 text-[#2563EB]" />
              Dán cho {selectedPhotoIds.length} ảnh
            </span>
            <span className="text-[10px] text-[#9CA3AF]">Ctrl+V</span>
          </button>

          <button
            onClick={() => {
              if (selectedPhotoIds.length > 1) {
                syncActiveToSelected();
              } else {
                syncActiveToAlbum();
              }
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-[#F3F4F6] flex items-center gap-2"
          >
            <Layers className="w-3.5 h-3.5 text-indigo-600" />
            {selectedPhotoIds.length > 1
              ? `Đồng bộ cho ${selectedPhotoIds.length} ảnh chọn`
              : `Đồng bộ cho cả Album (${photos.length})`}
          </button>

          <div className="my-1 border-t border-[#F1F3F6]" />

          <button
            onClick={async () => {
              const { photoId, photoPath } = contextMenu;
              setContextMenu(null);
              try {
                const report = await AutoDevelopEngine.run(api.originalUrl(photoPath, 600), 'auto', {
                  imagePath: photoPath,
                });
                applyAutoDevelopReport(photoId, report, 100);
                showToast(
                  report.preservedOriginal
                    ? 'Ảnh đã cân bằng tối ưu — giữ nguyên gốc.'
                    : `AI Auto-Develop: ${report.originalScore.total} → ${report.optimizedScore.total} điểm (${report.elapsedMs} ms)`
                );
              } catch (err: any) {
                showToast(`Lỗi phân tích AI: ${err.message || err}`);
              }
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-violet-50 text-violet-700 font-medium flex items-center gap-2"
          >
            <ScanSearch className="w-3.5 h-3.5 text-violet-600" />
            Phân tích & Cân màu AI ảnh này
          </button>

          <button
            onClick={() => {
              resetPhotoEdit(contextMenu.photoId);
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-[#F3F4F6] flex items-center gap-2"
          >
            <RotateCcw className="w-3.5 h-3.5 text-[#6B7280]" />
            Đặt lại ảnh về gốc
          </button>

          <div className="my-1 border-t border-[#F1F3F6]" />

          <button
            onClick={() => {
              removeSelectedPhotos();
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-red-50 text-red-600 font-medium flex items-center justify-between"
          >
            <span className="flex items-center gap-2">
              <Trash2 className="w-3.5 h-3.5" />
              Xóa khỏi danh sách ({selectedPhotoIds.length})
            </span>
            <span className="text-[10px] text-red-400">Del</span>
          </button>
        </div>
      )}
    </div>
  );
};
