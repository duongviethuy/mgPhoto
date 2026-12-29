"""Router phục vụ ảnh thu nhỏ, thông tin EXIF/ICC, giải mã đa độ phân giải, tile zoom và render preview.

NOTE (Hiệu năng Zoom & Bộ đệm):
- `/api/image/thumb`: Ưu tiên trích thumbnail nhúng trong RAW (không demosaic) để Filmstrip mượt 60 FPS.
- `/api/image/original`: Tự động nâng chất lượng RAW lên `maximum` (full demosaic, `half_size=False`)
  khi người dùng zoom sâu (`max_edge > 2400` hoặc `max_edge == 0`).
- `/api/image/tile`: Trả về từng vùng cắt độ phân giải gốc cho ảnh quá lớn vượt `gl.MAX_TEXTURE_SIZE`.
"""

from __future__ import annotations

import asyncio
import base64
import os
import time
from typing import Optional

import cv2
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response

from core.image_io import (
    RawDecodeProfile,
    encode_rgb_float_to_jpeg,
    extract_image_metadata,
    load_image_rgb_float,
    load_thumbnail_jpeg,
)
from core.scheduler import scheduler
from schemas import RenderPreviewRequest
from services.render_pipeline import process_single_image

router = APIRouter(tags=["Image & Render"])


@router.get("/api/image/thumb")
async def api_thumb(path: str = Query(...), size: int = Query(240, ge=64, le=800)):
    if not os.path.exists(path):
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh.")
    data = await scheduler.run_raw_decode(load_thumbnail_jpeg, path, size, 80)
    return Response(content=data, media_type="image/jpeg", headers={"Cache-Control": "max-age=3600"})


@router.get("/api/image/info")
async def api_image_info(
    path: str = Query(...),
    assumed_input_profile: str = Query("srgb"),
):
    """Trả về kích thước thật, hướng EXIF, thông số máy/ống kính và chẩn đoán hồ sơ ICC."""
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


@router.get("/api/image/original")
async def api_original(
    path: str = Query(...),
    max_edge: int = Query(1400, ge=0, le=16384),
    quality_mode: Optional[str] = Query(default=None),
    assumed_input_profile: str = Query(default="srgb"),
    raw_wb_mode: str = Query(default="as_shot"),
    raw_wb_kelvin: Optional[float] = Query(default=None),
):
    """Phục vụ ảnh đã quản lý ICC theo đúng bậc độ phân giải cần thiết cho mức zoom hiện tại."""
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


@router.get("/api/image/tile")
async def api_image_tile(
    path: str = Query(...),
    x: float = Query(0.0, ge=0.0, le=1.0),
    y: float = Query(0.0, ge=0.0, le=1.0),
    w: float = Query(1.0, gt=0.0, le=1.0),
    h: float = Query(1.0, gt=0.0, le=1.0),
    out_w: int = Query(1024, ge=64, le=4096),
    out_h: int = Query(1024, ge=64, le=4096),
):
    """Trả về ô ảnh (tile) độ phân giải cao theo vùng nhìn viewport cho ảnh siêu lớn (> GPU limit)."""
    if not os.path.exists(path):
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh.")

    def _render_tile():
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
            crop = cv2.resize(
                crop,
                (max(1, int(round(cw * scale))), max(1, int(round(ch * scale)))),
                interpolation=cv2.INTER_AREA,
            )
        return encode_rgb_float_to_jpeg(crop, quality=94)

    data = await scheduler.run_raw_decode(_render_tile)
    return Response(content=data, media_type="image/jpeg", headers={"Cache-Control": "max-age=300"})


@router.post("/api/render/preview")
async def api_render_preview(req: RenderPreviewRequest):
    """Render ảnh xem trước có AI / Cắt-Xoay (bỏ qua bước màu khi WebGL2 GPU đảm nhận)."""
    if not os.path.exists(req.image_path):
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh.")

    def _run():
        t0 = time.perf_counter()
        img, faces = process_single_image(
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
