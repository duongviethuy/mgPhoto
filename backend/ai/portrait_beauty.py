"""Studio-grade portrait beauty engine: face-scale Frequency Separation, blemish & under-eye healing, rosy glow, and eye/teeth enhancement."""

from __future__ import annotations

from dataclasses import dataclass
from typing import List, Optional, Tuple

import cv2
import numpy as np

from .face_analyzer import DetectedFace, face_analyzer

# MediaPipe under-eye dark-circle polygon indices
LEFT_UNDER_EYE_IDX = [33, 7, 163, 144, 145, 153, 154, 155, 133, 243, 112, 26, 22, 23, 24, 110, 25]
RIGHT_UNDER_EYE_IDX = [362, 382, 381, 380, 374, 373, 390, 249, 263, 255, 339, 254, 253, 252, 256, 341, 463]


@dataclass
class PortraitBeautySettings:
    enabled: bool = False
    preserve_identity: bool = True  # Khoá nét mặt gốc & giữ nốt ruồi / ngũ quan
    skin_smooth: float = 0.0  # 0..100 (Mịn da giữ vân)
    skin_brighten: float = 0.0  # 0..100 (Trắng hồng da mặt)
    blemish_remove: float = 0.0  # 0..100 (Xóa mụn / khuyết điểm)
    dark_circle_remove: float = 0.0  # 0..100 (Xóa quầng thâm mắt)
    eye_teeth_brighten: float = 0.0  # 0..100 (Sáng mắt & Trắng răng)
    lip_tint: float = 0.0  # 0..100 (Hồng môi tự nhiên)

    def is_active(self) -> bool:
        return self.enabled and (
            self.skin_smooth > 0.5
            or self.skin_brighten > 0.5
            or self.blemish_remove > 0.5
            or self.dark_circle_remove > 0.5
            or self.eye_teeth_brighten > 0.5
            or self.lip_tint > 0.5
        )


def _median_face_width(faces: List[DetectedFace], img_shape: Tuple[int, int]) -> float:
    if not faces:
        return float(min(img_shape)) * 0.25
    widths = [float(f.bbox[2]) for f in faces]
    return max(60.0, float(np.median(widths)))


def _build_under_eye_mask(faces: List[DetectedFace], h: int, w: int) -> np.ndarray:
    mask = np.zeros((h, w), dtype=np.float32)
    for face in faces:
        if not getattr(face, "selected", True):
            continue
        if face.landmarks is None or len(face.landmarks) < 468:
            continue
        for idxs in (LEFT_UNDER_EYE_IDX, RIGHT_UNDER_EYE_IDX):
            poly = face.landmarks[idxs].astype(np.int32)
            cv2.fillPoly(mask, [poly], 1.0)
    if np.any(mask > 0):
        k = max(9, int(min(h, w) * 0.015) | 1)
        mask = cv2.GaussianBlur(mask, (k, k), 0)
    return np.clip(mask, 0.0, 1.0)


def _remove_blemishes_and_dark_circles(
    rgb_u8: np.ndarray,
    skin_mask: np.ndarray,
    faces: List[DetectedFace],
    strength: float,
    preserve_moles: bool = True,
) -> np.ndarray:
    """Multi-scale acne/spot healing while preserving natural moles & facial contours when requested."""
    if strength <= 0.01 or not np.any(skin_mask > 0.15):
        return rgb_u8

    h, w = rgb_u8.shape[:2]
    face_w = _median_face_width(faces, (h, w))
    bg_sigma = max(4.0, min(18.0, face_w * 0.032))

    lab = cv2.cvtColor(rgb_u8, cv2.COLOR_RGB2LAB).astype(np.float32)
    l_ch, a_ch, b_ch = cv2.split(lab)

    l_bg = cv2.GaussianBlur(l_ch, (0, 0), sigmaX=bg_sigma)
    a_bg = cv2.GaussianBlur(a_ch, (0, 0), sigmaX=bg_sigma)

    dark_diff = l_bg - l_ch
    red_diff = a_ch - a_bg

    dark_thr = max(4.2, 13.0 - strength * 7.8)
    red_thr = max(2.8, 8.5 - strength * 5.0)

    is_blemish = (dark_diff > dark_thr) | (red_diff > red_thr)
    if preserve_moles:
        # Natural moles / beauty marks are very dark (high dark_diff) WITHOUT inflammatory redness (low red_diff)
        is_natural_mole = (dark_diff > 22.0) & (red_diff < 3.2)
        is_blemish = is_blemish & (~is_natural_mole)

    spot_mask = (is_blemish & (skin_mask > 0.35)).astype(np.uint8) * 255

    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(spot_mask, connectivity=8)
    max_spot_area = max(90, int((face_w * 0.085) ** 2))
    filtered = np.zeros_like(spot_mask)
    for idx in range(1, num_labels):
        area = stats[idx, cv2.CC_STAT_AREA]
        if 2 <= area <= max_spot_area:
            filtered[labels == idx] = 255

    out = rgb_u8.astype(np.float32)
    if np.any(filtered):
        k_dil = max(3, int(round(face_w * 0.012)) | 1)
        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k_dil, k_dil))
        filtered = cv2.dilate(filtered, kernel, iterations=1)
        radius = max(4, min(12, int(round(face_w * 0.02))))
        inpainted = cv2.inpaint(rgb_u8, filtered, inpaintRadius=radius, flags=cv2.INPAINT_TELEA)
        blend = (cv2.GaussianBlur(filtered.astype(np.float32) / 255.0, (7, 7), 0) * min(1.0, strength * 1.1))[..., None]
        out = out * (1.0 - blend) + inpainted.astype(np.float32) * blend

    # Soften under-eye dark circles using MediaPipe landmarks
    under_eye = _build_under_eye_mask(faces, h, w) * skin_mask
    if np.any(under_eye > 0.05):
        out_u8 = np.clip(out, 0, 255).astype(np.uint8)
        lab2 = cv2.cvtColor(out_u8, cv2.COLOR_RGB2LAB).astype(np.float32)
        lab2[..., 0] = np.clip(lab2[..., 0] + under_eye * strength * 14.0, 0.0, 255.0)
        lab2[..., 1] = np.clip(lab2[..., 1] - under_eye * strength * 2.5, 0.0, 255.0)
        lifted = cv2.cvtColor(lab2.astype(np.uint8), cv2.COLOR_LAB2RGB).astype(np.float32)
        out = lifted

    return np.clip(out, 0, 255).astype(np.uint8)


def _studio_frequency_separation(
    rgb_float: np.ndarray,
    skin_mask: np.ndarray,
    faces: List[DetectedFace],
    strength: float,
    preserve_features: bool = True,
) -> np.ndarray:
    """True face-scale multi-layer Frequency Separation (locks structural edges/moles when preserve_features=True)."""
    if strength <= 0.01 or not np.any(skin_mask > 0.05):
        return rgb_float

    h, w = rgb_float.shape[:2]
    face_w = _median_face_width(faces, (h, w))
    u8 = np.clip(rgb_float * 255.0 + 0.5, 0, 255).astype(np.uint8)

    sigma_s = float(np.clip(face_w * 0.085, 18.0, 75.0))
    sigma_r = float(0.18 + strength * 0.24)
    even_u8 = cv2.edgePreservingFilter(u8, flags=cv2.RECURS_FILTER, sigma_s=sigma_s, sigma_r=sigma_r)
    even_f = even_u8.astype(np.float32) / 255.0

    d_med = max(9, min(21, int(round(face_w * 0.04)) | 1))
    smooth_u8 = cv2.bilateralFilter(
        even_u8, d=d_med, sigmaColor=28.0 + strength * 48.0, sigmaSpace=max(10.0, face_w * 0.05)
    )
    smooth_f = smooth_u8.astype(np.float32) / 255.0

    pore_sigma = max(1.0, min(2.6, face_w * 0.0055))
    low_pore = cv2.GaussianBlur(rgb_float, (0, 0), sigmaX=pore_sigma)
    high_pores = rgb_float - low_pore

    pore_keep = 0.52 * (1.0 - 0.35 * strength) if preserve_features else 0.45 * (1.0 - 0.45 * strength)
    recombined = np.clip(smooth_f * 0.72 + even_f * 0.28 + high_pores * pore_keep, 0.0, 1.0)

    eff_mask = skin_mask
    if preserve_features:
        # Protect structural edges (eyelids, nostrils, dimples, moles, eyebrow hairs, lip creases) from any blurring!
        lum = (0.2126 * rgb_float[..., 0] + 0.7152 * rgb_float[..., 1] + 0.0722 * rgb_float[..., 2]).astype(
            np.float32
        )
        gx = cv2.Sobel(lum, cv2.CV_32F, 1, 0, ksize=3)
        gy = cv2.Sobel(lum, cv2.CV_32F, 0, 1, ksize=3)
        edge_strength = np.clip((np.abs(gx) + np.abs(gy)) * 4.2, 0.0, 1.0)
        feature_guard = 1.0 - cv2.GaussianBlur(edge_strength, (5, 5), 0) * 0.85
        eff_mask = skin_mask * np.clip(feature_guard, 0.12, 1.0)

    alpha = (eff_mask * np.clip(strength * 0.92, 0.0, 0.92))[..., None]
    return np.clip(rgb_float * (1.0 - alpha) + recombined * alpha, 0.0, 1.0)


def _rosy_skin_brighten(
    rgb_float: np.ndarray, skin_mask: np.ndarray, strength: float
) -> np.ndarray:
    """Studio 'trắng hồng' (luminous fair-rosy) facial skin brightening + gentle shine control in CIELAB."""
    if strength <= 0.01 or not np.any(skin_mask > 0.05):
        return rgb_float

    lab = cv2.cvtColor(rgb_float.astype(np.float32), cv2.COLOR_RGB2LAB)
    l_ch = lab[..., 0]  # 0..100
    a_ch = lab[..., 1]
    b_ch = lab[..., 2]

    # Highlight-protected brightness lift (avoids blowing out forehead/nose specular highlights)
    l_protect = np.clip((95.0 - l_ch) / 40.0, 0.12, 1.0)
    lab[..., 0] = np.clip(l_ch + skin_mask * strength * 12.5 * l_protect, 0.0, 100.0)
    # Soft pink/peach warmth (+a) & reduce dull yellow/sallow cast (-b)
    lab[..., 1] = np.clip(a_ch + skin_mask * strength * 3.4, -127.0, 127.0)
    lab[..., 2] = np.clip(b_ch - skin_mask * strength * 4.5, -127.0, 127.0)

    return np.clip(cv2.cvtColor(lab, cv2.COLOR_LAB2RGB), 0.0, 1.0)


def _brighten_eyes_and_teeth(
    rgb_float: np.ndarray,
    eye_mask: np.ndarray,
    teeth_mask: np.ndarray,
    strength: float,
) -> np.ndarray:
    if strength <= 0.01:
        return rgb_float

    out = rgb_float.copy()

    # 1. Eye brightening + crisp iris clarity
    if np.any(eye_mask > 0.05):
        blur = cv2.GaussianBlur(out, (0, 0), sigmaX=1.8)
        detail = out - blur
        eye_w = (eye_mask * strength)[..., None]
        out = np.clip(out + eye_w * (0.085 + detail * 1.15), 0.0, 1.0)

    # 2. Teeth whitening
    if np.any(teeth_mask > 0.05):
        lab = cv2.cvtColor(out.astype(np.float32), cv2.COLOR_RGB2LAB)
        tooth_gate = (
            teeth_mask
            * np.clip((lab[..., 0] - 38.0) / 28.0, 0.0, 1.0)
            * np.clip((20.0 - lab[..., 1]) / 16.0, 0.0, 1.0)
        )
        lab[..., 0] = np.clip(lab[..., 0] + tooth_gate * strength * 14.0, 0.0, 100.0)
        lab[..., 2] = np.clip(lab[..., 2] - tooth_gate * strength * 13.0, -127.0, 127.0)
        out = np.clip(cv2.cvtColor(lab, cv2.COLOR_LAB2RGB), 0.0, 1.0)

    return out


def _soften_dark_circles(
    rgb_float: np.ndarray,
    skin_mask: np.ndarray,
    faces: List[DetectedFace],
    strength: float,
) -> np.ndarray:
    if strength <= 0.01:
        return rgb_float
    h, w = rgb_float.shape[:2]
    under_eye = _build_under_eye_mask(faces, h, w) * skin_mask
    if not np.any(under_eye > 0.05):
        return rgb_float
    lab = cv2.cvtColor(rgb_float.astype(np.float32), cv2.COLOR_RGB2LAB)
    lab[..., 0] = np.clip(lab[..., 0] + under_eye * strength * 11.5, 0.0, 100.0)
    lab[..., 1] = np.clip(lab[..., 1] - under_eye * strength * 1.8, -127.0, 127.0)
    lab[..., 2] = np.clip(lab[..., 2] + under_eye * strength * 1.5, -127.0, 127.0)
    return np.clip(cv2.cvtColor(lab, cv2.COLOR_LAB2RGB), 0.0, 1.0)


def _apply_lip_tint(rgb_float: np.ndarray, lips_mask: np.ndarray, strength: float) -> np.ndarray:
    """Subtle natural rosy-coral lip enhancement strictly inside MediaPipe lip mask."""
    if strength <= 0.01 or not np.any(lips_mask > 0.05):
        return rgb_float
    lab = cv2.cvtColor(rgb_float.astype(np.float32), cv2.COLOR_RGB2LAB)
    lab[..., 1] = np.clip(lab[..., 1] + lips_mask * strength * 15.0, -127.0, 127.0)
    lab[..., 2] = np.clip(lab[..., 2] + lips_mask * strength * 3.0, -127.0, 127.0)
    lab[..., 0] = np.clip(lab[..., 0] - lips_mask * strength * 2.0, 0.0, 100.0)
    return np.clip(cv2.cvtColor(lab, cv2.COLOR_LAB2RGB), 0.0, 1.0)


def apply_portrait_beauty(
    rgb_float: np.ndarray,
    settings: PortraitBeautySettings,
    cached_faces: Optional[List[DetectedFace]] = None,
    cached_masks: Optional[dict] = None,
) -> Tuple[np.ndarray, List[DetectedFace], Optional[dict]]:
    """Run studio portrait beauty pipeline using cached faces & masks so slider drags take ~20ms."""
    u8 = np.clip(rgb_float * 255.0 + 0.5, 0, 255).astype(np.uint8)
    faces = cached_faces if cached_faces is not None else face_analyzer.detect_faces(u8)

    if not settings.is_active() or not faces:
        return rgb_float, faces, cached_masks

    masks = cached_masks if cached_masks is not None else face_analyzer.build_face_masks(u8, faces)
    skin_mask = masks["skin"]

    # Step 1: Blemish removal
    if settings.blemish_remove > 0.5:
        u8 = _remove_blemishes_and_dark_circles(
            u8,
            skin_mask,
            faces,
            settings.blemish_remove / 100.0,
            preserve_moles=settings.preserve_identity,
        )
        out = u8.astype(np.float32) / 255.0
    else:
        out = rgb_float.copy()

    # Step 2: Dedicated Under-Eye Dark Circle softening
    if settings.dark_circle_remove > 0.5:
        out = _soften_dark_circles(out, skin_mask, faces, settings.dark_circle_remove / 100.0)

    # Step 3: Face-scale multi-layer Frequency Separation skin smoothing
    if settings.skin_smooth > 0.5:
        out = _studio_frequency_separation(
            out,
            skin_mask,
            faces,
            settings.skin_smooth / 100.0,
            preserve_features=settings.preserve_identity,
        )

    # Step 4: Luminous rosy skin brightening
    if settings.skin_brighten > 0.5:
        out = _rosy_skin_brighten(out, skin_mask, settings.skin_brighten / 100.0)

    # Step 5: Eye brightening & teeth whitening
    if settings.eye_teeth_brighten > 0.5:
        out = _brighten_eyes_and_teeth(
            out, masks["eyes"], masks["teeth"], settings.eye_teeth_brighten / 100.0
        )

    # Step 6: Natural Lip Tint
    if settings.lip_tint > 0.5:
        out = _apply_lip_tint(out, masks["lips"], settings.lip_tint / 100.0)

    return np.ascontiguousarray(np.clip(out, 0.0, 1.0), dtype=np.float32), faces, masks
