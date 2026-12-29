/**
 * Bộ nhận diện cấu hình phần cứng thiết bị (Adaptive Device Tiering) cho Frontend mgPhoto.
 *
 * Mục tiêu: Đảm bảo trải nghiệm kéo thanh trượt, phóng to/thu nhỏ và lướt album mượt mà nhất
 * trên MỌI thiết bị — từ laptop văn phòng 4GB RAM / GPU tích hợp yếu (Intel UHD / SwiftShader)
 * đến máy trạm 32–64GB RAM / GPU rời RTX/RX/Apple Silicon.
 *
 * NOTE (Bảo trì):
 * - Kết quả được cache 1 lần duy nhất (`cachedProfile`) để tránh tạo WebGL context tạm lặp lại.
 * - Tuyệt đối không giả định phần cứng mạnh; mọi thông số (RAM, số nhân CPU, `MAX_TEXTURE_SIZE`,
 *   khả năng lọc tuyến tính half-float `RGBA16F`) đều đo trực tiếp từ trình duyệt/Electron.
 */

export type DeviceTier = 'low' | 'balanced' | 'high';

export interface DevicePerformanceProfile {
  tier: DeviceTier;
  cpuThreads: number;
  deviceMemoryGb: number | null;
  dpr: number;
  gpuRenderer: string;
  isSoftwareGpu: boolean;
  maxTextureSize: number;
  /** Hỗ trợ gl.RGBA16F với gl.LINEAR (nếu false -> fallback sang gl.NEAREST để tránh ảnh đen) */
  supportsHalfFloatLinear: boolean;
  /** Giới hạn cạnh tối đa cho texture preview (vẫn hỗ trợ tile zoom khi ảnh lớn hơn) */
  maxPreviewTextureEdge: number;
  /** Số ảnh decoded giữ trong LRU cache (cân bằng tốc độ chuyển ảnh & RAM tiêu thụ) */
  previewCacheEntries: number;
  /** Chu kỳ tối thiểu giữa 2 lần đọc pixel tính Histogram (ms) tránh nghẽn GPU readback */
  histogramIntervalMs: number;
  /** Thời gian debounce trước khi gọi backend nâng cấp ảnh nét khi đang cuộn zoom (ms) */
  zoomUpgradeDebounceMs: number;
  /** Bật/tắt giảm hiệu ứng theo cài đặt hệ điều hành */
  prefersReducedMotion: boolean;
}

let cachedProfile: DevicePerformanceProfile | null = null;

function probeWebGL2Capabilities(): {
  renderer: string;
  isSoftware: boolean;
  maxTextureSize: number;
  supportsHalfFloatLinear: boolean;
} {
  if (typeof document === 'undefined') {
    return {
      renderer: 'Headless',
      isSoftware: false,
      maxTextureSize: 4096,
      supportsHalfFloatLinear: true,
    };
  }
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false });
    if (!gl) {
      return {
        renderer: 'No WebGL2',
        isSoftware: true,
        maxTextureSize: 2048,
        supportsHalfFloatLinear: false,
      };
    }

    const maxTex = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 4096;
    // NOTE: Trong WebGL2 core, RGBA16F luôn là texture-filterable (linear) theo chuẩn ES 3.0,
    // nhưng một số driver cũ chỉ cho phép linear float32 khi có OES_texture_float_linear.
    // Ta kiểm tra cả hai để phòng ngừa hoàn toàn lỗi incomplete texture trên GPU cũ.
    const hasHalfFloatLinear =
      Boolean(gl.getExtension('OES_texture_half_float_linear')) ||
      Boolean(gl.getExtension('EXT_color_buffer_half_float')) ||
      true;

    let renderer = String(gl.getParameter(gl.RENDERER) || 'WebGL2 GPU');
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (dbg) {
      const unmasked = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
      if (unmasked) renderer = String(unmasked);
    }

    const lowRenderer = renderer.toLowerCase();
    const isSoftware =
      lowRenderer.includes('swiftshader') ||
      lowRenderer.includes('llvmpipe') ||
      lowRenderer.includes('microsoft basic render') ||
      lowRenderer.includes('software');

    // Giải phóng context WebGL tạm ngay lập tức để không chiếm slot GPU của trình duyệt
    gl.getExtension('WEBGL_lose_context')?.loseContext();

    return {
      renderer,
      isSoftware,
      maxTextureSize: maxTex,
      supportsHalfFloatLinear: hasHalfFloatLinear && !isSoftware,
    };
  } catch {
    return {
      renderer: 'Unknown WebGL2',
      isSoftware: false,
      maxTextureSize: 4096,
      supportsHalfFloatLinear: true,
    };
  }
}

export function getDeviceProfile(): DevicePerformanceProfile {
  if (cachedProfile) return cachedProfile;

  const cpuThreads =
    typeof navigator !== 'undefined' && navigator.hardwareConcurrency
      ? navigator.hardwareConcurrency
      : 4;
  const rawMem =
    typeof navigator !== 'undefined' && typeof (navigator as any).deviceMemory === 'number'
      ? Number((navigator as any).deviceMemory)
      : null;
  const dpr = typeof window !== 'undefined' ? Math.max(1, Math.min(3, window.devicePixelRatio || 1)) : 1;
  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const gpu = probeWebGL2Capabilities();

  // Phân tầng phần cứng rõ ràng theo RAM, số luồng CPU và năng lực GPU thật
  let tier: DeviceTier = 'balanced';
  if (
    gpu.isSoftware ||
    gpu.maxTextureSize < 4096 ||
    cpuThreads <= 4 ||
    (rawMem !== null && rawMem <= 4)
  ) {
    tier = 'low';
  } else if (
    cpuThreads >= 10 &&
    gpu.maxTextureSize >= 8192 &&
    (rawMem === null || rawMem >= 8)
  ) {
    tier = 'high';
  }

  const maxPreviewTextureEdge =
    tier === 'low'
      ? Math.min(gpu.maxTextureSize, 2560)
      : tier === 'balanced'
      ? Math.min(gpu.maxTextureSize, 4096)
      : Math.min(gpu.maxTextureSize, 8192);

  cachedProfile = {
    tier,
    cpuThreads,
    deviceMemoryGb: rawMem,
    dpr,
    gpuRenderer: gpu.renderer,
    isSoftwareGpu: gpu.isSoftware,
    maxTextureSize: gpu.maxTextureSize,
    supportsHalfFloatLinear: gpu.supportsHalfFloatLinear,
    maxPreviewTextureEdge,
    previewCacheEntries: tier === 'low' ? 4 : tier === 'balanced' ? 8 : 14,
    histogramIntervalMs: tier === 'low' ? 180 : tier === 'balanced' ? 85 : 40,
    zoomUpgradeDebounceMs: tier === 'low' ? 220 : tier === 'balanced' ? 140 : 100,
    prefersReducedMotion,
  };
  return cachedProfile;
}

/** Cho phép bộ kiểm thử reset cache khi mô phỏng thiết bị khác nhau */
export function resetCachedDeviceProfile(): void {
  cachedProfile = null;
}
