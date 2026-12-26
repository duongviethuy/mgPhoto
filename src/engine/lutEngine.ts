/**
 * Custom 3D LUT (.cube) Engine for mgPhoto.
 * Parses standard Adobe / DaVinci Resolve 3D .cube LUT files (17x17x17, 33x33x33, 65x65x65)
 * and packs them into WebGL2 TEXTURE_3D RGBA8 buffers for hardware trilinear interpolation at 120 FPS.
 */

export interface ParsedCubeLUT {
  id: string;
  name: string;
  size: number;
  /** Packed RGBA Uint8Array of length size * size * size * 4 for WebGL2 TEXTURE_3D */
  rgbaData: Uint8Array;
  /** Raw RGB Float32Array of length size * size * size * 3 (for IndexedDB storage) */
  floatData: Float32Array;
}

export function parseCubeLUT(text: string, fallbackName = 'Custom LUT'): ParsedCubeLUT {
  const lines = text.split(/\r?\n/);
  let title = fallbackName.replace(/\.cube$/i, '');
  let size = 0;
  const rgbValues: number[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('TITLE')) {
      const m = line.match(/TITLE\s+"?([^"]+)"?/i);
      if (m && m[1]) title = m[1].trim();
      continue;
    }
    if (line.startsWith('LUT_3D_SIZE')) {
      const parts = line.split(/\s+/);
      size = parseInt(parts[1] || '0', 10);
      continue;
    }
    if (line.startsWith('DOMAIN_MIN') || line.startsWith('DOMAIN_MAX') || line.startsWith('LUT_1D_SIZE')) {
      continue;
    }

    const parts = line.split(/\s+/);
    if (parts.length >= 3) {
      const r = parseFloat(parts[0]);
      const g = parseFloat(parts[1]);
      const b = parseFloat(parts[2]);
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        rgbValues.push(r, g, b);
      }
    }
  }

  if (size <= 1) {
    // Infer cube size from total RGB entries
    size = Math.round(Math.cbrt(rgbValues.length / 3));
  }
  const expected = size * size * size;
  if (size < 2 || rgbValues.length < expected * 3) {
    throw new Error(`File .cube không hợp lệ (kích thước LUT: ${size}, số điểm: ${rgbValues.length / 3}).`);
  }

  const floatData = new Float32Array(expected * 3);
  const rgbaData = new Uint8Array(expected * 4);

  for (let i = 0; i < expected; i++) {
    const r = Math.max(0, Math.min(1, rgbValues[i * 3 + 0]));
    const g = Math.max(0, Math.min(1, rgbValues[i * 3 + 1]));
    const b = Math.max(0, Math.min(1, rgbValues[i * 3 + 2]));
    floatData[i * 3 + 0] = r;
    floatData[i * 3 + 1] = g;
    floatData[i * 3 + 2] = b;

    rgbaData[i * 4 + 0] = Math.round(r * 255);
    rgbaData[i * 4 + 1] = Math.round(g * 255);
    rgbaData[i * 4 + 2] = Math.round(b * 255);
    rgbaData[i * 4 + 3] = 255;
  }

  return {
    id: `lut_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: title,
    size,
    rgbaData,
    floatData,
  };
}

export function floatDataToRgbaLUT(floatData: Float32Array, size: number): Uint8Array {
  const expected = size * size * size;
  const rgba = new Uint8Array(expected * 4);
  for (let i = 0; i < expected; i++) {
    rgba[i * 4 + 0] = Math.round(Math.max(0, Math.min(1, floatData[i * 3 + 0])) * 255);
    rgba[i * 4 + 1] = Math.round(Math.max(0, Math.min(1, floatData[i * 3 + 1])) * 255);
    rgba[i * 4 + 2] = Math.round(Math.max(0, Math.min(1, floatData[i * 3 + 2])) * 255);
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}
