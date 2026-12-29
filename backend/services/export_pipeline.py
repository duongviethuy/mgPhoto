"""Pipeline xuất ảnh hàng loạt 3 tầng kiểu Producer-Consumer có giới hạn RAM (Backpressure).

Kiến trúc 3 tầng chạy song song có kiểm soát bộ nhớ:
  - Tầng 1 (Decode Pool + MemoryBudget): Giải mã RAW 16-bit full-res vào Linear Rec.2020 + EXIF/ICC
  - Tầng 2 (Process Pool):               Chạy AI + Color Engine Linear Rec.2020 + Local Masks + 3D LUT
  - Tầng 3 (Encode/Disk Pool):           Chuyển đổi ICC đích, nén 8/16-bit JPEG/PNG/TIFF & ghi atomic

NOTE (Tối ưu cho mọi máy từ 4GB RAM đến Workstation):
- Hàng đợi `decoded_q` và `rendered_q` giới hạn tối đa `q_bound` (2..4 ảnh) kết hợp `memory_tracker`
  đảm bảo ảnh RAW 24–60MP không bao giờ chất đống trong RAM gây tràn bộ nhớ.
- Giải phóng `del img` / `del processed` và `memory_tracker.release()` nằm trong `finally`
  để kể cả khi người dùng bấm Hủy (Cancel) giữa chừng, RAM vẫn được trả về tức thì.
"""

from __future__ import annotations

import asyncio
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

from core.batch_jobs import BatchJob
from core.exporter import (
    ExportSettings,
    PreparedWatermark,
    plan_export_destinations,
    save_exported_image,
)
from core.image_io import ImageMetadata, RawDecodeProfile, RawQualityMode, load_image_with_profile
from core.memory_manager import estimate_file_memory_bytes, memory_tracker
from core.scheduler import scheduler
from schemas import ExportItemPayload
from services.render_pipeline import extract_raw_wb_from_xmp, process_single_image
from services.storage_service import broadcast_event


async def run_export_pipeline(
    job: BatchJob,
    items: List[ExportItemPayload],
    settings: ExportSettings,
) -> Dict[str, Any]:
    """Thực thi tiến trình xuất hàng loạt với cập nhật tiến độ thời gian thực qua WebSocket."""
    job.mark_started()
    await broadcast_event(job.to_progress_event())

    # Lập trước danh sách đường dẫn đích duy nhất (chống trùng tên & chống ghi đè ảnh gốc)
    destinations = plan_export_destinations([it.image_path for it in items], settings)
    prepared_wm = PreparedWatermark(settings.watermark)

    # Số worker tự thích nghi theo cấu hình CPU & RAM của thiết bị hiện tại
    raw_workers = max(1, scheduler.effective_raw_concurrency())
    proc_workers = max(1, scheduler.effective_cpu_concurrency())
    enc_workers = max(1, scheduler.effective_raw_concurrency())
    q_bound = max(2, min(4, scheduler.effective_in_flight_limit()))

    in_q: asyncio.Queue[Optional[Tuple[int, ExportItemPayload, Path]]] = asyncio.Queue()
    decoded_q: asyncio.Queue[
        Optional[
            Tuple[
                int,
                ExportItemPayload,
                Path,
                Optional[np.ndarray],
                Optional[ImageMetadata],
                int,
                float,
                Optional[str],
            ]
        ]
    ] = asyncio.Queue(maxsize=q_bound)
    rendered_q: asyncio.Queue[
        Optional[
            Tuple[
                int,
                ExportItemPayload,
                Path,
                Optional[np.ndarray],
                Optional[ImageMetadata],
                int,
                float,
                Optional[str],
            ]
        ]
    ] = asyncio.Queue(maxsize=q_bound)

    for idx, (item, dest) in enumerate(zip(items, destinations)):
        await in_q.put((idx, item, dest))
    for _ in range(raw_workers):
        await in_q.put(None)

    qmode = RawQualityMode.BALANCED if settings.quality_mode == "balanced" else RawQualityMode.MAXIMUM

    async def _decode_stage() -> None:
        while True:
            entry = await in_q.get()
            if entry is None:
                break
            idx, item, dest = entry
            if job.cancel_event.is_set():
                continue

            t0 = time.perf_counter()
            job.update_stage(item.image_path, "decoding_raw")
            await broadcast_event(job.to_progress_event())

            est_bytes = estimate_file_memory_bytes(
                item.image_path,
                profile=RawDecodeProfile.FULL_EXPORT,
                target_size=settings.max_long_edge if settings.max_long_edge > 0 else None,
                working_copies=2.0,
            )
            reserved = 0
            try:
                scheduler.check_memory_pressure()
                reserved = await scheduler.run_cpu(
                    memory_tracker.acquire, est_bytes, 60.0, job.cancel_event
                )

                def _do_decode():
                    raw_wb_mode, raw_wb_kelvin, raw_wb_tint = extract_raw_wb_from_xmp(item.xmp_params)
                    res = load_image_with_profile(
                        item.image_path,
                        profile=RawDecodeProfile.FULL_EXPORT,
                        target_size=settings.max_long_edge if settings.max_long_edge > 0 else None,
                        output_bit_depth=32,
                        quality_mode=qmode,
                        use_cache=False,
                        extract_metadata=True,
                        cancel_event=job.cancel_event,
                        output_color_space="linear_rec2020",
                        assumed_input_profile=settings.assumed_input_profile,
                        raw_wb_mode=raw_wb_mode,
                        raw_wb_kelvin=raw_wb_kelvin,
                        raw_wb_tint=raw_wb_tint,
                    )
                    return res.image, res.metadata

                img, meta = await scheduler.run_raw_decode(_do_decode)
                await decoded_q.put(
                    (idx, item, dest, img, meta, reserved, (time.perf_counter() - t0) * 1000.0, None)
                )
            except Exception as e:
                if reserved > 0:
                    memory_tracker.release(reserved)
                await decoded_q.put(
                    (idx, item, dest, None, None, 0, (time.perf_counter() - t0) * 1000.0, str(e))
                )

    async def _process_stage() -> None:
        while True:
            entry = await decoded_q.get()
            if entry is None:
                break
            idx, item, dest, img, meta, reserved, prev_ms, err = entry
            if job.cancel_event.is_set():
                if reserved > 0:
                    memory_tracker.release(reserved)
                del img
                continue

            if err is not None or img is None:
                job.mark_item_failed(
                    item.image_path,
                    err or "RAW decode failed",
                    stage="decoding_raw",
                    elapsed_ms=prev_ms,
                    retry_payload=item,
                )
                await broadcast_event(job.to_progress_event())
                continue

            t1 = time.perf_counter()
            needs_ai = bool(
                item.beauty.enabled
                or item.enhance.denoise > 0.5
                or item.enhance.face_restore > 0.5
            )
            job.update_stage(item.image_path, "ai_and_color" if needs_ai else "color_grading")
            try:
                def _do_process():
                    processed, _ = process_single_image(
                        image_path=item.image_path,
                        preset_id=item.preset_id,
                        xmp_params=item.xmp_params,
                        local_masks=item.masks,
                        lut3d=item.lut3d,
                        adjust_p=item.adjust,
                        beauty_p=item.beauty,
                        enhance_p=item.enhance,
                        max_edge=settings.max_long_edge if settings.max_long_edge > 0 else 0,
                        detect_faces=False,
                        use_cache=False,
                        predecoded_img=img,
                        predecoded_is_linear_rec2020=True,
                        output_linear_rec2020=True,
                        assumed_input_profile=settings.assumed_input_profile,
                        quality_mode=settings.quality_mode,
                    )
                    return processed

                processed = await scheduler.run_cpu(_do_process)
                del img
                await rendered_q.put(
                    (
                        idx,
                        item,
                        dest,
                        processed,
                        meta,
                        reserved,
                        prev_ms + (time.perf_counter() - t1) * 1000.0,
                        None,
                    )
                )
            except Exception as e:
                del img
                if reserved > 0:
                    memory_tracker.release(reserved)
                job.mark_item_failed(
                    item.image_path,
                    str(e),
                    stage="ai_and_color" if needs_ai else "color_grading",
                    elapsed_ms=prev_ms + (time.perf_counter() - t1) * 1000.0,
                    retry_payload=item,
                )
                await broadcast_event(job.to_progress_event())

    async def _encode_stage() -> None:
        while True:
            entry = await rendered_q.get()
            if entry is None:
                break
            idx, item, dest, processed, meta, reserved, prev_ms, err = entry
            try:
                if job.cancel_event.is_set() or processed is None:
                    continue
                t2 = time.perf_counter()
                job.update_stage(item.image_path, "encoding_disk")
                out_path = await scheduler.run_encode_io(
                    save_exported_image,
                    processed,
                    item.image_path,
                    idx,
                    settings,
                    dest_path=dest,
                    prepared_watermark=prepared_wm,
                    metadata=meta,
                    is_linear_rec2020=True,
                )
                total_ms = prev_ms + (time.perf_counter() - t2) * 1000.0
                job.mark_item_completed(
                    item.image_path,
                    elapsed_ms=total_ms,
                    output_path=out_path,
                )
                await broadcast_event(job.to_progress_event())
            except Exception as e:
                job.mark_item_failed(
                    item.image_path,
                    str(e),
                    stage="encoding_disk",
                    elapsed_ms=prev_ms,
                    retry_payload=item,
                )
                await broadcast_event(job.to_progress_event())
            finally:
                del processed
                if reserved > 0:
                    memory_tracker.release(reserved)

    dec_tasks = [asyncio.create_task(_decode_stage()) for _ in range(raw_workers)]
    proc_tasks = [asyncio.create_task(_process_stage()) for _ in range(proc_workers)]
    enc_tasks = [asyncio.create_task(_encode_stage()) for _ in range(enc_workers)]

    await asyncio.gather(*dec_tasks)
    for _ in range(proc_workers):
        await decoded_q.put(None)
    await asyncio.gather(*proc_tasks)
    for _ in range(enc_workers):
        await rendered_q.put(None)
    await asyncio.gather(*enc_tasks)

    job.mark_finished(cancelled=job.cancel_event.is_set())
    await broadcast_event(job.to_progress_event())
    return job.to_summary(include_results=False)
