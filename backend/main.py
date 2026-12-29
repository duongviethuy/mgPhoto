"""FastAPI local processing & AI server with Multi-Stage AI Layer Cache (0ms AI slider blending!) & standalone EXE support."""

from __future__ import annotations

import asyncio
import base64
import json
import multiprocessing
import os
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

import numpy as np
from fastapi import FastAPI, File, HTTPException, Query, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel, Field

from ai.auto_develop_engine import DEEP_AI_PRESETS, neural_auto_develop
from ai.face_analyzer import face_analyzer
from ai.model_manager import STORAGE_DIR, model_manager
from ai.model_selector import PROFILES, apply_recommendations, recommend_configuration
from ai.photo_analyzer import analyze_batch_album, analyze_single_photo
from ai.portrait_beauty import PortraitBeautySettings, apply_portrait_beauty
from ai.restore_denoise import (
    AIEnhanceSettings,
    apply_smart_sharpen,
    compute_full_denoised_layer,
    compute_full_face_restored_layer,
)
from core.batch_jobs import BatchJob, batch_job_manager
from core.cache_manager import (
    clear_all_caches,
    denoise_layer_cache,
    face_mask_cache,
    face_restore_cache,
    get_all_cache_stats,
    preset_render_cache,
)
from core.color_engine import (
    QuickAdjustments,
    apply_3d_lut_trilinear,
    apply_preset_and_adjustments,
    apply_quick_adjustments_only,
    apply_xmp_preset_only,
)
from core.icc_manager import (
    M_LIN_REC2020_TO_SRGB,
    M_LIN_SRGB_TO_REC2020,
    PROFILE_LABELS_VI,
    SUPPORTED_ASSUMED_INPUT_PROFILES,
    SUPPORTED_OUTPUT_PROFILES,
    apply_3x3,
    gamut_compress_oklab_linear_rgb,
    srgb_eotf,
    srgb_oetf,
)
from core.crop_transform import apply_crop_and_rotate
from core.local_masks import apply_local_masks
from core.exporter import (
    ExportSettings,
    PreparedWatermark,
    WatermarkConfig,
    plan_export_destinations,
    save_exported_image,
)
from core.image_io import (
    FileIdentity,
    ImageMetadata,
    RawDecodeProfile,
    RawQualityMode,
    discover_sub_albums,
    encode_rgb_float_to_jpeg,
    extract_image_metadata,
    inspect_photo_files,
    load_image_rgb_float,
    load_image_with_profile,
    load_thumbnail_jpeg,
    scan_album_folder,
)
from core.memory_manager import estimate_file_memory_bytes, memory_tracker
from core.hardware_benchmark import get_last_benchmark, run_manual_benchmark
from core.hardware_profiler import get_cached_hardware_snapshot, scan_hardware
from core.scheduler import scheduler
from core.xmp_parser import XMPPreset, parse_xmp_file, preset_from_override, scan_preset_folder

STORAGE_DIR.mkdir(parents=True, exist_ok=True)
COMBOS_FILE = STORAGE_DIR / "combos.json"
CONFIG_FILE = STORAGE_DIR / "config.json"


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    # Lightweight local scan only; no models are downloaded or initialized here.
    try:
        snapshot = await asyncio.to_thread(scan_hardware)
        saved = _load_json(CONFIG_FILE, {})
        profile = saved.get("ai_profile", "AUTO") if isinstance(saved, dict) else "AUTO"
        apply_recommendations(snapshot, profile, only_invalid=True)
    except Exception:
        pass
    yield
    batch_job_manager.cancel_all_active()
    scheduler.shutdown(wait=False)
    model_manager.unload_all_sessions()


app = FastAPI(title="mgPhoto Local Engine", version="2.0.0", lifespan=_lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Multi-stage byte-budgeted LRU caches (thread-safe, file-identity keyed)
_face_mask_cache = face_mask_cache
_denoise_layer_cache = denoise_layer_cache
_face_restore_cache = face_restore_cache
_preset_render_cache = preset_render_cache

_preset_cache: Dict[str, XMPPreset] = {}
_ws_clients: Set[WebSocket] = set()
_export_jobs_payloads: Dict[str, Tuple[BatchExportRequest, ExportSettings]] = {}
_autodevelop_jobs_payloads: Dict[str, AutoDevelopBatchRequest] = {}


async def broadcast_event(payload: Dict[str, Any]) -> None:
    dead = []
    for ws in list(_ws_clients):
        try:
            await ws.send_json(payload)
        except Exception:
            dead.append(ws)
    for ws in dead:
        _ws_clients.discard(ws)


def _load_json(path: Path, default: Any) -> Any:
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def _save_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    temporary.replace(path)


def _get_preset(preset_id: Optional[str]) -> Optional[XMPPreset]:
    if not preset_id:
        return None
    if preset_id in _preset_cache:
        return _preset_cache[preset_id]
    p = Path(preset_id)
    if p.exists() and p.suffix.lower() == ".xmp":
        parsed = parse_xmp_file(p)
        _preset_cache[parsed.id] = parsed
        return parsed
    return None


# ---------- Pydantic Models ----------


class FolderRequest(BaseModel):
    folder_path: str


class FilePathsRequest(BaseModel):
    file_paths: List[str]


class AdjustPayload(BaseModel):
    preset_amount: float = 100.0
    exposure: float = 0.0
    contrast: float = 0.0
    highlights: float = 0.0
    shadows: float = 0.0
    temp: float = 0.0
    tint: float = 0.0
    vibrance: float = 0.0
    rotate_deg: float = 0.0
    crop_x: float = 0.0
    crop_y: float = 0.0
    crop_w: float = 1.0
    crop_h: float = 1.0


class FaceBoxPayload(BaseModel):
    x: float
    y: float
    w: float
    h: float


class BeautyPayload(BaseModel):
    enabled: bool = False
    preserve_identity: bool = True
    detector_mode: str = "ensemble_sota"
    face_confidence: float = 60.0
    skin_smooth: float = 0.0
    skin_brighten: float = 0.0
    blemish_remove: float = 0.0
    dark_circle_remove: float = 0.0
    eye_teeth_brighten: float = 0.0
    lip_tint: float = 0.0
    manual_faces: List[FaceBoxPayload] = Field(default_factory=list)
    excluded_faces: List[FaceBoxPayload] = Field(default_factory=list)
    unselected_faces: List[FaceBoxPayload] = Field(default_factory=list)


class EnhancePayload(BaseModel):
    denoise: float = 0.0
    face_restore: float = 0.0
    face_restore_fidelity: float = 65.0
    preserve_identity: bool = True
    sharpen: float = 0.0


class MaskGeometryPayload(BaseModel):
    cx: float = 0.5
    cy: float = 0.5
    rx: float = 0.22
    ry: float = 0.22
    rotation: float = 0.0
    x1: float = 0.5
    y1: float = 0.15
    x2: float = 0.5
    y2: float = 0.75


class MaskAdjustmentsPayload(BaseModel):
    exposure: float = 0.0
    contrast: float = 0.0
    highlights: float = 0.0
    shadows: float = 0.0
    whites: float = 0.0
    blacks: float = 0.0
    temp: float = 0.0
    tint: float = 0.0
    hue: float = 0.0
    saturation: float = 0.0
    vibrance: float = 0.0
    color_overlay: str = "#3B82F6"
    color_overlay_amount: float = 0.0
    texture: float = 0.0
    clarity: float = 0.0
    sharpness: float = 0.0


class LocalMaskPayload(BaseModel):
    id: str = ""
    name: str = ""
    type: str = "radial"
    enabled: bool = True
    visible: bool = True
    inverted: bool = False
    opacity: float = 100.0
    feather: float = 50.0
    show_overlay: bool = False
    geometry: MaskGeometryPayload = Field(default_factory=MaskGeometryPayload)
    adjustments: MaskAdjustmentsPayload = Field(default_factory=MaskAdjustmentsPayload)


class Lut3DPayload(BaseModel):
    size: int = 0
    strength: float = 100.0
    # Base64-encoded float32 RGB array of length size * size * size * 3
    float_rgb_base64: str = ""


class RenderPreviewRequest(BaseModel):
    image_path: str
    preset_id: Optional[str] = None
    xmp_params: Optional[Dict[str, Any]] = None
    adjust: AdjustPayload = Field(default_factory=AdjustPayload)
    beauty: BeautyPayload = Field(default_factory=BeautyPayload)
    enhance: EnhancePayload = Field(default_factory=EnhancePayload)
    masks: List[LocalMaskPayload] = Field(default_factory=list)
    lut3d: Optional[Lut3DPayload] = None
    assumed_input_profile: str = "srgb"
    max_edge: int = 1400
    detect_faces: bool = False
    skip_color: bool = False  # True when WebGL2 GPU shader grades color at 120 FPS in frontend!


class ComboPayload(BaseModel):
    id: Optional[str] = None
    name: str
    preset_id: Optional[str] = None
    preset_name: Optional[str] = None
    xmp_params: Optional[Dict[str, Any]] = None
    adjust: AdjustPayload = Field(default_factory=AdjustPayload)
    beauty: BeautyPayload = Field(default_factory=BeautyPayload)
    enhance: EnhancePayload = Field(default_factory=EnhancePayload)


class WatermarkPayload(BaseModel):
    mode: str = "none"
    text: str = "mgPhoto Studio"
    font_size_pct: float = 3.0
    logo_path: Optional[str] = None
    logo_scale_pct: float = 15.0
    opacity: float = 65.0
    position: str = "bottom-right"
    margin_pct: float = 3.0


class ExportItemPayload(BaseModel):
    image_path: str
    preset_id: Optional[str] = None
    xmp_params: Optional[Dict[str, Any]] = None
    adjust: AdjustPayload = Field(default_factory=AdjustPayload)
    beauty: BeautyPayload = Field(default_factory=BeautyPayload)
    enhance: EnhancePayload = Field(default_factory=EnhancePayload)
    masks: List[LocalMaskPayload] = Field(default_factory=list)
    lut3d: Optional[Lut3DPayload] = None


class BatchExportRequest(BaseModel):
    items: List[ExportItemPayload]
    output_dir: str
    format: str = "jpg"  # "jpg" | "png" | "tiff"
    quality: int = 92
    max_long_edge: int = 0
    rename_enabled: bool = False
    rename_template: str = "Album_{001}"
    start_index: int = 1
    watermark: WatermarkPayload = Field(default_factory=WatermarkPayload)
    quality_mode: str = "maximum"  # "maximum" | "balanced"
    preserve_metadata: bool = True
    color_space: str = "srgb"  # "srgb" | "adobe_rgb" | "display_p3" | "prophoto_rgb" | "custom_icc" | "preserve"
    custom_icc_path: Optional[str] = None
    bit_depth: int = 8  # 8 | 16
    assumed_input_profile: str = "srgb"


class ConfigPayload(BaseModel):
    schema_version: int = Field(default=1, ge=1, le=1)
    preset_folder: Optional[str] = None
    last_album_folder: Optional[str] = None
    export_format: Optional[str] = Field(default=None, pattern="^(jpeg|png|tiff)$")
    export_quality: Optional[int] = Field(default=None, ge=1, le=100)
    export_quality_mode: Optional[str] = Field(default=None, pattern="^(balanced|maximum)$")
    preserve_metadata: Optional[bool] = None
    ai_profile: Optional[str] = Field(default=None, pattern="^(AUTO|QUALITY|BALANCED|PERFORMANCE)$")


class SelectModelPayload(BaseModel):
    category: str
    model_id: str


class AnalyzePhotoRequest(BaseModel):
    image_path: str
    reference_path: Optional[str] = None


class AnalyzeBatchRequest(BaseModel):
    image_paths: List[str]
    reference_path: Optional[str] = None


class AutoDevelopRequest(BaseModel):
    image_path: str
    mode: str = "auto"
    scene_type: str = "auto"
    custom_prefs: Optional[Dict[str, float]] = None
    weights: Optional[Dict[str, float]] = None
    reference_path: Optional[str] = None
    fast_batch: bool = False
    base_xmp_params: Optional[Dict[str, Any]] = None
    quality_mode: Optional[str] = None  # "quick" | "balanced" | "deep"; None follows system profile
    deep_preset: str = "general_best"
    max_candidates: Optional[int] = Field(default=None, ge=1, le=16)
    refinement_rounds: Optional[int] = Field(default=None, ge=0, le=4)
    max_inference_time: Optional[float] = Field(default=None, ge=1.0, le=120.0)
    early_stopping: bool = True
    neural_scoring: Optional[bool] = None
    preserve_original_if_worse: bool = True


class AutoDevelopBatchRequest(BaseModel):
    image_paths: List[str]
    mode: str = "auto"
    scene_type: str = "auto"
    custom_prefs: Optional[Dict[str, float]] = None
    reference_path: Optional[str] = None
    base_xmp_by_path: Optional[Dict[str, Dict[str, Any]]] = None
    quality_mode: Optional[str] = None  # None follows system profile
    deep_preset: str = "general_best"
    max_candidates: Optional[int] = Field(default=None, ge=1, le=16)
    refinement_rounds: Optional[int] = Field(default=None, ge=0, le=4)
    max_inference_time: Optional[float] = Field(default=None, ge=1.0, le=120.0)
    early_stopping: bool = True
    neural_scoring: Optional[bool] = None
    preserve_original_if_worse: bool = True
    max_concurrent_deep: int = Field(default=1, ge=1, le=4)


# ---------- Photoshop/Evoto-Style Cached Processing Pipeline ----------


def _decode_lut3d_payload(lut_p: Optional[Lut3DPayload]) -> Optional[Tuple[np.ndarray, int, float]]:
    if lut_p is None or lut_p.size < 2 or lut_p.strength <= 0.05 or not lut_p.float_rgb_base64:
        return None
    try:
        raw = base64.b64decode(lut_p.float_rgb_base64)
        arr = np.frombuffer(raw, dtype=np.float32)
        expected = int(lut_p.size) ** 3 * 3
        if arr.size < expected:
            return None
        return (arr[:expected].copy(), int(lut_p.size), float(lut_p.strength))
    except Exception:
        return None


def _extract_raw_wb_from_xmp(xmp_params: Optional[Dict[str, Any]]) -> Tuple[str, Optional[float], float]:
    if not xmp_params:
        return ("as_shot", None, 0.0)
    wb_mode = str(xmp_params.get("wb_mode", "as_shot") or "as_shot").strip().lower()
    if wb_mode == "as_shot":
        return ("as_shot", None, 0.0)
    wb_kelvin = float(xmp_params.get("wb_kelvin", 5500.0) or 5500.0)
    return (wb_mode, wb_kelvin, 0.0)


def _process_single_image(
    image_path: str,
    preset_id: Optional[str],
    adjust_p: AdjustPayload,
    beauty_p: BeautyPayload,
    enhance_p: EnhancePayload,
    xmp_params: Optional[Dict[str, Any]] = None,
    local_masks: Optional[List[LocalMaskPayload]] = None,
    lut3d: Optional[Lut3DPayload] = None,
    max_edge: int = 1400,
    detect_faces: bool = False,
    use_cache: bool = True,
    skip_color: bool = False,
    predecoded_img: Optional[np.ndarray] = None,
    predecoded_is_linear_rec2020: bool = False,
    output_linear_rec2020: bool = False,
    assumed_input_profile: str = "srgb",
    quality_mode: str = "balanced",
):
    """
    Order of operations (Canonical Wide-Gamut Linear Rec.2020 + Perceptual OKLab Pipeline):
      1. Decode RAW (16-bit sensor WB -> Linear Rec.2020) or ICC-tagged image + Crop/Rotate
      2. AI Denoise / AI Face Restore / AI Portrait Beauty / Smart Sharpen (when active)
      3. Canonical Linear Rec.2020 + OKLab XMP Preset + Per-Photo Tone/Color/Curves/PointColor/Grading
      4. Canonical Linear Rec.2020 + OKLab Non-Destructive Local Masks
      5. Trilinear 3D .cube LUT (matching WebGL2 sampler3D!)
      6. Return Linear Rec.2020 (for wide-gamut ICC export) or sRGB (for display preview)
    """
    fid = FileIdentity.from_path(image_path)
    raw_wb_mode, raw_wb_kelvin, raw_wb_tint = _extract_raw_wb_from_xmp(xmp_params)
    geom_key = (
        fid,
        max_edge,
        round(adjust_p.rotate_deg, 2),
        round(adjust_p.crop_x, 4),
        round(adjust_p.crop_y, 4),
        round(adjust_p.crop_w, 4),
        round(adjust_p.crop_h, 4),
        assumed_input_profile,
        raw_wb_mode,
        round(raw_wb_kelvin or 5500.0, 0),
    )

    if predecoded_img is not None:
        img = predecoded_img
        in_linear = predecoded_is_linear_rec2020
    else:
        prof = RawDecodeProfile.FULL_EXPORT if max_edge <= 0 else RawDecodeProfile.PREVIEW
        want_lin = output_linear_rec2020 and not skip_color
        img = load_image_rgb_float(
            fid.path,
            max_edge=max_edge,
            use_cache=use_cache,
            profile=prof,
            quality_mode=quality_mode,
            output_color_space="linear_rec2020" if want_lin else "srgb",
            assumed_input_profile=assumed_input_profile,
            raw_wb_mode=raw_wb_mode,
            raw_wb_kelvin=raw_wb_kelvin,
            raw_wb_tint=raw_wb_tint,
        )
        in_linear = want_lin

    img = apply_crop_and_rotate(
        img,
        rotate_deg=adjust_p.rotate_deg,
        crop_x=adjust_p.crop_x,
        crop_y=adjust_p.crop_y,
        crop_w=adjust_p.crop_w,
        crop_h=adjust_p.crop_h,
    )

    beauty_dict = beauty_p.model_dump(
        exclude={
            "manual_faces",
            "excluded_faces",
            "unselected_faces",
            "detector_mode",
            "face_confidence",
        }
    )
    beauty = PortraitBeautySettings(**beauty_dict)
    enhance = AIEnhanceSettings(**enhance_p.model_dump())

    det_mode = beauty_p.detector_mode or "ensemble_sota"
    det_conf = round(float(np.clip(beauty_p.face_confidence / 100.0, 0.25, 0.92)), 2)

    manual_tuples = [
        (round(b.x, 4), round(b.y, 4), round(b.w, 4), round(b.h, 4)) for b in beauty_p.manual_faces
    ]
    excluded_tuples = [
        (round(b.x, 4), round(b.y, 4), round(b.w, 4), round(b.h, 4)) for b in beauty_p.excluded_faces
    ]
    unselected_tuples = [
        (round(b.x, 4), round(b.y, 4), round(b.w, 4), round(b.h, 4)) for b in beauty_p.unselected_faces
    ]

    need_faces = (
        beauty.is_active()
        or detect_faces
        or enhance.face_restore > 0.5
        or len(manual_tuples) > 0
        or len(excluded_tuples) > 0
        or len(unselected_tuples) > 0
    )

    any_ai_stage = (
        need_faces
        or enhance.denoise > 0.5
        or enhance.face_restore > 0.5
        or enhance.sharpen > 0.5
    )
    # AI neural models (Denoise / CodeFormer / BiSeNet) expect sRGB [0..1] display-encoded input.
    # Convert Linear Rec.2020 -> sRGB only when an AI stage is active, preserving wide-gamut delta!
    wide_gamut_residual: Optional[np.ndarray] = None
    if in_linear and any_ai_stage:
        srgb_base = srgb_oetf(gamut_compress_oklab_linear_rgb(apply_3x3(img, M_LIN_REC2020_TO_SRGB)))
        reconstructed_lin = apply_3x3(srgb_eotf(srgb_base), M_LIN_SRGB_TO_REC2020)
        wide_gamut_residual = (img - reconstructed_lin).astype(np.float32)
        img = srgb_base
        in_linear = False

    base_geom_img = img
    faces = None
    masks = None

    if need_faces:
        parsing_mid = model_manager.get_active_model_id("face_parsing") or "none"
        fm_key = geom_key + (
            parsing_mid,
            det_mode,
            det_conf,
            tuple(manual_tuples),
            tuple(excluded_tuples),
            tuple(unselected_tuples),
        )
        cached_fm = _face_mask_cache.get(fm_key) if use_cache else None
        if cached_fm is not None:
            faces, masks = cached_fm
        else:
            u8 = np.clip(base_geom_img * 255.0 + 0.5, 0, 255).astype(np.uint8)
            with scheduler.gpu_slot():
                faces = face_analyzer.resolve_faces(
                    u8,
                    detector_mode=det_mode,
                    confidence=det_conf,
                    manual_boxes=manual_tuples,
                    excluded_boxes=excluded_tuples,
                    unselected_boxes=unselected_tuples,
                )
                if faces and (beauty.is_active() or use_cache):
                    masks = face_analyzer.build_face_masks(u8, faces)
            if use_cache:
                _face_mask_cache.put(fm_key, (faces, masks))

    # Stage A: AI Denoise (cached 100% layer)
    if enhance.denoise > 0.5:
        denoise_mid = model_manager.get_active_model_id("ai_denoise") or "nlm"
        den_key = geom_key + (denoise_mid,)
        den_layer = _denoise_layer_cache.get(den_key) if use_cache else None
        if den_layer is None:
            den_layer = compute_full_denoised_layer(base_geom_img)
            if use_cache:
                _denoise_layer_cache.put(den_key, den_layer)
        s = np.float32(enhance.denoise / 100.0)
        img = np.clip(img * (np.float32(1.0) - s) + den_layer * s, 0.0, 1.0)

    # Stage B: AI Face Restoration (cached 100% layer on base geometry)
    if enhance.face_restore > 0.5:
        restore_mid = model_manager.get_active_model_id("face_restore") or "fallback"
        fid_bucket = round(enhance.face_restore_fidelity / 5.0) * 5 if restore_mid == "codeformer" else 65
        res_key = geom_key + (
            restore_mid,
            fid_bucket,
            enhance.preserve_identity,
            tuple(manual_tuples),
            tuple(excluded_tuples),
            tuple(unselected_tuples),
        )
        res_delta = _face_restore_cache.get(res_key) if use_cache else None
        if res_delta is None:
            restored_full = compute_full_face_restored_layer(
                base_geom_img,
                fidelity=fid_bucket / 100.0,
                preserve_identity=enhance.preserve_identity,
                faces=faces,
            )
            res_delta = (restored_full - base_geom_img).astype(np.float32)
            if use_cache:
                _face_restore_cache.put(res_key, res_delta)
        s = np.float32(enhance.face_restore / 100.0)
        img = np.clip(img + res_delta * s, 0.0, 1.0)

    # Stage C: AI Portrait Beauty (uses cached faces & BiSeNet masks -> ~20ms!)
    if beauty.is_active() and faces:
        img, faces, masks = apply_portrait_beauty(
            img, beauty, cached_faces=faces, cached_masks=masks
        )

    # Stage D: Smart Sharpen
    if enhance.sharpen > 0.5:
        img = apply_smart_sharpen(img, enhance.sharpen / 100.0)

    # Restore wide-gamut Linear Rec.2020 representation + unclipped residual before Color Grading
    if wide_gamut_residual is not None and not in_linear:
        img = np.maximum(
            apply_3x3(srgb_eotf(img), M_LIN_SRGB_TO_REC2020) + wide_gamut_residual,
            np.float32(0.0),
        )
        in_linear = True
        del wide_gamut_residual

    # Stage E: Canonical Linear Rec.2020 + OKLab XMP Preset & Quick Adjustments
    # Skipped when skip_color=True because frontend WebGL2 GPU shader grades color at 120 FPS!
    if not skip_color:
        if not in_linear:
            img = apply_3x3(srgb_eotf(img), M_LIN_SRGB_TO_REC2020)
            in_linear = True

        preset = (
            preset_from_override(xmp_params, preset_id or "custom")
            if xmp_params is not None
            else _get_preset(preset_id)
        )
        adj = QuickAdjustments(**adjust_p.model_dump())
        preset_graded = None
        if preset is not None and adj.preset_amount > 0.01:
            if xmp_params is not None:
                preset_graded = apply_xmp_preset_only(
                    img, preset, input_is_linear_rec2020=True, output_linear_rec2020=True
                )
            else:
                ai_state_sig = (
                    geom_key,
                    "lin2020",
                    round(enhance.denoise, 1),
                    round(enhance.face_restore, 1),
                    round(enhance.face_restore_fidelity, 1),
                    enhance.preserve_identity,
                    round(enhance.sharpen, 1),
                    beauty_p.enabled,
                    beauty_p.preserve_identity,
                    round(beauty_p.skin_smooth, 1),
                    round(beauty_p.skin_brighten, 1),
                    round(beauty_p.blemish_remove, 1),
                    round(beauty_p.dark_circle_remove, 1),
                    round(beauty_p.eye_teeth_brighten, 1),
                    round(beauty_p.lip_tint, 1),
                    tuple(manual_tuples),
                    tuple(excluded_tuples),
                    tuple(unselected_tuples),
                    preset.id,
                )
                preset_graded = _preset_render_cache.get(ai_state_sig) if use_cache else None
                if preset_graded is None:
                    preset_graded = apply_xmp_preset_only(
                        img, preset, input_is_linear_rec2020=True, output_linear_rec2020=True
                    )
                    if use_cache:
                        _preset_render_cache.put(ai_state_sig, preset_graded)

        if xmp_params is not None:
            blend_only_adj = QuickAdjustments(preset_amount=adj.preset_amount)
            img = apply_quick_adjustments_only(img, preset_graded, blend_only_adj, is_linear_rec2020=True)
        else:
            img = apply_quick_adjustments_only(img, preset_graded, adj, is_linear_rec2020=True)

        # Stage F: Non-Destructive Local Masks (in Linear Rec.2020 + OKLab)
        if local_masks:
            mask_dicts = [m.model_dump() if hasattr(m, "model_dump") else dict(m) for m in local_masks]
            img = apply_local_masks(img, mask_dicts, is_linear_rec2020=True)

        # Stage G: Custom 3D .cube LUT (evaluated via trilinear interpolation matching WebGL2)
        decoded_lut = _decode_lut3d_payload(lut3d)
        if decoded_lut is not None:
            lut_arr, lut_sz, lut_str = decoded_lut
            srgb_pre = srgb_oetf(gamut_compress_oklab_linear_rgb(apply_3x3(img, M_LIN_REC2020_TO_SRGB)))
            srgb_post = apply_3d_lut_trilinear(srgb_pre, lut_arr, lut_sz, lut_str)
            img = np.maximum(apply_3x3(srgb_eotf(srgb_post), M_LIN_SRGB_TO_REC2020), np.float32(0.0))

    if in_linear and not output_linear_rec2020:
        img = srgb_oetf(gamut_compress_oklab_linear_rgb(apply_3x3(img, M_LIN_REC2020_TO_SRGB)))
    elif not in_linear and output_linear_rec2020:
        img = apply_3x3(srgb_eotf(img), M_LIN_SRGB_TO_REC2020)

    face_boxes = [
        {
            "x": f.norm_bbox[0],
            "y": f.norm_bbox[1],
            "w": f.norm_bbox[2],
            "h": f.norm_bbox[3],
            "confidence": f.confidence,
            "is_manual": f.is_manual,
            "selected": f.selected,
        }
        for f in (faces or [])
    ]
    return img, face_boxes


# ---------- Routes ----------


@app.get("/api/health")
async def health():
    return {
        "status": "ok",
        "gpu": model_manager.get_gpu_info(),
        "memory": memory_tracker.stats(),
    }


@app.get("/api/system/status")
async def api_system_status():
    return {
        "scheduler": scheduler.status(),
        "models": model_manager.get_runtime_health(),
        "jobs": batch_job_manager.list_jobs(),
    }


@app.get("/api/system/capabilities")
async def api_system_capabilities():
    """Return current hardware facts, recommendations, adaptive plan, and actual loaded providers."""
    snapshot = await asyncio.to_thread(get_cached_hardware_snapshot)
    cfg = await get_config()
    selection = recommend_configuration(snapshot, cfg.get("ai_profile", "AUTO"))
    runtime = model_manager.get_runtime_health()
    return {
        "hardware": snapshot,
        "selection": selection,
        "runtime": runtime,
        "last_benchmark": get_last_benchmark(),
        "reevaluation_recommended": bool(runtime.get("reevaluation_recommended", False)),
    }


@app.post("/api/system/hardware/scan")
async def api_hardware_scan():
    return await asyncio.to_thread(scan_hardware)


class AIProfilePayload(BaseModel):
    profile: str = Field(pattern="^(AUTO|QUALITY|BALANCED|PERFORMANCE)$")


@app.post("/api/system/ai/re-evaluate")
async def api_ai_reevaluate(req: AIProfilePayload):
    cfg = await get_config()
    cfg["ai_profile"] = req.profile
    cfg["schema_version"] = 1
    _save_json(CONFIG_FILE, cfg)
    snapshot = await asyncio.to_thread(scan_hardware)
    model_manager.clear_reevaluation_flag()
    return apply_recommendations(snapshot, req.profile, only_invalid=False)


@app.post("/api/system/ai/restore-auto")
async def api_ai_restore_auto():
    """Restore automatic hardware-driven AI profile and model configuration."""
    cfg = await get_config()
    cfg["ai_profile"] = "AUTO"
    cfg["schema_version"] = 1
    _save_json(CONFIG_FILE, cfg)
    snapshot = await asyncio.to_thread(scan_hardware)
    model_manager.clear_reevaluation_flag()
    return apply_recommendations(snapshot, "AUTO", only_invalid=False)


class BenchmarkPayload(BaseModel):
    mode: str = Field(default="quick", pattern="^(quick|comprehensive)$")
    model_id: Optional[str] = None


@app.post("/api/system/benchmark")
async def api_hardware_benchmark(req: Optional[BenchmarkPayload] = None):
    """Run explicit model smoke benchmark (quick or comprehensive) off the event loop."""
    mode = req.mode if req is not None else "quick"
    model_id = req.model_id if req is not None else None
    return await asyncio.to_thread(run_manual_benchmark, model_id, mode)


@app.post("/api/system/shutdown")
async def api_system_shutdown():
    """Graceful shutdown hook called by Electron before terminating the backend process."""
    cancelled = batch_job_manager.cancel_all_active()
    clear_all_caches()
    model_manager.unload_all_sessions()
    return {"ok": True, "cancelled_jobs": cancelled}


@app.post("/api/system/caches/clear")
async def api_clear_caches():
    clear_all_caches()
    return {"ok": True, "caches": get_all_cache_stats()}


@app.get("/api/config")
async def get_config():
    cfg = _load_json(CONFIG_FILE, {})
    if not isinstance(cfg, dict):
        cfg = {}
    defaults = {
        "schema_version": 1, "preset_folder": "", "last_album_folder": "", "recent_albums": [],
        "export_format": "jpeg", "export_quality": 92, "export_quality_mode": "maximum", "preserve_metadata": True,
        "ai_profile": "AUTO",
    }
    for key, default in defaults.items():
        if key not in cfg:
            cfg[key] = default
    if cfg.get("export_format") not in {"jpeg", "png", "tiff"}:
        cfg["export_format"] = defaults["export_format"]
    if not isinstance(cfg.get("export_quality"), int) or isinstance(cfg.get("export_quality"), bool) or not 1 <= cfg["export_quality"] <= 100:
        cfg["export_quality"] = defaults["export_quality"]
    if cfg.get("export_quality_mode") not in {"balanced", "maximum"}:
        cfg["export_quality_mode"] = defaults["export_quality_mode"]
    if not isinstance(cfg.get("preserve_metadata"), bool):
        cfg["preserve_metadata"] = defaults["preserve_metadata"]
    if cfg.get("ai_profile") not in {"AUTO", *PROFILES}:
        cfg["ai_profile"] = "AUTO"
    return cfg


@app.post("/api/config")
async def update_config(req: ConfigPayload):
    cfg = await get_config()
    cfg["schema_version"] = 1
    if req.preset_folder is not None:
        cfg["preset_folder"] = req.preset_folder
    if req.last_album_folder is not None:
        cfg["last_album_folder"] = req.last_album_folder
    if req.export_format is not None:
        cfg["export_format"] = req.export_format
    if req.export_quality is not None:
        cfg["export_quality"] = req.export_quality
    if req.export_quality_mode is not None:
        cfg["export_quality_mode"] = req.export_quality_mode
    if req.preserve_metadata is not None:
        cfg["preserve_metadata"] = req.preserve_metadata
    if req.ai_profile is not None:
        cfg["ai_profile"] = req.ai_profile
    _save_json(CONFIG_FILE, cfg)
    return cfg


@app.post("/api/album/scan")
async def api_scan_album(req: FolderRequest):
    if not os.path.isdir(req.folder_path):
        raise HTTPException(status_code=400, detail="Thư mục album không tồn tại.")
    items = await asyncio.to_thread(scan_album_folder, req.folder_path)
    sub_albums = await asyncio.to_thread(discover_sub_albums, req.folder_path)

    active_folder = str(Path(req.folder_path).resolve())
    if not items and sub_albums:
        first_sub = sub_albums[0]["path"]
        items = await asyncio.to_thread(scan_album_folder, first_sub)
        active_folder = first_sub

    cfg = _load_json(CONFIG_FILE, {"preset_folder": "", "last_album_folder": "", "recent_albums": []})
    cfg["last_album_folder"] = active_folder
    recent: List[Dict[str, Any]] = cfg.get("recent_albums", [])
    recent = [r for r in recent if r.get("path") != active_folder]
    recent.insert(0, {"name": Path(active_folder).name, "path": active_folder, "count": len(items)})
    cfg["recent_albums"] = recent[:10]
    _save_json(CONFIG_FILE, cfg)

    return {
        "folder": active_folder,
        "album_name": Path(active_folder).name,
        "count": len(items),
        "photos": items,
        "sub_albums": sub_albums,
        "recent_albums": cfg["recent_albums"],
    }


class RecentAlbumRemoveRequest(BaseModel):
    folder_path: Optional[str] = None


@app.post("/api/album/recent/remove")
async def api_remove_recent_album(req: RecentAlbumRemoveRequest):
    cfg = await get_config()
    recent: List[Dict[str, Any]] = cfg.get("recent_albums", [])
    if req.folder_path:
        norm_target = os.path.normcase(os.path.normpath(req.folder_path))
        recent = [
            r for r in recent
            if os.path.normcase(os.path.normpath(str(r.get("path", "")))) != norm_target
        ]
        if cfg.get("last_album_folder") and os.path.normcase(os.path.normpath(str(cfg["last_album_folder"]))) == norm_target:
            cfg["last_album_folder"] = recent[0]["path"] if recent else ""
    else:
        recent = []
        cfg["last_album_folder"] = ""
    cfg["recent_albums"] = recent
    _save_json(CONFIG_FILE, cfg)
    return {"recent_albums": cfg["recent_albums"]}


@app.post("/api/album/files")
async def api_add_photo_files(req: FilePathsRequest):
    items = await asyncio.to_thread(inspect_photo_files, req.file_paths)
    return {"count": len(items), "photos": items}


@app.post("/api/album/upload")
async def api_upload_photos(files: List[UploadFile] = File(...)):
    upload_dir = STORAGE_DIR / "uploads"
    upload_dir.mkdir(parents=True, exist_ok=True)
    saved_paths: List[str] = []
    for f in files:
        safe_name = Path(f.filename or f"photo_{uuid.uuid4().hex[:6]}.jpg").name
        dest = upload_dir / safe_name
        if dest.exists():
            dest = upload_dir / f"{dest.stem}_{uuid.uuid4().hex[:4]}{dest.suffix}"
        content = await f.read()
        dest.write_bytes(content)
        saved_paths.append(str(dest.resolve()))
    items = await asyncio.to_thread(inspect_photo_files, saved_paths)
    return {"count": len(items), "photos": items}


@app.get("/api/image/thumb")
async def api_thumb(path: str = Query(...), size: int = Query(240, ge=64, le=800)):
    if not os.path.exists(path):
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh.")
    data = await scheduler.run_raw_decode(load_thumbnail_jpeg, path, size, 80)
    return Response(content=data, media_type="image/jpeg", headers={"Cache-Control": "max-age=3600"})


@app.get("/api/image/info")
async def api_image_info(
    path: str = Query(...),
    assumed_input_profile: str = Query("srgb"),
):
    """Return actual source dimensions, orientation, EXIF camera/lens metadata, and ICC color profile diagnostics."""
    if not os.path.exists(path):
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh.")
    meta = await asyncio.to_thread(extract_image_metadata, path, assumed_input_profile)
    w, h = int(meta.width or 0), int(meta.height or 0)
    return {
        "width": w,
        "height": h,
        "is_raw": bool(meta.is_raw),
        "orientation": int(meta.orientation or 1),
        "megapixels": round((w * h) / 1_000_000.0, 2) if w > 0 and h > 0 else 0.0,
        "is_color_tagged": bool(meta.is_color_tagged),
        "color_profile_id": meta.color_profile_id,
        "color_profile_description": meta.color_profile_description,
        "assumed_input_profile": meta.assumed_input_profile,
        "working_color_space": meta.working_color_space,
        "source_bit_depth": int(meta.source_bit_depth or 8),
        "camera_make": meta.camera_make,
        "camera_model": meta.camera_model,
        "lens_model": meta.lens_model,
        "iso": meta.iso,
        "f_number": meta.f_number,
        "focal_length_mm": meta.focal_length_mm,
        "exposure_time_str": meta.exposure_time_str,
    }


@app.get("/api/color/profiles")
async def api_color_profiles():
    """Return supported working, assumed-input, soft-proofing, and output ICC color profiles."""
    return {
        "working_space": "linear_rec2020",
        "working_space_label": PROFILE_LABELS_VI["linear_rec2020"],
        "output_profiles": [
            {"id": pid, "label": PROFILE_LABELS_VI.get(pid, pid)} for pid in SUPPORTED_OUTPUT_PROFILES
        ],
        "assumed_input_profiles": [
            {"id": pid, "label": PROFILE_LABELS_VI.get(pid, pid)} for pid in SUPPORTED_ASSUMED_INPUT_PROFILES
        ],
    }


@app.get("/api/image/original")
async def api_original(
    path: str = Query(...),
    max_edge: int = Query(1400, ge=0, le=16384),
    quality_mode: Optional[str] = Query(default=None),
    assumed_input_profile: str = Query(default="srgb"),
    raw_wb_mode: str = Query(default="as_shot"),
    raw_wb_kelvin: Optional[float] = Query(default=None),
):
    """Serve resolution-aware, ICC-color-managed preview or full native resolution image."""
    if not os.path.exists(path):
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh.")

    def _render():
        eff_qmode = (
            quality_mode
            if quality_mode in ("fast", "balanced", "maximum")
            else ("maximum" if (max_edge == 0 or max_edge > 2400) else "balanced")
        )
        prof = RawDecodeProfile.FULL_EXPORT if max_edge == 0 else RawDecodeProfile.PREVIEW
        img = load_image_rgb_float(
            path,
            max_edge=max_edge,
            use_cache=(max_edge > 0 and max_edge <= 6144),
            profile=prof,
            quality_mode=eff_qmode,
            assumed_input_profile=assumed_input_profile,
            raw_wb_mode=raw_wb_mode,
            raw_wb_kelvin=raw_wb_kelvin,
        )
        jpg_q = 94 if (max_edge == 0 or max_edge > 2400) else 90
        return encode_rgb_float_to_jpeg(img, quality=jpg_q)

    data = await scheduler.run_raw_decode(_render)
    return Response(content=data, media_type="image/jpeg", headers={"Cache-Control": "max-age=600"})


@app.get("/api/image/tile")
async def api_image_tile(
    path: str = Query(...),
    x: float = Query(0.0, ge=0.0, le=1.0),
    y: float = Query(0.0, ge=0.0, le=1.0),
    w: float = Query(1.0, gt=0.0, le=1.0),
    h: float = Query(1.0, gt=0.0, le=1.0),
    out_w: int = Query(1024, ge=64, le=4096),
    out_h: int = Query(1024, ge=64, le=4096),
):
    """Viewport-aware high-resolution region tile endpoint for huge images (> GPU MAX_TEXTURE_SIZE)."""
    if not os.path.exists(path):
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh.")

    def _render_tile():
        import cv2 as _cv2

        full = load_image_rgb_float(
            path,
            max_edge=0,
            use_cache=False,
            profile=RawDecodeProfile.FULL_EXPORT,
            quality_mode="maximum",
        )
        fh, fw = full.shape[:2]
        x0 = max(0, min(fw - 1, int(round(x * fw))))
        y0 = max(0, min(fh - 1, int(round(y * fh))))
        x1 = max(x0 + 1, min(fw, int(round((x + w) * fw))))
        y1 = max(y0 + 1, min(fh, int(round((y + h) * fh))))
        crop = full[y0:y1, x0:x1]
        ch, cw = crop.shape[:2]
        if cw > out_w or ch > out_h:
            scale = min(out_w / float(cw), out_h / float(ch))
            crop = _cv2.resize(
                crop,
                (max(1, int(round(cw * scale))), max(1, int(round(ch * scale)))),
                interpolation=_cv2.INTER_AREA,
            )
        return encode_rgb_float_to_jpeg(crop, quality=94)

    data = await scheduler.run_raw_decode(_render_tile)
    return Response(content=data, media_type="image/jpeg", headers={"Cache-Control": "max-age=300"})


@app.post("/api/presets/scan")
async def api_scan_presets(req: FolderRequest):
    if not os.path.isdir(req.folder_path):
        raise HTTPException(status_code=400, detail="Thư mục preset không tồn tại.")
    presets = await asyncio.to_thread(scan_preset_folder, req.folder_path)
    for p in presets:
        _preset_cache[p.id] = p
    cfg = _load_json(CONFIG_FILE, {"preset_folder": "", "last_album_folder": "", "recent_albums": []})
    cfg["preset_folder"] = req.folder_path
    _save_json(CONFIG_FILE, cfg)
    return {
        "folder": req.folder_path,
        "count": len(presets),
        "presets": [p.to_summary() for p in presets],
    }


@app.get("/api/presets/preview")
async def api_preset_preview(
    image_path: str = Query(...),
    preset_id: str = Query(...),
    size: int = Query(160, ge=64, le=400),
):
    if not os.path.exists(image_path):
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh mẫu.")
    preset = _get_preset(preset_id)
    if preset is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy preset.")

    def _render():
        img = load_image_rgb_float(image_path, max_edge=size, use_cache=True)
        graded = apply_preset_and_adjustments(img, preset=preset)
        return encode_rgb_float_to_jpeg(graded, quality=78)

    data = await asyncio.to_thread(_render)
    return Response(content=data, media_type="image/jpeg", headers={"Cache-Control": "max-age=600"})


@app.post("/api/render/preview")
async def api_render_preview(req: RenderPreviewRequest):
    if not os.path.exists(req.image_path):
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh.")

    def _run():
        t0 = time.perf_counter()
        img, faces = _process_single_image(
            image_path=req.image_path,
            preset_id=req.preset_id,
            xmp_params=req.xmp_params,
            local_masks=req.masks,
            lut3d=req.lut3d,
            adjust_p=req.adjust,
            beauty_p=req.beauty,
            enhance_p=req.enhance,
            max_edge=req.max_edge,
            detect_faces=req.detect_faces,
            use_cache=True,
            skip_color=req.skip_color,
            assumed_input_profile=req.assumed_input_profile,
            quality_mode="maximum" if (req.max_edge == 0 or req.max_edge > 2400) else "balanced",
        )
        jpg = encode_rgb_float_to_jpeg(img, quality=88)
        elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)
        h, w = img.shape[:2]
        return {
            "image_base64": "data:image/jpeg;base64," + base64.b64encode(jpg).decode("ascii"),
            "faces": faces,
            "width": w,
            "height": h,
            "elapsed_ms": elapsed_ms,
        }

    return await scheduler.run_cpu(_run)


# ---------- Combo Presets ----------


@app.get("/api/combos")
async def api_list_combos():
    return {"combos": _load_json(COMBOS_FILE, [])}


@app.post("/api/combos")
async def api_save_combo(req: ComboPayload):
    combos = _load_json(COMBOS_FILE, [])
    combo = req.model_dump()
    if not combo.get("id"):
        combo["id"] = str(uuid.uuid4())
    combos = [c for c in combos if c.get("id") != combo["id"]]
    combos.insert(0, combo)
    _save_json(COMBOS_FILE, combos)
    return {"combo": combo, "combos": combos}


@app.delete("/api/combos/{combo_id}")
async def api_delete_combo(combo_id: str):
    combos = _load_json(COMBOS_FILE, [])
    combos = [c for c in combos if c.get("id") != combo_id]
    _save_json(COMBOS_FILE, combos)
    return {"combos": combos}


# ---------- AI Models Catalog ----------


@app.get("/api/ai/models")
async def api_ai_models():
    return model_manager.list_catalog()


@app.get("/api/ai/models/health")
async def api_ai_models_health():
    return model_manager.get_runtime_health()


@app.get("/api/ai/diagnostics")
async def api_ai_diagnostics():
    """Authoritative backend AI diagnostics distinguishing installed, initialized, warmed up, and actual providers."""
    return {
        "gpu": model_manager.get_gpu_info(),
        "models": model_manager.get_truthful_diagnostics(),
        "availability": neural_auto_develop.get_model_availability(),
        "health": model_manager.get_runtime_health(),
    }


@app.post("/api/ai/models/{filename}/warmup")
async def api_ai_model_warmup(filename: str):
    return await scheduler.run_gpu(model_manager.warmup_model, filename)


@app.post("/api/ai/models/select")
async def api_select_ai_model(req: SelectModelPayload):
    try:
        model_manager.set_active_model(req.category, req.model_id)
        return model_manager.list_catalog()
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/ai/models/{model_id}/download")
async def api_download_model(model_id: str):
    asyncio.create_task(model_manager.download_model(model_id, on_progress=broadcast_event))
    return {"started": True, "model_id": model_id}


@app.delete("/api/ai/models/{model_id}")
async def api_delete_model(model_id: str):
    ok = model_manager.delete_model(model_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Không tìm thấy mô hình AI.")
    return model_manager.list_catalog()


# ---------- AI Photo & Album Analysis (Auto Exposure / WB / Backlight / Color Match) ----------


@app.post("/api/ai/analyze-photo")
async def api_analyze_photo(req: AnalyzePhotoRequest):
    if not os.path.exists(req.image_path):
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh.")
    ref_stats = None
    if req.reference_path and os.path.exists(req.reference_path):
        from ai.photo_analyzer import _compute_image_stats
        ref_rgb = await asyncio.to_thread(load_image_rgb_float, req.reference_path, 480, True)
        ref_stats = await asyncio.to_thread(_compute_image_stats, ref_rgb, True)
    return await asyncio.to_thread(analyze_single_photo, req.image_path, ref_stats)


@app.post("/api/ai/analyze-batch")
async def api_analyze_batch(req: AnalyzeBatchRequest):
    if not req.image_paths:
        raise HTTPException(status_code=400, detail="Không có ảnh nào để phân tích.")
    return await asyncio.to_thread(analyze_batch_album, req.image_paths, req.reference_path)


@app.get("/api/ai/deep-presets")
async def api_deep_presets():
    return {"presets": DEEP_AI_PRESETS}


@app.post("/api/ai/auto-develop")
async def api_auto_develop(req: AutoDevelopRequest):
    if req.quality_mode is None:
        cfg = await get_config()
        snapshot = await asyncio.to_thread(get_cached_hardware_snapshot)
        req.quality_mode = recommend_configuration(snapshot, cfg.get("ai_profile", "AUTO"))["auto_develop_quality_mode"]
    if not os.path.exists(req.image_path):
        raise HTTPException(status_code=404, detail="Không tìm thấy tệp ảnh.")
    try:
        return await scheduler.run_cpu(
            neural_auto_develop.auto_develop_photo,
            req.image_path,
            req.mode,
            req.custom_prefs,
            req.weights,
            req.reference_path,
            req.fast_batch,
            scene_type=req.scene_type,
            quality_mode=req.quality_mode,
            deep_preset=req.deep_preset,
            max_candidates=req.max_candidates,
            refinement_rounds=req.refinement_rounds,
            max_inference_time=req.max_inference_time,
            early_stopping=req.early_stopping,
            neural_scoring=req.neural_scoring,
            preserve_original_if_worse=req.preserve_original_if_worse,
            base_xmp_params=req.base_xmp_params,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/ai/auto-develop-batch")
async def api_auto_develop_batch(req: AutoDevelopBatchRequest):
    if req.quality_mode is None:
        cfg = await get_config()
        snapshot = await asyncio.to_thread(get_cached_hardware_snapshot)
        req.quality_mode = recommend_configuration(snapshot, cfg.get("ai_profile", "AUTO"))["auto_develop_quality_mode"]
    if not req.image_paths:
        raise HTTPException(status_code=400, detail="Không có ảnh nào trong Album.")
    job = batch_job_manager.create_job(
        "auto_develop",
        req.image_paths,
        metadata={
            "mode": req.mode,
            "quality_mode": req.quality_mode,
            "deep_preset": req.deep_preset,
            "matched_to_reference": bool(req.reference_path),
        },
    )
    _autodevelop_jobs_payloads[job.job_id] = req
    try:
        summary = await neural_auto_develop.run_batch_job(
            job,
            req.image_paths,
            mode=req.mode,
            custom_prefs=req.custom_prefs,
            reference_path=req.reference_path,
            base_xmp_by_path=req.base_xmp_by_path,
            on_event=broadcast_event,
            scene_type=req.scene_type,
            quality_mode=req.quality_mode,
            deep_preset=req.deep_preset,
            max_candidates=req.max_candidates,
            refinement_rounds=req.refinement_rounds,
            max_inference_time=req.max_inference_time,
            early_stopping=req.early_stopping,
            neural_scoring=req.neural_scoring,
            preserve_original_if_worse=req.preserve_original_if_worse,
            max_concurrent_deep=req.max_concurrent_deep,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {
        "job_id": job.job_id,
        "count": job.completed,
        "failed_count": job.failed,
        "mode": req.mode,
        "quality_mode": req.quality_mode,
        "matched_to_reference": bool(req.reference_path),
        "results": summary.get("results", []),
        "diagnostics": summary.get("diagnostics", []),
    }


@app.post("/api/ai/auto-develop-batch/start")
async def api_start_auto_develop_batch(req: AutoDevelopBatchRequest):
    if req.quality_mode is None:
        cfg = await get_config()
        snapshot = await asyncio.to_thread(get_cached_hardware_snapshot)
        req.quality_mode = recommend_configuration(snapshot, cfg.get("ai_profile", "AUTO"))["auto_develop_quality_mode"]
    if not req.image_paths:
        raise HTTPException(status_code=400, detail="Không có ảnh nào trong Album.")
    if req.quality_mode not in ("quick", "balanced", "deep"):
        raise HTTPException(status_code=400, detail="quality_mode phải là quick, balanced hoặc deep.")
    if req.deep_preset not in DEEP_AI_PRESETS:
        raise HTTPException(status_code=400, detail=f"deep_preset không hợp lệ: {req.deep_preset}")
    active = batch_job_manager.get_active_job("auto_develop")
    if active is not None:
        raise HTTPException(status_code=409, detail="Đang có tiến trình AI Auto-Develop hàng loạt chạy.")

    job = batch_job_manager.create_job(
        "auto_develop",
        req.image_paths,
        metadata={
            "mode": req.mode,
            "quality_mode": req.quality_mode,
            "deep_preset": req.deep_preset,
            "matched_to_reference": bool(req.reference_path),
        },
    )
    _autodevelop_jobs_payloads[job.job_id] = req

    asyncio.create_task(
        neural_auto_develop.run_batch_job(
            job,
            req.image_paths,
            mode=req.mode,
            custom_prefs=req.custom_prefs,
            reference_path=req.reference_path,
            base_xmp_by_path=req.base_xmp_by_path,
            on_event=broadcast_event,
            scene_type=req.scene_type,
            quality_mode=req.quality_mode,
            deep_preset=req.deep_preset,
            max_candidates=req.max_candidates,
            refinement_rounds=req.refinement_rounds,
            max_inference_time=req.max_inference_time,
            early_stopping=req.early_stopping,
            neural_scoring=req.neural_scoring,
            preserve_original_if_worse=req.preserve_original_if_worse,
            max_concurrent_deep=req.max_concurrent_deep,
        )
    )
    return {
        "started": True,
        "job_id": job.job_id,
        "total": len(req.image_paths),
        "quality_mode": req.quality_mode,
    }


@app.get("/api/ai/auto-develop-batch/{job_id}")
async def api_get_auto_develop_job(job_id: str):
    job = batch_job_manager.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy tiến trình Auto-Develop.")
    return job.to_summary(include_results=True)


@app.post("/api/ai/auto-develop-batch/{job_id}/cancel")
async def api_cancel_auto_develop_job(job_id: str):
    ok = batch_job_manager.cancel_job(job_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Không tìm thấy tiến trình Auto-Develop.")
    return {"cancelling": True, "job_id": job_id}


@app.post("/api/ai/auto-develop-batch/{job_id}/retry")
async def api_retry_auto_develop_job(job_id: str):
    prev = batch_job_manager.get_job(job_id)
    orig_req = _autodevelop_jobs_payloads.get(job_id)
    if prev is None or orig_req is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy tiến trình để thử lại.")
    failed_paths = list(prev.failed_items)
    if not failed_paths:
        raise HTTPException(status_code=400, detail="Không có ảnh lỗi nào để thử lại.")

    retry_req = orig_req.model_copy(update={"image_paths": failed_paths})
    return await api_start_auto_develop_batch(retry_req)


# ---------- High-Throughput Bounded Producer-Consumer Batch Export ----------


async def _run_export_pipeline(
    job: BatchJob,
    items: List[ExportItemPayload],
    settings: ExportSettings,
) -> Dict[str, Any]:
    """Bounded 3-stage producer-consumer export pipeline:
      Stage 1 (Decode Pool + MemoryBudget): RAW full-res 16-bit decode + EXIF/ICC + Crop/Rotate
      Stage 2 (AI/GPU + CPU Color Pool):    AI Denoise/Restore/Beauty + XMP Preset & Adjustments
      Stage 3 (Encode/Disk Pool):           OpenCV/Pillow/TIFF16 encode + atomic replace
    """
    job.mark_started()
    await broadcast_event(job.to_progress_event())

    # Pre-resolve unique, collision-free destinations & preload watermark assets ONCE
    destinations = plan_export_destinations([it.image_path for it in items], settings)
    prepared_wm = PreparedWatermark(settings.watermark)

    raw_workers = max(1, scheduler.effective_raw_concurrency())
    proc_workers = max(1, scheduler.effective_cpu_concurrency())
    enc_workers = max(1, scheduler.effective_raw_concurrency())
    q_bound = max(2, min(4, scheduler.effective_in_flight_limit()))

    in_q: asyncio.Queue[Optional[Tuple[int, ExportItemPayload, Path]]] = asyncio.Queue()
    decoded_q: asyncio.Queue[
        Optional[Tuple[int, ExportItemPayload, Path, Optional[np.ndarray], Optional[ImageMetadata], int, float, Optional[str]]]
    ] = asyncio.Queue(maxsize=q_bound)
    rendered_q: asyncio.Queue[
        Optional[Tuple[int, ExportItemPayload, Path, Optional[np.ndarray], Optional[ImageMetadata], int, float, Optional[str]]]
    ] = asyncio.Queue(maxsize=q_bound)

    for idx, (item, dest) in enumerate(zip(items, destinations)):
        await in_q.put((idx, item, dest))
    for _ in range(raw_workers):
        await in_q.put(None)

    qmode = RawQualityMode.BALANCED if settings.quality_mode == "balanced" else RawQualityMode.MAXIMUM

    async def _decode_stage() -> None:
        while True:
            entry = await in_q.get()
            if entry is None:
                break
            idx, item, dest = entry
            if job.cancel_event.is_set():
                continue

            t0 = time.perf_counter()
            job.update_stage(item.image_path, "decoding_raw")
            await broadcast_event(job.to_progress_event())

            est_bytes = estimate_file_memory_bytes(
                item.image_path,
                profile=RawDecodeProfile.FULL_EXPORT,
                target_size=settings.max_long_edge if settings.max_long_edge > 0 else None,
                working_copies=2.0,
            )
            reserved = 0
            try:
                scheduler.check_memory_pressure()
                reserved = await scheduler.run_cpu(
                    memory_tracker.acquire, est_bytes, 60.0, job.cancel_event
                )

                def _do_decode():
                    raw_wb_mode, raw_wb_kelvin, raw_wb_tint = _extract_raw_wb_from_xmp(item.xmp_params)
                    res = load_image_with_profile(
                        item.image_path,
                        profile=RawDecodeProfile.FULL_EXPORT,
                        target_size=settings.max_long_edge if settings.max_long_edge > 0 else None,
                        output_bit_depth=32,
                        quality_mode=qmode,
                        use_cache=False,
                        extract_metadata=True,
                        cancel_event=job.cancel_event,
                        output_color_space="linear_rec2020",
                        assumed_input_profile=settings.assumed_input_profile,
                        raw_wb_mode=raw_wb_mode,
                        raw_wb_kelvin=raw_wb_kelvin,
                        raw_wb_tint=raw_wb_tint,
                    )
                    return res.image, res.metadata

                img, meta = await scheduler.run_raw_decode(_do_decode)
                await decoded_q.put(
                    (idx, item, dest, img, meta, reserved, (time.perf_counter() - t0) * 1000.0, None)
                )
            except Exception as e:
                if reserved > 0:
                    memory_tracker.release(reserved)
                await decoded_q.put(
                    (idx, item, dest, None, None, 0, (time.perf_counter() - t0) * 1000.0, str(e))
                )

    async def _process_stage() -> None:
        while True:
            entry = await decoded_q.get()
            if entry is None:
                break
            idx, item, dest, img, meta, reserved, prev_ms, err = entry
            if job.cancel_event.is_set():
                if reserved > 0:
                    memory_tracker.release(reserved)
                del img
                continue

            if err is not None or img is None:
                job.mark_item_failed(
                    item.image_path,
                    err or "RAW decode failed",
                    stage="decoding_raw",
                    elapsed_ms=prev_ms,
                    retry_payload=item,
                )
                await broadcast_event(job.to_progress_event())
                continue

            t1 = time.perf_counter()
            needs_ai = bool(
                item.beauty.enabled
                or item.enhance.denoise > 0.5
                or item.enhance.face_restore > 0.5
            )
            job.update_stage(item.image_path, "ai_and_color" if needs_ai else "color_grading")
            try:
                def _do_process():
                    processed, _ = _process_single_image(
                        image_path=item.image_path,
                        preset_id=item.preset_id,
                        xmp_params=item.xmp_params,
                        local_masks=item.masks,
                        lut3d=item.lut3d,
                        adjust_p=item.adjust,
                        beauty_p=item.beauty,
                        enhance_p=item.enhance,
                        max_edge=settings.max_long_edge if settings.max_long_edge > 0 else 0,
                        detect_faces=False,
                        use_cache=False,
                        predecoded_img=img,
                        predecoded_is_linear_rec2020=True,
                        output_linear_rec2020=True,
                        assumed_input_profile=settings.assumed_input_profile,
                        quality_mode=settings.quality_mode,
                    )
                    return processed

                processed = await scheduler.run_cpu(_do_process)
                del img
                await rendered_q.put(
                    (
                        idx,
                        item,
                        dest,
                        processed,
                        meta,
                        reserved,
                        prev_ms + (time.perf_counter() - t1) * 1000.0,
                        None,
                    )
                )
            except Exception as e:
                del img
                if reserved > 0:
                    memory_tracker.release(reserved)
                job.mark_item_failed(
                    item.image_path,
                    str(e),
                    stage="ai_and_color" if needs_ai else "color_grading",
                    elapsed_ms=prev_ms + (time.perf_counter() - t1) * 1000.0,
                    retry_payload=item,
                )
                await broadcast_event(job.to_progress_event())

    async def _encode_stage() -> None:
        while True:
            entry = await rendered_q.get()
            if entry is None:
                break
            idx, item, dest, processed, meta, reserved, prev_ms, err = entry
            try:
                if job.cancel_event.is_set() or processed is None:
                    continue
                t2 = time.perf_counter()
                job.update_stage(item.image_path, "encoding_disk")
                out_path = await scheduler.run_encode_io(
                    save_exported_image,
                    processed,
                    item.image_path,
                    idx,
                    settings,
                    dest_path=dest,
                    prepared_watermark=prepared_wm,
                    metadata=meta,
                    is_linear_rec2020=True,
                )
                total_ms = prev_ms + (time.perf_counter() - t2) * 1000.0
                job.mark_item_completed(
                    item.image_path,
                    elapsed_ms=total_ms,
                    output_path=out_path,
                )
                await broadcast_event(job.to_progress_event())
            except Exception as e:
                job.mark_item_failed(
                    item.image_path,
                    str(e),
                    stage="encoding_disk",
                    elapsed_ms=prev_ms,
                    retry_payload=item,
                )
                await broadcast_event(job.to_progress_event())
            finally:
                del processed
                if reserved > 0:
                    memory_tracker.release(reserved)

    dec_tasks = [asyncio.create_task(_decode_stage()) for _ in range(raw_workers)]
    proc_tasks = [asyncio.create_task(_process_stage()) for _ in range(proc_workers)]
    enc_tasks = [asyncio.create_task(_encode_stage()) for _ in range(enc_workers)]

    await asyncio.gather(*dec_tasks)
    for _ in range(proc_workers):
        await decoded_q.put(None)
    await asyncio.gather(*proc_tasks)
    for _ in range(enc_workers):
        await rendered_q.put(None)
    await asyncio.gather(*enc_tasks)

    job.mark_finished(cancelled=job.cancel_event.is_set())
    await broadcast_event(job.to_progress_event())
    return job.to_summary(include_results=False)


@app.post("/api/export/batch")
async def api_batch_export(req: BatchExportRequest):
    active = batch_job_manager.get_active_job("export")
    if active is not None:
        raise HTTPException(status_code=409, detail="Đang có tiến trình xuất ảnh chạy.")
    if not req.items:
        raise HTTPException(status_code=400, detail="Không có ảnh nào để xuất.")

    settings = ExportSettings(
        output_dir=req.output_dir,
        format=req.format,
        quality=req.quality,
        max_long_edge=req.max_long_edge,
        rename_enabled=req.rename_enabled,
        rename_template=req.rename_template,
        start_index=req.start_index,
        watermark=WatermarkConfig(**req.watermark.model_dump()),
        quality_mode=req.quality_mode,
        preserve_metadata=req.preserve_metadata,
        color_space=req.color_space,
        custom_icc_path=req.custom_icc_path,
        bit_depth=req.bit_depth,
        assumed_input_profile=req.assumed_input_profile,
    )

    job = batch_job_manager.create_job(
        "export",
        [it.image_path for it in req.items],
        metadata={"output_dir": req.output_dir, "format": req.format},
    )
    _export_jobs_payloads[job.job_id] = (req, settings)

    asyncio.create_task(_run_export_pipeline(job, req.items, settings))
    return {"started": True, "job_id": job.job_id, "total": len(req.items)}


@app.get("/api/export/{job_id}")
async def api_get_export_job(job_id: str):
    job = batch_job_manager.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy tiến trình xuất ảnh.")
    return job.to_summary(include_results=False)


@app.post("/api/export/{job_id}/retry")
async def api_retry_export_job(job_id: str):
    prev = batch_job_manager.get_job(job_id)
    saved = _export_jobs_payloads.get(job_id)
    if prev is None or saved is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy tiến trình xuất để thử lại.")
    failed_items: List[ExportItemPayload] = list(prev.failed_items)
    if not failed_items:
        raise HTTPException(status_code=400, detail="Không có ảnh lỗi nào để thử lại.")

    orig_req, _ = saved
    retry_req = orig_req.model_copy(update={"items": failed_items})
    return await api_batch_export(retry_req)


@app.post("/api/export/cancel")
async def api_cancel_export(job_id: Optional[str] = Query(default=None)):
    if job_id:
        batch_job_manager.cancel_job(job_id)
        return {"cancelling": True, "job_id": job_id}
    active = batch_job_manager.get_active_job("export")
    if active is not None:
        active.request_cancel()
        return {"cancelling": True, "job_id": active.job_id}
    return {"cancelling": False}


@app.websocket("/ws/events")
async def ws_events(websocket: WebSocket):
    await websocket.accept()
    _ws_clients.add(websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        _ws_clients.discard(websocket)
    except Exception:
        _ws_clients.discard(websocket)


if __name__ == "__main__":
    multiprocessing.freeze_support()
    import uvicorn

    port = int(os.environ.get("MGPHOTO_PORT", "18765"))
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="info")
