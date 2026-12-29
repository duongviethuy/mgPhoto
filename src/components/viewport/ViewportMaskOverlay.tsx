/**
 * Lớp phủ tương tác Mặt nạ cục bộ (`ViewportMaskOverlay`).
 *
 * NOTE (Đồ họa chính xác pixel):
 * - Sử dụng `viewBox="0 0 W H"` theo đúng kích thước pixel hiển thị thực tế của stage
 *   thay vì `0..100` để các đường viền mỏng (1.25px) luôn sắc nét và các chấm tay cầm
 *   luôn tròn đều 1:1 (không bị méo dẹt trên ảnh ngang/dọc).
 * - Lớp phủ này chỉ phục vụ hiển thị thao tác, tuyệt đối không bao giờ in vào ảnh xuất.
 */
import React from 'react';
import { LocalMask, MaskGeometry } from '../../types';

export type MaskDragKind =
  | 'create'
  | 'move'
  | 'resize-e'
  | 'resize-w'
  | 'resize-n'
  | 'resize-s'
  | 'rotate'
  | 'linear-start'
  | 'linear-end';

interface ViewportMaskOverlayProps {
  stageDisplayW: number;
  stageDisplayH: number;
  draftMask: { type: LocalMask['type']; geometry: MaskGeometry } | null;
  selectedMask: LocalMask | null;
  onStartHandleDrag: (e: React.PointerEvent, kind: MaskDragKind, mask: LocalMask) => void;
}

export const ViewportMaskOverlay: React.FC<ViewportMaskOverlayProps> = ({
  stageDisplayW,
  stageDisplayH,
  draftMask,
  selectedMask,
  onStartHandleDrag,
}) => {
  if (!draftMask && (!selectedMask || !selectedMask.show_overlay)) return null;

  const activeObj = draftMask
    ? { id: 'draft', type: draftMask.type, geometry: draftMask.geometry, feather: 50, isDraft: true }
    : {
        id: selectedMask!.id,
        type: selectedMask!.type,
        geometry: selectedMask!.geometry,
        feather: selectedMask!.feather,
        isDraft: false,
      };

  const g = activeObj.geometry;
  const W = stageDisplayW;
  const H = stageDisplayH;
  const cx = g.cx * W;
  const cy = g.cy * H;
  const rx = g.rx * W;
  const ry = g.ry * H;
  const x1 = g.x1 * W;
  const y1 = g.y1 * H;
  const x2 = g.x2 * W;
  const y2 = g.y2 * H;
  const fFrac = Math.max(0.05, 1 - (activeObj.feather / 100) * 0.85);
  const handleR = 4.5;
  const centerR = 5;

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width={W}
      height={H}
      className="absolute inset-0 w-full h-full pointer-events-none z-20 overflow-visible"
    >
      <defs>
        <filter id="mg-mask-handle-shadow" x="-50%" y="-50%" width="200%" height="200%">
          <feDropShadow dx="0" dy="1" stdDeviation="1.2" floodColor="#000000" floodOpacity="0.55" />
        </filter>
      </defs>

      {activeObj.type === 'linear' ? (
        <>
          <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="rgba(0,0,0,0.45)" strokeWidth="2.5" />
          <line
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke="#06B6D4"
            strokeWidth="1.25"
            strokeDasharray="5 4"
          />
          <circle
            cx={x1}
            cy={y1}
            r={centerR}
            fill="#06B6D4"
            stroke="#FFFFFF"
            strokeWidth="1.5"
            filter="url(#mg-mask-handle-shadow)"
            className={activeObj.isDraft ? '' : 'pointer-events-auto cursor-move'}
            onPointerDown={(e) =>
              !activeObj.isDraft && selectedMask && onStartHandleDrag(e, 'linear-start', selectedMask)
            }
          />
          <circle
            cx={x2}
            cy={y2}
            r={centerR}
            fill="#3B82F6"
            stroke="#FFFFFF"
            strokeWidth="1.5"
            filter="url(#mg-mask-handle-shadow)"
            className={activeObj.isDraft ? '' : 'pointer-events-auto cursor-move'}
            onPointerDown={(e) =>
              !activeObj.isDraft && selectedMask && onStartHandleDrag(e, 'linear-end', selectedMask)
            }
          />
        </>
      ) : (
        <g transform={`rotate(${g.rotation || 0} ${cx} ${cy})`}>
          {activeObj.type === 'radial' ? (
            <>
              <ellipse
                cx={cx}
                cy={cy}
                rx={rx}
                ry={ry}
                fill="rgba(6, 182, 212, 0.08)"
                stroke="rgba(0, 0, 0, 0.4)"
                strokeWidth="2.5"
                className={activeObj.isDraft ? '' : 'pointer-events-auto cursor-move'}
                onPointerDown={(e) =>
                  !activeObj.isDraft && selectedMask && onStartHandleDrag(e, 'move', selectedMask)
                }
              />
              <ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill="none" stroke="#3B82F6" strokeWidth="1.25" />
              <ellipse
                cx={cx}
                cy={cy}
                rx={rx * fFrac}
                ry={ry * fFrac}
                fill="none"
                stroke="rgba(6, 182, 212, 0.8)"
                strokeWidth="1"
                strokeDasharray="4 4"
              />
            </>
          ) : (
            <>
              <rect
                x={cx - rx}
                y={cy - ry}
                width={rx * 2}
                height={ry * 2}
                fill="rgba(6, 182, 212, 0.08)"
                stroke="rgba(0, 0, 0, 0.4)"
                strokeWidth="2.5"
                className={activeObj.isDraft ? '' : 'pointer-events-auto cursor-move'}
                onPointerDown={(e) =>
                  !activeObj.isDraft && selectedMask && onStartHandleDrag(e, 'move', selectedMask)
                }
              />
              <rect
                x={cx - rx}
                y={cy - ry}
                width={rx * 2}
                height={ry * 2}
                fill="none"
                stroke="#3B82F6"
                strokeWidth="1.25"
              />
              <rect
                x={cx - rx * fFrac}
                y={cy - ry * fFrac}
                width={rx * 2 * fFrac}
                height={ry * 2 * fFrac}
                fill="none"
                stroke="rgba(6, 182, 212, 0.8)"
                strokeWidth="1"
                strokeDasharray="4 4"
              />
            </>
          )}

          {/* Tay cầm tâm, 4 cạnh co giãn và tay xoay tròn đều 1:1 */}
          {!activeObj.isDraft && selectedMask && (
            <g filter="url(#mg-mask-handle-shadow)">
              <circle
                cx={cx}
                cy={cy}
                r={centerR}
                fill="#3B82F6"
                stroke="#FFFFFF"
                strokeWidth="1.5"
                className="pointer-events-auto cursor-move"
                onPointerDown={(e) => onStartHandleDrag(e, 'move', selectedMask)}
              />
              <circle
                cx={cx + rx}
                cy={cy}
                r={handleR}
                fill="#FFFFFF"
                stroke="#3B82F6"
                strokeWidth="1.5"
                className="pointer-events-auto cursor-ew-resize"
                onPointerDown={(e) => onStartHandleDrag(e, 'resize-e', selectedMask)}
              />
              <circle
                cx={cx - rx}
                cy={cy}
                r={handleR}
                fill="#FFFFFF"
                stroke="#3B82F6"
                strokeWidth="1.5"
                className="pointer-events-auto cursor-ew-resize"
                onPointerDown={(e) => onStartHandleDrag(e, 'resize-w', selectedMask)}
              />
              <circle
                cx={cx}
                cy={cy - ry}
                r={handleR}
                fill="#FFFFFF"
                stroke="#3B82F6"
                strokeWidth="1.5"
                className="pointer-events-auto cursor-ns-resize"
                onPointerDown={(e) => onStartHandleDrag(e, 'resize-n', selectedMask)}
              />
              <circle
                cx={cx}
                cy={cy + ry}
                r={handleR}
                fill="#FFFFFF"
                stroke="#3B82F6"
                strokeWidth="1.5"
                className="pointer-events-auto cursor-ns-resize"
                onPointerDown={(e) => onStartHandleDrag(e, 'resize-s', selectedMask)}
              />
              <line
                x1={cx}
                y1={cy - ry - handleR}
                x2={cx}
                y2={cy - ry - 18}
                stroke="#06B6D4"
                strokeWidth="1.25"
              />
              <circle
                cx={cx}
                cy={cy - ry - 22}
                r={handleR}
                fill="#06B6D4"
                stroke="#FFFFFF"
                strokeWidth="1.5"
                className="pointer-events-auto cursor-grab"
                onPointerDown={(e) => onStartHandleDrag(e, 'rotate', selectedMask)}
              />
            </g>
          )}
        </g>
      )}
    </svg>
  );
};
