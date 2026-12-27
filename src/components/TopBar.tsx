import React, { useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Crop,
  Download,
  Folder,
  FolderOpen,
  ImagePlus,
  Keyboard,
  Layers,
  Loader2,
  PlusSquare,
  Redo2,
  ScanFace,
  Settings2,
  SplitSquareHorizontal,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { api, pickFolderDialog } from '../api/client';
import { useAppStore } from '../store/useAppStore';
import { MgPhotoLogo } from './MgPhotoLogo';

export const TopBar: React.FC = () => {
  // Targeted Zustand selectors so slider drags do NOT re-render TopBar
  const albumFolder = useAppStore((s) => s.albumFolder);
  const albumName = useAppStore((s) => s.albumName);
  const subAlbums = useAppStore((s) => s.subAlbums);
  const recentAlbums = useAppStore((s) => s.recentAlbums);
  const photoCount = useAppStore((s) => s.photos.length);
  const activePhotoId = useAppStore((s) => s.activePhotoId);
  const compareMode = useAppStore((s) => s.compareMode);
  const cropMode = useAppStore((s) => s.cropMode);
  const showFaceBoxes = useAppStore((s) => s.showFaceBoxes);
  const manualFaceMode = useAppStore((s) => s.manualFaceMode);
  const gpuInfo = useAppStore((s) => s.gpuInfo);
  const saveStatus = useAppStore((s) => s.saveStatus);
  const lastSavedAt = useAppStore((s) => s.lastSavedAt);
  const undoCount = useAppStore((s) =>
    s.activePhotoId ? s.undoStackByPhoto[s.activePhotoId]?.length ?? 0 : 0
  );
  const redoCount = useAppStore((s) =>
    s.activePhotoId ? s.redoStackByPhoto[s.activePhotoId]?.length ?? 0 : 0
  );
  const canUndo = undoCount > 0;
  const canRedo = redoCount > 0;

  const setAlbum = useAppStore((s) => s.setAlbum);
  const setRecentAlbums = useAppStore((s) => s.setRecentAlbums);
  const addPhotos = useAppStore((s) => s.addPhotos);
  const setCompareMode = useAppStore((s) => s.setCompareMode);
  const setCropMode = useAppStore((s) => s.setCropMode);
  const setShowFaceBoxes = useAppStore((s) => s.setShowFaceBoxes);
  const setManualFaceMode = useAppStore((s) => s.setManualFaceMode);
  const undoActiveEdit = useAppStore((s) => s.undoActiveEdit);
  const redoActiveEdit = useAppStore((s) => s.redoActiveEdit);
  const syncActiveToAlbum = useAppStore((s) => s.syncActiveToAlbum);
  const setExportModalOpen = useAppStore((s) => s.setExportModalOpen);
  const setSettingsModalOpen = useAppStore((s) => s.setSettingsModalOpen);
  const setShortcutsModalOpen = useAppStore((s) => s.setShortcutsModalOpen);
  const showToast = useAppStore((s) => s.showToast);

  const [albumMenuOpen, setAlbumMenuOpen] = useState(false);
  const [confirmSyncAlbum, setConfirmSyncAlbum] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const openAlbumByPath = async (folder: string) => {
    setAlbumMenuOpen(false);
    try {
      const res = await api.scanAlbum(folder);
      setAlbum(res.folder, res.photos, res.album_name, res.sub_albums, res.recent_albums);
      showToast(`Đã mở album "${res.album_name}" (${res.count} ảnh).`);
    } catch (err: any) {
      showToast(`Lỗi mở thư mục: ${err.message || err}`);
    }
  };

  const handleRemoveRecentAlbum = async (e: React.MouseEvent, albumPath: string, name: string) => {
    e.stopPropagation();
    const optimistic = recentAlbums.filter((a) => a.path !== albumPath);
    setRecentAlbums(optimistic);
    if (optimistic.length === 0 && subAlbums.length === 0) {
      setAlbumMenuOpen(false);
    }
    try {
      const res = await api.removeRecentAlbum(albumPath);
      setRecentAlbums(res.recent_albums);
    } catch {
      // keep optimistic UI update if backend is older
    }
    showToast(`Đã xóa "${name}" khỏi album gần đây.`);
  };

  const handleClearAllRecentAlbums = async () => {
    setRecentAlbums([]);
    if (subAlbums.length === 0) {
      setAlbumMenuOpen(false);
    }
    try {
      const res = await api.removeRecentAlbum(null);
      setRecentAlbums(res.recent_albums);
    } catch {
      // keep optimistic UI update
    }
    showToast('Đã xóa toàn bộ danh sách album gần đây.');
  };

  const handleOpenAlbum = async () => {
    const folder = await pickFolderDialog('Chọn thư mục Album ảnh (JPEG / PNG / RAW)');
    if (!folder) return;
    await openAlbumByPath(folder);
  };

  const handlePickPhotosDirect = async () => {
    if (window.mgElectron?.selectPhotoFiles) {
      const paths = await window.mgElectron.selectPhotoFiles(
        'Chọn ảnh trực tiếp (hỗ trợ chọn nhiều ảnh JPEG, PNG, RAW)'
      );
      if (!paths || paths.length === 0) return;
      try {
        const res = await api.addPhotoFiles(paths);
        addPhotos(res.photos);
        showToast(`Đã thêm trực tiếp ${res.count} ảnh.`);
      } catch (err: any) {
        showToast(`Lỗi thêm ảnh: ${err.message || err}`);
      }
    } else {
      fileInputRef.current?.click();
    }
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    try {
      const res = await api.uploadPhotoFiles(files);
      addPhotos(res.photos);
      showToast(`Đã tải lên ${res.count} ảnh.`);
    } catch (err: any) {
      showToast(`Lỗi tải ảnh lên: ${err.message || err}`);
    } finally {
      e.target.value = '';
    }
  };

  const hasAlbumList = subAlbums.length > 0 || recentAlbums.length > 0;

  return (
    <header className="h-[50px] min-h-[50px] bg-[#161B22] border-b border-[#262E3D] px-3 flex items-center justify-between gap-3 z-30">
      <input
        id="topbar-upload-input"
        name="topbar-upload-input"
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*,.cr2,.cr3,.nef,.arw,.dng,.raf,.orf,.rw2"
        onChange={handleFileInputChange}
        className="hidden"
      />

      {/* Left: Monochrome Brand, Open Folder, Direct Upload, Album Switcher */}
      <div className="flex items-center gap-1.5 min-w-0 shrink">
        <div className="flex items-center gap-2 shrink-0 pr-1">
          <div className="w-8 h-8 rounded-lg bg-[#0B0F19] flex items-center justify-center p-1 border border-[#262E3D] shadow-sm">
            <MgPhotoLogo variant="mark" className="w-full h-full text-white" />
          </div>
          <div className="leading-tight hidden lg:block">
            <div className="text-[14px] font-bold tracking-tight text-[#F3F4F6] whitespace-nowrap">
              mgPhoto
            </div>
            <div className="text-[9px] font-medium text-[#9CA3AF] whitespace-nowrap">
              See More. Create Better.
            </div>
          </div>
        </div>

        <div className="h-5 w-px bg-[#262E3D] shrink-0" />

        <button
          onClick={handleOpenAlbum}
          className="mg-btn flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1E2530] hover:bg-[#262F3D] border border-[#262E3D] text-[#E5E7EB] text-xs font-medium whitespace-nowrap shrink-0"
          title="Mở cả thư mục ảnh làm Album để chỉnh sửa hàng loạt"
        >
          <FolderOpen className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
          <span className="hidden xl:inline">Mở thư mục</span>
          <span className="xl:hidden">Mở</span>
        </button>

        <button
          onClick={handlePickPhotosDirect}
          className="mg-btn flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1E2530] hover:bg-[#262F3D] border border-[#262E3D] text-[#E5E7EB] text-xs font-medium whitespace-nowrap shrink-0"
          title="Chọn thêm một hoặc nhiều ảnh lẻ (JPEG, PNG, RAW)"
        >
          <ImagePlus className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
          <span className="hidden 2xl:inline">Thêm ảnh</span>
          <span className="2xl:hidden">Ảnh</span>
        </button>

        {/* Lightroom-style Folder Album Switcher */}
        {(albumName || hasAlbumList) && (
          <div className="relative min-w-0 flex-initial max-w-[155px] 2xl:max-w-[200px]">
            <button
              onClick={() => setAlbumMenuOpen((v) => !v)}
              aria-expanded={albumMenuOpen}
              className="mg-btn w-full min-w-0 overflow-hidden flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-[#0D1117] hover:bg-[#1E2530] border border-[#262E3D] text-xs text-[#F3F4F6] whitespace-nowrap"
              title={albumFolder || albumName}
            >
              <Folder className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="truncate font-semibold min-w-0">{albumName || 'Album'}</span>
              <span className="px-1.5 py-0.5 rounded bg-[#1E2530] text-[#9CA3AF] text-[10px] font-medium shrink-0 tabular-nums">
                {photoCount}
              </span>
              {hasAlbumList && <ChevronDown className="w-3 h-3 text-[#9CA3AF] shrink-0" />}
            </button>

            {albumMenuOpen && hasAlbumList && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setAlbumMenuOpen(false)}
                />
                <div className="mg-dropdown absolute left-0 top-full mt-1.5 w-72 bg-[#161B22] rounded-xl border border-[#364152] shadow-2xl z-50 p-2 space-y-2 text-xs">
                  {subAlbums.length > 0 && (
                    <div className="space-y-1">
                      <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-[#6B7280]">
                        Thư mục con (Album)
                      </div>
                      {subAlbums.map((sub) => (
                        <button
                          key={sub.path}
                          onClick={() => openAlbumByPath(sub.path)}
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-left transition-colors ${
                            albumFolder === sub.path
                              ? 'bg-[#3B82F6]/20 text-[#93C5FD] font-semibold'
                              : 'hover:bg-[#1E2530] text-[#E5E7EB]'
                          }`}
                        >
                          <span className="flex items-center gap-1.5 truncate">
                            <Folder className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                            <span className="truncate">{sub.name}</span>
                          </span>
                          <span className="text-[10px] text-[#9CA3AF] shrink-0 ml-2">
                            {sub.count} ảnh
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {recentAlbums.length > 0 && (
                    <div className="space-y-1">
                      <div className="px-2 py-1 flex items-center justify-between gap-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-[#6B7280]">
                          Album gần đây
                        </span>
                        <button
                          type="button"
                          onClick={handleClearAllRecentAlbums}
                          className="mg-btn flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium text-[#9CA3AF] hover:text-red-400 hover:bg-red-500/10"
                          title="Xóa toàn bộ lịch sử album gần đây (không xóa ảnh trên máy)"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                          Xóa tất cả
                        </button>
                      </div>
                      {recentAlbums.map((alb) => (
                        <div
                          key={alb.path}
                          onClick={() => openAlbumByPath(alb.path)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              openAlbumByPath(alb.path);
                            }
                          }}
                          className={`group w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-left cursor-pointer transition-colors ${
                            albumFolder === alb.path
                              ? 'bg-[#3B82F6]/20 text-[#93C5FD] font-semibold'
                              : 'hover:bg-[#1E2530] text-[#E5E7EB]'
                          }`}
                          title={alb.path}
                        >
                          <span className="truncate flex-1 min-w-0">{alb.name}</span>
                          <div className="flex items-center gap-1.5 shrink-0 ml-2">
                            <span className="text-[10px] text-[#9CA3AF] tabular-nums">
                              {alb.count} ảnh
                            </span>
                            <button
                              type="button"
                              aria-label={`Xóa ${alb.name} khỏi album gần đây`}
                              onClick={(e) => handleRemoveRecentAlbum(e, alb.path, alb.name)}
                              className="p-0.5 rounded text-[#6B7280] opacity-60 group-hover:opacity-100 hover:text-red-400 hover:bg-red-500/15 transition-all"
                              title="Xóa khỏi danh sách gần đây (không xóa thư mục ảnh gốc)"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Center: History + Compare + Crop + Face AI + Sync (zero wrapping across 1280px..1920px) */}
      <div className="flex items-center gap-1 shrink-0">
        <div className="flex items-center rounded-lg border border-[#262E3D] bg-[#0D1117] overflow-hidden shrink-0">
          <button
            disabled={!canUndo}
            onClick={undoActiveEdit}
            aria-label="Hoàn tác"
            className="mg-btn p-1.5 hover:bg-[#1E2530] text-[#D1D5DB] disabled:opacity-30"
            title={canUndo ? `Hoàn tác bước vừa rồi (${undoCount} bước • Ctrl+Z)` : 'Chưa có thao tác để hoàn tác (Ctrl+Z)'}
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <div className="w-px h-4 bg-[#262E3D]" />
          <button
            disabled={!canRedo}
            onClick={redoActiveEdit}
            aria-label="Làm lại"
            className="mg-btn p-1.5 hover:bg-[#1E2530] text-[#D1D5DB] disabled:opacity-30"
            title={canRedo ? `Làm lại (${redoCount} bước • Ctrl+Y)` : 'Không có bước để làm lại (Ctrl+Y)'}
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="h-4 w-px bg-[#262E3D] mx-0.5 shrink-0" />

        <button
          disabled={!activePhotoId}
          aria-pressed={compareMode}
          onClick={() => setCompareMode(!compareMode)}
          className={`mg-btn flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 disabled:opacity-35 ${
            compareMode
              ? 'bg-[#3B82F6] text-white shadow-sm'
              : 'bg-[#1E2530] hover:bg-[#262F3D] text-[#D1D5DB] border border-[#262E3D]'
          }`}
          title="So sánh trực tiếp ảnh gốc và ảnh sau chỉnh sửa (Phím \ hoặc B)"
        >
          <SplitSquareHorizontal className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden xl:inline">So sánh</span>
        </button>

        <button
          disabled={!activePhotoId}
          aria-pressed={cropMode}
          onClick={() => setCropMode(!cropMode)}
          className={`mg-btn flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 disabled:opacity-35 ${
            cropMode
              ? 'bg-[#3B82F6] text-white shadow-sm'
              : 'bg-[#1E2530] hover:bg-[#262F3D] text-[#D1D5DB] border border-[#262E3D]'
          }`}
          title="Cắt tỉ lệ khung hình và xoay thẳng ảnh với lưới bố cục (Phím C)"
        >
          <Crop className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden xl:inline">Cắt ảnh</span>
        </button>

        <div className="h-4 w-px bg-[#262E3D] mx-0.5 shrink-0" />

        <button
          disabled={!activePhotoId}
          aria-pressed={showFaceBoxes && !manualFaceMode}
          onClick={() => setShowFaceBoxes(!showFaceBoxes)}
          className={`mg-btn flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 disabled:opacity-35 ${
            showFaceBoxes && !manualFaceMode
              ? 'bg-[#06B6D4] text-white shadow-sm'
              : 'bg-[#1E2530] hover:bg-[#262F3D] text-[#D1D5DB] border border-[#262E3D]'
          }`}
          title="Hiện khung nhận diện khuôn mặt để chọn từng người cần làm đẹp"
        >
          <ScanFace className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden 2xl:inline">Khuôn mặt</span>
        </button>

        <button
          disabled={!activePhotoId}
          aria-pressed={manualFaceMode}
          onClick={() => setManualFaceMode(!manualFaceMode)}
          className={`mg-btn flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 disabled:opacity-35 ${
            manualFaceMode
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'bg-[#1E2530] hover:bg-[#262F3D] text-[#D1D5DB] border border-[#262E3D]'
          }`}
          title="Kéo chuột khoanh thêm khuôn mặt thủ công nếu nhận diện tự động bỏ sót"
        >
          <PlusSquare className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden 2xl:inline">Khoanh mặt</span>
        </button>

        <button
          disabled={photoCount <= 1 || !activePhotoId}
          onClick={() => setConfirmSyncAlbum(true)}
          className="mg-btn flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[#1E3A5F]/60 hover:bg-[#1E3A5F] text-[#93C5FD] border border-[#3B82F6]/30 whitespace-nowrap shrink-0 disabled:opacity-35"
          title="Áp dụng toàn bộ màu sắc và thông số chỉnh sửa của ảnh hiện tại cho tất cả ảnh trong album (sẽ hỏi xác nhận trước)"
        >
          <Layers className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden 2xl:inline">Áp dụng cho toàn bộ album</span>
          <span className="hidden xl:inline 2xl:hidden">Áp toàn album</span>
        </button>
      </div>

      {/* Right: Auto-save status, GPU badge, Shortcuts, Settings & Export */}
      <div className="flex items-center gap-1.5 shrink-0">
        {photoCount > 0 && lastSavedAt && (
          <span
            className="hidden 2xl:inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10.5px] text-[#9CA3AF] whitespace-nowrap"
            title="Mọi chỉnh sửa đều tự động lưu vào cơ sở dữ liệu cục bộ (không làm thay đổi ảnh gốc)"
          >
            {saveStatus === 'saving' ? (
              <>
                <Loader2 className="w-3 h-3 animate-spin text-[#60A5FA]" />
                Đang lưu...
              </>
            ) : (
              <>
                <Check className="w-3 h-3 text-emerald-400" />
                Đã lưu
              </>
            )}
          </span>
        )}

        {gpuInfo && (
          <span
            className={`hidden 2xl:inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] font-medium border whitespace-nowrap ${
              gpuInfo.cuda_available
                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25'
                : 'bg-[#1E2530] text-[#9CA3AF] border-[#262E3D]'
            }`}
            title={`Thiết bị xử lý: ${gpuInfo.device_label} • Nhà cung cấp khả dụng: ${gpuInfo.providers.join(', ') || 'CPU'}`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                gpuInfo.cuda_available ? 'bg-emerald-400' : 'bg-[#6B7280]'
              }`}
            />
            {gpuInfo.cuda_available ? 'Bộ xử lý đồ họa' : 'Chế độ CPU'}
          </span>
        )}

        <button
          onClick={() => setShortcutsModalOpen(true)}
          aria-label="Phím tắt"
          className="mg-btn p-1.5 rounded-lg bg-[#1E2530] hover:bg-[#262F3D] text-[#9CA3AF] hover:text-[#F3F4F6] border border-[#262E3D] shrink-0"
          title="Xem danh sách phím tắt chỉnh sửa nhanh"
        >
          <Keyboard className="w-3.5 h-3.5" />
        </button>

        <button
          onClick={() => setSettingsModalOpen(true)}
          aria-label="Cài đặt"
          className="mg-btn flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1E2530] hover:bg-[#262F3D] text-[#D1D5DB] border border-[#262E3D] text-xs font-medium whitespace-nowrap shrink-0"
          title="Cài đặt giao diện, không gian làm việc và chẩn đoán hệ thống"
        >
          <Settings2 className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden xl:inline">Cài đặt</span>
        </button>

        <button
          disabled={photoCount === 0}
          onClick={() => setExportModalOpen(true)}
          className="mg-btn flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] text-white text-xs font-semibold shadow-sm whitespace-nowrap shrink-0 disabled:opacity-35"
          title="Xuất ảnh chất lượng cao ra thư mục riêng mà không ghi đè ảnh gốc"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>Xuất ảnh</span>
        </button>
      </div>

      {/* Confirmation dialog before applying edits to the entire album */}
      {confirmSyncAlbum && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Xác nhận áp dụng cho toàn bộ album"
          onClick={() => setConfirmSyncAlbum(false)}
          className="mg-modal-backdrop fixed inset-0 z-50 bg-[var(--overlay-bg)] backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="mg-modal-panel bg-[#161B22] border border-[#364152] rounded-2xl shadow-2xl w-full max-w-[400px] p-5 space-y-3 text-xs text-[#F3F4F6]"
          >
            <h3 className="text-sm font-bold">Áp dụng cho toàn bộ album?</h3>
            <p className="text-[#9CA3AF] leading-relaxed">
              Thao tác này sẽ sao chép màu sắc, bộ màu và thông số chỉnh sửa của ảnh hiện tại sang toàn bộ{' '}
              <b className="text-[#F3F4F6]">{photoCount} ảnh</b> trong album (giữ nguyên khung cắt và xoay riêng của từng ảnh).
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmSyncAlbum(false)}
                className="mg-btn px-3.5 py-1.5 rounded-lg bg-[#1E2530] hover:bg-[#262F3D] border border-[#262E3D] text-[#D1D5DB] font-medium"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => {
                  syncActiveToAlbum();
                  setConfirmSyncAlbum(false);
                }}
                className="mg-btn px-3.5 py-1.5 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] text-white font-semibold"
              >
                Áp dụng cho {photoCount} ảnh
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  );
};
