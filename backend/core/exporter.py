"""High-throughput batch full-resolution export with preloaded watermarks, atomic disk writes,
EXIF/ICC preservation, fast OpenCV encoding, and optional 16-bit TIFF output."""

from __future__ import annotations

import os
import re
import threading
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Sequence

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from core.raw_decoder import ImageMetadata


@dataclass
class WatermarkConfig:
    mode: str = "none"  # "none" | "text" | "logo"
    text: str = "mgPhoto Studio"
    font_size_pct: float = 3.0  # % of image short edge
    logo_path: Optional[str] = None
    logo_scale_pct: float = 15.0  # % of image width
    opacity: float = 65.0  # 0..100
    position: str = "bottom-right"  # 9-grid: top-left, top-center, ..., bottom-right
    margin_pct: float = 3.0


@dataclass
class ExportSettings:
    output_dir: str
    format: str = "jpg"  # "jpg" | "png" | "tiff"
    quality: int = 92  # 1..100 for JPG
    max_long_edge: int = 0  # 0 = original resolution
    rename_enabled: bool = False
    rename_template: str = "Album_{001}"
    start_index: int = 1
    watermark: WatermarkConfig = None  # type: ignore
    quality_mode: str = "maximum"  # "maximum" | "balanced"
    preserve_metadata: bool = True

    def __post_init__(self):
        if self.watermark is None:
            self.watermark = WatermarkConfig()


class PreparedWatermark:
    """Preloads watermark logo and fonts ONCE per export job for thread-safe reuse."""

    _FONT_CANDIDATES = (
        r"C:\Windows\Fonts\segoeui.ttf",
        r"C:\Windows\Fonts\arial.ttf",
        r"C:\Windows\Fonts\tahoma.ttf",
    )

    def __init__(self, config: WatermarkConfig):
        self.config = config
        self._lock = threading.Lock()
        self._font_path: Optional[str] = None
        self._fonts: Dict[int, ImageFont.FreeTypeFont | ImageFont.ImageFont] = {}
        self._base_logo: Optional[Image.Image] = None
        self._scaled_logos: Dict[int, Image.Image] = {}

        if config.mode == "text":
            for path in self._FONT_CANDIDATES:
                if os.path.exists(path):
                    self._font_path = path
                    break
        elif config.mode == "logo" and config.logo_path and os.path.exists(config.logo_path):
            try:
                with Image.open(config.logo_path) as im:
                    logo = im.convert("RGBA")
                    alpha_factor = float(np.clip(config.opacity / 100.0, 0.0, 1.0))
                    if alpha_factor < 0.999:
                        r, g, b, a = logo.split()
                        a = a.point(lambda px: int(px * alpha_factor))
                        logo = Image.merge("RGBA", (r, g, b, a))
                    self._base_logo = logo.copy()
            except Exception:
                self._base_logo = None

    @property
    def is_active(self) -> bool:
        if self.config.mode == "text":
            return bool(self.config.text and self.config.text.strip())
        if self.config.mode == "logo":
            return self._base_logo is not None
        return False

    def get_font(self, pixel_size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
        sz = max(12, int(pixel_size))
        with self._lock:
            cached = self._fonts.get(sz)
            if cached is not None:
                return cached
            if self._font_path:
                try:
                    font = ImageFont.truetype(self._font_path, sz)
                    self._fonts[sz] = font
                    return font
                except Exception:
                    pass
            font = ImageFont.load_default()
            self._fonts[sz] = font
            return font

    def get_scaled_logo(self, target_w: int) -> Optional[Image.Image]:
        if self._base_logo is None:
            return None
        tw = max(24, int(target_w))
        with self._lock:
            cached = self._scaled_logos.get(tw)
            if cached is not None:
                return cached
            ratio = tw / float(max(1, self._base_logo.width))
            th = max(12, int(round(self._base_logo.height * ratio)))
            scaled = self._base_logo.resize((tw, th), Image.Resampling.LANCZOS)
            # Keep at most 8 cached target widths
            if len(self._scaled_logos) >= 8:
                self._scaled_logos.clear()
            self._scaled_logos[tw] = scaled
            return scaled


def _normalize_format(fmt: str) -> str:
    f = (fmt or "jpg").strip().lower()
    if f in ("tif", "tiff", "tiff16"):
        return "tiff"
    if f == "png":
        return "png"
    return "jpg"


def format_export_filename(
    original_path: str | Path,
    index: int,
    settings: ExportSettings,
) -> str:
    fmt = _normalize_format(settings.format)
    ext = "tif" if fmt == "tiff" else fmt
    orig_stem = Path(original_path).stem
    if not settings.rename_enabled or not settings.rename_template.strip():
        return f"{orig_stem}.{ext}"

    tpl = settings.rename_template.strip()
    seq_num = settings.start_index + index

    # Support {001}, {0001}, {index}, {name}
    def repl_zeros(m: re.Match) -> str:
        width = len(m.group(1))
        return str(seq_num).zfill(width)

    out_name = re.sub(r"\{(0+1?)\}", repl_zeros, tpl)
    out_name = out_name.replace("{index}", str(seq_num).zfill(3))
    out_name = out_name.replace("{name}", orig_stem)
    if out_name == tpl:
        out_name = f"{tpl}_{str(seq_num).zfill(3)}"
    out_name = re.sub(r'[<>:"/\\|?*]', "_", out_name)
    return f"{out_name}.{ext}"


def plan_export_destinations(
    source_paths: Sequence[str | Path],
    settings: ExportSettings,
) -> List[Path]:
    """Pre-resolve unique, collision-free output paths BEFORE starting parallel workers.

    Guarantees:
      1. No two items in the same batch write to the same path.
      2. Existing files on disk are never overwritten (suffixed _1, _2, ...).
      3. Source RAW/image files are NEVER overwritten.
    """
    out_dir = Path(settings.output_dir).resolve()
    os.makedirs(out_dir, exist_ok=True)
    reserved_lower: set[str] = set()
    source_resolved_lower = {str(Path(p).resolve()).lower() for p in source_paths}
    planned: List[Path] = []

    for idx, src in enumerate(source_paths):
        filename = format_export_filename(src, idx, settings)
        candidate = out_dir / filename
        stem = candidate.stem
        suffix = candidate.suffix
        counter = 1

        while (
            str(candidate).lower() in reserved_lower
            or str(candidate).lower() in source_resolved_lower
            or candidate.exists()
        ):
            candidate = out_dir / f"{stem}_{counter}{suffix}"
            counter += 1

        reserved_lower.add(str(candidate).lower())
        planned.append(candidate)

    return planned


def _compute_position(
    img_w: int,
    img_h: int,
    wm_w: int,
    wm_h: int,
    position: str,
    margin: int,
) -> tuple[int, int]:
    v_pos, _, h_pos = position.partition("-")
    if not h_pos:
        v_pos, h_pos = "bottom", "right"

    if h_pos == "left":
        x = margin
    elif h_pos == "center":
        x = (img_w - wm_w) // 2
    else:
        x = img_w - wm_w - margin

    if v_pos == "top":
        y = margin
    elif v_pos == "middle" or v_pos == "center":
        y = (img_h - wm_h) // 2
    else:
        y = img_h - wm_h - margin

    return max(0, x), max(0, y)


def _load_vietnamese_font(pixel_size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for path in PreparedWatermark._FONT_CANDIDATES:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, max(12, pixel_size))
            except Exception:
                continue
    return ImageFont.load_default()


def apply_watermark(
    pil_img: Image.Image,
    wm: WatermarkConfig,
    prepared: Optional[PreparedWatermark] = None,
) -> Image.Image:
    """Apply text or logo watermark using preloaded resources when available.

    Composites ONLY onto the localized bounding region instead of allocating
    a full-resolution RGBA overlay buffer!
    """
    if wm.mode == "none":
        return pil_img
    if prepared is not None and not prepared.is_active:
        return pil_img

    img_w, img_h = pil_img.size
    margin = int(round(min(img_w, img_h) * (wm.margin_pct / 100.0)))
    alpha_factor = float(np.clip(wm.opacity / 100.0, 0.0, 1.0))

    if wm.mode == "text" and wm.text.strip():
        font_px = max(14, int(round(min(img_w, img_h) * (wm.font_size_pct / 100.0))))
        font = prepared.get_font(font_px) if prepared is not None else _load_vietnamese_font(font_px)

        # Measure text bounding box using a tiny scratch draw
        scratch = ImageDraw.Draw(Image.new("RGBA", (1, 1)))
        bbox = scratch.textbbox((0, 0), wm.text, font=font)
        tw = max(1, bbox[2] - bbox[0] + 6)
        th = max(1, bbox[3] - bbox[1] + 6)
        x, y = _compute_position(img_w, img_h, tw, th, wm.position, margin)

        # Render watermark into a small patch instead of a full-res RGBA image
        patch = Image.new("RGBA", (tw, th), (0, 0, 0, 0))
        draw = ImageDraw.Draw(patch)
        ox, oy = -bbox[0], -bbox[1]
        shadow_alpha = int(round(140 * alpha_factor))
        text_alpha = int(round(255 * alpha_factor))
        draw.text((ox + 2, oy + 2), wm.text, font=font, fill=(0, 0, 0, shadow_alpha))
        draw.text((ox, oy), wm.text, font=font, fill=(255, 255, 255, text_alpha))

        out = pil_img.copy() if pil_img.mode == "RGB" else pil_img.convert("RGB")
        out.paste(patch, (x, y), patch)
        return out

    if wm.mode == "logo":
        target_w = max(24, int(round(img_w * (wm.logo_scale_pct / 100.0))))
        logo: Optional[Image.Image] = None
        if prepared is not None:
            logo = prepared.get_scaled_logo(target_w)
        elif wm.logo_path and os.path.exists(wm.logo_path):
            try:
                tmp_prep = PreparedWatermark(wm)
                logo = tmp_prep.get_scaled_logo(target_w)
            except Exception:
                logo = None

        if logo is not None:
            x, y = _compute_position(img_w, img_h, logo.width, logo.height, wm.position, margin)
            out = pil_img.copy() if pil_img.mode == "RGB" else pil_img.convert("RGB")
            out.paste(logo, (x, y), logo)
            return out

    return pil_img


def _atomic_write_bytes(dest: Path, data: bytes) -> None:
    """Write bytes to a temp file in the same directory and atomically replace destination."""
    tmp_path = dest.parent / f".{dest.name}.{uuid.uuid4().hex[:8]}.tmp"
    try:
        with open(tmp_path, "wb") as fp:
            fp.write(data)
        os.replace(tmp_path, dest)
    except Exception:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass
        raise


def _atomic_save_pil(dest: Path, pil_img: Image.Image, save_kwargs: Dict) -> None:
    """Save a PIL image via a temporary file followed by atomic os.replace()."""
    tmp_path = dest.parent / f".{dest.name}.{uuid.uuid4().hex[:8]}.tmp"
    try:
        pil_img.save(str(tmp_path), **save_kwargs)
        os.replace(tmp_path, dest)
    except Exception:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass
        raise


def save_exported_image(
    rgb_float: np.ndarray,
    original_path: str | Path,
    index: int,
    settings: ExportSettings,
    *,
    dest_path: Optional[Path] = None,
    prepared_watermark: Optional[PreparedWatermark] = None,
    metadata: Optional[ImageMetadata] = None,
) -> str:
    """Encode and atomically write a processed image to disk.

    Optimizations:
      - Uses direct OpenCV imencode for JPEG/PNG when no watermark or EXIF/ICC requires Pillow.
      - Supports 16-bit TIFF output preserving full 16-bit precision for RAW workflows.
      - Uses localized watermark compositing (zero full-res RGBA overlay allocation).
      - Atomic temp-file write + os.replace() prevents partial/corrupted files on cancel/crash.
      - Never overwrites source RAW files.
    """
    out = rgb_float
    if settings.max_long_edge > 0:
        h, w = out.shape[:2]
        longest = max(h, w)
        if longest > settings.max_long_edge:
            scale = settings.max_long_edge / float(longest)
            new_w = max(1, int(round(w * scale)))
            new_h = max(1, int(round(h * scale)))
            out = cv2.resize(out, (new_w, new_h), interpolation=cv2.INTER_AREA)

    os.makedirs(settings.output_dir, exist_ok=True)
    if dest_path is not None:
        dest = Path(dest_path)
    else:
        filename = format_export_filename(original_path, index, settings)
        dest = Path(settings.output_dir) / filename
        src_resolved = str(Path(original_path).resolve()).lower() if os.path.exists(original_path) else ""
        if dest.exists() or str(dest.resolve()).lower() == src_resolved:
            stem = dest.stem
            suffix = dest.suffix
            counter = 1
            while dest.exists() or str(dest.resolve()).lower() == src_resolved:
                dest = Path(settings.output_dir) / f"{stem}_{counter}{suffix}"
                counter += 1

    fmt = _normalize_format(settings.format)
    has_wm = bool(
        settings.watermark
        and settings.watermark.mode != "none"
        and (prepared_watermark is None or prepared_watermark.is_active)
    )
    has_meta = bool(
        settings.preserve_metadata
        and metadata is not None
        and (metadata.exif_bytes is not None or metadata.icc_profile is not None)
    )

    # 16-bit TIFF path for maximum RAW fidelity
    if fmt == "tiff":
        rgb16 = np.clip(out * 65535.0 + 0.5, 0.0, 65535.0).astype(np.uint16)
        bgr16 = cv2.cvtColor(rgb16, cv2.COLOR_RGB2BGR)
        ok, encoded = cv2.imencode(".tif", bgr16)
        if not ok:
            raise RuntimeError("Không thể mã hóa ảnh 16-bit TIFF.")
        _atomic_write_bytes(dest, encoded.tobytes())
        return str(dest)

    # Convert once from float32 [0..1] to uint8 [0..255]
    u8 = np.clip(out * 255.0 + 0.5, 0.0, 255.0).astype(np.uint8)

    # Fast OpenCV direct encode path when no watermark & no EXIF/ICC embedding required
    if not has_wm and not has_meta:
        bgr = cv2.cvtColor(u8, cv2.COLOR_RGB2BGR)
        if fmt == "png":
            ok, encoded = cv2.imencode(".png", bgr, [int(cv2.IMWRITE_PNG_COMPRESSION), 4])
        else:
            q = int(np.clip(settings.quality, 1, 100))
            params = [int(cv2.IMWRITE_JPEG_QUALITY), q]
            if hasattr(cv2, "IMWRITE_JPEG_SAMPLING_FACTOR") and hasattr(
                cv2, "IMWRITE_JPEG_SAMPLING_FACTOR_444"
            ):
                params.extend(
                    [int(cv2.IMWRITE_JPEG_SAMPLING_FACTOR), int(cv2.IMWRITE_JPEG_SAMPLING_FACTOR_444)]
                )
            ok, encoded = cv2.imencode(".jpg", bgr, params)
        if not ok:
            raise RuntimeError(f"Không thể mã hóa ảnh {fmt.upper()}.")
        _atomic_write_bytes(dest, encoded.tobytes())
        return str(dest)

    # High-quality Pillow path (watermark compositing and/or EXIF + ICC metadata preservation)
    pil_img = Image.fromarray(u8, mode="RGB")
    if has_wm:
        pil_img = apply_watermark(pil_img, settings.watermark, prepared=prepared_watermark)

    save_kwargs: Dict = {}
    if fmt == "png":
        save_kwargs["format"] = "PNG"
        save_kwargs["compress_level"] = 4
        if has_meta and metadata and metadata.icc_profile:
            save_kwargs["icc_profile"] = metadata.icc_profile
    else:
        save_kwargs["format"] = "JPEG"
        save_kwargs["quality"] = int(np.clip(settings.quality, 1, 100))
        save_kwargs["subsampling"] = 0
        if has_meta and metadata:
            if metadata.exif_bytes:
                save_kwargs["exif"] = metadata.exif_bytes
            if metadata.icc_profile:
                save_kwargs["icc_profile"] = metadata.icc_profile

    try:
        _atomic_save_pil(dest, pil_img, save_kwargs)
    except Exception:
        # Retry without EXIF if camera EXIF block was malformed
        save_kwargs.pop("exif", None)
        _atomic_save_pil(dest, pil_img, save_kwargs)

    return str(dest)
