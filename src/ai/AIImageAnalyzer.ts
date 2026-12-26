import { PhotoGenre, SceneAnalysis, SceneMetrics } from './types';

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function rgbToLabAB(r: number, g: number, b: number): [number, number] {
  const rl = srgbToLinear(r);
  const gl = srgbToLinear(g);
  const bl = srgbToLinear(b);

  // D65 XYZ
  const x = (rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375) / 0.95047;
  const y = rl * 0.2126729 + gl * 0.7151522 + bl * 0.072175;
  const z = (rl * 0.0193339 + gl * 0.119192 + bl * 0.9503041) / 1.08883;

  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);

  const a = 500 * (fx - fy);
  const bCh = 200 * (fy - fz);
  return [a, bCh];
}

function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 1e-5) {
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  const s = max > 1e-5 ? d / max : 0;
  return [h, s, max];
}

function percentileFromHist(hist: Uint32Array, total: number, pct: number): number {
  const target = Math.max(0, Math.min(total - 1, Math.floor(total * pct)));
  let acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc > target) return i / 255;
  }
  return 1;
}

export class AIImageAnalyzer {
  /**
   * Computes comprehensive photometric, colorimetric, skin-tone, sharpness & noise metrics
   * from an RGBA pixel buffer (fast: ~3-6ms for a 320px analysis proxy).
   */
  static computeMetrics(
    rgba: Uint8ClampedArray,
    width: number,
    height: number
  ): SceneMetrics {
    const n = width * height;
    const lumHist = new Uint32Array(256);
    const darkHist = new Uint32Array(256);
    const lumBuf = new Float32Array(n);

    let sumLum = 0;
    let sumLumSq = 0;
    let clipHigh = 0;
    let crushLow = 0;
    let sumSat = 0;

    let midCount = 0;
    let sumA = 0;
    let sumB = 0;

    let skinCount = 0;
    let skinLumSum = 0;
    let skinHueSin = 0;
    let skinHueCos = 0;

    let skyCount = 0;
    let vegCount = 0;

    for (let y = 0; y < height; y++) {
      const upperHalf = y < height * 0.52;
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        const p = idx * 4;
        const r8 = rgba[p];
        const g8 = rgba[p + 1];
        const b8 = rgba[p + 2];
        const r = r8 / 255;
        const g = g8 / 255;
        const b = b8 / 255;

        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        lumBuf[idx] = lum;
        sumLum += lum;
        sumLumSq += lum * lum;

        const lumBin = Math.min(255, Math.max(0, Math.round(lum * 255)));
        lumHist[lumBin]++;

        const darkBin = Math.min(r8, g8, b8);
        darkHist[darkBin]++;

        if (lum > 0.96) clipHigh++;
        if (lum < 0.04) crushLow++;

        const [h, s, v] = rgbToHsv(r, g, b);
        sumSat += s;

        // True Near-Achromatic White-Patch WB (ignore saturated wood walls & colored cloths!)
        if (lum > 0.48 && lum < 0.94) {
          const [a, bCh] = rgbToLabAB(r, g, b);
          if (Math.hypot(a, bCh) < 15.5) {
            sumA += a;
            sumB += bCh;
            midCount++;
          }
        }

        // Center-weighted YCbCr skin check (ignore top 20% ceiling/walls!)
        const inPortraitZone = y > height * 0.16 && y < height * 0.88 && x > width * 0.08 && x < width * 0.92;
        const cb = 128 - 0.168736 * r8 - 0.331264 * g8 + 0.5 * b8;
        const cr = 128 + 0.5 * r8 - 0.418688 * g8 - 0.081312 * b8;
        if (inPortraitZone && cb >= 80 && cb <= 122 && cr >= 136 && cr <= 168 && v > 0.22 && s > 0.14 && s < 0.58) {
          skinCount++;
          skinLumSum += lum;
          const rad = (h * Math.PI) / 180;
          skinHueSin += Math.sin(rad);
          skinHueCos += Math.cos(rad);
        }

        // Sky detection (upper frame blue/cyan)
        if (upperHalf && h >= 185 && h <= 245 && s >= 0.14 && v >= 0.35) {
          skyCount++;
        }

        // Vegetation detection (green/yellow-green foliage)
        if (h >= 68 && h <= 158 && s >= 0.18 && v >= 0.12 && v <= 0.88) {
          vegCount++;
        }
      }
    }

    const p2 = percentileFromHist(lumHist, n, 0.02);
    const p15 = percentileFromHist(lumHist, n, 0.15);
    const p50 = percentileFromHist(lumHist, n, 0.50);
    const p85 = percentileFromHist(lumHist, n, 0.85);
    const p98 = percentileFromHist(lumHist, n, 0.98);
    const hazeScore = percentileFromHist(darkHist, n, 0.15);

    const meanLum = sumLum / Math.max(1, n);
    const contrastRMS = Math.sqrt(Math.max(0, sumLumSq / Math.max(1, n) - meanLum * meanLum));

    // Edge sharpness (Tenengrad gradient) + Immerkaer Laplacian noise estimation
    let gradSum = 0;
    let lapAbsSum = 0;
    let innerCount = 0;
    for (let y = 1; y < height - 1; y += 2) {
      for (let x = 1; x < width - 1; x += 2) {
        const i = y * width + x;
        const c = lumBuf[i];
        const gx = lumBuf[i + 1] - lumBuf[i - 1];
        const gy = lumBuf[i + width] - lumBuf[i - width];
        gradSum += Math.sqrt(gx * gx + gy * gy);

        // Immerkaer 3x3 high-frequency noise kernel
        const lap =
          4 * c -
          2 * (lumBuf[i - 1] + lumBuf[i + 1] + lumBuf[i - width] + lumBuf[i + width]) +
          (lumBuf[i - width - 1] +
            lumBuf[i - width + 1] +
            lumBuf[i + width - 1] +
            lumBuf[i + width + 1]);
        lapAbsSum += Math.abs(lap);
        innerCount++;
      }
    }

    const avgGrad = gradSum / Math.max(1, innerCount);
    const sharpnessScore = Math.min(100, Math.max(0, avgGrad * 780));
    const noiseSigma = (lapAbsSum / Math.max(1, innerCount)) * Math.sqrt(Math.PI / 2) / 6;
    const noiseScore = Math.min(100, Math.max(0, noiseSigma * 1450));

    const skinPixelRatio = skinCount / Math.max(1, n);
    const skinMeanLum = skinCount > n * 0.015 ? skinLumSum / skinCount : null;
    const skinHueDeg =
      skinCount > n * 0.015
        ? ((Math.atan2(skinHueSin, skinHueCos) * 180) / Math.PI + 360) % 360
        : null;

    return {
      width,
      height,
      p2,
      p15,
      p50,
      p85,
      p98,
      meanLum,
      contrastRMS,
      dynamicRange: Math.max(0, p98 - p2),
      highlightClipPct: (clipHigh / Math.max(1, n)) * 100,
      shadowCrushPct: (crushLow / Math.max(1, n)) * 100,
      labACast: midCount > 0 ? sumA / midCount : 0,
      labBCast: midCount > 0 ? sumB / midCount : 0,
      meanSaturation: sumSat / Math.max(1, n),
      hazeScore,
      sharpnessScore,
      noiseScore,
      skinPixelRatio,
      skinMeanLum,
      skinHueDeg,
      skyPixelRatio: skyCount / Math.max(1, n),
      vegetationPixelRatio: vegCount / Math.max(1, n),
    };
  }

  /**
   * Produces genre classification, Vietnamese human-readable analysis prose, and diagnostic tags.
   */
  static analyze(
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    faceCount = 0
  ): SceneAnalysis {
    const m = this.computeMetrics(rgba, width, height);

    const hasPortrait = faceCount > 0 || m.skinPixelRatio >= 0.075;
    const isBacklit =
      hasPortrait && m.skinMeanLum !== null && m.p85 - m.skinMeanLum > 0.27 && m.skinMeanLum < 0.44;
    const isLowLight = m.p50 < 0.28 && m.p85 < 0.56;
    const isLandscape = !hasPortrait && (m.skyPixelRatio > 0.14 || m.vegetationPixelRatio > 0.18);

    let genre: PhotoGenre = 'general';
    let genreLabelVi = 'Ảnh tổng hợp';
    if (isBacklit) {
      genre = 'backlit_portrait';
      genreLabelVi = 'Chân dung ngược sáng';
    } else if (hasPortrait && isLowLight) {
      genre = 'indoor_event';
      genreLabelVi = 'Chân dung / Tiệc thiếu sáng';
    } else if (hasPortrait) {
      genre = 'portrait';
      genreLabelVi = faceCount > 1 ? `Chân dung nhóm (${faceCount} người)` : 'Chân dung';
    } else if (isLowLight) {
      genre = 'low_light';
      genreLabelVi = 'Ảnh thiếu sáng / Ban đêm';
    } else if (isLandscape) {
      genre = 'landscape';
      genreLabelVi = 'Phong cảnh / Ngoại cảnh';
    }

    const tags: string[] = [genreLabelVi];
    const issues: string[] = [];
    const sentences: string[] = [];

    // Exposure diagnosis
    let lightingLabelVi = 'Ánh sáng cân bằng';
    const refLum = m.skinMeanLum !== null && hasPortrait ? m.skinMeanLum * 0.6 + m.p50 * 0.4 : m.p50;

    if (isBacklit) {
      lightingLabelVi = 'Ngược sáng (vùng mặt tối)';
      tags.push('Ngược sáng');
      issues.push('backlit');
      sentences.push(
        'Ảnh bị ngược sáng khiến chủ thể/khuôn mặt tối hơn nền sau; cần nâng vùng tối (Shadows) và nén nhẹ vùng sáng.'
      );
    } else if (refLum < 0.34) {
      lightingLabelVi = 'Thiếu sáng';
      tags.push('Thiếu sáng');
      issues.push('underexposed');
      sentences.push(
        'Ảnh đang bị thiếu sáng; vùng tối còn nhiều chi tiết có thể kéo lại mà không làm bệt.'
      );
    } else if (refLum > 0.64) {
      lightingLabelVi = 'Dư sáng';
      tags.push('Dư sáng');
      issues.push('overexposed');
      sentences.push('Ảnh hơi dư sáng, cần giảm nhẹ phơi sáng để giữ khối và độ sâu màu.');
    } else {
      sentences.push('Độ phơi sáng tổng thể tương đối cân bằng.');
    }

    if (m.highlightClipPct > 2.5 || m.p98 > 0.95) {
      tags.push('Gần cháy vùng sáng');
      issues.push('highlight_clip');
      sentences.push('Vùng sáng cao (Highlights) gần chạm ngưỡng cháy, nên kéo giảm nhẹ để cứu chi tiết.');
    }

    if (m.shadowCrushPct > 7.5) {
      tags.push('Vùng tối hơi bệt');
      issues.push('shadow_crush');
    }

    // White balance diagnosis
    if (m.labBCast > 9.5) {
      tags.push('Ám vàng ấm');
      issues.push('warm_cast');
      sentences.push('Cân bằng trắng đang hơi ám vàng ấm.');
    } else if (m.labBCast < -4.5) {
      tags.push('Ám xanh lạnh');
      issues.push('cool_cast');
      sentences.push('Cân bằng trắng đang hơi ám xanh lạnh, nên tăng nhẹ độ ấm cho tự nhiên.');
    }
    if (m.labACast < -4.5) {
      tags.push('Ám xanh lá đèn');
      issues.push('green_cast');
    }

    // Contrast, haze, saturation, noise
    if (m.hazeScore > 0.14) {
      tags.push('Hơi mù / sương');
      issues.push('haze');
      sentences.push('Ảnh có lớp mù nhẹ (haze), khử sương nhẹ sẽ giúp ảnh trong trẻo hơn.');
    } else if (m.dynamicRange < 0.62) {
      tags.push('Thiếu tương phản');
      issues.push('low_contrast');
    }

    if (m.meanSaturation < 0.22) {
      tags.push('Màu hơi nhạt');
      issues.push('low_saturation');
    } else if (m.meanSaturation > 0.56) {
      tags.push('Màu hơi gắt');
      issues.push('high_saturation');
    }

    if (m.noiseScore > 36) {
      tags.push('Có nhiễu hạt ISO');
      issues.push('high_noise');
    }

    return {
      genre,
      genreLabelVi,
      lightingLabelVi,
      summaryVi: sentences.join(' '),
      tags,
      issues,
      faceCount,
      metrics: m,
    };
  }
}
