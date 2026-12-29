/**
 * 120 FPS WebGL2 + GLSL 3.00 Canonical Linear-Light & Perceptual OKLab Color Engine (v2.0).
 *
 * Mathematically unified with `backend/core/color_engine.py` & `backend/core/local_masks.py`:
 *  - Wide-gamut Linear Rec.2020 (D65) internal working space
 *  - High-precision 16-bit half-float (`gl.RGBA16F`) 1D LUT textures (zero 8-bit LUT banding!)
 *  - Camera Profile 3x3 linear primary matrices + Bradford LMS Chromatic Adaptation WB
 *  - Unclamped post-WB headroom into linear-light `2^EV` Exposure + filmic highlight shoulder
 *    recovery + ratio-preserving Highlights / Shadows / Whites / Blacks / Contrast
 *  - Resolution-normalized Dehaze, Clarity, Texture, and Edge-Masked Sharpening
 *  - Perceptual OKLab Vibrance (with skin-hue protection), Saturation, 8-Channel Color Mixer,
 *    3D Point Color (up to 8 live swatches, zero CPU roundtrips), and 3-Way + Global Color Grading
 *    with Blending, Balance, and constant-hue gamut compression
 *  - Linear Rec.2020 + OKLab Non-Destructive Local Masks (Radial, Rectangle, Linear Gradient)
 *  - Hardware Trilinear 3D .cube LUTs + Live Soft Proofing (`sRGB`, `Adobe RGB`, `Display P3`)
 *    with optional Out-of-Gamut Teal Warning indicator.
 */

import {
  buildCombinedCurveRgbaFloatLUT,
  buildOklabHslRgbaFloatLUT,
  buildToneLuminanceRgbaFloatLUT,
  clamp01,
  computeBradfordWBMatrix,
  computeCameraProfileMatrix,
  gradingWheelToOklabAB,
  M_LIN_ADOBE_TO_SRGB,
  M_LIN_P3_TO_SRGB,
  M_LIN_REC2020_TO_ADOBE,
  M_LIN_REC2020_TO_P3,
  M_LIN_REC2020_TO_SRGB,
  M_LIN_SRGB_TO_REC2020,
  mat3ToGlslColMajor,
  srgbEotf,
} from './colorScience';
import { LocalMask, SoftProofProfileId, XMPParams } from '../types';

const MAX_LOCAL_MASKS = 12;
const MAX_POINT_COLORS = 8;

export interface SoftProofOptions {
  enabled: boolean;
  profile: SoftProofProfileId;
  gamutWarning: boolean;
}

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
uniform sampler2D u_toneLUT;    // 1024x1 RGBA16F: R = target linear luminance Y_out for u = Y/(Y+1)
uniform sampler2D u_curveLUT;   // 1024x1 RGBA16F: R, G, B fused parametric + point monotone PCHIP curves
uniform sampler2D u_hslLUT;     // 720x1  RGBA16F: R = dh_deg, G = ds, B = dl in OKLab
uniform sampler3D u_lut3D;      // NxNxN  Custom .cube 3D LUT

uniform vec2 u_texelSize;
uniform float u_resScale;
uniform mat3 u_srgbToRec2020;
uniform mat3 u_rec2020ToSrgb;
uniform mat3 u_rec2020ToAdobe;
uniform mat3 u_adobeToSrgb;
uniform mat3 u_rec2020ToP3;
uniform mat3 u_p3ToSrgb;

uniform mat3 u_camProfMat;
uniform mat3 u_wbMat;
uniform mat3 u_calMat;
uniform float u_autoTone;
uniform float u_hasTone;
uniform float u_hasCal;
uniform float u_shadowTint;
uniform float u_hasCurve;
uniform float u_hasHSL;
uniform float u_hasLut3D;
uniform float u_lut3DStrength;
uniform float u_lut3DSize;

uniform float u_clarity;
uniform float u_texture;
uniform float u_dehaze;
uniform float u_vibrance;
uniform float u_saturation;
uniform float u_sharpness;
uniform float u_sharpenRadius;
uniform float u_edgeMask;
uniform float u_vignette;
uniform float u_grayscale;
uniform float u_amount;

// 3D Point Color (up to 8 active swatches in OKLab)
uniform int u_ptCount;
uniform vec4 u_ptSrc[8];    // x=srcHue(0..360), y=srcSat(0..100), z=srcLum(0..100), w=unused
uniform vec4 u_ptShift[8];  // x=hueShift*0.45, y=satShift/100, z=(lumShift/100)*0.20, w=unused
uniform vec4 u_ptRange[8];  // x=max(8,hueRange*0.9), y=max(8,satRange*0.85), z=max(8,lumRange*0.85), w=unused

// 3-Way + Global OKLab Color Grading
uniform float u_hasCG;
uniform vec2 u_cgZone;      // x=pivot, y=span
uniform vec4 u_cgSh;        // x=da, y=db, z=dl, w=unused
uniform vec4 u_cgMd;        // x=da, y=db, z=dl, w=unused
uniform vec4 u_cgHi;        // x=da, y=db, z=dl, w=unused
uniform vec4 u_cgGl;        // x=da*0.85, y=db*0.85, z=dl, w=unused

// Soft Proofing
uniform int u_softProofMode;   // 0=sRGB, 1=Adobe RGB (1998), 2=Display P3
uniform float u_gamutWarning;  // 1.0 = highlight out-of-gamut pixels in teal

// Non-Destructive Local Masks (up to 12 active masks in Linear Rec.2020 + OKLab)
uniform int u_maskCount;
uniform float u_aspect;
uniform vec4 u_maskMeta[12];    // x=type(0=radial,1=rect,2=linear), y=feather(0..1), z=opacity(0..1), w=inverted(0/1)
uniform vec4 u_maskGeom0[12];   // radial/rect: cx, cy, rx, ry; linear: x1, y1, x2, y2
uniform vec4 u_maskGeom1[12];   // x=cos(rot), y=sin(rot)
uniform vec4 u_maskWbR0[12];    // row 0 of 3x3 Bradford WB matrix
uniform vec4 u_maskWbR1[12];    // row 1 of 3x3 Bradford WB matrix
uniform vec4 u_maskWbR2[12];    // row 2 of 3x3 Bradford WB matrix
uniform vec4 u_maskLight0[12];  // exposure(EV), contrast(-1..1), highlights(-1..1), shadows(-1..1)
uniform vec4 u_maskLight1[12];  // whites(-1..1), blacks(-1..1), hasWb(0/1), hasTone(0/1)
uniform vec4 u_maskColor0[12];  // hueRad, saturation(-1..1), vibrance(-1..1), overlayAmt(0..1)
uniform vec4 u_maskColor1[12];  // overlayLinearRec2020.rgb, unused
uniform vec4 u_maskDetail[12];  // texture(-1..1), clarity(-1..1), sharpness(0..1), unused

const vec3 REC2020_LUMA = vec3(0.2627002, 0.6779981, 0.0593017);
const float PI = 3.141592653589793;

// OKLab <-> Linear Rec.2020 matrices (GLSL column-major constructors!)
const mat3 M1_REC2020 = mat3(
  0.61664507, 0.26507456, 0.10007572,
  0.36024968, 0.63587439, 0.20390696,
  0.02306429, 0.09905871, 0.69616096
);
const mat3 M1_REC2020_INV = mat3(
   2.14032330, -0.88466373, -0.04855960,
  -1.24673202,  2.16314084, -0.45436599,
   0.10649064, -0.27848991,  1.50271124
);
const mat3 M2_OKLAB = mat3(
  0.21045426,  1.97799850,  0.02590404,
  0.79361779, -2.42859221,  0.78277177,
 -0.00407205,  0.45059371, -0.80867577
);
const mat3 M2_OKLAB_INV = mat3(
  1.00000000,  1.00000000,  1.00000000,
  0.39633779, -0.10556134, -0.08948418,
  0.21580376, -0.06385417, -1.29148554
);

float luma2020(vec3 c) {
  return dot(c, REC2020_LUMA);
}

float srgbEotf1(float x) {
  float ax = abs(x);
  float v = ax <= 0.04045 ? ax / 12.92 : pow((ax + 0.055) / 1.055, 2.4);
  return x >= 0.0 ? v : -v;
}

vec3 srgbEotf3(vec3 c) {
  return vec3(srgbEotf1(c.r), srgbEotf1(c.g), srgbEotf1(c.b));
}

float srgbOetf1(float x) {
  float c = clamp(x, 0.0, 1.0);
  return c <= 0.0031308 ? c * 12.92 : 1.055 * pow(c, 1.0 / 2.4) - 0.055;
}

vec3 srgbOetf3(vec3 c) {
  return vec3(srgbOetf1(c.r), srgbOetf1(c.g), srgbOetf1(c.b));
}

vec3 lin2020ToOklab(vec3 lin) {
  vec3 lms = max(M1_REC2020 * lin, vec3(0.0));
  vec3 cbrtLms = pow(lms, vec3(1.0 / 3.0));
  return M2_OKLAB * cbrtLms;
}

vec3 oklabToLin2020(vec3 lab) {
  vec3 cbrtLms = M2_OKLAB_INV * lab;
  vec3 lms = cbrtLms * cbrtLms * cbrtLms;
  return max(M1_REC2020_INV * lms, vec3(0.0));
}

vec3 gamutCompressLinRgb(vec3 c) {
  float y = clamp(dot(c, vec3(0.2126729, 0.7151522, 0.0721750)), 0.0, 1.0);
  vec3 d = c - vec3(y);
  float t = 1.0;
  if (d.r < -1e-6) t = min(t, -y / d.r);
  else if (d.r > 1e-6) t = min(t, (1.0 - y) / d.r);
  if (d.g < -1e-6) t = min(t, -y / d.g);
  else if (d.g > 1e-6) t = min(t, (1.0 - y) / d.g);
  if (d.b < -1e-6) t = min(t, -y / d.b);
  else if (d.b > 1e-6) t = min(t, (1.0 - y) / d.b);
  t = clamp(t, 0.0, 1.0);
  return clamp(vec3(y) + d * t, 0.0, 1.0);
}

float evalToneScalar(float yIn, float ev, float ct, float hl, float sh, float wh, float bl) {
  float y = max(0.0, yIn) * exp2(ev);
  float knee = hl < 0.0 ? 0.72 : 0.88;
  float yComp = y;
  if (y > knee) {
    float span = 1.0 - knee;
    float hScale = hl < 0.0 ? span * (1.0 - 1.35 * hl) : span * 1.15;
    yComp = knee + span * tanh((y - knee) / max(hScale, 0.08));
  }
  float lVal = srgbOetf1(clamp(yComp, 0.0, 1.0));
  float wSh = (1.0 - smoothstep(0.0, 0.62, lVal)) * (0.25 + 0.75 * smoothstep(0.0, 0.05, lVal));
  float wHl = smoothstep(0.36, 0.96, lVal) * (1.0 - 0.30 * smoothstep(0.93, 1.0, lVal));
  float wWh = pow(smoothstep(0.52, 1.0, lVal), 1.25);
  float wBl = pow(1.0 - smoothstep(0.0, 0.38, lVal), 1.35);
  float l1 = clamp(lVal + sh * 0.28 * wSh + hl * 0.25 * wHl + wh * 0.22 * wWh + bl * 0.20 * wBl, 0.0, 1.0);
  float l2 = abs(ct) > 1e-4 ? clamp(l1 - ct * 0.12 * sin(2.0 * PI * l1), 0.0, 1.0) : l1;
  return srgbEotf1(l2);
}

vec3 applyLuminanceRatio(vec3 c, float yIn, float yOut) {
  float ySafe = max(yIn, 1e-5);
  vec3 cMul = c * (yOut / ySafe);
  vec3 cAdd = max(c + vec3(yOut - yIn), vec3(0.0));
  return max(mix(cAdd, cMul, 0.78), vec3(0.0));
}

float samplePerceptualLumaAt(vec2 uv) {
  vec3 s = texture(u_image, uv).rgb;
  vec3 w = u_srgbToRec2020 * srgbEotf3(s);
  return srgbOetf1(clamp(luma2020(w), 0.0, 1.0));
}

void main() {
  vec3 origSrgb = texture(u_image, v_uv).rgb;
  vec3 origWork = max(u_srgbToRec2020 * srgbEotf3(origSrgb), vec3(0.0));

  vec3 c = origWork;

  if (u_amount > 0.001) {
    // 1. Camera Profile + Bradford LMS White Balance (unclamped >= 0!)
    c = max(u_camProfMat * c, vec3(0.0));
    c = max(u_wbMat * c, vec3(0.0));

    if (u_autoTone > 0.5) {
      vec3 encAt = srgbOetf3(clamp(c, 0.0, 1.0));
      c = srgbEotf3(clamp(encAt * 1.06 - 0.015, 0.0, 1.0));
    }

    // 2. Linear-Light Exposure + Highlight Shoulder + Luminance-Ratio Basic Tone (1024x1 RGBA16F LUT)
    if (u_hasTone > 0.5) {
      float yIn = max(luma2020(c), 0.0);
      float u = yIn / (yIn + 1.0);
      float tc = (u * 1023.0 + 0.5) / 1024.0;
      float yOut = texture(u_toneLUT, vec2(tc, 0.5)).r;
      c = applyLuminanceRatio(c, yIn, yOut);
    }

    // 3. Resolution-Normalized Dehaze, Clarity, Texture
    if (abs(u_dehaze) > 0.001) {
      float d = u_dehaze;
      float y = clamp(luma2020(c), 0.0, 1.5);
      float lPer = srgbOetf1(clamp(y, 0.0, 1.0));
      float lNew = lPer;
      if (d > 0.0) {
        float dark = min(clamp(c.r, 0.0, 1.0), min(clamp(c.g, 0.0, 1.0), clamp(c.b, 0.0, 1.0)));
        float tMap = clamp(1.0 - d * 0.52 * srgbOetf1(dark), 0.38, 1.0);
        lNew = clamp((lPer - 0.14 * d) / tMap, 0.0, 1.0);
      } else {
        lNew = clamp(lPer * (1.0 + d * 0.22) - d * 0.14, 0.0, 1.0);
      }
      float yNew = srgbEotf1(lNew);
      c = max(c * (yNew / max(y, 1e-4)), vec3(0.0));
    }

    float lOrigCenter = 0.0;
    float diffWide = 0.0;
    float diffFine = 0.0;
    bool needSpatial = abs(u_clarity) > 0.001 || abs(u_texture) > 0.001 || u_sharpness > 0.005 || u_maskCount > 0;
    if (needSpatial) {
      vec2 ts = u_texelSize * u_resScale;
      lOrigCenter = srgbOetf1(clamp(luma2020(origWork), 0.0, 1.0));
      float bw = (
        samplePerceptualLumaAt(v_uv + vec2(ts.x * 2.5, 0.0)) +
        samplePerceptualLumaAt(v_uv - vec2(ts.x * 2.5, 0.0)) +
        samplePerceptualLumaAt(v_uv + vec2(0.0, ts.y * 2.5)) +
        samplePerceptualLumaAt(v_uv - vec2(0.0, ts.y * 2.5))
      ) * 0.25;
      float bf = (
        samplePerceptualLumaAt(v_uv + vec2(ts.x * 1.0, 0.0)) +
        samplePerceptualLumaAt(v_uv - vec2(ts.x * 1.0, 0.0)) +
        samplePerceptualLumaAt(v_uv + vec2(0.0, ts.y * 1.0)) +
        samplePerceptualLumaAt(v_uv - vec2(0.0, ts.y * 1.0))
      ) * 0.25;
      diffWide = lOrigCenter - bw;
      diffFine = lOrigCenter - bf;
    }

    if (abs(u_clarity) > 0.001 || abs(u_texture) > 0.001) {
      float y = clamp(luma2020(c), 0.0, 2.0);
      float lPer = srgbOetf1(clamp(y, 0.0, 1.0));
      float lDelta = 0.0;
      if (abs(u_clarity) > 0.001) {
        float midMask = 4.0 * lPer * (1.0 - lPer);
        lDelta += diffWide * (u_clarity * 0.60) * midMask;
      }
      if (abs(u_texture) > 0.001) {
        lDelta += diffFine * (u_texture * 0.45);
      }
      float yNew = srgbEotf1(clamp(lPer + lDelta, 0.0, 1.0));
      c = max(c * (yNew / max(y, 1e-4)), vec3(0.0));
    }

    // 4. Perceptual OKLab Vibrance (with skin-hue protection) & Saturation
    if (abs(u_vibrance) > 0.001 || abs(u_saturation) > 0.001) {
      vec3 lab = lin2020ToOklab(c);
      float chroma = length(lab.yz);
      float normC = clamp(chroma / 0.28, 0.0, 1.0);
      float scale = 1.0;
      if (abs(u_vibrance) > 0.001) {
        float skinProt = 0.0;
        if (u_vibrance > 0.0) {
          float hDeg = mod(degrees(atan(lab.z, lab.y)) + 360.0, 360.0);
          float skinDist = abs(mod(hDeg - 55.0 + 180.0, 360.0) - 180.0);
          skinProt = 0.45 * exp(-0.5 * pow(skinDist / 22.0, 2.0));
        }
        float wVib = (1.0 - normC) * (1.0 - 0.35 * normC) * (1.0 - skinProt);
        scale *= max(0.0, 1.0 + u_vibrance * 0.75 * wVib);
      }
      if (abs(u_saturation) > 0.001) {
        scale *= max(0.0, 1.0 + u_saturation);
      }
      lab.yz *= scale;
      c = oklabToLin2020(lab);
    }

    // 5. Camera Calibration 3x3 Matrix + Shadow Tint
    if (u_hasCal > 0.5) {
      c = max(u_calMat * c, vec3(0.0));
    }
    if (abs(u_shadowTint) > 0.001) {
      float lPer = srgbOetf1(clamp(luma2020(c), 0.0, 1.0));
      float st = u_shadowTint * 0.05 * clamp((0.45 - lPer) / 0.45, 0.0, 1.0);
      c = max(c + vec3(st * 0.5, -st, st * 0.5), vec3(0.0));
    }

    // 6. Monotone PCHIP Tone Curves (1024x1 RGBA16F in perceptual [0..1] TRC domain)
    if (u_hasCurve > 0.5) {
      vec3 enc = srgbOetf3(clamp(c, 0.0, 1.0));
      vec3 tc = (enc * 1023.0 + 0.5) / 1024.0;
      vec3 curved = vec3(
        texture(u_curveLUT, vec2(tc.r, 0.5)).r,
        texture(u_curveLUT, vec2(tc.g, 0.5)).g,
        texture(u_curveLUT, vec2(tc.b, 0.5)).b
      );
      c = srgbEotf3(curved);
    }

    // 7. Fused OKLab 8-Channel Color Mixer (HSL) + 3D Point Color + 3-Way Color Grading
    if (u_hasHSL > 0.5 || u_ptCount > 0 || u_hasCG > 0.5) {
      vec3 lab = lin2020ToOklab(c);

      if (u_hasHSL > 0.5 || u_ptCount > 0) {
        float chroma = length(lab.yz);
        float hDeg = mod(degrees(atan(lab.z, lab.y)) + 360.0, 360.0);
        float chromaGate = smoothstep(0.004, 0.028, chroma);

        if (u_hasHSL > 0.5) {
          vec3 hslAdj = texture(u_hslLUT, vec2(hDeg / 360.0, 0.5)).rgb * chromaGate;
          hDeg = mod(hDeg + hslAdj.r + 360.0, 360.0);
          chroma = max(0.0, chroma * max(0.0, 1.0 + hslAdj.g));
          lab.x = clamp(lab.x + hslAdj.b * (0.35 + 2.4 * lab.x * (1.0 - lab.x)), 0.0, 1.0);
        }

        if (u_ptCount > 0) {
          float satPct = clamp((chroma / 0.30) * 100.0, 0.0, 100.0);
          float lumPct = clamp(lab.x * 100.0, 0.0, 100.0);
          for (int k = 0; k < 8; k++) {
            if (k >= u_ptCount) break;
            vec4 pSrc = u_ptSrc[k];
            vec4 pShf = u_ptShift[k];
            vec4 pRng = u_ptRange[k];

            float dH = abs(mod(hDeg - pSrc.x + 180.0, 360.0) - 180.0) / pRng.x;
            float dS = abs(satPct - pSrc.y) / pRng.y;
            float dL = abs(lumPct - pSrc.z) / pRng.z;

            if (dH < 1.0 && dS < 1.0 && dL < 1.0) {
              float wH = 0.5 * (1.0 + cos(PI * dH));
              float wS = 0.5 * (1.0 + cos(PI * dS));
              float wL = 0.5 * (1.0 + cos(PI * dL));
              float w = wH * wS * wL * chromaGate;

              hDeg = mod(hDeg + w * pShf.x + 360.0, 360.0);
              chroma = max(0.0, chroma * max(0.0, 1.0 + w * pShf.y));
              lab.x = clamp(lab.x + w * pShf.z, 0.0, 1.0);
            }
          }
        }

        float hRad = radians(hDeg);
        lab.y = chroma * cos(hRad);
        lab.z = chroma * sin(hRad);
      }

      if (u_hasCG > 0.5) {
        float pivot = u_cgZone.x;
        float span = u_cgZone.y;
        float wSh = 1.0 - smoothstep(max(0.0, pivot - span), min(1.0, pivot + span * 0.35), lab.x);
        float wHi = smoothstep(max(0.0, pivot - span * 0.35), min(1.0, pivot + span), lab.x);
        float tMd = clamp(1.0 - abs(lab.x - pivot) / max(span * 1.15, 0.12), 0.0, 1.0);
        float wMd = tMd * tMd * (3.0 - 2.0 * tMd);

        float taper = smoothstep(0.0, 0.06, lab.x) * (1.0 - 0.55 * smoothstep(0.92, 1.0, lab.x));
        lab.y += (wSh * u_cgSh.x + wMd * u_cgMd.x + wHi * u_cgHi.x + u_cgGl.x) * taper;
        lab.z += (wSh * u_cgSh.y + wMd * u_cgMd.y + wHi * u_cgHi.y + u_cgGl.y) * taper;
        lab.x = clamp(lab.x + wSh * u_cgSh.z + wMd * u_cgMd.z + wHi * u_cgHi.z + u_cgGl.z, 0.0, 1.0);
      }

      c = oklabToLin2020(lab);
    }

    // 8. Edge-Masked Sharpening, Vignette, & Perceptual Grayscale
    if (u_sharpness > 0.005) {
      vec2 ts = u_texelSize * max(0.75, min(1.8, u_resScale)) * max(0.5, min(2.5, u_sharpenRadius));
      float l1 = samplePerceptualLumaAt(v_uv + vec2(ts.x, 0.0));
      float l2 = samplePerceptualLumaAt(v_uv - vec2(ts.x, 0.0));
      float l3 = samplePerceptualLumaAt(v_uv + vec2(0.0, ts.y));
      float l4 = samplePerceptualLumaAt(v_uv - vec2(0.0, ts.y));
      float detail = lOrigCenter - (l1 + l2 + l3 + l4) * 0.25;
      float edgeMag = abs(l1 - l2) + abs(l3 - l4);
      float mask = u_edgeMask > 0.01 ? clamp((edgeMag - u_edgeMask * 0.16) * 5.0, 0.0, 1.0) : 1.0;

      float y = clamp(luma2020(c), 0.0, 2.0);
      float lPer = srgbOetf1(clamp(y, 0.0, 1.0));
      float yNew = srgbEotf1(clamp(lPer + detail * (u_sharpness * 0.80) * mask, 0.0, 1.0));
      c = max(c * (yNew / max(y, 1e-4)), vec3(0.0));
    }

    if (abs(u_vignette) > 0.005) {
      vec2 d = (v_uv - 0.5) * 2.0;
      float r2 = dot(d, d);
      float vigPer = clamp(1.0 + u_vignette * 0.45 * r2 * sqrt(max(r2, 0.01)), 0.2, 1.8);
      c = max(c * pow(vigPer, 2.2), vec3(0.0));
    }

    if (u_grayscale > 0.5) {
      float g = max(luma2020(c), 0.0);
      c = vec3(g);
    }
  }

  vec3 workFinal = mix(origWork, c, u_amount);

  // 9. Sequential Non-Destructive Local Masks (in canonical Linear Rec.2020 + OKLab!)
  if (u_maskCount > 0) {
    vec2 ts = u_texelSize * u_resScale;
    float lOrigC = srgbOetf1(clamp(luma2020(origWork), 0.0, 1.0));
    float mBw = (
      samplePerceptualLumaAt(v_uv + vec2(ts.x * 2.4, 0.0)) +
      samplePerceptualLumaAt(v_uv - vec2(ts.x * 2.4, 0.0)) +
      samplePerceptualLumaAt(v_uv + vec2(0.0, ts.y * 2.4)) +
      samplePerceptualLumaAt(v_uv - vec2(0.0, ts.y * 2.4))
    ) * 0.25;
    float mBf = (
      samplePerceptualLumaAt(v_uv + vec2(ts.x * 1.0, 0.0)) +
      samplePerceptualLumaAt(v_uv - vec2(ts.x * 1.0, 0.0)) +
      samplePerceptualLumaAt(v_uv + vec2(0.0, ts.y * 1.0)) +
      samplePerceptualLumaAt(v_uv - vec2(0.0, ts.y * 1.0))
    ) * 0.25;
    float mDiffWide = lOrigC - mBw;
    float mDiffFine = lOrigC - mBf;

    for (int i = 0; i < 12; i++) {
      if (i >= u_maskCount) break;
      vec4 meta = u_maskMeta[i];
      vec4 g0 = u_maskGeom0[i];
      vec4 g1 = u_maskGeom1[i];
      float f = clamp(meta.y, 0.001, 1.0);
      float cov = 0.0;

      if (meta.x > 1.5) {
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

      vec3 mc = workFinal;
      vec4 l0 = u_maskLight0[i];
      vec4 l1 = u_maskLight1[i];
      vec4 col0 = u_maskColor0[i];
      vec4 col1 = u_maskColor1[i];
      vec4 det = u_maskDetail[i];

      // 1. Bradford LMS White Balance
      if (l1.z > 0.5) {
        vec3 r0 = u_maskWbR0[i].xyz;
        vec3 r1 = u_maskWbR1[i].xyz;
        vec3 r2 = u_maskWbR2[i].xyz;
        mc = max(vec3(dot(r0, mc), dot(r1, mc), dot(r2, mc)), vec3(0.0));
      }

      // 2. Linear-Light Exposure + Highlight Shoulder + Luminance-Ratio Tone
      if (l1.w > 0.5) {
        float yIn = max(luma2020(mc), 0.0);
        float yOut = evalToneScalar(yIn, l0.x, l0.y, l0.z, l0.w, l1.x, l1.y);
        mc = applyLuminanceRatio(mc, yIn, yOut);
      }

      // 3. OKLab Hue Shift, Vibrance, & Saturation
      if (abs(col0.x) > 1e-4 || abs(col0.y) > 1e-4 || abs(col0.z) > 1e-4) {
        vec3 mLab = lin2020ToOklab(mc);
        if (abs(col0.x) > 1e-4) {
          float ch = cos(col0.x);
          float sh = sin(col0.x);
          mLab.yz = vec2(mLab.y * ch - mLab.z * sh, mLab.y * sh + mLab.z * ch);
        }
        float chroma = length(mLab.yz);
        float sc = 1.0;
        if (abs(col0.z) > 1e-4) {
          float nc = clamp(chroma / 0.28, 0.0, 1.0);
          float wv = (1.0 - nc) * (1.0 - 0.35 * nc);
          sc *= max(0.0, 1.0 + col0.z * 0.75 * wv);
        }
        if (abs(col0.y) > 1e-4) {
          sc *= max(0.0, 1.0 + col0.y);
        }
        mLab.yz *= sc;
        mc = oklabToLin2020(mLab);
      }

      // 4. Linear Color Overlay
      if (col0.w > 1e-4) {
        float blend = col0.w * 0.65;
        float yC = clamp(luma2020(mc), 0.05, 1.5);
        vec3 tinted = col1.rgb * (0.35 + 0.65 * yC);
        mc = max(mix(mc, tinted, blend), vec3(0.0));
      }

      // 5. Resolution-Normalized Local Detail
      if (abs(det.x) > 1e-4 || abs(det.y) > 1e-4 || det.z > 1e-4) {
        float y = clamp(luma2020(mc), 0.0, 2.0);
        float lPer = srgbOetf1(clamp(y, 0.0, 1.0));
        float ld = 0.0;
        if (abs(det.y) > 1e-4) {
          ld += mDiffWide * (det.y * 0.60) * (4.0 * lPer * (1.0 - lPer));
        }
        if (abs(det.x) > 1e-4) {
          ld += mDiffFine * (det.x * 0.45);
        }
        if (det.z > 1e-4) {
          ld += mDiffFine * (det.z * 0.80);
        }
        float yNew = srgbEotf1(clamp(lPer + ld, 0.0, 1.0));
        mc = max(mc * (yNew / max(y, 1e-4)), vec3(0.0));
      }

      workFinal = max(mix(workFinal, mc, cov), vec3(0.0));
    }
  }

  // 10. Custom 3D .cube LUT (evaluated in display-referred [0..1] sRGB domain, then returned to Linear Rec.2020)
  if (u_hasLut3D > 0.5 && u_lut3DStrength > 0.005) {
    vec3 srgbPre = srgbOetf3(gamutCompressLinRgb(u_rec2020ToSrgb * workFinal));
    float scale = (u_lut3DSize - 1.0) / u_lut3DSize;
    float offset = 0.5 / u_lut3DSize;
    vec3 lutColor = texture(u_lut3D, srgbPre * scale + offset).rgb;
    vec3 srgbPost = mix(srgbPre, lutColor, u_lut3DStrength);
    workFinal = max(u_srgbToRec2020 * srgbEotf3(srgbPost), vec3(0.0));
  }

  // 11. Output Transform / Soft Proofing + Constant-Hue Gamut Compression
  vec3 targetLin;
  if (u_softProofMode == 1) {
    targetLin = u_rec2020ToAdobe * workFinal;
  } else if (u_softProofMode == 2) {
    targetLin = u_rec2020ToP3 * workFinal;
  } else {
    targetLin = u_rec2020ToSrgb * workFinal;
  }

  bool outOfGamut =
    targetLin.r < -0.003 || targetLin.g < -0.003 || targetLin.b < -0.003 ||
    targetLin.r > 1.003 || targetLin.g > 1.003 || targetLin.b > 1.003;

  vec3 targetCompressed = gamutCompressLinRgb(targetLin);
  vec3 displayLinSrgb;
  if (u_softProofMode == 1) {
    displayLinSrgb = gamutCompressLinRgb(u_adobeToSrgb * targetCompressed);
  } else if (u_softProofMode == 2) {
    displayLinSrgb = gamutCompressLinRgb(u_p3ToSrgb * targetCompressed);
  } else {
    displayLinSrgb = targetCompressed;
  }

  vec3 finalSrgb = srgbOetf3(displayLinSrgb);
  if (u_gamutWarning > 0.5 && outOfGamut) {
    finalSrgb = mix(finalSrgb, vec3(0.024, 0.714, 0.831), 0.72); // Teal #06B6D4 warning overlay
  }

  outColor = vec4(clamp(finalSrgb, 0.0, 1.0), 1.0);
}
`;

export class WebGLColorEngine {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private imageTex: WebGLTexture;
  private toneTex: WebGLTexture;
  private curveTex: WebGLTexture;
  private hslTex: WebGLTexture;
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
  private sourceSampleCanvas: HTMLCanvasElement;
  private sourceSampleCtx: CanvasRenderingContext2D | null;
  private hasSourceSample = false;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
      antialias: false,
    });
    if (!gl) throw new Error('WebGL2 unavailable');
    this.gl = gl;
    this.maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 4096;

    this.histCanvas = document.createElement('canvas');
    this.histCanvas.width = 160;
    this.histCanvas.height = 120;
    this.histCtx = this.histCanvas.getContext('2d', { willReadFrequently: true });

    this.sourceSampleCanvas = document.createElement('canvas');
    this.sourceSampleCanvas.width = 512;
    this.sourceSampleCanvas.height = 512;
    this.sourceSampleCtx = this.sourceSampleCanvas.getContext('2d', { willReadFrequently: true });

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
    this.toneTex = this.createTex(gl.LINEAR);
    this.curveTex = this.createTex(gl.LINEAR);
    this.hslTex = this.createTex(gl.LINEAR, true);

    this.lut3DTex = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE4);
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
      'u_toneLUT',
      'u_curveLUT',
      'u_hslLUT',
      'u_lut3D',
      'u_texelSize',
      'u_resScale',
      'u_srgbToRec2020',
      'u_rec2020ToSrgb',
      'u_rec2020ToAdobe',
      'u_adobeToSrgb',
      'u_rec2020ToP3',
      'u_p3ToSrgb',
      'u_camProfMat',
      'u_wbMat',
      'u_calMat',
      'u_autoTone',
      'u_hasTone',
      'u_hasCal',
      'u_shadowTint',
      'u_hasCurve',
      'u_hasHSL',
      'u_hasLut3D',
      'u_lut3DStrength',
      'u_lut3DSize',
      'u_clarity',
      'u_texture',
      'u_dehaze',
      'u_vibrance',
      'u_saturation',
      'u_sharpness',
      'u_sharpenRadius',
      'u_edgeMask',
      'u_vignette',
      'u_grayscale',
      'u_amount',
      'u_ptCount',
      'u_ptSrc',
      'u_ptShift',
      'u_ptRange',
      'u_hasCG',
      'u_cgZone',
      'u_cgSh',
      'u_cgMd',
      'u_cgHi',
      'u_cgGl',
      'u_softProofMode',
      'u_gamutWarning',
      'u_maskCount',
      'u_aspect',
      'u_maskMeta',
      'u_maskGeom0',
      'u_maskGeom1',
      'u_maskWbR0',
      'u_maskWbR1',
      'u_maskWbR2',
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
    gl.uniform1i(this.uniforms.u_toneLUT, 1);
    gl.uniform1i(this.uniforms.u_curveLUT, 2);
    gl.uniform1i(this.uniforms.u_hslLUT, 3);
    gl.uniform1i(this.uniforms.u_lut3D, 4);

    // Upload static CIE working-space conversion matrices once
    gl.uniformMatrix3fv(this.uniforms.u_srgbToRec2020, false, mat3ToGlslColMajor(M_LIN_SRGB_TO_REC2020));
    gl.uniformMatrix3fv(this.uniforms.u_rec2020ToSrgb, false, mat3ToGlslColMajor(M_LIN_REC2020_TO_SRGB));
    gl.uniformMatrix3fv(this.uniforms.u_rec2020ToAdobe, false, mat3ToGlslColMajor(M_LIN_REC2020_TO_ADOBE));
    gl.uniformMatrix3fv(this.uniforms.u_adobeToSrgb, false, mat3ToGlslColMajor(M_LIN_ADOBE_TO_SRGB));
    gl.uniformMatrix3fv(this.uniforms.u_rec2020ToP3, false, mat3ToGlslColMajor(M_LIN_REC2020_TO_P3));
    gl.uniformMatrix3fv(this.uniforms.u_p3ToSrgb, false, mat3ToGlslColMajor(M_LIN_P3_TO_SRGB));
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
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    this.hasTexture = true;

    // Cache lightweight 512px ungraded source buffer for accurate Point Color Eyedropper sampling
    if (this.sourceSampleCtx) {
      const sc = Math.min(1, 512 / Math.max(w, h));
      const sw = Math.max(1, Math.round(w * sc));
      const sh = Math.max(1, Math.round(h * sc));
      this.sourceSampleCanvas.width = sw;
      this.sourceSampleCanvas.height = sh;
      this.sourceSampleCtx.drawImage(uploadSrc, 0, 0, sw, sh);
      this.hasSourceSample = true;
    }
  }

  /** Sample 3x3 neighborhood average of source image sRGB [0..1] at normalized [0..1] UV */
  sampleSourcePixelAtUV(u01: number, v01: number): [number, number, number] | null {
    if (!this.hasSourceSample || !this.sourceSampleCtx) return null;
    const sw = this.sourceSampleCanvas.width;
    const sh = this.sourceSampleCanvas.height;
    const cx = Math.max(0, Math.min(sw - 1, Math.round(clamp01(u01) * (sw - 1))));
    const cy = Math.max(0, Math.min(sh - 1, Math.round(clamp01(v01) * (sh - 1))));
    const x0 = Math.max(0, cx - 1);
    const y0 = Math.max(0, cy - 1);
    const rw = Math.min(sw - x0, 3);
    const rh = Math.min(sh - y0, 3);
    const data = this.sourceSampleCtx.getImageData(x0, y0, rw, rh).data;
    let r = 0,
      g = 0,
      b = 0;
    const cnt = Math.max(1, rw * rh);
    for (let i = 0; i < cnt; i++) {
      r += data[i * 4 + 0];
      g += data[i * 4 + 1];
      b += data[i * 4 + 2];
    }
    return [r / (cnt * 255), g / (cnt * 255), b / (cnt * 255)];
  }

  upload3DLUT(rgbaData: Uint8Array | null, size: number): void {
    const gl = this.gl;
    if (!rgbaData || size < 2) {
      this.hasLut3D = false;
      return;
    }
    gl.activeTexture(gl.TEXTURE4);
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

  render(
    params: XMPParams,
    presetAmount: number,
    lutStrength = 100,
    masks: LocalMask[] = [],
    softProof?: SoftProofOptions
  ): number {
    if (!this.hasTexture) return 0;
    const t0 = performance.now();
    const gl = this.gl;
    gl.useProgram(this.program);

    const amt = clamp01(presetAmount / 100);

    // 1. Camera Profile + Bradford LMS White Balance 3x3 matrices
    const camMat = computeCameraProfileMatrix(params.camera_profile);
    const wbMat = computeBradfordWBMatrix(params.temp, params.tint);
    gl.uniformMatrix3fv(this.uniforms.u_camProfMat, false, mat3ToGlslColMajor(camMat));
    gl.uniformMatrix3fv(this.uniforms.u_wbMat, false, mat3ToGlslColMajor(wbMat));
    gl.uniform1f(this.uniforms.u_autoTone, params.auto_tone ? 1.0 : 0.0);

    // 2. 1024x1 RGBA16F Tone Luminance LUT
    const hasTone =
      Math.abs(params.exposure) > 1e-4 ||
      Math.abs(params.contrast) > 1e-3 ||
      Math.abs(params.highlights) > 0.1 ||
      Math.abs(params.shadows) > 0.1 ||
      Math.abs(params.whites) > 0.1 ||
      Math.abs(params.blacks) > 0.1;
    gl.uniform1f(this.uniforms.u_hasTone, hasTone ? 1.0 : 0.0);
    if (hasTone) {
      const toneData = buildToneLuminanceRgbaFloatLUT(
        params.exposure,
        params.contrast,
        params.highlights,
        params.shadows,
        params.whites,
        params.blacks,
        1024
      );
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.toneTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 1024, 1, 0, gl.RGBA, gl.FLOAT, toneData);
    }

    // 3. Camera Calibration 3x3 matrix
    const hasCal =
      Math.abs(params.cal_red_hue) > 0.1 ||
      Math.abs(params.cal_red_sat) > 0.1 ||
      Math.abs(params.cal_green_hue) > 0.1 ||
      Math.abs(params.cal_green_sat) > 0.1 ||
      Math.abs(params.cal_blue_hue) > 0.1 ||
      Math.abs(params.cal_blue_sat) > 0.1;
    gl.uniform1f(this.uniforms.u_hasCal, hasCal ? 1.0 : 0.0);
    if (hasCal) {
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
    }
    gl.uniform1f(this.uniforms.u_shadowTint, params.shadow_tint / 100);

    // 4. 1024x1 RGBA16F Monotone PCHIP Tone Curve LUT
    const curveRes = buildCombinedCurveRgbaFloatLUT(params, 1024);
    gl.uniform1f(this.uniforms.u_hasCurve, curveRes.hasCurve ? 1.0 : 0.0);
    if (curveRes.hasCurve && curveRes.data) {
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 1024, 1, 0, gl.RGBA, gl.FLOAT, curveRes.data);
    }

    // 5. 720x1 RGBA16F OKLab 8-Channel Color Mixer (HSL)
    const hslRes = buildOklabHslRgbaFloatLUT(params, 720);
    gl.uniform1f(this.uniforms.u_hasHSL, hslRes.hasHSL ? 1.0 : 0.0);
    if (hslRes.hasHSL && hslRes.data) {
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.hslTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 720, 1, 0, gl.RGBA, gl.FLOAT, hslRes.data);
    }

    // 6. 3D Point Color Uniforms (up to 8 swatches)
    const activePcs = (params.point_colors || [])
      .filter(
        (pc) =>
          pc &&
          pc.enabled &&
          (Math.abs(pc.hue_shift) > 0.1 ||
            Math.abs(pc.sat_shift) > 0.1 ||
            Math.abs(pc.lum_shift) > 0.1)
      )
      .slice(0, MAX_POINT_COLORS);
    gl.uniform1i(this.uniforms.u_ptCount, activePcs.length);
    if (activePcs.length > 0) {
      const ptSrc = new Float32Array(MAX_POINT_COLORS * 4);
      const ptShift = new Float32Array(MAX_POINT_COLORS * 4);
      const ptRange = new Float32Array(MAX_POINT_COLORS * 4);
      for (let k = 0; k < activePcs.length; k++) {
        const pc = activePcs[k];
        const o = k * 4;
        ptSrc[o + 0] = pc.src_hue;
        ptSrc[o + 1] = pc.src_sat;
        ptSrc[o + 2] = pc.src_lum;
        ptShift[o + 0] = pc.hue_shift * 0.45;
        ptShift[o + 1] = pc.sat_shift / 100;
        ptShift[o + 2] = (pc.lum_shift / 100) * 0.2;
        ptRange[o + 0] = Math.max(8.0, (pc.hue_range ?? 50) * 0.9);
        ptRange[o + 1] = Math.max(8.0, (pc.sat_range ?? 50) * 0.85);
        ptRange[o + 2] = Math.max(8.0, (pc.lum_range ?? 50) * 0.85);
      }
      gl.uniform4fv(this.uniforms.u_ptSrc, ptSrc);
      gl.uniform4fv(this.uniforms.u_ptShift, ptShift);
      gl.uniform4fv(this.uniforms.u_ptRange, ptRange);
    }

    // 7. 3-Way + Global OKLab Color Grading
    const hasCG =
      params.split_shadow_sat > 0.1 ||
      params.split_highlight_sat > 0.1 ||
      params.cg_midtone_sat > 0.1 ||
      params.cg_global_sat > 0.1 ||
      Math.abs(params.cg_shadow_lum) > 0.1 ||
      Math.abs(params.cg_midtone_lum) > 0.1 ||
      Math.abs(params.cg_highlight_lum) > 0.1 ||
      Math.abs(params.cg_global_lum) > 0.1;
    gl.uniform1f(this.uniforms.u_hasCG, hasCG ? 1.0 : 0.0);
    if (hasCG) {
      const bal = Math.max(-100, Math.min(100, params.split_balance)) / 100;
      const blend = Math.max(0, Math.min(100, params.cg_blending ?? 50)) / 100;
      const pivot = Math.max(0.18, Math.min(0.82, 0.5 - bal * 0.22));
      const span = 0.12 + blend * 0.38;
      gl.uniform2f(this.uniforms.u_cgZone, pivot, span);

      const [shA, shB] = gradingWheelToOklabAB(params.split_shadow_hue, params.split_shadow_sat);
      const [mdA, mdB] = gradingWheelToOklabAB(params.cg_midtone_hue, params.cg_midtone_sat);
      const [hiA, hiB] = gradingWheelToOklabAB(params.split_highlight_hue, params.split_highlight_sat);
      const [glA, glB] = gradingWheelToOklabAB(params.cg_global_hue, params.cg_global_sat);

      gl.uniform4f(this.uniforms.u_cgSh, shA, shB, (params.cg_shadow_lum / 100) * 0.12, 0);
      gl.uniform4f(this.uniforms.u_cgMd, mdA, mdB, (params.cg_midtone_lum / 100) * 0.12, 0);
      gl.uniform4f(this.uniforms.u_cgHi, hiA, hiB, (params.cg_highlight_lum / 100) * 0.12, 0);
      gl.uniform4f(this.uniforms.u_cgGl, glA * 0.85, glB * 0.85, (params.cg_global_lum / 100) * 0.1, 0);
    }

    // 8. 3D LUT, Presence, Detail & Soft Proofing Uniforms
    const resScale = Math.max(0.35, Math.max(this.imgWidth, this.imgHeight) / 1400.0);
    gl.uniform1f(this.uniforms.u_resScale, resScale);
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
    gl.uniform1f(this.uniforms.u_sharpenRadius, params.sharpen_radius || 1.0);
    gl.uniform1f(this.uniforms.u_edgeMask, params.sharpen_edge_masking / 100);
    gl.uniform1f(this.uniforms.u_vignette, params.vignette_amount / 100);
    gl.uniform1f(this.uniforms.u_grayscale, params.convert_to_grayscale ? 1.0 : 0.0);
    gl.uniform1f(this.uniforms.u_amount, amt);

    const spEnabled = Boolean(softProof?.enabled);
    const spMode = !spEnabled
      ? 0
      : softProof?.profile === 'adobe_rgb'
      ? 1
      : softProof?.profile === 'display_p3'
      ? 2
      : 0;
    gl.uniform1i(this.uniforms.u_softProofMode, spMode);
    gl.uniform1f(this.uniforms.u_gamutWarning, spEnabled && softProof?.gamutWarning ? 1.0 : 0.0);

    // 9. Local Masks Uniforms (in Linear Rec.2020 + OKLab)
    const activeMasks = (masks || [])
      .filter((m) => m && m.enabled && m.visible && (m.opacity ?? 100) > 0.05)
      .slice(0, MAX_LOCAL_MASKS);

    gl.uniform1i(this.uniforms.u_maskCount, activeMasks.length);
    gl.uniform1f(this.uniforms.u_aspect, this.imgWidth / Math.max(1, this.imgHeight));

    if (activeMasks.length > 0) {
      const meta = new Float32Array(MAX_LOCAL_MASKS * 4);
      const geom0 = new Float32Array(MAX_LOCAL_MASKS * 4);
      const geom1 = new Float32Array(MAX_LOCAL_MASKS * 4);
      const wbR0 = new Float32Array(MAX_LOCAL_MASKS * 4);
      const wbR1 = new Float32Array(MAX_LOCAL_MASKS * 4);
      const wbR2 = new Float32Array(MAX_LOCAL_MASKS * 4);
      const light0 = new Float32Array(MAX_LOCAL_MASKS * 4);
      const light1 = new Float32Array(MAX_LOCAL_MASKS * 4);
      const color0 = new Float32Array(MAX_LOCAL_MASKS * 4);
      const color1 = new Float32Array(MAX_LOCAL_MASKS * 4);
      const detail = new Float32Array(MAX_LOCAL_MASKS * 4);

      const parseHexToLinRec2020 = (hex: string): [number, number, number] => {
        const s = (hex || '#3B82F6').replace('#', '').trim();
        const full = s.length === 3 ? s.split('').map((ch) => ch + ch).join('') : s;
        let sr = 0.231,
          sg = 0.51,
          sb = 0.965;
        if (full.length === 6) {
          const n = parseInt(full, 16);
          if (Number.isFinite(n)) {
            sr = ((n >> 16) & 255) / 255;
            sg = ((n >> 8) & 255) / 255;
            sb = (n & 255) / 255;
          }
        }
        const lr = srgbEotf(sr);
        const lg = srgbEotf(sg);
        const lb = srgbEotf(sb);
        const m = M_LIN_SRGB_TO_REC2020;
        return [
          m[0][0] * lr + m[0][1] * lg + m[0][2] * lb,
          m[1][0] * lr + m[1][1] * lg + m[1][2] * lb,
          m[2][0] * lr + m[2][1] * lg + m[2][2] * lb,
        ];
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
        const hasMaskWb = Math.abs(a.temp || 0) > 0.1 || Math.abs(a.tint || 0) > 0.1;
        if (hasMaskWb) {
          const mw = computeBradfordWBMatrix(a.temp || 0, a.tint || 0);
          wbR0[o + 0] = mw[0][0];
          wbR0[o + 1] = mw[0][1];
          wbR0[o + 2] = mw[0][2];
          wbR1[o + 0] = mw[1][0];
          wbR1[o + 1] = mw[1][1];
          wbR1[o + 2] = mw[1][2];
          wbR2[o + 0] = mw[2][0];
          wbR2[o + 1] = mw[2][1];
          wbR2[o + 2] = mw[2][2];
        }

        const hasMaskTone =
          Math.abs(a.exposure || 0) > 1e-4 ||
          Math.abs(a.contrast || 0) > 0.1 ||
          Math.abs(a.highlights || 0) > 0.1 ||
          Math.abs(a.shadows || 0) > 0.1 ||
          Math.abs(a.whites || 0) > 0.1 ||
          Math.abs(a.blacks || 0) > 0.1;

        light0[o + 0] = a.exposure || 0;
        light0[o + 1] = (a.contrast || 0) / 100;
        light0[o + 2] = (a.highlights || 0) / 100;
        light0[o + 3] = (a.shadows || 0) / 100;

        light1[o + 0] = (a.whites || 0) / 100;
        light1[o + 1] = (a.blacks || 0) / 100;
        light1[o + 2] = hasMaskWb ? 1.0 : 0.0;
        light1[o + 3] = hasMaskTone ? 1.0 : 0.0;

        color0[o + 0] = ((a.hue || 0) * Math.PI) / 180;
        color0[o + 1] = (a.saturation || 0) / 100;
        color0[o + 2] = (a.vibrance || 0) / 100;
        color0[o + 3] = clamp01((a.color_overlay_amount || 0) / 100);

        const [or, og, ob] = parseHexToLinRec2020(a.color_overlay);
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
      gl.uniform4fv(this.uniforms.u_maskWbR0, wbR0);
      gl.uniform4fv(this.uniforms.u_maskWbR1, wbR1);
      gl.uniform4fv(this.uniforms.u_maskWbR2, wbR2);
      gl.uniform4fv(this.uniforms.u_maskLight0, light0);
      gl.uniform4fv(this.uniforms.u_maskLight1, light1);
      gl.uniform4fv(this.uniforms.u_maskColor0, color0);
      gl.uniform4fv(this.uniforms.u_maskColor1, color1);
      gl.uniform4fv(this.uniforms.u_maskDetail, detail);
    }

    gl.drawArrays(gl.TRIANGLES, 0, 6);
    return Math.max(0.5, +(performance.now() - t0).toFixed(1));
  }

  sampleHistogramPixels(): Uint8ClampedArray | null {
    if (!this.hasTexture || !this.histCtx) return null;
    this.histCtx.drawImage(this.gl.canvas, 0, 0, this.histCanvas.width, this.histCanvas.height);
    return this.histCtx.getImageData(0, 0, this.histCanvas.width, this.histCanvas.height).data;
  }

  dispose(): void {
    const gl = this.gl;
    gl.deleteTexture(this.imageTex);
    gl.deleteTexture(this.toneTex);
    gl.deleteTexture(this.curveTex);
    gl.deleteTexture(this.hslTex);
    gl.deleteTexture(this.lut3DTex);
    gl.deleteProgram(this.program);
  }
}
