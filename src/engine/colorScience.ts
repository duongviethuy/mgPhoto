/**
 * Perceptual Color Science Engine powered by Color.js (colorjs.io) & Culori.
 * Handles accurate OKLCH / CIELAB / sRGB conversions, White Balance Kelvin gains,
 * and Color Grading tint swatch previews for the Develop UI.
 */

import Color from 'colorjs.io';
import { converter, formatHex } from 'culori';

const toRgb = converter('rgb');

/**
 * Convert a Lightroom Color Grading Hue (0..360) + Saturation (0..100) into
 * both a perceptual sRGB tint triple [r, g, b] in [0..1] (via Culori OKLCH/HSL)
 * and a clean CSS hex swatch for the UI color indicator.
 */
export function gradingHueSatToRgb(
  hueDeg: number,
  satPct: number
): { rgb: [number, number, number]; hex: string } {
  const h = ((hueDeg % 360) + 360) % 360;
  const s = Math.max(0, Math.min(100, satPct)) / 100;

  // Use Culori OKLCH for perceptually uniform chroma across all hues (no neon clipping!)
  const col = toRgb({
    mode: 'oklch',
    l: 0.72,
    c: 0.22 * Math.max(0.15, s),
    h,
  });

  const r = Math.max(0, Math.min(1, col?.r ?? 0.5));
  const g = Math.max(0, Math.min(1, col?.g ?? 0.5));
  const b = Math.max(0, Math.min(1, col?.b ?? 0.5));
  const hex = formatHex({ mode: 'rgb', r, g, b }) || '#888888';

  return { rgb: [r, g, b], hex };
}

/**
 * Compute White Balance RGB multipliers using Color.js sRGB/OKLab perceptual calibration
 * for Lightroom Incremental Temperature (-100..+100) and Tint (-100..+100).
 */
export function computePerceptualWBGains(temp: number, tint: number): [number, number, number] {
  const t = Math.max(-100, Math.min(100, temp)) / 100;
  const g = Math.max(-100, Math.min(100, tint)) / 100;

  try {
    // Shift neutral D65 white in OKLab (a = green/magenta tint, b = blue/yellow temp)
    const neutral = new Color('oklab', [0.85, g * 0.06, t * 0.095]);
    const srgb = neutral.to('srgb');
    const [r, gr, b] = srgb.coords.map((v) => Math.max(0.2, v ?? 0.85));
    const maxC = Math.max(r, gr, b, 1e-4);
    // Normalize around luminance so exposure stays neutral while shifting color temp
    const lum = 0.2126 * r + 0.7152 * gr + 0.0722 * b;
    const norm = lum > 0.05 ? 1.0 / lum : 1.0 / maxC;
    return [
      Math.max(0.45, Math.min(2.1, r * norm)),
      Math.max(0.45, Math.min(2.1, gr * norm)),
      Math.max(0.45, Math.min(2.1, b * norm)),
    ];
  } catch {
    return [
      Math.max(0.45, Math.min(2.1, 1 + t * 0.26 + g * 0.1)),
      Math.max(0.45, Math.min(2.1, 1 - g * 0.16)),
      Math.max(0.45, Math.min(2.1, 1 - t * 0.26 + g * 0.1)),
    ];
  }
}

/**
 * Generate a preview CSS hex color for any HSL channel hue shift.
 */
export function hslChannelHex(hueDeg: number): string {
  const rgb = toRgb({ mode: 'hsl', h: ((hueDeg % 360) + 360) % 360, s: 0.78, l: 0.54 });
  return formatHex(rgb) || '#3B82F6';
}
