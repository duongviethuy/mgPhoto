"""Image and Camera RAW loading, thumbnail extraction, and proxy caching."""

from __future__ import annotations

import io
import os
from collections import OrderedDict
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import cv2
import numpy as np
from PIL import Image, ImageOps

try:
    import rawpy
except ImportError:
    rawpy = None

RAW_EXTENSIONS = {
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
STD_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff", ".bmp"}
SUPPORTED_EXTENSIONS = RAW_EXTENSIONS | STD_EXTENSIONS


def is_raw_file(path: str | Path) -> bool:
    return Path(path).suffix.lower() in RAW_EXTENSIONS


def _entry_to_photo_item(entry: Path) -> Dict:
    stat = entry.stat()
    return {
        "id": str(entry.resolve()),
        "name": entry.name,
        "path": str(entry.resolve()),
        "ext": entry.suffix.lower().lstrip("."),
        "is_raw": is_raw_file(entry),
        "size_bytes": stat.st_size,
        "mtime": stat.st_mtime,
    }


def inspect_photo_files(file_paths: List[str]) -> List[Dict]:
    items: List[Dict] = []
    seen = set()
    for raw_p in file_paths:
        p = Path(raw_p)
        if p.is_dir():
            for child in sorted(p.iterdir(), key=lambda x: x.name.lower()):
                if child.is_file() and child.suffix.lower() in SUPPORTED_EXTENSIONS:
                    key = str(child.resolve())
                    if key not in seen:
                        seen.add(key)
                        items.append(_entry_to_photo_item(child))
        elif p.is_file() and p.suffix.lower() in SUPPORTED_EXTENSIONS:
            key = str(p.resolve())
            if key not in seen:
                seen.add(key)
                items.append(_entry_to_photo_item(p))
    return items


def scan_album_folder(folder_path: str | Path) -> List[Dict]:
    root = Path(folder_path)
    if not root.exists() or not root.is_dir():
        return []
    items: List[Dict] = []
    for entry in sorted(root.iterdir(), key=lambda p: p.name.lower()):
        if entry.is_file() and entry.suffix.lower() in SUPPORTED_EXTENSIONS:
            items.append(_entry_to_photo_item(entry))
    return items


def discover_sub_albums(folder_path: str | Path) -> List[Dict]:
    """Find immediate subfolders containing photos (Lightroom folder-as-album style)."""
    root = Path(folder_path)
    if not root.exists() or not root.is_dir():
        return []
    sub_albums: List[Dict] = []
    for sub in sorted(root.iterdir(), key=lambda p: p.name.lower()):
        if not sub.is_dir() or sub.name.startswith("."):
            continue
        try:
            cnt = sum(
                1
                for f in sub.iterdir()
                if f.is_file() and f.suffix.lower() in SUPPORTED_EXTENSIONS
            )
            if cnt > 0:
                sub_albums.append(
                    {
                        "name": sub.name,
                        "path": str(sub.resolve()),
                        "count": cnt,
                    }
                )
        except OSError:
            continue
    return sub_albums


class ProxyCache:
    """LRU cache for decoded float32 RGB proxy images (fast slider previews)."""

    def __init__(self, max_items: int = 24):
        self._cache: OrderedDict[Tuple[str, int], np.ndarray] = OrderedDict()
        self._max_items = max_items

    def get(self, key: Tuple[str, int]) -> Optional[np.ndarray]:
        if key in self._cache:
            self._cache.move_to_end(key)
            return self._cache[key]
        return None

    def put(self, key: Tuple[str, int], value: np.ndarray) -> None:
        self._cache[key] = value
        self._cache.move_to_end(key)
        while len(self._cache) > self._max_items:
            self._cache.popitem(last=False)

    def clear(self) -> None:
        self._cache.clear()


proxy_cache = ProxyCache(max_items=24)


def _resize_long_edge(img: np.ndarray, max_edge: int) -> np.ndarray:
    h, w = img.shape[:2]
    longest = max(h, w)
    if max_edge <= 0 or longest <= max_edge:
        return img
    scale = max_edge / float(longest)
    new_w = max(1, int(round(w * scale)))
    new_h = max(1, int(round(h * scale)))
    return cv2.resize(img, (new_w, new_h), interpolation=cv2.INTER_AREA)


def load_image_rgb_float(
    path: str | Path,
    max_edge: int = 0,
    use_cache: bool = True,
) -> np.ndarray:
    """Load an image (JPEG/PNG/RAW) as RGB float32 in [0.0, 1.0]."""
    resolved = str(Path(path).resolve())
    cache_key = (resolved, max_edge)
    if use_cache and max_edge > 0:
        cached = proxy_cache.get(cache_key)
        if cached is not None:
            return cached.copy()

    if is_raw_file(resolved):
        if rawpy is None:
            raise RuntimeError("Thư viện rawpy chưa được cài đặt để đọc ảnh RAW.")
        with rawpy.imread(resolved) as raw:
            # half_size=True for proxy speeds up RAW decode by 4x!
            half = max_edge > 0 and max_edge <= 2000
            rgb16 = raw.postprocess(
                use_camera_wb=True,
                no_auto_bright=True,
                output_bps=16,
                half_size=half,
                output_color=rawpy.ColorSpace.sRGB,
            )
            img = rgb16.astype(np.float32) / 65535.0
    else:
        with Image.open(resolved) as pil_img:
            pil_img = ImageOps.exif_transpose(pil_img)
            if pil_img.mode != "RGB":
                pil_img = pil_img.convert("RGB")
            img = np.asarray(pil_img, dtype=np.float32) / 255.0

    if max_edge > 0:
        img = _resize_long_edge(img, max_edge)

    img = np.ascontiguousarray(np.clip(img, 0.0, 1.0), dtype=np.float32)
    if use_cache and max_edge > 0:
        proxy_cache.put(cache_key, img)
        return img.copy()
    return img


def load_thumbnail_jpeg(path: str | Path, max_edge: int = 320, quality: int = 80) -> bytes:
    """Fast thumbnail extraction (uses embedded EXIF thumb for RAW when available)."""
    resolved = str(Path(path).resolve())
    if is_raw_file(resolved) and rawpy is not None:
        try:
            with rawpy.imread(resolved) as raw:
                thumb = raw.extract_thumb()
                if thumb.format == rawpy.ThumbFormat.JPEG:
                    with Image.open(io.BytesIO(thumb.data)) as im:
                        im = ImageOps.exif_transpose(im).convert("RGB")
                        im.thumbnail((max_edge, max_edge), Image.Resampling.LANCZOS)
                        buf = io.BytesIO()
                        im.save(buf, format="JPEG", quality=quality)
                        return buf.getvalue()
        except Exception:
            pass

    img = load_image_rgb_float(resolved, max_edge=max_edge, use_cache=False)
    return encode_rgb_float_to_jpeg(img, quality=quality)


def encode_rgb_float_to_jpeg(img: np.ndarray, quality: int = 90) -> bytes:
    u8 = np.clip(img * 255.0 + 0.5, 0, 255).astype(np.uint8)
    bgr = cv2.cvtColor(u8, cv2.COLOR_RGB2BGR)
    ok, encoded = cv2.imencode(".jpg", bgr, [int(cv2.IMWRITE_JPEG_QUALITY), int(quality)])
    if not ok:
        raise RuntimeError("Không thể mã hóa ảnh JPEG.")
    return encoded.tobytes()
