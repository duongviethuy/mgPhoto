/**
 * 120 FPS WebGL2 + GLSL 3.00 GPU Lightroom Color & Custom 3D LUT Engine.
 * Powered by Color.js (perceptual OKLab White Balance), Culori (OKLCH Color Grading),
 * native WebGL2 TEXTURE_3D (.cube 3D LUTs), PCHIP Tone Curves, 8-Channel HSL, and Camera Calibration.
 */

import { computePerceptualWBGains, gradingHueSatToRgb } from './colorScience';
import { HSL_CHANNELS, LocalMask, XMPParams } from '../types';

const MAX_LOCAL_MASKS = 12;

const VERTEX_SHADER = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp sampler3D;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_image;
uniform sampler2D u_expToneLUT;   // 256x1: R=exp+contrast, G=toneDelta(+0.5 bias)
uniform sampler2D u_curveLUT;     // 256x1: R, G, B fused parametric+point curves
uniform sampler2D u_hslLUT;       // 360x1: R=dh(0.5=0), G=ds(0.5=0), B=dl(0.5=0)
uniform sampler2D u_splitMulLUT;  // 256x1: R=mul (0..2 mapped via *2)
uniform sampler2D u_splitAddLUT;  // 256x1: RGB=add (0.5=0, range -0.5..+0.5)
uniform sampler3D u_lut3D;        // NxNxN Custom .cube 3D LUT!

uniform vec2 u_texelSize;
uniform vec3 u_wbGains;
uniform mat3 u_calMat;
uniform float u_shadowTint;
uniform float u_hasCurve;
uniform float u_hasHSL;
uniform float u_hasSplit;
uniform float u_hasLut3D;
uniform float u_lut3DStrength;
uniform float u_lut3DSize;
uniform float u_clarity;
uniform float u_texture;
uniform float u_dehaze;
uniform float u_vibrance;
uniform float u_saturation;
uniform float u_sharpness;
uniform float u_edgeMask;
uniform float u_vignette;
uniform float u_grayscale;
uniform float u_amount;
uniform float u_autoScale;
uniform float u_autoOffset;

// Local Masking (up to 12 simultaneous non-destructive masks)
uniform int u_maskCount;
uniform float u_aspect;
uniform vec4 u_maskMeta[12];    // x=type(0=radial,1=rect,2=linear), y=feather(0..1), z=opacity(0..1), w=inverted(0/1)
uniform vec4 u_maskGeom0[12];   // radial/rect: cx, cy, rx, ry; linear: x1, y1, x2, y2
uniform vec4 u_maskGeom1[12];   // x=cos(rot), y=sin(rot)
uniform vec4 u_maskLight0[12];  // exposure, contrast, highlights, shadows
uniform vec4 u_maskLight1[12];  // whites, blacks, temp, tint
uniform vec4 u_maskColor0[12];  // hue(-0.5..0.5), saturation, vibrance, colorOverlayAmt(0..1)
uniform vec4 u_maskColor1[12];  // overlayR, overlayG, overlayB, unused
uniform vec4 u_maskDetail[12];  // texture, clarity, sharpness, unused

float luma(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

vec3 rgb2hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  float e = 1.0e-6;
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}

vec3 hsv2rgb(vec3 c) {
  vec3 p = abs(fract(c.xxx + vec3(1.0, 2.0/3.0, 1.0/3.0)) * 6.0 - 3.0);
  return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
}

void main() {
  vec3 orig = texture(u_image, v_uv).rgb;
  if (u_amount <= 0.001 && u_hasLut3D < 0.5 && u_maskCount == 0) {
    outColor = vec4(orig, 1.0);
    return;
  }

  vec3 c = orig;

  // 1. Color.js Perceptual White Balance & AutoTone stretch
  c = clamp(c * u_wbGains, 0.0, 1.0);
  c = clamp(c * u_autoScale + u_autoOffset, 0.0, 1.0);

  // 2. Exposure + Contrast (1D LUT)
  c = vec3(
    texture(u_expToneLUT, vec2(c.r, 0.5)).r,
    texture(u_expToneLUT, vec2(c.g, 0.5)).r,
    texture(u_expToneLUT, vec2(c.b, 0.5)).r
  );

  // 3. Highlights / Shadows / Whites / Blacks
  float lum0 = luma(c);
  float toneDelta = (texture(u_expToneLUT, vec2(lum0, 0.5)).g - 0.5) * 1.2;
  c = clamp(c + toneDelta, 0.0, 1.0);

  // 4. Dehaze + Clarity + Texture + Edge-Masked Sharpening
  if (abs(u_dehaze) > 0.005) {
    float d = u_dehaze;
    float dark = min(c.r, min(c.g, c.b));
    if (d > 0.0) {
      float tMap = clamp(1.0 - d * 0.55 * dark / 0.85, 0.35, 1.0);
      c = clamp((c - 0.16 * d) / tMap, 0.0, 1.0);
    } else {
      c = clamp(c * (1.0 + d * 0.2) - d * 0.15, 0.0, 1.0);
    }
  }

  if (abs(u_clarity) > 0.005 || abs(u_texture) > 0.005 || u_sharpness > 0.01) {
    vec2 ts = u_texelSize;
    vec3 n1 = texture(u_image, v_uv + vec2(ts.x * 2.5, 0.0)).rgb;
    vec3 n2 = texture(u_image, v_uv - vec2(ts.x * 2.5, 0.0)).rgb;
    vec3 n3 = texture(u_image, v_uv + vec2(0.0, ts.y * 2.5)).rgb;
    vec3 n4 = texture(u_image, v_uv - vec2(0.0, ts.y * 2.5)).rgb;
    vec3 avgWide = (n1 + n2 + n3 + n4) * 0.25;
    float diffL = luma(orig) - luma(avgWide);

    if (abs(u_clarity) > 0.005) {
      float lNow = luma(c);
      float midMask = 4.0 * lNow * (1.0 - lNow);
      c = clamp(c + diffL * u_clarity * 0.65 * midMask, 0.0, 1.0);
    }
    if (abs(u_texture) > 0.005) {
      c = clamp(c + diffL * u_texture * 0.45, 0.0, 1.0);
    }
    if (u_sharpness > 0.01) {
      vec3 s1 = texture(u_image, v_uv + vec2(ts.x, 0.0)).rgb;
      vec3 s2 = texture(u_image, v_uv - vec2(ts.x, 0.0)).rgb;
      vec3 s3 = texture(u_image, v_uv + vec2(0.0, ts.y)).rgb;
      vec3 s4 = texture(u_image, v_uv - vec2(0.0, ts.y)).rgb;
      vec3 fineDetail = orig - (s1 + s2 + s3 + s4) * 0.25;
      float edgeMag = length(s1 - s2) + length(s3 - s4);
      float mask = u_edgeMask > 0.01 ? clamp((edgeMag - u_edgeMask * 0.16) * 5.0, 0.0, 1.0) : 1.0;
      c = clamp(c + fineDetail * u_sharpness * 0.85 * mask, 0.0, 1.0);
    }
  }

  // 5. Vibrance & Saturation
  if (abs(u_vibrance) > 0.005 || abs(u_saturation) > 0.005) {
    float l = luma(c);
    if (abs(u_vibrance) > 0.005) {
      float mx = max(c.r, max(c.g, c.b));
      float mn = min(c.r, min(c.g, c.b));
      float satEst = (mx - mn) / max(mx, 1e-5);
      float w = (1.0 - satEst) * (1.0 - 0.35 * satEst);
      c = clamp(mix(vec3(l), c, 1.0 + u_vibrance * 0.65 * w), 0.0, 1.0);
    }
    if (abs(u_saturation) > 0.005) {
      c = clamp(mix(vec3(l), c, 1.0 + u_saturation), 0.0, 1.0);
    }
  }

  // 6. Camera Calibration (3x3 Primary Matrix + Shadow Tint)
  c = clamp(u_calMat * c, 0.0, 1.0);
  if (abs(u_shadowTint) > 0.005) {
    float st = u_shadowTint * 0.08 * clamp((0.45 - luma(c)) / 0.45, 0.0, 1.0);
    c = clamp(c + vec3(st * 0.5, -st, st * 0.5), 0.0, 1.0);
  }

  // 7. Parametric + Point Tone Curves (RGB + R/G/B)
  if (u_hasCurve > 0.5) {
    c = vec3(
      texture(u_curveLUT, vec2(c.r, 0.5)).r,
      texture(u_curveLUT, vec2(c.g, 0.5)).g,
      texture(u_curveLUT, vec2(c.b, 0.5)).b
    );
  }

  // 8. 8-Channel HSL
  if (u_hasHSL > 0.5) {
    vec3 hsv = rgb2hsv(c);
    vec3 hslAdj = texture(u_hslLUT, vec2(hsv.x, 0.5)).rgb;
    float dh = (hslAdj.r - 0.5) * (60.0 / 360.0);
    float ds = (hslAdj.g - 0.5) * 2.0;
    float dl = (hslAdj.b - 0.5) * 0.7;
    hsv.x = fract(hsv.x + dh);
    hsv.y = clamp(hsv.y * (1.0 + ds), 0.0, 1.0);
    float v = hsv.z;
    hsv.z = clamp(v + (dl * hsv.y) * (0.3 + 2.8 * v * (1.0 - v)), 0.0, 1.0);
    c = clamp(hsv2rgb(hsv), 0.0, 1.0);
  }

  // 9. Split Toning & Color Grading (Culori OKLCH)
  if (u_hasSplit > 0.5) {
    float l = luma(c);
    float mul = texture(u_splitMulLUT, vec2(l, 0.5)).r * 2.0;
    vec3 add = (texture(u_splitAddLUT, vec2(l, 0.5)).rgb - 0.5);
    c = clamp(c * mul + add, 0.0, 1.0);
  }

  // 10. Custom 3D .cube LUT (Native Hardware Trilinear Sampling!)
  if (u_hasLut3D > 0.5 && u_lut3DStrength > 0.005) {
    float scale = (u_lut3DSize - 1.0) / u_lut3DSize;
    float offset = 0.5 / u_lut3DSize;
    vec3 lutColor = texture(u_lut3D, c * scale + offset).rgb;
    c = mix(c, lutColor, u_lut3DStrength);
  }

  // 11. Vignette & B&W
  if (abs(u_vignette) > 0.005) {
    vec2 d = (v_uv - 0.5) * 2.0;
    float r2 = dot(d, d);
    float vig = clamp(1.0 + u_vignette * 0.45 * r2 * sqrt(max(r2, 0.01)), 0.2, 1.8);
    c = clamp(c * vig, 0.0, 1.0);
  }

  if (u_grayscale > 0.5) {
    float g = luma(c);
    c = vec3(g);
  }

  vec3 finalRgb = mix(orig, c, u_amount);

  // 12. Non-Destructive Local Masks (evaluated sequentially in list order, identical to Python export)
  if (u_maskCount > 0) {
    vec2 ts = u_texelSize;
    vec3 blurWide = (
      texture(u_image, v_uv + vec2(ts.x * 2.2, 0.0)).rgb +
      texture(u_image, v_uv - vec2(ts.x * 2.2, 0.0)).rgb +
      texture(u_image, v_uv + vec2(0.0, ts.y * 2.2)).rgb +
      texture(u_image, v_uv - vec2(0.0, ts.y * 2.2)).rgb
    ) * 0.25;
    vec3 blurFine = (
      texture(u_image, v_uv + vec2(ts.x, 0.0)).rgb +
      texture(u_image, v_uv - vec2(ts.x, 0.0)).rgb +
      texture(u_image, v_uv + vec2(0.0, ts.y)).rgb +
      texture(u_image, v_uv - vec2(0.0, ts.y)).rgb
    ) * 0.25;
    vec3 diffWide = orig - blurWide;
    vec3 diffFine = orig - blurFine;

    for (int i = 0; i < 12; i++) {
      if (i >= u_maskCount) break;
      vec4 meta = u_maskMeta[i];
      vec4 g0 = u_maskGeom0[i];
      vec4 g1 = u_maskGeom1[i];
      float f = clamp(meta.y, 0.001, 1.0);
      float cov = 0.0;

      if (meta.x > 1.5) {
        // Linear gradient
        vec2 v = vec2((g0.z - g0.x) * u_aspect, g0.w - g0.y);
        float len2 = max(dot(v, v), 1e-6);
        float t = dot(vec2((v_uv.x - g0.x) * u_aspect, v_uv.y - g0.y), v) / len2;
        float hw = 0.5 * f;
        cov = 1.0 - smoothstep(0.5 - hw, 0.5 + hw, t);
      } else {
        vec2 dp = vec2((v_uv.x - g0.x) * u_aspect, v_uv.y - g0.y);
        float lx = dp.x * g1.x + dp.y * g1.y;
        float ly = -dp.x * g1.y + dp.y * g1.x;
        float hx = max(g0.z * u_aspect, 1e-4);
        float hy = max(g0.w, 1e-4);
        float d = meta.x > 0.5
          ? max(abs(lx) / hx, abs(ly) / hy)
          : length(vec2(lx / hx, ly / hy));
        float inner = max(0.0, 1.0 - f);
        cov = 1.0 - smoothstep(inner, 1.0, d);
      }

      if (meta.w > 0.5) cov = 1.0 - cov;
      cov = clamp(cov * meta.z, 0.0, 1.0);
      if (cov <= 0.0005) continue;

      vec3 mc = finalRgb;
      vec4 l0 = u_maskLight0[i];
      vec4 l1 = u_maskLight1[i];
      vec4 col0 = u_maskColor0[i];
      vec4 col1 = u_maskColor1[i];
      vec4 det = u_maskDetail[i];

      // Temp & Tint
      if (abs(l1.z) > 1e-4 || abs(l1.w) > 1e-4) {
        vec3 wbG = vec3(
          1.0 + l1.z * 0.18 + l1.w * 0.06,
          1.0 - l1.w * 0.12,
          1.0 - l1.z * 0.18 + l1.w * 0.06
        );
        mc = clamp(mc * wbG, 0.0, 1.0);
      }
      // Exposure
      if (abs(l0.x) > 1e-4) {
        mc = clamp(mc * exp2(l0.x), 0.0, 1.0);
      }
      // Contrast
      if (abs(l0.y) > 1e-4) {
        mc = clamp((mc - 0.5) * (1.0 + l0.y * 0.65) + 0.5, 0.0, 1.0);
      }
      // Highlights / Shadows / Whites / Blacks
      if (abs(l0.z) > 1e-4 || abs(l0.w) > 1e-4 || abs(l1.x) > 1e-4 || abs(l1.y) > 1e-4) {
        float ml = luma(mc);
        float wHl = smoothstep(0.45, 0.95, ml);
        float wSh = 1.0 - smoothstep(0.05, 0.55, ml);
        float wWh = smoothstep(0.70, 1.0, ml);
        float wBl = 1.0 - smoothstep(0.0, 0.30, ml);
        float dTone = l0.z * 0.30 * wHl + l0.w * 0.35 * wSh + l1.x * 0.25 * wWh + l1.y * 0.25 * wBl;
        mc = clamp(mc + dTone, 0.0, 1.0);
      }
      // Hue shift
      if (abs(col0.x) > 0.0005) {
        vec3 mhv = rgb2hsv(mc);
        mhv.x = fract(mhv.x + col0.x);
        mc = clamp(hsv2rgb(mhv), 0.0, 1.0);
      }
      // Vibrance & Saturation
      if (abs(col0.z) > 1e-4 || abs(col0.y) > 1e-4) {
        float ml = luma(mc);
        if (abs(col0.z) > 1e-4) {
          float mx = max(mc.r, max(mc.g, mc.b));
          float mn = min(mc.r, min(mc.g, mc.b));
          float se = (mx - mn) / max(mx, 1e-5);
          float wv = (1.0 - se) * (1.0 - 0.35 * se);
          mc = clamp(mix(vec3(ml), mc, 1.0 + col0.z * 0.65 * wv), 0.0, 1.0);
        }
        if (abs(col0.y) > 1e-4) {
          mc = clamp(mix(vec3(ml), mc, 1.0 + col0.y), 0.0, 1.0);
        }
      }
      // Real Color Overlay
      if (col0.w > 1e-4) {
        mc = clamp(mix(mc, col1.rgb, col0.w * 0.65), 0.0, 1.0);
      }
      // Detail: Clarity, Texture, Sharpness
      if (abs(det.y) > 1e-4) {
        float ml = luma(mc);
        float midM = 4.0 * ml * (1.0 - ml);
        mc = clamp(mc + diffWide * (det.y * 0.65) * midM, 0.0, 1.0);
      }
      if (abs(det.x) > 1e-4) {
        mc = clamp(mc + diffWide * (det.x * 0.45), 0.0, 1.0);
      }
      if (det.z > 1e-4) {
        mc = clamp(mc + diffFine * (det.z * 0.85), 0.0, 1.0);
      }

      finalRgb = mix(finalRgb, mc, cov);
    }
  }

  outColor = vec4(clamp(finalRgb, 0.0, 1.0), 1.0);
}
`;

const HSL_CENTERS: Record<string, [number, number]> = {
  Red: [0, 30],
  Orange: [30, 28],
  Yellow: [60, 30],
  Green: [120, 48],
  Aqua: [180, 35],
  Blue: [235, 42],
  Purple: [275, 32],
  Magenta: [315, 38],
};

function srgbToLin(x: number): number {
  return x <= 0.04045 ? x / 12.92 : Math.pow(Math.max(0, (x + 0.055) / 1.055), 2.4);
}
function linToSrgb(x: number): number {
  const c = Math.max(0, Math.min(1, x));
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}
function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}
function toU8(x: number): number {
  return Math.max(0, Math.min(255, Math.round(x * 255)));
}

function evalPchipCurve(points: Array<[number, number]>, size = 256): Float32Array | null {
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

export class WebGLColorEngine {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private imageTex: WebGLTexture;
  private expToneTex: WebGLTexture;
  private curveTex: WebGLTexture;
  private hslTex: WebGLTexture;
  private splitMulTex: WebGLTexture;
  private splitAddTex: WebGLTexture;
  private lut3DTex: WebGLTexture;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private imgWidth = 1;
  private imgHeight = 1;
  private maxTextureSize = 4096;
  private hasTexture = false;
  private hasLut3D = false;
  private lut3DSize = 2;
  private histCanvas: HTMLCanvasElement;
  private histCtx: CanvasRenderingContext2D | null;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      premultipliedAlpha: false,
      preserveDrawingBuffer: true, // Needed for PixiJS / live histogram sampling
      antialias: false,
    });
    if (!gl) throw new Error('WebGL2 unavailable');
    this.gl = gl;
    this.maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 4096;

    this.histCanvas = document.createElement('canvas');
    this.histCanvas.width = 160;
    this.histCanvas.height = 120;
    this.histCtx = this.histCanvas.getContext('2d', { willReadFrequently: true });

    const vs = this.compile(gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = this.compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) || 'Shader link failed');
    }
    this.program = prog;
    gl.useProgram(prog);

    const buf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );
    const posLoc = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    this.imageTex = this.createTex(gl.LINEAR);
    this.expToneTex = this.createTex(gl.LINEAR);
    this.curveTex = this.createTex(gl.LINEAR);
    this.hslTex = this.createTex(gl.LINEAR, true);
    this.splitMulTex = this.createTex(gl.LINEAR);
    this.splitAddTex = this.createTex(gl.LINEAR);

    // Initialize dummy 2x2x2 identity 3D texture
    this.lut3DTex = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_3D, this.lut3DTex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texImage3D(
      gl.TEXTURE_3D,
      0,
      gl.RGBA,
      2,
      2,
      2,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array(2 * 2 * 2 * 4).fill(255)
    );

    const names = [
      'u_image',
      'u_expToneLUT',
      'u_curveLUT',
      'u_hslLUT',
      'u_splitMulLUT',
      'u_splitAddLUT',
      'u_lut3D',
      'u_texelSize',
      'u_wbGains',
      'u_calMat',
      'u_shadowTint',
      'u_hasCurve',
      'u_hasHSL',
      'u_hasSplit',
      'u_hasLut3D',
      'u_lut3DStrength',
      'u_lut3DSize',
      'u_clarity',
      'u_texture',
      'u_dehaze',
      'u_vibrance',
      'u_saturation',
      'u_sharpness',
      'u_edgeMask',
      'u_vignette',
      'u_grayscale',
      'u_amount',
      'u_autoScale',
      'u_autoOffset',
      'u_maskCount',
      'u_aspect',
      'u_maskMeta',
      'u_maskGeom0',
      'u_maskGeom1',
      'u_maskLight0',
      'u_maskLight1',
      'u_maskColor0',
      'u_maskColor1',
      'u_maskDetail',
    ];
    for (const n of names) {
      this.uniforms[n] = gl.getUniformLocation(prog, n);
    }

    gl.uniform1i(this.uniforms.u_image, 0);
    gl.uniform1i(this.uniforms.u_expToneLUT, 1);
    gl.uniform1i(this.uniforms.u_curveLUT, 2);
    gl.uniform1i(this.uniforms.u_hslLUT, 3);
    gl.uniform1i(this.uniforms.u_splitMulLUT, 4);
    gl.uniform1i(this.uniforms.u_splitAddLUT, 5);
    gl.uniform1i(this.uniforms.u_lut3D, 6);
  }

  private compile(type: number, src: string): WebGLShader {
    const gl = this.gl;
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(s) || 'Shader compile failed');
    }
    return s;
  }

  private createTex(filter: number, repeatX = false): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, repeatX ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  getMaxTextureSize(): number {
    return this.maxTextureSize;
  }

  getUploadedDimensions(): { width: number; height: number } {
    return { width: this.imgWidth, height: this.imgHeight };
  }

  uploadImage(source: HTMLImageElement | HTMLCanvasElement | ImageBitmap): void {
    const gl = this.gl;
    const rawW = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
    const rawH = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
    if (rawW <= 0 || rawH <= 0) return;

    // Guard against GPU MAX_TEXTURE_SIZE overflow
    let uploadSrc: HTMLImageElement | HTMLCanvasElement | ImageBitmap = source;
    let w = rawW;
    let h = rawH;
    if (w > this.maxTextureSize || h > this.maxTextureSize) {
      const s = this.maxTextureSize / Math.max(w, h);
      w = Math.max(1, Math.floor(w * s));
      h = Math.max(1, Math.floor(h * s));
      const down = document.createElement('canvas');
      down.width = w;
      down.height = h;
      const ctx = down.getContext('2d');
      if (ctx) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(source, 0, 0, w, h);
        uploadSrc = down;
      }
    }

    this.imgWidth = w;
    this.imgHeight = h;
    gl.canvas.width = w;
    gl.canvas.height = h;
    gl.viewport(0, 0, w, h);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.imageTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, uploadSrc);
    // Trilinear mipmap filtering for crisp downscaling; LINEAR kept for magnification
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    this.hasTexture = true;
  }

  upload3DLUT(rgbaData: Uint8Array | null, size: number): void {
    const gl = this.gl;
    if (!rgbaData || size < 2) {
      this.hasLut3D = false;
      return;
    }
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_3D, this.lut3DTex);
    gl.texImage3D(
      gl.TEXTURE_3D,
      0,
      gl.RGBA,
      size,
      size,
      size,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      rgbaData
    );
    this.lut3DSize = size;
    this.hasLut3D = true;
  }

  render(params: XMPParams, presetAmount: number, lutStrength = 100, masks: LocalMask[] = []): number {
    if (!this.hasTexture) return 0;
    const t0 = performance.now();
    const gl = this.gl;
    gl.useProgram(this.program);

    const amt = clamp01(presetAmount / 100);

    // 1. Color.js Perceptual White Balance gains
    const [rG, gG, bG] = computePerceptualWBGains(params.temp, params.tint);
    gl.uniform3f(this.uniforms.u_wbGains, rG, gG, bG);

    gl.uniform1f(this.uniforms.u_autoScale, params.auto_tone ? 1.06 : 1.0);
    gl.uniform1f(this.uniforms.u_autoOffset, params.auto_tone ? -0.015 : 0.0);

    // 2. Exposure + Contrast + Highlights/Shadows/Whites/Blacks 1D LUT
    const expToneData = new Uint8Array(256 * 4);
    const expMul = Math.pow(2, params.exposure);
    const cVal = params.contrast / 100;
    const cFac = cVal >= 0 ? 1 + cVal * 0.55 : 1 + cVal * 0.45;
    for (let i = 0; i < 256; i++) {
      const x = i / 255;
      let y = x;
      if (Math.abs(params.exposure) > 1e-4) {
        let lin = srgbToLin(y) * expMul;
        if (lin > 0.85) lin = 0.85 + 0.15 * Math.tanh((lin - 0.85) / 0.35);
        y = linToSrgb(lin);
      }
      if (Math.abs(params.contrast) > 1e-3) {
        y = clamp01((y - 0.5) * cFac + 0.5);
      }
      let delta = 0;
      if (Math.abs(params.highlights) > 0.1) {
        delta += (params.highlights / 100) * 0.3 * Math.pow(clamp01((x - 0.5) * 2), 1.5);
      }
      if (Math.abs(params.shadows) > 0.1) {
        delta += (params.shadows / 100) * 0.32 * Math.pow(clamp01((0.5 - x) * 2), 1.5);
      }
      if (Math.abs(params.whites) > 0.1) {
        delta += (params.whites / 100) * 0.22 * Math.pow(clamp01((x - 0.72) / 0.28), 1.6);
      }
      if (Math.abs(params.blacks) > 0.1) {
        delta += (params.blacks / 100) * 0.22 * Math.pow(clamp01((0.28 - x) / 0.28), 1.6);
      }
      expToneData[i * 4 + 0] = toU8(y);
      expToneData[i * 4 + 1] = toU8(clamp01(0.5 + delta / 1.2));
      expToneData[i * 4 + 2] = 0;
      expToneData[i * 4 + 3] = 255;
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.expToneTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, expToneData);

    // 3. Camera Calibration 3x3 matrix
    const rh = (params.cal_red_hue / 100) * 0.32;
    const gh = (params.cal_green_hue / 100) * 0.32;
    const bh = (params.cal_blue_hue / 100) * 0.32;
    const m = [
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
    const satMat = [
      [1 + sats[0], -sats[0] * 0.5, -sats[0] * 0.5],
      [-sats[1] * 0.5, 1 + sats[1], -sats[1] * 0.5],
      [-sats[2] * 0.5, -sats[2] * 0.5, 1 + sats[2]],
    ];
    const colMajor = new Float32Array(9);
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        colMajor[c * 3 + r] =
          satMat[r][0] * m[0][c] + satMat[r][1] * m[1][c] + satMat[r][2] * m[2][c];
      }
    }
    gl.uniformMatrix3fv(this.uniforms.u_calMat, false, colMajor);
    gl.uniform1f(this.uniforms.u_shadowTint, params.shadow_tint / 100);

    // 4. Parametric + Point Tone Curves
    const hasParam =
      Math.abs(params.parametric_shadows) > 0.1 ||
      Math.abs(params.parametric_darks) > 0.1 ||
      Math.abs(params.parametric_lights) > 0.1 ||
      Math.abs(params.parametric_highlights) > 0.1;
    const lutRgb = evalPchipCurve(params.tone_curve_rgb, 256);
    const lutR = evalPchipCurve(params.tone_curve_red, 256);
    const lutG = evalPchipCurve(params.tone_curve_green, 256);
    const lutB = evalPchipCurve(params.tone_curve_blue, 256);
    const hasCurve = hasParam || !!lutRgb || !!lutR || !!lutG || !!lutB;

    gl.uniform1f(this.uniforms.u_hasCurve, hasCurve ? 1.0 : 0.0);
    if (hasCurve) {
      const s1 = (params.parametric_shadow_split || 25) / 100;
      const s2 = (params.parametric_midtone_split || 50) / 100;
      const s3 = (params.parametric_highlight_split || 75) / 100;
      const curveData = new Uint8Array(256 * 4);
      for (let i = 0; i < 256; i++) {
        let base = i / 255;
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
        if (lutRgb) base = lutRgb[Math.min(255, Math.round(base * 255))];
        const bi = Math.min(255, Math.round(base * 255));
        curveData[i * 4 + 0] = toU8(lutR ? lutR[bi] : base);
        curveData[i * 4 + 1] = toU8(lutG ? lutG[bi] : base);
        curveData[i * 4 + 2] = toU8(lutB ? lutB[bi] : base);
        curveData[i * 4 + 3] = 255;
      }
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, curveData);
    }

    // 5. 8-Channel HSL
    const hasHSL = HSL_CHANNELS.some(
      (ch) =>
        Math.abs(params.hsl_hue[ch] || 0) > 0.1 ||
        Math.abs(params.hsl_sat[ch] || 0) > 0.1 ||
        Math.abs(params.hsl_lum[ch] || 0) > 0.1
    );
    gl.uniform1f(this.uniforms.u_hasHSL, hasHSL ? 1.0 : 0.0);
    if (hasHSL) {
      const hslData = new Uint8Array(360 * 4);
      for (let deg = 0; deg < 360; deg++) {
        let dh = 0;
        let ds = 0;
        let dl = 0;
        for (const ch of HSL_CHANNELS) {
          const ha = params.hsl_hue[ch] || 0;
          const sa = params.hsl_sat[ch] || 0;
          const la = params.hsl_lum[ch] || 0;
          if (Math.abs(ha) < 0.1 && Math.abs(sa) < 0.1 && Math.abs(la) < 0.1) continue;
          const [center, width] = HSL_CENTERS[ch];
          const dist = Math.abs((((deg - center + 180) % 360) + 360) % 360 - 180);
          if (dist >= width) continue;
          const w = 0.5 * (1 - Math.cos(Math.PI * (1 - dist / width)));
          dh += w * (ha / 100) * 28;
          ds += w * (sa / 100);
          dl += w * (la / 100) * 0.35;
        }
        hslData[deg * 4 + 0] = toU8(clamp01(0.5 + dh / 60));
        hslData[deg * 4 + 1] = toU8(clamp01(0.5 + ds / 2));
        hslData[deg * 4 + 2] = toU8(clamp01(0.5 + dl / 0.7));
        hslData[deg * 4 + 3] = 255;
      }
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.hslTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 360, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, hslData);
    }

    // 6. Split Toning & Color Grading using Culori OKLCH perceptual tints
    const hasSplit =
      params.split_shadow_sat > 0.1 ||
      params.split_highlight_sat > 0.1 ||
      params.cg_midtone_sat > 0.1 ||
      params.cg_global_sat > 0.1 ||
      Math.abs(params.cg_shadow_lum) > 0.1 ||
      Math.abs(params.cg_midtone_lum) > 0.1 ||
      Math.abs(params.cg_highlight_lum) > 0.1 ||
      Math.abs(params.cg_global_lum) > 0.1;
    gl.uniform1f(this.uniforms.u_hasSplit, hasSplit ? 1.0 : 0.0);
    if (hasSplit) {
      const mulData = new Uint8Array(256 * 4);
      const addData = new Uint8Array(256 * 4);
      const bal = Math.max(-100, Math.min(100, params.split_balance)) / 100;
      const midPt = 0.5 - bal * 0.25;
      const shTint = gradingHueSatToRgb(params.split_shadow_hue, params.split_shadow_sat).rgb;
      const hiTint = gradingHueSatToRgb(params.split_highlight_hue, params.split_highlight_sat).rgb;
      const mdTint = gradingHueSatToRgb(params.cg_midtone_hue, params.cg_midtone_sat).rgb;
      const glTint = gradingHueSatToRgb(params.cg_global_hue, params.cg_global_sat).rgb;

      for (let i = 0; i < 256; i++) {
        const l = i / 255;
        const shW = Math.pow(clamp01((midPt - l) / Math.max(midPt, 0.1)), 1.4);
        const hiW = Math.pow(clamp01((l - midPt) / Math.max(1 - midPt, 0.1)), 1.4);
        const mdW = Math.pow(clamp01(1 - Math.abs(l - 0.5) * 2), 1.2);

        let mul = 1.0;
        let ar = 0, ag = 0, ab = 0;
        const fold = (a: number, tint: [number, number, number]) => {
          if (a <= 1e-4) return;
          const f = 1 - 0.35 * a;
          mul *= f;
          ar = ar * f + 0.35 * a * tint[0];
          ag = ag * f + 0.35 * a * tint[1];
          ab = ab * f + 0.35 * a * tint[2];
        };
        fold((params.split_shadow_sat / 100) * 0.25 * shW, shTint);
        fold((params.split_highlight_sat / 100) * 0.25 * hiW, hiTint);
        fold((params.cg_midtone_sat / 100) * 0.22 * mdW, mdTint);
        fold((params.cg_global_sat / 100) * 0.18, glTint);

        const ls =
          (params.cg_shadow_lum / 100) * 0.12 * shW +
          (params.cg_midtone_lum / 100) * 0.12 * mdW +
          (params.cg_highlight_lum / 100) * 0.12 * hiW +
          (params.cg_global_lum / 100) * 0.1;

        mulData[i * 4 + 0] = toU8(clamp01(mul / 2));
        mulData[i * 4 + 3] = 255;

        addData[i * 4 + 0] = toU8(clamp01(0.5 + ar + ls));
        addData[i * 4 + 1] = toU8(clamp01(0.5 + ag + ls));
        addData[i * 4 + 2] = toU8(clamp01(0.5 + ab + ls));
        addData[i * 4 + 3] = 255;
      }
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, this.splitMulTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, mulData);
      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_2D, this.splitAddTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, addData);
    }

    // 7. 3D LUT & Scalar Uniforms
    gl.uniform1f(this.uniforms.u_hasLut3D, this.hasLut3D ? 1.0 : 0.0);
    gl.uniform1f(this.uniforms.u_lut3DStrength, clamp01(lutStrength / 100));
    gl.uniform1f(this.uniforms.u_lut3DSize, this.lut3DSize);
    gl.uniform2f(this.uniforms.u_texelSize, 1 / this.imgWidth, 1 / this.imgHeight);
    gl.uniform1f(this.uniforms.u_clarity, params.clarity / 100);
    gl.uniform1f(this.uniforms.u_texture, params.texture / 100);
    gl.uniform1f(this.uniforms.u_dehaze, params.dehaze / 100);
    gl.uniform1f(this.uniforms.u_vibrance, params.vibrance / 100);
    gl.uniform1f(this.uniforms.u_saturation, params.saturation / 100);
    gl.uniform1f(this.uniforms.u_sharpness, params.sharpness / 150);
    gl.uniform1f(this.uniforms.u_edgeMask, params.sharpen_edge_masking / 100);
    gl.uniform1f(this.uniforms.u_vignette, params.vignette_amount / 100);
    gl.uniform1f(this.uniforms.u_grayscale, params.convert_to_grayscale ? 1.0 : 0.0);
    gl.uniform1f(this.uniforms.u_amount, amt);

    // 8. Local Masks Uniforms (up to 12 simultaneous active masks)
    const activeMasks = (masks || [])
      .filter((m) => m && m.enabled && m.visible && (m.opacity ?? 100) > 0.05)
      .slice(0, MAX_LOCAL_MASKS);

    gl.uniform1i(this.uniforms.u_maskCount, activeMasks.length);
    gl.uniform1f(this.uniforms.u_aspect, this.imgWidth / Math.max(1, this.imgHeight));

    if (activeMasks.length > 0) {
      const meta = new Float32Array(MAX_LOCAL_MASKS * 4);
      const geom0 = new Float32Array(MAX_LOCAL_MASKS * 4);
      const geom1 = new Float32Array(MAX_LOCAL_MASKS * 4);
      const light0 = new Float32Array(MAX_LOCAL_MASKS * 4);
      const light1 = new Float32Array(MAX_LOCAL_MASKS * 4);
      const color0 = new Float32Array(MAX_LOCAL_MASKS * 4);
      const color1 = new Float32Array(MAX_LOCAL_MASKS * 4);
      const detail = new Float32Array(MAX_LOCAL_MASKS * 4);

      const parseHex = (hex: string): [number, number, number] => {
        const s = (hex || '#3B82F6').replace('#', '').trim();
        const full = s.length === 3 ? s.split('').map((ch) => ch + ch).join('') : s;
        if (full.length !== 6) return [0.231, 0.51, 0.965];
        const n = parseInt(full, 16);
        if (!Number.isFinite(n)) return [0.231, 0.51, 0.965];
        return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
      };

      for (let i = 0; i < activeMasks.length; i++) {
        const m = activeMasks[i];
        const o = i * 4;
        const typeNum = m.type === 'linear' ? 2 : m.type === 'rectangle' ? 1 : 0;
        meta[o + 0] = typeNum;
        meta[o + 1] = clamp01((m.feather ?? 50) / 100);
        meta[o + 2] = clamp01((m.opacity ?? 100) / 100);
        meta[o + 3] = m.inverted ? 1.0 : 0.0;

        const g = m.geometry;
        if (m.type === 'linear') {
          geom0[o + 0] = g.x1;
          geom0[o + 1] = g.y1;
          geom0[o + 2] = g.x2;
          geom0[o + 3] = g.y2;
        } else {
          geom0[o + 0] = g.cx;
          geom0[o + 1] = g.cy;
          geom0[o + 2] = Math.max(0.005, g.rx);
          geom0[o + 3] = Math.max(0.005, g.ry);
        }
        const rad = ((g.rotation || 0) * Math.PI) / 180;
        geom1[o + 0] = Math.cos(rad);
        geom1[o + 1] = Math.sin(rad);

        const a = m.adjustments;
        light0[o + 0] = a.exposure || 0;
        light0[o + 1] = (a.contrast || 0) / 100;
        light0[o + 2] = (a.highlights || 0) / 100;
        light0[o + 3] = (a.shadows || 0) / 100;

        light1[o + 0] = (a.whites || 0) / 100;
        light1[o + 1] = (a.blacks || 0) / 100;
        light1[o + 2] = (a.temp || 0) / 100;
        light1[o + 3] = (a.tint || 0) / 100;

        color0[o + 0] = (a.hue || 0) / 360;
        color0[o + 1] = (a.saturation || 0) / 100;
        color0[o + 2] = (a.vibrance || 0) / 100;
        color0[o + 3] = clamp01((a.color_overlay_amount || 0) / 100);

        const [or, og, ob] = parseHex(a.color_overlay);
        color1[o + 0] = or;
        color1[o + 1] = og;
        color1[o + 2] = ob;

        detail[o + 0] = (a.texture || 0) / 100;
        detail[o + 1] = (a.clarity || 0) / 100;
        detail[o + 2] = (a.sharpness || 0) / 150;
      }

      gl.uniform4fv(this.uniforms.u_maskMeta, meta);
      gl.uniform4fv(this.uniforms.u_maskGeom0, geom0);
      gl.uniform4fv(this.uniforms.u_maskGeom1, geom1);
      gl.uniform4fv(this.uniforms.u_maskLight0, light0);
      gl.uniform4fv(this.uniforms.u_maskLight1, light1);
      gl.uniform4fv(this.uniforms.u_maskColor0, color0);
      gl.uniform4fv(this.uniforms.u_maskColor1, color1);
      gl.uniform4fv(this.uniforms.u_maskDetail, detail);
    }

    gl.drawArrays(gl.TRIANGLES, 0, 6);
    return Math.max(0.5, +(performance.now() - t0).toFixed(1));
  }

  /** Fast 160x120 downsampled RGBA capture for off-main-thread Web Worker RGB Histogram. */
  sampleHistogramPixels(): Uint8ClampedArray | null {
    if (!this.hasTexture || !this.histCtx) return null;
    this.histCtx.drawImage(this.gl.canvas, 0, 0, this.histCanvas.width, this.histCanvas.height);
    return this.histCtx.getImageData(0, 0, this.histCanvas.width, this.histCanvas.height).data;
  }

  dispose(): void {
    const gl = this.gl;
    gl.deleteTexture(this.imageTex);
    gl.deleteTexture(this.expToneTex);
    gl.deleteTexture(this.curveTex);
    gl.deleteTexture(this.hslTex);
    gl.deleteTexture(this.splitMulTex);
    gl.deleteTexture(this.splitAddTex);
    gl.deleteTexture(this.lut3DTex);
    gl.deleteProgram(this.program);
  }
}
