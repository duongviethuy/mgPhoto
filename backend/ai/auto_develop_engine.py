"""
Studio-Grade Neural AI Auto-Develop Engine for mgPhoto.

Combines:
  1. Dual-AI Face Detection (RetinaFace-10G + YOLOv8-Face) + BiSeNet ResNet-34 v2 Semantic Skin Mask
     -> Measures TRUE facial skin CIELAB (L*, a*, b*), immune to wooden walls or colored backgrounds!
  2. Achromatic White-Patch + Shades-of-Gray Illuminant Estimation -> Immune to Gray-World bias!
  3. Zero-DCE++ (DirectML GPU, ~2.5ms) -> Neural shadow/midtone recovery curve for dark/backlit photos.
  4. Multi-Pillar Lightroom Parameter Predictor -> Predicts Basic Light, Parametric S-Curve, White Balance,
     8-Channel Selective HSL (background vs skin separation), Presence, Camera Calibration, Color Grading, Detail.
  5. Iterative Multi-Candidate Optimizer scored by REAL pretrained Google MUSIQ + CLIP-IQA+ ONNX models
     plus 5-objective perceptual guardrails (Technical 30%, Aesthetic 25%, Natural Color/Skin 20%,
     Exposure Balance 15%, Detail Preservation 10%).
"""

from __future__ import annotations

import asyncio
import math
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Awaitable, Callable, Dict, List, Optional, Tuple

import cv2
import numpy as np

from ai.face_analyzer import face_analyzer
from ai.model_manager import model_manager
from core.batch_jobs import BatchJob
from core.cache_manager import face_mask_cache, scene_analysis_cache
from core.color_engine import apply_xmp_preset_only
from core.image_io import (
    FileIdentity,
    RawDecodeProfile,
    RawQualityMode,
    load_image_rgb_float,
    load_image_with_profile,
)
from core.memory_manager import estimate_file_memory_bytes, memory_tracker
from core.scheduler import scheduler
from core.xmp_parser import HSL_CHANNELS, XMPPreset, preset_from_override

try:
    import onnxruntime as ort
except ImportError:
    ort = None


DEFAULT_WEIGHTS: Dict[str, float] = {
    "technical": 0.25,
    "aesthetic": 0.22,
    "naturalColor": 0.20,
    "exposureBalance": 0.18,
    "detailPreservation": 0.15,
}

DEEP_AI_PRESETS: Dict[str, Dict[str, Any]] = {
    "general_best": {
        "label": "General Best Quality",
        "description": "Cân bằng toàn diện kỹ thuật, thẩm mỹ, màu tự nhiên và chi tiết cho đa dạng thể loại ảnh.",
        "weights": {
            "technical": 0.25,
            "aesthetic": 0.22,
            "naturalColor": 0.20,
            "exposureBalance": 0.18,
            "detailPreservation": 0.15,
        },
        "mode_hint": "auto",
    },
    "portrait_quality": {
        "label": "Portrait Quality",
        "description": "Ưu tiên cao hơn cho độ chính xác tông da CIELAB, bảo toàn vùng sáng khuôn mặt và tránh gắt chi tiết.",
        "weights": {
            "technical": 0.20,
            "aesthetic": 0.20,
            "naturalColor": 0.30,
            "exposureBalance": 0.18,
            "detailPreservation": 0.12,
        },
        "mode_hint": "portrait",
    },
    "landscape_quality": {
        "label": "Landscape Quality",
        "description": "Ưu tiên dải động, tương phản micro-contrast, tách màu trời/cây và độ sắc nét chi tiết.",
        "weights": {
            "technical": 0.28,
            "aesthetic": 0.26,
            "naturalColor": 0.14,
            "exposureBalance": 0.14,
            "detailPreservation": 0.18,
        },
        "mode_hint": "landscape",
    },
    "low_light_recovery": {
        "label": "Low-Light Recovery",
        "description": "Ưu tiên nâng sáng vùng tối có kiểm soát, hạn chế bệt đen và phạt mạnh khuếch đại nhiễu ISO.",
        "weights": {
            "technical": 0.22,
            "aesthetic": 0.16,
            "naturalColor": 0.18,
            "exposureBalance": 0.24,
            "detailPreservation": 0.20,
        },
        "mode_hint": "auto",
    },
}


@dataclass
class DeepAIConfig:
    quality_mode: str = "balanced"  # "quick" | "balanced" | "deep"
    deep_preset: str = "general_best"
    max_candidates: Optional[int] = None
    refinement_rounds: Optional[int] = None
    max_inference_time: Optional[float] = None  # seconds per image
    early_stopping: bool = True
    neural_scoring: Optional[bool] = None
    preserve_original_if_worse: bool = True
    max_concurrent_deep: int = 1

    def resolved(self) -> "DeepAIConfig":
        qm = (self.quality_mode or "balanced").strip().lower()
        if qm not in ("quick", "balanced", "deep"):
            raise ValueError(f"Invalid quality_mode '{self.quality_mode}'. Expected quick, balanced, or deep.")
        dp = (self.deep_preset or "general_best").strip().lower()
        if dp not in DEEP_AI_PRESETS:
            raise ValueError(f"Invalid deep_preset '{self.deep_preset}'.")

        defaults = {
            "quick": (2, 0, 5.0, False),
            "balanced": (6, 1, 12.0, True),
            "deep": (10, 2, 25.0, True),
        }
        d_cands, d_rounds, d_time, d_neural = defaults[qm]

        mc = d_cands if self.max_candidates is None else int(self.max_candidates)
        rr = d_rounds if self.refinement_rounds is None else int(self.refinement_rounds)
        mt = d_time if self.max_inference_time is None else float(self.max_inference_time)
        ns = d_neural if self.neural_scoring is None else bool(self.neural_scoring)

        if mc < 1 or mc > 16:
            raise ValueError("max_candidates must be between 1 and 16.")
        if rr < 0 or rr > 4:
            raise ValueError("refinement_rounds must be between 0 and 4.")
        if mt < 1.0 or mt > 120.0:
            raise ValueError("max_inference_time must be between 1.0 and 120.0 seconds.")
        conc = max(1, min(4, int(self.max_concurrent_deep)))

        return DeepAIConfig(
            quality_mode=qm,
            deep_preset=dp,
            max_candidates=mc,
            refinement_rounds=rr,
            max_inference_time=mt,
            early_stopping=bool(self.early_stopping),
            neural_scoring=ns,
            preserve_original_if_worse=bool(self.preserve_original_if_worse),
            max_concurrent_deep=conc,
        )


def _empty_hsl() -> Dict[str, float]:
    return {ch: 0.0 for ch in HSL_CHANNELS}


def create_neutral_params() -> Dict[str, Any]:
    return {
        "exposure": 0.0,
        "contrast": 0.0,
        "highlights": 0.0,
        "shadows": 0.0,
        "whites": 0.0,
        "blacks": 0.0,
        "temp": 0.0,
        "tint": 0.0,
        "vibrance": 0.0,
        "saturation": 0.0,
        "texture": 0.0,
        "clarity": 0.0,
        "dehaze": 0.0,
        "vignette_amount": 0.0,
        "grain": 0.0,
        "parametric_shadows": 0.0,
        "parametric_darks": 0.0,
        "parametric_lights": 0.0,
        "parametric_highlights": 0.0,
        "hsl_hue": _empty_hsl(),
        "hsl_sat": _empty_hsl(),
        "hsl_lum": _empty_hsl(),
        "sharpness": 0.0,
        "sharpen_radius": 1.0,
        "sharpen_edge_masking": 0.0,
        "luminance_smoothing": 0.0,
        "color_noise_reduction": 0.0,
        "split_shadow_hue": 0.0,
        "split_shadow_sat": 0.0,
        "split_highlight_hue": 0.0,
        "split_highlight_sat": 0.0,
        "split_balance": 0.0,
        "cal_red_hue": 0.0,
        "cal_red_sat": 0.0,
        "cal_green_hue": 0.0,
        "cal_green_sat": 0.0,
        "cal_blue_hue": 0.0,
        "cal_blue_sat": 0.0,
    }


def _params_to_xmp_preset(params: Dict[str, Any], preset_id: str) -> XMPPreset:
    return XMPPreset(
        id=preset_id,
        name=preset_id,
        group="ai_autodevelop",
        path="",
        incremental_temperature=float(params.get("temp", 0.0)),
        incremental_tint=float(params.get("tint", 0.0)),
        exposure=float(params.get("exposure", 0.0)),
        contrast=float(params.get("contrast", 0.0)),
        highlights=float(params.get("highlights", 0.0)),
        shadows=float(params.get("shadows", 0.0)),
        whites=float(params.get("whites", 0.0)),
        blacks=float(params.get("blacks", 0.0)),
        texture=float(params.get("texture", 0.0)),
        clarity=float(params.get("clarity", 0.0)),
        dehaze=float(params.get("dehaze", 0.0)),
        vibrance=float(params.get("vibrance", 0.0)),
        saturation=float(params.get("saturation", 0.0)),
        parametric_shadows=float(params.get("parametric_shadows", 0.0)),
        parametric_darks=float(params.get("parametric_darks", 0.0)),
        parametric_lights=float(params.get("parametric_lights", 0.0)),
        parametric_highlights=float(params.get("parametric_highlights", 0.0)),
        hsl_hue=dict(params.get("hsl_hue", {})),
        hsl_sat=dict(params.get("hsl_sat", {})),
        hsl_lum=dict(params.get("hsl_lum", {})),
        split_shadow_hue=float(params.get("split_shadow_hue", 0.0)),
        split_shadow_sat=float(params.get("split_shadow_sat", 0.0)),
        split_highlight_hue=float(params.get("split_highlight_hue", 0.0)),
        split_highlight_sat=float(params.get("split_highlight_sat", 0.0)),
        split_balance=float(params.get("split_balance", 0.0)),
        cal_red_hue=float(params.get("cal_red_hue", 0.0)),
        cal_red_sat=float(params.get("cal_red_sat", 0.0)),
        cal_green_hue=float(params.get("cal_green_hue", 0.0)),
        cal_green_sat=float(params.get("cal_green_sat", 0.0)),
        cal_blue_hue=float(params.get("cal_blue_hue", 0.0)),
        cal_blue_sat=float(params.get("cal_blue_sat", 0.0)),
        sharpness=float(params.get("sharpness", 0.0)),
        sharpen_radius=float(params.get("sharpen_radius", 1.0)),
        sharpen_edge_masking=float(params.get("sharpen_edge_masking", 0.0)),
        luminance_smoothing=float(params.get("luminance_smoothing", 0.0)),
        color_noise_reduction=float(params.get("color_noise_reduction", 0.0)),
        vignette_amount=float(params.get("vignette_amount", 0.0)),
    )


class NeuralAutoDevelopEngine:
    def __init__(self) -> None:
        self._session_lock = threading.Lock()

    def _get_iqa_session(self, filename: str) -> Optional[Any]:
        """Delegate MUSIQ & CLIP-IQA+ sessions to ModelManager (benchmark-verified CPU policy)."""
        return model_manager.get_onnx_session(filename)

    def get_model_availability(self) -> Dict[str, Any]:
        musiq_installed = model_manager.get_model_path("musiq_model.onnx").exists() and (
            model_manager.get_model_path("musiq_model.onnx.data").exists()
        )
        clipiqa_installed = model_manager.get_model_path("clipiqa_model.onnx").exists() and (
            model_manager.get_model_path("clipiqa_model.onnx.data").exists()
        )
        zdce_installed = model_manager.get_model_path("zero_dce.onnx").exists()
        ret_installed = model_manager.get_model_path("retinexformer.onnx").exists()
        restormer_installed = (
            model_manager.get_model_path("restormer.onnx").exists()
            or model_manager.get_model_path("NAFNet-SIDD-width64.onnx").exists()
        )
        bisenet_file = (
            "resnet34_v2.onnx"
            if model_manager.get_model_path("resnet34_v2.onnx").exists()
            else ("resnet18_v2.onnx" if model_manager.get_model_path("resnet18_v2.onnx").exists() else "")
        )
        bisenet_installed = bool(bisenet_file)

        def _prov_short(fn: str) -> str:
            p = model_manager.get_session_provider(fn)
            if p == "DmlExecutionProvider":
                return "DirectML GPU"
            if p == "CUDAExecutionProvider":
                return "CUDA GPU"
            if p == "CPUExecutionProvider":
                return "CPU"
            return "Chưa nạp phiên"

        gpu = model_manager.get_gpu_info()
        parts = []
        if musiq_installed:
            parts.append(f"MUSIQ ({_prov_short('musiq_model.onnx')})")
        if clipiqa_installed:
            parts.append(f"CLIP-IQA+ ({_prov_short('clipiqa_model.onnx')})")
        if bisenet_installed:
            parts.append(f"BiSeNet ({_prov_short(bisenet_file)})")
        if zdce_installed:
            parts.append(f"Zero-DCE++ ({_prov_short('zero_dce.onnx')})")
        label = " + ".join(parts) if parts else "Phân tích ảnh cục bộ (CV)"

        session_initialized = {
            "musiq_model.onnx": model_manager.is_session_initialized("musiq_model.onnx"),
            "clipiqa_model.onnx": model_manager.is_session_initialized("clipiqa_model.onnx"),
            "zero_dce.onnx": model_manager.is_session_initialized("zero_dce.onnx"),
            "bisenet": model_manager.is_session_initialized(bisenet_file) if bisenet_file else False,
        }
        actual_providers = {
            "musiq_model.onnx": model_manager.get_session_provider("musiq_model.onnx"),
            "clipiqa_model.onnx": model_manager.get_session_provider("clipiqa_model.onnx"),
            "zero_dce.onnx": model_manager.get_session_provider("zero_dce.onnx"),
            "bisenet": model_manager.get_session_provider(bisenet_file) if bisenet_file else "unloaded",
        }
        return {
            "webgpuSupported": bool(gpu.get("dml_available") or gpu.get("cuda_available")),
            "wasmSupported": True,
            "webgl2Supported": True,
            "musiqLoaded": musiq_installed,
            "qAlignLoaded": clipiqa_installed,
            "retinexformerLoaded": ret_installed or zdce_installed,
            "restormerLoaded": restormer_installed,
            "bisenetLoaded": bisenet_installed,
            "sessionInitialized": session_initialized,
            "actualProviders": actual_providers,
            "activeRuntimeLabel": label,
            "iqaProvider": actual_providers["musiq_model.onnx"]
            if session_initialized["musiq_model.onnx"]
            else ("CPUExecutionProvider" if (musiq_installed or clipiqa_installed) else "none"),
        }

    def run_neural_iqa(self, rgb_f32: np.ndarray) -> Tuple[Optional[float], Optional[float], Dict[str, str]]:
        """Run real pretrained Google MUSIQ (0..100) and CLIP-IQA+ (0..100) on a 224x224 patch.

        Returns (musiq_score, clip_score, providers_used_map).
        """
        r224 = cv2.resize(rgb_f32, (224, 224), interpolation=cv2.INTER_AREA)
        providers_used: Dict[str, str] = {}

        musiq_score: Optional[float] = None
        m_sess = self._get_iqa_session("musiq_model.onnx")
        if m_sess is not None:
            try:
                x_m = ((r224 - 0.5) / 0.5).transpose(2, 0, 1)[None].astype(np.float32)
                raw = float(model_manager.run_onnx_inference("musiq_model.onnx", {m_sess.get_inputs()[0].name: x_m})[0].flatten()[0])
                if math.isfinite(raw):
                    musiq_score = float(np.clip(raw, 0.0, 100.0))
                    providers_used["musiq_model.onnx"] = model_manager.get_session_provider("musiq_model.onnx")
            except Exception:
                musiq_score = None

        clip_score: Optional[float] = None
        c_sess = self._get_iqa_session("clipiqa_model.onnx")
        if c_sess is not None:
            try:
                mean = np.array([0.48145466, 0.4578275, 0.40821073], dtype=np.float32)
                std = np.array([0.26862954, 0.26130258, 0.27577711], dtype=np.float32)
                x_c = ((r224 - mean) / std).transpose(2, 0, 1)[None].astype(np.float32)
                raw = float(model_manager.run_onnx_inference("clipiqa_model.onnx", {c_sess.get_inputs()[0].name: x_c})[0].flatten()[0])
                if math.isfinite(raw):
                    clip_score = float(np.clip(raw * 100.0, 0.0, 100.0))
                    providers_used["clipiqa_model.onnx"] = model_manager.get_session_provider("clipiqa_model.onnx")
            except Exception:
                clip_score = None

        return musiq_score, clip_score, providers_used

    def estimate_zerodce_lift(self, rgb_f32: np.ndarray) -> float:
        """Run Zero-DCE++ (benchmark-verified CPU ~2.96ms, zero GPU queue wait) for low-light EV lift."""
        sess = model_manager.get_onnx_session("zero_dce.onnx")
        if sess is None:
            return 0.0
        try:
            small = cv2.resize(rgb_f32, (240, 144), interpolation=cv2.INTER_AREA)
            inp = small.transpose(2, 0, 1)[None].astype(np.float32)
            out = np.clip(
                model_manager.run_onnx_inference("zero_dce.onnx", {sess.get_inputs()[0].name: inp})[0][0].transpose(1, 2, 0),
                0.0,
                1.0,
            )
            m_in = float(np.median(0.2126 * small[..., 0] + 0.7152 * small[..., 1] + 0.0722 * small[..., 2]))
            m_out = float(np.median(0.2126 * out[..., 0] + 0.7152 * out[..., 1] + 0.0722 * out[..., 2]))
            if m_in > 0.03 and m_out > m_in:
                return float(np.clip(math.log2(m_out / m_in) * 0.55, 0.0, 1.35))
        except Exception:
            pass
        return 0.0

    def extract_scene_metrics(
        self,
        rgb_f32: np.ndarray,
        skin_mask: Optional[np.ndarray] = None,
        face_boxes_mask: Optional[np.ndarray] = None,
    ) -> Dict[str, Any]:
        h, w = rgb_f32.shape[:2]
        u8 = np.clip(rgb_f32 * 255.0 + 0.5, 0, 255).astype(np.uint8)
        lab = cv2.cvtColor(u8, cv2.COLOR_RGB2LAB).astype(np.float32)
        L = lab[..., 0] * (100.0 / 255.0)  # 0..100
        a = lab[..., 1] - 128.0
        b = lab[..., 2] - 128.0
        chroma = np.hypot(a, b)

        p2, p10, p15, p50, p85, p98 = [float(v) for v in np.percentile(L, [2, 10, 15, 50, 85, 98])]
        mean_L = float(np.mean(L))
        rms_contrast = float(np.std(L) / 100.0)
        clip_high_pct = float(np.mean(L > 96.5) * 100.0)
        crush_low_pct = float(np.mean(L < 3.5) * 100.0)

        # True Achromatic White-Patch / Neutral-Cluster Illuminant (immune to wood walls & blue cloths!)
        bg_mask = ~face_boxes_mask if face_boxes_mask is not None else np.ones((h, w), dtype=bool)
        neutral_mask = bg_mask & (chroma < 15.5) & (L > 48.0) & (L < 95.0)
        neutral_ratio = float(np.mean(neutral_mask))
        if np.sum(neutral_mask) >= max(40, int(h * w * 0.015)):
            neut_a = float(np.median(a[neutral_mask]))
            neut_b = float(np.median(b[neutral_mask]))
        else:
            # Shades-of-Gray Minkowski p=6 illuminant fallback
            rgb_p6 = np.power(np.clip(rgb_f32, 1e-3, 1.0), 6.0)
            illum = np.power(np.mean(rgb_p6, axis=(0, 1)), 1.0 / 6.0)
            illum = illum / max(float(np.mean(illum)), 1e-4)
            neut_b = float((illum[0] - illum[2]) * 26.0)
            neut_a = float(((illum[0] + illum[2]) * 0.5 - illum[1]) * 22.0)

        # True BiSeNet Face Skin CIELAB Metrology (NEVER confused by wooden walls!)
        skin_L: Optional[float] = None
        skin_a: Optional[float] = None
        skin_b: Optional[float] = None
        skin_hue_deg: Optional[float] = None
        skin_ratio = 0.0

        if skin_mask is not None:
            sm = (skin_mask > 0.38) & (L > 12.0) & (L < 95.0)
            skin_px = int(np.sum(sm))
            if skin_px >= 25:
                skin_ratio = float(skin_px / (h * w))
                skin_L = float(np.median(L[sm]))
                skin_a = float(np.median(a[sm]))
                skin_b = float(np.median(b[sm]))
                skin_hue_deg = float(math.degrees(math.atan2(skin_b, max(skin_a, 0.1))))

        # HSV background color dominance (outside face boxes)
        hsv = cv2.cvtColor(rgb_f32, cv2.COLOR_RGB2HSV)
        H_deg, S, V = hsv[..., 0], hsv[..., 1], hsv[..., 2]
        mean_sat = float(np.mean(S))

        warm_wood_bg = bg_mask & (H_deg >= 14.0) & (H_deg <= 54.0) & (S > 0.38) & (V > 0.25)
        warm_wood_ratio = float(np.mean(warm_wood_bg))

        upper_mask = np.zeros((h, w), dtype=bool)
        upper_mask[: int(h * 0.55), :] = True
        sky_mask = upper_mask & bg_mask & (H_deg >= 185.0) & (H_deg <= 248.0) & (S > 0.15) & (V > 0.35)
        sky_ratio = float(np.mean(sky_mask))

        veg_mask = bg_mask & (H_deg >= 66.0) & (H_deg <= 160.0) & (S > 0.18) & (V > 0.12)
        veg_ratio = float(np.mean(veg_mask))

        # Haze / Veiling Glare detection (indoor lens flare or outdoor fog lifts dark channel)
        dark_ch = np.min(rgb_f32, axis=2)
        haze_score = float(np.percentile(dark_ch, 12))

        # Tenengrad sharpness, structural edge orientation (for architecture/church), & Immerkaer Laplacian noise
        lum01 = (L / 100.0).astype(np.float32)
        gx = cv2.Sobel(lum01, cv2.CV_32F, 1, 0, ksize=3)
        gy = cv2.Sobel(lum01, cv2.CV_32F, 0, 1, ksize=3)
        grad_mag = np.hypot(gx, gy)
        sharpness_score = float(np.clip(np.mean(grad_mag) * 195.0, 0.0, 100.0))

        # Ratio of strong axis-aligned (vertical/horizontal) structural edges
        strong_edges = grad_mag > 0.14
        if np.any(strong_edges):
            abs_gx = np.abs(gx[strong_edges])
            abs_gy = np.abs(gy[strong_edges])
            ortho = (abs_gx > abs_gy * 2.2) | (abs_gy > abs_gx * 2.2)
            structural_edge_ratio = float(np.mean(ortho))
        else:
            structural_edge_ratio = 0.0

        kernel = np.array([[1, -2, 1], [-2, 4, -2], [1, -2, 1]], dtype=np.float32)
        lap = cv2.filter2D(lum01, cv2.CV_32F, kernel)
        sigma = float(np.mean(np.abs(lap)) * math.sqrt(math.pi / 2.0) / 6.0)
        noise_score = float(np.clip(sigma * 1450.0, 0.0, 100.0))

        return {
            "width": w,
            "height": h,
            "p2": round(p2 / 100.0, 4),
            "p10": round(p10 / 100.0, 4),
            "p15": round(p15 / 100.0, 4),
            "p50": round(p50 / 100.0, 4),
            "p85": round(p85 / 100.0, 4),
            "p98": round(p98 / 100.0, 4),
            "meanLum": round(mean_L / 100.0, 4),
            "contrastRMS": round(rms_contrast, 4),
            "dynamicRange": round((p98 - p2) / 100.0, 4),
            "highlightClipPct": round(clip_high_pct, 2),
            "shadowCrushPct": round(crush_low_pct, 2),
            "labACast": round(neut_a, 2),
            "labBCast": round(neut_b, 2),
            "neutralRatio": round(neutral_ratio, 3),
            "meanSaturation": round(mean_sat, 4),
            "hazeScore": round(haze_score, 4),
            "sharpnessScore": round(sharpness_score, 1),
            "structuralEdgeRatio": round(structural_edge_ratio, 3),
            "noiseScore": round(noise_score, 1),
            "skinPixelRatio": round(skin_ratio, 4),
            "skinMeanLum": round(skin_L / 100.0, 4) if skin_L is not None else None,
            "skinLabL": round(skin_L, 1) if skin_L is not None else None,
            "skinLabA": round(skin_a, 1) if skin_a is not None else None,
            "skinLabB": round(skin_b, 1) if skin_b is not None else None,
            "skinHueDeg": round(skin_hue_deg, 1) if skin_hue_deg is not None else None,
            "warmWoodBgRatio": round(warm_wood_ratio, 3),
            "skyPixelRatio": round(sky_ratio, 3),
            "vegetationPixelRatio": round(veg_ratio, 3),
        }

    def analyze_scene(
        self,
        rgb_f32: np.ndarray,
        *,
        file_identity: Optional[FileIdentity] = None,
        scene_type_override: str = "auto",
    ) -> Tuple[Dict[str, Any], Optional[np.ndarray], Optional[np.ndarray]]:
        """Detect real faces (adaptively), build semantic skin mask, and produce detailed Vietnamese diagnosis.

        Reuses cached scene analysis & face/skin masks when `file_identity` is provided.
        """
        h, w = rgb_f32.shape[:2]
        parsing_mid = model_manager.get_active_model_id("face_parsing") or "none"
        eff_override = (scene_type_override or "auto").strip().lower()
        cache_key = (file_identity, w, h, parsing_mid, eff_override, "auto_develop_scene_v3") if file_identity else None

        if cache_key is not None:
            cached = scene_analysis_cache.get(cache_key)
            if cached is not None:
                return cached

        u8 = np.clip(rgb_f32 * 255.0 + 0.5, 0, 255).astype(np.uint8)
        fm_key = (file_identity, w, h, parsing_mid, "adaptive", 0.55) if file_identity else None
        cached_fm = face_mask_cache.get(fm_key) if fm_key is not None else None

        detector_used = "adaptive"
        if cached_fm is not None:
            faces, masks = cached_fm
        else:
            with scheduler.gpu_slot():
                faces, detector_used = face_analyzer.detect_faces_adaptive(u8, confidence=0.55)
                masks = face_analyzer.build_face_masks(u8, faces) if faces else None
            if fm_key is not None:
                face_mask_cache.put(fm_key, (faces, masks))

        face_count = len(faces)
        skin_mask: Optional[np.ndarray] = None
        face_boxes_mask = np.zeros((h, w), dtype=bool)
        if faces:
            for f in faces:
                fx, fy, fw, fh = f.bbox
                px0, py0 = max(0, fx - int(fw * 0.2)), max(0, fy - int(fh * 0.2))
                px1, py1 = min(w, fx + fw + int(fw * 0.2)), min(h, fy + fh + int(fh * 0.35))
                face_boxes_mask[py0:py1, px0:px1] = True
            if masks is not None:
                skin_mask = masks.get("skin")

        m = self.extract_scene_metrics(rgb_f32, skin_mask=skin_mask, face_boxes_mask=face_boxes_mask)

        has_portrait = face_count > 0
        skin_L = m["skinLabL"]
        is_backlit = has_portrait and skin_L is not None and (m["p85"] * 100.0 - skin_L > 24.0) and skin_L < 54.0
        is_low_light = m["p50"] < 0.26 or (has_portrait and skin_L is not None and skin_L < 44.0)
        is_stage = (m["p15"] < 0.085 and m["p98"] > 0.86 and m["contrastRMS"] > 0.26)
        is_church_interior = (
            m["warmWoodBgRatio"] > 0.14
            and m["p50"] < 0.52
            and m.get("structuralEdgeRatio", 0.0) > 0.34
            and m["skyPixelRatio"] < 0.03
        )
        is_indoor_warm_bg = has_portrait and m["warmWoodBgRatio"] > 0.065
        is_portrait_landscape = has_portrait and (m["skyPixelRatio"] > 0.12 or m["vegetationPixelRatio"] > 0.16)
        is_architecture = (
            not has_portrait
            and m.get("structuralEdgeRatio", 0.0) > 0.42
            and m["vegetationPixelRatio"] < 0.18
        )
        is_landscape = not has_portrait and (m["skyPixelRatio"] > 0.12 or m["vegetationPixelRatio"] > 0.16)
        is_street = not has_portrait and not is_landscape and not is_low_light and m["contrastRMS"] > 0.18

        scene_confidence = "high"
        scene_confidence_note = ""

        if eff_override != "auto":
            override_map = {
                "portrait": ("portrait", "Chân dung (người dùng chọn)"),
                "group_portrait": ("group_portrait", f"Chân dung nhóm ({face_count} khuôn mặt)" if face_count > 1 else "Chân dung nhóm"),
                "event": ("indoor_event", "Sự kiện / Trong nhà (người dùng chọn)"),
                "landscape": ("landscape", "Phong cảnh (người dùng chọn)"),
                "architecture": ("architecture", "Kiến trúc (người dùng chọn)"),
                "street": ("street", "Đường phố (người dùng chọn)"),
                "low_light": ("low_light", "Thiếu sáng / Ban đêm (người dùng chọn)"),
            }
            genre, genre_vi = override_map.get(eff_override, ("general", "Ảnh tổng hợp"))
        elif is_stage:
            genre = "stage"
            genre_vi = "Ảnh sân khấu / Ánh sáng tương phản mạnh"
        elif is_backlit:
            genre = "backlit_portrait"
            genre_vi = f"Chân dung ngược sáng ({face_count} khuôn mặt)"
        elif is_church_interior:
            genre = "church_interior"
            genre_vi = f"Nội thất ấm / Nhà thờ ({face_count} khuôn mặt)" if has_portrait else "Nội thất ấm / Kiến trúc trong nhà"
        elif face_count >= 3:
            genre = "group_portrait"
            genre_vi = f"Chân dung nhóm ({face_count} người)"
        elif is_portrait_landscape:
            genre = "portrait_landscape"
            genre_vi = f"Chân dung ngoại cảnh ({face_count} người)"
        elif is_indoor_warm_bg:
            genre = "indoor_event"
            genre_vi = f"Sự kiện trong nhà ({face_count} khuôn mặt)"
        elif has_portrait:
            genre = "portrait"
            genre_vi = f"Chân dung ({face_count} người)" if face_count > 1 else "Chân dung"
        elif is_low_light:
            genre = "low_light"
            genre_vi = "Ảnh thiếu sáng / Ban đêm"
        elif is_architecture:
            genre = "architecture"
            genre_vi = "Kiến trúc"
            scene_confidence = "medium"
        elif is_landscape:
            genre = "landscape"
            genre_vi = "Phong cảnh / Ngoại cảnh"
        elif is_street:
            genre = "street"
            genre_vi = "Đường phố / Đời thường"
            scene_confidence = "medium"
        else:
            genre = "general"
            genre_vi = "Ảnh tổng hợp"
            scene_confidence = "low"
            scene_confidence_note = "Bối cảnh chưa thật rõ ràng — hệ thống sẽ cân chỉnh nhẹ nhàng. Bạn có thể chọn đúng loại bối cảnh ở trên nếu muốn."

        tags: List[str] = [genre_vi]
        issues: List[str] = []
        sentences: List[str] = []

        # Detailed Vietnamese diagnostic explanation
        if has_portrait and skin_L is not None:
            if is_backlit:
                lighting_vi = "Ngược sáng (mặt tối)"
                tags.append("Ngược sáng")
                issues.append("backlit")
                sentences.append(
                    f"Phát hiện {face_count} khuôn mặt đang bị tối do ngược sáng (độ sáng da L*={skin_L:.0f}/100); cần nâng sáng vùng mặt & vùng tối đồng thời nén vùng sáng nền."
                )
            elif skin_L < 63.0:
                lighting_vi = "Da mặt hơi thiếu sáng"
                tags.append("Da hơi tối")
                issues.append("dim_skin")
                sentences.append(
                    f"Độ sáng vùng da mặt thật (L*={skin_L:.0f}/100) hơi thấp so với chuẩn ảnh chân dung trong trẻo (L*≈66); cần nâng nhẹ phơi sáng & độ sáng kênh Cam (Orange)."
                )
            elif skin_L > 74.0:
                lighting_vi = "Da mặt hơi dư sáng"
                tags.append("Dư sáng mặt")
                issues.append("bright_skin")
                sentences.append("Vùng da mặt đang hơi dư sáng, cần giảm nhẹ Highlights để giữ khối gương mặt.")
            else:
                lighting_vi = "Độ sáng mặt khá tốt"
                sentences.append(f"Độ sáng {face_count} khuôn mặt tương đối ổn định (L*={skin_L:.0f}/100).")

            # Skin color cast diagnosis (BiSeNet True Skin!)
            skin_b = m["skinLabB"] or 0.0
            skin_a = m["skinLabA"] or 0.0
            if skin_b < 8.0:
                tags.append("Da ám xanh lạnh")
                issues.append("cold_skin")
                sentences.append(
                    "Tông da mặt đang bị ám xanh lạnh rõ rệt, cần tăng nhiệt độ màu (Temp) và cân lại sắc hồng ấm tự nhiên."
                )
            elif skin_b > 23.0 and skin_a < 13.0:
                tags.append("Da ám vàng đèn")
                issues.append("yellow_skin")
                sentences.append("Tông da đang ám vàng ấm do ánh đèn trong nhà, cần khử vàng nhẹ để da trắng hồng sạch sẽ.")
        else:
            if m["p50"] < 0.36:
                lighting_vi = "Thiếu sáng"
                tags.append("Thiếu sáng")
                issues.append("underexposed")
                sentences.append("Ảnh đang thiếu sáng tổng thể, vùng tối còn nhiều chi tiết có thể phục hồi.")
            elif m["p50"] > 0.65:
                lighting_vi = "Dư sáng"
                tags.append("Dư sáng")
                issues.append("overexposed")
                sentences.append("Ảnh hơi dư sáng, cần kéo lại vùng sáng cao và điểm đen.")
            else:
                lighting_vi = "Ánh sáng cân bằng"
                sentences.append("Độ phơi sáng trung bình ổn định.")

        if is_indoor_warm_bg:
            tags.append("Nền vàng/cam gắt")
            issues.append("loud_warm_bg")
            sentences.append(
                "Phông nền phía sau có mảng màu Vàng/Cam rực lấn át chủ thể; AI sẽ tách nền bằng HSL (giảm gắt kênh Vàng, nâng sáng da mặt và giữ màu áo trắng sạch)."
            )

        if m["p2"] > 0.052 or m["hazeScore"] > 0.11:
            tags.append("Hơi mù / lóa sáng")
            issues.append("veiling_haze")
            sentences.append(
                "Điểm đen bị nâng cao gây cảm giác mờ đục (flare/sương nhẹ); cần kéo sâu Blacks, Dehaze và đường cong S-Curve để ảnh trong trẻo, đen sâu."
            )

        if m["highlightClipPct"] > 1.8 or m["p98"] > 0.945:
            tags.append("Cần giữ chi tiết áo trắng/vùng sáng")
            issues.append("highlight_protect")

        if m["labBCast"] < -5.0 and "cold_skin" not in issues:
            tags.append("Ám xanh lạnh")
            issues.append("cool_cast")
        elif m["labBCast"] > 8.5:
            tags.append("Ám vàng ấm")
            issues.append("warm_cast")

        if m["meanSaturation"] < 0.25:
            tags.append("Màu hơi nhạt")
            issues.append("low_sat")

        if m["noiseScore"] > 35.0:
            tags.append("Nhiễu ISO cao")
            issues.append("high_noise")

        analysis = {
            "genre": genre,
            "genreLabelVi": genre_vi,
            "sceneConfidence": scene_confidence,
            "sceneConfidenceNoteVi": scene_confidence_note,
            "lightingLabelVi": lighting_vi,
            "summaryVi": " ".join(sentences),
            "tags": tags,
            "issues": issues,
            "faceCount": face_count,
            "detectorModeUsed": detector_used,
            "metrics": m,
        }
        result_tuple = (analysis, skin_mask, face_boxes_mask)
        if cache_key is not None:
            scene_analysis_cache.put(cache_key, result_tuple)
        return result_tuple

    def predict_base_params(
        self,
        analysis: Dict[str, Any],
        rgb_f32: np.ndarray,
        mode: str = "auto",
        custom_prefs: Optional[Dict[str, float]] = None,
        reference_metrics: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Predict rich, multi-pillar Lightroom XMP adjustments tailored to scene & mode."""
        m = analysis["metrics"]
        p = create_neutral_params()
        has_portrait = analysis["faceCount"] > 0
        skin_L = m["skinLabL"]
        skin_a = m["skinLabA"]
        skin_b = m["skinLabB"]

        # Target baselines (studio calibrated OR matched to reference photo!)
        target_skin_L = (
            reference_metrics["skinLabL"]
            if (reference_metrics and reference_metrics.get("skinLabL") is not None)
            else (68.5 if mode == "portrait" else 67.2)
        )
        target_mid = reference_metrics["p50"] if reference_metrics else 0.50
        target_skin_b = (
            reference_metrics["skinLabB"]
            if (reference_metrics and reference_metrics.get("skinLabB") is not None)
            else 15.5
        )
        target_neut_b = reference_metrics["labBCast"] if reference_metrics else 1.5
        target_neut_a = reference_metrics["labACast"] if reference_metrics else 0.8

        # 1. Exposure (Face-ROI priority + Zero-DCE++ low-light neural guidance)
        if has_portrait and skin_L is not None:
            ev_skin = math.log2(max(target_skin_L, 20.0) / max(skin_L, 12.0)) * 0.72
            ev_mid = math.log2(max(target_mid, 0.12) / max(m["p50"], 0.08)) * 0.35
            ev = ev_skin * 0.75 + ev_mid * 0.25
        else:
            ev = math.log2(max(target_mid, 0.10) / max(m["p50"], 0.06)) * 0.74

        if m["p50"] < 0.34 or (skin_L is not None and skin_L < 48.0):
            zdce_ev = self.estimate_zerodce_lift(rgb_f32)
            if zdce_ev > 0:
                ev = ev * 0.6 + zdce_ev * 0.4

        p["exposure"] = round(float(np.clip(ev, -1.35, 1.45)), 2)

        # 2. Highlights, Shadows, Whites, Blacks & Dehaze (Crisp black anchor + white shirt protection!)
        is_backlit = analysis["genre"] == "backlit_portrait"
        if is_backlit:
            p["shadows"] = round(float(np.clip((64.0 - (skin_L or 45.0)) * 1.8, 20.0, 56.0)), 1)
            p["highlights"] = round(float(np.clip(-26.0 - (m["p98"] - 0.85) * 200.0, -62.0, -22.0)), 1)
        else:
            # Always protect bright highlights when lifting exposure or when p98 > 0.90
            hl_pull = -16.0 - max(0.0, m["p98"] - 0.88) * 220.0 - max(0.0, p["exposure"]) * 22.0
            p["highlights"] = round(float(np.clip(hl_pull, -58.0, -10.0)), 1)

            if skin_L is not None and skin_L < 63.0:
                p["shadows"] = round(float(np.clip((64.5 - skin_L) * 1.5, 8.0, 34.0)), 1)
            elif m["p15"] < 0.15:
                p["shadows"] = round(float(np.clip((0.18 - m["p15"]) * 180.0, 8.0, 36.0)), 1)

        # Black anchor & Veiling-Glare / Haze removal (crucial for indoor flare like church_0638 & outdoor haze like group_1220!)
        if m["p2"] > 0.045 or m["hazeScore"] > 0.095:
            p["dehaze"] = round(float(np.clip((m["hazeScore"] - 0.06) * 155.0 + (m["p2"] - 0.03) * 140.0, 10.0, 28.0)), 1)
            p["blacks"] = round(float(np.clip(-(m["p2"] - 0.025) * 260.0 - 6.0, -26.0, -8.0)), 1)
        else:
            p["blacks"] = -6.0
            p["dehaze"] = 6.0

        p["whites"] = round(float(np.clip((0.95 - m["p98"]) * 130.0 + 6.0, 4.0, 20.0)), 1)

        # Studio Contrast + Filmic Parametric Tone Curve (S-Curve pop without crushing faces!)
        base_contrast = 14.0 if m["contrastRMS"] < 0.27 else 10.0
        if m["dynamicRange"] < 0.72:
            base_contrast += (0.76 - m["dynamicRange"]) * 45.0
        p["contrast"] = round(float(np.clip(base_contrast, 8.0, 26.0)), 1)
        p["parametric_lights"] = 10.0
        p["parametric_darks"] = -8.0
        p["parametric_highlights"] = -10.0
        p["parametric_shadows"] = 4.0 if is_backlit else -3.0

        # 3. White Balance (BiSeNet True Skin + Achromatic White-Patch fusion!)
        neut_b_err = m["labBCast"] - target_neut_b
        neut_a_err = m["labACast"] - target_neut_a

        if has_portrait and skin_b is not None and skin_a is not None:
            skin_b_err = skin_b - target_skin_b
            skin_a_err = skin_a - 13.5
            # If background has loud warm wood, trust white shirts + careful skin balance so wood doesn't explode orange!
            if m["warmWoodBgRatio"] > 0.065:
                b_err = skin_b_err * 0.40 + neut_b_err * 0.60
            else:
                b_err = skin_b_err * 0.72 + neut_b_err * 0.28
            a_err = skin_a_err * 0.45 + neut_a_err * 0.55
        else:
            b_err = neut_b_err
            a_err = neut_a_err

        # Preserve intentional warm/ambient atmosphere (church interiors, stage lighting, night scenes)
        ambient_damp = 0.42 if analysis["genre"] in ("church_interior", "stage", "low_light") else 1.0
        p["temp"] = round(float(np.clip(-b_err * 1.48 * ambient_damp, -34.0, 34.0)), 1)
        p["tint"] = round(float(np.clip(-a_err * 1.25 * (0.65 if ambient_damp < 1.0 else 1.0), -24.0, 24.0)), 1)

        # 4. Selective 8-Channel HSL Separation (Pro Colorist secret weapon!)
        if has_portrait:
            # Luminous, clean rosy skin on Orange/Red channels
            p["hsl_lum"]["Orange"] = round(float(np.clip((target_skin_L - (skin_L or 62.0)) * 1.45 + 7.0, 7.0, 20.0)), 1)
            p["hsl_sat"]["Orange"] = -4.0 if (skin_b or 15.0) > 16.0 else 4.0
            p["hsl_hue"]["Orange"] = 3.0  # Shift slightly away from muddy red-orange toward clean peach
            p["hsl_lum"]["Red"] = 5.0

            # Tame loud yellow/orange indoor wood walls so faces pop forward!
            if m["warmWoodBgRatio"] > 0.065:
                p["hsl_sat"]["Yellow"] = -22.0
                p["hsl_lum"]["Yellow"] = -8.0
                p["hsl_hue"]["Yellow"] = 6.0
                p["hsl_sat"]["Orange"] = min(p["hsl_sat"]["Orange"], -6.0)

            # Clean cool-blue/purple LED bounce off white shirts without hurting royal blue decor
            if m["labBCast"] < -4.0 and (skin_b or 0.0) > 10.0:
                p["hsl_sat"]["Purple"] = -18.0
                p["hsl_lum"]["Blue"] = -4.0

        # Clean rich blues & lush greens
        p["hsl_lum"]["Blue"] = -6.0
        p["hsl_sat"]["Blue"] = 6.0 if m["meanSaturation"] < 0.38 else -4.0
        if m["vegetationPixelRatio"] > 0.08:
            p["hsl_hue"]["Green"] = 8.0
            p["hsl_sat"]["Green"] = 8.0
            p["hsl_hue"]["Yellow"] = 6.0

        # 5. Presence, Calibration & Detail
        if m["meanSaturation"] < 0.30:
            p["vibrance"] = round(float(np.clip((0.34 - m["meanSaturation"]) * 135.0, 10.0, 26.0)), 1)
        elif m["meanSaturation"] > 0.50:
            p["vibrance"] = 4.0
            p["saturation"] = -4.0
        else:
            p["vibrance"] = 10.0

        p["texture"] = 6.0
        p["clarity"] = 4.0 if not has_portrait else 2.0
        p["cal_red_hue"] = 4.0
        p["cal_blue_sat"] = 6.0

        # Smart Edge-Masked Sharpening & Noise Reduction
        p["sharpness"] = round(float(np.clip(34.0 - m["sharpnessScore"] * 0.35, 14.0, 34.0)), 1)
        p["sharpen_edge_masking"] = 65.0 if has_portrait else 30.0
        if m["noiseScore"] > 30.0:
            p["luminance_smoothing"] = round(float(np.clip((m["noiseScore"] - 26.0) * 1.1, 8.0, 36.0)), 1)
            p["color_noise_reduction"] = 22.0

        # 6. Mode-Specific Creative / Studio Profiles
        if mode == "natural":
            p = self.scale_params(p, 0.78)
            p["cal_red_hue"] = 0.0
            p["cal_blue_sat"] = 0.0
        elif mode == "bright_clear":
            p["exposure"] = round(float(np.clip(p["exposure"] + 0.14, -1.2, 1.5)), 2)
            p["shadows"] = round(float(np.clip(p["shadows"] + 12.0, -30.0, 60.0)), 1)
            p["highlights"] = min(p["highlights"], -20.0)
            p["dehaze"] = round(float(np.clip(p["dehaze"] + 5.0, 4.0, 28.0)), 1)
            p["clarity"] = round(float(np.clip(p["clarity"] + 4.0, -10.0, 18.0)), 1)
        elif mode == "warm":
            p = self.scale_params(p, 0.85)
            p["temp"] = round(float(np.clip(p["temp"] + 8.0, -24.0, 34.0)), 1)
            p["tint"] = round(float(np.clip(p["tint"] + 2.0, -18.0, 18.0)), 1)
        elif mode == "preserve_original":
            p = self.scale_params(p, 0.55)
            p["temp"] = round(float(p["temp"] * 0.25), 1)
            p["tint"] = round(float(p["tint"] * 0.25), 1)
            p["saturation"] = 0.0
            p["vibrance"] = round(float(p["vibrance"] * 0.35), 1)
            p["cal_red_hue"] = 0.0
            p["cal_blue_sat"] = 0.0
        elif mode == "portrait":
            p["exposure"] = round(float(np.clip(p["exposure"] + 0.08, -1.2, 1.5)), 2)
            p["highlights"] = min(p["highlights"], -24.0)
            p["shadows"] = max(p["shadows"], 14.0)
            p["clarity"] = -4.0
            p["texture"] = 5.0
            p["hsl_lum"]["Orange"] = max(p["hsl_lum"]["Orange"], 13.0)
            p["hsl_hue"]["Orange"] = 4.0
            p["cal_red_hue"] = 6.0
            p["cal_blue_sat"] = 8.0
            p["tint"] = round(float(np.clip(p["tint"] + 3.0, -24.0, 24.0)), 1)  # Subtle rosy studio glow
        elif mode == "landscape":
            p["contrast"] = round(float(np.clip(p["contrast"] + 8.0, -100, 100)), 1)
            p["clarity"] = 16.0
            p["texture"] = 10.0
            p["dehaze"] = round(float(np.clip(p["dehaze"] + 10.0, 12.0, 34.0)), 1)
            p["vibrance"] = round(float(np.clip(p["vibrance"] + 12.0, 12.0, 32.0)), 1)
            p["hsl_lum"]["Blue"] = -14.0
            p["hsl_sat"]["Blue"] = 16.0
            p["hsl_sat"]["Aqua"] = 12.0
            p["hsl_hue"]["Green"] = 12.0
            p["hsl_sat"]["Green"] = 14.0
        elif mode == "cinematic":
            p["contrast"] = round(float(np.clip(p["contrast"] + 10.0, -100, 100)), 1)
            p["highlights"] = min(p["highlights"] - 10.0, -28.0)
            p["blacks"] = min(p["blacks"] - 6.0, -14.0)
            p["parametric_highlights"] = -16.0
            p["parametric_darks"] = -12.0
            p["saturation"] = -6.0
            p["vignette_amount"] = -16.0
            p["split_shadow_hue"] = 208.0
            p["split_shadow_sat"] = 16.0
            p["split_highlight_hue"] = 38.0
            p["split_highlight_sat"] = 14.0
            p["split_balance"] = -10.0
        elif mode == "custom" and custom_prefs:
            strength = float(np.clip(custom_prefs.get("strength", 1.0), 0.3, 1.5))
            p = self.scale_params(p, strength)
            p["temp"] = round(float(np.clip(p["temp"] + custom_prefs.get("warmthBias", 0.0), -100, 100)), 1)
            p["contrast"] = round(float(np.clip(p["contrast"] + custom_prefs.get("contrastBias", 0.0), -100, 100)), 1)
            p["vibrance"] = round(float(np.clip(p["vibrance"] + custom_prefs.get("vibranceBias", 0.0), -100, 100)), 1)

        return p

    @staticmethod
    def scale_params(src: Dict[str, Any], factor: float) -> Dict[str, Any]:
        out = create_neutral_params()
        skip = {
            "hsl_hue",
            "hsl_sat",
            "hsl_lum",
            "sharpen_radius",
            "sharpen_edge_masking",
            "split_shadow_hue",
            "split_highlight_hue",
            "split_balance",
        }
        for k, v in src.items():
            if k in skip:
                out[k] = v
            elif k == "exposure":
                out[k] = round(float(v) * factor, 2)
            elif isinstance(v, (int, float)):
                out[k] = round(float(v) * factor, 1)
        for hk in ("hsl_hue", "hsl_sat", "hsl_lum"):
            out[hk] = {ch: round(float(src[hk].get(ch, 0.0)) * factor, 1) for ch in HSL_CHANNELS}
        return out

    @staticmethod
    def _clamp_params(p: Dict[str, Any]) -> Dict[str, Any]:
        """Clamp all candidate parameters to safe, natural artistic bounds."""
        out = dict(p)
        out["exposure"] = round(float(np.clip(out.get("exposure", 0.0), -1.65, 1.65)), 2)
        for k, lo, hi in (
            ("contrast", -45.0, 45.0),
            ("highlights", -75.0, 45.0),
            ("shadows", -45.0, 70.0),
            ("whites", -45.0, 45.0),
            ("blacks", -45.0, 35.0),
            ("temp", -40.0, 40.0),
            ("tint", -30.0, 30.0),
            ("vibrance", -30.0, 40.0),
            ("saturation", -25.0, 25.0),
            ("texture", -20.0, 30.0),
            ("clarity", -20.0, 30.0),
            ("dehaze", -10.0, 40.0),
            ("sharpness", 0.0, 55.0),
            ("luminance_smoothing", 0.0, 50.0),
            ("color_noise_reduction", 0.0, 40.0),
        ):
            out[k] = round(float(np.clip(out.get(k, 0.0), lo, hi)), 1)
        for hk in ("hsl_hue", "hsl_sat", "hsl_lum"):
            out[hk] = {
                ch: round(float(np.clip(out.get(hk, {}).get(ch, 0.0), -40.0, 40.0)), 1)
                for ch in HSL_CHANNELS
            }
        return out

    @staticmethod
    def _param_distance(a: Dict[str, Any], b: Dict[str, Any]) -> float:
        """Normalized L1 distance between two parameter sets to avoid near-duplicate candidates."""
        d = abs(float(a.get("exposure", 0.0)) - float(b.get("exposure", 0.0))) / 0.35
        for k, scale in (
            ("contrast", 15.0),
            ("highlights", 20.0),
            ("shadows", 20.0),
            ("blacks", 15.0),
            ("temp", 12.0),
            ("tint", 10.0),
            ("vibrance", 15.0),
            ("dehaze", 12.0),
        ):
            d += abs(float(a.get(k, 0.0)) - float(b.get(k, 0.0))) / scale
        return d

    def evaluate_candidate(
        self,
        rgb_f32: np.ndarray,
        orig_metrics: Dict[str, Any],
        skin_mask: Optional[np.ndarray],
        face_boxes_mask: Optional[np.ndarray],
        weights: Dict[str, float],
        run_neural: bool = True,
        precomputed_metrics: Optional[Dict[str, Any]] = None,
    ) -> Tuple[Dict[str, Any], Dict[str, Any], Dict[str, str]]:
        """Compute explicit 0..100 normalized composite quality score with configurable weights.

        Reuses `precomputed_metrics` when available so CV metrics are never computed twice for the same candidate.
        """
        m = (
            precomputed_metrics
            if precomputed_metrics is not None
            else self.extract_scene_metrics(rgb_f32, skin_mask=skin_mask, face_boxes_mask=face_boxes_mask)
        )

        musiq_score, clip_score, providers_used = (
            self.run_neural_iqa(rgb_f32) if run_neural else (None, None, {})
        )

        # 1. Technical Quality (0..100)
        dyn_term = float(np.clip((m["dynamicRange"] / 0.88) * 100.0, 20.0, 100.0))
        black_anchor_term = float(np.clip(100.0 - max(0.0, m["p2"] - 0.038) * 520.0, 30.0, 100.0))
        haze_penalty = float(np.clip(max(0.0, m["hazeScore"] - 0.075) * 210.0, 0.0, 35.0))
        cv_tech = float(
            np.clip(
                dyn_term * 0.45
                + black_anchor_term * 0.35
                + min(95.0, m["sharpnessScore"] * 1.25) * 0.20
                - haze_penalty,
                0.0,
                100.0,
            )
        )
        technical = (cv_tech * 0.48 + musiq_score * 0.52) if musiq_score is not None else cv_tech

        # 2. Aesthetic Quality (0..100)
        contrast_harmony = float(np.clip(100.0 - abs(m["contrastRMS"] - 0.255) * 260.0, 25.0, 100.0))
        sat_harmony = float(np.clip(100.0 - abs(m["meanSaturation"] - 0.35) * 195.0, 20.0, 100.0))
        cv_aesth = float(np.clip(contrast_harmony * 0.55 + sat_harmony * 0.45, 0.0, 100.0))
        aesthetic = (cv_aesth * 0.45 + clip_score * 0.55) if clip_score is not None else cv_aesth

        # 3. Natural Color & True Face Skin Consistency (0..100)
        wb_err = math.hypot(m["labACast"] - 0.8, m["labBCast"] - 1.5)
        wb_term = float(np.clip(100.0 - wb_err * 3.8, 20.0, 100.0))
        if m["skinLabL"] is not None and m["skinLabB"] is not None and m["skinLabA"] is not None:
            skin_color_err = math.hypot(m["skinLabA"] - 13.5, m["skinLabB"] - 15.5)
            skin_term = float(np.clip(100.0 - skin_color_err * 3.4, 15.0, 100.0))
            natural_color = skin_term * 0.68 + wb_term * 0.32
        else:
            natural_color = wb_term
        if m["meanSaturation"] > 0.56:
            natural_color = max(0.0, natural_color - (m["meanSaturation"] - 0.56) * 180.0)

        # 4. Exposure & Clipping Balance (0..100)
        if m["skinLabL"] is not None:
            exp_err = abs(m["skinLabL"] - 66.5) / 100.0
        else:
            exp_err = abs(m["p50"] - 0.50)
        exp_term = float(np.clip(100.0 - exp_err * 240.0, 15.0, 100.0))
        clip_pen = float(np.clip(max(0.0, m["highlightClipPct"] - 1.8) * 4.8, 0.0, 45.0))
        crush_pen = float(np.clip(max(0.0, m["shadowCrushPct"] - 4.5) * 3.5, 0.0, 35.0))
        exposure_balance = float(np.clip(exp_term - clip_pen - crush_pen, 0.0, 100.0))

        # 5. Detail Preservation & Noise/Artifact Penalty (0..100)
        orig_sharp = max(5.0, orig_metrics["sharpnessScore"])
        ratio = m["sharpnessScore"] / orig_sharp
        detail_pres = 86.0 + min(12.0, (ratio - 1.0) * 32.0)
        if ratio < 0.85:
            detail_pres -= (0.85 - ratio) * 110.0
        elif ratio > 1.55:
            detail_pres -= (ratio - 1.55) * 85.0  # Over-sharpening / halo artifact guard
        noise_increase = max(0.0, m["noiseScore"] - orig_metrics.get("noiseScore", 0.0) - 4.0)
        detail_pres -= min(28.0, noise_increase * 1.4)
        detail_pres = float(np.clip(detail_pres, 15.0, 100.0))

        w_sum = sum(weights.values()) or 1.0
        total = (
            technical * weights["technical"]
            + aesthetic * weights["aesthetic"]
            + natural_color * weights["naturalColor"]
            + exposure_balance * weights["exposureBalance"]
            + detail_pres * weights["detailPreservation"]
        ) / w_sum

        # Accurate backend tag: MUSIQ & CLIP-IQA+ run on CPUExecutionProvider (never claim WebGPU!)
        backend_tag = "onnx-cpu" if (musiq_score is not None or clip_score is not None) else "perceptual-cv"
        score = {
            "technical": round(technical, 1),
            "aesthetic": round(aesthetic, 1),
            "naturalColor": round(natural_color, 1),
            "exposureBalance": round(exposure_balance, 1),
            "detailPreservation": round(detail_pres, 1),
            "total": round(total, 1),
            "evaluatorBackend": backend_tag,
            "musiqScore": round(musiq_score, 1) if musiq_score is not None else None,
            "qAlignScore": round(clip_score, 1) if clip_score is not None else None,
        }
        return score, m, providers_used

    def compute_reference_metrics(self, reference_path: Optional[str]) -> Optional[Dict[str, Any]]:
        """Decode and analyze the reference photo ONCE per batch using the AI_ANALYSIS RAW profile."""
        if not reference_path or not Path(reference_path).exists():
            return None
        ref_fid = FileIdentity.from_path(reference_path)
        ref_res = load_image_with_profile(
            reference_path,
            profile=RawDecodeProfile.AI_ANALYSIS,
            target_size=420,
            output_bit_depth=32,
            quality_mode=RawQualityMode.BALANCED,
            use_cache=True,
        )
        ref_analysis, _, _ = self.analyze_scene(ref_res.image, file_identity=ref_fid)
        return ref_analysis["metrics"]

    def _build_diverse_candidates(
        self,
        base_pred: Dict[str, Any],
        analysis: Dict[str, Any],
        cfg: DeepAIConfig,
    ) -> List[Tuple[str, Dict[str, Any]]]:
        """Stage 2: Generate genuinely distinct, bounded editing strategies (deduplicated)."""
        issues = set(analysis.get("issues", []))
        has_portrait = analysis.get("faceCount", 0) > 0
        max_c = int(cfg.max_candidates or 6)

        if cfg.quality_mode == "quick":
            raw_pool: List[Tuple[str, Dict[str, Any]]] = [("Chuẩn Studio (100%)", base_pred)]
            if issues or max_c >= 2:
                raw_pool.append(("Tự nhiên (82%)", self.scale_params(base_pred, 0.82)))
            if ("backlit" in issues or "dim_skin" in issues) and max_c >= 3:
                c_lift = self.scale_params(base_pred, 0.94)
                c_lift["highlights"] = min(base_pred["highlights"] - 8.0, -24.0)
                c_lift["hsl_lum"]["Orange"] = min(20.0, base_pred["hsl_lum"]["Orange"] + 3.0)
                raw_pool.append(("Sáng mặt giữ nền", c_lift))
            return [(lbl, self._clamp_params(p)) for lbl, p in raw_pool[:max_c]]

        # Full multi-strategy candidate bank for Balanced (6) and Deep AI (8..16)
        pool: List[Tuple[str, Dict[str, Any]]] = [
            ("Đề xuất chuẩn Studio", dict(base_pred)),
            ("Tự nhiên dịu mắt (76%)", self.scale_params(base_pred, 0.76)),
        ]

        # Strategy 3: Highlight recovery & white dress/shirt protection
        c_hl = self.scale_params(base_pred, 0.96)
        c_hl["highlights"] = base_pred["highlights"] - 18.0
        c_hl["whites"] = base_pred["whites"] - 8.0
        c_hl["exposure"] = base_pred["exposure"] - 0.12
        pool.append(("Bảo toàn vùng sáng (Highlight Safe)", c_hl))

        # Strategy 4: Shadow & Backlight recovery
        c_sh = self.scale_params(base_pred, 1.0)
        c_sh["shadows"] = base_pred["shadows"] + 18.0
        c_sh["blacks"] = base_pred["blacks"] + 4.0
        c_sh["exposure"] = base_pred["exposure"] + 0.16
        c_sh["highlights"] = min(base_pred["highlights"] - 10.0, -24.0)
        pool.append(("Cứu vùng tối & Ngược sáng", c_sh))

        # Strategy 5: Portrait Skin-First Glow
        c_skin = self.scale_params(base_pred, 0.92)
        c_skin["clarity"] = min(0.0, base_pred["clarity"] - 6.0)
        c_skin["hsl_lum"]["Orange"] = base_pred["hsl_lum"]["Orange"] + (6.0 if has_portrait else 2.0)
        c_skin["hsl_sat"]["Orange"] = base_pred["hsl_sat"]["Orange"] - 4.0
        c_skin["tint"] = base_pred["tint"] + 2.5
        pool.append(("Trong trẻo & Sáng da mặt", c_skin))

        # Strategy 6: Clean Neutral White Balance
        c_wb = self.scale_params(base_pred, 0.94)
        c_wb["temp"] = base_pred["temp"] * 1.25 - 4.0
        c_wb["tint"] = base_pred["tint"] * 1.15
        c_wb["hsl_sat"]["Yellow"] = base_pred["hsl_sat"]["Yellow"] - 10.0
        pool.append(("Cân bằng trắng trong sạch", c_wb))

        # Strategy 7: Crisp Filmic S-Curve Contrast
        c_pop = self.scale_params(base_pred, 1.16)
        c_pop["contrast"] = base_pred["contrast"] + 10.0
        c_pop["blacks"] = base_pred["blacks"] - 7.0
        c_pop["dehaze"] = base_pred["dehaze"] + 6.0
        c_pop["highlights"] = min(c_pop["highlights"], -24.0)
        pool.append(("Nổi khối Studio (S-Curve)", c_pop))

        # Strategy 8: Rich Color Separation
        c_col = self.scale_params(base_pred, 1.02)
        c_col["vibrance"] = base_pred["vibrance"] + 10.0
        c_col["saturation"] = base_pred["saturation"] + 4.0
        c_col["hsl_sat"]["Blue"] = base_pred["hsl_sat"]["Blue"] + 8.0
        c_col["hsl_lum"]["Blue"] = base_pred["hsl_lum"]["Blue"] - 6.0
        pool.append(("Tách màu sống động", c_col))

        # Strategy 9: Low-Noise Detail Safe (especially strong for noisy/low-light RAW)
        c_nr = self.scale_params(base_pred, 0.88)
        c_nr["sharpness"] = max(8.0, base_pred["sharpness"] - 10.0)
        c_nr["clarity"] = min(2.0, base_pred["clarity"] - 4.0)
        c_nr["luminance_smoothing"] = max(14.0, base_pred["luminance_smoothing"] + 12.0)
        c_nr["color_noise_reduction"] = max(20.0, base_pred["color_noise_reduction"] + 8.0)
        pool.append(("Bảo toàn chi tiết & Giảm nhiễu", c_nr))

        # Strategy 10: Warm Golden Studio
        c_warm = self.scale_params(base_pred, 0.96)
        c_warm["temp"] = base_pred["temp"] + 8.0
        c_warm["tint"] = base_pred["tint"] + 2.0
        c_warm["shadows"] = base_pred["shadows"] + 8.0
        pool.append(("Ấm áp tự nhiên (Warm Studio)", c_warm))

        # Strategy 11: Cool Editorial Clean
        c_cool = self.scale_params(base_pred, 0.96)
        c_cool["temp"] = base_pred["temp"] - 8.0
        c_cool["contrast"] = base_pred["contrast"] + 6.0
        c_cool["dehaze"] = base_pred["dehaze"] + 5.0
        pool.append(("Mát trong Editorial", c_cool))

        # Strategy 12: High Dynamic Range Balance
        c_hdr = self.scale_params(base_pred, 1.05)
        c_hdr["highlights"] = base_pred["highlights"] - 24.0
        c_hdr["shadows"] = base_pred["shadows"] + 22.0
        c_hdr["dehaze"] = base_pred["dehaze"] + 8.0
        c_hdr["clarity"] = base_pred["clarity"] + 6.0
        pool.append(("Cân bằng dải động rộng (HDR)", c_hdr))

        # Strategy 13..16: Subtle conservative & targeted dynamic range variants when max_candidates > 12
        c_soft = self.scale_params(base_pred, 0.58)
        pool.append(("Nhẹ nhàng nguyên bản (58%)", c_soft))

        c_bright = self.scale_params(base_pred, 1.0)
        c_bright["exposure"] = base_pred["exposure"] + 0.24
        c_bright["highlights"] = base_pred["highlights"] - 14.0
        pool.append(("Sáng thoáng Airy", c_bright))

        c_moody = self.scale_params(base_pred, 1.0)
        c_moody["exposure"] = base_pred["exposure"] - 0.20
        c_moody["blacks"] = base_pred["blacks"] - 10.0
        c_moody["contrast"] = base_pred["contrast"] + 8.0
        pool.append(("Tương phản sâu Moody", c_moody))

        c_crisp = self.scale_params(base_pred, 1.08)
        c_crisp["texture"] = base_pred["texture"] + 10.0
        c_crisp["sharpness"] = base_pred["sharpness"] + 8.0
        pool.append(("Tăng độ nổi chi tiết (Micro-Detail)", c_crisp))

        # Deduplicate near-identical candidates while preserving strategy diversity
        deduped: List[Tuple[str, Dict[str, Any]]] = []
        for lbl, cand in pool:
            clamped = self._clamp_params(cand)
            if any(self._param_distance(clamped, existing) < 0.35 for _, existing in deduped):
                continue
            deduped.append((lbl, clamped))
            if len(deduped) >= max_c:
                break
        return deduped

    def _build_refinement_variants(
        self,
        winner: Dict[str, Any],
        round_idx: int,
    ) -> List[Tuple[str, Dict[str, Any]]]:
        """Stage 4: Generate small decaying-step perturbations around the current winning candidate."""
        decay = 1.0 / (1.0 + 0.55 * round_idx)
        ev_step = round(0.12 * decay, 2)
        tone_step = round(10.0 * decay, 1)
        wb_step = round(6.0 * decay, 1)

        variants: List[Tuple[str, Dict[str, Any]]] = []
        deltas = [
            (f"Tinh chỉnh R{round_idx + 1} (+Sáng)", {"exposure": ev_step, "highlights": -tone_step * 0.5}),
            (f"Tinh chỉnh R{round_idx + 1} (-Sáng)", {"exposure": -ev_step, "shadows": tone_step * 0.5}),
            (f"Tinh chỉnh R{round_idx + 1} (Nén sáng/Nâng tối)", {"highlights": -tone_step, "shadows": tone_step}),
            (f"Tinh chỉnh R{round_idx + 1} (Ấm hơn)", {"temp": wb_step, "vibrance": tone_step * 0.4}),
            (f"Tinh chỉnh R{round_idx + 1} (Mát sạch)", {"temp": -wb_step, "contrast": tone_step * 0.5}),
        ]
        for lbl, patch in deltas:
            v = self.scale_params(winner, 1.0)
            for k, d in patch.items():
                v[k] = float(v.get(k, 0.0)) + d
            variants.append((lbl, self._clamp_params(v)))

        # Also test a gentle 90% damping blend toward original to prevent over-editing
        variants.append((f"Tinh chỉnh R{round_idx + 1} (Dịu 90%)", self._clamp_params(self.scale_params(winner, 0.90))))
        return variants

    @staticmethod
    def _validate_candidate(
        c_metrics: Dict[str, Any],
        orig_metrics: Dict[str, Any],
    ) -> Optional[str]:
        """Stage 5: Final quality & artifact validation guardrails."""
        if (
            c_metrics["highlightClipPct"] > orig_metrics["highlightClipPct"] + 5.5
            and c_metrics["highlightClipPct"] > 7.5
        ):
            return "Cháy sáng áo trắng / vùng sáng"
        if (
            c_metrics["shadowCrushPct"] > orig_metrics["shadowCrushPct"] + 8.0
            and c_metrics["shadowCrushPct"] > 13.0
        ):
            return "Bệt vùng tối"
        if (
            orig_metrics.get("skinLabA") is not None
            and c_metrics.get("skinLabA") is not None
            and orig_metrics.get("skinLabB") is not None
            and c_metrics.get("skinLabB") is not None
        ):
            skin_shift = math.hypot(
                c_metrics["skinLabA"] - orig_metrics["skinLabA"],
                c_metrics["skinLabB"] - orig_metrics["skinLabB"],
            )
            if skin_shift > 14.0:
                return "Lệch màu da quá mức"
        orig_sharp = max(5.0, orig_metrics.get("sharpnessScore", 10.0))
        if c_metrics.get("sharpnessScore", 0.0) / orig_sharp > 1.75:
            return "Tăng nét quá mức (artifact)"
        return None

    def auto_develop_photo(
        self,
        image_path: str,
        mode: str = "auto",
        custom_prefs: Optional[Dict[str, float]] = None,
        weights: Optional[Dict[str, float]] = None,
        reference_path: Optional[str] = None,
        fast_batch: bool = False,
        *,
        scene_type: str = "auto",
        quality_mode: Optional[str] = None,
        deep_preset: str = "general_best",
        max_candidates: Optional[int] = None,
        refinement_rounds: Optional[int] = None,
        max_inference_time: Optional[float] = None,
        early_stopping: bool = True,
        neural_scoring: Optional[bool] = None,
        preserve_original_if_worse: bool = True,
        precomputed_ref_metrics: Optional[Dict[str, Any]] = None,
        predecoded_rgb: Optional[np.ndarray] = None,
        base_xmp_params: Optional[Dict[str, Any]] = None,
        cancel_event: Optional[threading.Event] = None,
        stage_callback: Optional[Callable[[str, Dict[str, Any]], None]] = None,
    ) -> Dict[str, Any]:
        t_total = time.perf_counter()

        # Backward-compatible mode resolution: explicit quality_mode NEVER gets downgraded by fast_batch!
        eff_qm = quality_mode if quality_mode is not None else ("quick" if fast_batch else "balanced")
        cfg = DeepAIConfig(
            quality_mode=eff_qm,
            deep_preset=deep_preset,
            max_candidates=max_candidates,
            refinement_rounds=refinement_rounds,
            max_inference_time=max_inference_time,
            early_stopping=early_stopping,
            neural_scoring=neural_scoring,
            preserve_original_if_worse=preserve_original_if_worse,
        ).resolved()

        preset_info = DEEP_AI_PRESETS[cfg.deep_preset]
        eff_weights = dict(preset_info["weights"])
        if weights:
            for k in eff_weights:
                if k in weights:
                    eff_weights[k] = float(weights[k])

        eff_style_mode = mode
        if eff_style_mode == "auto" and cfg.deep_preset != "general_best":
            eff_style_mode = preset_info.get("mode_hint", "auto")

        stage_timings: Dict[str, float] = {
            "understanding_ms": 0.0,
            "candidate_generation_ms": 0.0,
            "perceptual_evaluation_ms": 0.0,
            "refinement_ms": 0.0,
            "validation_ms": 0.0,
        }
        providers_used: Dict[str, str] = {}
        models_used: List[str] = []
        inference_count = 0
        max_inferences = 32 if cfg.quality_mode == "deep" else (12 if cfg.quality_mode == "balanced" else 4)
        stop_reason = "completed"

        def _notify(stage: str, extra: Optional[Dict[str, Any]] = None) -> None:
            if stage_callback:
                stage_callback(stage, extra or {})

        def _time_exceeded() -> bool:
            return (time.perf_counter() - t_total) >= float(cfg.max_inference_time or 25.0)

        # ---- STAGE 1: IMAGE UNDERSTANDING ----
        t1 = time.perf_counter()
        _notify("analyzing_image", {"quality_mode": cfg.quality_mode})
        fid = FileIdentity.from_path(image_path)
        if predecoded_rgb is not None:
            rgb = predecoded_rgb
        else:
            decoded = load_image_with_profile(
                image_path,
                profile=RawDecodeProfile.AI_ANALYSIS,
                target_size=480 if cfg.quality_mode == "deep" else 420,
                output_bit_depth=32,
                quality_mode=RawQualityMode.BALANCED,
                use_cache=True,
                cancel_event=cancel_event,
            )
            rgb = decoded.image

        eval_base_rgb = rgb
        if base_xmp_params is not None:
            try:
                base_preset = preset_from_override(base_xmp_params, "base_state")
                eval_base_rgb = apply_xmp_preset_only(rgb, base_preset)
            except Exception:
                eval_base_rgb = rgb

        analysis, skin_mask, face_boxes_mask = self.analyze_scene(
            eval_base_rgb,
            file_identity=fid if base_xmp_params is None else None,
            scene_type_override=scene_type,
        )
        if analysis["faceCount"] > 0:
            det_used = analysis.get("detectorModeUsed", "retinaface_10g")
            if det_used == "retinaface_10g":
                models_used.append("retinaface_10g.onnx")
                providers_used["retinaface_10g.onnx"] = model_manager.get_session_provider("retinaface_10g.onnx")
            else:
                models_used.append("retinaface_10g.onnx")
                models_used.append("yoloface_8n.onnx")
                providers_used["retinaface_10g.onnx"] = model_manager.get_session_provider("retinaface_10g.onnx")
                providers_used["yoloface_8n.onnx"] = model_manager.get_session_provider("yoloface_8n.onnx")
            if skin_mask is not None:
                models_used.append("resnet34_v2.onnx")
                providers_used["resnet34_v2.onnx"] = model_manager.get_session_provider("resnet34_v2.onnx")

        ref_metrics = precomputed_ref_metrics
        if ref_metrics is None and reference_path and Path(reference_path).exists():
            ref_metrics = self.compute_reference_metrics(reference_path)

        use_neural = bool(cfg.neural_scoring)
        orig_score, _, orig_provs = self.evaluate_candidate(
            eval_base_rgb,
            analysis["metrics"],
            skin_mask,
            face_boxes_mask,
            eff_weights,
            run_neural=use_neural,
            precomputed_metrics=analysis["metrics"],
        )
        if use_neural and orig_provs:
            inference_count += 1
            providers_used.update(orig_provs)
        stage_timings["understanding_ms"] = round((time.perf_counter() - t1) * 1000.0, 1)

        # ---- STAGE 2: CANDIDATE GENERATION ----
        t2 = time.perf_counter()
        _notify("generating_candidates", {"max_candidates": cfg.max_candidates})
        base_pred = self.predict_base_params(
            analysis,
            eval_base_rgb,
            mode=eff_style_mode,
            custom_prefs=custom_prefs,
            reference_metrics=ref_metrics,
        )
        candidate_specs = self._build_diverse_candidates(base_pred, analysis, cfg)
        stage_timings["candidate_generation_ms"] = round((time.perf_counter() - t2) * 1000.0, 1)

        # ---- STAGE 3: PERCEPTUAL EVALUATION (Fast Screen + Neural MUSIQ/CLIP-IQA+) ----
        t3 = time.perf_counter()
        _notify(
            "neural_scoring" if use_neural else "evaluating_candidates",
            {"candidate_count": len(candidate_specs), "neural_scoring": use_neural},
        )
        prelim: List[Tuple[str, Dict[str, Any], Optional[np.ndarray], Dict[str, Any], Dict[str, Any]]] = []
        uid = str(time.perf_counter_ns())
        neural_top_k = (
            min(len(candidate_specs), 6 if cfg.quality_mode == "deep" else 3) if use_neural else 0
        )
        for idx, (label, c_params) in enumerate(candidate_specs):
            if cancel_event is not None and cancel_event.is_set():
                stop_reason = "cancelled"
                break
            preset_obj = _params_to_xmp_preset(c_params, f"cand_{uid}_{idx}")
            rendered = apply_xmp_preset_only(eval_base_rgb, preset_obj)
            c_score_fast, c_metrics, _ = self.evaluate_candidate(
                rendered,
                analysis["metrics"],
                skin_mask,
                face_boxes_mask,
                eff_weights,
                run_neural=False,
            )
            # Only retain rendered arrays for top-K neural candidates; release memory immediately for others
            prelim.append((label, c_params, rendered if neural_top_k > 0 else None, c_score_fast, c_metrics))
            if neural_top_k > 0 and len(prelim) > neural_top_k:
                prelim.sort(key=lambda x: x[3]["total"], reverse=True)
                for trim_i in range(neural_top_k, len(prelim)):
                    if prelim[trim_i][2] is not None:
                        tl, tp, _, ts, tm = prelim[trim_i]
                        prelim[trim_i] = (tl, tp, None, ts, tm)

        if not prelim:
            prelim.append(("Gốc", create_neutral_params(), eval_base_rgb, orig_score, analysis["metrics"]))

        prelim.sort(key=lambda x: x[3]["total"], reverse=True)

        evaluated: List[Dict[str, Any]] = []
        for idx, (label, c_params, rendered, c_score_fast, c_metrics) in enumerate(prelim):
            if cancel_event is not None and cancel_event.is_set():
                stop_reason = "cancelled"
                break
            should_score_neural = (
                use_neural
                and idx < neural_top_k
                and rendered is not None
                and inference_count < max_inferences
                and not _time_exceeded()
            )
            if should_score_neural:
                c_score, c_metrics, provs = self.evaluate_candidate(
                    rendered,
                    analysis["metrics"],
                    skin_mask,
                    face_boxes_mask,
                    eff_weights,
                    run_neural=True,
                    precomputed_metrics=c_metrics,
                )
                inference_count += 1
                providers_used.update(provs)
            else:
                c_score = c_score_fast

            rejected = self._validate_candidate(c_metrics, analysis["metrics"])
            evaluated.append(
                {
                    "label": label,
                    "params": c_params,
                    "score": c_score,
                    "metrics": c_metrics,
                    "rejectedReason": rejected,
                    "round": 0,
                }
            )
        # Release intermediate rendered candidate arrays immediately
        del prelim
        stage_timings["perceptual_evaluation_ms"] = round((time.perf_counter() - t3) * 1000.0, 1)

        if not evaluated:
            evaluated.append(
                {
                    "label": "Giữ ảnh gốc (Đã hủy)",
                    "params": create_neutral_params(),
                    "score": orig_score,
                    "metrics": analysis["metrics"],
                    "rejectedReason": None,
                    "round": 0,
                }
            )

        def _pick_best(items: List[Dict[str, Any]]) -> Dict[str, Any]:
            valid = [c for c in items if not c["rejectedReason"]]
            pool = valid if valid else items
            pool.sort(key=lambda c: c["score"]["total"], reverse=True)
            return pool[0]

        best = _pick_best(evaluated)

        # ---- STAGE 4: ITERATIVE REFINEMENT ----
        t4 = time.perf_counter()
        refinement_rounds_run = 0
        max_rounds = int(cfg.refinement_rounds or 0)
        for r_idx in range(max_rounds):
            if cancel_event is not None and cancel_event.is_set():
                stop_reason = "cancelled"
                break
            if _time_exceeded():
                stop_reason = "time_budget_reached"
                break
            if inference_count >= max_inferences:
                stop_reason = "max_inferences_reached"
                break

            refinement_rounds_run += 1
            prev_best_total = best["score"]["total"]
            _notify(
                "refining",
                {"refinement_round": refinement_rounds_run, "max_rounds": max_rounds},
            )

            variants = self._build_refinement_variants(best["params"], r_idx)
            round_prelim: List[Tuple[str, Dict[str, Any], Optional[np.ndarray], Dict[str, Any], Dict[str, Any]]] = []
            for v_idx, (v_lbl, v_params) in enumerate(variants):
                if cancel_event is not None and cancel_event.is_set():
                    stop_reason = "cancelled"
                    break
                # Skip near-duplicate refinement candidates already tested
                if any(self._param_distance(v_params, ev["params"]) < 0.18 for ev in evaluated):
                    continue
                p_obj = _params_to_xmp_preset(v_params, f"ref_{uid}_{r_idx}_{v_idx}")
                v_ren = apply_xmp_preset_only(eval_base_rgb, p_obj)
                v_fast, v_met, _ = self.evaluate_candidate(
                    v_ren,
                    analysis["metrics"],
                    skin_mask,
                    face_boxes_mask,
                    eff_weights,
                    run_neural=False,
                )
                round_prelim.append((v_lbl, v_params, v_ren, v_fast, v_met))

            round_prelim.sort(key=lambda x: x[3]["total"], reverse=True)
            top_ref = round_prelim[:2]
            for v_lbl, v_params, v_ren, v_fast, v_met in top_ref:
                if cancel_event is not None and cancel_event.is_set():
                    stop_reason = "cancelled"
                    break
                if use_neural and v_ren is not None and inference_count < max_inferences and not _time_exceeded():
                    v_score, v_met, provs = self.evaluate_candidate(
                        v_ren,
                        analysis["metrics"],
                        skin_mask,
                        face_boxes_mask,
                        eff_weights,
                        run_neural=True,
                        precomputed_metrics=v_met,
                    )
                    inference_count += 1
                    providers_used.update(provs)
                else:
                    v_score = v_fast

                evaluated.append(
                    {
                        "label": v_lbl,
                        "params": v_params,
                        "score": v_score,
                        "metrics": v_met,
                        "rejectedReason": self._validate_candidate(v_met, analysis["metrics"]),
                        "round": refinement_rounds_run,
                    }
                )
            del round_prelim

            best = _pick_best(evaluated)
            round_gain = best["score"]["total"] - prev_best_total
            if cfg.early_stopping and round_gain < 0.35:
                stop_reason = "early_stopping_converged"
                break
        else:
            if max_rounds > 0 and stop_reason == "completed":
                stop_reason = "max_rounds_reached"
        stage_timings["refinement_ms"] = round((time.perf_counter() - t4) * 1000.0, 1)

        # ---- STAGE 5: FINAL VALIDATION ----
        t5 = time.perf_counter()
        _notify("validating", {"candidates_tested": len(evaluated), "refinement_rounds": refinement_rounds_run})
        best = _pick_best(evaluated)
        improvement = round(best["score"]["total"] - orig_score["total"], 1)
        is_creative = eff_style_mode in ("cinematic", "portrait", "landscape", "custom") or (
            ref_metrics is not None
        )

        # Enforce preserve_original_if_worse guardrail
        failed_all_validation = best["rejectedReason"] is not None
        worse_than_orig = cfg.preserve_original_if_worse and (improvement < 0.0 or failed_all_validation)
        no_gain_on_clean = (not is_creative) and (improvement < 0.3) and (len(analysis["issues"]) == 0)
        preserved_original = worse_than_orig or no_gain_on_clean

        if preserved_original:
            chosen_params = create_neutral_params()
            chosen_score = orig_score
            after_metrics = analysis["metrics"]
            improvement = 0.0
        else:
            chosen_params = best["params"]
            chosen_score = best["score"]
            after_metrics = best.get("metrics", analysis["metrics"])
        stage_timings["validation_ms"] = round((time.perf_counter() - t5) * 1000.0, 1)

        for mname in ("musiq_model.onnx", "clipiqa_model.onnx"):
            if mname in providers_used and mname not in models_used:
                models_used.append(mname)
        if not models_used:
            models_used.append("perceptual_cv")

        avail = self.get_model_availability()
        diagnostics = model_manager.get_truthful_diagnostics(set(models_used))
        fallback_warnings: List[str] = []
        for d in diagnostics:
            if d["used_in_task"] and d["cpu_fallback"]:
                fallback_warnings.append(
                    f"Mô hình {d['role']} đang chạy dự phòng trên CPU thay vì bộ xử lý đồ họa."
                )
            if d["used_in_task"] and d["last_error"]:
                fallback_warnings.append(f"Lưu ý kỹ thuật ({d['filename']}): {d['last_error']}")

        # Build plain-Vietnamese explanation strictly from actual applied changes
        changes_vi: List[str] = []
        affected_areas_vi: List[str] = []
        if preserved_original:
            changes_vi.append("Giữ nguyên ảnh gốc vì ảnh đã cân bằng tốt hoặc chỉnh thêm không cải thiện rõ.")
            affected_areas_vi.append("Giữ nguyên bản gốc")
        else:
            ev_v = float(chosen_params.get("exposure", 0.0))
            if abs(ev_v) >= 0.05:
                changes_vi.append(
                    f"{'Tăng' if ev_v > 0 else 'Giảm'} phơi sáng ({ev_v:+.2f} EV) để cân bằng độ sáng tổng thể."
                )
                affected_areas_vi.append("Ánh sáng tổng thể")
            hl_v = float(chosen_params.get("highlights", 0.0))
            sh_v = float(chosen_params.get("shadows", 0.0))
            if hl_v <= -8:
                changes_vi.append(f"Hạ vùng sáng ({hl_v:.0f}) để giữ chi tiết phần sáng mạnh.")
                affected_areas_vi.append("Vùng sáng")
            if sh_v >= 8:
                changes_vi.append(f"Nâng vùng tối (+{sh_v:.0f}) để mở rõ chi tiết vùng bóng.")
                affected_areas_vi.append("Vùng tối")
            tmp_v = float(chosen_params.get("temp", 0.0))
            if abs(tmp_v) >= 3:
                changes_vi.append(
                    f"Chỉnh nhiệt độ màu {'ấm hơn' if tmp_v > 0 else 'mát hơn'} ({tmp_v:+.0f}) để cân bằng trắng."
                )
                affected_areas_vi.append("Cân bằng màu sắc")
            if float(chosen_params.get("dehaze", 0.0)) >= 8 or float(chosen_params.get("contrast", 0.0)) >= 8:
                changes_vi.append("Tăng độ trong và tương phản giúp ảnh rõ khối hơn.")
                affected_areas_vi.append("Độ trong & Tương phản")
            if analysis["faceCount"] > 0 and float(chosen_params.get("hsl_lum", {}).get("Orange", 0.0)) >= 5:
                changes_vi.append("Làm sáng dịu tông da khuôn mặt và giữ màu da tự nhiên.")
                affected_areas_vi.append("Khuôn mặt & Màu da")
            if float(chosen_params.get("hsl_sat", {}).get("Yellow", 0.0)) <= -10:
                changes_vi.append("Giảm độ gắt của nền vàng để chủ thể nổi bật hơn.")
                affected_areas_vi.append("Phông nền")
            if not changes_vi:
                changes_vi.append("Tinh chỉnh nhẹ ánh sáng và màu sắc để ảnh hài hòa hơn.")
                affected_areas_vi.append("Ánh sáng & Màu sắc")

        explanation = {
            "changesVi": changes_vi,
            "reasonVi": analysis["summaryVi"],
            "affectedAreasVi": list(dict.fromkeys(affected_areas_vi)),
            "preservedOriginal": preserved_original,
            "fallbackNotesVi": fallback_warnings,
        }

        confidence = int(
            np.clip(
                74
                + max(0.0, improvement) * 2.2
                + (8 if avail["musiqLoaded"] and use_neural else 0)
                + (6 if avail["bisenetLoaded"] else 0)
                + (3 if refinement_rounds_run > 0 else 0),
                62,
                98,
            )
        )

        return {
            "image_path": fid.path,
            "mode": mode,
            "sceneType": scene_type,
            "qualityMode": cfg.quality_mode,
            "deepPreset": cfg.deep_preset,
            "analysis": analysis,
            "originalScore": orig_score,
            "optimizedScore": chosen_score,
            "afterMetrics": after_metrics,
            "improvement": improvement,
            "confidence": confidence,
            "appliedParams": chosen_params,
            "winningCandidateLabel": best["label"] if not preserved_original else "Giữ ảnh gốc (An toàn)",
            "preservedOriginal": preserved_original,
            "candidatesTested": len(evaluated),
            "refinementRounds": refinement_rounds_run,
            "inferenceCount": inference_count,
            "stopReason": stop_reason,
            "modelsUsed": models_used,
            "providersUsed": providers_used,
            "modelDiagnostics": diagnostics,
            "explanation": explanation,
            "fallbackWarnings": fallback_warnings,
            "stageTimingsMs": stage_timings,
            "elapsedMs": round((time.perf_counter() - t_total) * 1000.0, 1),
            "modelAvailability": avail,
            "recommendedEnhancements": {
                "retinexformerLowLight": bool(analysis["metrics"]["p50"] < 0.26),
                "restormerDenoise": bool(analysis["metrics"]["noiseScore"] > 35.0),
            },
        }

    def auto_develop_batch(
        self,
        image_paths: List[str],
        mode: str = "auto",
        custom_prefs: Optional[Dict[str, float]] = None,
        reference_path: Optional[str] = None,
        base_xmp_by_path: Optional[Dict[str, Dict[str, Any]]] = None,
        *,
        scene_type: str = "auto",
        quality_mode: str = "balanced",
        deep_preset: str = "general_best",
        max_candidates: Optional[int] = None,
        refinement_rounds: Optional[int] = None,
        max_inference_time: Optional[float] = None,
        early_stopping: bool = True,
        neural_scoring: Optional[bool] = None,
        preserve_original_if_worse: bool = True,
    ) -> Dict[str, Any]:
        """Synchronous batch Auto Develop respecting quality_mode (never silently downgrading Deep AI)."""
        ref_metrics = self.compute_reference_metrics(reference_path)
        results: List[Dict[str, Any]] = []
        failed: List[Dict[str, str]] = []
        for p in image_paths:
            try:
                base_xmp = base_xmp_by_path.get(p) if base_xmp_by_path else None
                rep = self.auto_develop_photo(
                    p,
                    mode=mode,
                    custom_prefs=custom_prefs,
                    scene_type=scene_type,
                    quality_mode=quality_mode,
                    deep_preset=deep_preset,
                    max_candidates=max_candidates,
                    refinement_rounds=refinement_rounds,
                    max_inference_time=max_inference_time,
                    early_stopping=early_stopping,
                    neural_scoring=neural_scoring,
                    preserve_original_if_worse=preserve_original_if_worse,
                    precomputed_ref_metrics=ref_metrics,
                    base_xmp_params=base_xmp,
                )
                results.append(rep)
            except Exception as e:
                failed.append({"image_path": p, "error": str(e)})
        return {
            "count": len(results),
            "failed_count": len(failed),
            "failed": failed,
            "mode": mode,
            "quality_mode": quality_mode,
            "matched_to_reference": bool(ref_metrics is not None),
            "results": results,
        }

    async def run_batch_job(
        self,
        job: BatchJob,
        image_paths: List[str],
        mode: str = "auto",
        custom_prefs: Optional[Dict[str, float]] = None,
        reference_path: Optional[str] = None,
        base_xmp_by_path: Optional[Dict[str, Dict[str, Any]]] = None,
        on_event: Optional[Callable[[Dict[str, Any]], Awaitable[None]]] = None,
        *,
        scene_type: str = "auto",
        quality_mode: str = "balanced",
        deep_preset: str = "general_best",
        max_candidates: Optional[int] = None,
        refinement_rounds: Optional[int] = None,
        max_inference_time: Optional[float] = None,
        early_stopping: bool = True,
        neural_scoring: Optional[bool] = None,
        preserve_original_if_worse: bool = True,
        max_concurrent_deep: int = 1,
    ) -> Dict[str, Any]:
        """Bounded producer-consumer batch Auto Develop supporting Quick, Balanced, and Deep AI.

        Guarantees:
          - Never silently disables neural_scoring in Deep or Balanced mode regardless of album size.
          - Enforces MemoryBudgetTracker reservations and bounded concurrency.
          - Supports mid-candidate & mid-inference cancellation via job.cancel_event.
          - Reports per-stage progress and empirical ETA (only after >=2 completed images).
        """
        cfg = DeepAIConfig(
            quality_mode=quality_mode,
            deep_preset=deep_preset,
            max_candidates=max_candidates,
            refinement_rounds=refinement_rounds,
            max_inference_time=max_inference_time,
            early_stopping=early_stopping,
            neural_scoring=neural_scoring,
            preserve_original_if_worse=preserve_original_if_worse,
            max_concurrent_deep=max_concurrent_deep,
        ).resolved()

        job.mark_started()
        job.metadata["quality_mode"] = cfg.quality_mode
        job.metadata["deep_preset"] = cfg.deep_preset
        job.metadata["neural_scoring"] = bool(cfg.neural_scoring)
        if on_event:
            await on_event(job.to_progress_event())

        # Compute reference metrics ONCE for the entire batch
        ref_metrics = None
        if reference_path and Path(reference_path).exists():
            job.current_stage = "analyzing_reference"
            if on_event:
                await on_event(job.to_progress_event())
            ref_metrics = await scheduler.run_cpu(self.compute_reference_metrics, reference_path)

        decode_workers = max(1, min(2, scheduler.effective_raw_concurrency()))
        if cfg.quality_mode == "deep":
            analyze_workers = max(1, min(cfg.max_concurrent_deep, scheduler.effective_cpu_concurrency()))
        elif cfg.quality_mode == "balanced":
            analyze_workers = max(1, min(2, scheduler.effective_cpu_concurrency()))
        else:
            analyze_workers = max(1, scheduler.effective_cpu_concurrency())

        queue_bound = max(2, min(4, analyze_workers * 2))
        target_edge = 480 if cfg.quality_mode == "deep" else 420
        loop = asyncio.get_running_loop()

        decoded_q: asyncio.Queue[Optional[Tuple[str, Optional[np.ndarray], int, Optional[str], float]]] = (
            asyncio.Queue(maxsize=queue_bound)
        )
        path_q: asyncio.Queue[Optional[str]] = asyncio.Queue()
        for p in image_paths:
            await path_q.put(p)
        for _ in range(decode_workers):
            await path_q.put(None)

        async def _decode_worker() -> None:
            while True:
                p = await path_q.get()
                if p is None:
                    break
                if job.cancel_event.is_set():
                    continue
                t0 = time.perf_counter()
                job.update_stage(p, "decoding_raw_proxy")
                est_bytes = estimate_file_memory_bytes(
                    p, profile=RawDecodeProfile.AI_ANALYSIS, target_size=target_edge, working_copies=3.0
                )
                reserved = 0
                try:
                    scheduler.check_memory_pressure()
                    reserved = await scheduler.run_cpu(
                        memory_tracker.acquire, est_bytes, 60.0, job.cancel_event
                    )
                    res = await scheduler.run_raw_decode(
                        load_image_with_profile,
                        p,
                        RawDecodeProfile.AI_ANALYSIS,
                        target_edge,
                        32,
                        RawQualityMode.BALANCED,
                        use_cache=True,
                        cancel_event=job.cancel_event,
                    )
                    await decoded_q.put((p, res.image, reserved, None, (time.perf_counter() - t0) * 1000.0))
                except Exception as e:
                    if reserved > 0:
                        memory_tracker.release(reserved)
                    await decoded_q.put((p, None, 0, str(e), (time.perf_counter() - t0) * 1000.0))

        async def _analyze_worker() -> None:
            while True:
                item = await decoded_q.get()
                if item is None:
                    break
                p, rgb, reserved, decode_err, decode_ms = item
                if job.cancel_event.is_set():
                    if reserved > 0:
                        memory_tracker.release(reserved)
                    del rgb
                    continue
                if decode_err is not None or rgb is None:
                    job.mark_item_failed(
                        p,
                        decode_err or "Failed to decode analysis proxy",
                        stage="decoding_raw_proxy",
                        elapsed_ms=decode_ms,
                        retry_payload=p,
                    )
                    if on_event:
                        await on_event(job.to_progress_event())
                    continue

                t1 = time.perf_counter()

                def _on_stage(stage_name: str, extra: Dict[str, Any]) -> None:
                    job.update_stage(p, stage_name)
                    if on_event:
                        ev = job.to_progress_event()
                        ev.update(extra)
                        asyncio.run_coroutine_threadsafe(on_event(ev), loop)

                try:
                    base_xmp = base_xmp_by_path.get(p) if base_xmp_by_path else None
                    rep = await scheduler.run_cpu(
                        self.auto_develop_photo,
                        p,
                        mode,
                        custom_prefs,
                        None,
                        None,
                        False,
                        scene_type=scene_type,
                        quality_mode=cfg.quality_mode,
                        deep_preset=cfg.deep_preset,
                        max_candidates=cfg.max_candidates,
                        refinement_rounds=cfg.refinement_rounds,
                        max_inference_time=cfg.max_inference_time,
                        early_stopping=cfg.early_stopping,
                        neural_scoring=cfg.neural_scoring,
                        preserve_original_if_worse=cfg.preserve_original_if_worse,
                        precomputed_ref_metrics=ref_metrics,
                        predecoded_rgb=rgb,
                        base_xmp_params=base_xmp,
                        cancel_event=job.cancel_event,
                        stage_callback=_on_stage,
                    )
                    total_ms = decode_ms + (time.perf_counter() - t1) * 1000.0
                    job.mark_item_completed(
                        p,
                        elapsed_ms=total_ms,
                        result_payload=rep,
                        extra={
                            "improvement": rep.get("improvement", 0.0),
                            "score": rep.get("optimizedScore", {}).get("total"),
                            "candidates_tested": rep.get("candidatesTested", 0),
                            "refinement_rounds": rep.get("refinementRounds", 0),
                            "inference_count": rep.get("inferenceCount", 0),
                            "stop_reason": rep.get("stopReason"),
                        },
                    )
                    # Empirical ETA only after >= 2 completed images (never fabricated!)
                    if job.completed >= 2 and job.elapsed_sec > 0:
                        avg_sec = job.elapsed_sec / float(job.completed)
                        remaining = max(0, job.total - (job.completed + job.failed))
                        job.metadata["estimated_remaining_sec"] = round(avg_sec * remaining, 1)

                    if on_event:
                        ev = job.to_progress_event()
                        ev["latest_result"] = rep
                        await on_event(ev)
                except Exception as e:
                    total_ms = decode_ms + (time.perf_counter() - t1) * 1000.0
                    job.mark_item_failed(
                        p,
                        str(e),
                        stage=job.current_stage,
                        elapsed_ms=total_ms,
                        retry_payload=p,
                    )
                    if on_event:
                        await on_event(job.to_progress_event())
                finally:
                    del rgb
                    if reserved > 0:
                        memory_tracker.release(reserved)

        dec_tasks = [asyncio.create_task(_decode_worker()) for _ in range(decode_workers)]
        ana_tasks = [asyncio.create_task(_analyze_worker()) for _ in range(analyze_workers)]

        await asyncio.gather(*dec_tasks)
        for _ in range(analyze_workers):
            await decoded_q.put(None)
        await asyncio.gather(*ana_tasks)

        job.mark_finished(cancelled=job.cancel_event.is_set())
        summary = job.to_summary(include_results=True)
        if on_event:
            await on_event(job.to_progress_event())
        return summary


neural_auto_develop = NeuralAutoDevelopEngine()
