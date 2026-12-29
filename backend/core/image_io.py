"""Image and Camera RAW loading, thumbnail extraction, and byte-budgeted proxy caching.

Delegates all RAW/image decoding to the centralized `raw_decoder.decode_raw()` engine
and backs caches with thread-safe `ByteBudgetLRUCache` instances keyed by full file identity.
"""

from __future__ import annotations

import threading
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import cv2
import numpy as np

from core.cache_manager import (
    ByteBudgetLRUCache,
    analysis_proxy_cache,
    preview_proxy_cache,
    thumbnail_cache,
)
from core.raw_decoder import (
    RAW_EXTENSIONS,
    STD_EXTENSIONS,
    SUPPORTED_EXTENSIONS,
    FileIdentity,
    ImageMetadata,
    RawDecodeProfile,
    RawDecodeResult,
    RawQualityMode,
    decode_raw,
    extract_image_metadata,
    is_raw_file,
)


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
        "mtime_ns": stat.st_mtime_ns,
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
    # os.scandir is faster than Path.iterdir() + stat() on Windows NTFS for 1000+ RAW files
    with root.open() if False else _scandir_safe(root) as entries:
        valid = []
        for entry in entries:
            try:
                if not entry.is_file():
                    continue
                ext = Path(entry.name).suffix.lower()
                if ext not in SUPPORTED_EXTENSIONS:
                    continue
                st = entry.stat()
                resolved = str(Path(entry.path).resolve())
                valid.append(
                    (
                        entry.name.lower(),
                        {
                            "id": resolved,
                            "name": entry.name,
                            "path": resolved,
                            "ext": ext.lstrip("."),
                            "is_raw": ext in RAW_EXTENSIONS,
                            "size_bytes": st.st_size,
                            "mtime": st.st_mtime,
                            "mtime_ns": st.st_mtime_ns,
                        },
                    )
                )
            except OSError:
                continue
        valid.sort(key=lambda x: x[0])
        items = [x[1] for x in valid]
    return items


class _scandir_safe:
    def __init__(self, root: Path):
        self._root = root
        self._it = None

    def __enter__(self):
        import os

        self._it = os.scandir(self._root)
        return self._it

    def __exit__(self, exc_type, exc_val, exc_tb):
        if self._it is not None:
            self._it.close()
        return False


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


# Backward-compatible alias for ProxyCache
ProxyCache = ByteBudgetLRUCache
proxy_cache = preview_proxy_cache


def load_image_with_profile(
    path: str | Path,
    profile: RawDecodeProfile | str = RawDecodeProfile.PREVIEW,
    target_size: Optional[int | Tuple[int, int]] = None,
    output_bit_depth: int = 32,
    quality_mode: RawQualityMode | str = RawQualityMode.BALANCED,
    *,
    use_cache: bool = True,
    extract_metadata: bool = False,
    cancel_event: Optional[threading.Event] = None,
    output_color_space: str = "srgb",
    assumed_input_profile: str = "srgb",
    raw_wb_mode: str = "as_shot",
    raw_wb_kelvin: Optional[float] = None,
    raw_wb_tint: float = 0.0,
    highlight_mode: str = "blend",
) -> RawDecodeResult:
    """Decode an image using the centralized RAW/ICC profile engine with byte-budgeted caching."""
    prof = RawDecodeProfile(profile) if isinstance(profile, str) else profile
    qmode = RawQualityMode(quality_mode) if isinstance(quality_mode, str) else quality_mode
    out_cs = (output_color_space or "srgb").strip().lower()
    fid = FileIdentity.from_path(path)

    cache: Optional[ByteBudgetLRUCache] = None
    if use_cache and prof == RawDecodeProfile.PREVIEW:
        cache = preview_proxy_cache
    elif use_cache and prof == RawDecodeProfile.AI_ANALYSIS:
        cache = analysis_proxy_cache

    cache_key = (
        fid,
        prof.value,
        target_size,
        output_bit_depth,
        qmode.value,
        out_cs,
        assumed_input_profile,
        raw_wb_mode,
        round(raw_wb_kelvin, 0) if raw_wb_kelvin is not None else None,
        round(raw_wb_tint, 1),
        highlight_mode,
    )
    if cache is not None and not extract_metadata:
        cached = cache.get(cache_key, copy_array=True)
        if cached is not None:
            h, w = cached.shape[:2]
            return RawDecodeResult(
                image=cached,
                width=w,
                height=h,
                profile=prof,
                quality_mode=qmode,
                output_bit_depth=output_bit_depth,
                decode_ms=0.0,
                memory_bytes=int(cached.nbytes),
                output_color_space=out_cs,
                metadata=ImageMetadata(
                    width=w,
                    height=h,
                    is_raw=is_raw_file(fid.path),
                    working_color_space=out_cs,
                ),
            )

    res = decode_raw(
        fid.path,
        profile=prof,
        target_size=target_size,
        output_bit_depth=output_bit_depth,
        quality_mode=qmode,
        extract_metadata=extract_metadata,
        cancel_event=cancel_event,
        output_color_space=out_cs,
        assumed_input_profile=assumed_input_profile,
        raw_wb_mode=raw_wb_mode,
        raw_wb_kelvin=raw_wb_kelvin,
        raw_wb_tint=raw_wb_tint,
        highlight_mode=highlight_mode,
    )

    # Only cache bounded proxies (never cache full-resolution export arrays!)
    if cache is not None and prof != RawDecodeProfile.FULL_EXPORT:
        cache.put(cache_key, res.image)
        res.image = res.image.copy()

    return res


def load_image_rgb_float(
    path: str | Path,
    max_edge: int = 0,
    use_cache: bool = True,
    *,
    profile: Optional[RawDecodeProfile | str] = None,
    quality_mode: RawQualityMode | str = RawQualityMode.BALANCED,
    cancel_event: Optional[threading.Event] = None,
    output_color_space: str = "srgb",
    assumed_input_profile: str = "srgb",
    raw_wb_mode: str = "as_shot",
    raw_wb_kelvin: Optional[float] = None,
    raw_wb_tint: float = 0.0,
    highlight_mode: str = "blend",
) -> np.ndarray:
    """Backward-compatible loader returning RGB float32 (sRGB [0..1] or Linear Rec.2020)."""
    if profile is None:
        if max_edge <= 0:
            prof = RawDecodeProfile.FULL_EXPORT
        elif max_edge <= 512:
            prof = RawDecodeProfile.AI_ANALYSIS
        else:
            prof = RawDecodeProfile.PREVIEW
    else:
        prof = RawDecodeProfile(profile) if isinstance(profile, str) else profile

    res = load_image_with_profile(
        path,
        profile=prof,
        target_size=max_edge if max_edge > 0 else None,
        output_bit_depth=32,
        quality_mode=quality_mode,
        use_cache=use_cache and (max_edge > 0),
        cancel_event=cancel_event,
        output_color_space=output_color_space,
        assumed_input_profile=assumed_input_profile,
        raw_wb_mode=raw_wb_mode,
        raw_wb_kelvin=raw_wb_kelvin,
        raw_wb_tint=raw_wb_tint,
        highlight_mode=highlight_mode,
    )
    return res.image


def load_thumbnail_jpeg(path: str | Path, max_edge: int = 320, quality: int = 80) -> bytes:
    """Fast cached thumbnail extraction (uses embedded RAW thumbnail when available)."""
    fid = FileIdentity.from_path(path)
    cache_key = (fid, "thumb_jpg", int(max_edge), int(quality))
    cached = thumbnail_cache.get(cache_key)
    if cached is not None:
        return cached

    res = decode_raw(
        fid.path,
        profile=RawDecodeProfile.THUMBNAIL,
        target_size=max_edge,
        output_bit_depth=8,
        quality_mode=RawQualityMode.FAST,
    )
    bgr = cv2.cvtColor(res.image, cv2.COLOR_RGB2BGR)
    ok, encoded = cv2.imencode(".jpg", bgr, [int(cv2.IMWRITE_JPEG_QUALITY), int(quality)])
    if not ok:
        raise RuntimeError("Không thể mã hóa ảnh JPEG thumbnail.")
    data = encoded.tobytes()
    thumbnail_cache.put(cache_key, data, size_bytes=len(data))
    return data


def encode_rgb_float_to_jpeg(img: np.ndarray, quality: int = 90) -> bytes:
    u8 = np.clip(img * 255.0 + 0.5, 0, 255).astype(np.uint8)
    bgr = cv2.cvtColor(u8, cv2.COLOR_RGB2BGR)
    ok, encoded = cv2.imencode(".jpg", bgr, [int(cv2.IMWRITE_JPEG_QUALITY), int(quality)])
    if not ok:
        raise RuntimeError("Không thể mã hóa ảnh JPEG.")
    return encoded.tobytes()


__all__ = [
    "RAW_EXTENSIONS",
    "STD_EXTENSIONS",
    "SUPPORTED_EXTENSIONS",
    "FileIdentity",
    "ImageMetadata",
    "RawDecodeProfile",
    "RawDecodeResult",
    "RawQualityMode",
    "ProxyCache",
    "proxy_cache",
    "is_raw_file",
    "decode_raw",
    "extract_image_metadata",
    "inspect_photo_files",
    "scan_album_folder",
    "discover_sub_albums",
    "load_image_with_profile",
    "load_image_rgb_float",
    "load_thumbnail_jpeg",
    "encode_rgb_float_to_jpeg",
]
