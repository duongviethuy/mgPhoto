import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FolderOpen,
  Image as ImageIcon,
  X,
} from 'lucide-react';
import {
  api,
  openFolderInExplorer,
  pickFolderDialog,
  pickImageFileDialog,
} from '../api/client';
import { useAppStore } from '../store/useAppStore';
import { createDefaultEdit, WatermarkSettings } from '../types';
import { AppPreferences, loadPreferences, readSynchronousPreferences, savePreferences } from '../store/preferences';

const POSITIONS = [
  'top-left',
  'top-center',
  'top-right',
  'middle-left',
  'middle-center',
  'middle-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
];

export const ExportModal: React.FC = () => {
  const exportModalOpen = useAppStore((s) => s.exportModalOpen);
  const setExportModalOpen = useAppStore((s) => s.setExportModalOpen);
  const albumFolder = useAppStore((s) => s.albumFolder);
  const photos = useAppStore((s) => s.photos);
  const selectedPhotoIds = useAppStore((s) => s.selectedPhotoIds);
  const editsByPhoto = useAppStore((s) => s.editsByPhoto);
  const exportProgress = useAppStore((s) => s.exportProgress);
  const setExportProgress = useAppStore((s) => s.setExportProgress);
  const showToast = useAppStore((s) => s.showToast);

  const [scope, setScope] = useState<'all' | 'selected'>('all');
  const [outputDir, setOutputDir] = useState(() =>
    albumFolder ? `${albumFolder}\\mgPhoto_Export` : ''
  );
  const [format, setFormat] = useState<'jpg' | 'png' | 'tiff'>('jpg');
  const [quality, setQuality] = useState(92);
  const [qualityMode, setQualityMode] = useState<'maximum' | 'balanced'>('maximum');
  const [preserveMetadata, setPreserveMetadata] = useState(true);
  const [maxLongEdge, setMaxLongEdge] = useState(0);
  const [renameEnabled, setRenameEnabled] = useState(true);
  const [renameTemplate, setRenameTemplate] = useState('Album_{001}');
  const [startIndex, setStartIndex] = useState(1);
  const [watermark, setWatermark] = useState<WatermarkSettings>({
    mode: 'none',
    text: 'mgPhoto Studio',
    font_size_pct: 3.0,
    logo_path: null,
    logo_scale_pct: 15,
    opacity: 65,
    position: 'bottom-right',
    margin_pct: 3,
  });

  useEffect(() => {
    if (!exportModalOpen) return;
    let alive = true;
    loadPreferences().then((p) => {
      if (!alive) return;
      setFormat(p.exportFormat === 'jpeg' ? 'jpg' : p.exportFormat);
      setQuality(p.jpegQuality);
      setQualityMode(p.exportQuality);
      setPreserveMetadata(p.preserveExif);
    });
    return () => { alive = false; };
  }, [exportModalOpen]);

  const persistExportPreference = (patch: Partial<AppPreferences>) => {
    savePreferences({ ...readSynchronousPreferences(), ...patch }).catch(() => showToast('Không thể lưu thiết lập xuất ảnh.'));
  };

  // Sync default output directory when album changes
  useEffect(() => {
    if (albumFolder && !outputDir) {
      setOutputDir(`${albumFolder}\\mgPhoto_Export`);
    }
  }, [albumFolder, outputDir]);

  const isRunning = exportProgress?.status === 'running';
  const isDone = exportProgress?.status === 'done';

  // Escape key closes modal safely when not running
  useEffect(() => {
    if (!exportModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isRunning) {
        setExportProgress(null);
        setExportModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [exportModalOpen, isRunning, setExportModalOpen, setExportProgress]);

  const targetPhotos = useMemo(() => {
    if (scope === 'selected' && selectedPhotoIds.length > 0) {
      return photos.filter((p) => selectedPhotoIds.includes(p.id));
    }
    return photos;
  }, [scope, photos, selectedPhotoIds]);

  const previewFilename = useMemo(() => {
    const ext = format === 'png' ? 'png' : format === 'tiff' ? 'tif' : 'jpg';
    if (!renameEnabled || !renameTemplate.trim()) {
      const first = targetPhotos[0]?.name || 'IMG_0001.jpg';
      return first.replace(/\.[^.]+$/, `.${ext}`);
    }
    const tpl = renameTemplate.trim();
    const out = tpl
      .replace(/\{(0+1?)\}/g, (_m, g1) => String(startIndex).padStart(g1.length, '0'))
      .replace(/\{index\}/g, String(startIndex).padStart(3, '0'))
      .replace(/\{name\}/g, 'IMG_0001');
    return `${out === tpl ? `${tpl}_${String(startIndex).padStart(3, '0')}` : out}.${ext}`;
  }, [format, renameEnabled, renameTemplate, startIndex, targetPhotos]);

  if (!exportModalOpen) return null;

  const handleClose = () => {
    if (isRunning) return;
    setExportProgress(null);
    setExportModalOpen(false);
  };

  const handlePickOutput = async () => {
    const folder = await pickFolderDialog('Chọn thư mục lưu ảnh xuất');
    if (folder) setOutputDir(folder);
  };

  const handlePickLogo = async () => {
    const file = await pickImageFileDialog('Chọn tệp Logo PNG');
    if (file) setWatermark((w) => ({ ...w, logo_path: file }));
  };

  const handleStartExport = async () => {
    const dest = outputDir.trim() || (albumFolder ? `${albumFolder}\\mgPhoto_Export` : '');
    if (!dest) {
      showToast('Vui lòng chọn thư mục lưu ảnh xuất.');
      return;
    }
    setOutputDir(dest);
    setExportProgress({
      type: 'export_progress',
      status: 'running',
      current: 0,
      total: targetPhotos.length,
      percent: 0,
    });

    try {
      await api.startBatchExport({
        items: targetPhotos.map((p) => {
          const ed = editsByPhoto[p.id] || createDefaultEdit();
          return {
            image_path: p.path,
            preset_id: ed.preset_id,
            xmp_params: ed.xmp,
            adjust: ed.adjust,
            beauty: ed.beauty,
            enhance: ed.enhance,
          };
        }),
        output_dir: dest,
                format,
        quality,
        max_long_edge: maxLongEdge,
        rename_enabled: renameEnabled,
        rename_template: renameTemplate,
        start_index: startIndex,
        watermark,
        quality_mode: qualityMode,
                preserve_metadata: preserveMetadata,
      });
    } catch (err: any) {
      setExportProgress(null);
      showToast(`Lỗi xuất ảnh: ${err.message || err}`);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Xuất ảnh hàng loạt"
      onClick={handleClose}
      className="fixed inset-0 z-50 bg-[var(--overlay-bg)] backdrop-blur-[3px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-[#161B22] rounded-2xl border border-[#364152] shadow-2xl w-full max-w-[660px] max-h-[90vh] flex flex-col overflow-hidden text-[#F3F4F6]"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#262E3D] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-[#F3F4F6]">Xuất ảnh hàng loạt (Full-Res GPU)</h2>
            <p className="text-[11px] text-[#9CA3AF]">
              Xử lý ở độ phân giải gốc cho toàn bộ album với Preset màu &amp; AI Local
            </p>
          </div>
          <button
            disabled={isRunning}
            aria-label="Đóng"
            onClick={handleClose}
            className="p-1.5 rounded-lg hover:bg-[#262F3D] text-[#9CA3AF] hover:text-[#F3F4F6] disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-3.5 text-xs">
          {/* Scope & Destination */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="font-semibold text-[#D1D5DB]">Phạm vi xuất</label>
              <div className="grid grid-cols-2 bg-[#0D1117] p-0.5 rounded-lg border border-[#262E3D]">
                <button
                  onClick={() => setScope('all')}
                  className={`py-1.5 rounded-md font-medium ${
                    scope === 'all' ? 'bg-[#1E2530] text-[#F3F4F6] shadow-sm' : 'text-[#9CA3AF]'
                  }`}
                >
                  Cả album ({photos.length})
                </button>
                <button
                  onClick={() => setScope('selected')}
                  className={`py-1.5 rounded-md font-medium ${
                    scope === 'selected' ? 'bg-[#1E2530] text-[#F3F4F6] shadow-sm' : 'text-[#9CA3AF]'
                  }`}
                >
                  Đang chọn ({selectedPhotoIds.length})
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="export-output-dir" className="font-semibold text-[#D1D5DB]">
                Thư mục lưu ảnh
              </label>
              <div className="flex gap-1.5">
                <input
                  id="export-output-dir"
                  name="export-output-dir"
                  type="text"
                  value={outputDir}
                  onChange={(e) => setOutputDir(e.target.value)}
                  placeholder="VD: D:\Album_DaChinh"
                  className="flex-1 px-2.5 py-1.5 bg-[#0D1117] border border-[#262E3D] rounded-lg text-[#F3F4F6] placeholder-[#6B7280] focus:outline-none focus:border-[#3B82F6]"
                />
                <button
                  onClick={handlePickOutput}
                  aria-label="Chọn thư mục lưu ảnh"
                  className="px-2.5 py-1.5 rounded-lg border border-[#262E3D] bg-[#1E2530] hover:bg-[#262F3D]"
                >
                  <FolderOpen className="w-4 h-4 text-[#60A5FA]" />
                </button>
              </div>
            </div>
          </div>

          {/* Format, Quality & Resize (concise non-truncating option labels) */}
          <div className="grid grid-cols-3 gap-3 bg-[#1E2530]/60 p-3.5 rounded-xl border border-[#262E3D]">
            <div className="space-y-1">
              <label htmlFor="export-format" className="font-semibold text-[#D1D5DB]">
                Định dạng
              </label>
              <select
                id="export-format"
                name="export-format"
                value={format}
                onChange={(e) => { const v = e.target.value as 'jpg' | 'png' | 'tiff'; setFormat(v); persistExportPreference({ exportFormat: v === 'jpg' ? 'jpeg' : v }); }}
                className="w-full px-2 py-1.5 bg-[#0D1117] border border-[#262E3D] rounded-lg text-[#F3F4F6] focus:outline-none focus:border-[#3B82F6]"
              >
                <option value="jpg">JPG (Giao khách)</option>
                <option value="png">PNG (Không nén)</option>
                <option value="tiff">TIFF 16-bit (RAW)</option>
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor="export-quality" className="font-semibold text-[#D1D5DB]">
                Chất lượng JPG: {quality}%
              </label>
              <input
                id="export-quality"
                name="export-quality"
                type="range"
                min={60}
                max={100}
                disabled={format !== 'jpg'}
                value={quality}
                onChange={(e) => { const v = Math.max(1, Math.min(100, Number(e.target.value) || 1)); setQuality(v); persistExportPreference({ jpegQuality: v }); }}
                className="studio-slider mt-2 disabled:opacity-35"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="export-long-edge" className="font-semibold text-[#D1D5DB]">
                Giới hạn cạnh dài
              </label>
              <select
                id="export-long-edge"
                name="export-long-edge"
                value={maxLongEdge}
                onChange={(e) => setMaxLongEdge(Number(e.target.value))}
                className="w-full px-2 py-1.5 bg-[#0D1117] border border-[#262E3D] rounded-lg text-[#F3F4F6] focus:outline-none focus:border-[#3B82F6]"
              >
                <option value={0}>Kích thước gốc</option>
                <option value={4096}>4096 px (In ấn)</option>
                <option value={3000}>3000 px (Cao)</option>
                <option value={2048}>2048 px (Web)</option>
                <option value={1600}>1600 px (Nhanh)</option>
              </select>
            </div>
          </div>

          {/* RAW Quality & Metadata Preservation */}
          <div className="grid grid-cols-2 gap-3 bg-[#1E2530]/60 p-3 rounded-xl border border-[#262E3D]">
            <div className="space-y-1">
              <label htmlFor="export-raw-mode" className="font-semibold text-[#D1D5DB]">
                Chế độ giải mã RAW
              </label>
              <select
                id="export-raw-mode"
                name="export-raw-mode"
                value={qualityMode}
                onChange={(e) => { const v = e.target.value as 'maximum' | 'balanced'; setQualityMode(v); persistExportPreference({ exportQuality: v }); }}
                className="w-full px-2.5 py-1.5 bg-[#0D1117] border border-[#262E3D] rounded-lg text-[#F3F4F6]"
              >
                <option value="maximum">Tối đa (Full 16-bit Demosaic)</option>
                <option value="balanced">Cân bằng (Tối ưu khi resize)</option>
              </select>
            </div>
            <label
              htmlFor="export-preserve-meta"
              className="flex items-center gap-2 font-medium text-[#D1D5DB] cursor-pointer self-end pb-1.5"
            >
              <input
                id="export-preserve-meta"
                name="export-preserve-meta"
                type="checkbox"
                checked={preserveMetadata}
                onChange={(e) => { setPreserveMetadata(e.target.checked); persistExportPreference({ preserveExif: e.target.checked }); }}
                className="rounded accent-[#3B82F6]"
              />
              Giữ nguyên EXIF &amp; ICC Profile
            </label>
          </div>

          {/* Batch Rename */}
          <div className="bg-[#1E2530]/60 p-3.5 rounded-xl border border-[#262E3D] space-y-2.5">
            <label
              htmlFor="export-rename-toggle"
              className="flex items-center gap-2 font-semibold text-[#F3F4F6] cursor-pointer"
            >
              <input
                id="export-rename-toggle"
                name="export-rename-toggle"
                type="checkbox"
                checked={renameEnabled}
                onChange={(e) => setRenameEnabled(e.target.checked)}
                className="rounded accent-[#3B82F6]"
              />
              Đổi tên file hàng loạt theo mẫu
            </label>
            {renameEnabled && (
              <div className="grid grid-cols-3 gap-2.5">
                <div className="col-span-2 space-y-1">
                  <input
                    id="export-rename-template"
                    name="export-rename-template"
                    type="text"
                    value={renameTemplate}
                    onChange={(e) => setRenameTemplate(e.target.value)}
                    placeholder="VD: TiecCuoi_{001}"
                    className="w-full px-2.5 py-1.5 bg-[#0D1117] border border-[#262E3D] rounded-lg text-[#F3F4F6]"
                  />
                  <div className="text-[11px] text-[#9CA3AF]">
                    Xem trước: <b className="text-[#60A5FA]">{previewFilename}</b>
                  </div>
                </div>
                <div className="space-y-1">
                  <input
                    id="export-start-index"
                    name="export-start-index"
                    type="number"
                    min={0}
                    value={startIndex}
                    onChange={(e) => setStartIndex(Math.max(0, Number(e.target.value)))}
                    className="w-full px-2.5 py-1.5 bg-[#0D1117] border border-[#262E3D] rounded-lg text-[#F3F4F6]"
                  />
                  <div className="text-[11px] text-[#9CA3AF]">Số bắt đầu</div>
                </div>
              </div>
            )}
          </div>

          {/* Watermark */}
          <div className="bg-[#1E2530]/60 p-3.5 rounded-xl border border-[#262E3D] space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[#F3F4F6]">Đóng dấu bản quyền (Watermark)</span>
              <div className="flex bg-[#0D1117] border border-[#262E3D] rounded-lg p-0.5">
                {(['none', 'text', 'logo'] as const).map((m) => (
                  <button
                    key={m}
                    onClick={() => setWatermark((w) => ({ ...w, mode: m }))}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium ${
                      watermark.mode === m
                        ? 'bg-[#3B82F6] text-white'
                        : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
                    }`}
                  >
                    {m === 'none' ? 'Không' : m === 'text' ? 'Chữ' : 'Logo PNG'}
                  </button>
                ))}
              </div>
            </div>

            {watermark.mode !== 'none' && (
              <div className="grid grid-cols-3 gap-3 items-start">
                <div className="col-span-2 space-y-2.5">
                  {watermark.mode === 'text' ? (
                    <input
                      id="export-wm-text"
                      name="export-wm-text"
                      type="text"
                      value={watermark.text}
                      onChange={(e) => setWatermark((w) => ({ ...w, text: e.target.value }))}
                      placeholder="Nhập chữ đóng dấu..."
                      className="w-full px-2.5 py-1.5 bg-[#0D1117] border border-[#262E3D] rounded-lg text-[#F3F4F6]"
                    />
                  ) : (
                    <div className="flex gap-1.5">
                      <input
                        id="export-wm-logo"
                        name="export-wm-logo"
                        type="text"
                        readOnly
                        value={watermark.logo_path || ''}
                        placeholder="Chọn file Logo PNG trong suốt..."
                        className="flex-1 px-2.5 py-1.5 bg-[#0D1117] border border-[#262E3D] rounded-lg text-[#9CA3AF]"
                      />
                      <button
                        onClick={handlePickLogo}
                        className="px-2.5 py-1.5 rounded-lg bg-[#1E2530] border border-[#262E3D] hover:bg-[#262F3D] flex items-center gap-1 text-[#F3F4F6]"
                      >
                        <ImageIcon className="w-3.5 h-3.5 text-[#60A5FA]" />
                        Chọn
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="text-[11px] text-[#9CA3AF] mb-1">
                        Độ mờ: {watermark.opacity}%
                      </div>
                      <input
                        id="export-wm-opacity"
                        name="export-wm-opacity"
                        type="range"
                        min={10}
                        max={100}
                        value={watermark.opacity}
                        onChange={(e) =>
                          setWatermark((w) => ({ ...w, opacity: Number(e.target.value) }))
                        }
                        className="studio-slider"
                      />
                    </div>
                    <div>
                      <div className="text-[11px] text-[#9CA3AF] mb-1">
                        Kích thước:{' '}
                        {watermark.mode === 'text'
                          ? `${watermark.font_size_pct}%`
                          : `${watermark.logo_scale_pct}%`}
                      </div>
                      <input
                        id="export-wm-size"
                        name="export-wm-size"
                        type="range"
                        min={watermark.mode === 'text' ? 1.5 : 5}
                        max={watermark.mode === 'text' ? 8 : 40}
                        step={0.5}
                        value={
                          watermark.mode === 'text'
                            ? watermark.font_size_pct
                            : watermark.logo_scale_pct
                        }
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          setWatermark((w) =>
                            w.mode === 'text'
                              ? { ...w, font_size_pct: v }
                              : { ...w, logo_scale_pct: v }
                          );
                        }}
                        className="studio-slider"
                      />
                    </div>
                  </div>
                </div>

                {/* 9-grid position picker */}
                <div className="space-y-1">
                  <div className="text-[11px] text-[#9CA3AF] text-center">Vị trí</div>
                  <div className="grid grid-cols-3 gap-1 w-[84px] mx-auto bg-[#0D1117] p-1.5 rounded-lg border border-[#262E3D]">
                    {POSITIONS.map((pos) => (
                      <button
                        key={pos}
                        onClick={() => setWatermark((w) => ({ ...w, position: pos }))}
                        className={`w-5 h-5 rounded transition-colors ${
                          watermark.position === pos
                            ? 'bg-[#3B82F6]'
                            : 'bg-[#1E2530] hover:bg-[#262F3D]'
                        }`}
                        title={pos}
                      />
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Live Progress Area */}
          {exportProgress && (
            <div className="p-3.5 rounded-xl border border-[#3B82F6]/35 bg-[#1E3A5F]/30 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-[#DBEAFE]">
                <span className="flex items-center gap-1.5">
                  {isDone && <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
                  {isRunning
                    ? `Đang xuất ${Math.min(exportProgress.total, (exportProgress.current || 0) + 1)}/${exportProgress.total}: ${
                        exportProgress.current_file || ''
                      }${exportProgress.stage ? ` (${exportProgress.stage})` : ''}`
                    : isDone
                    ? `Hoàn tất xuất ${exportProgress.exported_count}/${exportProgress.total} ảnh trong ${exportProgress.elapsed_sec}s!`
                    : 'Đã hủy tiến trình xuất ảnh.'}
                </span>
                <span className="tabular-nums">{Math.round(exportProgress.percent || 0)}%</span>
              </div>
              <div className="h-2 bg-[#0D1117] rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-200 ${
                    isDone ? 'bg-emerald-500' : 'bg-[#3B82F6]'
                  }`}
                  style={{ width: `${exportProgress.percent || 0}%` }}
                />
              </div>
              {exportProgress.errors && exportProgress.errors.length > 0 && (
                <div className="flex items-center justify-between text-[11px] text-red-300 bg-red-500/15 border border-red-500/30 rounded-lg px-2.5 py-1.5">
                  <span>{exportProgress.errors.length} ảnh gặp lỗi khi xuất.</span>
                  {!isRunning && exportProgress.job_id && (
                    <button
                      onClick={() => api.retryExportJob(exportProgress.job_id!)}
                      className="font-semibold text-red-200 underline hover:opacity-80"
                    >
                      Thử lại ảnh lỗi
                    </button>
                  )}
                </div>
              )}
              {isDone && exportProgress.output_dir && (
                <button
                  onClick={() => openFolderInExplorer(exportProgress.output_dir!)}
                  className="text-xs font-semibold text-[#60A5FA] hover:underline flex items-center gap-1"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Mở thư mục ảnh đã xuất
                </button>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[#262E3D] bg-[#0D1117]/70 flex items-center justify-end gap-2">
          {isRunning ? (
            <button
              onClick={() => api.cancelExport(exportProgress?.job_id)}
              className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
            >
              Hủy xuất ảnh
            </button>
          ) : (
            <>
              <button
                onClick={handleClose}
                className="px-4 py-2 rounded-xl bg-[#1E2530] border border-[#262E3D] text-[#D1D5DB] text-xs font-medium hover:bg-[#262F3D]"
              >
                Đóng
              </button>
              <button
                disabled={targetPhotos.length === 0}
                onClick={handleStartExport}
                className="flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] text-white text-xs font-semibold shadow-sm disabled:opacity-35"
              >
                <Download className="w-3.5 h-3.5" />
                Bắt đầu xuất ({targetPhotos.length} ảnh)
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
