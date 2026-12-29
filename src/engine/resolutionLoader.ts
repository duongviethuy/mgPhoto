/**
 * Resolution-aware progressive preview loader, zoom math, and bounded LRU image cache.
 *
 * Separates Fit, Fill, and Native pixel scale (100% = 1:1 source pixels) and computes
 * the exact preview resolution tier required from zoom, viewport size, source dimensions,
 * devicePixelRatio, and GPU MAX_TEXTURE_SIZE.
 */

import { getDeviceProfile } from './deviceProfile';

export type ZoomMode = 'fit' | 'fill' | 'custom';

const PREVIEW_TIERS = [1200, 1800, 2560, 3840, 5120, 7680, 10240, 16384] as const;

export function computeFitScale(
  srcWidth: number,
  srcHeight: number,
  viewportWidth: number,
  viewportHeight: number
): number {
  if (srcWidth <= 0 || srcHeight <= 0 || viewportWidth <= 0 || viewportHeight <= 0) return 1;
  return Math.min(viewportWidth / srcWidth, viewportHeight / srcHeight);
}

export function computeFillScale(
  srcWidth: number,
  srcHeight: number,
  viewportWidth: number,
  viewportHeight: number
): number {
  if (srcWidth <= 0 || srcHeight <= 0 || viewportWidth <= 0 || viewportHeight <= 0) return 1;
  return Math.max(viewportWidth / srcWidth, viewportHeight / srcHeight);
}

export interface RequiredResolutionInput {
  srcWidth: number;
  srcHeight: number;
  scale: number; // Native pixel scale: 1.0 = 100% (1:1 source pixels)
  viewportWidth: number;
  viewportHeight: number;
  dpr: number;
  maxTextureSize: number;
}

export interface RequiredResolutionResult {
  targetEdge: number; // 0 means full native source (when <= maxTextureSize)
  effectiveEdge: number;
  exceedsGpuTextureLimit: boolean;
  needsFullRawDetail: boolean;
}

export function computeRequiredPreviewEdge(
  input: RequiredResolutionInput
): RequiredResolutionResult {
  const { srcWidth, srcHeight, scale, dpr, maxTextureSize } = input;
  const srcLong = Math.max(srcWidth || 0, srcHeight || 0);
  const safeDpr = Math.max(1, Math.min(3, dpr || 1));
  const gpuCap = Math.max(2048, maxTextureSize || 4096);

  if (srcLong <= 0) {
    return {
      targetEdge: 1400,
      effectiveEdge: 1400,
      exceedsGpuTextureLimit: false,
      needsFullRawDetail: false,
    };
  }

  // How many physical pixels the full image spans at current zoom & DPR
  const desiredLong = Math.ceil(srcLong * Math.max(0.05, scale) * safeDpr * 1.1);
  const exceedsGpuTextureLimit = srcLong > gpuCap && desiredLong > gpuCap;
  const maxAllowed = Math.min(srcLong, gpuCap);

  if (desiredLong >= maxAllowed) {
    return {
      targetEdge: maxAllowed === srcLong ? srcLong : maxAllowed,
      effectiveEdge: maxAllowed,
      exceedsGpuTextureLimit,
      needsFullRawDetail: maxAllowed > 2400 || scale >= 0.75,
    };
  }

  // Pick smallest quantized tier >= desiredLong (minimum 1200 for crisp fit browsing)
  const minEdge = Math.min(maxAllowed, 1200);
  const rawNeeded = Math.max(minEdge, desiredLong);
  let chosen = maxAllowed;
  for (const tier of PREVIEW_TIERS) {
    if (tier >= rawNeeded) {
      chosen = Math.min(tier, maxAllowed);
      break;
    }
  }

  return {
    targetEdge: chosen,
    effectiveEdge: chosen,
    exceedsGpuTextureLimit,
    needsFullRawDetail: chosen > 2400 || scale >= 0.75,
  };
}

export class ImagePreviewLRUCache {
  private map = new Map<string, HTMLImageElement>();
  private maxEntries: number;

  constructor(maxEntries = 10) {
    this.maxEntries = Math.max(2, maxEntries);
  }

  get(key: string): HTMLImageElement | null {
    const existing = this.map.get(key);
    if (!existing) return null;
    // Refresh LRU order
    this.map.delete(key);
    this.map.set(key, existing);
    return existing;
  }

  put(key: string, img: HTMLImageElement): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    }
    this.map.set(key, img);
    while (this.map.size > this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      const evicted = this.map.get(oldestKey);
      this.map.delete(oldestKey);
      if (evicted && evicted.src.startsWith('blob:')) {
        URL.revokeObjectURL(evicted.src);
      }
    }
  }

  clear(): void {
    for (const img of this.map.values()) {
      if (img.src.startsWith('blob:')) {
        URL.revokeObjectURL(img.src);
      }
    }
    this.map.clear();
  }

  get size(): number {
    return this.map.size;
  }
}

// NOTE: Tự động điều chỉnh kích thước LRU cache theo phân tầng phần cứng (4 / 8 / 14 ảnh)
// để máy RAM 4GB không bị OOM trong khi máy 16GB+ chuyển ảnh tức thì 0ms.
export const previewImageCache = new ImagePreviewLRUCache(getDeviceProfile().previewCacheEntries);
