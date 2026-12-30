/**
 * Thanh điều hướng trên cùng (`TopBar`) — thiết kế theo ngôn ngữ Lộ Trình Chỉnh Ảnh.
 *
 * NOTE (Trải nghiệm người mới):
 * - Trung tâm thanh là Lộ trình 4 chặng tương tác (`1 Mở ảnh → 2 Bộ màu & AI → 3 Tinh chỉnh → 4 Xuất ảnh`)
 *   với điểm mốc đổi màu theo tiến độ thực tế, giúp người chưa từng dùng Lightroom luôn biết
 *   bước tiếp theo cần làm mà không bị choáng ngợp bởi hàng chục nút kỹ thuật.
 * - Nút thu gọn/mở rộng cột Bộ màu ở bên trái cho phép mở rộng tối đa diện tích xem ảnh.
 */
import React, { useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  Crop,
  Download,
  Folder,
  FolderOpen,
  ImagePlus,
  Keyboard,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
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
  const albumFolder = useAppStore((s) => s.albumFolder);
  const albumName = useAppStore((s) => s.albumName);
  const subAlbums = useAppStore((s) => s.subAlbums);
  const recentAlbums = useAppStore((s) => s.recentAlbums);
  const photoCount = useAppStore((s) => s.photos.length);
  const activePhotoId = useAppStore((s) => s.activePhotoId);
  const activeEdit = useAppStore((s) =>
    s.activePhotoId ? s.editsByPhoto[s.activePhotoId] || null : null
  );
  const hasAutoDevelop = useAppStore((s) =>
    s.activePhotoId ? Boolean(s.autoDevelopByPhoto[s.activePhotoId]) : false
  );
  const hasExportedAny = useAppStore((s) => Object.keys(s.exportedPhotoIds).length > 0);
  const presetSidebarOpen = useAppStore((s) => s.presetSidebarOpen);
  const activeAdjustTab = useAppStore((s) => s.activeAdjustTab);
  const compareMode = useAppStore((s) => s.compareMode);
  const cropMode = useAppStore((s) => s.cropMode);
  const showFaceBoxes = useAppStore((s) => s.showFaceBoxes);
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
  const setPresetSidebarOpen = useAppStore((s) => s.setPresetSidebarOpen);
  const setActiveAdjustTab = useAppStore((s) => s.setActiveAdjustTab);
  const setCompareMode = useAppStore((s) => s.setCompareMode);
  const setCropMode = useAppStore((s) => s.setCropMode);
  const setShowFaceBoxes = useAppStore((s) => s.setShowFaceBoxes);
  const undoActiveEdit = useAppStore((s) => s.undoActiveEdit);
  const redoActiveEdit = useAppStore((s) => s.redoActiveEdit);
  const setExportModalOpen = useAppStore((s) => s.setExportModalOpen);
  const setSettingsModalOpen = useAppStore((s) => s.setSettingsModalOpen);
  const setShortcutsModalOpen = useAppStore((s) => s.setShortcutsModalOpen);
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

  const handleRemoveRecentAlbum = async (e: React.MouseEvent, albumPath: string, name: string) => {
    e.stopPropagation();
    const optimistic = recentAlbums.filter((a) => a.path !== albumPath);
    setRecentAlbums(optimistic);
    if (optimistic.length === 0 && subAlbums.length === 0) setAlbumMenuOpen(false);
    try {
      const res = await api.removeRecentAlbum(albumPath);
      setRecentAlbums(res.recent_albums);
    } catch {
      // Giữ cập nhật lạc quan
    }
    showToast(`Đã xóa "${name}" khỏi album gần đây.`);
  };

  const handleClearAllRecentAlbums = async () => {
    setRecentAlbums([]);
    if (subAlbums.length === 0) setAlbumMenuOpen(false);
    try {
      const res = await api.removeRecentAlbum(null);
      setRecentAlbums(res.recent_albums);
    } catch {
      // Giữ cập nhật lạc quan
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
        showToast(`Đã tải lên ${res.count} ảnh.`);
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
      showToast(`Lỗi tải ảnh: ${err.message || err}`);
    } finally {
      e.target.value = '';
    }
  };

  // Trạng thái tiến độ trên Lộ trình 4 chặng
  const step1Done = photoCount > 0;
  const step2Done = Boolean(activeEdit?.preset_id || hasAutoDevelop);
  const step2Active = step1Done && activeAdjustTab === 'ai';
  const step3Active = step1Done && activeAdjustTab !== 'ai';
  const hasAlbumList = subAlbums.length > 0 || recentAlbums.length > 0;

  return (
    <header className="h-[56px] min-h-[56px] bg-[var(--panel-bg)] border-b border-[var(--border)] px-3.5 flex items-center justify-between gap-3 z-30">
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

      {/* Trái: Thương hiệu, Nút thu gọn cột Bộ màu, Chọn Album & Thêm ảnh */}
      <div className="flex items-center gap-2 min-w-0 shrink">
        <div className="flex items-center gap-2 shrink-0 pr-0.5">
          <div className="w-8 h-8 rounded-lg bg-[var(--input-bg)] flex items-center justify-center p-1 border border-[var(--border-strong)]">
            <MgPhotoLogo variant="mark" className="w-full h-full text-[var(--text-primary)]" />
          </div>
          <div className="leading-tight hidden lg:block">
            <div className="text-[14px] font-bold tracking-tight text-[var(--text-primary)] whitespace-nowrap">
              mgPhoto
            </div>
            <div className="text-[9.5px] font-medium text-[var(--text-secondary)] whitespace-nowrap">
              See More. Create Better.
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setPresetSidebarOpen(!presetSidebarOpen)}
          aria-pressed={presetSidebarOpen}
          aria-label={presetSidebarOpen ? 'Thu gọn cột Bộ màu' : 'Mở cột Bộ màu'}
          className="mg-btn p-1.5 rounded-lg bg-[var(--panel-elevated)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] shrink-0"
          title={presetSidebarOpen ? 'Thu gọn cột Bộ màu để xem ảnh rộng hơn' : 'Mở cột Bộ màu'}
        >
          {presetSidebarOpen ? (
            <PanelLeftClose className="w-4 h-4" />
          ) : (
            <PanelLeftOpen className="w-4 h-4" />
          )}
        </button>

        {/* Bộ chọn Album & Mở thư mục */}
        <div className="hidden sm:block relative min-w-0 flex-initial max-w-[185px] 2xl:max-w-[230px]">
          <button
            type="button"
            onClick={() => (hasAlbumList && albumName ? setAlbumMenuOpen((v) => !v) : handleOpenAlbum())}
            aria-expanded={albumMenuOpen}
            className="mg-btn w-full min-w-0 overflow-hidden flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--input-bg)] hover:bg-[var(--panel-elevated)] border border-[var(--border)] text-xs text-[var(--text-primary)] whitespace-nowrap"
            title={albumFolder ? `Album đang mở: ${albumFolder}` : 'Mở thư mục Album ảnh'}
          >
            {albumName ? (
              <Folder className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            ) : (
              <FolderOpen className="w-3.5 h-3.5 text-[#38bdf8] shrink-0" />
            )}
            <span className="truncate font-semibold min-w-0">
              {albumName || 'Mở thư mục'}
            </span>
            {photoCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-[var(--panel-elevated)] text-[var(--text-secondary)] text-[10px] font-semibold shrink-0 tabular-nums">
                {photoCount}
              </span>
            )}
            {hasAlbumList && albumName && (
              <ChevronDown className="w-3 h-3 text-[var(--text-secondary)] shrink-0" />
            )}
          </button>

          {albumMenuOpen && hasAlbumList && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setAlbumMenuOpen(false)} />
              <div className="mg-dropdown absolute left-0 top-full mt-2 w-76 bg-[var(--panel-bg)] rounded-xl border border-[var(--border-strong)] shadow-2xl z-50 p-2.5 space-y-2.5 text-xs">
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setAlbumMenuOpen(false);
                      void handleOpenAlbum();
                    }}
                    className="mg-btn flex-1 py-1.5 px-2.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white font-semibold flex items-center justify-center gap-1.5"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    Mở thư mục khác
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAlbumMenuOpen(false);
                      void handlePickPhotosDirect();
                    }}
                    className="mg-btn py-1.5 px-2.5 rounded-lg bg-[var(--panel-elevated)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-primary)] font-medium flex items-center gap-1"
                  >
                    <ImagePlus className="w-3.5 h-3.5 text-[#38bdf8]" />
                    Thêm ảnh
                  </button>
                </div>

                {subAlbums.length > 0 && (
                  <div className="space-y-1 pt-1 border-t border-[var(--border)]">
                    <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                      Thư mục con
                    </div>
                    {subAlbums.map((sub) => (
                      <button
                        key={sub.path}
                        onClick={() => openAlbumByPath(sub.path)}
                        className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-left transition-colors ${
                          albumFolder === sub.path
                            ? 'bg-[var(--accent-soft)] text-[#60a5fa] font-semibold'
                            : 'hover:bg-[var(--surface-hover)] text-[var(--text-primary)]'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 truncate">
                          <Folder className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          <span className="truncate">{sub.name}</span>
                        </span>
                        <span className="text-[10px] text-[var(--text-secondary)] shrink-0 ml-2 tabular-nums">
                          {sub.count} ảnh
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {recentAlbums.length > 0 && (
                  <div className="space-y-1 pt-1 border-t border-[var(--border)]">
                    <div className="px-2 py-1 flex items-center justify-between gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                        Album gần đây
                      </span>
                      <button
                        type="button"
                        onClick={handleClearAllRecentAlbums}
                        className="mg-btn flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium text-[var(--text-secondary)] hover:text-red-400 hover:bg-red-500/10"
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
                            void openAlbumByPath(alb.path);
                          }
                        }}
                        className={`group w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-left cursor-pointer transition-colors ${
                          albumFolder === alb.path
                            ? 'bg-[var(--accent-soft)] text-[#60a5fa] font-semibold'
                            : 'hover:bg-[var(--surface-hover)] text-[var(--text-primary)]'
                        }`}
                        title={alb.path}
                      >
                        <span className="truncate flex-1 min-w-0">{alb.name}</span>
                        <div className="flex items-center gap-1.5 shrink-0 ml-2">
                          <span className="text-[10px] text-[var(--text-secondary)] tabular-nums">
                            {alb.count}
                          </span>
                          <button
                            type="button"
                            aria-label={`Xóa ${alb.name} khỏi album gần đây`}
                            onClick={(e) => handleRemoveRecentAlbum(e, alb.path, alb.name)}
                            className="p-0.5 rounded text-[var(--text-muted)] opacity-60 group-hover:opacity-100 hover:text-red-400"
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

        <button
          type="button"
          onClick={handlePickPhotosDirect}
          aria-label="Thêm ảnh trực tiếp"
          className="mg-btn p-1.5 rounded-lg bg-[var(--panel-elevated)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] shrink-0"
          title="Thêm một hoặc nhiều ảnh lẻ (JPEG, PNG, RAW)"
        >
          <ImagePlus className="w-4 h-4 text-[#38bdf8]" />
        </button>
      </div>

      {/* Trung tâm: Lộ trình 4 chặng (Signature Wayfinding Route) */}
      <nav
        aria-label="Lộ trình chỉnh sửa ảnh 4 bước"
        className="hidden lg:flex items-center mg-route-track rounded-full px-2 py-1 shrink-0"
      >
        <button
          type="button"
          onClick={handleOpenAlbum}
          className={`mg-btn flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-semibold whitespace-nowrap ${
            !step1Done
              ? 'bg-[var(--accent)] text-white'
              : 'text-emerald-400 hover:bg-[var(--panel-elevated)]'
          }`}
          title="Bước 1: Mở thư mục album hoặc tải ảnh lên"
        >
          <span
            className={`w-[18px] h-[18px] rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 ${
              step1Done
                ? 'bg-emerald-500 text-[#052e16]'
                : 'bg-white text-[#1d4ed8]'
            }`}
          >
            {step1Done ? <Check className="w-3 h-3 stroke-[3]" /> : '1'}
          </span>
          <span>Mở ảnh</span>
        </button>

        <span className="mg-route-connector mx-1" data-lit={step1Done ? 'true' : 'false'} />

        <button
          type="button"
          disabled={!step1Done}
          onClick={() => {
            setPresetSidebarOpen(true);
            setActiveAdjustTab('ai');
          }}
          className={`mg-btn flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-semibold whitespace-nowrap disabled:opacity-40 ${
            step2Active
              ? 'bg-[var(--ai-accent)] text-[#04232b]'
              : step2Done
              ? 'text-emerald-400 hover:bg-[var(--panel-elevated)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--panel-elevated)]'
          }`}
          title="Bước 2: Chọn Bộ màu có sẵn hoặc chạy Tự động cân chỉnh AI"
        >
          <span
            className={`w-[18px] h-[18px] rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 ${
              step2Active
                ? 'bg-[#04232b] text-[#67e8f9]'
                : step2Done
                ? 'bg-emerald-500 text-[#052e16]'
                : 'bg-[var(--panel-elevated)] text-[var(--text-secondary)]'
            }`}
          >
            {step2Done && !step2Active ? <Check className="w-3 h-3 stroke-[3]" /> : '2'}
          </span>
          <span>Bộ màu &amp; AI</span>
        </button>

        <span
          className="mg-route-connector mx-1"
          data-lit={step1Done && (step2Done || step3Active) ? 'true' : 'false'}
        />

        <button
          type="button"
          disabled={!step1Done}
          onClick={() => setActiveAdjustTab('basic')}
          className={`mg-btn flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-semibold whitespace-nowrap disabled:opacity-40 ${
            step3Active
              ? 'bg-[var(--accent)] text-white'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--panel-elevated)]'
          }`}
          title="Bước 3: Tinh chỉnh ánh sáng, màu sắc hoặc vẽ mặt nạ cục bộ"
        >
          <span
            className={`w-[18px] h-[18px] rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 ${
              step3Active
                ? 'bg-white text-[#1d4ed8]'
                : 'bg-[var(--panel-elevated)] text-[var(--text-secondary)]'
            }`}
          >
            3
          </span>
          <span>Tinh chỉnh</span>
        </button>

        <span className="mg-route-connector mx-1" data-lit={hasExportedAny ? 'true' : 'false'} />

        <button
          type="button"
          disabled={!step1Done}
          onClick={() => setExportModalOpen(true)}
          className={`mg-btn flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-semibold whitespace-nowrap disabled:opacity-40 ${
            hasExportedAny
              ? 'text-emerald-400 hover:bg-[var(--panel-elevated)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--panel-elevated)]'
          }`}
          title="Bước 4: Xuất ảnh chất lượng cao ra thư mục riêng"
        >
          <span
            className={`w-[18px] h-[18px] rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 ${
              hasExportedAny
                ? 'bg-emerald-500 text-[#052e16]'
                : 'bg-[var(--panel-elevated)] text-[var(--text-secondary)]'
            }`}
          >
            {hasExportedAny ? <Check className="w-3 h-3 stroke-[3]" /> : '4'}
          </span>
          <span>Xuất ảnh</span>
        </button>
      </nav>

      {/* Phải: Hoàn tác/Làm lại, Công cụ xem nhanh, Cài đặt & Nút Xuất ảnh chính */}
      <div className="flex items-center gap-1.5 shrink-0">
        <div className="flex items-center rounded-lg border border-[var(--border)] bg-[var(--input-bg)] overflow-hidden shrink-0">
          <button
            disabled={!canUndo}
            onClick={undoActiveEdit}
            aria-label="Hoàn tác"
            className="mg-btn p-1.5 hover:bg-[var(--surface-hover)] text-[var(--text-primary)] disabled:opacity-30"
            title={canUndo ? `Hoàn tác (${undoCount} bước • Ctrl+Z)` : 'Chưa có thao tác hoàn tác'}
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <div className="w-px h-4 bg-[var(--border)]" />
          <button
            disabled={!canRedo}
            onClick={redoActiveEdit}
            aria-label="Làm lại"
            className="mg-btn p-1.5 hover:bg-[var(--surface-hover)] text-[var(--text-primary)] disabled:opacity-30"
            title={canRedo ? `Làm lại (${redoCount} bước • Ctrl+Y)` : 'Không có bước làm lại'}
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <button
          disabled={!activePhotoId}
          aria-pressed={compareMode}
          onClick={() => setCompareMode(!compareMode)}
          className={`mg-btn flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 disabled:opacity-35 border ${
            compareMode
              ? 'bg-[var(--accent)] text-white border-[var(--accent)]'
              : 'bg-[var(--panel-elevated)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border-[var(--border)]'
          }`}
          title="So sánh Trước / Sau (Phím \ hoặc B)"
        >
          <SplitSquareHorizontal className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden xl:inline">Trước / Sau</span>
        </button>

        <button
          disabled={!activePhotoId}
          aria-pressed={cropMode}
          onClick={() => setCropMode(!cropMode)}
          aria-label="Cắt ảnh"
          className={`hidden sm:inline-flex mg-btn p-1.5 rounded-lg border shrink-0 disabled:opacity-35 ${
            cropMode
              ? 'bg-[var(--accent)] text-white border-[var(--accent)]'
              : 'bg-[var(--panel-elevated)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border)]'
          }`}
          title="Cắt tỉ lệ và xoay thẳng ảnh (Phím C)"
        >
          <Crop className="w-3.5 h-3.5" />
        </button>

        <button
          disabled={!activePhotoId}
          aria-pressed={showFaceBoxes}
          onClick={() => setShowFaceBoxes(!showFaceBoxes)}
          aria-label="Khung khuôn mặt"
          className={`hidden sm:inline-flex mg-btn p-1.5 rounded-lg border shrink-0 disabled:opacity-35 ${
            showFaceBoxes
              ? 'bg-[var(--ai-accent)] text-[#04232b] border-[var(--ai-accent)]'
              : 'bg-[var(--panel-elevated)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border)]'
          }`}
          title="Hiện khung nhận diện khuôn mặt trên ảnh"
        >
          <ScanFace className="w-3.5 h-3.5" />
        </button>

        {photoCount > 0 && lastSavedAt && (
          <span
            className="hidden 2xl:inline-flex items-center gap-1 px-1.5 text-[10.5px] text-[var(--text-secondary)] whitespace-nowrap"
            title={`Tự động lưu cục bộ • ${gpuInfo?.cuda_available ? 'Đang dùng GPU' : 'Chế độ CPU'}`}
          >
            {saveStatus === 'saving' ? (
              <Loader2 className="w-3 h-3 animate-spin text-[#38bdf8]" />
            ) : (
              <Check className="w-3 h-3 text-emerald-400" />
            )}
            <span>{saveStatus === 'saving' ? 'Lưu...' : 'Đã lưu'}</span>
          </span>
        )}

        <button
          onClick={() => setShortcutsModalOpen(true)}
          aria-label="Phím tắt"
          className="hidden md:inline-flex mg-btn p-1.5 rounded-lg bg-[var(--panel-elevated)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] shrink-0"
          title="Danh sách phím tắt chỉnh sửa nhanh"
        >
          <Keyboard className="w-3.5 h-3.5" />
        </button>

        <button
          onClick={() => setSettingsModalOpen(true)}
          aria-label="Cài đặt"
          className="mg-btn p-1.5 rounded-lg bg-[var(--panel-elevated)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] shrink-0"
          title="Cài đặt giao diện, quản lý mô hình AI và phần cứng"
        >
          <Settings2 className="w-3.5 h-3.5" />
        </button>

        <button
          disabled={photoCount === 0}
          onClick={() => setExportModalOpen(true)}
          className="mg-btn flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-bold whitespace-nowrap shrink-0 disabled:opacity-35"
          title="Xuất ảnh chất lượng cao ra thư mục riêng mà không ghi đè ảnh gốc"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>Xuất ảnh</span>
          <ArrowRight className="w-3 h-3 hidden 2xl:inline shrink-0" />
        </button>
      </div>
    </header>
  );
};
