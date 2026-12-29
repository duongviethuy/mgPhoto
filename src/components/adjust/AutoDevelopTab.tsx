/**
 * Tab "Tự động" của bảng chỉnh sửa (AdjustPanel).
 * Thiết kế thân thiện cho người mới (ẩn tên kỹ thuật mô hình AI ở chế độ mặc định,
 * chỉ hiển thị trong mục "Chẩn đoán & tùy chỉnh nâng cao"):
 *  1. Tự động cân chỉnh ảnh (đơn lẻ & toàn bộ album / khớp mẫu)
 *  2. Nhận diện khuôn mặt & Giữ nét gốc
 *  3. Làm đẹp chân dung
 *  4. Phục hồi khuôn mặt & Khử nhiễu
 */
import React, { useEffect, useState } from 'react';
import {
  Activity,
  Check,
  ChevronDown,
  ChevronRight,
  Loader2,
  Palette,
  PlusSquare,
  ScanFace,
  Settings2,
  ShieldCheck,
  UserCheck,
  Users,
  WandSparkles,
} from 'lucide-react';
import { AutoDevelopEngine } from '../../ai/AutoDevelopEngine';
import {
  AutoDevelopMode,
  AutoDevelopQualityMode,
  AutoDevelopSceneType,
  AutoDevelopStyle,
  CustomAutoDevelopPrefs,
  DEEP_AI_PRESET_META,
  DEFAULT_CUSTOM_PREFS,
  DEFAULT_DEEP_AI_SETTINGS,
  DeepAIPresetId,
  DeepAISettings,
} from '../../ai/types';
import { api } from '../../api/client';
import { useAppStore } from '../../store/useAppStore';
import { FaceDetectorMode, PhotoEditState, PhotoItem } from '../../types';
import { STAGE_LABELS_VI, SliderRow } from './AdjustPrimitives';

interface AutoDevelopTabProps {
  disabled: boolean;
  edit: PhotoEditState;
  activePhoto: PhotoItem | null;
  scrollAreaRef: React.RefObject<HTMLDivElement | null>;
}

export const AutoDevelopTab: React.FC<AutoDevelopTabProps> = ({
  disabled,
  edit,
  activePhoto,
  scrollAreaRef,
}) => {
  const activePhotoId = useAppStore((s) => s.activePhotoId);
  const photos = useAppStore((s) => s.photos);
  const detectedFaces = useAppStore((s) => s.detectedFaces);
  const currentReport = useAppStore((s) =>
    s.activePhotoId ? s.autoDevelopByPhoto[s.activePhotoId] || null : null
  );
  const autoDevelopProgress = useAppStore((s) => s.autoDevelopProgress);
  const currentAiIntensity = useAppStore((s) =>
    s.activePhotoId ? s.aiIntensityByPhoto[s.activePhotoId] ?? 100 : 100
  );
  const manualFaceMode = useAppStore((s) => s.manualFaceMode);
  const aiModels = useAppStore((s) => s.aiModels);

  const setAICatalog = useAppStore((s) => s.setAICatalog);
  const updateActiveBeauty = useAppStore((s) => s.updateActiveBeauty);
  const updateActiveEnhance = useAppStore((s) => s.updateActiveEnhance);
  const applyAutoDevelopReport = useAppStore((s) => s.applyAutoDevelopReport);
  const setAiIntensity = useAppStore((s) => s.setAiIntensity);
  const removeAiAutoDevelop = useAppStore((s) => s.removeAiAutoDevelop);
  const setShowFaceBoxes = useAppStore((s) => s.setShowFaceBoxes);
  const setManualFaceMode = useAppStore((s) => s.setManualFaceMode);
  const toggleFaceSelected = useAppStore((s) => s.toggleFaceSelected);
  const selectOnlyFace = useAppStore((s) => s.selectOnlyFace);
  const selectAllDetectedFaces = useAppStore((s) => s.selectAllDetectedFaces);
  const resetManualFaces = useAppStore((s) => s.resetManualFaces);
  const setSettingsModalOpen = useAppStore((s) => s.setSettingsModalOpen);
  const showToast = useAppStore((s) => s.showToast);

  const [editStyle, setEditStyle] = useState<AutoDevelopStyle>('natural');
  const [sceneType, setSceneType] = useState<AutoDevelopSceneType>('auto');
  const [deepSettings, setDeepSettings] = useState<DeepAISettings>(DEFAULT_DEEP_AI_SETTINGS);
  const [showDeepAdvanced, setShowDeepAdvanced] = useState(false);
  const [showAiDiagnostics, setShowAiDiagnostics] = useState(false);
  const [showFaceAdvanced, setShowFaceAdvanced] = useState(false);
  const [customPrefs] = useState<CustomAutoDevelopPrefs>(DEFAULT_CUSTOM_PREFS);
  const [analyzingSingle, setAnalyzingSingle] = useState(false);
  const [analyzingBatch, setAnalyzingBatch] = useState<'auto' | 'match' | null>(null);
  const [optProgress, setOptProgress] = useState<{ stage: string; percent: number } | null>(null);

  const runAndApplySinglePhoto = async (
    targetStyle: AutoDevelopStyle = editStyle,
    targetScene: AutoDevelopSceneType = sceneType
  ) => {
    if (!activePhoto) return;
    setAnalyzingSingle(true);
    setOptProgress({
      stage:
        deepSettings.qualityMode === 'deep'
          ? 'Đang phân tích ảnh và tinh chỉnh chuyên sâu...'
          : 'Đang phân tích ảnh và đánh giá chất lượng...',
      percent: 15,
    });
    try {
      const report = await AutoDevelopEngine.run(
        api.originalUrl(activePhoto.path, 600),
        targetStyle as AutoDevelopMode,
        {
          imagePath: activePhoto.path,
          sceneType: targetScene,
          faceCount: detectedFaces.length,
          customPrefs,
          qualityMode: deepSettings.qualityMode,
          deepPreset: deepSettings.deepPreset,
          maxCandidates:
            deepSettings.qualityMode === 'deep' ? deepSettings.maxCandidates : undefined,
          refinementRounds:
            deepSettings.qualityMode === 'deep' ? deepSettings.refinementRounds : undefined,
          maxInferenceTime: deepSettings.maxInferenceTime,
          earlyStopping: deepSettings.earlyStopping,
          neuralScoring:
            deepSettings.qualityMode === 'quick' ? false : deepSettings.neuralScoring,
          preserveOriginalIfWorse: deepSettings.preserveOriginalIfWorse,
          onProgress: (p) => setOptProgress(p),
        }
      );
      const intensity = activePhotoId
        ? useAppStore.getState().aiIntensityByPhoto[activePhotoId] ?? 100
        : 100;
      applyAutoDevelopReport(activePhoto.id, report, intensity);
      showToast(
        report.preservedOriginal
          ? 'Ảnh gốc đã cân bằng tốt — giữ nguyên ảnh gốc.'
          : `Đã tự động cân chỉnh ảnh trong ${Math.round(report.elapsedMs)} ms.`,
        'success'
      );
    } catch (err: any) {
      showToast(`Lỗi tự động cân chỉnh: ${err.message || err}`, 'error');
    } finally {
      setAnalyzingSingle(false);
      setOptProgress(null);
    }
  };

  const handleSelectEditStyle = (nextStyle: AutoDevelopStyle) => {
    setEditStyle(nextStyle);
    if (currentReport && activePhoto && !analyzingSingle && analyzingBatch === null) {
      void runAndApplySinglePhoto(nextStyle, sceneType);
    }
  };

  const handleSelectSceneType = (nextScene: AutoDevelopSceneType) => {
    setSceneType(nextScene);
    if (currentReport && activePhoto && !analyzingSingle && analyzingBatch === null) {
      void runAndApplySinglePhoto(editStyle, nextScene);
    }
  };

  // Phản hồi tiến trình batch trực tiếp qua WebSocket (tránh polling dày đặc)
  useEffect(() => {
    if (analyzingBatch === null || !autoDevelopProgress) return;
    const stageVi =
      STAGE_LABELS_VI[autoDevelopProgress.stage || ''] ||
      autoDevelopProgress.stage ||
      'Đang xử lý';
    const etaTxt =
      typeof autoDevelopProgress.estimated_remaining_sec === 'number' &&
      autoDevelopProgress.estimated_remaining_sec > 0
        ? ` • còn khoảng ${Math.ceil(autoDevelopProgress.estimated_remaining_sec)} giây`
        : '';
    setOptProgress({
      stage: `${stageVi} (${autoDevelopProgress.completed || 0}/${autoDevelopProgress.total || photos.length}): ${autoDevelopProgress.current_file || ''}${etaTxt}`,
      percent: Math.round(autoDevelopProgress.percent || 0),
    });
  }, [analyzingBatch, autoDevelopProgress, photos.length]);

  const handleAnalyzeBatchAlbum = async (matchReference: boolean) => {
    if (photos.length === 0) return;
    if (
      photos.length > 1 &&
      !window.confirm(
        matchReference
          ? `Khớp ánh sáng và màu sắc của toàn bộ ${photos.length} ảnh theo ảnh hiện tại?`
          : `Tự động cân chỉnh ánh sáng và màu sắc cho toàn bộ ${photos.length} ảnh trong album?`
      )
    ) {
      return;
    }
    setAnalyzingBatch(matchReference ? 'match' : 'auto');
    try {
      const refPath = matchReference && activePhoto ? activePhoto.path : null;
      let startRes: { started: boolean; job_id: string; total: number } | null = null;
      try {
        startRes = await api.startAutoDevelopBatch({
          image_paths: photos.map((p) => p.path),
          mode: editStyle as AutoDevelopMode,
          scene_type: sceneType,
          custom_prefs: customPrefs,
          reference_path: refPath,
          quality_mode: deepSettings.qualityMode,
          deep_preset: deepSettings.deepPreset,
          max_candidates:
            deepSettings.qualityMode === 'deep' ? deepSettings.maxCandidates : undefined,
          refinement_rounds:
            deepSettings.qualityMode === 'deep' ? deepSettings.refinementRounds : undefined,
          max_inference_time: deepSettings.maxInferenceTime,
          early_stopping: deepSettings.earlyStopping,
          neural_scoring:
            deepSettings.qualityMode === 'quick' ? false : deepSettings.neuralScoring,
          preserve_original_if_worse: deepSettings.preserveOriginalIfWorse,
          max_concurrent_deep: deepSettings.maxConcurrentDeep,
        });
      } catch (startErr: any) {
        const msg = String(startErr?.message || startErr || '');
        if (msg.includes('Not Found') || msg.includes('404')) {
          let done = 0;
          for (const p of photos) {
            setOptProgress({
              stage: `Đang phân tích ảnh (${done + 1}/${photos.length}): ${p.name}`,
              percent: Math.round(((done + 0.5) / photos.length) * 100),
            });
            try {
              const report = await AutoDevelopEngine.run(
                api.originalUrl(p.path, 480),
                editStyle as AutoDevelopMode,
                {
                  imagePath: p.path,
                  sceneType,
                  referencePath: refPath,
                  qualityMode: deepSettings.qualityMode,
                  deepPreset: deepSettings.deepPreset,
                  customPrefs,
                }
              );
              applyAutoDevelopReport(p.id, report, 100);
              done++;
            } catch {
              // Tiếp tục xử lý các ảnh còn lại nếu 1 ảnh lỗi
            }
          }
          showToast(
            matchReference
              ? `Đã khớp sáng và màu theo ảnh mẫu cho ${done}/${photos.length} ảnh.`
              : `Đã tự động cân chỉnh cho ${done}/${photos.length} ảnh.`,
            'success'
          );
          return;
        }
        throw startErr;
      }

      const jobId = startRes.job_id;
      while (true) {
        await new Promise((r) => setTimeout(r, 1200));
        const st = await api.getAutoDevelopJob(jobId);
        if (
          st.status === 'done' ||
          st.status === 'completed' ||
          st.status === 'cancelled' ||
          st.status === 'failed'
        ) {
          if (Array.isArray(st.results)) {
            for (const rep of st.results) {
              const target = photos.find(
                (p) => p.path === rep.image_path || p.id === rep.image_path
              );
              if (target) applyAutoDevelopReport(target.id, rep, 100);
            }
          }
          showToast(
            st.status === 'cancelled'
              ? `Đã hủy tự động cân chỉnh (${st.completed}/${st.total} ảnh hoàn tất).`
              : matchReference
              ? `Đã khớp sáng và màu cho ${st.completed}/${st.total} ảnh (${st.elapsed_sec}s).`
              : `Hoàn tất tự động cân chỉnh ${st.completed}/${st.total} ảnh (${st.elapsed_sec}s).`,
            st.status === 'cancelled' ? 'warning' : 'success'
          );
          break;
        }
      }
    } catch (err: any) {
      showToast(`Lỗi cân chỉnh hàng loạt: ${err.message || err}`, 'error');
    } finally {
      setAnalyzingBatch(null);
      setOptProgress(null);
    }
  };

  const installedByCategory = (cat: 'face_parsing' | 'face_restore' | 'ai_denoise') =>
    aiModels.filter((m) => m.category === cat && m.installed);

  const activeByCategory = (cat: 'face_parsing' | 'face_restore' | 'ai_denoise') =>
    aiModels.find((m) => m.category === cat && m.selected && m.installed) ||
    aiModels.find((m) => m.category === cat && m.installed);

  const handleQuickSwitchModel = async (
    category: 'face_parsing' | 'face_restore' | 'ai_denoise',
    modelId: string
  ) => {
    try {
      const catalog = await api.selectAIModel(category, modelId);
      setAICatalog(catalog);
      const chosen = catalog.models.find((m) => m.id === modelId);
      if (chosen) showToast(`Đã chuyển sang ${chosen.name}`);
    } catch (err: any) {
      showToast(`Lỗi đổi model: ${err.message || err}`);
    }
  };

  const activeRestore = activeByCategory('face_restore');
  const activeParsing = activeByCategory('face_parsing');
  const activeDenoise = activeByCategory('ai_denoise');
  const parsingInstalled = installedByCategory('face_parsing');
  const restoreInstalled = installedByCategory('face_restore');
  const denoiseInstalled = installedByCategory('ai_denoise');

  return (
    <div
      ref={scrollAreaRef}
      className={`mg-panel-fade flex-1 overflow-y-auto p-3 space-y-3.5 ${
        disabled ? 'opacity-45 pointer-events-none' : ''
      }`}
    >
      {/* 1. Cân chỉnh ảnh tự động */}
      <section className="p-3 rounded-xl bg-[#11222B] border border-[#06B6D4]/30 space-y-2.5 shadow-sm">
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-0.5">
            <div className="text-xs font-bold text-[#F3F4F6] flex items-center gap-1.5">
              <WandSparkles className="w-3.5 h-3.5 text-[#06B6D4] shrink-0" />
              Tự động cân chỉnh ảnh
            </div>
            <p className="text-[10.5px] text-[#9CA3AF] leading-snug">
              Phân tích ảnh, cân chỉnh ánh sáng, cân bằng màu sắc và giữ màu da tự nhiên.
            </p>
          </div>
          {currentReport && (
            <span
              className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold shrink-0 ${
                currentReport.preservedOriginal
                  ? 'bg-[#1E2530] text-[#D1D5DB] border border-[#364152]'
                  : 'bg-emerald-600 text-white'
              }`}
            >
              {currentReport.preservedOriginal ? 'Giữ ảnh gốc' : 'Đã cân chỉnh'}
            </span>
          )}
        </div>

        {/* Mức xử lý */}
        <div className="space-y-1">
          <div className="text-[10px] font-semibold text-[#9CA3AF]">Mức xử lý</div>
          <div className="grid grid-cols-3 bg-[#0D1117] p-0.5 rounded-lg border border-[#262E3D] text-[10.5px] font-bold">
            {(
              [
                ['quick', 'Nhanh', 'Phân tích và cân chỉnh tức thì cho xem nhanh hoặc album lớn'],
                ['balanced', 'Cân bằng', 'Kết hợp đánh giá chất lượng và cân chỉnh ánh sáng, màu da hài hòa'],
                ['deep', 'Chuyên sâu', 'Thử nhiều phương án và tinh chỉnh nhiều bước để đạt chất lượng cao nhất'],
              ] as Array<[AutoDevelopQualityMode, string, string]>
            ).map(([qm, qLabel, qTip]) => (
              <button
                key={qm}
                disabled={analyzingSingle || analyzingBatch !== null}
                onClick={() => setDeepSettings((s) => ({ ...s, qualityMode: qm }))}
                title={qTip}
                className={`mg-btn py-1 rounded-md whitespace-nowrap ${
                  deepSettings.qualityMode === qm
                    ? 'bg-[#06B6D4] text-[#04232B] shadow-sm'
                    : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
                }`}
              >
                {qLabel}
              </button>
            ))}
          </div>
        </div>

        {/* Phong cách chỉnh */}
        <div className="space-y-1">
          <div className="text-[10px] font-semibold text-[#9CA3AF]">Phong cách chỉnh</div>
          <div className="grid grid-cols-3 gap-1">
            {(
              [
                ['natural', 'Tự nhiên', 'Cân chỉnh hài hòa, giữ đúng màu thực tế của bức ảnh'],
                ['bright_clear', 'Sáng rõ', 'Tăng độ trong trẻo, sáng khuôn mặt và rõ chi tiết'],
                ['warm', 'Ấm áp', 'Giữ và nhấn nhẹ sắc ấm dịu mắt cho ảnh trong nhà hoặc nắng chiều'],
                ['cinematic', 'Điện ảnh', 'Tăng chiều sâu tương phản và phân màu nhẹ theo phong cách phim'],
                ['preserve_original', 'Giữ màu gốc', 'Chỉ cân ánh sáng nhẹ nhàng, giữ nguyên màu sắc và không khí gốc'],
              ] as Array<[AutoDevelopStyle, string, string]>
            ).map(([sKey, sLabel, sTip]) => (
              <button
                key={sKey}
                disabled={analyzingSingle || analyzingBatch !== null}
                onClick={() => handleSelectEditStyle(sKey)}
                title={sTip}
                className={`py-1 px-1.5 rounded-md text-[10.5px] font-semibold transition-all border ${
                  editStyle === sKey
                    ? 'bg-[#06B6D4] text-[#04232B] border-[#06B6D4] shadow-sm'
                    : 'bg-[#0D1117] text-[#D1D5DB] border-[#262E3D] hover:bg-[#1E2530]'
                }`}
              >
                {sLabel}
              </button>
            ))}
          </div>
        </div>

        {/* Loại bối cảnh */}
        <div className="space-y-1">
          <label htmlFor="ai-scene-type-select" className="text-[10px] font-semibold text-[#9CA3AF] block">
            Loại bối cảnh
          </label>
          <select
            id="ai-scene-type-select"
            name="ai-scene-type-select"
            disabled={analyzingSingle || analyzingBatch !== null}
            value={sceneType}
            onChange={(e) => handleSelectSceneType(e.target.value as AutoDevelopSceneType)}
            className="w-full px-2 py-1.5 rounded-lg bg-[#0D1117] border border-[#262E3D] text-[11px] font-medium text-[#F3F4F6] focus:outline-none focus:border-[#06B6D4]"
            title="Để Tự động để hệ thống tự nhận diện, hoặc chọn đúng loại ảnh để cân chỉnh sát ý đồ chụp hơn"
          >
            <option value="auto">Tự động nhận diện bối cảnh</option>
            <option value="portrait">Chân dung</option>
            <option value="group_portrait">Chân dung nhóm</option>
            <option value="event">Sự kiện / Tiệc trong nhà</option>
            <option value="landscape">Phong cảnh</option>
            <option value="architecture">Kiến trúc</option>
            <option value="street">Đường phố</option>
            <option value="low_light">Thiếu sáng / Ban đêm</option>
          </select>
        </div>

        {/* Nút chạy 1 chạm + Gỡ lớp AI */}
        <div className="flex gap-1.5 pt-0.5">
          <button
            disabled={disabled || analyzingSingle || analyzingBatch !== null}
            onClick={() => runAndApplySinglePhoto(editStyle, sceneType)}
            className="mg-btn flex-1 py-2 px-3 rounded-lg bg-[#06B6D4] hover:bg-[#0891B2] text-[#04232B] text-[11.5px] font-bold flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-45"
            title="Tự động phân tích ảnh, cân chỉnh ánh sáng, cân bằng màu sắc và giữ màu da tự nhiên"
          >
            {analyzingSingle ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <WandSparkles className="w-3.5 h-3.5" />
            )}
            {currentReport ? 'Cân chỉnh lại ảnh này' : 'Tự động cân chỉnh ảnh này'}
          </button>
          {currentReport && activePhotoId && (
            <button
              onClick={() => removeAiAutoDevelop(activePhotoId)}
              className="px-2.5 py-2 rounded-lg bg-[#0D1117] hover:bg-red-500/15 border border-[#262E3D] hover:border-red-500/40 text-[#9CA3AF] hover:text-red-300 text-[11px] font-semibold transition-colors"
              title="Gỡ lớp cân chỉnh tự động, trả ảnh về trạng thái trước đó"
            >
              Gỡ
            </button>
          )}
        </div>

        {currentReport && activePhotoId && !currentReport.preservedOriginal && (
          <div className="p-2 rounded-lg bg-[#0D1117] border border-[#262E3D]">
            <SliderRow
              label="Mức độ áp dụng"
              tooltip="Điều chỉnh độ mạnh nhẹ của kết quả tự động cân chỉnh. Kéo giảm để giữ lại nhiều nét gốc hơn."
              value={currentAiIntensity}
              defaultValue={100}
              min={0}
              max={150}
              suffix="%"
              onChange={(v) => setAiIntensity(activePhotoId, v)}
              onReset={() => setAiIntensity(activePhotoId, 100)}
            />
          </div>
        )}

        {optProgress && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px] text-[#22D3EE] font-medium gap-1.5">
              <span className="truncate">{optProgress.stage}</span>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="tabular-nums">{optProgress.percent}%</span>
                {analyzingBatch !== null && autoDevelopProgress?.job_id && (
                  <button
                    onClick={() => api.cancelAutoDevelopJob(autoDevelopProgress.job_id)}
                    className="px-1.5 py-0.5 rounded bg-red-500/20 hover:bg-red-500/35 text-red-300 font-semibold"
                  >
                    Hủy
                  </button>
                )}
              </div>
            </div>
            <div className="h-1.5 rounded-full bg-[#0D1117] overflow-hidden">
              <div
                className="h-full bg-[#06B6D4] transition-all duration-150"
                style={{ width: `${optProgress.percent}%` }}
              />
            </div>
          </div>
        )}

        {/* Giải thích kết quả bằng tiếng Việt dễ hiểu */}
        {currentReport && (
          <div className="p-2.5 rounded-lg bg-[#0D1117] border border-[#262E3D] space-y-2 text-[10.5px]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-[#F3F4F6]">
                {currentReport.analysis.genreLabelVi}
              </span>
              <span className="text-[10px] text-[#9CA3AF] tabular-nums shrink-0">
                {Math.round(currentReport.elapsedMs)} ms
              </span>
            </div>

            {currentReport.analysis.sceneConfidence === 'low' && currentReport.analysis.sceneConfidenceNoteVi && (
              <div className="text-[10px] text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded px-2 py-1">
                {currentReport.analysis.sceneConfidenceNoteVi}
              </div>
            )}

            <p className="text-[#D1D5DB] leading-relaxed">
              {currentReport.explanation?.reasonVi || currentReport.analysis.summaryVi}
            </p>

            {currentReport.explanation?.changesVi && currentReport.explanation.changesVi.length > 0 && (
              <div className="space-y-1 pt-1 border-t border-[#262E3D]">
                <div className="text-[10px] font-semibold text-[#9CA3AF]">Đã thay đổi:</div>
                <ul className="list-disc pl-4 space-y-0.5 text-[#E5E7EB]">
                  {currentReport.explanation.changesVi.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            )}

            {currentReport.explanation?.affectedAreasVi && currentReport.explanation.affectedAreasVi.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-1">
                {currentReport.explanation.affectedAreasVi.map((area, i) => (
                  <span
                    key={i}
                    className="px-1.5 py-0.5 rounded bg-[#06B6D4]/15 border border-[#06B6D4]/30 text-[#22D3EE] text-[10px] font-medium"
                  >
                    {area}
                  </span>
                ))}
              </div>
            )}

            {currentReport.preservedOriginal && (
              <div className="text-[10px] text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded px-2 py-1">
                Ảnh gốc đã cân bằng tốt hoặc không cần can thiệp thêm — giữ nguyên ảnh gốc.
              </div>
            )}

            {((currentReport.fallbackWarnings && currentReport.fallbackWarnings.length > 0) ||
              (currentReport.explanation?.fallbackNotesVi && currentReport.explanation.fallbackNotesVi.length > 0)) && (
              <div className="text-[10px] text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded px-2 py-1 space-y-0.5">
                {(currentReport.explanation?.fallbackNotesVi || currentReport.fallbackWarnings || []).map((w, idx) => (
                  <div key={idx}>{w}</div>
                ))}
              </div>
            )}

            {currentReport.recommendedEnhancements.restormerDenoise && (
              <div className="text-[10px] text-amber-300 bg-amber-500/15 border border-amber-500/30 rounded px-2 py-1">
                Gợi ý: Ảnh có nhiễu hạt rõ — bạn có thể kéo thêm thanh <b>Khử nhiễu</b> bên dưới.
              </div>
            )}
          </div>
        )}

        {/* Cân chỉnh hàng loạt cả album */}
        <div className="pt-1.5 border-t border-[#262E3D] space-y-1.5">
          <button
            disabled={photos.length === 0 || analyzingBatch !== null}
            onClick={() => handleAnalyzeBatchAlbum(false)}
            className="w-full py-1.5 px-2.5 rounded-lg bg-[#0D1117] hover:bg-[#06B6D4]/15 border border-[#06B6D4]/35 text-[#22D3EE] text-[11px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-45"
            title="Tự động phân tích và cân chỉnh ánh sáng, màu sắc cho từng ảnh trong album"
          >
            {analyzingBatch === 'auto' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <WandSparkles className="w-3.5 h-3.5 text-[#06B6D4]" />
            )}
            Tự động cân chỉnh toàn bộ album ({photos.length} ảnh)
          </button>

          <button
            disabled={photos.length <= 1 || !activePhoto || analyzingBatch !== null}
            onClick={() => handleAnalyzeBatchAlbum(true)}
            className="w-full py-1.5 px-2.5 rounded-lg bg-[#0D1117] hover:bg-[#3B82F6]/15 border border-[#3B82F6]/35 text-[#93C5FD] text-[11px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-45"
            title="Dùng ánh sáng và cân bằng màu của ảnh hiện tại làm chuẩn để đồng bộ cho toàn bộ album"
          >
            {analyzingBatch === 'match' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Palette className="w-3.5 h-3.5 text-[#3B82F6]" />
            )}
            Khớp sáng và màu album theo ảnh này
          </button>
        </div>

        {/* Khu vực chẩn đoán kỹ thuật nâng cao (ẩn mặc định) */}
        <div className="pt-1 border-t border-[#262E3D]">
          <button
            type="button"
            aria-expanded={showAiDiagnostics}
            onClick={() => setShowAiDiagnostics((v) => !v)}
            className="w-full flex items-center justify-between text-[10.5px] font-semibold text-[#9CA3AF] hover:text-[#F3F4F6] py-0.5"
          >
            <span className="flex items-center gap-1.5">
              <Activity className="w-3 h-3 text-[#06B6D4]" />
              Chẩn đoán &amp; tùy chỉnh nâng cao
            </span>
            {showAiDiagnostics ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>

          {showAiDiagnostics && (
            <div className="mt-2 p-2.5 rounded-lg bg-[#0D1117] border border-[#262E3D] space-y-2 text-[10px]">
              {deepSettings.qualityMode === 'deep' && (
                <div className="space-y-1.5 pb-2 border-b border-[#262E3D]">
                  <div className="font-semibold text-[#D1D5DB]">Tùy chỉnh chế độ Chuyên sâu</div>
                  <select
                    id="deep-ai-preset-select"
                    name="deep-ai-preset-select"
                    value={deepSettings.deepPreset}
                    onChange={(e) =>
                      setDeepSettings((s) => ({
                        ...s,
                        deepPreset: e.target.value as DeepAIPresetId,
                      }))
                    }
                    className="w-full px-2 py-1 bg-[#161B22] border border-[#262E3D] rounded-md text-[10.5px] text-[#F3F4F6]"
                  >
                    {(Object.keys(DEEP_AI_PRESET_META) as DeepAIPresetId[]).map((pid) => (
                      <option key={pid} value={pid}>
                        {DEEP_AI_PRESET_META[pid].label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setShowDeepAdvanced((v) => !v)}
                    className="text-[10px] text-[#06B6D4] hover:underline font-medium"
                  >
                    {showDeepAdvanced ? 'Ẩn tham số tối ưu' : 'Hiện tham số tối ưu'}
                  </button>
                  {showDeepAdvanced && (
                    <div className="space-y-1.5 pt-1">
                      <SliderRow
                        label="Số phương án thử nghiệm"
                        value={deepSettings.maxCandidates}
                        min={4}
                        max={16}
                        onChange={(v) => setDeepSettings((s) => ({ ...s, maxCandidates: v }))}
                        onReset={() => setDeepSettings((s) => ({ ...s, maxCandidates: 10 }))}
                      />
                      <SliderRow
                        label="Số vòng tinh chỉnh"
                        value={deepSettings.refinementRounds}
                        min={0}
                        max={4}
                        onChange={(v) => setDeepSettings((s) => ({ ...s, refinementRounds: v }))}
                        onReset={() => setDeepSettings((s) => ({ ...s, refinementRounds: 2 }))}
                      />
                      <SliderRow
                        label="Giới hạn thời gian"
                        value={deepSettings.maxInferenceTime}
                        min={5}
                        max={60}
                        suffix="s"
                        onChange={(v) => setDeepSettings((s) => ({ ...s, maxInferenceTime: v }))}
                        onReset={() => setDeepSettings((s) => ({ ...s, maxInferenceTime: 25 }))}
                      />
                      <label htmlFor="deep-ai-neural-scoring" className="flex items-center gap-1.5 cursor-pointer text-[#D1D5DB]">
                        <input
                          id="deep-ai-neural-scoring"
                          name="deep-ai-neural-scoring"
                          type="checkbox"
                          checked={deepSettings.neuralScoring}
                          onChange={(e) =>
                            setDeepSettings((s) => ({ ...s, neuralScoring: e.target.checked }))
                          }
                          className="rounded accent-[#06B6D4]"
                        />
                        Bật đánh giá bằng mô hình AI
                      </label>
                      <label htmlFor="deep-ai-early-stopping" className="flex items-center gap-1.5 cursor-pointer text-[#D1D5DB]">
                        <input
                          id="deep-ai-early-stopping"
                          name="deep-ai-early-stopping"
                          type="checkbox"
                          checked={deepSettings.earlyStopping}
                          onChange={(e) =>
                            setDeepSettings((s) => ({ ...s, earlyStopping: e.target.checked }))
                          }
                          className="rounded accent-[#06B6D4]"
                        />
                        Dừng sớm khi kết quả đã hội tụ
                      </label>
                      <label htmlFor="deep-ai-preserve-original" className="flex items-center gap-1.5 cursor-pointer text-[#D1D5DB]">
                        <input
                          id="deep-ai-preserve-original"
                          name="deep-ai-preserve-original"
                          type="checkbox"
                          checked={deepSettings.preserveOriginalIfWorse}
                          onChange={(e) =>
                            setDeepSettings((s) => ({
                              ...s,
                              preserveOriginalIfWorse: e.target.checked,
                            }))
                          }
                          className="rounded accent-[#06B6D4]"
                        />
                        Giữ ảnh gốc nếu kết quả không tốt hơn
                      </label>
                    </div>
                  )}
                </div>
              )}

              {currentReport ? (
                <div className="space-y-1.5 text-[#9CA3AF]">
                  <div className="font-semibold text-[#D1D5DB]">Thông tin chẩn đoán lần chạy gần nhất</div>
                  <div>
                    Chế độ: <b className="text-[#F3F4F6]">{currentReport.qualityMode || 'balanced'}</b> ·{' '}
                    {currentReport.candidatesTested} phương án · {currentReport.refinementRounds ?? 0} vòng ·{' '}
                    {currentReport.inferenceCount ?? 0} lượt suy luận
                  </div>
                  <div>
                    Trạng thái xử lý: <span className="text-[#D1D5DB]">{currentReport.modelAvailability.activeRuntimeLabel}</span>
                  </div>
                  {currentReport.providersUsed && Object.keys(currentReport.providersUsed).length > 0 && (
                    <div className="space-y-0.5">
                      <div className="text-[#D1D5DB] font-medium">Mô hình &amp; nhà cung cấp thực tế:</div>
                      {Object.entries(currentReport.providersUsed).map(([modelName, prov]) => (
                        <div key={modelName} className="flex items-center justify-between gap-2 font-mono text-[9.5px]">
                          <span className="truncate">{modelName}</span>
                          <span className={prov.includes('CPU') ? 'text-amber-300' : 'text-emerald-400'}>
                            {prov}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  {currentReport.stageTimingsMs && (
                    <div className="text-[9.5px]">
                      Thời gian các bước: Phân tích {currentReport.stageTimingsMs.understanding_ms ?? 0}ms · Đánh giá {currentReport.stageTimingsMs.perceptual_evaluation_ms ?? 0}ms · Tinh chỉnh {currentReport.stageTimingsMs.refinement_ms ?? 0}ms
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-[#9CA3AF]">
                  Chạy <b>Tự động cân chỉnh ảnh này</b> để xem mô hình AI thực tế, nhà cung cấp thực thi và thời gian từng bước.
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* 2. Nhận diện khuôn mặt */}
      <section className="p-3 rounded-xl bg-[#162120] border border-emerald-500/25 space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-0.5">
            <div className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
              <ScanFace className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              Nhận diện khuôn mặt &amp; Giữ nét gốc
            </div>
            <p className="text-[10.5px] text-[#9CA3AF] leading-snug">
              Giữ nguyên đường nét mắt, mũi, miệng và các đặc điểm tự nhiên trên gương mặt.
            </p>
          </div>
          <input
            id="preserve-identity-toggle"
            name="preserve-identity-toggle"
            type="checkbox"
            checked={edit.beauty.preserve_identity !== false}
            onChange={(e) => {
              const locked = e.target.checked;
              updateActiveBeauty({ preserve_identity: locked });
              updateActiveEnhance({ preserve_identity: locked });
            }}
            className="rounded accent-emerald-500 cursor-pointer mt-1"
            title="Giữ nguyên cấu trúc khuôn mặt gốc khi làm đẹp hoặc phục hồi chi tiết"
          />
        </div>

        <div className="pt-2 border-t border-emerald-500/20 space-y-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-bold text-emerald-300 flex items-center gap-1">
              <Users className="w-3.5 h-3.5 text-emerald-400" />
              Khuôn mặt đã chọn ({detectedFaces.filter((f) => f.selected !== false).length}/
              {detectedFaces.length})
            </span>
            {detectedFaces.length > 0 && (
              <button
                onClick={() => {
                  setShowFaceBoxes(true);
                  selectAllDetectedFaces();
                }}
                className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[10.5px] font-semibold"
              >
                Chọn tất cả
              </button>
            )}
          </div>

          {detectedFaces.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {detectedFaces.map((f, idx) => {
                const isSel = f.selected !== false;
                return (
                  <button
                    key={idx}
                    onClick={() => {
                      setShowFaceBoxes(true);
                      toggleFaceSelected(f);
                    }}
                    onDoubleClick={() => selectOnlyFace(f)}
                    title="Bấm: Bật hoặc tắt khuôn mặt này • Nhấp đúp: Chỉ chỉnh riêng khuôn mặt này"
                    className={`px-2 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 border ${
                      isSel
                        ? 'bg-[#3B82F6] text-white border-[#3B82F6]'
                        : 'bg-[#0D1117] text-[#9CA3AF] border-[#262E3D]'
                    }`}
                  >
                    {isSel && <Check className="w-3 h-3" />}
                    Mặt #{idx + 1}
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex gap-1.5 pt-0.5">
            <button
              onClick={() => setManualFaceMode(!manualFaceMode)}
              className={`flex-1 py-1.5 px-2.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1.5 ${
                manualFaceMode
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-[#0D1117] border border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/15'
              }`}
              title="Kéo chuột khoanh thêm khuôn mặt nếu nhận diện tự động chưa thấy"
            >
              <PlusSquare className="w-3.5 h-3.5" />
              {manualFaceMode ? 'Xong khoanh mặt' : 'Khoanh mặt thủ công'}
            </button>
            {((edit.beauty.manual_faces?.length || 0) > 0 ||
              (edit.beauty.excluded_faces?.length || 0) > 0 ||
              (edit.beauty.unselected_faces?.length || 0) > 0) && (
              <button
                onClick={resetManualFaces}
                className="px-2.5 py-1.5 rounded-lg bg-[#0D1117] border border-[#262E3D] text-[11px] text-[#9CA3AF] hover:text-red-400"
              >
                Đặt lại
              </button>
            )}
          </div>

          <button
            type="button"
            aria-expanded={showFaceAdvanced}
            onClick={() => setShowFaceAdvanced((v) => !v)}
            className="w-full flex items-center justify-between text-[10px] font-medium text-[#9CA3AF] hover:text-[#F3F4F6] pt-1"
          >
            <span>Tùy chỉnh nhận diện nâng cao</span>
            {showFaceAdvanced ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          </button>

          {showFaceAdvanced && (
            <div className="space-y-2 pt-1">
              <select
                id="face-detector-select"
                name="face-detector-select"
                value={edit.beauty.detector_mode || 'ensemble_sota'}
                onChange={(e) => {
                  setShowFaceBoxes(true);
                  updateActiveBeauty({ detector_mode: e.target.value as FaceDetectorMode });
                }}
                className="w-full px-2 py-1.5 rounded-lg bg-[#0D1117] border border-[#262E3D] text-[11px] font-medium text-[#F3F4F6]"
              >
                <option value="ensemble_sota">Chính xác cao (kết hợp hai bộ nhận diện)</option>
                <option value="retinaface_hd">Ảnh tập thể đông người (quét độ phân giải cao)</option>
                <option value="retinaface_10g">Góc nghiêng / chân dung chuẩn</option>
                <option value="yoloface_8n">Chế độ nhanh</option>
              </select>

              <SliderRow
                label="Độ nhạy nhận diện khuôn mặt"
                tooltip="Giảm xuống nếu hệ thống bỏ sót khuôn mặt ở xa; tăng lên nếu nhận nhầm nền phía sau."
                value={edit.beauty.face_confidence ?? 60}
                min={35}
                max={88}
                suffix="%"
                onChange={(v) => {
                  setShowFaceBoxes(true);
                  updateActiveBeauty({ face_confidence: v });
                }}
                onReset={() => updateActiveBeauty({ face_confidence: 60 })}
              />
            </div>
          )}
        </div>
      </section>

      {/* 3. Làm đẹp chân dung */}
      <section className="space-y-2.5 bg-[#1E2530]/60 p-3 rounded-xl border border-[#262E3D]">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold text-[#F3F4F6] flex items-center gap-1.5">
            <UserCheck className="w-3.5 h-3.5 text-rose-400" />
            Làm đẹp chân dung
          </h3>
          <input
            id="portrait-beauty-toggle"
            name="portrait-beauty-toggle"
            type="checkbox"
            checked={edit.beauty.enabled}
            onChange={(e) => {
              const on = e.target.checked;
              updateActiveBeauty({
                enabled: on,
                skin_smooth: on && edit.beauty.skin_smooth === 0 ? 45 : edit.beauty.skin_smooth,
                skin_brighten: on && edit.beauty.skin_brighten === 0 ? 25 : edit.beauty.skin_brighten,
              });
            }}
            className="rounded accent-[#3B82F6] cursor-pointer"
          />
        </div>

        <SliderRow label="Làm mịn da giữ chi tiết" tooltip="Làm đều bề mặt da nhưng vẫn giữ lỗ chân lông và nét tự nhiên. Dùng mức 30–55 cho ảnh chân dung." value={edit.beauty.skin_smooth} min={0} max={100} onChange={(v) => updateActiveBeauty({ enabled: true, skin_smooth: v })} onReset={() => updateActiveBeauty({ skin_smooth: 0 })} />
        <SliderRow label="Làm sáng da tự nhiên" tooltip="Nâng nhẹ độ sáng và sắc hồng cho vùng da mặt. Dùng khi da hơi sạm hoặc thiếu ánh sáng." value={edit.beauty.skin_brighten} min={0} max={100} onChange={(v) => updateActiveBeauty({ enabled: true, skin_brighten: v })} onReset={() => updateActiveBeauty({ skin_brighten: 0 })} />
        <SliderRow label="Xóa mụn &amp; khuyết điểm" tooltip="Làm mờ các nốt mụn nhỏ và vết thâm trên da mặt mà không làm mờ mắt hoặc tóc." value={edit.beauty.blemish_remove} min={0} max={100} onChange={(v) => updateActiveBeauty({ enabled: true, blemish_remove: v })} onReset={() => updateActiveBeauty({ blemish_remove: 0 })} />
        <SliderRow label="Giảm quầng thâm mắt" tooltip="Làm sáng nhẹ vùng dưới mắt giúp gương mặt tươi tỉnh hơn." value={edit.beauty.dark_circle_remove} min={0} max={100} onChange={(v) => updateActiveBeauty({ enabled: true, dark_circle_remove: v })} onReset={() => updateActiveBeauty({ dark_circle_remove: 0 })} />
        <SliderRow label="Sáng mắt &amp; trắng răng" tooltip="Tăng độ trong cho mắt và khử nhẹ sắc vàng trên răng." value={edit.beauty.eye_teeth_brighten} min={0} max={100} onChange={(v) => updateActiveBeauty({ enabled: true, eye_teeth_brighten: v })} onReset={() => updateActiveBeauty({ eye_teeth_brighten: 0 })} />
        <SliderRow label="Sắc môi tự nhiên" tooltip="Thêm sắc hồng nhẹ cho môi để gương mặt có sức sống hơn." value={edit.beauty.lip_tint} min={0} max={100} onChange={(v) => updateActiveBeauty({ enabled: true, lip_tint: v })} onReset={() => updateActiveBeauty({ lip_tint: 0 })} />
      </section>

      {/* 4. Phục hồi khuôn mặt & Khử nhiễu */}
      <section className="space-y-2.5 bg-[#1E2530]/60 p-3 rounded-xl border border-[#262E3D]">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold text-[#F3F4F6] flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#06B6D4]" />
            Phục hồi khuôn mặt &amp; Khử nhiễu
          </h3>
          <button
            onClick={() => setSettingsModalOpen(true)}
            className="text-[10.5px] text-[#60A5FA] hover:underline flex items-center gap-0.5 font-medium"
            title="Mở phần quản lý mô hình AI trong Cài đặt"
          >
            <Settings2 className="w-3 h-3" />
            Mô hình AI
          </button>
        </div>

        <SliderRow label="Phục hồi khuôn mặt" tooltip="Làm rõ lại chi tiết khuôn mặt bị mờ nhẹ hoặc thiếu nét. Kéo vừa phải (30–60%) để giữ vẻ tự nhiên." value={edit.enhance.face_restore} min={0} max={100} suffix="%" onChange={(v) => updateActiveEnhance({ face_restore: v })} onReset={() => updateActiveEnhance({ face_restore: 0 })} />

        {activeRestore?.id === 'codeformer' && (
          <SliderRow label="Mức giữ nét mặt gốc" tooltip="Giá trị càng cao thì khuôn mặt càng bám sát ảnh gốc, ít can thiệp lại chi tiết." value={edit.enhance.face_restore_fidelity} min={0} max={100} suffix="%" onChange={(v) => updateActiveEnhance({ face_restore_fidelity: v })} onReset={() => updateActiveEnhance({ face_restore_fidelity: 65 })} />
        )}

        <SliderRow label="Khử nhiễu" tooltip="Làm sạch hạt nhiễu khi chụp thiếu sáng hoặc ISO cao mà vẫn giữ lại chi tiết chính." value={edit.enhance.denoise} min={0} max={100} suffix="%" onChange={(v) => updateActiveEnhance({ denoise: v })} onReset={() => updateActiveEnhance({ denoise: 0 })} />
        <SliderRow label="Tăng độ nét thông minh" tooltip="Làm rõ chi tiết tổng thể sau khi khử nhiễu mà không tạo viền gắt." value={edit.enhance.sharpen} min={0} max={100} suffix="%" onChange={(v) => updateActiveEnhance({ sharpen: v })} onReset={() => updateActiveEnhance({ sharpen: 0 })} />

        {showAiDiagnostics && (parsingInstalled.length > 0 || restoreInstalled.length > 0 || denoiseInstalled.length > 0) && (
          <div className="pt-2 border-t border-[#262E3D] space-y-1.5">
            <div className="text-[10px] font-semibold text-[#9CA3AF]">Chọn mô hình nâng cao</div>
            {parsingInstalled.length > 0 && (
              <select
                id="face-parsing-model-select"
                name="face-parsing-model-select"
                value={activeParsing?.id || ''}
                onChange={(e) => handleQuickSwitchModel('face_parsing', e.target.value)}
                className="w-full px-2 py-1 rounded-md bg-[#0D1117] border border-[#262E3D] text-[#E5E7EB] text-[10.5px]"
              >
                {parsingInstalled.map((m) => (
                  <option key={m.id} value={m.id}>
                    Tách da: {m.name}
                  </option>
                ))}
              </select>
            )}
            {restoreInstalled.length > 0 && (
              <select
                id="face-restore-model-select"
                name="face-restore-model-select"
                value={activeRestore?.id || ''}
                onChange={(e) => handleQuickSwitchModel('face_restore', e.target.value)}
                className="w-full px-2 py-1 rounded-md bg-[#0D1117] border border-[#262E3D] text-[#E5E7EB] text-[10.5px]"
              >
                {restoreInstalled.map((m) => (
                  <option key={m.id} value={m.id}>
                    Phục hồi mặt: {m.name}
                  </option>
                ))}
              </select>
            )}
            {denoiseInstalled.length > 0 && (
              <select
                id="ai-denoise-model-select"
                name="ai-denoise-model-select"
                value={activeDenoise?.id || ''}
                onChange={(e) => handleQuickSwitchModel('ai_denoise', e.target.value)}
                className="w-full px-2 py-1 rounded-md bg-[#0D1117] border border-[#262E3D] text-[#E5E7EB] text-[10.5px]"
              >
                {denoiseInstalled.map((m) => (
                  <option key={m.id} value={m.id}>
                    Khử nhiễu: {m.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
