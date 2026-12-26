import React, { useEffect, useRef } from 'react';
import { HistogramData } from '../workers/imageWorker';

interface LiveHistogramProps {
  data: HistogramData | null;
}

export const LiveHistogram: React.FC<LiveHistogramProps> = ({ data }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subtle Lightroom grid lines (Shadows / Exposure / Highlights zones)
    ctx.strokeStyle = '#E5E7EB';
    ctx.lineWidth = 1;
    for (const frac of [0.25, 0.5, 0.75]) {
      ctx.beginPath();
      ctx.moveTo(w * frac, 0);
      ctx.lineTo(w * frac, h);
      ctx.stroke();
    }

    if (!data || data.maxVal <= 0) return;

    const drawChannel = (arr: Uint32Array, fill: string, stroke: string) => {
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let i = 0; i < 256; i++) {
        const x = (i / 255) * w;
        const norm = Math.min(1, arr[i] / data.maxVal);
        const y = h - norm * (h - 4);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    };

    drawChannel(data.r, 'rgba(239, 68, 68, 0.25)', 'rgba(239, 68, 68, 0.7)');
    drawChannel(data.g, 'rgba(34, 197, 94, 0.25)', 'rgba(34, 197, 94, 0.7)');
    drawChannel(data.b, 'rgba(59, 130, 246, 0.25)', 'rgba(59, 130, 246, 0.7)');
    drawChannel(data.luma, 'rgba(17, 24, 39, 0.12)', 'rgba(17, 24, 39, 0.45)');
  }, [data]);

  return (
    <div className="bg-[#F7F8FA] rounded-lg border border-[#E5E7EB] p-1.5">
      <div className="flex items-center justify-between text-[9.5px] text-[#6B7280] px-1 mb-1">
        <span>Đen</span>
        <span>Vùng tối</span>
        <span>Phơi sáng</span>
        <span>Vùng sáng</span>
        <span>Trắng</span>
      </div>
      <canvas ref={canvasRef} width={280} height={62} className="w-full h-[62px] block rounded" />
    </div>
  );
};
