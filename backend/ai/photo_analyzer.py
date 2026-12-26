"""
AI Scene, Exposure, White Balance & Face-Aware Color Analyzer for mgPhoto.
Analyzes individual photos or entire albums (~18ms/photo) to predict tailored, non-destructive
Lightroom XMP corrections (Exposure, Temp, Tint, Contrast, Highlights, Shadows, Whites, Blacks,
Dehaze, Vibrance) that stack cleanly with any .xmp preset — plus Reference Photo Color Matching!
"""

from __future__ import annotations

import math
from pathlib import Path
from typing import Any, Dict, List, Optional

import cv2
import numpy as np

from ai.face_analyzer import face_analyzer
from core.image_io import RawDecodeProfile, RawQualityMode, load_image_with_profile
from core.scheduler import scheduler


def _compute_image_stats(rgb_float: np.ndarray, detect_faces: bool = True) -> Dict[str, Any]:
    h, w = rgb_float.shape[:2]
    lum = (
        0.2126 * rgb_float[..., 0]
        + 0.7152 * rgb_float[..., 1]
        + 0.0722 * rgb_float[..., 2]
    ).astype(np.float32)

    p2, p15, p50, p85, p98 = [float(v) for v in np.percentile(lum, [2, 15, 50, 85, 98])]
    mean_lum = float(np.mean(lum))
    highlight_clip = float(np.mean(lum > 0.96))
    shadow_crush = float(np.mean(lum < 0.04))

    # CIELAB color cast analysis (ignore clipped whites & crushed blacks)
    u8 = np.clip(rgb_float * 255.0 + 0.5, 0, 255).astype(np.uint8)
    lab = cv2.cvtColor(u8, cv2.COLOR_RGB2LAB).astype(np.float32)
    mid_mask = (lum > 0.14) & (lum < 0.88)
    if np.any(mid_mask):
        # OpenCV uint8 LAB centers neutral at 128
        a_cast = float(np.median(lab[..., 1][mid_mask]) - 128.0)  # +magenta / -green
        b_cast = float(np.median(lab[..., 2][mid_mask]) - 128.0)  # +yellow(warm) / -blue(cool)
    else:
        a_cast, b_cast = 0.0, 0.0

    # Saturation / Vibrance estimate
    hsv = cv2.cvtColor(rgb_float, cv2.COLOR_RGB2HSV)
    mean_sat = float(np.mean(hsv[..., 1]))

    # Haze / dark-channel estimate
    dark_ch = np.min(rgb_float, axis=2)
    haze_score = float(np.percentile(dark_ch, 15))

    # Face-aware luminance (detects backlit portraits where face is darker than background!)
    face_count = 0
    face_lum: Optional[float] = None
    if detect_faces:
        try:
            with scheduler.gpu_slot():
                faces = face_analyzer.detect_faces(u8, detector_mode="yoloface_8n", confidence=0.52)
            face_count = len(faces)
            if faces:
                f_lums = []
                for f in faces:
                    x, y, bw, bh = f.bbox
                    roi = lum[y : y + bh, x : x + bw]
                    if roi.size > 0:
                        f_lums.append(float(np.median(roi)))
                if f_lums:
                    face_lum = float(np.mean(f_lums))
        except Exception:
            pass

    return {
        "p2": p2,
        "p15": p15,
        "p50": p50,
        "p85": p85,
        "p98": p98,
        "mean_lum": mean_lum,
        "highlight_clip": highlight_clip,
        "shadow_crush": shadow_crush,
        "a_cast": a_cast,
        "b_cast": b_cast,
        "mean_sat": mean_sat,
        "haze_score": haze_score,
        "face_count": face_count,
        "face_lum": face_lum,
    }


def analyze_single_photo(
    image_path: str,
    reference_stats: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Analyze a photo and compute tailored Lightroom XMP adjustments + Vietnamese scene diagnostics."""
    decoded = load_image_with_profile(
        image_path,
        profile=RawDecodeProfile.AI_ANALYSIS,
        target_size=480,
        output_bit_depth=32,
        quality_mode=RawQualityMode.BALANCED,
        use_cache=True,
    )
    rgb = decoded.image
    st = _compute_image_stats(rgb, detect_faces=True)

    tags: List[str] = []

    # Target exposure & color baselines (either studio neutral or matched to reference photo!)
    target_mid = reference_stats["p50"] if reference_stats else 0.48
    target_face = (
        reference_stats["face_lum"]
        if (reference_stats and reference_stats.get("face_lum") is not None)
        else 0.54
    )
    target_a = reference_stats["a_cast"] if reference_stats else 1.5  # Slight healthy warmth
    target_b = reference_stats["b_cast"] if reference_stats else 3.0

    # 1. Exposure & Backlit Face Compensation
    is_backlit = False
    if st["face_lum"] is not None:
        if st["p85"] - st["face_lum"] > 0.28 and st["face_lum"] < 0.44:
            is_backlit = True
            tags.append("Ngược sáng (mặt tối)")
        eff_mid = st["face_lum"] * 0.65 + st["p50"] * 0.35
        desired = target_face * 0.65 + target_mid * 0.35
    else:
        eff_mid = st["p50"]
        desired = target_mid

    ev_raw = math.log2(max(desired, 0.08) / max(eff_mid, 0.04)) * 0.68
    exposure = round(float(np.clip(ev_raw, -1.25, 1.35)), 2)

    if exposure >= 0.25:
        tags.append(f"Thiếu sáng ({exposure:+.2f} EV)")
    elif exposure <= -0.25:
        tags.append(f"Dư sáng ({exposure:+.2f} EV)")
    else:
        tags.append("Ánh sáng cân bằng")

    # 2. Highlights & Shadows
    highlights = 0.0
    shadows = 0.0
    if is_backlit:
        shadows = round(float(np.clip((0.50 - (st["face_lum"] or 0.4)) * 160.0, 18.0, 55.0)), 1)
        highlights = round(float(np.clip(-(st["p98"] - 0.85) * 240.0, -55.0, -15.0)), 1)
    else:
        if st["highlight_clip"] > 0.03 or st["p98"] > 0.94:
            highlights = round(float(np.clip(-20.0 - st["highlight_clip"] * 220.0, -55.0, -12.0)), 1)
            tags.append("Cháy nhẹ vùng sáng")
        if st["shadow_crush"] > 0.08 or st["p15"] < 0.12:
            shadows = round(float(np.clip(18.0 + st["shadow_crush"] * 180.0, 12.0, 48.0)), 1)
            tags.append("Vùng tối hơi bệt")

    # 3. Contrast, Whites, Blacks & Dehaze
    dyn_range = st["p98"] - st["p2"]
    contrast = 0.0
    dehaze = 0.0
    blacks = 0.0
    whites = 0.0

    if dyn_range < 0.62:
        contrast = round(float(np.clip((0.68 - dyn_range) * 75.0, 8.0, 28.0)), 1)
        tags.append("Thiếu tương phản")
    elif dyn_range > 0.92 and st["p85"] - st["p15"] > 0.62:
        contrast = -8.0

    if st["haze_score"] > 0.14:
        dehaze = round(float(np.clip((st["haze_score"] - 0.11) * 140.0, 6.0, 26.0)), 1)
        blacks = round(float(np.clip(-(st["haze_score"] - 0.10) * 120.0, -22.0, -5.0)), 1)
        tags.append("Hơi mù / sương")
    elif st["p2"] > 0.07:
        blacks = round(float(np.clip(-(st["p2"] - 0.04) * 160.0, -18.0, -4.0)), 1)

    if st["p98"] < 0.86 and not is_backlit:
        whites = round(float(np.clip((0.90 - st["p98"]) * 120.0, 5.0, 22.0)), 1)

    # 4. Auto White Balance (Skin-safe gentle neutralization)
    b_diff = st["b_cast"] - target_b
    a_diff = st["a_cast"] - target_a

    # Dampen correction so we don't kill natural golden hour or warm indoor ambiance
    temp = round(float(np.clip(-b_diff * 1.45, -28.0, 28.0)), 1)
    tint = round(float(np.clip(-a_diff * 1.35, -22.0, 22.0)), 1)
    if abs(temp) < 3.0:
        temp = 0.0
    if abs(tint) < 3.0:
        tint = 0.0

    if b_diff > 6.5:
        tags.append("Ám vàng ấm")
    elif b_diff < -5.5:
        tags.append("Ám xanh lạnh")
    if a_diff < -4.5:
        tags.append("Ám xanh lá đèn tuýp")

    # 5. Vibrance
    vibrance = 0.0
    if st["mean_sat"] < 0.24:
        vibrance = round(float(np.clip((0.28 - st["mean_sat"]) * 130.0, 6.0, 22.0)), 1)
        tags.append("Màu hơi nhạt")
    elif st["mean_sat"] > 0.56:
        vibrance = round(float(np.clip(-(st["mean_sat"] - 0.52) * 80.0, -16.0, -5.0)), 1)

    if st["face_count"] > 0:
        tags.append(f"{st['face_count']} khuôn mặt")

    deltas = {
        "exposure": exposure,
        "temp": temp,
        "tint": tint,
        "contrast": contrast,
        "highlights": highlights,
        "shadows": shadows,
        "whites": whites,
        "blacks": blacks,
        "dehaze": dehaze,
        "vibrance": vibrance,
    }

    return {
        "image_path": str(Path(image_path).resolve()),
        "tags": tags,
        "face_count": st["face_count"],
        "metrics": {
            "brightness_pct": round(st["p50"] * 100.0, 1),
            "face_brightness_pct": round(st["face_lum"] * 100.0, 1) if st["face_lum"] is not None else None,
            "warmth_cast": round(st["b_cast"], 1),
            "tint_cast": round(st["a_cast"], 1),
            "saturation_pct": round(st["mean_sat"] * 100.0, 1),
        },
        "deltas": deltas,
    }


def analyze_batch_album(
    image_paths: List[str],
    reference_path: Optional[str] = None,
) -> Dict[str, Any]:
    """Analyze every photo in an album individually (computing reference stats ONCE and reporting failures)."""
    ref_stats = None
    if reference_path and Path(reference_path).exists():
        ref_res = load_image_with_profile(
            reference_path,
            profile=RawDecodeProfile.AI_ANALYSIS,
            target_size=480,
            output_bit_depth=32,
            quality_mode=RawQualityMode.BALANCED,
            use_cache=True,
        )
        ref_stats = _compute_image_stats(ref_res.image, detect_faces=True)

    results = []
    failed = []
    for p in image_paths:
        try:
            results.append(analyze_single_photo(p, reference_stats=ref_stats))
        except Exception as e:
            failed.append({"image_path": p, "error": str(e)})

    return {
        "count": len(results),
        "failed_count": len(failed),
        "failed": failed,
        "matched_to_reference": bool(ref_stats is not None),
        "results": results,
    }
