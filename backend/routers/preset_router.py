"""Router quản lý Bộ màu (.xmp) và Bộ chỉnh sửa kết hợp (Combos)."""

from __future__ import annotations

import asyncio
import os
import uuid

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response

from core.color_engine import apply_preset_and_adjustments
from core.image_io import encode_rgb_float_to_jpeg, load_image_rgb_float
from core.xmp_parser import scan_preset_folder
from schemas import ComboPayload, FolderRequest
from services.storage_service import (
    COMBOS_FILE,
    CONFIG_FILE,
    get_cached_preset,
    load_json,
    preset_cache,
    save_json,
)

router = APIRouter(tags=["Presets & Combos"])


@router.post("/api/presets/scan")
async def api_scan_presets(req: FolderRequest):
    if not os.path.isdir(req.folder_path):
        raise HTTPException(status_code=400, detail="Thư mục preset không tồn tại.")
    presets = await asyncio.to_thread(scan_preset_folder, req.folder_path)
    for p in presets:
        preset_cache[p.id] = p
    cfg = load_json(CONFIG_FILE, {"preset_folder": "", "last_album_folder": "", "recent_albums": []})
    cfg["preset_folder"] = req.folder_path
    save_json(CONFIG_FILE, cfg)
    return {
        "folder": req.folder_path,
        "count": len(presets),
        "presets": [p.to_summary() for p in presets],
    }


@router.get("/api/presets/preview")
async def api_preset_preview(
    image_path: str = Query(...),
    preset_id: str = Query(...),
    size: int = Query(160, ge=64, le=400),
):
    if not os.path.exists(image_path):
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh mẫu.")
    preset = get_cached_preset(preset_id)
    if preset is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy preset.")

    def _render():
        img = load_image_rgb_float(image_path, max_edge=size, use_cache=True)
        graded = apply_preset_and_adjustments(img, preset=preset)
        return encode_rgb_float_to_jpeg(graded, quality=78)

    data = await asyncio.to_thread(_render)
    return Response(content=data, media_type="image/jpeg", headers={"Cache-Control": "max-age=600"})


@router.get("/api/combos")
async def api_list_combos():
    return {"combos": load_json(COMBOS_FILE, [])}


@router.post("/api/combos")
async def api_save_combo(req: ComboPayload):
    combos = load_json(COMBOS_FILE, [])
    combo = req.model_dump()
    if not combo.get("id"):
        combo["id"] = str(uuid.uuid4())
    combos = [c for c in combos if c.get("id") != combo["id"]]
    combos.insert(0, combo)
    save_json(COMBOS_FILE, combos)
    return {"combo": combo, "combos": combos}


@router.delete("/api/combos/{combo_id}")
async def api_delete_combo(combo_id: str):
    combos = load_json(COMBOS_FILE, [])
    combos = [c for c in combos if c.get("id") != combo_id]
    save_json(COMBOS_FILE, combos)
    return {"combos": combos}
