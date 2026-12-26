"""Crop and rotation transforms for mgPhoto."""

from __future__ import annotations

import math
from typing import Optional

import cv2
import numpy as np


def apply_crop_and_rotate(
    img: np.ndarray,
    rotate_deg: float = 0.0,
    crop_x: float = 0.0,
    crop_y: float = 0.0,
    crop_w: float = 1.0,
    crop_h: float = 1.0,
) -> np.ndarray:
    """Apply straighten/rotation and normalized crop box [0..1] to RGB float32 image."""
    out = img

    if abs(rotate_deg) > 1e-3:
        h, w = out.shape[:2]
        cx, cy = w / 2.0, h / 2.0
        # Handle exact 90-degree increments losslessly
        norm_deg = rotate_deg % 360.0
        if abs(norm_deg - 90.0) < 1e-3:
            out = cv2.rotate(out, cv2.ROTATE_90_CLOCKWISE)
        elif abs(norm_deg - 180.0) < 1e-3:
            out = cv2.rotate(out, cv2.ROTATE_180)
        elif abs(norm_deg - 270.0) < 1e-3:
            out = cv2.rotate(out, cv2.ROTATE_90_COUNTERCLOCKWISE)
        else:
            mat = cv2.getRotationMatrix2D((cx, cy), -rotate_deg, 1.0)
            # Auto-zoom slightly to avoid black corners on small straighten angles
            rad = math.radians(abs(rotate_deg))
            cos_a = abs(math.cos(rad))
            sin_a = abs(math.sin(rad))
            scale = max(
                (w * cos_a + h * sin_a) / max(w, 1),
                (w * sin_a + h * cos_a) / max(h, 1),
            )
            mat = cv2.getRotationMatrix2D((cx, cy), -rotate_deg, scale)
            out = cv2.warpAffine(
                out,
                mat,
                (w, h),
                flags=cv2.INTER_CUBIC,
                borderMode=cv2.BORDER_REFLECT_101,
            )

    # Normalized crop
    x0 = max(0.0, min(0.99, crop_x))
    y0 = max(0.0, min(0.99, crop_y))
    x1 = max(x0 + 0.01, min(1.0, crop_x + crop_w))
    y1 = max(y0 + 0.01, min(1.0, crop_y + crop_h))

    if x0 > 1e-4 or y0 > 1e-4 or x1 < 0.9999 or y1 < 0.9999:
        h, w = out.shape[:2]
        px0 = int(round(x0 * w))
        py0 = int(round(y0 * h))
        px1 = max(px0 + 2, int(round(x1 * w)))
        py1 = max(py0 + 2, int(round(y1 * h)))
        out = out[py0:py1, px0:px1]

    return np.ascontiguousarray(np.clip(out, 0.0, 1.0), dtype=np.float32)
