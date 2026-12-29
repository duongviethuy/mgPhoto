/**
 * Centralized CSS linear-gradient configurations for Lightroom-style visual sliders in mgPhoto.
 * Pure CSS gradients only (zero bitmap assets), organized by adjustment category.
 */

import { HSLChannel } from '../types';

export type HSLProperty = 'hsl_hue' | 'hsl_sat' | 'hsl_lum';

export interface SliderGradientPreset {
  /** CSS linear-gradient(...) value rendered on the slider track */
  gradient: string;
  /** Whether to render a subtle center zero-point indicator on bipolar sliders */
  showCenterTick?: boolean;
}

/** White Balance visual gradients */
export const WHITE_BALANCE_GRADIENTS: Record<'temp' | 'tint', SliderGradientPreset> = {
  temp: {
    // Cool Blue -> Neutral White -> Warm Amber-Yellow
    gradient:
      'linear-gradient(90deg, #2563EB 0%, #60A5FA 26%, #E5E7EB 50%, #FCD34D 74%, #F59E0B 100%)',
    showCenterTick: true,
  },
  tint: {
    // Green -> Neutral -> Magenta
    gradient:
      'linear-gradient(90deg, #16A34A 0%, #6EE7B7 26%, #E5E7EB 50%, #F472B6 74%, #DB2777 100%)',
    showCenterTick: true,
  },
};

/** Basic Tone neutral gradients (prioritize tonal legibility over bright colors) */
export const BASIC_TONE_GRADIENTS: Record<
  'exposure' | 'contrast' | 'highlights' | 'shadows' | 'whites' | 'blacks',
  SliderGradientPreset
> = {
  exposure: {
    gradient: 'linear-gradient(90deg, #0F172A 0%, #475569 32%, #94A3B8 55%, #E2E8F0 82%, #FFFFFF 100%)',
    showCenterTick: true,
  },
  contrast: {
    gradient: 'linear-gradient(90deg, #8A9099 0%, #6B7280 48%, #374151 76%, #111827 100%)',
    showCenterTick: true,
  },
  highlights: {
    gradient: 'linear-gradient(90deg, #525866 0%, #9CA3AF 45%, #E5E7EB 78%, #FFFFFF 100%)',
    showCenterTick: true,
  },
  shadows: {
    gradient: 'linear-gradient(90deg, #09090B 0%, #27272A 38%, #63666F 74%, #A1A1AA 100%)',
    showCenterTick: true,
  },
  whites: {
    gradient: 'linear-gradient(90deg, #64748B 0%, #CBD5E1 52%, #F1F5F9 80%, #FFFFFF 100%)',
    showCenterTick: true,
  },
  blacks: {
    gradient: 'linear-gradient(90deg, #030712 0%, #1F2937 45%, #4B5563 78%, #858E9B 100%)',
    showCenterTick: true,
  },
};

/** Presence & Tone Curve subtle visual gradients */
export const PRESENCE_GRADIENTS: Record<
  'texture' | 'clarity' | 'dehaze' | 'vibrance' | 'saturation',
  SliderGradientPreset
> = {
  texture: {
    gradient: 'linear-gradient(90deg, #9CA3AF 0%, #6B7280 50%, #374151 100%)',
    showCenterTick: true,
  },
  clarity: {
    gradient: 'linear-gradient(90deg, #9CA3AF 0%, #64748B 50%, #1E293B 100%)',
    showCenterTick: true,
  },
  dehaze: {
    gradient: 'linear-gradient(90deg, #CBD5E1 0%, #64748B 50%, #1E293B 100%)',
    showCenterTick: true,
  },
  vibrance: {
    gradient:
      'linear-gradient(90deg, #6B7280 0%, #7C8594 35%, #60A5FA 65%, #34D399 82%, #F59E0B 100%)',
    showCenterTick: true,
  },
  saturation: {
    gradient:
      'linear-gradient(90deg, #6B7280 0%, #828A96 32%, #EF4444 58%, #EAB308 78%, #22C55E 100%)',
    showCenterTick: true,
  },
};

/** 8-Channel HSL Color Mixer: dedicated per-channel Hue, Saturation, and Luminance gradients */
const HSL_HUE_GRADIENTS: Record<HSLChannel, string> = {
  Red: 'linear-gradient(90deg, #C0267A 0%, #E11D48 32%, #EF4444 50%, #F9572A 72%, #F97316 100%)',
  Orange: 'linear-gradient(90deg, #DC2626 0%, #EA580C 34%, #F97316 50%, #F59E0B 72%, #EAB308 100%)',
  Yellow: 'linear-gradient(90deg, #EA580C 0%, #F59E0B 30%, #EAB308 50%, #A3C617 75%, #4ADE80 100%)',
  Green: 'linear-gradient(90deg, #B5CC18 0%, #65A30D 30%, #22C55E 50%, #10B981 74%, #06B6D4 100%)',
  Aqua: 'linear-gradient(90deg, #16A34A 0%, #10B981 30%, #06B6D4 50%, #0284C7 74%, #2563EB 100%)',
  Blue: 'linear-gradient(90deg, #06B6D4 0%, #0EA5E9 30%, #3B82F6 50%, #6366F1 74%, #7C3AED 100%)',
  Purple: 'linear-gradient(90deg, #2563EB 0%, #4F46E5 30%, #8B5CF6 50%, #A855F7 74%, #D946EF 100%)',
  Magenta: 'linear-gradient(90deg, #7C3AED 0%, #A21CAF 30%, #EC4899 50%, #E11D48 76%, #DC2626 100%)',
};

const HSL_SAT_GRADIENTS: Record<HSLChannel, string> = {
  Red: 'linear-gradient(90deg, #6B7280 0%, #9E6367 45%, #EF4444 100%)',
  Orange: 'linear-gradient(90deg, #6B7280 0%, #A67B5B 45%, #F97316 100%)',
  Yellow: 'linear-gradient(90deg, #6B7280 0%, #A89C56 45%, #EAB308 100%)',
  Green: 'linear-gradient(90deg, #6B7280 0%, #5B946E 45%, #22C55E 100%)',
  Aqua: 'linear-gradient(90deg, #6B7280 0%, #56929C 45%, #06B6D4 100%)',
  Blue: 'linear-gradient(90deg, #6B7280 0%, #5B78A6 45%, #3B82F6 100%)',
  Purple: 'linear-gradient(90deg, #6B7280 0%, #7C6BA3 45%, #8B5CF6 100%)',
  Magenta: 'linear-gradient(90deg, #6B7280 0%, #A16384 45%, #EC4899 100%)',
};

const HSL_LUM_GRADIENTS: Record<HSLChannel, string> = {
  Red: 'linear-gradient(90deg, #3B0A0A 0%, #B91C1C 34%, #EF4444 52%, #FCA5A5 82%, #FEE2E2 100%)',
  Orange: 'linear-gradient(90deg, #431407 0%, #C2410C 34%, #F97316 52%, #FDBA74 82%, #FFEDD5 100%)',
  Yellow: 'linear-gradient(90deg, #3A2C04 0%, #A16207 34%, #EAB308 52%, #FDE047 82%, #FEF9C3 100%)',
  Green: 'linear-gradient(90deg, #052E16 0%, #15803D 34%, #22C55E 52%, #86EFAC 82%, #DCFCE7 100%)',
  Aqua: 'linear-gradient(90deg, #083344 0%, #0E7490 34%, #06B6D4 52%, #67E8F9 82%, #CFFAFE 100%)',
  Blue: 'linear-gradient(90deg, #172554 0%, #1D4ED8 34%, #3B82F6 52%, #93C5FD 82%, #DBEAFE 100%)',
  Purple: 'linear-gradient(90deg, #2E1065 0%, #6D28D9 34%, #8B5CF6 52%, #C4B5FD 82%, #EDE9FE 100%)',
  Magenta: 'linear-gradient(90deg, #500724 0%, #BE185D 34%, #EC4899 52%, #F9A8D4 82%, #FCE7F3 100%)',
};

export function getHslGradient(property: HSLProperty, channel: HSLChannel): SliderGradientPreset {
  if (property === 'hsl_hue') {
    return { gradient: HSL_HUE_GRADIENTS[channel], showCenterTick: true };
  }
  if (property === 'hsl_sat') {
    return { gradient: HSL_SAT_GRADIENTS[channel], showCenterTick: true };
  }
  return { gradient: HSL_LUM_GRADIENTS[channel], showCenterTick: true };
}

/** Nhãn hiển thị tiếng Việt và màu chấm nhận diện cho 8 kênh HSL (bao gồm 2 kênh ảnh học Tím và Hồng tím). */
export const HSL_LABELS: Record<HSLChannel, { vi: string; color: string }> = {
  Red: { vi: 'Đỏ', color: '#EF4444' },
  Orange: { vi: 'Cam', color: '#F97316' },
  Yellow: { vi: 'Vàng', color: '#EAB308' },
  Green: { vi: 'Xanh lá', color: '#22C55E' },
  Aqua: { vi: 'Xanh ngọc', color: '#06B6D4' },
  Blue: { vi: 'Xanh dương', color: '#3B82F6' },
  Purple: { vi: 'Tím', color: '#8B5CF6' },
  Magenta: { vi: 'Hồng tím', color: '#EC4899' },
};

/** 360-degree hue wheel gradient for Color Grading */
export const HUE_SPECTRUM_GRADIENT: SliderGradientPreset = {
  gradient:
    'linear-gradient(90deg, #EF4444 0%, #F59E0B 17%, #EAB308 33%, #22C55E 50%, #06B6D4 67%, #3B82F6 83%, #EC4899 100%)',
  showCenterTick: false,
};
