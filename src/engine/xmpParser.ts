/**
 * Client-Side TypeScript Adobe Lightroom / Camera Raw (.xmp) Parser.
 * Runs directly in browser / Web Worker with zero backend round-trip.
 */

import { createDefaultXMP, HSL_CHANNELS, XMPParams } from '../types';

function attrFloat(text: string, name: string, fallback = 0): number {
  const re = new RegExp(`crs:${name}="([^"]+)"`, 'i');
  const m = text.match(re);
  if (!m) return fallback;
  const v = parseFloat(m[1]);
  return Number.isNaN(v) ? fallback : v;
}

function attrBool(text: string, name: string, fallback = false): boolean {
  const re = new RegExp(`crs:${name}="([^"]+)"`, 'i');
  const m = text.match(re);
  if (!m) return fallback;
  return m[1].trim().toLowerCase() === 'true';
}

function parseCurvePoints(text: string, tagName: string): Array<[number, number]> {
  const blockRe = new RegExp(`<crs:${tagName}[^>]*>([\\s\\S]*?)<\\/crs:${tagName}>`, 'i');
  const block = text.match(blockRe);
  if (!block) return [];
  const pts: Array<[number, number]> = [];
  const liRe = /<rdf:li[^>]*>\s*([-\d.]+)\s*,\s*([-\d.]+)\s*<\/rdf:li>/gi;
  let m: RegExpExecArray | null;
  while ((m = liRe.exec(block[1])) !== null) {
    const x = parseFloat(m[1]);
    const y = parseFloat(m[2]);
    if (!Number.isNaN(x) && !Number.isNaN(y)) pts.push([x, y]);
  }
  return pts;
}

function parseAltLabel(text: string, tagName: string): string {
  const blockRe = new RegExp(`<crs:${tagName}[^>]*>([\\s\\S]*?)<\\/crs:${tagName}>`, 'i');
  const block = text.match(blockRe);
  if (!block) return '';
  const li = block[1].match(/<rdf:li[^>]*>([^<]+)<\/rdf:li>/i);
  return li ? li[1].trim() : '';
}

export function parseXMPText(
  xmlText: string,
  fallbackName = 'Preset'
): { name: string; group: string; params: XMPParams } {
  const params = createDefaultXMP();

  const incTemp = attrFloat(xmlText, 'IncrementalTemperature', 0);
  const incTint = attrFloat(xmlText, 'IncrementalTint', 0);
  const rawTemp = xmlText.includes('crs:Temperature=') ? attrFloat(xmlText, 'Temperature', 5500) : null;
  const rawTint = xmlText.includes('crs:Tint=') ? attrFloat(xmlText, 'Tint', 0) : null;

  params.temp =
    Math.abs(incTemp) > 1e-3
      ? incTemp
      : rawTemp !== null
      ? Math.max(-100, Math.min(100, (rawTemp - 5500) / 55))
      : 0;
  params.tint =
    Math.abs(incTint) > 1e-3 ? incTint : rawTint !== null ? Math.max(-100, Math.min(100, rawTint)) : 0;

  params.auto_tone = attrBool(xmlText, 'AutoTone', false);
  params.exposure = attrFloat(xmlText, 'Exposure2012', 0);
  params.contrast = attrFloat(xmlText, 'Contrast2012', 0);
  params.highlights = attrFloat(xmlText, 'Highlights2012', 0);
  params.shadows = attrFloat(xmlText, 'Shadows2012', 0);
  params.whites = attrFloat(xmlText, 'Whites2012', 0);
  params.blacks = attrFloat(xmlText, 'Blacks2012', 0);
  params.texture = attrFloat(xmlText, 'Texture', 0);
  params.clarity = attrFloat(xmlText, 'Clarity2012', 0);
  params.dehaze = attrFloat(xmlText, 'Dehaze', 0);
  params.vibrance = attrFloat(xmlText, 'Vibrance', 0);
  params.saturation = attrFloat(xmlText, 'Saturation', 0);

  params.parametric_shadows = attrFloat(xmlText, 'ParametricShadows', 0);
  params.parametric_darks = attrFloat(xmlText, 'ParametricDarks', 0);
  params.parametric_lights = attrFloat(xmlText, 'ParametricLights', 0);
  params.parametric_highlights = attrFloat(xmlText, 'ParametricHighlights', 0);
  params.parametric_shadow_split = attrFloat(xmlText, 'ParametricShadowSplit', 25);
  params.parametric_midtone_split = attrFloat(xmlText, 'ParametricMidtoneSplit', 50);
  params.parametric_highlight_split = attrFloat(xmlText, 'ParametricHighlightSplit', 75);

  params.tone_curve_rgb = parseCurvePoints(xmlText, 'ToneCurvePV2012');
  params.tone_curve_red = parseCurvePoints(xmlText, 'ToneCurvePV2012Red');
  params.tone_curve_green = parseCurvePoints(xmlText, 'ToneCurvePV2012Green');
  params.tone_curve_blue = parseCurvePoints(xmlText, 'ToneCurvePV2012Blue');

  for (const ch of HSL_CHANNELS) {
    params.hsl_hue[ch] = attrFloat(xmlText, `HueAdjustment${ch}`, 0);
    params.hsl_sat[ch] = attrFloat(xmlText, `SaturationAdjustment${ch}`, 0);
    params.hsl_lum[ch] = attrFloat(xmlText, `LuminanceAdjustment${ch}`, 0);
  }

  params.split_shadow_hue = attrFloat(xmlText, 'SplitToningShadowHue', 0);
  params.split_shadow_sat = attrFloat(xmlText, 'SplitToningShadowSaturation', 0);
  params.split_highlight_hue = attrFloat(xmlText, 'SplitToningHighlightHue', 0);
  params.split_highlight_sat = attrFloat(xmlText, 'SplitToningHighlightSaturation', 0);
  params.split_balance = attrFloat(xmlText, 'SplitToningBalance', 0);
  params.cg_midtone_hue = attrFloat(xmlText, 'ColorGradeMidtoneHue', 0);
  params.cg_midtone_sat = attrFloat(xmlText, 'ColorGradeMidtoneSat', 0);
  params.cg_shadow_lum = attrFloat(xmlText, 'ColorGradeShadowLum', 0);
  params.cg_midtone_lum = attrFloat(xmlText, 'ColorGradeMidtoneLum', 0);
  params.cg_highlight_lum = attrFloat(xmlText, 'ColorGradeHighlightLum', 0);
  params.cg_global_hue = attrFloat(xmlText, 'ColorGradeGlobalHue', 0);
  params.cg_global_sat = attrFloat(xmlText, 'ColorGradeGlobalSat', 0);
  params.cg_global_lum = attrFloat(xmlText, 'ColorGradeGlobalLum', 0);

  params.shadow_tint = attrFloat(xmlText, 'ShadowTint', 0);
  params.cal_red_hue = attrFloat(xmlText, 'RedHue', 0);
  params.cal_red_sat = attrFloat(xmlText, 'RedSaturation', 0);
  params.cal_green_hue = attrFloat(xmlText, 'GreenHue', 0);
  params.cal_green_sat = attrFloat(xmlText, 'GreenSaturation', 0);
  params.cal_blue_hue = attrFloat(xmlText, 'BlueHue', 0);
  params.cal_blue_sat = attrFloat(xmlText, 'BlueSaturation', 0);

  params.sharpness = attrFloat(xmlText, 'Sharpness', 0);
  params.sharpen_radius = attrFloat(xmlText, 'SharpenRadius', 1.0);
  params.sharpen_edge_masking = attrFloat(xmlText, 'SharpenEdgeMasking', 0);
  params.luminance_smoothing = attrFloat(xmlText, 'LuminanceSmoothing', 0);
  params.color_noise_reduction = attrFloat(xmlText, 'ColorNoiseReduction', 0);
  params.vignette_amount =
    attrFloat(xmlText, 'PostCropVignetteAmount', 0) || attrFloat(xmlText, 'VignetteAmount', 0);
  params.convert_to_grayscale = attrBool(xmlText, 'ConvertToGrayscale', false);

  const name = parseAltLabel(xmlText, 'Name') || fallbackName.replace(/\.xmp$/i, '');
  const group = parseAltLabel(xmlText, 'Group') || 'Import';

  return { name, group, params };
}
