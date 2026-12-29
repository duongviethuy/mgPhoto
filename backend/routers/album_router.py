"""Router quản lý Album, quét thư mục ảnh (Lightroom folder-as-album) và tải tệp trực tiếp."""

from __future__ import annotations

import asyncio
import os
import uuid
from pathlib import Path
from typing import Any, Dict, List

from fastapi import APIRouter, File, HTTPException, UploadFile

from ai.model_manager import STORAGE_DIR
from core.image_io import discover_sub_albums, inspect_photo_files, scan_album_folder
from schemas import FilePathsRequest, FolderRequest, RecentAlbumRemoveRequest
from services.storage_service import CONFIG_FILE, load_config_dict, load_json, save_json

router = APIRouter(prefix="/api/album", tags=["Album"])


@router.post("/scan")
async def api_scan_album(req: FolderRequest):
    if not os.path.isdir(req.folder_path):
        raise HTTPException(status_code=400, detail="Thư mục album không tồn tại.")
    items = await asyncio.to_thread(scan_album_folder, req.folder_path)
    sub_albums = await asyncio.to_thread(discover_sub_albums, req.folder_path)

    # Nếu thư mục cha chỉ chứa thư mục con có ảnh, tự động mở thư mục con đầu tiên
    active_folder = str(Path(req.folder_path).resolve())
    if not items and sub_albums:
        first_sub = sub_albums[0]["path"]
        items = await asyncio.to_thread(scan_album_folder, first_sub)
        active_folder = first_sub

    cfg = load_json(CONFIG_FILE, {"preset_folder": "", "last_album_folder": "", "recent_albums": []})
    cfg["last_album_folder"] = active_folder
    recent: List[Dict[str, Any]] = cfg.get("recent_albums", [])
    recent = [r for r in recent if r.get("path") != active_folder]
    recent.insert(0, {"name": Path(active_folder).name, "path": active_folder, "count": len(items)})
    cfg["recent_albums"] = recent[:10]
    save_json(CONFIG_FILE, cfg)

    return {
        "folder": active_folder,
        "album_name": Path(active_folder).name,
        "count": len(items),
        "photos": items,
        "sub_albums": sub_albums,
        "recent_albums": cfg["recent_albums"],
    }


@router.post("/recent/remove")
async def api_remove_recent_album(req: RecentAlbumRemoveRequest):
    cfg = load_config_dict()
    recent: List[Dict[str, Any]] = cfg.get("recent_albums", [])
    if req.folder_path:
        norm_target = os.path.normcase(os.path.normpath(req.folder_path))
        recent = [
            r
            for r in recent
            if os.path.normcase(os.path.normpath(str(r.get("path", "")))) != norm_target
        ]
        if (
            cfg.get("last_album_folder")
            and os.path.normcase(os.path.normpath(str(cfg["last_album_folder"]))) == norm_target
        ):
            cfg["last_album_folder"] = recent[0]["path"] if recent else ""
    else:
        recent = []
        cfg["last_album_folder"] = ""
    cfg["recent_albums"] = recent
    save_json(CONFIG_FILE, cfg)
    return {"recent_albums": cfg["recent_albums"]}


@router.post("/files")
async def api_add_photo_files(req: FilePathsRequest):
    items = await asyncio.to_thread(inspect_photo_files, req.file_paths)
    return {"count": len(items), "photos": items}


@router.post("/upload")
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
