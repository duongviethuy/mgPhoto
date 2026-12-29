/**
 * Lớp phủ khung nhận diện & chọn khuôn mặt (`ViewportFaceOverlay`).
 * Hỗ trợ:
 *  - Bấm chọn / bỏ chọn từng khuôn mặt cần làm đẹp
 *  - Nhấp đúp để chỉ chỉnh riêng 1 khuôn mặt
 *  - Xóa khung nhận diện thừa hoặc khung thủ công
 *  - Hiển thị khung nét đứt tạm khi người dùng đang khoanh mặt thủ công
 */
import React from 'react';
import { Check, X } from 'lucide-react';
import { FaceBox } from '../../types';

interface ViewportFaceOverlayProps {
  visible: boolean;
  manualFaceMode: boolean;
  detectedFaces: FaceBox[];
  draftFace: FaceBox | null;
  onToggleFaceSelected: (face: FaceBox) => void;
  onSelectOnlyFace: (face: FaceBox) => void;
  onRemoveOrExcludeFace: (face: FaceBox) => void;
}

export const ViewportFaceOverlay: React.FC<ViewportFaceOverlayProps> = ({
  visible,
  manualFaceMode,
  detectedFaces,
  draftFace,
  onToggleFaceSelected,
  onSelectOnlyFace,
  onRemoveOrExcludeFace,
}) => (
  <>
    {visible &&
      detectedFaces.map((f, idx) => {
        const isSel = f.selected !== false;
        return (
          <div
            key={idx}
            onMouseDown={(e) => {
              if (!manualFaceMode) e.stopPropagation();
            }}
            onClick={(e) => {
              if (manualFaceMode) return;
              e.stopPropagation();
              onToggleFaceSelected(f);
            }}
            onDoubleClick={(e) => {
              if (manualFaceMode) return;
              e.stopPropagation();
              onSelectOnlyFace(f);
            }}
            style={{
              left: `${f.x * 100}%`,
              top: `${f.y * 100}%`,
              width: `${f.w * 100}%`,
              height: `${f.h * 100}%`,
            }}
            title="Bấm vào khung: Chọn / Bỏ chọn chỉnh sửa mặt này • Nhấp đúp: Chỉ sửa mặt này"
            className={`absolute rounded-lg transition-all ${
              manualFaceMode ? 'pointer-events-none' : 'pointer-events-auto cursor-pointer'
            } ${
              !isSel
                ? 'border-2 border-dashed border-gray-300/90 bg-black/15 opacity-75 hover:opacity-100'
                : f.is_manual
                ? 'border-2 border-emerald-500 shadow-[0_0_0_1px_rgba(255,255,255,0.85)] hover:bg-emerald-500/10'
                : 'border-2 border-[#2563EB] shadow-[0_0_0_1px_rgba(255,255,255,0.85)] hover:bg-[#2563EB]/10'
            }`}
          >
            <div
              className={`absolute -top-5 left-0 px-1.5 py-0.5 rounded text-white text-[10px] font-semibold whitespace-nowrap flex items-center gap-1 shadow-sm ${
                !isSel
                  ? 'bg-gray-600/90'
                  : f.is_manual
                  ? 'bg-emerald-600'
                  : 'bg-[#2563EB]'
              }`}
            >
              {isSel && <Check className="w-2.5 h-2.5" />}
              <span>
                {!isSel
                  ? `Mặt #${idx + 1} (Bỏ qua)`
                  : f.is_manual
                  ? `Thủ công #${idx + 1}`
                  : `Mặt #${idx + 1}${
                      f.confidence ? ` • ${Math.round(f.confidence * 100)}%` : ''
                    }`}
              </span>
              <button
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onRemoveOrExcludeFace(f);
                }}
                className="pointer-events-auto hover:bg-black/30 rounded p-0.5 ml-0.5"
                title="Xóa hẳn khung này"
              >
                <X className="w-2.5 h-2.5" />
              </button>
            </div>
          </div>
        );
      })}

    {draftFace && (
      <div
        style={{
          left: `${draftFace.x * 100}%`,
          top: `${draftFace.y * 100}%`,
          width: `${draftFace.w * 100}%`,
          height: `${draftFace.h * 100}%`,
        }}
        className="absolute border-2 border-dashed border-emerald-400 bg-emerald-400/15 rounded-lg pointer-events-none"
      />
    )}
  </>
);
