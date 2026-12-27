import React, { useEffect, useRef, useState } from 'react';
import { HistogramData } from '../workers/imageWorker';

interface LiveHistogramProps {
  data: HistogramData | null;
}

function readIsLightTheme(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.dataset.theme === 'light';
}

export const LiveHistogram: React.FC<LiveHistogramProps> = ({ data }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isLight, setIsLight] = useState<boolean>(readIsLightTheme);

  // Redraw immediately whenever the user switches Light / Dark / System theme
  useEffect(() => {
    const sync = () => setIsLight(readIsLightTheme());
    window.addEventListener('mgphoto-preferences-changed', sync);
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    return () => {
      window.removeEventListener('mgphoto-preferences-changed', sync);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subtle Lightroom tonal zone grid lines adapted to active theme
    ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.09)' : 'rgba(148, 163, 184, 0.14)';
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

    if (isLight) {
      drawChannel(data.r, 'rgba(220, 38, 38, 0.22)', 'rgba(220, 38, 38, 0.85)');
      drawChannel(data.g, 'rgba(22, 163, 74, 0.22)', 'rgba(22, 163, 74, 0.85)');
      drawChannel(data.b, 'rgba(37, 99, 235, 0.24)', 'rgba(37, 99, 235, 0.85)');
      drawChannel(data.luma, 'rgba(51, 65, 85, 0.14)', 'rgba(51, 65, 85, 0.65)');
    } else {
      drawChannel(data.r, 'rgba(239, 68, 68, 0.28)', 'rgba(248, 113, 113, 0.85)');
      drawChannel(data.g, 'rgba(34, 197, 94, 0.28)', 'rgba(74, 222, 128, 0.85)');
      drawChannel(data.b, 'rgba(59, 130, 246, 0.30)', 'rgba(96, 165, 250, 0.85)');
      drawChannel(data.luma, 'rgba(248, 250, 252, 0.14)', 'rgba(226, 232, 240, 0.55)');
    }
  }, [data, isLight]);

  return (
    <div className="bg-[var(--input-bg)] rounded-lg border border-[var(--border)] p-1.5 transition-colors">
      <div className="flex items-center justify-between text-[9.5px] text-[var(--text-muted)] px-1 mb-1">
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
