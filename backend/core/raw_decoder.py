"""Centralized high-performance RAW & image decoding engine for mgPhoto.

Provides four purpose-built decoding profiles:
  - thumbnail:    Fast embedded JPEG/bitmap thumbnail extraction with EXIF orientation,
                  falling back to fast half-size RAW demosaicing when missing/invalid.
  - preview:      Responsive editing proxy using half_size RAW decoding when suitable,
                  resized to the requested viewport dimensions, with cancellation support.
  - ai_analysis:  Deterministic analysis proxy with camera WB and no_auto_bright=True,
                  reusable across face detection, scene classification, and IQA scoring.
  - full_export:  High-quality 16-bit RAW decoding preserving highlights, color science,
                  EXIF metadata, and ICC profiles. Supports 'balanced' and 'maximum' modes.
"""

from __future__ import annotations

import io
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
    """Preserved EXIF, ICC profile, orientation, and sensor dimensions."""

    width: int = 0
    height: int = 0
    orientation: int = 1
    exif_bytes: Optional[bytes] = None
    icc_profile: Optional[bytes] = None
    is_raw: bool = False
    camera_make: str = ""
    camera_model: str = ""


@dataclass
class RawDecodeResult:
    """Structured output of decode_raw()."""

    image: np.ndarray  # RGB array: float32 [0..1], uint16 [0..65535], or uint8 [0..255]
    width: int
    height: int
    profile: RawDecodeProfile
    quality_mode: RawQualityMode
    output_bit_depth: int
    used_embedded_thumb: bool = False
    used_half_size: bool = False
    decode_ms: float = 0.0
    memory_bytes: int = 0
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
    # LibRaw flip values: 0 = none, 3 = 180 deg, 5 = 90 CCW, 6 = 90 CW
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
) -> np.ndarray:
    """Convert an RGB numpy array (uint8, uint16, or float32 [0..1]) to requested bit depth."""
    if output_bit_depth == 32:
        if img.dtype == np.float32:
            return np.ascontiguousarray(np.clip(img, 0.0, 1.0), dtype=np.float32)
        if img.dtype == np.uint16:
            return np.ascontiguousarray(img.astype(np.float32) * (1.0 / 65535.0), dtype=np.float32)
        return np.ascontiguousarray(img.astype(np.float32) * (1.0 / 255.0), dtype=np.float32)

    if output_bit_depth == 16:
        if img.dtype == np.uint16:
            return np.ascontiguousarray(img)
        if img.dtype == np.float32 or img.dtype == np.float64:
            return np.ascontiguousarray(
                np.clip(img * 65535.0 + 0.5, 0.0, 65535.0).astype(np.uint16)
            )
        # uint8 -> uint16 exact scaling (x * 257)
        return np.ascontiguousarray(img.astype(np.uint16) * np.uint16(257))

    if output_bit_depth == 8:
        if img.dtype == np.uint8:
            return np.ascontiguousarray(img)
        if img.dtype == np.uint16:
            return np.ascontiguousarray((img >> 8).astype(np.uint8))
        return np.ascontiguousarray(
            np.clip(img * 255.0 + 0.5, 0.0, 255.0).astype(np.uint8)
        )

    raise ValueError(f"Unsupported output_bit_depth: {output_bit_depth}. Expected 8, 16, or 32.")


def extract_image_metadata(path: str | Path) -> ImageMetadata:
    """Extract EXIF bytes, ICC profile, and dimensions without full RAW demosaicing."""
    resolved = str(Path(path).resolve())
    meta = ImageMetadata(is_raw=is_raw_file(resolved))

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

                    # Try extracting EXIF & ICC from embedded JPEG preview (fast, zero demosaic)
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
                                try:
                                    exif = im.getexif()
                                    if exif:
                                        meta.camera_make = str(exif.get(271, "") or "").strip()
                                        meta.camera_model = str(exif.get(272, "") or "").strip()
                                except Exception:
                                    pass
                    except Exception:
                        pass
            except Exception:
                pass

        # Fallback: try reading TIFF/DNG EXIF header directly with Pillow if missing
        if meta.exif_bytes is None:
            try:
                with Image.open(resolved) as pil_im:
                    meta.exif_bytes = pil_im.info.get("exif")
                    if meta.icc_profile is None:
                        meta.icc_profile = pil_im.info.get("icc_profile")
            except Exception:
                pass
        return meta

    # Standard image (JPEG, PNG, TIFF, WebP, BMP)
    try:
        with Image.open(resolved) as pil_im:
            meta.width, meta.height = pil_im.size
            meta.exif_bytes = pil_im.info.get("exif")
            meta.icc_profile = pil_im.info.get("icc_profile")
            try:
                exif = pil_im.getexif()
                if exif:
                    meta.orientation = int(exif.get(274, 1) or 1)
                    meta.camera_make = str(exif.get(271, "") or "").strip()
                    meta.camera_model = str(exif.get(272, "") or "").strip()
            except Exception:
                pass
    except Exception:
        pass
    return meta


def _extract_raw_embedded_thumb_rgb(
    raw: Any,
    target_size: Optional[int | Tuple[int, int]],
    flip: int,
) -> Tuple[Optional[np.ndarray], Optional[bytes], Optional[bytes]]:
    """Extract embedded thumbnail from an already-opened rawpy object.

    Returns (rgb_uint8, exif_bytes, icc_profile) or (None, None, None) if unavailable/invalid.
    """
    try:
        thumb = raw.extract_thumb()
    except Exception:
        return None, None, None

    if thumb.format == rawpy.ThumbFormat.JPEG and thumb.data:
        try:
            with Image.open(io.BytesIO(thumb.data)) as im:
                exif_bytes = im.info.get("exif")
                icc_profile = im.info.get("icc_profile")
                # Validate thumbnail has usable dimensions
                if im.width < 32 or im.height < 32:
                    return None, exif_bytes, icc_profile
                # Check if embedded JPEG already has EXIF orientation tag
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
                # Some cameras store unrotated embedded JPEG without EXIF orientation while LibRaw knows flip
                if not has_exif_orient and flip in (3, 5, 6):
                    # Only rotate if embedded thumb orientation mismatches sensor aspect
                    sizes = raw.sizes
                    expected_portrait = (
                        sizes.height > sizes.width if flip in (0, 3) else sizes.width > sizes.height
                    )
                    thumb_portrait = arr.shape[0] > arr.shape[1]
                    if expected_portrait != thumb_portrait and flip in (5, 6):
                        arr = _apply_exif_orientation_np(arr, flip)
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
    """Determine if half_size RAW decoding is safe for export without quality loss.

    Rules:
      - MAXIMUM quality ALWAYS uses full demosaicing (half_size=False).
      - BALANCED quality only considers half_size when target_size is explicitly requested
        AND half the sensor's long edge is still >= 1.25x the requested target_size
        (providing comfortable oversampling headroom for clean INTER_AREA downsampling).
      - FAST quality uses half_size when half sensor >= target_size.
    """
    if quality_mode == RawQualityMode.MAXIMUM:
        return False
    if target_size is None:
        return False
    if isinstance(target_size, tuple):
        req_edge = max(target_size[0], target_size[1])
    else:
        req_edge = int(target_size)
    if req_edge <= 0:
        return False

    sensor_long = max(sensor_w, sensor_h)
    if sensor_long <= 0:
        return False

    half_long = sensor_long // 2
    if quality_mode == RawQualityMode.BALANCED:
        return half_long >= int(req_edge * 1.25)
    return half_long >= req_edge


def _build_rawpy_params(
    profile: RawDecodeProfile,
    quality_mode: RawQualityMode,
    use_half_size: bool,
    output_bps: int,
    no_auto_bright: bool = True,
) -> Dict[str, Any]:
    """Construct consistent rawpy.postprocess() parameters preserving RAW color science."""
    params: Dict[str, Any] = {
        "use_camera_wb": True,
        "no_auto_bright": no_auto_bright,
        "output_bps": output_bps,
        "half_size": use_half_size,
        "output_color": rawpy.ColorSpace.sRGB,
    }

    if profile == RawDecodeProfile.FULL_EXPORT:
        if quality_mode == RawQualityMode.MAXIMUM:
            # Preserve maximum detail & color accuracy (AHD / DHT demosaicing)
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
) -> RawDecodeResult:
    """Centralized RAW and standard image decoding API.

    Args:
        path: Path to a RAW file (CR2/CR3/NEF/ARW/DNG/RAF/ORF/RW2/PEF/SRW) or standard image.
        profile: One of 'thumbnail', 'preview', 'ai_analysis', 'full_export'.
        target_size: Optional max long edge (int) or (max_w, max_h) tuple.
        output_bit_depth: 32 (float32 in [0..1]), 16 (uint16 in [0..65535]), or 8 (uint8 in [0..255]).
        quality_mode: 'fast', 'balanced', or 'maximum'.
        no_auto_bright: Keep True for deterministic RAW color science.
        extract_metadata: Extract EXIF bytes & ICC profile (automatically enabled for full_export).
        cancel_event: Optional threading.Event to abort obsolete decode requests early.

    Returns:
        RawDecodeResult containing the decoded RGB image and diagnostics.
    """
    t0 = time.perf_counter()
    _check_cancelled(cancel_event)

    prof = RawDecodeProfile(profile) if isinstance(profile, str) else profile
    qmode = RawQualityMode(quality_mode) if isinstance(quality_mode, str) else quality_mode
    resolved = str(Path(path).resolve())

    if not os.path.isfile(resolved):
        raise FileNotFoundError(f"Image file not found: {resolved}")

    want_meta = extract_metadata or (prof == RawDecodeProfile.FULL_EXPORT)
    raw_file = is_raw_file(resolved)
    meta = ImageMetadata(is_raw=raw_file)
    used_embedded = False
    used_half = False

    # Default target sizes per profile when caller doesn't specify one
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
                    # Fallback to fast half-size 8-bit RAW decode
                    _check_cancelled(cancel_event)
                    used_half = True
                    pp = _build_rawpy_params(prof, RawQualityMode.FAST, True, 8, no_auto_bright=no_auto_bright)
                    rgb8 = raw.postprocess(**pp)
                    rgb8 = _resize_to_target(rgb8, eff_target)
                    arr = _convert_bit_depth(rgb8, output_bit_depth)

            elif prof == RawDecodeProfile.PREVIEW:
                _check_cancelled(cancel_event)
                # Use half_size when sensor half-resolution covers the preview target
                req_edge = max(eff_target) if isinstance(eff_target, tuple) else int(eff_target or 0)
                sensor_long = max(sensor_w, sensor_h)
                used_half = (
                    qmode != RawQualityMode.MAXIMUM
                    and req_edge > 0
                    and (sensor_long == 0 or (sensor_long // 2) >= int(req_edge * 0.85))
                )
                # 16-bit decode preserves highlight headroom for WebGL/XMP grading
                pp_bps = 8 if (output_bit_depth == 8 and qmode == RawQualityMode.FAST) else 16
                pp = _build_rawpy_params(prof, qmode, used_half, pp_bps, no_auto_bright=no_auto_bright)
                decoded = raw.postprocess(**pp)
                _check_cancelled(cancel_event)
                decoded = _resize_to_target(decoded, eff_target)
                arr = _convert_bit_depth(decoded, output_bit_depth)

            elif prof == RawDecodeProfile.AI_ANALYSIS:
                _check_cancelled(cancel_event)
                # Always deterministic: camera WB, no_auto_bright=True, 16-bit half_size -> float32
                used_half = True
                pp = _build_rawpy_params(
                    prof, RawQualityMode.BALANCED, True, 16, no_auto_bright=True
                )
                decoded = raw.postprocess(**pp)
                _check_cancelled(cancel_event)
                decoded = _resize_to_target(decoded, eff_target)
                arr = _convert_bit_depth(decoded, output_bit_depth)

            elif prof == RawDecodeProfile.FULL_EXPORT:
                _check_cancelled(cancel_event)
                if want_meta:
                    # Extract EXIF & ICC from embedded preview before full demosaic
                    try:
                        thumb = raw.extract_thumb()
                        if thumb.format == rawpy.ThumbFormat.JPEG and thumb.data:
                            with Image.open(io.BytesIO(thumb.data)) as tim:
                                meta.exif_bytes = tim.info.get("exif")
                                meta.icc_profile = tim.info.get("icc_profile")
                    except Exception:
                        pass

                used_half = _should_use_half_size_for_export(sensor_w, sensor_h, eff_target, qmode)
                # Always 16-bit RAW decode for full export to preserve highlights & tonal gradations
                pp = _build_rawpy_params(prof, qmode, used_half, 16, no_auto_bright=no_auto_bright)
                decoded = raw.postprocess(**pp)
                _check_cancelled(cancel_event)
                if eff_target is not None:
                    decoded = _resize_to_target(decoded, eff_target, interpolation=cv2.INTER_AREA)
                arr = _convert_bit_depth(decoded, output_bit_depth)
            else:
                raise ValueError(f"Unknown RAW decode profile: {prof}")

        # Fallback TIFF/DNG EXIF extraction if embedded thumb didn't provide it
        if want_meta and meta.exif_bytes is None:
            try:
                with Image.open(resolved) as pil_im:
                    meta.exif_bytes = pil_im.info.get("exif")
                    if meta.icc_profile is None:
                        meta.icc_profile = pil_im.info.get("icc_profile")
            except Exception:
                pass
    else:
        # Standard image path (JPEG / PNG / TIFF / WebP / BMP)
        _check_cancelled(cancel_event)
        with Image.open(resolved) as pil_img:
            if want_meta:
                meta.exif_bytes = pil_img.info.get("exif")
                meta.icc_profile = pil_img.info.get("icc_profile")
                try:
                    ex = pil_img.getexif()
                    if ex:
                        meta.orientation = int(ex.get(274, 1) or 1)
                except Exception:
                    pass

            # Use JPEG draft mode for super-fast thumbnail/analysis decoding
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

            # Handle 16-bit PNG/TIFF cleanly when exporting or requesting 16/32-bit
            if pil_img.mode in ("I;16", "I;16B", "I;16L") and output_bit_depth in (16, 32):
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
        metadata=meta,
    )
