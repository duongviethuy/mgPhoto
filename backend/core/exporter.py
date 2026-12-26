"""Batch full-resolution export with resize, rename templates, and text/logo watermarking."""

from __future__ import annotations

import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont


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
    format: str = "jpg"  # "jpg" | "png"
    quality: int = 92  # 1..100 for JPG
    max_long_edge: int = 0  # 0 = original resolution
    rename_enabled: bool = False
    rename_template: str = "Album_{001}"
    start_index: int = 1
    watermark: WatermarkConfig = None  # type: ignore

    def __post_init__(self):
        if self.watermark is None:
            self.watermark = WatermarkConfig()


def format_export_filename(
    original_path: str | Path,
    index: int,
    settings: ExportSettings,
) -> str:
    ext = "png" if settings.format.lower() == "png" else "jpg"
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
    # If template had no placeholder, append sequence number automatically
    if out_name == tpl:
        out_name = f"{tpl}_{str(seq_num).zfill(3)}"
    # Sanitize Windows forbidden filename characters
    out_name = re.sub(r'[<>:"/\\|?*]', "_", out_name)
    return f"{out_name}.{ext}"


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
    candidates = [
        r"C:\Windows\Fonts\segoeui.ttf",
        r"C:\Windows\Fonts\arial.ttf",
        r"C:\Windows\Fonts\tahoma.ttf",
    ]
    for path in candidates:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, max(12, pixel_size))
            except Exception:
                continue
    return ImageFont.load_default()


def apply_watermark(pil_img: Image.Image, wm: WatermarkConfig) -> Image.Image:
    if wm.mode == "none":
        return pil_img

    base = pil_img.convert("RGBA")
    img_w, img_h = base.size
    margin = int(round(min(img_w, img_h) * (wm.margin_pct / 100.0)))
    alpha_factor = float(np.clip(wm.opacity / 100.0, 0.0, 1.0))

    if wm.mode == "text" and wm.text.strip():
        overlay = Image.new("RGBA", base.size, (0, 0, 0, 0))
        draw = ImageDraw.Draw(overlay)
        font_px = max(14, int(round(min(img_w, img_h) * (wm.font_size_pct / 100.0))))
        font = _load_vietnamese_font(font_px)
        bbox = draw.textbbox((0, 0), wm.text, font=font)
        tw = bbox[2] - bbox[0]
        th = bbox[3] - bbox[1]
        x, y = _compute_position(img_w, img_h, tw, th, wm.position, margin)

        # Subtle drop shadow for legibility on bright wedding photos
        shadow_alpha = int(round(140 * alpha_factor))
        text_alpha = int(round(255 * alpha_factor))
        draw.text((x + 2, y + 2), wm.text, font=font, fill=(0, 0, 0, shadow_alpha))
        draw.text((x, y), wm.text, font=font, fill=(255, 255, 255, text_alpha))
        return Image.alpha_composite(base, overlay).convert("RGB")

    if wm.mode == "logo" and wm.logo_path and os.path.exists(wm.logo_path):
        try:
            logo = Image.open(wm.logo_path).convert("RGBA")
            target_w = max(24, int(round(img_w * (wm.logo_scale_pct / 100.0))))
            ratio = target_w / float(logo.width)
            target_h = max(12, int(round(logo.height * ratio)))
            logo = logo.resize((target_w, target_h), Image.Resampling.LANCZOS)

            if alpha_factor < 0.999:
                r, g, b, a = logo.split()
                a = a.point(lambda px: int(px * alpha_factor))
                logo = Image.merge("RGBA", (r, g, b, a))

            x, y = _compute_position(img_w, img_h, target_w, target_h, wm.position, margin)
            overlay = Image.new("RGBA", base.size, (0, 0, 0, 0))
            overlay.paste(logo, (x, y), logo)
            return Image.alpha_composite(base, overlay).convert("RGB")
        except Exception:
            return pil_img

    return pil_img


def save_exported_image(
    rgb_float: np.ndarray,
    original_path: str | Path,
    index: int,
    settings: ExportSettings,
) -> str:
    out = rgb_float
    if settings.max_long_edge > 0:
        h, w = out.shape[:2]
        longest = max(h, w)
        if longest > settings.max_long_edge:
            scale = settings.max_long_edge / float(longest)
            new_w = max(1, int(round(w * scale)))
            new_h = max(1, int(round(h * scale)))
            out = cv2.resize(out, (new_w, new_h), interpolation=cv2.INTER_AREA)

    u8 = np.clip(out * 255.0 + 0.5, 0, 255).astype(np.uint8)
    pil_img = Image.fromarray(u8, mode="RGB")

    if settings.watermark and settings.watermark.mode != "none":
        pil_img = apply_watermark(pil_img, settings.watermark)

    os.makedirs(settings.output_dir, exist_ok=True)
    filename = format_export_filename(original_path, index, settings)
    dest = Path(settings.output_dir) / filename

    # Prevent accidental overwrite if duplicate names occur
    if dest.exists():
        stem = dest.stem
        suffix = dest.suffix
        counter = 1
        while dest.exists():
            dest = Path(settings.output_dir) / f"{stem}_{counter}{suffix}"
            counter += 1

    if settings.format.lower() == "png":
        pil_img.save(str(dest), format="PNG", compress_level=4)
    else:
        pil_img.save(str(dest), format="JPEG", quality=int(np.clip(settings.quality, 1, 100)), subsampling=0)

    return str(dest)
