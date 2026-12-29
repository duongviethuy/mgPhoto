"""Centralized high-performance RAW & ICC-managed image decoding engine for mgPhoto.

Provides four purpose-built decoding profiles:
  - thumbnail:    Fast embedded JPEG/bitmap thumbnail extraction with EXIF orientation & ICC
                  display conversion, falling back to fast half-size RAW demosaicing.
  - preview:      Responsive editing proxy using half_size RAW decoding when suitable,
                  exact sRGB TRC (2.4, 12.92), highlight blending, and ICC -> sRGB conversion.
  - ai_analysis:  Deterministic analysis proxy with camera WB and no_auto_bright=True,
                  reusable across face detection, scene classification, and IQA scoring.
  - full_export:  High-quality 16-bit wide-gamut RAW / 16-bit RGB TIFF/PNG decoding preserving
                  highlights, camera WB / custom Kelvin WB, EXIF metadata, lens info, and
                  direct wide-gamut Linear Rec.2020 working-space output.
"""

from __future__ import annotations

import io
import math
import os
import threading
import time
from dataclasses import dataclass, field
from enum import Enum
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

import cv2
import numpy as np
from PIL import Image, ImageOps

from core.icc_manager import (
    PROFILE_LABELS_VI,
    encoded_rgb_to_srgb_display,
    encoded_rgb_to_working_linear,
    inspect_icc_profile,
    srgb_eotf,
    working_linear_to_output_space,
)

try:
    import rawpy
except ImportError:
    rawpy = None

RAW_EXTENSIONS = frozenset(
    {
        ".cr2",
        ".cr3",
        ".nef",
        ".arw",
        ".dng",
        ".raf",
        ".orf",
        ".rw2",
        ".pef",
        ".srw",
    }
)
STD_EXTENSIONS = frozenset({".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff", ".bmp"})
SUPPORTED_EXTENSIONS = RAW_EXTENSIONS | STD_EXTENSIONS

RAW_WB_PRESETS_KELVIN: Dict[str, Tuple[float, float]] = {
    "daylight": (5500.0, 0.0),
    "cloudy": (6500.0, 4.0),
    "shade": (7500.0, 6.0),
    "tungsten": (2850.0, 0.0),
    "fluorescent": (3800.0, 12.0),
    "flash": (5500.0, 2.0),
}


class RawDecodeProfile(str, Enum):
    THUMBNAIL = "thumbnail"
    PREVIEW = "preview"
    AI_ANALYSIS = "ai_analysis"
    FULL_EXPORT = "full_export"


class RawQualityMode(str, Enum):
    FAST = "fast"
    BALANCED = "balanced"
    MAXIMUM = "maximum"


class DecodeCancelledError(Exception):
    """Raised when a decode request is cancelled via its cancel_event."""


@dataclass(frozen=True)
class FileIdentity:
    """Stable file identity for cache keys to prevent stale hits when files change."""

    path: str
    size_bytes: int
    mtime_ns: int

    @classmethod
    def from_path(cls, path: str | Path) -> "FileIdentity":
        resolved = Path(path).resolve()
        st = resolved.stat()
        return cls(
            path=str(resolved),
            size_bytes=int(st.st_size),
            mtime_ns=int(st.st_mtime_ns),
        )


@dataclass
class ImageMetadata:
    """Preserved EXIF, ICC profile, color-management diagnostics, camera WB, and lens metadata."""

    width: int = 0
    height: int = 0
    orientation: int = 1
    exif_bytes: Optional[bytes] = None
    icc_profile: Optional[bytes] = None
    is_raw: bool = False
    camera_make: str = ""
    camera_model: str = ""
    lens_model: str = ""
    iso: Optional[int] = None
    focal_length_mm: Optional[float] = None
    f_number: Optional[float] = None
    exposure_time_str: str = ""
    # Color management diagnostics
    is_color_tagged: bool = False
    color_profile_id: str = "untagged"
    color_profile_description: str = "Không nhúng ICC (Giả định sRGB)"
    assumed_input_profile: str = "srgb"
    working_color_space: str = "linear_rec2020"
    source_bit_depth: int = 8
    camera_wb_multipliers: Optional[Tuple[float, float, float, float]] = None
    daylight_wb_multipliers: Optional[Tuple[float, float, float, float]] = None


@dataclass
class RawDecodeResult:
    """Structured output of decode_raw()."""

    image: np.ndarray  # RGB array: float32 ([0..1] or unbounded linear), uint16, or uint8
    width: int
    height: int
    profile: RawDecodeProfile
    quality_mode: RawQualityMode
    output_bit_depth: int
    used_embedded_thumb: bool = False
    used_half_size: bool = False
    decode_ms: float = 0.0
    memory_bytes: int = 0
    output_color_space: str = "srgb"
    metadata: ImageMetadata = field(default_factory=ImageMetadata)


def is_raw_file(path: str | Path) -> bool:
    return Path(path).suffix.lower() in RAW_EXTENSIONS


def _check_cancelled(cancel_event: Optional[threading.Event]) -> None:
    if cancel_event is not None and cancel_event.is_set():
        raise DecodeCancelledError("RAW decode request was cancelled.")


def _resize_to_target(
    img: np.ndarray,
    target_size: Optional[int | Tuple[int, int]],
    interpolation: Optional[int] = None,
) -> np.ndarray:
    """Resize preserving aspect ratio so long edge <= target_size (or fits within (w, h))."""
    if target_size is None:
        return img
    h, w = img.shape[:2]
    if isinstance(target_size, tuple):
        tw, th = target_size
        if tw <= 0 or th <= 0 or (w <= tw and h <= th):
            return img
        scale = min(tw / float(w), th / float(h))
    else:
        max_edge = int(target_size)
        longest = max(h, w)
        if max_edge <= 0 or longest <= max_edge:
            return img
        scale = max_edge / float(longest)

    new_w = max(1, int(round(w * scale)))
    new_h = max(1, int(round(h * scale)))
    if new_w == w and new_h == h:
        return img
    interp = interpolation if interpolation is not None else (
        cv2.INTER_AREA if scale < 1.0 else cv2.INTER_CUBIC
    )
    return cv2.resize(img, (new_w, new_h), interpolation=interp)


def _apply_exif_orientation_np(img: np.ndarray, flip: int) -> np.ndarray:
    """Apply LibRaw flip orientation code to a numpy HWC array when needed."""
    if flip == 3:
        return np.ascontiguousarray(np.rot90(img, 2))
    if flip == 5:
        return np.ascontiguousarray(np.rot90(img, 1))
    if flip == 6:
        return np.ascontiguousarray(np.rot90(img, 3))
    return img


def _convert_bit_depth(
    img: np.ndarray,
    output_bit_depth: int,
    allow_unbounded_float: bool = False,
) -> np.ndarray:
    """Convert an RGB numpy array (uint8, uint16, or float32) to requested bit depth."""
    if output_bit_depth == 32:
        if img.dtype == np.float32:
            if allow_unbounded_float:
                return np.ascontiguousarray(np.maximum(img, 0.0), dtype=np.float32)
            return np.ascontiguousarray(np.clip(img, 0.0, 1.0), dtype=np.float32)
        if img.dtype == np.uint16:
            return np.ascontiguousarray(img.astype(np.float32) * np.float32(1.0 / 65535.0), dtype=np.float32)
        return np.ascontiguousarray(img.astype(np.float32) * np.float32(1.0 / 255.0), dtype=np.float32)

    if output_bit_depth == 16:
        if img.dtype == np.uint16:
            return np.ascontiguousarray(img)
        if img.dtype == np.float32 or img.dtype == np.float64:
            return np.ascontiguousarray(
                np.clip(img * 65535.0 + 0.5, 0.0, 65535.0).astype(np.uint16)
            )
        return np.ascontiguousarray(img.astype(np.uint16) * np.uint16(257))

    if output_bit_depth == 8:
        if img.dtype == np.uint8:
            return np.ascontiguousarray(img)
        if img.dtype == np.uint16:
            return np.ascontiguousarray(((img.astype(np.uint32) * 255 + 32768) >> 16).astype(np.uint8))
        return np.ascontiguousarray(
            np.clip(img * 255.0 + 0.5, 0.0, 255.0).astype(np.uint8)
        )

    raise ValueError(f"Unsupported output_bit_depth: {output_bit_depth}. Expected 8, 16, or 32.")


def _populate_exif_camera_fields(pil_im: Image.Image, meta: ImageMetadata) -> None:
    """Extract camera Make, Model, Lens, ISO, Aperture, Shutter, and Focal Length from EXIF."""
    try:
        exif = pil_im.getexif()
        if not exif:
            return
        meta.orientation = int(exif.get(274, meta.orientation) or meta.orientation)
        make = str(exif.get(271, "") or "").strip()
        model = str(exif.get(272, "") or "").strip()
        if make:
            meta.camera_make = make
        if model:
            meta.camera_model = model

        # Sub-IFD 0x8769 (ExifOffset) holds LensModel (42036), ISOSpeedRatings (34855), FNumber (33437), etc.
        sub = {}
        if hasattr(exif, "get_ifd"):
            try:
                sub = exif.get_ifd(0x8769) or {}
            except Exception:
                sub = {}

        lens = str(sub.get(42036) or exif.get(42036) or "").strip()
        if lens:
            meta.lens_model = lens

        iso_val = sub.get(34855) or exif.get(34855)
        if isinstance(iso_val, (int, float)):
            meta.iso = int(iso_val)
        elif isinstance(iso_val, (tuple, list)) and iso_val:
            meta.iso = int(iso_val[0])

        fn = sub.get(33437) or exif.get(33437)
        if fn is not None:
            try:
                meta.f_number = round(float(fn), 2)
            except Exception:
                pass

        fl = sub.get(37386) or exif.get(37386)
        if fl is not None:
            try:
                meta.focal_length_mm = round(float(fl), 1)
            except Exception:
                pass

        et = sub.get(33434) or exif.get(33434)
        if et is not None:
            try:
                et_f = float(et)
                if 0 < et_f < 1.0:
                    meta.exposure_time_str = f"1/{int(round(1.0 / et_f))}s"
                elif et_f >= 1.0:
                    meta.exposure_time_str = f"{et_f:.1f}s"
            except Exception:
                pass
    except Exception:
        pass


def _populate_raw_sensor_metadata(raw: Any, meta: ImageMetadata) -> None:
    """Capture RAW sensor white balance multipliers and bit-depth metadata safely."""
    meta.is_color_tagged = True
    meta.color_profile_id = "raw_camera"
    meta.color_profile_description = "RAW Sensor (Ma trận màu máy ảnh 16-bit → Linear Rec.2020)"
    meta.source_bit_depth = 16
    try:
        cwb = getattr(raw, "camera_whitebalance", None)
        if cwb is not None and len(cwb) >= 3:
            vals = [float(x) for x in cwb[:4]]
            while len(vals) < 4:
                vals.append(vals[1])
            meta.camera_wb_multipliers = (vals[0], vals[1], vals[2], vals[3])
    except Exception:
        pass
    try:
        dwb = getattr(raw, "daylight_whitebalance", None)
        if dwb is not None and len(dwb) >= 3:
            vals = [float(x) for x in dwb[:4]]
            while len(vals) < 4:
                vals.append(vals[1])
            meta.daylight_wb_multipliers = (vals[0], vals[1], vals[2], vals[3])
    except Exception:
        pass


def _read_native_bit_depth_std(resolved: str) -> int:
    """Detect whether a TIFF or PNG file stores 16-bit per channel samples."""
    ext = Path(resolved).suffix.lower()
    if ext not in (".tif", ".tiff", ".png"):
        return 8
    try:
        arr = cv2.imread(resolved, cv2.IMREAD_UNCHANGED)
        if arr is not None and arr.dtype == np.uint16:
            return 16
    except Exception:
        pass
    return 8


def extract_image_metadata(
    path: str | Path,
    assumed_input_profile: str = "srgb",
) -> ImageMetadata:
    """Extract EXIF, embedded ICC profile classification, camera/lens metadata, and dimensions."""
    resolved = str(Path(path).resolve())
    meta = ImageMetadata(is_raw=is_raw_file(resolved), assumed_input_profile=assumed_input_profile)

    if meta.is_raw:
        if rawpy is not None:
            try:
                with rawpy.imread(resolved) as raw:
                    sizes = raw.sizes
                    flip = int(getattr(sizes, "flip", 0) or 0)
                    raw_w = int(getattr(sizes, "width", 0) or 0)
                    raw_h = int(getattr(sizes, "height", 0) or 0)
                    if flip in (5, 6):
                        meta.width, meta.height = raw_h, raw_w
                    else:
                        meta.width, meta.height = raw_w, raw_h
                    meta.orientation = flip
                    _populate_raw_sensor_metadata(raw, meta)

                    try:
                        thumb = raw.extract_thumb()
                        if thumb.format == rawpy.ThumbFormat.JPEG and thumb.data:
                            with Image.open(io.BytesIO(thumb.data)) as im:
                                exif_bytes = im.info.get("exif")
                                icc = im.info.get("icc_profile")
                                if exif_bytes:
                                    meta.exif_bytes = exif_bytes
                                if icc:
                                    meta.icc_profile = icc
                                _populate_exif_camera_fields(im, meta)
                    except Exception:
                        pass
            except Exception:
                pass

        if meta.exif_bytes is None:
            try:
                with Image.open(resolved) as pil_im:
                    meta.exif_bytes = pil_im.info.get("exif")
                    if meta.icc_profile is None:
                        meta.icc_profile = pil_im.info.get("icc_profile")
                    _populate_exif_camera_fields(pil_im, meta)
            except Exception:
                pass
        return meta

    # Standard image (JPEG, PNG, TIFF, WebP, BMP)
    try:
        with Image.open(resolved) as pil_im:
            meta.width, meta.height = pil_im.size
            meta.exif_bytes = pil_im.info.get("exif")
            meta.icc_profile = pil_im.info.get("icc_profile")
            _populate_exif_camera_fields(pil_im, meta)
            if meta.orientation in (5, 6, 7, 8):
                meta.width, meta.height = meta.height, meta.width
            icc_info = inspect_icc_profile(meta.icc_profile, assumed_input_profile=assumed_input_profile)
            meta.is_color_tagged = icc_info.is_tagged
            meta.color_profile_id = icc_info.profile_id
            meta.color_profile_description = icc_info.description
            meta.assumed_input_profile = icc_info.assumed_profile_id
        meta.source_bit_depth = _read_native_bit_depth_std(resolved)
    except Exception:
        pass
    return meta


def _extract_raw_embedded_thumb_rgb(
    raw: Any,
    target_size: Optional[int | Tuple[int, int]],
    flip: int,
) -> Tuple[Optional[np.ndarray], Optional[bytes], Optional[bytes]]:
    """Extract embedded thumbnail from an already-opened rawpy object, converting embedded ICC to sRGB."""
    try:
        thumb = raw.extract_thumb()
    except Exception:
        return None, None, None

    if thumb.format == rawpy.ThumbFormat.JPEG and thumb.data:
        try:
            with Image.open(io.BytesIO(thumb.data)) as im:
                exif_bytes = im.info.get("exif")
                icc_profile = im.info.get("icc_profile")
                if im.width < 32 or im.height < 32:
                    return None, exif_bytes, icc_profile
                has_exif_orient = False
                try:
                    ex = im.getexif()
                    if ex and ex.get(274, 1) not in (None, 1):
                        has_exif_orient = True
                except Exception:
                    pass
                im = ImageOps.exif_transpose(im)
                if im.mode != "RGB":
                    im = im.convert("RGB")
                if target_size is not None:
                    if isinstance(target_size, tuple):
                        im.thumbnail(target_size, Image.Resampling.LANCZOS)
                    elif target_size > 0 and max(im.size) > target_size:
                        im.thumbnail((target_size, target_size), Image.Resampling.LANCZOS)
                arr = np.asarray(im, dtype=np.uint8)
                if not has_exif_orient and flip in (3, 5, 6):
                    sizes = raw.sizes
                    expected_portrait = (
                        sizes.height > sizes.width if flip in (0, 3) else sizes.width > sizes.height
                    )
                    thumb_portrait = arr.shape[0] > arr.shape[1]
                    if expected_portrait != thumb_portrait and flip in (5, 6):
                        arr = _apply_exif_orientation_np(arr, flip)
                # Convert Adobe RGB embedded RAW thumbnails to sRGB so filmstrip thumbnails match editor!
                if icc_profile:
                    info = inspect_icc_profile(icc_profile)
                    if info.valid_icc and info.profile_id != "srgb":
                        f32 = arr.astype(np.float32) * np.float32(1.0 / 255.0)
                        srgb_f32, _ = encoded_rgb_to_srgb_display(f32, icc_bytes=icc_profile)
                        arr = np.clip(srgb_f32 * 255.0 + 0.5, 0.0, 255.0).astype(np.uint8)
                return np.ascontiguousarray(arr), exif_bytes, icc_profile
        except Exception:
            return None, None, None

    if thumb.format == rawpy.ThumbFormat.BITMAP and getattr(thumb, "data", None) is not None:
        try:
            arr = np.asarray(thumb.data)
            if arr.ndim == 2:
                arr = np.stack([arr, arr, arr], axis=-1)
            if arr.ndim == 3 and arr.shape[2] >= 3 and arr.shape[0] >= 32 and arr.shape[1] >= 32:
                arr = arr[..., :3].astype(np.uint8, copy=False)
                if flip in (3, 5, 6):
                    arr = _apply_exif_orientation_np(arr, flip)
                arr = _resize_to_target(arr, target_size)
                return np.ascontiguousarray(arr), None, None
        except Exception:
            return None, None, None

    return None, None, None


def _should_use_half_size_for_export(
    sensor_w: int,
    sensor_h: int,
    target_size: Optional[int | Tuple[int, int]],
    quality_mode: RawQualityMode,
) -> bool:
    if quality_mode == RawQualityMode.MAXIMUM:
        return False
    if target_size is None:
        return False
    req_edge = max(target_size[0], target_size[1]) if isinstance(target_size, tuple) else int(target_size)
    if req_edge <= 0:
        return False
    sensor_long = max(sensor_w, sensor_h)
    if sensor_long <= 0:
        return False
    half_long = sensor_long // 2
    if quality_mode == RawQualityMode.BALANCED:
        return half_long >= int(req_edge * 1.25)
    return half_long >= req_edge


def compute_raw_user_wb_multipliers(
    raw: Any,
    kelvin: float,
    tint: float = 0.0,
) -> Tuple[float, float, float, float]:
    """Compute sensor-space [R, G1, B, G2] RAW white balance multipliers for a target
    correlated color temperature (2000..50000 K) and green/magenta tint (-150..+150)
    anchored to the camera's calibrated `daylight_whitebalance` (5500 K reference).
    """
    base = [2.0, 1.0, 1.5, 1.0]
    try:
        dwb = getattr(raw, "daylight_whitebalance", None)
        if dwb is not None and len(dwb) >= 3 and float(dwb[0]) > 0.05 and float(dwb[2]) > 0.05:
            base = [float(dwb[0]), float(dwb[1] or 1.0), float(dwb[2]), float(dwb[3] if len(dwb) > 3 and dwb[3] else dwb[1] or 1.0)]
    except Exception:
        pass

    k = float(np.clip(kelvin, 2000.0, 50000.0))
    # Mired delta relative to 5500 K daylight calibration
    dmired = (1_000_000.0 / 5500.0) - (1_000_000.0 / k)  # positive when k > 5500 (warmer -> boost R, cut B)
    # Smooth exponential gain ratio in sensor space (~0.0038 per mired matches Planckian R/B slope)
    r_factor = math.exp(dmired * 0.0038)
    b_factor = math.exp(-dmired * 0.0038)
    g_factor = math.exp(-float(np.clip(tint, -150.0, 150.0)) * 0.0022)

    r_m = base[0] * r_factor
    g1_m = base[1] * g_factor
    b_m = base[2] * b_factor
    g2_m = base[3] * g_factor
    norm = max(min(r_m, g1_m, b_m, g2_m), 1e-4)
    return (r_m / norm, g1_m / norm, b_m / norm, g2_m / norm)


def _build_rawpy_params(
    profile: RawDecodeProfile,
    quality_mode: RawQualityMode,
    use_half_size: bool,
    output_bps: int,
    no_auto_bright: bool = True,
    *,
    raw_obj: Any = None,
    raw_wb_mode: str = "as_shot",
    raw_wb_kelvin: Optional[float] = None,
    raw_wb_tint: float = 0.0,
    highlight_mode: str = "blend",
    wide_gamut_rec2020: bool = False,
) -> Dict[str, Any]:
    """Construct RAW postprocess parameters using exact IEC 61966-2-1 TRC (2.4, 12.92),
    configurable camera/custom sensor WB, highlight blending, and wide-gamut Rec.2020 output.
    """
    wb = (raw_wb_mode or "as_shot").strip().lower()
    params: Dict[str, Any] = {
        "use_camera_wb": True,
        "no_auto_bright": no_auto_bright,
        "output_bps": output_bps,
        "half_size": use_half_size,
        # Exact sRGB TRC (power 2.4, toe slope 12.92) instead of LibRaw default BT.709 (2.222, 4.5)!
        "gamm": (2.4, 12.92),
    }

    # White balance selection
    if wb == "auto":
        params["use_camera_wb"] = False
        params["use_auto_wb"] = True
    elif wb in RAW_WB_PRESETS_KELVIN:
        preset_k, preset_tint = RAW_WB_PRESETS_KELVIN[wb]
        params["use_camera_wb"] = False
        params["use_auto_wb"] = False
        params["user_mul"] = list(compute_raw_user_wb_multipliers(raw_obj, preset_k, preset_tint + raw_wb_tint))
    elif wb == "custom" and raw_wb_kelvin is not None:
        params["use_camera_wb"] = False
        params["use_auto_wb"] = False
        params["user_mul"] = list(compute_raw_user_wb_multipliers(raw_obj, raw_wb_kelvin, raw_wb_tint))

    # Output primaries: wide-gamut Rec.2020 for linear working pipeline, sRGB for direct display
    if wide_gamut_rec2020 and hasattr(rawpy.ColorSpace, "Rec2020"):
        params["output_color"] = rawpy.ColorSpace.Rec2020
    else:
        params["output_color"] = rawpy.ColorSpace.sRGB

    # Highlight preservation: Blend unclipped channels smoothly on previews & exports
    if hasattr(rawpy, "HighlightMode") and profile in (RawDecodeProfile.PREVIEW, RawDecodeProfile.FULL_EXPORT):
        hm = (highlight_mode or "blend").strip().lower()
        if hm == "reconstruct" and hasattr(rawpy.HighlightMode, "ReconstructDefault"):
            params["highlight"] = rawpy.HighlightMode.ReconstructDefault
        elif hm == "blend" and hasattr(rawpy.HighlightMode, "Blend"):
            params["highlight"] = rawpy.HighlightMode.Blend
        elif hm == "clip" and hasattr(rawpy.HighlightMode, "Clip"):
            params["highlight"] = rawpy.HighlightMode.Clip

    if profile == RawDecodeProfile.FULL_EXPORT:
        if quality_mode == RawQualityMode.MAXIMUM:
            if hasattr(rawpy, "DemosaicAlgorithm"):
                params["demosaic_algorithm"] = rawpy.DemosaicAlgorithm.AHD
        elif quality_mode == RawQualityMode.FAST:
            if hasattr(rawpy, "DemosaicAlgorithm"):
                params["demosaic_algorithm"] = rawpy.DemosaicAlgorithm.LINEAR
    elif profile == RawDecodeProfile.THUMBNAIL:
        if hasattr(rawpy, "DemosaicAlgorithm"):
            params["demosaic_algorithm"] = rawpy.DemosaicAlgorithm.LINEAR

    return params


def decode_raw(
    path: str | Path,
    profile: RawDecodeProfile | str = RawDecodeProfile.PREVIEW,
    target_size: Optional[int | Tuple[int, int]] = None,
    output_bit_depth: int = 32,
    quality_mode: RawQualityMode | str = RawQualityMode.BALANCED,
    *,
    no_auto_bright: bool = True,
    extract_metadata: bool = False,
    cancel_event: Optional[threading.Event] = None,
    output_color_space: str = "srgb",  # "srgb" | "linear_rec2020"
    assumed_input_profile: str = "srgb",
    raw_wb_mode: str = "as_shot",
    raw_wb_kelvin: Optional[float] = None,
    raw_wb_tint: float = 0.0,
    highlight_mode: str = "blend",
) -> RawDecodeResult:
    """Centralized RAW and ICC-managed standard image decoding API."""
    t0 = time.perf_counter()
    _check_cancelled(cancel_event)

    prof = RawDecodeProfile(profile) if isinstance(profile, str) else profile
    qmode = RawQualityMode(quality_mode) if isinstance(quality_mode, str) else quality_mode
    out_cs = (output_color_space or "srgb").strip().lower()
    want_linear_rec2020 = out_cs == "linear_rec2020" and output_bit_depth == 32
    resolved = str(Path(path).resolve())

    if not os.path.isfile(resolved):
        raise FileNotFoundError(f"Image file not found: {resolved}")

    want_meta = extract_metadata or (prof == RawDecodeProfile.FULL_EXPORT)
    raw_file = is_raw_file(resolved)
    meta = ImageMetadata(
        is_raw=raw_file,
        assumed_input_profile=assumed_input_profile,
        working_color_space="linear_rec2020" if want_linear_rec2020 else "srgb",
    )
    used_embedded = False
    used_half = False

    eff_target = target_size
    if eff_target is None:
        if prof == RawDecodeProfile.THUMBNAIL:
            eff_target = 320
        elif prof == RawDecodeProfile.PREVIEW:
            eff_target = 1400
        elif prof == RawDecodeProfile.AI_ANALYSIS:
            eff_target = 480

    if raw_file:
        if rawpy is None:
            raise RuntimeError("Thư viện rawpy chưa được cài đặt để đọc ảnh RAW.")

        _check_cancelled(cancel_event)
        with rawpy.imread(resolved) as raw:
            sizes = raw.sizes
            flip = int(getattr(sizes, "flip", 0) or 0)
            sensor_w = int(getattr(sizes, "width", 0) or 0)
            sensor_h = int(getattr(sizes, "height", 0) or 0)
            meta.orientation = flip
            meta.width, meta.height = (sensor_h, sensor_w) if flip in (5, 6) else (sensor_w, sensor_h)
            _populate_raw_sensor_metadata(raw, meta)

            if prof == RawDecodeProfile.THUMBNAIL:
                thumb_rgb, exif_b, icc_b = _extract_raw_embedded_thumb_rgb(raw, eff_target, flip)
                if exif_b:
                    meta.exif_bytes = exif_b
                if icc_b:
                    meta.icc_profile = icc_b
                if thumb_rgb is not None:
                    used_embedded = True
                    arr = _convert_bit_depth(thumb_rgb, output_bit_depth)
                else:
                    _check_cancelled(cancel_event)
                    used_half = True
                    pp = _build_rawpy_params(prof, RawQualityMode.FAST, True, 8, no_auto_bright=no_auto_bright)
                    rgb8 = raw.postprocess(**pp)
                    rgb8 = _resize_to_target(rgb8, eff_target)
                    arr = _convert_bit_depth(rgb8, output_bit_depth)

            elif prof == RawDecodeProfile.PREVIEW:
                _check_cancelled(cancel_event)
                req_edge = max(eff_target) if isinstance(eff_target, tuple) else int(eff_target or 0)
                sensor_long = max(sensor_w, sensor_h)
                used_half = (
                    qmode != RawQualityMode.MAXIMUM
                    and req_edge > 0
                    and (sensor_long == 0 or (sensor_long // 2) >= int(req_edge * 0.85))
                )
                pp_bps = 8 if (output_bit_depth == 8 and qmode == RawQualityMode.FAST) else 16
                pp = _build_rawpy_params(
                    prof,
                    qmode,
                    used_half,
                    pp_bps,
                    no_auto_bright=no_auto_bright,
                    raw_obj=raw,
                    raw_wb_mode=raw_wb_mode,
                    raw_wb_kelvin=raw_wb_kelvin,
                    raw_wb_tint=raw_wb_tint,
                    highlight_mode=highlight_mode,
                    wide_gamut_rec2020=want_linear_rec2020,
                )
                decoded = raw.postprocess(**pp)
                _check_cancelled(cancel_event)
                decoded = _resize_to_target(decoded, eff_target)
                arr = _convert_bit_depth(decoded, output_bit_depth)
                if want_linear_rec2020:
                    arr = srgb_eotf(arr)

            elif prof == RawDecodeProfile.AI_ANALYSIS:
                _check_cancelled(cancel_event)
                used_half = True
                pp = _build_rawpy_params(
                    prof, RawQualityMode.BALANCED, True, 16, no_auto_bright=True
                )
                decoded = raw.postprocess(**pp)
                _check_cancelled(cancel_event)
                decoded = _resize_to_target(decoded, eff_target)
                arr = _convert_bit_depth(decoded, output_bit_depth)
                if want_linear_rec2020:
                    arr = srgb_eotf(arr)

            elif prof == RawDecodeProfile.FULL_EXPORT:
                _check_cancelled(cancel_event)
                if want_meta:
                    try:
                        thumb = raw.extract_thumb()
                        if thumb.format == rawpy.ThumbFormat.JPEG and thumb.data:
                            with Image.open(io.BytesIO(thumb.data)) as tim:
                                meta.exif_bytes = tim.info.get("exif")
                                meta.icc_profile = tim.info.get("icc_profile")
                                _populate_exif_camera_fields(tim, meta)
                    except Exception:
                        pass

                used_half = _should_use_half_size_for_export(sensor_w, sensor_h, eff_target, qmode)
                pp = _build_rawpy_params(
                    prof,
                    qmode,
                    used_half,
                    16,
                    no_auto_bright=no_auto_bright,
                    raw_obj=raw,
                    raw_wb_mode=raw_wb_mode,
                    raw_wb_kelvin=raw_wb_kelvin,
                    raw_wb_tint=raw_wb_tint,
                    highlight_mode=highlight_mode,
                    wide_gamut_rec2020=want_linear_rec2020,
                )
                decoded = raw.postprocess(**pp)
                _check_cancelled(cancel_event)
                if eff_target is not None:
                    decoded = _resize_to_target(decoded, eff_target, interpolation=cv2.INTER_AREA)
                arr = _convert_bit_depth(decoded, output_bit_depth)
                if want_linear_rec2020:
                    arr = srgb_eotf(arr)
            else:
                raise ValueError(f"Unknown RAW decode profile: {prof}")

        if want_meta and meta.exif_bytes is None:
            try:
                with Image.open(resolved) as pil_im:
                    meta.exif_bytes = pil_im.info.get("exif")
                    if meta.icc_profile is None:
                        meta.icc_profile = pil_im.info.get("icc_profile")
                    _populate_exif_camera_fields(pil_im, meta)
            except Exception:
                pass
    else:
        # Standard image path (JPEG / PNG / TIFF / WebP / BMP) with full ICC Color Management
        _check_cancelled(cancel_event)
        icc_bytes: Optional[bytes] = None
        ext_low = Path(resolved).suffix.lower()

        with Image.open(resolved) as pil_img:
            icc_bytes = pil_img.info.get("icc_profile")
            icc_info = inspect_icc_profile(icc_bytes, assumed_input_profile=assumed_input_profile)
            meta.icc_profile = icc_bytes
            meta.is_color_tagged = icc_info.is_tagged
            meta.color_profile_id = icc_info.profile_id
            meta.color_profile_description = icc_info.description
            meta.assumed_input_profile = icc_info.assumed_profile_id

            if want_meta:
                meta.exif_bytes = pil_img.info.get("exif")
                _populate_exif_camera_fields(pil_img, meta)

            # Check if file is a true 16-bit RGB/Grayscale TIFF or PNG when 16/32-bit precision is requested
            arr_native_16: Optional[np.ndarray] = None
            if (
                output_bit_depth in (16, 32)
                and prof in (RawDecodeProfile.PREVIEW, RawDecodeProfile.FULL_EXPORT)
                and ext_low in (".tif", ".tiff", ".png")
            ):
                try:
                    cv_raw = cv2.imread(resolved, cv2.IMREAD_UNCHANGED)
                    if cv_raw is not None and cv_raw.dtype == np.uint16:
                        meta.source_bit_depth = 16
                        if cv_raw.ndim == 2:
                            arr_native_16 = np.stack([cv_raw, cv_raw, cv_raw], axis=-1)
                        elif cv_raw.ndim == 3 and cv_raw.shape[2] >= 3:
                            arr_native_16 = cv2.cvtColor(cv_raw[..., :3], cv2.COLOR_BGR2RGB)
                except Exception:
                    arr_native_16 = None

            if arr_native_16 is not None:
                arr_rgb: np.ndarray = arr_native_16
                meta.width, meta.height = arr_rgb.shape[1], arr_rgb.shape[0]
                if eff_target is not None:
                    arr_rgb = _resize_to_target(arr_rgb, eff_target)
            else:
                if (
                    prof in (RawDecodeProfile.THUMBNAIL, RawDecodeProfile.AI_ANALYSIS)
                    and pil_img.format == "JPEG"
                    and eff_target is not None
                ):
                    tw = eff_target[0] if isinstance(eff_target, tuple) else int(eff_target)
                    th = eff_target[1] if isinstance(eff_target, tuple) else int(eff_target)
                    if tw > 0 and th > 0:
                        try:
                            pil_img.draft("RGB", (tw * 2, th * 2))
                        except Exception:
                            pass

                pil_img = ImageOps.exif_transpose(pil_img)
                _check_cancelled(cancel_event)

                if pil_img.mode in ("I;16", "I;16B", "I;16L") and output_bit_depth in (16, 32):
                    meta.source_bit_depth = 16
                    arr16 = np.asarray(pil_img, dtype=np.uint16)
                    arr_rgb = np.stack([arr16, arr16, arr16], axis=-1)
                else:
                    if pil_img.mode != "RGB":
                        pil_img = pil_img.convert("RGB")
                    if prof == RawDecodeProfile.THUMBNAIL and eff_target is not None:
                        box = eff_target if isinstance(eff_target, tuple) else (int(eff_target), int(eff_target))
                        pil_img.thumbnail(box, Image.Resampling.LANCZOS)
                    arr_rgb = np.asarray(pil_img, dtype=np.uint8)

                meta.width, meta.height = arr_rgb.shape[1], arr_rgb.shape[0]
                if eff_target is not None and prof != RawDecodeProfile.THUMBNAIL:
                    arr_rgb = _resize_to_target(arr_rgb, eff_target)

            # Apply ICC input color management!
            eff_input_id = icc_info.profile_id if icc_info.valid_icc else icc_info.assumed_profile_id
            if want_linear_rec2020:
                f32_enc = _convert_bit_depth(arr_rgb, 32)
                arr, _ = encoded_rgb_to_working_linear(
                    f32_enc,
                    icc_bytes=icc_bytes,
                    assumed_input_profile=assumed_input_profile,
                )
            elif eff_input_id != "srgb":
                # Convert non-sRGB input (Adobe RGB, Display P3, ProPhoto RGB, Custom ICC) to sRGB
                f32_enc = _convert_bit_depth(arr_rgb, 32)
                srgb_f32, _ = encoded_rgb_to_srgb_display(
                    f32_enc,
                    icc_bytes=icc_bytes,
                    assumed_input_profile=assumed_input_profile,
                )
                arr = _convert_bit_depth(srgb_f32, output_bit_depth)
            else:
                arr = _convert_bit_depth(arr_rgb, output_bit_depth)

    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    h, w = arr.shape[:2]
    return RawDecodeResult(
        image=arr,
        width=w,
        height=h,
        profile=prof,
        quality_mode=qmode,
        output_bit_depth=output_bit_depth,
        used_embedded_thumb=used_embedded,
        used_half_size=used_half,
        decode_ms=round(elapsed_ms, 2),
        memory_bytes=int(arr.nbytes),
        output_color_space="linear_rec2020" if want_linear_rec2020 else "srgb",
        metadata=meta,
    )
