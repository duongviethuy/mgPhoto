import React, { useMemo, useRef, useState } from 'react';
import { evalMonotonePchipLUT } from '../engine/colorScience';

export type CurveChannelKey = 'tone_curve_rgb' | 'tone_curve_red' | 'tone_curve_green' | 'tone_curve_blue';

interface ToneCurveEditorProps {
  points: Array<[number, number]>;
  channel: CurveChannelKey;
  onChange: (points: Array<[number, number]>) => void;
}

const CHANNEL_ACCENT: Record<CurveChannelKey, string> = {
  tone_curve_rgb: '#F3F4F6',
  tone_curve_red: '#EF4444',
  tone_curve_green: '#10B981',
  tone_curve_blue: '#3B82F6',
};

export const TONE_CURVE_PRESETS: Array<{
  id: 'linear' | 'medium_contrast' | 'strong_contrast';
  label: string;
  points: Array<[number, number]>;
}> = [
  { id: 'linear', label: 'Tuyến tính', points: [] },
  {
    id: 'medium_contrast',
    label: 'Tương phản vừa',
    points: [
      [0, 0],
      [64, 52],
      [192, 204],
      [255, 255],
    ],
  },
  {
    id: 'strong_contrast',
    label: 'Tương phản mạnh',
    points: [
      [0, 0],
      [64, 42],
      [128, 128],
      [192, 214],
      [255, 255],
    ],
  },
];

function normalizeControlPoints(pts: Array<[number, number]>): Array<[number, number]> {
  if (!pts || pts.length === 0) {
    return [
      [0, 0],
      [255, 255],
    ];
  }
  const sorted = pts
    .map(([x, y]): [number, number] => [
      Math.max(0, Math.min(255, Math.round(x))),
      Math.max(0, Math.min(255, Math.round(y))),
    ])
    .sort((a, b) => a[0] - b[0]);

  const dedup: Array<[number, number]> = [];
  for (const [x, y] of sorted) {
    if (dedup.length === 0 || x > dedup[dedup.length - 1][0]) {
      dedup.push([x, y]);
    } else {
      dedup[dedup.length - 1][1] = y;
    }
  }
  if (dedup[0][0] > 0) dedup.unshift([0, 0]);
  if (dedup[dedup.length - 1][0] < 255) dedup.push([255, 255]);
  return dedup;
}

export const ToneCurveEditor: React.FC<ToneCurveEditorProps> = ({ points, channel, onChange }) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);

  const ctrlPts = useMemo(() => normalizeControlPoints(points), [points]);
  const curveLut = useMemo(() => evalMonotonePchipLUT(ctrlPts, 128), [ctrlPts]);

  const svgPath = useMemo(() => {
    if (!curveLut) return 'M 0 255 L 255 0';
    const cmds: string[] = [];
    for (let i = 0; i < curveLut.length; i++) {
      const x = (i / (curveLut.length - 1)) * 255;
      const y = 255 - curveLut[i] * 255;
      cmds.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`);
    }
    return cmds.join(' ');
  }, [curveLut]);

  const clientToCurveXY = (clientX: number, clientY: number): [number, number] => {
    const el = svgRef.current;
    if (!el) return [128, 128];
    const rect = el.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(rect.width, 1)));
    const ny = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / Math.max(rect.height, 1)));
    return [Math.round(nx * 255), Math.round(ny * 255)];
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const [cx, cy] = clientToCurveXY(e.clientX, e.clientY);
    // Hit test existing control points within 12 units
    let hit = -1;
    let bestD = 16;
    ctrlPts.forEach(([px, py], idx) => {
      const d = Math.hypot(px - cx, py - cy);
      if (d < bestD) {
        bestD = d;
        hit = idx;
      }
    });

    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    if (hit >= 0) {
      setDragIdx(hit);
      return;
    }

    if (ctrlPts.length >= 14) return;
    const next = [...ctrlPts, [cx, cy] as [number, number]].sort((a, b) => a[0] - b[0]);
    const insertedIdx = next.findIndex(([px, py]) => px === cx && py === cy);
    onChange(next);
    setDragIdx(insertedIdx >= 0 ? insertedIdx : null);
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragIdx === null) return;
    const [cx, cy] = clientToCurveXY(e.clientX, e.clientY);
    const next = ctrlPts.map(([px, py]) => [px, py] as [number, number]);
    if (dragIdx === 0) {
      next[0] = [0, cy];
    } else if (dragIdx === next.length - 1) {
      next[next.length - 1] = [255, cy];
    } else {
      const minX = next[dragIdx - 1][0] + 4;
      const maxX = next[dragIdx + 1][0] - 4;
      next[dragIdx] = [Math.max(minX, Math.min(maxX, cx)), cy];
    }
    onChange(next);
  };

  const handleSvgPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if ((e.currentTarget as Element).hasPointerCapture?.(e.pointerId)) {
      (e.currentTarget as Element).releasePointerCapture(e.pointerId);
    }
    setDragIdx(null);
  };

  const handlePointDoubleClick = (idx: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (idx <= 0 || idx >= ctrlPts.length - 1) {
      const next = ctrlPts.map(([px, py], i): [number, number] =>
        i === idx ? [i === 0 ? 0 : 255, i === 0 ? 0 : 255] : [px, py]
      );
      onChange(next);
      return;
    }
    const filtered = ctrlPts.filter((_, i) => i !== idx);
    const isIdentity =
      filtered.length === 2 &&
      filtered[0][0] === 0 &&
      filtered[0][1] === 0 &&
      filtered[1][0] === 255 &&
      filtered[1][1] === 255;
    onChange(isIdentity ? [] : filtered);
  };

  const strokeColor = CHANNEL_ACCENT[channel];

  return (
    <div className="space-y-1.5">
      <div className="relative w-full aspect-square max-h-[208px] mx-auto rounded-lg bg-[#0D1117] border border-[#262E3D] overflow-hidden select-none">
        <svg
          ref={svgRef}
          viewBox="0 0 255 255"
          className="w-full h-full block cursor-crosshair touch-none"
          onPointerDown={handleSvgPointerDown}
          onPointerMove={handleSvgPointerMove}
          onPointerUp={handleSvgPointerUp}
          onPointerCancel={handleSvgPointerUp}
        >
          {/* Quarter Grid + Diagonal Identity Reference */}
          {[64, 128, 192].map((g) => (
            <React.Fragment key={g}>
              <line x1={g} y1={0} x2={g} y2={255} stroke="#1E2530" strokeWidth="1" />
              <line x1={0} y1={g} x2={255} y2={g} stroke="#1E2530" strokeWidth="1" />
            </React.Fragment>
          ))}
          <line x1={0} y1={255} x2={255} y2={0} stroke="#364152" strokeWidth="1" strokeDasharray="3 3" />

          {/* Monotone PCHIP Curve Path */}
          <path d={svgPath} fill="none" stroke={strokeColor} strokeWidth="2.2" strokeLinecap="round" />

          {/* Control Points */}
          {ctrlPts.map(([px, py], idx) => (
            <circle
              key={idx}
              cx={px}
              cy={255 - py}
              r={dragIdx === idx ? 5.5 : 4.2}
              fill="#0D1117"
              stroke={strokeColor}
              strokeWidth="2"
              onDoubleClick={(e) => handlePointDoubleClick(idx, e)}
              className="cursor-pointer"
            />
          ))}
        </svg>
      </div>
      <div className="flex items-center justify-between text-[10px] text-[#6B7280]">
        <span>Nhấp để thêm điểm • Nhấp đúp điểm để xóa</span>
        {points.length > 0 && (
          <button
            type="button"
            onClick={() => onChange([])}
            className="text-[#60A5FA] hover:underline font-medium"
          >
            Đặt lại kênh
          </button>
        )}
      </div>
    </div>
  );
};
