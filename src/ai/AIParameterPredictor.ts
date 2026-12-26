import {
  AutoDevelopMode,
  AutoDevelopParams,
  createNeutralAutoDevelopParams,
  CustomAutoDevelopPrefs,
  DEFAULT_CUSTOM_PREFS,
  SceneAnalysis,
  SceneMetrics,
} from './types';

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

/**
 * Structured Lightroom-style parameter predictor for all 6 AI Preset Modes:
 * AI Auto, AI Natural, AI Portrait, AI Landscape, AI Cinematic, AI Custom.
 */
export class AIParameterPredictor {
  static predict(
    analysis: SceneAnalysis,
    mode: AutoDevelopMode,
    customPrefs: CustomAutoDevelopPrefs = DEFAULT_CUSTOM_PREFS,
    referenceMetrics?: SceneMetrics | null
  ): AutoDevelopParams {
    const m = analysis.metrics;
    const p = createNeutralAutoDevelopParams();

    // Baseline targets (neutral studio OR matched to a reference photo!)
    const isPortrait =
      mode === 'portrait' ||
      analysis.genre === 'portrait' ||
      analysis.genre === 'backlit_portrait' ||
      analysis.genre === 'indoor_event';

    const targetMid = referenceMetrics ? referenceMetrics.p50 : 0.48;
    const targetSkin =
      referenceMetrics && referenceMetrics.skinMeanLum !== null
        ? referenceMetrics.skinMeanLum
        : 0.54;
    const targetA = referenceMetrics ? referenceMetrics.labACast : 1.4;
    const targetB = referenceMetrics ? referenceMetrics.labBCast : 2.8;

    // 1. Exposure & Backlight
    const isBacklit = analysis.genre === 'backlit_portrait';
    const effMid =
      isPortrait && m.skinMeanLum !== null ? m.skinMeanLum * 0.65 + m.p50 * 0.35 : m.p50;
    const desired = isPortrait ? targetSkin * 0.65 + targetMid * 0.35 : targetMid;

    const evRaw = Math.log2(Math.max(desired, 0.08) / Math.max(effMid, 0.04)) * 0.66;
    p.exposure = Number(clamp(evRaw, -1.35, 1.45).toFixed(2));
    if (Math.abs(p.exposure) < 0.08) p.exposure = 0;

    // 2. Highlights & Shadows
    if (isBacklit) {
      p.shadows = round1(clamp((0.52 - (m.skinMeanLum ?? 0.38)) * 155, 18, 52));
      p.highlights = round1(clamp(-(m.p98 - 0.84) * 230, -58, -16));
    } else {
      if (m.highlightClipPct > 2.0 || m.p98 > 0.94) {
        p.highlights = round1(clamp(-18 - m.highlightClipPct * 4.5, -55, -10));
      }
      if (m.shadowCrushPct > 6.0 || m.p15 < 0.13) {
        p.shadows = round1(clamp(16 + m.shadowCrushPct * 2.2, 12, 46));
      }
    }

    // 3. Contrast, Whites, Blacks, Dehaze & Parametric S-Curve (never flatten hazy indoor flare!)
    p.contrast = round1(clamp(12 + Math.max(0, 0.74 - m.dynamicRange) * 45, 8, 24));
    p.parametric_lights = 9;
    p.parametric_darks = -7;
    p.parametric_highlights = -10;

    if (m.hazeScore > 0.095 || m.p2 > 0.045) {
      p.dehaze = round1(clamp((m.hazeScore - 0.06) * 150 + (m.p2 - 0.03) * 130, 8, 26));
      p.blacks = round1(clamp(-(m.p2 - 0.025) * 240 - 6, -24, -8));
    } else {
      p.blacks = -6;
      p.dehaze = 6;
    }

    p.whites = round1(clamp((0.94 - m.p98) * 120 + 5, 4, 18));

    // 4. White Balance (skin-safe neutralization)
    const bDiff = m.labBCast - targetB;
    const aDiff = m.labACast - targetA;
    p.temp = round1(clamp(-bDiff * 1.4, -26, 26));
    p.tint = round1(clamp(-aDiff * 1.3, -20, 20));
    if (Math.abs(p.temp) < 3) p.temp = 0;
    if (Math.abs(p.tint) < 3) p.tint = 0;

    // 5. Vibrance & Saturation
    if (m.meanSaturation < 0.25) {
      p.vibrance = round1(clamp((0.29 - m.meanSaturation) * 125, 6, 22));
    } else if (m.meanSaturation > 0.56) {
      p.vibrance = round1(clamp(-(m.meanSaturation - 0.52) * 80, -16, -4));
    }

    // 6. Detail & Noise
    if (m.sharpnessScore < 28 && m.noiseScore < 38) {
      p.sharpness = round1(clamp((32 - m.sharpnessScore) * 1.4, 8, 28));
      p.sharpen_edge_masking = isPortrait ? 55 : 25;
    }
    if (m.noiseScore > 34) {
      p.luminance_smoothing = round1(clamp((m.noiseScore - 30) * 0.9, 8, 32));
      p.color_noise_reduction = 20;
    }

    // 7. Apply Mode-Specific Styling & Color Science
    switch (mode) {
      case 'natural':
        p.exposure = Number((p.exposure * 0.82).toFixed(2));
        p.contrast = round1(p.contrast * 0.72);
        p.vibrance = round1(p.vibrance * 0.7);
        p.dehaze = round1(p.dehaze * 0.65);
        p.clarity = 0;
        break;

      case 'portrait':
        p.highlights = Math.min(p.highlights, -10);
        p.shadows = Math.max(p.shadows, 10);
        p.clarity = -4; // Gentle flattering skin micro-contrast
        p.texture = 4;
        p.hsl_lum.Orange = 8; // Luminous clean skin tone
        p.hsl_sat.Orange = -4;
        p.hsl_sat.Red = -3;
        p.sharpen_edge_masking = 65;
        break;

      case 'landscape':
        p.contrast = round1(clamp(p.contrast + 8, -100, 100));
        p.clarity = 12;
        p.dehaze = round1(clamp(p.dehaze + 8, -100, 100));
        p.vibrance = round1(clamp(p.vibrance + 12, -100, 100));
        p.hsl_sat.Blue = 12;
        p.hsl_lum.Blue = -8; // Richer sky
        p.hsl_sat.Green = 10;
        p.hsl_hue.Green = 6;
        break;

      case 'cinematic':
        p.contrast = round1(clamp(p.contrast + 12, -100, 100));
        p.highlights = round1(clamp(p.highlights - 12, -100, 100));
        p.blacks = round1(clamp(p.blacks - 6, -100, 100));
        p.vibrance = round1(clamp(p.vibrance + 4, -100, 100));
        p.saturation = -6;
        p.vignette_amount = -14;
        p.split_shadow_hue = 208; // Cool teal shadows
        p.split_shadow_sat = 14;
        p.split_highlight_hue = 38; // Warm golden highlights
        p.split_highlight_sat = 12;
        p.split_balance = -10;
        break;

      case 'custom': {
        const s = clamp(customPrefs.strength, 0.3, 1.5);
        p.exposure = Number(clamp(p.exposure * s, -2.5, 2.5).toFixed(2));
        p.contrast = round1(clamp(p.contrast * s + customPrefs.contrastBias, -100, 100));
        p.highlights = round1(clamp(p.highlights * s, -100, 100));
        p.shadows = round1(clamp(p.shadows * s, -100, 100));
        p.temp = round1(clamp(p.temp * s + customPrefs.warmthBias, -100, 100));
        p.vibrance = round1(clamp(p.vibrance * s + customPrefs.vibranceBias, -100, 100));
        break;
      }

      case 'auto':
      default:
        if (isPortrait) {
          p.hsl_lum.Orange = 5;
          p.clarity = -2;
        } else if (analysis.genre === 'landscape') {
          p.clarity = 6;
          p.hsl_lum.Blue = -4;
        }
        break;
    }

    return p;
  }

  /**
   * Scales an existing parameter set by a factor (used by ParameterOptimizer to explore candidates).
   */
  static scaleParams(src: AutoDevelopParams, factor: number): AutoDevelopParams {
    const sc = (v: number) => Math.round(v * factor * 10) / 10;
    const out: AutoDevelopParams = {
      ...src,
      exposure: Number((src.exposure * factor).toFixed(2)),
      contrast: sc(src.contrast),
      highlights: sc(src.highlights),
      shadows: sc(src.shadows),
      whites: sc(src.whites),
      blacks: sc(src.blacks),
      temp: sc(src.temp),
      tint: sc(src.tint),
      vibrance: sc(src.vibrance),
      saturation: sc(src.saturation),
      texture: sc(src.texture),
      clarity: sc(src.clarity),
      dehaze: sc(src.dehaze),
      vignette_amount: sc(src.vignette_amount),
      sharpness: sc(src.sharpness),
      split_shadow_sat: sc(src.split_shadow_sat),
      split_highlight_sat: sc(src.split_highlight_sat),
      hsl_hue: { ...src.hsl_hue },
      hsl_sat: { ...src.hsl_sat },
      hsl_lum: { ...src.hsl_lum },
    };
    (Object.keys(out.hsl_hue) as Array<keyof typeof out.hsl_hue>).forEach((ch) => {
      out.hsl_hue[ch] = sc(src.hsl_hue[ch]);
      out.hsl_sat[ch] = sc(src.hsl_sat[ch]);
      out.hsl_lum[ch] = sc(src.hsl_lum[ch]);
    });
    return out;
  }
}
