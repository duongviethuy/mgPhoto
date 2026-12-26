"""FastAPI local processing & AI server with Multi-Stage AI Layer Cache (0ms AI slider blending!) & standalone EXE support."""

from __future__ import annotations

import asyncio
import base64
import json
import multiprocessing
import os
import time
import uuid
from collections import OrderedDict
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

import numpy as np
from fastapi import FastAPI, File, HTTPException, Query, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel, Field

from ai.auto_develop_engine import neural_auto_develop
from ai.face_analyzer import face_analyzer
from ai.model_manager import STORAGE_DIR, model_manager
from ai.photo_analyzer import analyze_batch_album, analyze_single_photo
from ai.portrait_beauty import PortraitBeautySettings, apply_portrait_beauty
from ai.restore_denoise import (
    AIEnhanceSettings,
    apply_smart_sharpen,
    compute_full_denoised_layer,
    compute_full_face_restored_layer,
)
from core.color_engine import (
    QuickAdjustments,
    apply_preset_and_adjustments,
    apply_quick_adjustments_only,
    apply_xmp_preset_only,
)
from core.crop_transform import apply_crop_and_rotate
from core.exporter import ExportSettings, WatermarkConfig, save_exported_image
from core.image_io import (
    discover_sub_albums,
    encode_rgb_float_to_jpeg,
    inspect_photo_files,
    load_image_rgb_float,
    load_thumbnail_jpeg,
    scan_album_folder,
)
from core.xmp_parser import XMPPreset, parse_xmp_file, preset_from_override, scan_preset_folder

STORAGE_DIR.mkdir(parents=True, exist_ok=True)
COMBOS_FILE = STORAGE_DIR / "combos.json"
CONFIG_FILE = STORAGE_DIR / "config.json"

app = FastAPI(title="mgPhoto Local Engine", version="1.2.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class SimpleLRUCache:
    """Bounded LRU cache for expensive AI layers (face masks, denoised layer, restored face layer)."""

    def __init__(self, max_items: int = 8):
        self._data: OrderedDict[Tuple, Any] = OrderedDict()
        self._max = max_items

    def get(self, key: Tuple) -> Optional[Any]:
        if key in self._data:
            self._data.move_to_end(key)
            return self._data[key]
        return None

    def put(self, key: Tuple, val: Any) -> None:
        self._data[key] = val
        self._data.move_to_end(key)
        while len(self._data) > self._max:
            self._data.popitem(last=False)


# Multi-stage AI layer caches: compute AI ONCE per photo, blend sliders in < 25ms!
_face_mask_cache = SimpleLRUCache(max_items=12)
_denoise_layer_cache = SimpleLRUCache(max_items=6)
_face_restore_cache = SimpleLRUCache(max_items=8)
_preset_render_cache = SimpleLRUCache(max_items=12)

_preset_cache: Dict[str, XMPPreset] = {}
_ws_clients: Set[WebSocket] = set()
_export_cancel_flag = False
_export_running = False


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
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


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


class RenderPreviewRequest(BaseModel):
    image_path: str
    preset_id: Optional[str] = None
    xmp_params: Optional[Dict[str, Any]] = None
    adjust: AdjustPayload = Field(default_factory=AdjustPayload)
    beauty: BeautyPayload = Field(default_factory=BeautyPayload)
    enhance: EnhancePayload = Field(default_factory=EnhancePayload)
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


class BatchExportRequest(BaseModel):
    items: List[ExportItemPayload]
    output_dir: str
    format: str = "jpg"
    quality: int = 92
    max_long_edge: int = 0
    rename_enabled: bool = False
    rename_template: str = "Album_{001}"
    start_index: int = 1
    watermark: WatermarkPayload = Field(default_factory=WatermarkPayload)


class ConfigPayload(BaseModel):
    preset_folder: Optional[str] = None
    last_album_folder: Optional[str] = None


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
    custom_prefs: Optional[Dict[str, float]] = None
    weights: Optional[Dict[str, float]] = None
    reference_path: Optional[str] = None
    fast_batch: bool = False


class AutoDevelopBatchRequest(BaseModel):
    image_paths: List[str]
    mode: str = "auto"
    custom_prefs: Optional[Dict[str, float]] = None
    reference_path: Optional[str] = None


# ---------- Photoshop/Evoto-Style Cached Processing Pipeline ----------


def _process_single_image(
    image_path: str,
    preset_id: Optional[str],
    adjust_p: AdjustPayload,
    beauty_p: BeautyPayload,
    enhance_p: EnhancePayload,
    xmp_params: Optional[Dict[str, Any]] = None,
    max_edge: int = 1400,
    detect_faces: bool = False,
    use_cache: bool = True,
    skip_color: bool = False,
):
    """
    Order of operations (matches Lightroom + Evoto studio pipeline):
      1. Decode RAW/JPEG + Crop/Rotate
      2. AI Denoise (100% GPU output cached per photo -> dragging slider takes 2ms!)
      3. AI Face Restore (100% GPU output cached per photo -> dragging slider takes 2ms!)
      4. AI Portrait Beauty (Face detection + BiSeNet skin/feature masks cached per photo -> ~20ms!)
      5. Smart Sharpen
      6. Lightroom XMP Preset + Per-Photo Tone/Color Adjustments (changing presets NEVER re-runs AI!)
    """
    resolved = str(Path(image_path).resolve())
    geom_key = (
        resolved,
        max_edge,
        round(adjust_p.rotate_deg, 2),
        round(adjust_p.crop_x, 4),
        round(adjust_p.crop_y, 4),
        round(adjust_p.crop_w, 4),
        round(adjust_p.crop_h, 4),
    )

    img = load_image_rgb_float(resolved, max_edge=max_edge, use_cache=use_cache)
    img = apply_crop_and_rotate(
        img,
        rotate_deg=adjust_p.rotate_deg,
        crop_x=adjust_p.crop_x,
        crop_y=adjust_p.crop_y,
        crop_w=adjust_p.crop_w,
        crop_h=adjust_p.crop_h,
    )
    base_geom_img = img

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

    # Stage E: Lightroom XMP Preset (full custom xmp_params or preset_id) + Quick Adjustments
    # Skipped when skip_color=True because frontend WebGL2 GPU shader grades color at 120 FPS!
    if not skip_color:
        preset = (
            preset_from_override(xmp_params, preset_id or "custom")
            if xmp_params is not None
            else _get_preset(preset_id)
        )
        adj = QuickAdjustments(**adjust_p.model_dump())
        preset_graded = None
        if preset is not None and adj.preset_amount > 0.01:
            if xmp_params is not None:
                preset_graded = apply_xmp_preset_only(img, preset)
            else:
                ai_state_sig = (
                    geom_key,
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
                    preset_graded = apply_xmp_preset_only(img, preset)
                    if use_cache:
                        _preset_render_cache.put(ai_state_sig, preset_graded)

        # When xmp_params is supplied, all Basic/Tone/Color sliders are already inside xmp_params!
        if xmp_params is not None:
            blend_only_adj = QuickAdjustments(preset_amount=adj.preset_amount)
            img = apply_quick_adjustments_only(img, preset_graded, blend_only_adj)
        else:
            img = apply_quick_adjustments_only(img, preset_graded, adj)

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
    return {"status": "ok", "gpu": model_manager.get_gpu_info()}


@app.get("/api/config")
async def get_config():
    return _load_json(CONFIG_FILE, {"preset_folder": "", "last_album_folder": "", "recent_albums": []})


@app.post("/api/config")
async def update_config(req: ConfigPayload):
    cfg = _load_json(CONFIG_FILE, {"preset_folder": "", "last_album_folder": "", "recent_albums": []})
    if req.preset_folder is not None:
        cfg["preset_folder"] = req.preset_folder
    if req.last_album_folder is not None:
        cfg["last_album_folder"] = req.last_album_folder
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
    data = await asyncio.to_thread(load_thumbnail_jpeg, path, size, 80)
    return Response(content=data, media_type="image/jpeg", headers={"Cache-Control": "max-age=3600"})


@app.get("/api/image/original")
async def api_original(path: str = Query(...), max_edge: int = Query(1400, ge=256, le=3200)):
    if not os.path.exists(path):
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh.")

    def _render():
        img = load_image_rgb_float(path, max_edge=max_edge, use_cache=True)
        return encode_rgb_float_to_jpeg(img, quality=90)

    data = await asyncio.to_thread(_render)
    return Response(content=data, media_type="image/jpeg")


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
            adjust_p=req.adjust,
            beauty_p=req.beauty,
            enhance_p=req.enhance,
            max_edge=req.max_edge,
            detect_faces=req.detect_faces,
            use_cache=True,
            skip_color=req.skip_color,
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

    return await asyncio.to_thread(_run)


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


@app.post("/api/ai/auto-develop")
async def api_auto_develop(req: AutoDevelopRequest):
    if not os.path.exists(req.image_path):
        raise HTTPException(status_code=404, detail="Không tìm thấy tệp ảnh.")
    return await asyncio.to_thread(
        neural_auto_develop.auto_develop_photo,
        req.image_path,
        req.mode,
        req.custom_prefs,
        req.weights,
        req.reference_path,
        req.fast_batch,
    )


@app.post("/api/ai/auto-develop-batch")
async def api_auto_develop_batch(req: AutoDevelopBatchRequest):
    if not req.image_paths:
        raise HTTPException(status_code=400, detail="Không có ảnh nào trong Album.")
    return await asyncio.to_thread(
        neural_auto_develop.auto_develop_batch,
        req.image_paths,
        req.mode,
        req.custom_prefs,
        req.reference_path,
    )


# ---------- Batch Export ----------


@app.post("/api/export/batch")
async def api_batch_export(req: BatchExportRequest):
    global _export_cancel_flag, _export_running
    if _export_running:
        raise HTTPException(status_code=409, detail="Đang có tiến trình xuất ảnh chạy.")
    if not req.items:
        raise HTTPException(status_code=400, detail="Không có ảnh nào để xuất.")

    _export_cancel_flag = False
    _export_running = True

    settings = ExportSettings(
        output_dir=req.output_dir,
        format=req.format,
        quality=req.quality,
        max_long_edge=req.max_long_edge,
        rename_enabled=req.rename_enabled,
        rename_template=req.rename_template,
        start_index=req.start_index,
        watermark=WatermarkConfig(**req.watermark.model_dump()),
    )

    async def _worker():
        global _export_running
        total = len(req.items)
        t_start = time.perf_counter()
        exported_paths: List[str] = []
        errors: List[str] = []

        try:
            for idx, item in enumerate(req.items):
                if _export_cancel_flag:
                    await broadcast_event(
                        {
                            "type": "export_progress",
                            "status": "cancelled",
                            "current": idx,
                            "total": total,
                            "output_dir": req.output_dir,
                        }
                    )
                    return

                fname = Path(item.image_path).name
                await broadcast_event(
                    {
                        "type": "export_progress",
                        "status": "running",
                        "current": idx,
                        "total": total,
                        "current_file": fname,
                        "percent": round((idx / total) * 100.0, 1),
                    }
                )

                try:
                    def _export_one():
                        img, _ = _process_single_image(
                            image_path=item.image_path,
                            preset_id=item.preset_id,
                            xmp_params=item.xmp_params,
                            adjust_p=item.adjust,
                            beauty_p=item.beauty,
                            enhance_p=item.enhance,
                            max_edge=req.max_long_edge if req.max_long_edge > 0 else 0,
                            detect_faces=False,
                            use_cache=False,
                        )
                        return save_exported_image(img, item.image_path, idx, settings)

                    out_path = await asyncio.to_thread(_export_one)
                    exported_paths.append(out_path)
                except Exception as e:
                    errors.append(f"{fname}: {e}")

            elapsed = round(time.perf_counter() - t_start, 2)
            await broadcast_event(
                {
                    "type": "export_progress",
                    "status": "done",
                    "current": total,
                    "total": total,
                    "percent": 100.0,
                    "exported_count": len(exported_paths),
                    "errors": errors,
                    "elapsed_sec": elapsed,
                    "output_dir": req.output_dir,
                }
            )
        finally:
            _export_running = False

    asyncio.create_task(_worker())
    return {"started": True, "total": len(req.items)}


@app.post("/api/export/cancel")
async def api_cancel_export():
    global _export_cancel_flag
    _export_cancel_flag = True
    return {"cancelling": True}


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
