/**
 * Canonical Linear-Light & Perceptual OKLab Color Science Specification (v2.0) for mgPhoto.
 *
 * Implements the EXACT same IEEE-754 floating-point color matrices, Bradford LMS chromatic
 * adaptation, linear-light exposure & highlight shoulder recovery, monotone Fritsch-Carlson
 * PCHIP tone curves, 8-channel perceptual OKLab Color Mixer, 3D Point Color, and 3-Way OKLab
 * Color Grading as `backend/core/color_engine.py` and `backend/core/icc_manager.py`.
 */

import { converter, formatHex } from 'culori';
import { CameraProfileId, HSL_CHANNELS, PointColorSwatch, XMPParams } from '../types';

const toRgb = converter('rgb');

export type Mat3 = [
  [number, number, number],
  [number, number, number],
  [number, number, number],
];

// ==============================================================================
// Canonical CIE XYZ (D65), Linear Rec.2020, and OKLab Matrices (8-digit parity)
// ==============================================================================

export const M_LIN_SRGB_TO_REC2020: Mat3 = [
  [0.62750375, 0.3292755, 0.04330266],
  [0.06910838, 0.9195192, 0.01135963],
  [0.01639405, 0.08801124, 0.8953803],
];

export const M_LIN_REC2020_TO_SRGB: Mat3 = [
  [1.660227, -0.58754784, -0.07283824],
  [-0.12455353, 1.1329261, -0.00834966],
  [-0.01815511, -0.100603, 1.1189982],
];

export const M_LIN_REC2020_TO_ADOBE: Mat3 = [
  [1.1518548, -0.09749272, -0.05446952],
  [-0.12455339, 1.1329261, -0.0083497],
  [-0.02253563, -0.04981799, 1.0725847],
];

export const M_LIN_ADOBE_TO_SRGB: Mat3 = [
  [1.3982834, -0.39828312, 0.0],
  [0.0, 1.0, 0.0],
  [0.0, -0.04293829, 1.04293825],
];

export const M_LIN_REC2020_TO_P3: Mat3 = [
  [1.3435783, -0.28217977, -0.06139857],
  [-0.06529757, 1.075788, -0.01049047],
  [0.00282179, -0.01959851, 1.0167767],
];

export const M_LIN_P3_TO_SRGB: Mat3 = [
  [1.22474527, -0.22490439, 0.0],
  [-0.04205797, 1.04208095, 0.0],
  [-0.01964227, -0.07865486, 1.0985372],
];

export const M_REC2020_TO_XYZ_D65: Mat3 = [
  [0.636958, 0.1446169, 0.168881],
  [0.2627002, 0.6779981, 0.0593017],
  [0.0, 0.0280727, 1.0609851],
];

export const M_XYZ_D65_TO_REC2020: Mat3 = [
  [1.71665131, -0.35567078, -0.25336634],
  [-0.66668434, 1.61648116, 0.01576859],
  [0.01763986, -0.04277062, 0.94210308],
];

export const M_BRADFORD: Mat3 = [
  [0.8951, 0.2664, -0.1614],
  [-0.7502, 1.7135, 0.0367],
  [0.0389, -0.0685, 1.0296],
];

export const M_BRADFORD_INV: Mat3 = [
  [0.9869929, -0.1470543, 0.1599627],
  [0.4323053, 0.5183603, 0.0492912],
  [-0.0085287, 0.0400428, 0.9684867],
];

export const M1_REC2020: Mat3 = [
  [0.61664507, 0.36024968, 0.02306429],
  [0.26507456, 0.63587439, 0.09905871],
  [0.10007572, 0.20390696, 0.69616096],
];

export const M1_REC2020_INV: Mat3 = [
  [2.1403233, -1.24673202, 0.10649064],
  [-0.88466373, 2.16314084, -0.27848991],
  [-0.0485596, -0.45436599, 1.50271124],
];

export const M2_OKLAB: Mat3 = [
  [0.21045426, 0.79361779, -0.00407205],
  [1.9779985, -2.42859221, 0.45059371],
  [0.02590404, 0.78277177, -0.80867577],
];

export const M2_OKLAB_INV: Mat3 = [
  [1.0, 0.39633779, 0.21580376],
  [1.0, -0.10556134, -0.06385417],
  [1.0, -0.08948418, -1.29148554],
];

export const REC2020_LUMA_WEIGHTS: [number, number, number] = [0.2627002, 0.6779981, 0.0593017];
export const WHITE_D65_XYZ: [number, number, number] = [0.95047, 1.0, 1.08883];

export const OKLAB_HSL_CENTERS: Record<string, [number, number]> = {
  Red: [28.0, 28.0],
  Orange: [56.0, 34.0],
  Yellow: [105.0, 38.0],
  Green: [144.0, 44.0],
  Aqua: [195.0, 44.0],
  Blue: [262.0, 46.0],
  Purple: [300.0, 34.0],
  Magenta: [340.0, 34.0],
};

// ==============================================================================
// Core Math Primitives
// ==============================================================================

export function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

export function smoothstepScalar(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / Math.max(e1 - e0, 1e-6));
  return t * t * (3 - 2 * t);
}

export function srgbEotf(x: number): number {
  const ax = Math.abs(x);
  const v = ax <= 0.04045 ? ax / 12.92 : Math.pow((ax + 0.055) / 1.055, 2.4);
  return x >= 0 ? v : -v;
}

export function srgbOetf(x: number): number {
  const c = clamp01(x);
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

export function mulMat3Vec3(m: Mat3, v: [number, number, number]): [number, number, number] {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

export function mulMat3(a: Mat3, b: Mat3): Mat3 {
  const out: Mat3 = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r][c] = a[r][0] * b[0][c] + a[r][1] * b[1][c] + a[r][2] * b[2][c];
    }
  }
  return out;
}

/** Convert row-major 3x3 matrix to WebGL column-major Float32Array(9) */
export function mat3ToGlslColMajor(m: Mat3): Float32Array {
  const out = new Float32Array(9);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[c * 3 + r] = m[r][c];
    }
  }
  return out;
}

export function linearRec2020ToOklab(rgb: [number, number, number]): [number, number, number] {
  const lms = mulMat3Vec3(M1_REC2020, rgb);
  const c0 = Math.cbrt(Math.max(0, lms[0]));
  const c1 = Math.cbrt(Math.max(0, lms[1]));
  const c2 = Math.cbrt(Math.max(0, lms[2]));
  return mulMat3Vec3(M2_OKLAB, [c0, c1, c2]);
}

export function oklabToLinearRec2020(lab: [number, number, number]): [number, number, number] {
  const lmsC = mulMat3Vec3(M2_OKLAB_INV, lab);
  const lms: [number, number, number] = [
    lmsC[0] * lmsC[0] * lmsC[0],
    lmsC[1] * lmsC[1] * lmsC[1],
    lmsC[2] * lmsC[2] * lmsC[2],
  ];
  const lin = mulMat3Vec3(M1_REC2020_INV, lms);
  return [Math.max(0, lin[0]), Math.max(0, lin[1]), Math.max(0, lin[2])];
}

// ==============================================================================
// Stage 6: Camera Profile & Bradford LMS Chromatic Adaptation White Balance
// ==============================================================================

export function computeCameraProfileMatrix(profile?: CameraProfileId | string): Mat3 {
  const p = (profile || 'camera_standard').toLowerCase();
  const lw = REC2020_LUMA_WEIGHTS;
  if (p === 'camera_neutral') {
    return [
      [0.92 + 0.08 * lw[0], 0.08 * lw[1], 0.08 * lw[2]],
      [0.08 * lw[0], 0.92 + 0.08 * lw[1], 0.08 * lw[2]],
      [0.08 * lw[0], 0.08 * lw[1], 0.92 + 0.08 * lw[2]],
    ];
  }
  if (p === 'camera_faithful') {
    return [
      [0.97 + 0.03 * lw[0], 0.03 * lw[1], 0.03 * lw[2]],
      [0.03 * lw[0], 0.97 + 0.03 * lw[1], 0.03 * lw[2]],
      [0.03 * lw[0], 0.03 * lw[1], 0.97 + 0.03 * lw[2]],
    ];
  }
  if (p === 'camera_vivid') {
    return [
      [1.08, -0.05, -0.03],
      [-0.04, 1.07, -0.03],
      [-0.03, -0.05, 1.08],
    ];
  }
  if (p === 'camera_portrait') {
    return [
      [1.03, -0.01, -0.02],
      [0.01, 0.98, 0.01],
      [-0.02, -0.01, 1.03],
    ];
  }
  if (p === 'camera_landscape') {
    return [
      [1.04, -0.02, -0.02],
      [-0.03, 1.08, -0.05],
      [-0.03, -0.03, 1.06],
    ];
  }
  return [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
}

export function computeBradfordWBMatrix(temp: number, tint: number): Mat3 {
  if (Math.abs(temp) < 1e-4 && Math.abs(tint) < 1e-4) {
    return [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
  }
  const t = Math.max(-100, Math.min(100, temp)) / 100;
  const g = Math.max(-100, Math.min(100, tint)) / 100;

  const [x0, y0, z0] = WHITE_D65_XYZ;
  const d0 = x0 + 15 * y0 + 3 * z0;
  const u0 = (4 * x0) / d0;
  const v0 = (6 * y0) / d0;

  const tx = 0.8584;
  const ty = 0.513;
  const nx = 0.513;
  const ny = -0.8584;

  const uDst = u0 + t * 0.044 * tx + g * 0.028 * nx;
  const vDst = v0 + t * 0.044 * ty + g * 0.028 * ny;

  const denom = Math.max(2 * uDst - 8 * vDst + 4, 1e-6);
  const xDst = (3 * uDst) / denom;
  const yDst = Math.max((2 * vDst) / denom, 1e-6);
  const xyzDst: [number, number, number] = [
    xDst / yDst,
    1.0,
    Math.max(0.01, (1 - xDst - yDst) / yDst),
  ];

  const lmsSrc = mulMat3Vec3(M_BRADFORD, WHITE_D65_XYZ);
  const lmsDst = mulMat3Vec3(M_BRADFORD, xyzDst);
  const diagMat: Mat3 = [
    [lmsDst[0] / Math.max(lmsSrc[0], 1e-12), 0, 0],
    [0, lmsDst[1] / Math.max(lmsSrc[1], 1e-12), 0],
    [0, 0, lmsDst[2] / Math.max(lmsSrc[2], 1e-12)],
  ];
  const adaptXyz = mulMat3(M_BRADFORD_INV, mulMat3(diagMat, M_BRADFORD));
  const mWb = mulMat3(M_XYZ_D65_TO_REC2020, mulMat3(adaptXyz, M_REC2020_TO_XYZ_D65));

  const whiteRgb = mulMat3Vec3(mWb, [1, 1, 1]);
  const lum =
    whiteRgb[0] * REC2020_LUMA_WEIGHTS[0] +
    whiteRgb[1] * REC2020_LUMA_WEIGHTS[1] +
    whiteRgb[2] * REC2020_LUMA_WEIGHTS[2];
  const invLum = lum > 1e-6 ? 1 / lum : 1;
  return [
    [mWb[0][0] * invLum, mWb[0][1] * invLum, mWb[0][2] * invLum],
    [mWb[1][0] * invLum, mWb[1][1] * invLum, mWb[1][2] * invLum],
    [mWb[2][0] * invLum, mWb[2][1] * invLum, mWb[2][2] * invLum],
  ];
}

// Legacy helper retained for external callers if any
export function computePerceptualWBGains(temp: number, tint: number): [number, number, number] {
  const m = computeBradfordWBMatrix(temp, tint);
  return mulMat3Vec3(m, [1, 1, 1]);
}

// ==============================================================================
// Stage 7: Linear-Light Exposure, Highlight Roll-Off, & Luminance-Ratio Basic Tone
// ==============================================================================

export function evalToneLuminanceScalar(
  yIn: number,
  exposure: number,
  contrast: number,
  highlights: number,
  shadows: number,
  whites: number,
  blacks: number
): number {
  const y = Math.max(0, yIn) * Math.pow(2, exposure);
  const hl = Math.max(-1, Math.min(1, highlights / 100));
  const sh = Math.max(-1, Math.min(1, shadows / 100));
  const wh = Math.max(-1, Math.min(1, whites / 100));
  const bl = Math.max(-1, Math.min(1, blacks / 100));
  const ct = Math.max(-1, Math.min(1, contrast / 100));

  const knee = hl < 0 ? 0.72 : 0.88;
  let yComp = y;
  if (y > knee) {
    const span = 1 - knee;
    const headroomScale = hl < 0 ? span * (1 - 1.35 * hl) : span * 1.15;
    yComp = knee + span * Math.tanh((y - knee) / Math.max(headroomScale, 0.08));
  }

  const lVal = srgbOetf(clamp01(yComp));
  const wSh =
    (1 - smoothstepScalar(0.0, 0.62, lVal)) * (0.25 + 0.75 * smoothstepScalar(0.0, 0.05, lVal));
  const wHl =
    smoothstepScalar(0.36, 0.96, lVal) * (1 - 0.3 * smoothstepScalar(0.93, 1.0, lVal));
  const wWh = Math.pow(smoothstepScalar(0.52, 1.0, lVal), 1.25);
  const wBl = Math.pow(1 - smoothstepScalar(0.0, 0.38, lVal), 1.35);

  const l1 = clamp01(
    lVal + sh * 0.28 * wSh + hl * 0.25 * wHl + wh * 0.22 * wWh + bl * 0.2 * wBl
  );

  const l2 = Math.abs(ct) > 1e-4 ? clamp01(l1 - ct * 0.12 * Math.sin(2 * Math.PI * l1)) : l1;
  return srgbEotf(l2);
}

/** Build 1024x1 RGBA float32 LUT texture data (R = target linear luminance Y_out) */
export function buildToneLuminanceRgbaFloatLUT(
  exposure: number,
  contrast: number,
  highlights: number,
  shadows: number,
  whites: number,
  blacks: number,
  size = 1024
): Float32Array {
  const data = new Float32Array(size * 4);
  for (let i = 0; i < size; i++) {
    const u = i / (size - 1);
    const yIn = u < 0.9999 ? u / Math.max(1 - u, 1e-4) : 10000.0;
    const yOut = evalToneLuminanceScalar(yIn, exposure, contrast, highlights, shadows, whites, blacks);
    data[i * 4 + 0] = yOut;
    data[i * 4 + 1] = 0;
    data[i * 4 + 2] = 0;
    data[i * 4 + 3] = 1;
  }
  return data;
}

// ==============================================================================
// Stage 9: Monotone Fritsch-Carlson PCHIP Tone Curves (1024-entry float32)
// ==============================================================================

export function evalMonotonePchipLUT(
  points: Array<[number, number]>,
  size = 1024
): Float32Array | null {
  if (!points || points.length < 2) return null;
  const sorted = [...points].sort((a, b) => a[0] - b[0]);
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [px, py] of sorted) {
    const nx = clamp01(px / 255);
    const ny = clamp01(py / 255);
    if (xs.length === 0 || nx > xs[xs.length - 1] + 1e-5) {
      xs.push(nx);
      ys.push(ny);
    } else {
      ys[ys.length - 1] = ny;
    }
  }
  if (xs.length < 2) return null;
  if (xs[0] > 0) {
    xs.unshift(0);
    ys.unshift(ys[0]);
  }
  if (xs[xs.length - 1] < 1) {
    xs.push(1);
    ys.push(ys[ys.length - 1]);
  }

  const n = xs.length;
  const h: number[] = [];
  const delta: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    h.push(xs[i + 1] - xs[i]);
    delta.push((ys[i + 1] - ys[i]) / Math.max(h[i], 1e-6));
  }

  const m = new Array<number>(n).fill(0);
  m[0] = delta[0];
  m[n - 1] = delta[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (delta[i - 1] * delta[i] <= 0) {
      m[i] = 0;
    } else {
      const w1 = 2 * h[i] + h[i - 1];
      const w2 = h[i] + 2 * h[i - 1];
      m[i] = (w1 + w2) / (w1 / delta[i - 1] + w2 / delta[i]);
    }
  }
  for (const idx of [0, n - 1]) {
    const dRef = idx === 0 ? delta[0] : delta[n - 2];
    if (m[idx] * dRef <= 0) m[idx] = 0;
    else if (Math.abs(m[idx]) > 3 * Math.abs(dRef)) m[idx] = 3 * dRef;
  }

  const lut = new Float32Array(size);
  let seg = 0;
  for (let i = 0; i < size; i++) {
    const x = i / (size - 1);
    while (seg < n - 2 && x > xs[seg + 1]) seg++;
    const hi = Math.max(h[seg], 1e-6);
    const t = clamp01((x - xs[seg]) / hi);
    const t2 = t * t;
    const t3 = t2 * t;
    lut[i] = clamp01(
      (2 * t3 - 3 * t2 + 1) * ys[seg] +
        (t3 - 2 * t2 + t) * hi * m[seg] +
        (-2 * t3 + 3 * t2) * ys[seg + 1] +
        (t3 - t2) * hi * m[seg + 1]
    );
  }
  return lut;
}

function sampleFloatLut(lut: Float32Array, u01: number): number {
  const n = lut.length - 1;
  const pos = clamp01(u01) * n;
  const i0 = Math.min(n, Math.floor(pos));
  const i1 = Math.min(n, i0 + 1);
  const fr = pos - i0;
  return lut[i0] * (1 - fr) + lut[i1] * fr;
}

export function buildCombinedCurveRgbaFloatLUT(
  params: XMPParams,
  size = 1024
): { hasCurve: boolean; data: Float32Array | null } {
  const hasParam =
    Math.abs(params.parametric_shadows) > 0.1 ||
    Math.abs(params.parametric_darks) > 0.1 ||
    Math.abs(params.parametric_lights) > 0.1 ||
    Math.abs(params.parametric_highlights) > 0.1;

  const lutRgb = evalMonotonePchipLUT(params.tone_curve_rgb, size);
  const lutR = evalMonotonePchipLUT(params.tone_curve_red, size);
  const lutG = evalMonotonePchipLUT(params.tone_curve_green, size);
  const lutB = evalMonotonePchipLUT(params.tone_curve_blue, size);
  const hasCurve = hasParam || !!lutRgb || !!lutR || !!lutG || !!lutB;
  if (!hasCurve) return { hasCurve: false, data: null };

  const s1 = (params.parametric_shadow_split || 25) / 100;
  const s2 = (params.parametric_midtone_split || 50) / 100;
  const s3 = (params.parametric_highlight_split || 75) / 100;
  const out = new Float32Array(size * 4);

  for (let i = 0; i < size; i++) {
    let base = i / (size - 1);
    if (hasParam) {
      const wSh = Math.exp(-0.5 * Math.pow((base - s1 * 0.5) / Math.max(s1 * 0.55, 0.08), 2));
      const wDk = Math.exp(-0.5 * Math.pow((base - (s1 + s2) * 0.5) / Math.max((s2 - s1) * 0.6, 0.08), 2));
      const wLt = Math.exp(-0.5 * Math.pow((base - (s2 + s3) * 0.5) / Math.max((s3 - s2) * 0.6, 0.08), 2));
      const wHi = Math.exp(-0.5 * Math.pow((base - (s3 + 1) * 0.5) / Math.max((1 - s3) * 0.55, 0.08), 2));
      const pin = Math.sin(Math.PI * base);
      const d =
        ((params.parametric_shadows / 100) * wSh +
          (params.parametric_darks / 100) * wDk +
          (params.parametric_lights / 100) * wLt +
          (params.parametric_highlights / 100) * wHi) *
        0.16 *
        pin;
      base = clamp01(base + d);
    }
    if (lutRgb) base = sampleFloatLut(lutRgb, base);
    out[i * 4 + 0] = lutR ? sampleFloatLut(lutR, base) : base;
    out[i * 4 + 1] = lutG ? sampleFloatLut(lutG, base) : base;
    out[i * 4 + 2] = lutB ? sampleFloatLut(lutB, base) : base;
    out[i * 4 + 3] = 1;
  }
  return { hasCurve: true, data: out };
}

// ==============================================================================
// Stage 10 & 11: OKLab 8-Channel Color Mixer, Point Color, & 3-Way Grading
// ==============================================================================

export function buildOklabHslRgbaFloatLUT(
  params: XMPParams,
  bins = 720
): { hasHSL: boolean; data: Float32Array | null } {
  const hasHSL = HSL_CHANNELS.some(
    (ch) =>
      Math.abs(params.hsl_hue[ch] || 0) > 0.1 ||
      Math.abs(params.hsl_sat[ch] || 0) > 0.1 ||
      Math.abs(params.hsl_lum[ch] || 0) > 0.1
  );
  if (!hasHSL) return { hasHSL: false, data: null };

  const out = new Float32Array(bins * 4);
  for (let b = 0; b < bins; b++) {
    const deg = (b * 360) / bins;
    let dh = 0;
    let ds = 0;
    let dl = 0;
    for (const ch of HSL_CHANNELS) {
      const ha = params.hsl_hue[ch] || 0;
      const sa = params.hsl_sat[ch] || 0;
      const la = params.hsl_lum[ch] || 0;
      if (Math.abs(ha) < 0.1 && Math.abs(sa) < 0.1 && Math.abs(la) < 0.1) continue;
      const [center, width] = OKLAB_HSL_CENTERS[ch];
      const dist = Math.abs(((((deg - center + 180) % 360) + 360) % 360) - 180);
      if (dist >= width) continue;
      const w = 0.5 * (1 - Math.cos(Math.PI * (1 - dist / width)));
      dh += w * (ha / 100) * 30.0;
      ds += w * (sa / 100);
      dl += w * (la / 100) * 0.22;
    }
    out[b * 4 + 0] = dh;
    out[b * 4 + 1] = ds;
    out[b * 4 + 2] = dl;
    out[b * 4 + 3] = 1;
  }
  return { hasHSL: true, data: out };
}

export function gradingWheelToOklabAB(hueDeg: number, satPct: number): [number, number] {
  const s = clamp01(satPct / 100);
  if (s <= 1e-4) return [0, 0];
  const h = ((hueDeg % 360) + 360) % 360;
  const h6 = h / 60;
  const x = 1 - Math.abs((h6 % 2) - 1);
  let r = 0,
    g = 0,
    b = 0;
  if (h6 < 1) [r, g, b] = [1, x, 0];
  else if (h6 < 2) [r, g, b] = [x, 1, 0];
  else if (h6 < 3) [r, g, b] = [0, 1, x];
  else if (h6 < 4) [r, g, b] = [0, x, 1];
  else if (h6 < 5) [r, g, b] = [x, 0, 1];
  else [r, g, b] = [1, 0, x];

  const linSrgb: [number, number, number] = [srgbEotf(r), srgbEotf(g), srgbEotf(b)];
  const lin2020 = mulMat3Vec3(M_LIN_SRGB_TO_REC2020, linSrgb);
  const lab = linearRec2020ToOklab(lin2020);
  const norm = Math.max(Math.hypot(lab[1], lab[2]), 1e-6);
  const mag = 0.075 * s;
  return [(lab[1] / norm) * mag, (lab[2] / norm) * mag];
}

export function gradingHueSatToRgb(
  hueDeg: number,
  satPct: number
): { rgb: [number, number, number]; hex: string } {
  const h = ((hueDeg % 360) + 360) % 360;
  const s = clamp01(satPct / 100);
  const col = toRgb({
    mode: 'oklch',
    l: 0.72,
    c: 0.2 * Math.max(0.12, s),
    h,
  });
  const r = clamp01(col?.r ?? 0.5);
  const g = clamp01(col?.g ?? 0.5);
  const b = clamp01(col?.b ?? 0.5);
  const hex = formatHex({ mode: 'rgb', r, g, b }) || '#888888';
  return { rgb: [r, g, b], hex };
}

export function samplePointColorFromSrgb(
  r01: number,
  g01: number,
  b01: number
): { src_hue: number; src_sat: number; src_lum: number; hex: string } {
  const linSrgb: [number, number, number] = [srgbEotf(r01), srgbEotf(g01), srgbEotf(b01)];
  const lin2020 = mulMat3Vec3(M_LIN_SRGB_TO_REC2020, linSrgb);
  const lab = linearRec2020ToOklab(lin2020);
  const lOk = clamp01(lab[0]);
  const cOk = Math.hypot(lab[1], lab[2]);
  const hDeg = ((Math.atan2(lab[2], lab[1]) * 180) / Math.PI + 360) % 360;
  return {
    src_hue: +hDeg.toFixed(1),
    src_sat: +(clamp01(cOk / 0.3) * 100).toFixed(1),
    src_lum: +(lOk * 100).toFixed(1),
    hex: formatHex({ mode: 'rgb', r: clamp01(r01), g: clamp01(g01), b: clamp01(b01) }) || '#3B82F6',
  };
}

export function pointColorSwatchToHex(pc: Pick<PointColorSwatch, 'src_hue' | 'src_sat' | 'src_lum' | 'hue_shift' | 'sat_shift' | 'lum_shift'>): {
  sourceHex: string;
  targetHex: string;
} {
  const l0 = clamp01(pc.src_lum / 100);
  const c0 = clamp01(pc.src_sat / 100) * 0.3;
  const h0Rad = (pc.src_hue * Math.PI) / 180;
  const srcLin2020 = oklabToLinearRec2020([l0, c0 * Math.cos(h0Rad), c0 * Math.sin(h0Rad)]);
  const srcSrgbLin = mulMat3Vec3(M_LIN_REC2020_TO_SRGB, srcLin2020);
  const sourceHex =
    formatHex({
      mode: 'rgb',
      r: srgbOetf(srcSrgbLin[0]),
      g: srgbOetf(srcSrgbLin[1]),
      b: srgbOetf(srcSrgbLin[2]),
    }) || '#3B82F6';

  const h1Rad = (((pc.src_hue + pc.hue_shift * 0.45 + 360) % 360) * Math.PI) / 180;
  const c1 = Math.max(0, c0 * Math.max(0, 1 + pc.sat_shift / 100));
  const l1 = clamp01(l0 + (pc.lum_shift / 100) * 0.2);
  const dstLin2020 = oklabToLinearRec2020([l1, c1 * Math.cos(h1Rad), c1 * Math.sin(h1Rad)]);
  const dstSrgbLin = mulMat3Vec3(M_LIN_REC2020_TO_SRGB, dstLin2020);
  const targetHex =
    formatHex({
      mode: 'rgb',
      r: srgbOetf(dstSrgbLin[0]),
      g: srgbOetf(dstSrgbLin[1]),
      b: srgbOetf(dstSrgbLin[2]),
    }) || sourceHex;

  return { sourceHex, targetHex };
}

export function hslChannelHex(hueDeg: number): string {
  const rgb = toRgb({ mode: 'hsl', h: ((hueDeg % 360) + 360) % 360, s: 0.78, l: 0.54 });
  return formatHex(rgb) || '#3B82F6';
}

export function gamutCompressLinearRgb(c: [number, number, number]): [number, number, number] {
  const y = 0.2126729 * c[0] + 0.7151522 * c[1] + 0.072175 * c[2];
  const yc = clamp01(y);
  const d0 = c[0] - yc;
  const d1 = c[1] - yc;
  const d2 = c[2] - yc;
  let t = 1.0;
  for (const d of [d0, d1, d2]) {
    if (d < -1e-6) t = Math.min(t, -yc / d);
    else if (d > 1e-6) t = Math.min(t, (1 - yc) / d);
  }
  t = clamp01(t);
  return [clamp01(yc + d0 * t), clamp01(yc + d1 * t), clamp01(yc + d2 * t)];
}

/**
 * Pure TypeScript reference evaluator of the Canonical 12-Stage Pipeline (matching WebGL2 GLSL
 * and Python `color_engine.py`) for deterministic numerical parity & ΔE2000 validation.
 */
export function evaluateCanonicalColorPixel(
  srgbIn: [number, number, number],
  params: XMPParams,
  presetAmount = 100
): [number, number, number] {
  const origLinSrgb: [number, number, number] = [
    srgbEotf(srgbIn[0]),
    srgbEotf(srgbIn[1]),
    srgbEotf(srgbIn[2]),
  ];
  const origWorkRaw = mulMat3Vec3(M_LIN_SRGB_TO_REC2020, origLinSrgb);
  const origWork: [number, number, number] = [
    Math.max(0, origWorkRaw[0]),
    Math.max(0, origWorkRaw[1]),
    Math.max(0, origWorkRaw[2]),
  ];

  const amt = clamp01(presetAmount / 100);
  if (amt <= 0.001) {
    return [clamp01(srgbIn[0]), clamp01(srgbIn[1]), clamp01(srgbIn[2])];
  }

  let c: [number, number, number] = [origWork[0], origWork[1], origWork[2]];

  // 1. Camera Profile + Bradford LMS White Balance
  const camMat = computeCameraProfileMatrix(params.camera_profile);
  c = mulMat3Vec3(camMat, c);
  c = [Math.max(0, c[0]), Math.max(0, c[1]), Math.max(0, c[2])];

  const wbMat = computeBradfordWBMatrix(params.temp, params.tint);
  c = mulMat3Vec3(wbMat, c);
  c = [Math.max(0, c[0]), Math.max(0, c[1]), Math.max(0, c[2])];

  if (params.auto_tone) {
    c = [
      srgbEotf(clamp01(srgbOetf(clamp01(c[0])) * 1.06 - 0.015)),
      srgbEotf(clamp01(srgbOetf(clamp01(c[1])) * 1.06 - 0.015)),
      srgbEotf(clamp01(srgbOetf(clamp01(c[2])) * 1.06 - 0.015)),
    ];
  }

  // 2. Linear-light Exposure + Highlight Shoulder + Luminance-Ratio Tone
  if (
    Math.abs(params.exposure) > 1e-4 ||
    Math.abs(params.contrast) > 1e-3 ||
    Math.abs(params.highlights) > 0.1 ||
    Math.abs(params.shadows) > 0.1 ||
    Math.abs(params.whites) > 0.1 ||
    Math.abs(params.blacks) > 0.1
  ) {
    const yIn = Math.max(
      0,
      c[0] * REC2020_LUMA_WEIGHTS[0] +
        c[1] * REC2020_LUMA_WEIGHTS[1] +
        c[2] * REC2020_LUMA_WEIGHTS[2]
    );
    const yOut = evalToneLuminanceScalar(
      yIn,
      params.exposure,
      params.contrast,
      params.highlights,
      params.shadows,
      params.whites,
      params.blacks
    );
    const ySafe = Math.max(yIn, 1e-5);
    const ratio = yOut / ySafe;
    const dy = yOut - yIn;
    c = [
      Math.max(0, c[0] * ratio * 0.78 + Math.max(0, c[0] + dy) * 0.22),
      Math.max(0, c[1] * ratio * 0.78 + Math.max(0, c[1] + dy) * 0.22),
      Math.max(0, c[2] * ratio * 0.78 + Math.max(0, c[2] + dy) * 0.22),
    ];
  }

  // 3. Dehaze (pixel-local term) & OKLab Vibrance / Saturation
  if (Math.abs(params.dehaze) > 0.1) {
    const d = Math.max(-1, Math.min(1, params.dehaze / 100));
    const y = Math.min(
      1.5,
      Math.max(
        0,
        c[0] * REC2020_LUMA_WEIGHTS[0] +
          c[1] * REC2020_LUMA_WEIGHTS[1] +
          c[2] * REC2020_LUMA_WEIGHTS[2]
      )
    );
    const lPer = srgbOetf(clamp01(y));
    let lNew = lPer;
    if (d > 0) {
      const dark = Math.min(clamp01(c[0]), clamp01(c[1]), clamp01(c[2]));
      const tMap = Math.max(0.38, Math.min(1, 1 - d * 0.52 * srgbOetf(dark)));
      lNew = clamp01((lPer - 0.14 * d) / tMap);
    } else {
      lNew = clamp01(lPer * (1 + d * 0.22) - d * 0.14);
    }
    const gain = srgbEotf(lNew) / Math.max(y, 1e-4);
    c = [Math.max(0, c[0] * gain), Math.max(0, c[1] * gain), Math.max(0, c[2] * gain)];
  }

  if (Math.abs(params.vibrance) > 0.1 || Math.abs(params.saturation) > 0.1) {
    const lab = linearRec2020ToOklab(c);
    const chroma = Math.hypot(lab[1], lab[2]);
    const normC = clamp01(chroma / 0.28);
    let scale = 1.0;
    if (Math.abs(params.vibrance) > 0.1) {
      const vib = Math.max(-1, Math.min(1, params.vibrance / 100));
      let skinProt = 0;
      if (vib > 0) {
        const hDeg = ((Math.atan2(lab[2], lab[1]) * 180) / Math.PI + 360) % 360;
        const skinDist = Math.abs(((((hDeg - 55 + 180) % 360) + 360) % 360) - 180);
        skinProt = 0.45 * Math.exp(-0.5 * Math.pow(skinDist / 22, 2));
      }
      const wVib = (1 - normC) * (1 - 0.35 * normC) * (1 - skinProt);
      scale *= Math.max(0, 1 + vib * 0.75 * wVib);
    }
    if (Math.abs(params.saturation) > 0.1) {
      scale *= Math.max(0, 1 + Math.max(-1, Math.min(1, params.saturation / 100)));
    }
    c = oklabToLinearRec2020([lab[0], lab[1] * scale, lab[2] * scale]);
  }

  // 4. Camera Calibration
  if (
    Math.abs(params.cal_red_hue) > 0.1 ||
    Math.abs(params.cal_red_sat) > 0.1 ||
    Math.abs(params.cal_green_hue) > 0.1 ||
    Math.abs(params.cal_green_sat) > 0.1 ||
    Math.abs(params.cal_blue_hue) > 0.1 ||
    Math.abs(params.cal_blue_sat) > 0.1
  ) {
    const rh = (params.cal_red_hue / 100) * 0.32;
    const gh = (params.cal_green_hue / 100) * 0.32;
    const bh = (params.cal_blue_hue / 100) * 0.32;
    const m: Mat3 = [
      [1 - Math.abs(rh) * 0.15, Math.max(0, -gh) * 0.45, Math.max(0, bh) * 0.45],
      [Math.max(0, rh) * 0.45, 1 - Math.abs(gh) * 0.15, Math.max(0, -bh) * 0.45],
      [Math.max(0, -rh) * 0.45, Math.max(0, gh) * 0.45, 1 - Math.abs(bh) * 0.15],
    ];
    for (let r = 0; r < 3; r++) {
      const s = m[r][0] + m[r][1] + m[r][2] || 1;
      m[r][0] /= s;
      m[r][1] /= s;
      m[r][2] /= s;
    }
    const sats = [
      (params.cal_red_sat / 100) * 0.45,
      (params.cal_green_sat / 100) * 0.45,
      (params.cal_blue_sat / 100) * 0.45,
    ];
    const satMat: Mat3 = [
      [1 + sats[0], -sats[0] * 0.5, -sats[0] * 0.5],
      [-sats[1] * 0.5, 1 + sats[1], -sats[1] * 0.5],
      [-sats[2] * 0.5, -sats[2] * 0.5, 1 + sats[2]],
    ];
    const cal = mulMat3(satMat, m);
    const mc = mulMat3Vec3(cal, c);
    c = [Math.max(0, mc[0]), Math.max(0, mc[1]), Math.max(0, mc[2])];
  }
  if (Math.abs(params.shadow_tint) > 0.1) {
    const lPer = srgbOetf(
      clamp01(
        c[0] * REC2020_LUMA_WEIGHTS[0] +
          c[1] * REC2020_LUMA_WEIGHTS[1] +
          c[2] * REC2020_LUMA_WEIGHTS[2]
      )
    );
    const st = (params.shadow_tint / 100) * 0.05 * clamp01((0.45 - lPer) / 0.45);
    c = [Math.max(0, c[0] + st * 0.5), Math.max(0, c[1] - st), Math.max(0, c[2] + st * 0.5)];
  }

  // 5. Monotone PCHIP Tone Curves
  const curveRes = buildCombinedCurveRgbaFloatLUT(params, 1024);
  if (curveRes.hasCurve && curveRes.data) {
    const d = curveRes.data;
    const sampleCh = (u01: number, ch: number) => {
      const pos = clamp01(u01) * 1023;
      const i0 = Math.min(1023, Math.floor(pos));
      const i1 = Math.min(1023, i0 + 1);
      const fr = pos - i0;
      return d[i0 * 4 + ch] * (1 - fr) + d[i1 * 4 + ch] * fr;
    };
    c = [
      srgbEotf(sampleCh(srgbOetf(clamp01(c[0])), 0)),
      srgbEotf(sampleCh(srgbOetf(clamp01(c[1])), 1)),
      srgbEotf(sampleCh(srgbOetf(clamp01(c[2])), 2)),
    ];
  }

  // 6. Fused OKLab 8-Channel Color Mixer + 3D Point Color + 3-Way Color Grading
  const hslRes = buildOklabHslRgbaFloatLUT(params, 720);
  const activePcs = (params.point_colors || [])
    .filter(
      (pc) =>
        pc &&
        pc.enabled &&
        (Math.abs(pc.hue_shift) > 0.1 ||
          Math.abs(pc.sat_shift) > 0.1 ||
          Math.abs(pc.lum_shift) > 0.1)
    )
    .slice(0, 8);
  const hasCG =
    params.split_shadow_sat > 0.1 ||
    params.split_highlight_sat > 0.1 ||
    params.cg_midtone_sat > 0.1 ||
    params.cg_global_sat > 0.1 ||
    Math.abs(params.cg_shadow_lum) > 0.1 ||
    Math.abs(params.cg_midtone_lum) > 0.1 ||
    Math.abs(params.cg_highlight_lum) > 0.1 ||
    Math.abs(params.cg_global_lum) > 0.1;

  if (hslRes.hasHSL || activePcs.length > 0 || hasCG) {
    const lab = linearRec2020ToOklab(c);
    if (hslRes.hasHSL || activePcs.length > 0) {
      let chroma = Math.hypot(lab[1], lab[2]);
      let hDeg = ((Math.atan2(lab[2], lab[1]) * 180) / Math.PI + 360) % 360;
      const gate = smoothstepScalar(0.004, 0.028, chroma);

      if (hslRes.hasHSL && hslRes.data) {
        const hd = hslRes.data;
        const pos = ((hDeg * 720) / 360) % 720;
        const i0 = Math.floor(pos);
        const i1 = (i0 + 1) % 720;
        const fr = pos - i0;
        const dh = (hd[i0 * 4 + 0] * (1 - fr) + hd[i1 * 4 + 0] * fr) * gate;
        const ds = (hd[i0 * 4 + 1] * (1 - fr) + hd[i1 * 4 + 1] * fr) * gate;
        const dl = (hd[i0 * 4 + 2] * (1 - fr) + hd[i1 * 4 + 2] * fr) * gate;
        hDeg = (hDeg + dh + 360) % 360;
        chroma = Math.max(0, chroma * Math.max(0, 1 + ds));
        lab[0] = clamp01(lab[0] + dl * (0.35 + 2.4 * lab[0] * (1 - lab[0])));
      }

      if (activePcs.length > 0) {
        const satPct = clamp01(chroma / 0.3) * 100;
        const lumPct = clamp01(lab[0]) * 100;
        for (const pc of activePcs) {
          const rH = Math.max(8, (pc.hue_range ?? 50) * 0.9);
          const rS = Math.max(8, (pc.sat_range ?? 50) * 0.85);
          const rL = Math.max(8, (pc.lum_range ?? 50) * 0.85);
          const dH = Math.abs(((((hDeg - pc.src_hue + 180) % 360) + 360) % 360) - 180) / rH;
          const dS = Math.abs(satPct - pc.src_sat) / rS;
          const dL = Math.abs(lumPct - pc.src_lum) / rL;
          if (dH < 1 && dS < 1 && dL < 1) {
            const w =
              0.5 *
              (1 + Math.cos(Math.PI * dH)) *
              0.5 *
              (1 + Math.cos(Math.PI * dS)) *
              0.5 *
              (1 + Math.cos(Math.PI * dL)) *
              gate;
            hDeg = (hDeg + w * (pc.hue_shift * 0.45) + 360) % 360;
            chroma = Math.max(0, chroma * Math.max(0, 1 + w * (pc.sat_shift / 100)));
            lab[0] = clamp01(lab[0] + w * ((pc.lum_shift / 100) * 0.2));
          }
        }
      }

      const hRad = (hDeg * Math.PI) / 180;
      lab[1] = chroma * Math.cos(hRad);
      lab[2] = chroma * Math.sin(hRad);
    }

    if (hasCG) {
      const bal = Math.max(-100, Math.min(100, params.split_balance)) / 100;
      const blend = Math.max(0, Math.min(100, params.cg_blending ?? 50)) / 100;
      const pivot = Math.max(0.18, Math.min(0.82, 0.5 - bal * 0.22));
      const span = 0.12 + blend * 0.38;
      const wSh =
        1 - smoothstepScalar(Math.max(0, pivot - span), Math.min(1, pivot + span * 0.35), lab[0]);
      const wHi = smoothstepScalar(
        Math.max(0, pivot - span * 0.35),
        Math.min(1, pivot + span),
        lab[0]
      );
      const tMd = clamp01(1 - Math.abs(lab[0] - pivot) / Math.max(span * 1.15, 0.12));
      const wMd = tMd * tMd * (3 - 2 * tMd);
      const taper =
        smoothstepScalar(0, 0.06, lab[0]) * (1 - 0.55 * smoothstepScalar(0.92, 1, lab[0]));

      const [shA, shB] = gradingWheelToOklabAB(params.split_shadow_hue, params.split_shadow_sat);
      const [mdA, mdB] = gradingWheelToOklabAB(params.cg_midtone_hue, params.cg_midtone_sat);
      const [hiA, hiB] = gradingWheelToOklabAB(
        params.split_highlight_hue,
        params.split_highlight_sat
      );
      const [glA, glB] = gradingWheelToOklabAB(params.cg_global_hue, params.cg_global_sat);

      lab[1] += (wSh * shA + wMd * mdA + wHi * hiA + glA * 0.85) * taper;
      lab[2] += (wSh * shB + wMd * mdB + wHi * hiB + glB * 0.85) * taper;
      lab[0] = clamp01(
        lab[0] +
          wSh * ((params.cg_shadow_lum / 100) * 0.12) +
          wMd * ((params.cg_midtone_lum / 100) * 0.12) +
          wHi * ((params.cg_highlight_lum / 100) * 0.12) +
          (params.cg_global_lum / 100) * 0.1
      );
    }

    c = oklabToLinearRec2020(lab);
  }

  if (params.convert_to_grayscale) {
    const g = Math.max(
      0,
      c[0] * REC2020_LUMA_WEIGHTS[0] +
        c[1] * REC2020_LUMA_WEIGHTS[1] +
        c[2] * REC2020_LUMA_WEIGHTS[2]
    );
    c = [g, g, g];
  }

  const workFinal: [number, number, number] = [
    origWork[0] * (1 - amt) + c[0] * amt,
    origWork[1] * (1 - amt) + c[1] * amt,
    origWork[2] * (1 - amt) + c[2] * amt,
  ];
  const srgbLin = gamutCompressLinearRgb(mulMat3Vec3(M_LIN_REC2020_TO_SRGB, workFinal));
  return [srgbOetf(srgbLin[0]), srgbOetf(srgbLin[1]), srgbOetf(srgbLin[2])];
}
