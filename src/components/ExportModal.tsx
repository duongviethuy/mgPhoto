import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  FolderOpen,
  Image as ImageIcon,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  api,
  encodeFloat32ToBase64,
  Lut3DPayload,
  openFolderInExplorer,
  pickFolderDialog,
  pickImageFileDialog,
} from '../api/client';
import { useAppStore } from '../store/useAppStore';
import { createDefaultEdit, OutputColorSpaceId, WatermarkSettings } from '../types';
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
  const customLUTs = useAppStore((s) => s.customLUTs);
  const activeLutId = useAppStore((s) => s.activeLutId);
  const lutStrength = useAppStore((s) => s.lutStrength);
  const assumedInputProfile = useAppStore((s) => s.assumedInputProfile);
  const exportProgress = useAppStore((s) => s.exportProgress);
  const setExportProgress = useAppStore((s) => s.setExportProgress);
  const showToast = useAppStore((s) => s.showToast);

  const [scope, setScope] = useState<'all' | 'selected'>('all');
  const [outputDir, setOutputDir] = useState(() =>
    albumFolder ? `${albumFolder}\\mgPhoto_Export` : ''
  );
  const [format, setFormat] = useState<'jpg' | 'png' | 'tiff'>('jpg');
  const [bitDepth, setBitDepth] = useState<8 | 16>(8);
  const [colorSpace, setColorSpace] = useState<OutputColorSpaceId>('srgb');
  const [customIccPath, setCustomIccPath] = useState('');
  const [quality, setQuality] = useState(92);
  const [qualityMode, setQualityMode] = useState<'maximum' | 'balanced'>('maximum');
  const [preserveMetadata, setPreserveMetadata] = useState(true);
  const [maxLongEdge, setMaxLongEdge] = useState(0);
  const [renameEnabled, setRenameEnabled] = useState(true);
  const [renameTemplate, setRenameTemplate] = useState('Album_{001}');
  const [startIndex, setStartIndex] = useState(1);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [activeExportPreset, setActiveExportPreset] = useState<'web' | 'client' | 'print' | 'custom'>('client');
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

  const wouldOverwriteOriginals = useMemo(() => {
    if (!albumFolder || !outputDir.trim() || renameEnabled) return false;
    const norm = (p: string) => p.trim().replace(/[\\/]+$/g, '').replace(/\//g, '\\').toLowerCase();
    return norm(outputDir) === norm(albumFolder);
  }, [albumFolder, outputDir, renameEnabled]);

  const applySmartPreset = (presetId: 'web' | 'client' | 'print') => {
    setActiveExportPreset(presetId);
    if (presetId === 'web') {
      setFormat('jpg');
      setBitDepth(8);
      setColorSpace('srgb');
      setQuality(85);
      setMaxLongEdge(2048);
      setQualityMode('balanced');
      setPreserveMetadata(false);
      persistExportPreference({ exportFormat: 'jpeg', jpegQuality: 85, exportQuality: 'balanced', preserveExif: false });
    } else if (presetId === 'client') {
      setFormat('jpg');
      setBitDepth(8);
      setColorSpace('srgb');
      setQuality(92);
      setMaxLongEdge(0);
      setQualityMode('maximum');
      setPreserveMetadata(true);
      persistExportPreference({ exportFormat: 'jpeg', jpegQuality: 92, exportQuality: 'maximum', preserveExif: true });
    } else {
      setFormat('tiff');
      setBitDepth(16);
      setColorSpace('adobe_rgb');
      setQuality(100);
      setMaxLongEdge(0);
      setQualityMode('maximum');
      setPreserveMetadata(true);
      persistExportPreference({ exportFormat: 'tiff', jpegQuality: 100, exportQuality: 'maximum', preserveExif: true });
    }
  };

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
      showToast('Vui lòng chọn thư mục lưu ảnh xuất.', 'warning');
      return;
    }
    if (wouldOverwriteOriginals) {
      showToast('Vui lòng chọn thư mục xuất riêng hoặc bật đổi tên file để không ghi đè ảnh gốc.', 'warning');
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
      const activeLut = customLUTs.find((l) => l.id === activeLutId) || null;
      const lut3dPayload: Lut3DPayload | null =
        activeLut && lutStrength > 0.05
          ? {
              size: activeLut.size,
              strength: lutStrength,
              float_rgb_base64: encodeFloat32ToBase64(activeLut.floatData),
            }
          : null;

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
            masks: ed.masks || [],
            lut3d: lut3dPayload,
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
        color_space: colorSpace,
        custom_icc_path: colorSpace === 'custom_icc' ? customIccPath.trim() || null : null,
        bit_depth: format === 'jpg' ? 8 : bitDepth,
        assumed_input_profile: assumedInputProfile,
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
      aria-label="Xuất ảnh"
      onClick={handleClose}
      className="mg-modal-backdrop fixed inset-0 z-50 bg-[var(--overlay-bg)] backdrop-blur-[3px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="mg-modal-panel bg-[#161B22] rounded-2xl border border-[#364152] shadow-2xl w-full max-w-[660px] max-h-[90vh] flex flex-col overflow-hidden text-[#F3F4F6]"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#262E3D] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-[#F3F4F6]">Xuất ảnh (Độ phân giải gốc)</h2>
            <p className="text-[11px] text-[#9CA3AF]">
              Áp toàn bộ chỉnh sửa màu, bộ màu và AI ra thư mục riêng — an toàn tuyệt đối cho ảnh gốc
            </p>
          </div>
          <button
            disabled={isRunning}
            aria-label="Đóng"
            onClick={handleClose}
            className="mg-btn p-1.5 rounded-lg hover:bg-[#262F3D] text-[#9CA3AF] hover:text-[#F3F4F6] disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-3.5 text-xs">
          {/* Smart Export Presets */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-[#D1D5DB]">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#60A5FA]" />
              <span>Cấu hình xuất nhanh</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  ['web', 'Web / Mạng xã hội', 'JPG 85% • 2048 px'],
                  ['client', 'Giao khách (Khuyên dùng)', 'JPG 92% • Gốc'],
                  ['print', 'In ấn chuyên nghiệp', 'TIFF 16-bit • Gốc'],
                ] as const
              ).map(([id, title, desc]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => applySmartPreset(id)}
                  className={`mg-btn p-2.5 rounded-xl border text-left ${
                    activeExportPreset === id
                      ? 'bg-[#1E3A5F]/50 border-[#3B82F6] text-[#F3F4F6]'
                      : 'bg-[#1E2530]/60 border-[#262E3D] hover:border-[#4B5563] text-[#D1D5DB]'
                  }`}
                >
                  <div className="font-semibold text-[11.5px] truncate">{title}</div>
                  <div className="text-[10px] text-[#9CA3AF] mt-0.5">{desc}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Scope & Destination */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <span className="font-semibold text-[#D1D5DB] block">Phạm vi xuất</span>
              <div className="grid grid-cols-2 bg-[#0D1117] p-0.5 rounded-lg border border-[#262E3D] gap-0.5">
                <button
                  type="button"
                  onClick={() => setScope('all')}
                  className={`mg-btn py-1.5 rounded-md ${
                    scope === 'all' ? 'bg-[var(--accent)] text-white font-bold shadow-sm' : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
                  }`}
                >
                  Cả album ({photos.length})
                </button>
                <button
                  type="button"
                  onClick={() => setScope('selected')}
                  className={`mg-btn py-1.5 rounded-md ${
                    scope === 'selected' ? 'bg-[var(--accent)] text-white font-bold shadow-sm' : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
                  }`}
                >
                  Đang chọn ({selectedPhotoIds.length})
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="export-output-dir" className="font-semibold text-[#D1D5DB] block">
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
                  type="button"
                  onClick={handlePickOutput}
                  aria-label="Chọn thư mục lưu ảnh"
                  className="mg-btn px-2.5 py-1.5 rounded-lg border border-[#262E3D] bg-[#1E2530] hover:bg-[#262F3D]"
                >
                  <FolderOpen className="w-4 h-4 text-[#60A5FA]" />
                </button>
              </div>
            </div>
          </div>

          {/* Overwrite Original Files Protection Banner */}
          {wouldOverwriteOriginals && (
            <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-200 text-[11px]">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>
                  Thư mục xuất đang trùng với thư mục ảnh gốc và chưa bật đổi tên. Hãy xuất sang thư mục con để bảo vệ ảnh gốc.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setOutputDir(`${albumFolder}\\mgPhoto_Export`)}
                className="mg-btn px-2.5 py-1 rounded-lg bg-amber-500 text-black font-semibold shrink-0"
              >
                Tạo thư mục con
              </button>
            </div>
          )}

          {/* Quick Format, Quality & Resize */}
          <div className="grid grid-cols-3 gap-3 bg-[#1E2530]/60 p-3.5 rounded-xl border border-[#262E3D]">
            <div className="space-y-1">
              <label htmlFor="export-format" className="font-semibold text-[#D1D5DB]">
                Định dạng
              </label>
              <select
                id="export-format"
                name="export-format"
                value={format}
                  onChange={(e) => {
                  const v = e.target.value as 'jpg' | 'png' | 'tiff';
                  setFormat(v);
                  if (v === 'jpg') setBitDepth(8);
                  else if (v === 'tiff') setBitDepth(16);
                  setActiveExportPreset('custom');
                  persistExportPreference({ exportFormat: v === 'jpg' ? 'jpeg' : v });
                }}
                className="w-full px-2 py-1.5 bg-[#0D1117] border border-[#262E3D] rounded-lg text-[#F3F4F6] focus:outline-none focus:border-[#3B82F6]"
              >
                <option value="jpg">JPG 8-bit (Giao khách)</option>
                <option value="png">PNG 8/16-bit (Không nén)</option>
                <option value="tiff">TIFF 16-bit (In ấn / Lưu trữ)</option>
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
                onChange={(e) => {
                  const v = Math.max(1, Math.min(100, Number(e.target.value) || 1));
                  setQuality(v);
                  setActiveExportPreset('custom');
                  persistExportPreference({ jpegQuality: v });
                }}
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
                onChange={(e) => {
                  setMaxLongEdge(Number(e.target.value));
                  setActiveExportPreset('custom');
                }}
                className="w-full px-2 py-1.5 bg-[#0D1117] border border-[#262E3D] rounded-lg text-[#F3F4F6] focus:outline-none focus:border-[#3B82F6]"
              >
                <option value={0}>Kích thước gốc</option>
                <option value={4096}>4096 px (In ấn)</option>
                <option value={3000}>3000 px (Cao)</option>
                <option value={2048}>2048 px (Web)</option>
                <option value={1600}>1600 px (Nhanh)</option>
              </select>
            </div>

            {/* Output ICC Color Space & Bit Depth */}
            <div className="col-span-2 space-y-1 pt-2 border-t border-[#262E3D]">
              <label htmlFor="export-color-space" className="font-semibold text-[#D1D5DB]">
                Không gian màu xuất (Nhúng ICC chuẩn)
              </label>
              <select
                id="export-color-space"
                name="export-color-space"
                value={colorSpace}
                onChange={(e) => {
                  setColorSpace(e.target.value as OutputColorSpaceId);
                  setActiveExportPreset('custom');
                }}
                className="w-full px-2 py-1.5 bg-[#0D1117] border border-[#262E3D] rounded-lg text-[#F3F4F6] focus:outline-none focus:border-[#3B82F6]"
              >
                <option value="srgb">sRGB IEC61966-2.1 (Chuẩn Web &amp; Màn hình)</option>
                <option value="adobe_rgb">Adobe RGB (1998) (In ấn Lab chuyên nghiệp)</option>
                <option value="display_p3">Display P3 (Màn hình dải màu rộng / Apple)</option>
                <option value="prophoto_rgb">ProPhoto RGB (Lưu trữ dải màu cực rộng 16-bit)</option>
                <option value="preserve">Giữ nguyên hồ sơ màu gốc của ảnh</option>
                <option value="custom_icc">Hồ sơ ICC tùy chỉnh (.icc / .icm)</option>
              </select>
            </div>

            <div className="space-y-1 pt-2 border-t border-[#262E3D]">
              <label htmlFor="export-bit-depth" className="font-semibold text-[#D1D5DB]">
                Độ sâu màu
              </label>
              <select
                id="export-bit-depth"
                name="export-bit-depth"
                disabled={format === 'jpg'}
                value={format === 'jpg' ? 8 : bitDepth}
                onChange={(e) => {
                  setBitDepth(Number(e.target.value) === 16 ? 16 : 8);
                  setActiveExportPreset('custom');
                }}
                className="w-full px-2 py-1.5 bg-[#0D1117] border border-[#262E3D] rounded-lg text-[#F3F4F6] focus:outline-none focus:border-[#3B82F6] disabled:opacity-45"
              >
                <option value={8}>8-bit / kênh</option>
                <option value={16}>16-bit / kênh (Cao cấp)</option>
              </select>
            </div>

            {colorSpace === 'custom_icc' && (
              <div className="col-span-3 space-y-1">
                <label htmlFor="export-custom-icc" className="text-[11px] font-semibold text-[#D1D5DB]">
                  Đường dẫn tệp hồ sơ màu (.icc / .icm)
                </label>
                <input
                  id="export-custom-icc"
                  type="text"
                  value={customIccPath}
                  onChange={(e) => setCustomIccPath(e.target.value)}
                  placeholder="VD: C:\Windows\System32\spool\drivers\color\ CoatedFOGRA39.icc"
                  className="w-full px-2.5 py-1.5 bg-[#0D1117] border border-[#262E3D] rounded-lg text-[#F3F4F6] placeholder-[#6B7280] focus:outline-none focus:border-[#3B82F6]"
                />
              </div>
            )}
          </div>

          {/* Progressive Disclosure Toggle: Advanced Export Settings */}
          <div className="rounded-xl border border-[#262E3D] overflow-hidden">
            <button
              type="button"
              aria-expanded={showAdvanced}
              onClick={() => setShowAdvanced((v) => !v)}
              className="w-full px-3.5 py-2.5 bg-[#1A202B] hover:bg-[#222A38] flex items-center justify-between text-xs font-semibold text-[#E5E7EB] transition-colors"
            >
              <span className="flex items-center gap-2">
                {showAdvanced ? (
                  <ChevronDown className="w-4 h-4 text-[#9CA3AF]" />
                ) : (
                  <ChevronRight className="w-4 h-4 text-[#9CA3AF]" />
                )}
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#60A5FA]" />
                <span>Cài đặt nâng cao (Đổi tên, Đóng dấu, RAW, EXIF)</span>
              </span>
              <span className="text-[10.5px] font-normal text-[#9CA3AF]">
                {renameEnabled ? previewFilename : 'Giữ tên gốc'}
                {watermark.mode !== 'none' ? ' • Có đóng dấu' : ''}
              </span>
            </button>

            {showAdvanced && (
              <div className="p-3.5 space-y-3 bg-[#161B22] border-t border-[#262E3D]">
                {/* RAW Quality & Metadata Preservation */}
                <div className="grid grid-cols-2 gap-3 bg-[#1E2530]/50 p-3 rounded-xl border border-[#262E3D]">
                  <div className="space-y-1">
                    <label htmlFor="export-raw-mode" className="font-semibold text-[#D1D5DB]">
                      Chế độ giải mã RAW
                    </label>
                    <select
                      id="export-raw-mode"
                      name="export-raw-mode"
                      value={qualityMode}
                      onChange={(e) => {
                        const v = e.target.value as 'maximum' | 'balanced';
                        setQualityMode(v);
                        persistExportPreference({ exportQuality: v });
                      }}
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
                      onChange={(e) => {
                        setPreserveMetadata(e.target.checked);
                        persistExportPreference({ preserveExif: e.target.checked });
                      }}
                      className="rounded accent-[#3B82F6]"
                    />
                    Giữ nguyên EXIF &amp; ICC Profile
                  </label>
                </div>

                {/* Batch Rename */}
                <div className="bg-[#1E2530]/50 p-3 rounded-xl border border-[#262E3D] space-y-2.5">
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
                          aria-label="Mẫu tên file"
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
                          aria-label="Số bắt đầu"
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
                <div className="bg-[#1E2530]/50 p-3 rounded-xl border border-[#262E3D] space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#F3F4F6]">Đóng dấu bản quyền (Watermark)</span>
                    <div className="flex bg-[#0D1117] border border-[#262E3D] rounded-lg p-0.5">
                      {(['none', 'text', 'logo'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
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
                            aria-label="Chữ đóng dấu bản quyền"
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
                              aria-label="Đường dẫn Logo PNG"
                              type="text"
                              readOnly
                              value={watermark.logo_path || ''}
                              placeholder="Chọn file Logo PNG trong suốt..."
                              className="flex-1 px-2.5 py-1.5 bg-[#0D1117] border border-[#262E3D] rounded-lg text-[#9CA3AF]"
                            />
                            <button
                              type="button"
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
                              aria-label="Độ mờ Watermark"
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
                              aria-label="Kích thước Watermark"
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
                              type="button"
                              aria-label={`Vị trí ${pos}`}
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
              </div>
            )}
          </div>

          {/* Pre-export Summary Strip */}
          {!exportProgress && (
            <div className="px-3.5 py-2.5 rounded-xl bg-[#0D1117] border border-[#262E3D] flex items-center justify-between gap-2 text-[11px] text-[#9CA3AF]">
              <span className="truncate">
                Tóm tắt: <b className="text-[#F3F4F6]">{targetPhotos.length} ảnh</b> •{' '}
                <b className="text-[#F3F4F6]">{format.toUpperCase()}</b>
                {format === 'jpg' ? ` ${quality}%` : ''} •{' '}
                {maxLongEdge > 0 ? `Cạnh dài ${maxLongEdge}px` : 'Kích thước gốc'}
              </span>
              <span className="text-[#60A5FA] font-medium truncate max-w-[200px]" title={outputDir}>
                {previewFilename}
              </span>
            </div>
          )}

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
                disabled={targetPhotos.length === 0 || wouldOverwriteOriginals}
                onClick={handleStartExport}
                className="mg-btn flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] text-white text-xs font-semibold shadow-sm disabled:opacity-35"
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
