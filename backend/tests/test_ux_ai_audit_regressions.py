"""Regression tests for mgPhoto UX Audit, Zero-Purple UI, Truthful AI Diagnostics & Scene Engine."""

from __future__ import annotations

import re
import sys
from pathlib import Path
from unittest.mock import patch

_BACKEND_DIR = str(Path(__file__).resolve().parents[1])
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from ai.auto_develop_engine import neural_auto_develop
from ai.model_manager import model_manager
from main import app


def _write_test_image(path: Path, rgb_u8: np.ndarray) -> str:
    bgr = cv2.cvtColor(rgb_u8, cv2.COLOR_RGB2BGR)
    cv2.imwrite(str(path), bgr, [cv2.IMWRITE_JPEG_QUALITY, 95])
    return str(path)


def test_zero_purple_ui_regression():
    """Verify no purple/violet/indigo/fuchsia UI accents remain outside legitimate HSL photo channels."""
    repo_root = Path(__file__).resolve().parents[2]
    src_dir = repo_root / "src"
    allowed_paths = {
        (src_dir / "types.ts").resolve(),
        (src_dir / "ai" / "types.ts").resolve(),
        (src_dir / "components" / "sliderGradients.ts").resolve(),
        (src_dir / "engine" / "colorScience.ts").resolve(),
        (src_dir / "engine" / "webglColorEngine.ts").resolve(),
    }
    pattern = re.compile(
        r"(purple|violet|fuchsia|indigo|#8B5CF6|#A855F7|#9333EA|#7C3AED|#6D28D9|#f5f3ff)",
        re.IGNORECASE,
    )
    violations = []
    for file_path in src_dir.rglob("*"):
        if not file_path.is_file() or file_path.suffix not in {".ts", ".tsx", ".css"}:
            continue
        if file_path.resolve() in allowed_paths:
            continue
        for idx, line in enumerate(file_path.read_text(encoding="utf-8").splitlines(), start=1):
            if pattern.search(line):
                # Only legitimate HSL channel label inside AdjustPanel.tsx is allowed
                if file_path.name == "AdjustPanel.tsx" and "Purple: { vi: 'Tím'" in line:
                    continue
                violations.append(f"{file_path.relative_to(repo_root)}:{idx}: {line.strip()}")
    assert not violations, "Found forbidden purple UI accents:\n" + "\n".join(violations)


def test_truthful_ai_diagnostics_endpoint():
    """GET /api/ai/diagnostics must distinguish installed, session_initialized, warmed_up, and actual_provider."""
    client = TestClient(app)
    res = client.get("/api/ai/diagnostics")
    assert res.status_code == 200
    body = res.json()
    assert "models" in body and isinstance(body["models"], list) and len(body["models"]) >= 5
    for entry in body["models"]:
        for key in (
            "filename",
            "role",
            "installed",
            "session_initialized",
            "warmed_up",
            "used_in_task",
            "actual_provider",
            "cpu_fallback",
            "last_error",
        ):
            assert key in entry
        if not entry["session_initialized"]:
            assert entry["actual_provider"] == "unloaded"


def test_scene_types_styles_and_explanation(tmp_path: Path):
    """Auto Develop supports new editing styles, scene_type override, and truthful Vietnamese explanation."""
    # Synthesize a warm, slightly dark indoor scene with strong vertical architectural lines
    img = np.full((320, 480, 3), (95, 72, 42), dtype=np.uint8)
    for x in range(40, 460, 60):
        cv2.rectangle(img, (x, 20), (x + 14, 300), (145, 110, 65), -1)
    cv2.rectangle(img, (180, 60), (300, 140), (225, 205, 175), -1)
    img_path = _write_test_image(tmp_path / "church_interior.jpg", img)

    rep_preserve = neural_auto_develop.auto_develop_photo(
        img_path,
        mode="preserve_original",
        scene_type="architecture",
        quality_mode="quick",
    )
    assert rep_preserve["sceneType"] == "architecture"
    assert "explanation" in rep_preserve
    exp = rep_preserve["explanation"]
    assert isinstance(exp["changesVi"], list) and len(exp["changesVi"]) >= 1
    assert isinstance(exp["affectedAreasVi"], list) and len(exp["affectedAreasVi"]) >= 1
    assert isinstance(exp["reasonVi"], str)
    assert isinstance(rep_preserve["modelDiagnostics"], list)

    rep_bright = neural_auto_develop.auto_develop_photo(
        img_path,
        mode="bright_clear",
        scene_type="auto",
        quality_mode="quick",
    )
    assert rep_bright["appliedParams"]["exposure"] >= rep_preserve["appliedParams"]["exposure"] - 0.25


def test_evaluate_candidate_reuses_precomputed_metrics():
    """Passing precomputed_metrics to evaluate_candidate avoids redundant extract_scene_metrics calls."""
    rgb = np.full((128, 128, 3), 0.45, dtype=np.float32)
    weights = {
        "technical": 0.25,
        "aesthetic": 0.22,
        "naturalColor": 0.20,
        "exposureBalance": 0.18,
        "detailPreservation": 0.15,
    }
    orig_m = neural_auto_develop.extract_scene_metrics(rgb)
    score_direct, m_direct, _ = neural_auto_develop.evaluate_candidate(
        rgb, orig_m, None, None, weights, run_neural=False
    )
    with patch.object(neural_auto_develop, "extract_scene_metrics", side_effect=AssertionError("Should not recompute")):
        score_cached, m_cached, _ = neural_auto_develop.evaluate_candidate(
            rgb, orig_m, None, None, weights, run_neural=False, precomputed_metrics=m_direct
        )
    assert score_cached == score_direct
    assert m_cached is m_direct
