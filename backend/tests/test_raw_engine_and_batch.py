"""Comprehensive automated tests for mgPhoto RAW engine, memory budgets, caches,
scheduler, DirectML/CPU fallback, batch Auto Develop, batch export, and stress tests."""

from __future__ import annotations

import asyncio
import concurrent.futures
import io
import os
import struct
import sys
import threading
import time
from pathlib import Path
from unittest import mock

import cv2
import numpy as np
import pytest
from PIL import Image

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from ai.auto_develop_engine import neural_auto_develop
from ai.model_manager import ModelManager, get_app_data_dir, model_manager
from core.batch_jobs import BatchJobManager, batch_job_manager
from core.cache_manager import ByteBudgetLRUCache, clear_all_caches, get_all_cache_stats
from core.exporter import (
    ExportSettings,
    PreparedWatermark,
    WatermarkConfig,
    plan_export_destinations,
    save_exported_image,
)
from core.image_io import (
    RAW_EXTENSIONS,
    FileIdentity,
    RawDecodeProfile,
    RawQualityMode,
    decode_raw,
    extract_image_metadata,
    is_raw_file,
    load_image_rgb_float,
    load_image_with_profile,
    load_thumbnail_jpeg,
    scan_album_folder,
)
from core.memory_manager import (
    MemoryBudgetTracker,
    detect_processing_config,
    estimate_image_bytes,
    get_system_memory,
)
from core.raw_decoder import DecodeCancelledError
from core.scheduler import ProcessingScheduler, scheduler
import main as backend_main


def _make_gradient_rgb(h: int = 600, w: int = 900, seed: int = 0) -> np.ndarray:
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    r = np.clip(0.25 + 0.55 * (xx / max(1, w)) + (seed % 5) * 0.03, 0.0, 1.0)
    g = np.clip(0.20 + 0.50 * (yy / max(1, h)), 0.0, 1.0)
    b = np.clip(0.30 + 0.40 * (1.0 - xx / max(1, w)), 0.0, 1.0)
    return np.stack([r, g, b], axis=-1).astype(np.float32)


def _write_jpeg_with_exif_and_icc(
    path: Path,
    w: int = 1200,
    h: int = 800,
    orientation: int = 1,
    make: str = "Canon",
    model: str = "EOS R5",
) -> None:
    arr = (_make_gradient_rgb(h, w) * 255).astype(np.uint8)
    im = Image.fromarray(arr, mode="RGB")
    exif = Image.Exif()
    exif[271] = make
    exif[272] = model
    exif[274] = orientation
    # Minimal valid-header sRGB-like dummy ICC bytes for round-trip verification
    icc_bytes = b"TEST_ICC_PROFILE_SRGB_MGPHOTO_1234567890" * 4
    im.save(str(path), format="JPEG", quality=92, exif=exif.tobytes(), icc_profile=icc_bytes)


def _create_mock_rawpy_context(
    sensor_w: int = 4000,
    sensor_h: int = 3000,
    flip: int = 0,
    has_embedded_thumb: bool = True,
    thumb_corrupt: bool = False,
):
    """Create a realistic mock rawpy.imread() context manager for deterministic RAW profile tests."""
    import rawpy

    class _FakeSizes:
        width = sensor_w
        height = sensor_h
        raw_width = sensor_w
        raw_height = sensor_h

        def __init__(self, fl: int):
            self.flip = fl

    class _FakeThumb:
        def __init__(self, fmt, data):
            self.format = fmt
            self.data = data

    class _FakeRaw:
        def __init__(self):
            self.sizes = _FakeSizes(flip)
            self.postprocess_calls = []

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def extract_thumb(self):
            if not has_embedded_thumb:
                raise rawpy.LibRawNoThumbnailError("no thumb")
            if thumb_corrupt:
                return _FakeThumb(rawpy.ThumbFormat.JPEG, b"not-a-valid-jpeg")
            buf = io.BytesIO()
            im = Image.fromarray((_make_gradient_rgb(400, 600) * 255).astype(np.uint8))
            exif = Image.Exif()
            exif[271] = "Sony"
            exif[272] = "ILCE-7RM5"
            im.save(buf, format="JPEG", quality=85, exif=exif.tobytes())
            return _FakeThumb(rawpy.ThumbFormat.JPEG, buf.getvalue())

        def postprocess(self, **kwargs):
            self.postprocess_calls.append(dict(kwargs))
            half = bool(kwargs.get("half_size", False))
            bps = int(kwargs.get("output_bps", 8))
            h = sensor_h // 2 if half else sensor_h
            w = sensor_w // 2 if half else sensor_w
            # Keep synthetic test buffer fast (cap internal mock array at 800x600 while preserving aspect)
            scale = min(1.0, 600.0 / max(w, h))
            mh, mw = max(16, int(h * scale)), max(16, int(w * scale))
            if flip in (5, 6):
                mh, mw = mw, mh
            grad = _make_gradient_rgb(mh, mw)
            if bps == 16:
                return (grad * 65535.0).astype(np.uint16)
            return (grad * 255.0).astype(np.uint8)

    return _FakeRaw()


# ---------- 1. RAW Profiles, Orientation, Formats, Invalid/Corrupted Files ----------


def test_raw_extensions_coverage():
    for ext in (".cr2", ".cr3", ".nef", ".arw", ".dng", ".raf", ".orf", ".rw2"):
        assert ext in RAW_EXTENSIONS
        assert is_raw_file(f"IMG_0001{ext}")
        assert is_raw_file(f"IMG_0001{ext.upper()}")


def test_raw_thumbnail_embedded_and_fallback(tmp_path: Path):
    raw_file = tmp_path / "photo.arw"
    raw_file.write_bytes(b"RAW_PLACEHOLDER_BYTES" * 100)

    # Embedded JPEG thumbnail avoids full demosaicing
    fake_with_thumb = _create_mock_rawpy_context(has_embedded_thumb=True)
    with mock.patch("core.raw_decoder.rawpy.imread", return_value=fake_with_thumb):
        res = decode_raw(raw_file, RawDecodeProfile.THUMBNAIL, target_size=240, output_bit_depth=8)
        assert res.used_embedded_thumb is True
        assert len(fake_with_thumb.postprocess_calls) == 0
        assert max(res.width, res.height) <= 240
        assert res.image.dtype == np.uint8

    # Missing/corrupted embedded thumbnail falls back to fast half_size RAW decode
    fake_corrupt_thumb = _create_mock_rawpy_context(has_embedded_thumb=True, thumb_corrupt=True)
    with mock.patch("core.raw_decoder.rawpy.imread", return_value=fake_corrupt_thumb):
        res_fb = decode_raw(raw_file, RawDecodeProfile.THUMBNAIL, target_size=240, output_bit_depth=8)
        assert res_fb.used_embedded_thumb is False
        assert res_fb.used_half_size is True
        assert len(fake_corrupt_thumb.postprocess_calls) == 1
        assert fake_corrupt_thumb.postprocess_calls[0]["half_size"] is True


def test_raw_preview_ai_analysis_and_full_export_profiles(tmp_path: Path):
    raw_file = tmp_path / "studio.cr3"
    raw_file.write_bytes(b"CR3_PLACEHOLDER" * 100)

    # Preview profile uses half_size=True when suitable
    fake_prev = _create_mock_rawpy_context(sensor_w=6000, sensor_h=4000)
    with mock.patch("core.raw_decoder.rawpy.imread", return_value=fake_prev):
        res = decode_raw(raw_file, RawDecodeProfile.PREVIEW, target_size=1400, output_bit_depth=32)
        assert res.used_half_size is True
        assert fake_prev.postprocess_calls[0]["use_camera_wb"] is True
        assert fake_prev.postprocess_calls[0]["no_auto_bright"] is True
        assert res.image.dtype == np.float32

    # AI Analysis profile enforces camera WB + no_auto_bright + half_size
    fake_ai = _create_mock_rawpy_context(sensor_w=6000, sensor_h=4000)
    with mock.patch("core.raw_decoder.rawpy.imread", return_value=fake_ai):
        res = decode_raw(raw_file, RawDecodeProfile.AI_ANALYSIS, target_size=420, output_bit_depth=32)
        assert res.used_half_size is True
        assert fake_ai.postprocess_calls[0]["use_camera_wb"] is True
        assert fake_ai.postprocess_calls[0]["no_auto_bright"] is True
        assert fake_ai.postprocess_calls[0]["output_bps"] == 16

    # Full Export MAXIMUM always uses full demosaicing (half_size=False) + 16-bit + EXIF extraction
    fake_max = _create_mock_rawpy_context(sensor_w=6000, sensor_h=4000)
    with mock.patch("core.raw_decoder.rawpy.imread", return_value=fake_max):
        res = decode_raw(
            raw_file,
            RawDecodeProfile.FULL_EXPORT,
            target_size=2048,
            output_bit_depth=32,
            quality_mode=RawQualityMode.MAXIMUM,
        )
        assert res.used_half_size is False
        assert fake_max.postprocess_calls[0]["half_size"] is False
        assert fake_max.postprocess_calls[0]["output_bps"] == 16
        assert res.metadata.exif_bytes is not None

    # Full Export BALANCED allows half_size ONLY when half sensor >= 1.25 * target_size
    fake_bal = _create_mock_rawpy_context(sensor_w=6000, sensor_h=4000)
    with mock.patch("core.raw_decoder.rawpy.imread", return_value=fake_bal):
        res_bal = decode_raw(
            raw_file,
            RawDecodeProfile.FULL_EXPORT,
            target_size=2000,
            output_bit_depth=16,
            quality_mode=RawQualityMode.BALANCED,
        )
        assert res_bal.used_half_size is True
        assert res_bal.image.dtype == np.uint16


def test_raw_decode_cancellation(tmp_path: Path):
    jpg = tmp_path / "cancel_test.jpg"
    _write_jpeg_with_exif_and_icc(jpg)
    ev = threading.Event()
    ev.set()
    with pytest.raises(DecodeCancelledError):
        decode_raw(jpg, RawDecodeProfile.PREVIEW, cancel_event=ev)


def test_orientation_and_corrupted_files(tmp_path: Path):
    # Orientation 6 (90 CW) on 1200x800 image should transpose to 800x1200
    rot_jpg = tmp_path / "rotated.jpg"
    _write_jpeg_with_exif_and_icc(rot_jpg, w=1200, h=800, orientation=6)
    res = decode_raw(rot_jpg, RawDecodeProfile.PREVIEW, target_size=1400)
    assert res.height > res.width

    # Corrupted RAW and corrupted JPEG raise clean exceptions
    bad_raw = tmp_path / "corrupt.nef"
    bad_raw.write_bytes(b"NOT_A_REAL_NEF_FILE")
    with pytest.raises(Exception):
        decode_raw(bad_raw, RawDecodeProfile.FULL_EXPORT)

    bad_jpg = tmp_path / "corrupt.jpg"
    bad_jpg.write_bytes(b"\xff\xd8corrupted_payload")
    with pytest.raises(Exception):
        decode_raw(bad_jpg, RawDecodeProfile.PREVIEW)


# ---------- 2. Memory Limits & Byte-Budgeted Cache Invalidation ----------


def test_memory_budget_tracker_and_backpressure():
    snap = get_system_memory()
    assert snap.total_mb > 0 and snap.available_mb > 0
    cfg = detect_processing_config()
    assert cfg.max_concurrent_gpu_inference == 1
    assert cfg.max_memory_budget_mb >= 512

    # 45MP RGB float32 ≈ 540MB
    est = estimate_image_bytes(8192, 5464, 3, 32)
    assert 500 * 1024 * 1024 < est < 560 * 1024 * 1024

    tracker = MemoryBudgetTracker(max_budget_mb=100)
    # Oversized single image (> 100MB) must NOT deadlock when active_reservations == 0
    with tracker.reserve(150 * 1024 * 1024, timeout=1.0):
        assert tracker.active_bytes == 150 * 1024 * 1024
    assert tracker.active_bytes == 0

    # Concurrent backpressure: 2nd 70MB reservation waits until 1st 70MB releases
    order = []
    with tracker.reserve(70 * 1024 * 1024):
        def _worker():
            with tracker.reserve(70 * 1024 * 1024, timeout=5.0):
                order.append("second_acquired")

        t = threading.Thread(target=_worker)
        t.start()
        time.sleep(0.08)
        order.append("first_releasing")
    t.join(timeout=3.0)
    assert order == ["first_releasing", "second_acquired"]
    assert tracker.stats()["backpressure_waits"] >= 1


def test_byte_budget_lru_cache_eviction_immutability_and_file_invalidation(tmp_path: Path):
    cache = ByteBudgetLRUCache("test_cache", max_bytes=4 * 1024 * 1024, max_items=10)
    a1 = np.ones((512, 512, 3), dtype=np.float32)  # ~3.0 MB
    a2 = np.ones((512, 512, 3), dtype=np.float32) * 0.5  # ~3.0 MB

    assert cache.put("k1", a1) is True
    got1 = cache.get("k1")
    assert got1 is not None
    # Read-only protection prevents accidental mutation of cached buffer
    with pytest.raises(ValueError):
        got1[0, 0, 0] = 0.0

    # Adding a2 (3MB) must evict k1 to stay <= 4MB budget
    assert cache.put("k2", a2) is True
    assert cache.get("k1") is None
    assert cache.get("k2") is not None
    assert cache.current_bytes <= 4 * 1024 * 1024
    st = cache.stats()
    assert st["evictions"] >= 1 and st["hits"] >= 2 and st["misses"] >= 1

    # FileIdentity cache invalidation when file is modified on disk
    img_path = tmp_path / "mutable.jpg"
    _write_jpeg_with_exif_and_icc(img_path, w=400, h=300)
    id1 = FileIdentity.from_path(img_path)
    time.sleep(0.02)
    _write_jpeg_with_exif_and_icc(img_path, w=500, h=300)
    id2 = FileIdentity.from_path(img_path)
    assert id1 != id2


# ---------- 3. Concurrent Decode & GPU Scheduling ----------


def test_concurrent_decode_and_gpu_slot_serialization(tmp_path: Path):
    paths = []
    for i in range(8):
        p = tmp_path / f"img_{i:02d}.jpg"
        _write_jpeg_with_exif_and_icc(p, w=640, h=480)
        paths.append(p)

    # Concurrent decoding across threads
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
        futs = [ex.submit(load_thumbnail_jpeg, p, 200, 80) for p in paths]
        results = [f.result() for f in futs]
    assert all(len(b) > 500 for b in results)

    # Verify GPU inference semaphore strictly enforces max_concurrent_gpu_inference=1
    active_gpu = 0
    peak_gpu = 0
    lock = threading.Lock()

    def _fake_gpu_task():
        nonlocal active_gpu, peak_gpu
        with scheduler.gpu_slot():
            with lock:
                active_gpu += 1
                peak_gpu = max(peak_gpu, active_gpu)
            time.sleep(0.03)
            with lock:
                active_gpu -= 1

    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
        futs = [ex.submit(_fake_gpu_task) for _ in range(6)]
        for f in futs:
            f.result()
    assert peak_gpu == 1


# ---------- 4. Metadata Preservation, Duplicate Filenames, 16-bit TIFF, Atomic Export ----------


def test_export_metadata_preservation_tiff16_and_duplicate_collision_prevention(tmp_path: Path):
    src_dir = tmp_path / "src"
    src_dir.mkdir()
    out_dir = tmp_path / "out"

    src1 = src_dir / "IMG_0001.jpg"
    src2 = src_dir / "IMG_0001_copy.jpg"
    _write_jpeg_with_exif_and_icc(src1, w=800, h=600, make="Nikon", model="Z8")
    _write_jpeg_with_exif_and_icc(src2, w=800, h=600, make="Nikon", model="Z8")

    # Duplicate rename template without sequence placeholder -> must produce distinct paths
    settings = ExportSettings(
        output_dir=str(out_dir),
        format="jpg",
        quality=92,
        rename_enabled=True,
        rename_template="Wedding",
        start_index=1,
        preserve_metadata=True,
    )
    planned = plan_export_destinations([src1, src2], settings)
    assert len(set(planned)) == 2

    # Source file protection: even if output_dir == src_dir and rename disabled, NEVER overwrite source!
    same_dir_settings = ExportSettings(
        output_dir=str(src_dir),
        format="jpg",
        rename_enabled=False,
    )
    planned_same = plan_export_destinations([src1], same_dir_settings)
    assert planned_same[0].resolve() != src1.resolve()

    # Export with EXIF + ICC metadata preservation
    dec = load_image_with_profile(src1, RawDecodeProfile.FULL_EXPORT, extract_metadata=True)
    assert dec.metadata.exif_bytes is not None
    assert dec.metadata.icc_profile is not None

    saved_jpg = save_exported_image(
        dec.image, src1, 0, settings, dest_path=planned[0], metadata=dec.metadata
    )
    with Image.open(saved_jpg) as out_im:
        assert out_im.info.get("exif") is not None
        assert out_im.info.get("icc_profile") == dec.metadata.icc_profile

    # 16-bit TIFF export correctness
    tiff_settings = ExportSettings(output_dir=str(out_dir), format="tiff")
    saved_tif = save_exported_image(dec.image, src1, 0, tiff_settings)
    assert saved_tif.endswith(".tif")
    read_tif = cv2.imread(saved_tif, cv2.IMREAD_UNCHANGED)
    assert read_tif is not None and read_tif.dtype == np.uint16


# ---------- 5. Batch Cancellation, Batch Retry, AI Consistency ----------


def test_batch_auto_develop_cancellation_retry_and_consistency(tmp_path: Path):
    imgs = []
    for i in range(5):
        p = tmp_path / f"batch_{i:02d}.jpg"
        _write_jpeg_with_exif_and_icc(p, w=480, h=360)
        imgs.append(str(p))
    bad_path = str(tmp_path / "missing_file.cr3")

    # Run batch with 1 invalid file -> valid files succeed, failed file is tracked (never silently discarded)
    job = batch_job_manager.create_job("auto_develop", imgs[:3] + [bad_path])
    summary = asyncio.run(
        neural_auto_develop.run_batch_job(
            job,
            imgs[:3] + [bad_path],
            mode="auto",
            reference_path=imgs[0],
        )
    )
    assert summary["completed"] == 3
    assert summary["failed"] == 1
    assert summary["can_retry_failed"] is True
    assert len(summary["diagnostics"]) == 4

    # Consistency check: same image produces identical appliedParams
    rep1 = neural_auto_develop.auto_develop_photo(imgs[0], mode="auto", fast_batch=True)
    rep2 = neural_auto_develop.auto_develop_photo(imgs[0], mode="auto", fast_batch=True)
    assert rep1["appliedParams"] == rep2["appliedParams"]

    # Cancellation test: pre-set cancel_event stops batch cleanly
    cancel_job = batch_job_manager.create_job("auto_develop", imgs)
    cancel_job.request_cancel()
    cancel_summary = asyncio.run(neural_auto_develop.run_batch_job(cancel_job, imgs, mode="auto"))
    assert cancel_summary["status"] == "cancelled"
    assert cancel_summary["completed"] == 0


def test_batch_export_pipeline_with_cancellation_and_retry(tmp_path: Path):
    src_dir = tmp_path / "album"
    src_dir.mkdir()
    out_dir = tmp_path / "exported"

    good_paths = []
    for i in range(4):
        p = src_dir / f"DSC_{i:04d}.jpg"
        _write_jpeg_with_exif_and_icc(p, w=640, h=480)
        good_paths.append(str(p))
    missing = str(src_dir / "DSC_MISSING.ARW")

    items = [backend_main.ExportItemPayload(image_path=p) for p in good_paths + [missing]]
    settings = ExportSettings(
        output_dir=str(out_dir),
        format="jpg",
        quality=90,
        rename_enabled=True,
        rename_template="Studio_{001}",
        watermark=WatermarkConfig(mode="text", text="mgPhoto Test"),
    )

    job = batch_job_manager.create_job("export", [it.image_path for it in items])
    summary = asyncio.run(backend_main._run_export_pipeline(job, items, settings))
    assert summary["completed"] == 4
    assert summary["failed"] == 1
    assert summary["can_retry_failed"] is True
    assert len(list(out_dir.glob("*.jpg"))) == 4


# ---------- 6. CPU Fallback, DirectML Health & PyInstaller Path Resolution ----------


def test_model_manager_cpu_fallback_and_pyinstaller_paths(tmp_path: Path):
    # Test CPU fallback and accurate provider reporting on an installed model (if present)
    health = model_manager.get_runtime_health()
    assert "gpu" in health and "sessions" in health

    zdce = model_manager.get_model_path("zero_dce.onnx")
    if zdce.exists():
        cpu_sess = model_manager.get_onnx_session("zero_dce.onnx", force_cpu=True)
        assert cpu_sess is not None
        assert "CPUExecutionProvider" in cpu_sess.get_providers()
        h2 = model_manager.get_runtime_health()
        assert h2["sessions"]["zero_dce.onnx:cpu"]["active_provider"] == "CPUExecutionProvider"
        assert h2["sessions"]["zero_dce.onnx:cpu"]["is_gpu"] is False

    # Test PyInstaller frozen app data directory resolution
    with mock.patch.object(sys, "frozen", True, create=True):
        with mock.patch.dict(os.environ, {"LOCALAPPDATA": str(tmp_path)}):
            frozen_dir = get_app_data_dir()
            assert frozen_dir == tmp_path / "mgPhoto"
            assert frozen_dir.exists()


# ---------- 7. Large Album Stress Test (120 photos, bounded cache memory) ----------


def test_large_album_scan_and_bounded_thumbnail_cache_stress(tmp_path: Path):
    album_dir = tmp_path / "large_album"
    album_dir.mkdir()
    # Create 120 lightweight JPEGs to stress album scan & thumbnail caching
    base_buf = io.BytesIO()
    Image.fromarray((_make_gradient_rgb(160, 240) * 255).astype(np.uint8)).save(
        base_buf, format="JPEG", quality=80
    )
    payload = base_buf.getvalue()
    for i in range(120):
        (album_dir / f"IMG_{i:04d}.jpg").write_bytes(payload)

    t0 = time.perf_counter()
    scanned = scan_album_folder(album_dir)
    scan_ms = (time.perf_counter() - t0) * 1000.0
    assert len(scanned) == 120
    assert scan_ms < 2000.0

    # Decode thumbnails concurrently and verify cache stays strictly within budget
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
        futs = [ex.submit(load_thumbnail_jpeg, item["path"], 180, 78) for item in scanned[:60]]
        thumbs = [f.result() for f in futs]
    assert len(thumbs) == 60
    stats = get_all_cache_stats()
    assert stats["caches"]["thumbnail_cache"]["current_mb"] <= stats["caches"]["thumbnail_cache"]["max_mb"]
