/**
 * Nguồn Shader GLSL 3.00 cho hệ màu chuẩn Canonical Linear Rec.2020 + OKLab của mgPhoto.
 *
 * NOTE (Tách module & Đồng bộ toán học):
 * - Tách riêng GLSL khỏi `webglColorEngine.ts` giúp việc đọc, kiểm định toán học và đối chiếu
 *   1:1 với `backend/core/color_engine.py` & `backend/core/local_masks.py` trở nên cực kỳ trực quan.
 * - Mọi ma trận 3x3 khai báo `const mat3(...)` trong GLSL theo thứ tự **cột trước (column-major)**!
 *   Khi chỉnh sửa bất kỳ hệ số ma trận nào, luôn kiểm tra lại bộ test `test_color_science_v2.py`
 *   để đảm bảo sai số GPU/CPU ΔE2000 luôn < 0.20 (không thể phân biệt bằng mắt thường).
 */

export const CANONICAL_VERTEX_SHADER = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  // Lật trục Y để ảnh texture HTML/JPEG (gốc trên-trái) khớp chính xác với tọa độ màn hình
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

export const CANONICAL_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp sampler3D;

in vec2 v_uv;
out vec4 outColor;

// --- Texture Samplers ---
uniform sampler2D u_image;      // Ảnh nguồn sRGB (mipmap trilinear khi thu nhỏ, linear khi phóng to)
uniform sampler2D u_toneLUT;    // 1024x1 RGBA16F: R = độ sáng tuyến tính đích Y_out theo u = Y/(Y+1)
uniform sampler2D u_curveLUT;   // 1024x1 RGBA16F: R, G, B đường cong ánh sáng PCHIP đơn điệu
uniform sampler2D u_hslLUT;     // 720x1  RGBA16F: R = dh (độ), G = ds, B = dl trong OKLab
uniform sampler3D u_lut3D;      // NxNxN  Bộ màu 3D .cube lấy mẫu phần cứng trilinear

// --- Ma trận không gian màu CIE (D65) & thông số ảnh ---
uniform vec2 u_texelSize;
uniform float u_resScale;       // Tỷ lệ theo cạnh dài / 1400px -> bán kính Clarity/Texture nhất quán mọi mức zoom
uniform mat3 u_srgbToRec2020;
uniform mat3 u_rec2020ToSrgb;
uniform mat3 u_rec2020ToAdobe;
uniform mat3 u_adobeToSrgb;
uniform mat3 u_rec2020ToP3;
uniform mat3 u_p3ToSrgb;

// --- Thông số chỉnh màu toàn cục ---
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

// --- Điểm màu 3 chiều (Point Color, tối đa 8 mẫu trong OKLab, 0 roundtrip CPU) ---
uniform int u_ptCount;
uniform vec4 u_ptSrc[8];        // x=srcHue(0..360), y=srcSat(0..100), z=srcLum(0..100)
uniform vec4 u_ptShift[8];      // x=hueShift*0.45, y=satShift/100, z=(lumShift/100)*0.20
uniform vec4 u_ptRange[8];      // x=max(8,hueRange*0.9), y=max(8,satRange*0.85), z=max(8,lumRange*0.85)

// --- Phân màu 3 vùng + Toàn cục (OKLab Color Grading) ---
uniform float u_hasCG;
uniform vec2 u_cgZone;          // x=pivot, y=span
uniform vec4 u_cgSh;            // x=da, y=db, z=dl
uniform vec4 u_cgMd;            // x=da, y=db, z=dl
uniform vec4 u_cgHi;            // x=da, y=db, z=dl
uniform vec4 u_cgGl;            // x=da*0.85, y=db*0.85, z=dl

// --- Xem thử màu in/xuất (Soft Proofing) ---
uniform int u_softProofMode;    // 0=sRGB, 1=Adobe RGB (1998), 2=Display P3
uniform float u_gamutWarning;   // 1.0 = tô màu xanh ngọc (#06B6D4) vùng vượt dải màu

// --- Mặt nạ cục bộ không phá hủy (tối đa 12 lớp trong Linear Rec.2020 + OKLab) ---
uniform int u_maskCount;
uniform float u_aspect;
uniform vec4 u_maskMeta[12];    // x=loại(0=radial,1=rect,2=linear), y=feather(0..1), z=opacity(0..1), w=inverted(0/1)
uniform vec4 u_maskGeom0[12];   // radial/rect: cx, cy, rx, ry; linear: x1, y1, x2, y2
uniform vec4 u_maskGeom1[12];   // x=cos(rot), y=sin(rot)
uniform vec4 u_maskWbR0[12];    // hàng 0 ma trận Bradford WB 3x3
uniform vec4 u_maskWbR1[12];    // hàng 1 ma trận Bradford WB 3x3
uniform vec4 u_maskWbR2[12];    // hàng 2 ma trận Bradford WB 3x3
uniform vec4 u_maskLight0[12];  // exposure(EV), contrast(-1..1), highlights(-1..1), shadows(-1..1)
uniform vec4 u_maskLight1[12];  // whites(-1..1), blacks(-1..1), hasWb(0/1), hasTone(0/1)
uniform vec4 u_maskColor0[12];  // hueRad, saturation(-1..1), vibrance(-1..1), overlayAmt(0..1)
uniform vec4 u_maskColor1[12];  // overlayLinearRec2020.rgb
uniform vec4 u_maskDetail[12];  // texture(-1..1), clarity(-1..1), sharpness(0..1)

const vec3 REC2020_LUMA = vec3(0.2627002, 0.6779981, 0.0593017);
const float PI = 3.141592653589793;

// Ma trận chuyển đổi trực tiếp Linear Rec.2020 <-> OKLab (khai báo column-major theo chuẩn GLSL)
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

// Nén dải màu bảo toàn sắc độ (constant-hue gamut mapping) thay vì cắt cứng từng kênh RGB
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
    // 1. Cấu hình máy ảnh & Cân bằng trắng Bradford LMS (không cắt 1.0 để bảo toàn vùng sáng!)
    c = max(u_camProfMat * c, vec3(0.0));
    c = max(u_wbMat * c, vec3(0.0));

    if (u_autoTone > 0.5) {
      vec3 encAt = srgbOetf3(clamp(c, 0.0, 1.0));
      c = srgbEotf3(clamp(encAt * 1.06 - 0.015, 0.0, 1.0));
    }

    // 2. Phơi sáng tuyến tính + Hồi phục vùng sáng + Tông cơ bản (LUT 1024x1 RGBA16F)
    if (u_hasTone > 0.5) {
      float yIn = max(luma2020(c), 0.0);
      float u = yIn / (yIn + 1.0);
      float tc = (u * 1023.0 + 0.5) / 1024.0;
      float yOut = texture(u_toneLUT, vec2(tc, 0.5)).r;
      c = applyLuminanceRatio(c, yIn, yOut);
    }

    // 3. Khử sương mù, Độ trong & Kết cấu chuẩn hóa theo độ phân giải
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

    // 4. Độ rực màu (có bảo vệ tông da quanh 55° OKLab) & Độ bão hòa trong OKLab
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

    // 5. Hiệu chỉnh màu máy ảnh (3x3 Primary Calibration + Shadow Tint)
    if (u_hasCal > 0.5) {
      c = max(u_calMat * c, vec3(0.0));
    }
    if (abs(u_shadowTint) > 0.001) {
      float lPer = srgbOetf1(clamp(luma2020(c), 0.0, 1.0));
      float st = u_shadowTint * 0.05 * clamp((0.45 - lPer) / 0.45, 0.0, 1.0);
      c = max(c + vec3(st * 0.5, -st, st * 0.5), vec3(0.0));
    }

    // 6. Đường cong ánh sáng PCHIP đơn điệu (1024x1 RGBA16F -> không dải gãy 8-bit)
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

    // 7. Gộp 1 lượt OKLab: Bộ trộn 8 kênh HSL + Điểm màu 3D + Phân màu 3 vùng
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

    // 8. Làm nét có mặt nạ biên, Tối 4 góc & Chuyển Đen trắng theo độ sáng cảm nhận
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

  // 9. Mặt nạ cục bộ tuần tự (Linear Rec.2020 + OKLab, đồng nhất tuyệt đối với backend/core/local_masks.py)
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

      if (l1.z > 0.5) {
        vec3 r0 = u_maskWbR0[i].xyz;
        vec3 r1 = u_maskWbR1[i].xyz;
        vec3 r2 = u_maskWbR2[i].xyz;
        mc = max(vec3(dot(r0, mc), dot(r1, mc), dot(r2, mc)), vec3(0.0));
      }

      if (l1.w > 0.5) {
        float yIn = max(luma2020(mc), 0.0);
        float yOut = evalToneScalar(yIn, l0.x, l0.y, l0.z, l0.w, l1.x, l1.y);
        mc = applyLuminanceRatio(mc, yIn, yOut);
      }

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

      if (col0.w > 1e-4) {
        float blend = col0.w * 0.65;
        float yC = clamp(luma2020(mc), 0.05, 1.5);
        vec3 tinted = col1.rgb * (0.35 + 0.65 * yC);
        mc = max(mix(mc, tinted, blend), vec3(0.0));
      }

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

  // 10. Bộ màu 3D .cube LUT (lấy mẫu phần cứng trilinear trong không gian sRGB [0..1])
  if (u_hasLut3D > 0.5 && u_lut3DStrength > 0.005) {
    vec3 srgbPre = srgbOetf3(gamutCompressLinRgb(u_rec2020ToSrgb * workFinal));
    float scale = (u_lut3DSize - 1.0) / u_lut3DSize;
    float offset = 0.5 / u_lut3DSize;
    vec3 lutColor = texture(u_lut3D, srgbPre * scale + offset).rgb;
    vec3 srgbPost = mix(srgbPre, lutColor, u_lut3DStrength);
    workFinal = max(u_srgbToRec2020 * srgbEotf3(srgbPost), vec3(0.0));
  }

  // 11. Chuyển đổi hiển thị / Xem thử màu in (Soft Proofing) & Nén dải màu bảo toàn sắc độ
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
    finalSrgb = mix(finalSrgb, vec3(0.024, 0.714, 0.831), 0.72); // Xanh ngọc #06B6D4 báo vượt dải màu
  }

  outColor = vec4(clamp(finalSrgb, 0.0, 1.0), 1.0);
}
`;
