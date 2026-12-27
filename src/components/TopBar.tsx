import React, { useRef, useState } from 'react';
import {
  ChevronDown,
  Columns2,
  Download,
  Folder,
  FolderOpen,
  ImagePlus,
  Layers,
  PlusSquare,
  Redo2,
  ScanFace,
  Settings,
  Undo2,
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
  const showFaceBoxes = useAppStore((s) => s.showFaceBoxes);
  const manualFaceMode = useAppStore((s) => s.manualFaceMode);
  const gpuInfo = useAppStore((s) => s.gpuInfo);
  const canUndo = useAppStore(
    (s) => !!(s.activePhotoId && (s.undoStackByPhoto[s.activePhotoId]?.length ?? 0) > 0)
  );
  const canRedo = useAppStore(
    (s) => !!(s.activePhotoId && (s.redoStackByPhoto[s.activePhotoId]?.length ?? 0) > 0)
  );

  const setAlbum = useAppStore((s) => s.setAlbum);
  const addPhotos = useAppStore((s) => s.addPhotos);
  const setCompareMode = useAppStore((s) => s.setCompareMode);
  const setShowFaceBoxes = useAppStore((s) => s.setShowFaceBoxes);
  const setManualFaceMode = useAppStore((s) => s.setManualFaceMode);
  const undoActiveEdit = useAppStore((s) => s.undoActiveEdit);
  const redoActiveEdit = useAppStore((s) => s.redoActiveEdit);
  const syncActiveToAlbum = useAppStore((s) => s.syncActiveToAlbum);
  const setExportModalOpen = useAppStore((s) => s.setExportModalOpen);
  const setSettingsModalOpen = useAppStore((s) => s.setSettingsModalOpen);
  const showToast = useAppStore((s) => s.showToast);

  const [albumMenuOpen, setAlbumMenuOpen] = useState(false);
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
    <header className="h-[50px] min-h-[50px] bg-[#161B22] border-b border-[#262E3D] px-3 flex items-center justify-between gap-2 z-30">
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
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1E2530] hover:bg-[#262F3D] border border-[#262E3D] text-[#E5E7EB] text-xs font-medium transition-colors whitespace-nowrap shrink-0"
          title="Mở cả thư mục làm Album giống Lightroom"
        >
          <FolderOpen className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
          <span className="hidden xl:inline">Mở thư mục</span>
          <span className="xl:hidden">Mở</span>
        </button>

        <button
          onClick={handlePickPhotosDirect}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1E2530] hover:bg-[#262F3D] border border-[#262E3D] text-[#E5E7EB] text-xs font-medium transition-colors whitespace-nowrap shrink-0"
          title="Chọn trực tiếp một hoặc nhiều ảnh lẻ"
        >
          <ImagePlus className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
          <span className="hidden 2xl:inline">Tải ảnh lên</span>
          <span className="2xl:hidden">Ảnh</span>
        </button>

        {/* Lightroom-style Folder Album Switcher */}
        {(albumName || hasAlbumList) && (
          <div className="relative min-w-0 shrink">
            <button
              onClick={() => setAlbumMenuOpen((v) => !v)}
              className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-[#0D1117] hover:bg-[#1E2530] border border-[#262E3D] text-xs text-[#F3F4F6] max-w-[140px] xl:max-w-[190px] whitespace-nowrap"
              title={albumFolder || albumName}
            >
              <Folder className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="truncate font-semibold">{albumName || 'Album'}</span>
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
                <div className="absolute left-0 top-full mt-1.5 w-72 bg-[#161B22] rounded-xl border border-[#364152] shadow-2xl z-50 p-2 space-y-2 text-xs">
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
                      <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-[#6B7280]">
                        Album gần đây
                      </div>
                      {recentAlbums.map((alb) => (
                        <button
                          key={alb.path}
                          onClick={() => openAlbumByPath(alb.path)}
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-left transition-colors ${
                            albumFolder === alb.path
                              ? 'bg-[#3B82F6]/20 text-[#93C5FD] font-semibold'
                              : 'hover:bg-[#1E2530] text-[#E5E7EB]'
                          }`}
                          title={alb.path}
                        >
                          <span className="truncate">{alb.name}</span>
                          <span className="text-[10px] text-[#9CA3AF] shrink-0 ml-2">
                            {alb.count} ảnh
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Center: Quick Viewport Toggles + Undo/Redo (zero wrapping across 1280px..1920px) */}
      <div className="flex items-center gap-1 shrink-0">
        <div className="flex items-center rounded-lg border border-[#262E3D] bg-[#0D1117] overflow-hidden mr-0.5 shrink-0">
          <button
            disabled={!canUndo}
            onClick={undoActiveEdit}
            aria-label="Hoàn tác"
            className="p-1.5 hover:bg-[#1E2530] text-[#D1D5DB] disabled:opacity-30 transition-colors"
            title="Hoàn tác (Ctrl+Z)"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <div className="w-px h-4 bg-[#262E3D]" />
          <button
            disabled={!canRedo}
            onClick={redoActiveEdit}
            aria-label="Làm lại"
            className="p-1.5 hover:bg-[#1E2530] text-[#D1D5DB] disabled:opacity-30 transition-colors"
            title="Làm lại (Ctrl+Y)"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <button
          disabled={!activePhotoId}
          onClick={() => setCompareMode(!compareMode)}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-35 ${
            compareMode
              ? 'bg-[#3B82F6] text-white shadow-sm'
              : 'bg-[#1E2530] hover:bg-[#262F3D] text-[#D1D5DB] border border-[#262E3D]'
          }`}
          title="Kéo thanh so sánh Trước / Sau"
        >
          <Columns2 className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden xl:inline">Trước / Sau</span>
        </button>

        <button
          disabled={!activePhotoId}
          onClick={() => setShowFaceBoxes(!showFaceBoxes)}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-35 ${
            showFaceBoxes && !manualFaceMode
              ? 'bg-[#3B82F6] text-white shadow-sm'
              : 'bg-[#1E2530] hover:bg-[#262F3D] text-[#D1D5DB] border border-[#262E3D]'
          }`}
          title="Hiển thị khung nhận diện khuôn mặt AI"
        >
          <ScanFace className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden 2xl:inline">Khuôn mặt</span>
        </button>

        <button
          disabled={!activePhotoId}
          onClick={() => setManualFaceMode(!manualFaceMode)}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-35 ${
            manualFaceMode
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'bg-[#1E2530] hover:bg-[#262F3D] text-[#D1D5DB] border border-[#262E3D]'
          }`}
          title="Kéo chuột khoanh vùng khuôn mặt thủ công"
        >
          <PlusSquare className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden 2xl:inline">Khoanh mặt</span>
        </button>

        <button
          disabled={photoCount === 0 || !activePhotoId}
          onClick={syncActiveToAlbum}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[#1E3A5F]/60 hover:bg-[#1E3A5F] text-[#93C5FD] border border-[#3B82F6]/30 transition-colors whitespace-nowrap shrink-0 disabled:opacity-35"
          title="Áp đồng loạt Preset màu & thông số AI của ảnh hiện tại cho toàn bộ album"
        >
          <Layers className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden xl:inline">Áp cả Album</span>
        </button>
      </div>

      {/* Right: GPU badge, Settings & Batch Export */}
      <div className="flex items-center gap-1.5 shrink-0">
        {gpuInfo && (
          <span
            className={`hidden 2xl:inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] font-medium border whitespace-nowrap ${
              gpuInfo.cuda_available
                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25'
                : 'bg-[#1E2530] text-[#9CA3AF] border-[#262E3D]'
            }`}
            title={`ONNX Providers: ${gpuInfo.providers.join(', ')}`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                gpuInfo.cuda_available ? 'bg-emerald-400' : 'bg-[#6B7280]'
              }`}
            />
            {gpuInfo.cuda_available ? 'GPU DirectX 12' : 'CPU'}
          </span>
        )}

        <button
          onClick={() => setSettingsModalOpen(true)}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1E2530] hover:bg-[#262F3D] text-[#D1D5DB] border border-[#262E3D] text-xs font-medium transition-colors whitespace-nowrap shrink-0"
          title="Cài đặt ứng dụng & chọn mô hình AI Local"
        >
          <Settings className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden xl:inline">Cài đặt</span>
        </button>

        <button
          disabled={photoCount === 0}
          onClick={() => setExportModalOpen(true)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] text-white text-xs font-semibold shadow-sm transition-colors whitespace-nowrap shrink-0 disabled:opacity-35"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>Xuất hàng loạt</span>
        </button>
      </div>
    </header>
  );
};
