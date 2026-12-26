"""Unified Batch Job Manager for Auto Develop and Batch Export workloads.

Tracks job lifecycle, per-stage progress, cancellation, retry of failed items,
per-image diagnostics, and final processing summaries.
"""

from __future__ import annotations

import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional


@dataclass
class BatchItemDiagnostic:
    image_path: str
    status: str = "pending"  # pending | running | completed | failed | cancelled
    stage: str = "queued"
    elapsed_ms: float = 0.0
    error: Optional[str] = None
    output_path: Optional[str] = None
    extra: Dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "image_path": self.image_path,
            "file_name": Path(self.image_path).name,
            "status": self.status,
            "stage": self.stage,
            "elapsed_ms": round(self.elapsed_ms, 1),
            "error": self.error,
            "output_path": self.output_path,
            **self.extra,
        }


@dataclass
class BatchJob:
    job_id: str
    job_type: str  # "auto_develop" | "export"
    total: int
    status: str = "queued"  # queued | running | completed | cancelled | failed
    completed: int = 0
    failed: int = 0
    current_image: str = ""
    current_stage: str = "queued"
    created_at: float = field(default_factory=time.time)
    started_at: Optional[float] = None
    finished_at: Optional[float] = None
    cancel_event: threading.Event = field(default_factory=threading.Event, repr=False)
    diagnostics: Dict[str, BatchItemDiagnostic] = field(default_factory=dict)
    results: List[Dict[str, Any]] = field(default_factory=list)
    failed_items: List[Any] = field(default_factory=list)
    metadata: Dict[str, Any] = field(default_factory=dict)
    _lock: threading.RLock = field(default_factory=threading.RLock, repr=False)

    @property
    def percent(self) -> float:
        if self.total <= 0:
            return 100.0
        done = self.completed + self.failed
        return round(min(100.0, (done / float(self.total)) * 100.0), 1)

    @property
    def elapsed_sec(self) -> float:
        if self.started_at is None:
            return 0.0
        end = self.finished_at if self.finished_at is not None else time.time()
        return round(max(0.0, end - self.started_at), 2)

    def mark_started(self) -> None:
        with self._lock:
            self.status = "running"
            self.started_at = time.time()

    def update_stage(self, image_path: str, stage: str) -> None:
        with self._lock:
            self.current_image = Path(image_path).name
            self.current_stage = stage
            diag = self.diagnostics.get(image_path)
            if diag is not None and diag.status not in ("completed", "failed"):
                diag.status = "running"
                diag.stage = stage

    def mark_item_completed(
        self,
        image_path: str,
        elapsed_ms: float,
        output_path: Optional[str] = None,
        result_payload: Optional[Dict[str, Any]] = None,
        extra: Optional[Dict[str, Any]] = None,
    ) -> None:
        with self._lock:
            self.completed += 1
            diag = self.diagnostics.get(image_path)
            if diag is None:
                diag = BatchItemDiagnostic(image_path=image_path)
                self.diagnostics[image_path] = diag
            diag.status = "completed"
            diag.stage = "done"
            diag.elapsed_ms = elapsed_ms
            diag.error = None
            diag.output_path = output_path
            if extra:
                diag.extra.update(extra)
            if result_payload is not None:
                self.results.append(result_payload)

    def mark_item_failed(
        self,
        image_path: str,
        error: str,
        stage: str,
        elapsed_ms: float = 0.0,
        retry_payload: Any = None,
    ) -> None:
        with self._lock:
            self.failed += 1
            diag = self.diagnostics.get(image_path)
            if diag is None:
                diag = BatchItemDiagnostic(image_path=image_path)
                self.diagnostics[image_path] = diag
            diag.status = "failed"
            diag.stage = stage
            diag.elapsed_ms = elapsed_ms
            diag.error = error
            if retry_payload is not None:
                self.failed_items.append(retry_payload)

    def mark_finished(self, cancelled: bool = False) -> None:
        with self._lock:
            self.finished_at = time.time()
            if cancelled:
                self.status = "cancelled"
                self.current_stage = "cancelled"
                for diag in self.diagnostics.values():
                    if diag.status in ("pending", "running"):
                        diag.status = "cancelled"
                        diag.stage = "cancelled"
            elif self.failed > 0 and self.completed == 0:
                self.status = "failed"
                self.current_stage = "failed"
            else:
                self.status = "completed"
                self.current_stage = "done"

    def request_cancel(self) -> None:
        self.cancel_event.set()

    def to_progress_event(self, event_type: Optional[str] = None) -> Dict[str, Any]:
        with self._lock:
            ev_type = event_type or (
                "export_progress" if self.job_type == "export" else "auto_develop_progress"
            )
            # Backward-compatible status value for existing frontend ExportModal ("done" vs "completed")
            compat_status = "done" if self.status == "completed" else self.status
            errors = [
                f"{Path(d.image_path).name}: {d.error}"
                for d in self.diagnostics.values()
                if d.status == "failed" and d.error
            ]
            return {
                "type": ev_type,
                "job_id": self.job_id,
                "job_type": self.job_type,
                "status": compat_status,
                "current": self.completed + self.failed,
                "completed": self.completed,
                "failed": self.failed,
                "total": self.total,
                "current_file": self.current_image,
                "stage": self.current_stage,
                "percent": self.percent,
                "exported_count": self.completed,
                "errors": errors,
                "elapsed_sec": self.elapsed_sec,
                **self.metadata,
            }

    def to_summary(self, include_results: bool = True) -> Dict[str, Any]:
        with self._lock:
            summary = self.to_progress_event()
            summary["diagnostics"] = [d.to_dict() for d in self.diagnostics.values()]
            summary["can_retry_failed"] = len(self.failed_items) > 0
            if include_results:
                summary["results"] = list(self.results)
            return summary


class BatchJobManager:
    """Tracks active and recent batch jobs with cancellation and retry support."""

    def __init__(self, max_history: int = 32):
        self._lock = threading.RLock()
        self._jobs: Dict[str, BatchJob] = {}
        self._order: List[str] = []
        self._max_history = max_history

    def create_job(
        self,
        job_type: str,
        image_paths: List[str],
        metadata: Optional[Dict[str, Any]] = None,
    ) -> BatchJob:
        job_id = f"{job_type}_{uuid.uuid4().hex[:10]}"
        diags = {p: BatchItemDiagnostic(image_path=p) for p in image_paths}
        job = BatchJob(
            job_id=job_id,
            job_type=job_type,
            total=len(image_paths),
            diagnostics=diags,
            metadata=dict(metadata or {}),
        )
        with self._lock:
            self._jobs[job_id] = job
            self._order.append(job_id)
            while len(self._order) > self._max_history:
                old_id = self._order.pop(0)
                old = self._jobs.get(old_id)
                if old and old.status not in ("running", "queued"):
                    self._jobs.pop(old_id, None)
        return job

    def get_job(self, job_id: str) -> Optional[BatchJob]:
        with self._lock:
            return self._jobs.get(job_id)

    def get_active_job(self, job_type: Optional[str] = None) -> Optional[BatchJob]:
        with self._lock:
            for jid in reversed(self._order):
                job = self._jobs.get(jid)
                if job and job.status in ("queued", "running"):
                    if job_type is None or job.job_type == job_type:
                        return job
            return None

    def list_jobs(self, job_type: Optional[str] = None) -> List[Dict[str, Any]]:
        with self._lock:
            out = []
            for jid in reversed(self._order):
                job = self._jobs.get(jid)
                if job and (job_type is None or job.job_type == job_type):
                    out.append(job.to_progress_event())
            return out

    def cancel_job(self, job_id: str) -> bool:
        job = self.get_job(job_id)
        if job is None:
            return False
        job.request_cancel()
        return True

    def cancel_all_active(self) -> int:
        count = 0
        with self._lock:
            for job in self._jobs.values():
                if job.status in ("queued", "running"):
                    job.request_cancel()
                    count += 1
        return count


batch_job_manager = BatchJobManager()
