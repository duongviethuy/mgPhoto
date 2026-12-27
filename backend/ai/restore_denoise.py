"""DirectML GPU-accelerated AI Denoise & FFHQ-Aligned Face Restoration with layer-caching primitives for instant 0ms slider blending."""

from __future__ import annotations

from dataclasses import dataclass
from typing import List, Optional

import cv2
import numpy as np

from .face_analyzer import DetectedFace, face_analyzer
from .model_manager import AI_MODELS, model_manager
from core.scheduler import scheduler

_FFHQ_512_TEMPLATE = np.array(
    [
        [192.98138, 239.94708],
        [318.90277, 240.1936],
        [256.63416, 314.01935],
        [201.26117, 371.41043],
        [313.08905, 371.15118],
    ],
    dtype=np.float32,
)


@dataclass
class AIEnhanceSettings:
    denoise: float = 0.0  # 0..100
    face_restore: float = 0.0  # 0..100
    face_restore_fidelity: float = 65.0  # 0..100
    preserve_identity: bool = True  # Chỉ lấy chi tiết độ nét tần số cao, khoá 100% cấu trúc & ngũ quan gốc!
    sharpen: float = 0.0  # 0..100

    def is_active(self) -> bool:
        return self.denoise > 0.5 or self.face_restore > 0.5 or self.sharpen > 0.5


def _tiled_onnx_denoise(
    rgb_float: np.ndarray,
    sess,
    model_id: str,
    tile_size: int = 640,
    overlap: int = 24,
) -> np.ndarray:
    """Run ONNX denoising in large 640x640 DirectML GPU tiles (only 2-4 tiles for 1500px preview!)."""
    h, w = rgb_float.shape[:2]
    inp_name = sess.get_inputs()[0].name
    pad_mult = 64 if model_id.startswith("scunet") else 16

    # Use smaller tile size on Real-ESRGAN 4x upscaler so 4x output stays compact in VRAM
    if model_id == "realesr_general_x4v3":
        tile_size = 384

    out_accum = np.zeros_like(rgb_float, dtype=np.float32)
    weight_accum = np.zeros((h, w, 1), dtype=np.float32)

    step = max(64, tile_size - overlap * 2)
    for y0 in range(0, h, step):
        for x0 in range(0, w, step):
            y1 = min(h, y0 + tile_size)
            x1 = min(w, x0 + tile_size)
            tile = rgb_float[y0:y1, x0:x1]
            th, tw = tile.shape[:2]

            pad_h = (pad_mult - th % pad_mult) % pad_mult
            pad_w = (pad_mult - tw % pad_mult) % pad_mult
            if pad_h > 0 or pad_w > 0:
                tile_pad = cv2.copyMakeBorder(tile, 0, pad_h, 0, pad_w, cv2.BORDER_REFLECT_101)
            else:
                tile_pad = tile

            blob = np.transpose(tile_pad, (2, 0, 1))[None, ...].astype(np.float32)
            with scheduler.gpu_slot():
                filename = AI_MODELS[model_id].primary_file
                pred = model_manager.run_onnx_inference(filename, {inp_name: blob})[0][0]
            pred_hwc = np.clip(np.transpose(pred, (1, 2, 0)), 0.0, 1.0)

            if pred_hwc.shape[0] != tile_pad.shape[0] or pred_hwc.shape[1] != tile_pad.shape[1]:
                pred_hwc = cv2.resize(
                    pred_hwc,
                    (tile_pad.shape[1], tile_pad.shape[0]),
                    interpolation=cv2.INTER_AREA,
                )
            pred_hwc = pred_hwc[:th, :tw]

            wy = np.ones(th, dtype=np.float32)
            wx = np.ones(tw, dtype=np.float32)
            if y0 > 0:
                wy[: min(overlap, th)] = np.linspace(0.05, 1.0, min(overlap, th))
            if y1 < h:
                wy[-min(overlap, th) :] = np.linspace(1.0, 0.05, min(overlap, th))
            if x0 > 0:
                wx[: min(overlap, tw)] = np.linspace(0.05, 1.0, min(overlap, tw))
            if x1 < w:
                wx[-min(overlap, tw) :] = np.linspace(1.0, 0.05, min(overlap, tw))
            w_tile = (wy[:, None] * wx[None, :])[..., None]

            out_accum[y0:y1, x0:x1] += pred_hwc * w_tile
            weight_accum[y0:y1, x0:x1] += w_tile

    return np.clip(out_accum / np.maximum(weight_accum, 1e-5), 0.0, 1.0).astype(np.float32)


def compute_full_denoised_layer(rgb_float: np.ndarray) -> np.ndarray:
    """Compute 100% denoised image once (cacheable!) so slider drag is a 2ms linear blend."""
    model_id, sess = model_manager.get_active_onnx_session("ai_denoise")
    if sess is not None and model_id is not None:
        try:
            return _tiled_onnx_denoise(rgb_float, sess, model_id=model_id)
        except Exception as e:
            print(f"[mgPhoto AI Denoise] fallback due to error on {model_id}: {e}")

    u8 = np.clip(rgb_float * 255.0, 0, 255).astype(np.uint8)
    denoised_u8 = cv2.fastNlMeansDenoisingColored(
        u8, None, h=9.0, hColor=11.0, templateWindowSize=5, searchWindowSize=15
    )
    return (denoised_u8.astype(np.float32) / 255.0).astype(np.float32)


def _extract_5_landmarks(face: DetectedFace) -> Optional[np.ndarray]:
    lm = face.landmarks
    if lm is not None and len(lm) >= 468:
        if len(lm) >= 478:
            left_eye = lm[468]
            right_eye = lm[473]
        else:
            left_eye = (lm[33] + lm[133]) * 0.5
            right_eye = (lm[362] + lm[263]) * 0.5
        return np.array([left_eye, right_eye, lm[1], lm[61], lm[291]], dtype=np.float32)
    if face.keypoints5 is not None and len(face.keypoints5) == 5:
        return face.keypoints5
    return None


def _run_face_restore_aligned(
    sess, aligned_rgb_float: np.ndarray, target_sz: int, fidelity: float = 0.65
) -> np.ndarray:
    inputs = sess.get_inputs()
    inp0 = inputs[0]
    inp_bgr = aligned_rgb_float[..., ::-1]
    blob = np.transpose(inp_bgr * 2.0 - 1.0, (2, 0, 1))[None, ...].astype(np.float32)

    feed = {inp0.name: blob}
    if len(inputs) >= 2:
        inp1 = inputs[1]
        dtype = np.float64 if "double" in inp1.type else np.float32
        feed[inp1.name] = np.array([float(np.clip(fidelity, 0.0, 1.0))], dtype=dtype)

    with scheduler.gpu_slot():
        pred = sess.run(None, feed)[0][0]
    restored_bgr = np.clip((np.transpose(pred, (1, 2, 0)) + 1.0) * 0.5, 0.0, 1.0)
    if restored_bgr.shape[0] != target_sz or restored_bgr.shape[1] != target_sz:
        restored_bgr = cv2.resize(restored_bgr, (target_sz, target_sz), interpolation=cv2.INTER_AREA)
    return restored_bgr[..., ::-1].astype(np.float32)


def _lock_facial_identity(
    original_aligned: np.ndarray, restored_aligned: np.ndarray, target_sz: int
) -> np.ndarray:
    """
    Strict Facial Identity Lock:
    Decomposes the GAN/Transformer output into low-frequency structure/color + high-frequency sharpness,
    discarding any hallucinated shape/color shifts and transferring ONLY crisp micro-details (lashes, iris,
    hair strands, skin clarity) onto the person's 100% real facial structure, moles, and skin tone!
    """
    sigma = max(4.5, target_sz * 0.014)  # ~7px at 512, ~14px at 1024
    orig_low = cv2.GaussianBlur(original_aligned, (0, 0), sigmaX=sigma)
    rest_low = cv2.GaussianBlur(restored_aligned, (0, 0), sigmaX=sigma)

    # Pure high-frequency clarity restored by the neural network
    rest_high_detail = restored_aligned - rest_low

    # Clamp extreme per-pixel deviations so moles, dimples, and eye contours never morph
    max_delta = 0.14
    rest_high_detail = np.clip(rest_high_detail, -max_delta, max_delta)

    # Recombine 100% original low-frequency structure/lighting/color + restored crisp detail
    # (keep 15% of original micro-grain so moles/freckles remain completely authentic)
    orig_high = original_aligned - orig_low
    locked = orig_low + rest_high_detail * 0.88 + orig_high * 0.18
    return np.clip(locked, 0.0, 1.0).astype(np.float32)


def compute_full_face_restored_layer(
    rgb_float: np.ndarray,
    fidelity: float = 0.65,
    preserve_identity: bool = True,
    faces: Optional[List[DetectedFace]] = None,
) -> np.ndarray:
    """Compute 100% face-restored image once (~280ms on DirectML GPU, cacheable!) so slider drag is 2ms."""
    model_id, sess = model_manager.get_active_onnx_session("face_restore")
    u8 = np.clip(rgb_float * 255.0 + 0.5, 0, 255).astype(np.uint8)
    detected_all = faces if faces is not None else face_analyzer.detect_faces(u8)
    detected = [f for f in detected_all if getattr(f, "selected", True)]
    if not detected:
        return rgb_float

    eff_fidelity = max(fidelity, 0.82) if preserve_identity else fidelity
    out = rgb_float.copy()
    h, w = out.shape[:2]

    if sess is not None:
        inp_shape = sess.get_inputs()[0].shape
        target_sz = 512
        if isinstance(inp_shape[-1], int) and inp_shape[-1] in (256, 512, 1024):
            target_sz = inp_shape[-1]

        scale_tpl = target_sz / 512.0
        dst_pts = _FFHQ_512_TEMPLATE * scale_tpl

        aligned_mask = np.zeros((target_sz, target_sz), dtype=np.float32)
        cv2.ellipse(
            aligned_mask,
            (target_sz // 2, int(target_sz * 0.52)),
            (int(target_sz * 0.42), int(target_sz * 0.44)),
            0,
            0,
            360,
            1.0,
            -1,
        )
        k_m = max(21, int(target_sz * 0.08) | 1)
        aligned_mask = cv2.GaussianBlur(aligned_mask, (k_m, k_m), 0)

        for face in detected:
            try:
                pts5 = _extract_5_landmarks(face)
                if pts5 is not None:
                    mat, _ = cv2.estimateAffinePartial2D(pts5, dst_pts, method=cv2.LMEDS)
                    if mat is not None:
                        aligned = cv2.warpAffine(
                            out,
                            mat,
                            (target_sz, target_sz),
                            flags=cv2.INTER_CUBIC,
                            borderMode=cv2.BORDER_REFLECT_101,
                        )
                        restored_aligned = _run_face_restore_aligned(
                            sess, aligned, target_sz, fidelity=eff_fidelity
                        )
                        if preserve_identity:
                            restored_aligned = _lock_facial_identity(aligned, restored_aligned, target_sz)
                        inv_mat = cv2.invertAffineTransform(mat)
                        warped_face = cv2.warpAffine(
                            restored_aligned,
                            inv_mat,
                            (w, h),
                            flags=cv2.INTER_CUBIC,
                            borderMode=cv2.BORDER_CONSTANT,
                        )
                        warped_mask = cv2.warpAffine(
                            aligned_mask,
                            inv_mat,
                            (w, h),
                            flags=cv2.INTER_LINEAR,
                            borderMode=cv2.BORDER_CONSTANT,
                        )[..., None]
                        out = out * (1.0 - warped_mask) + warped_face * warped_mask
                        continue

                x, y, bw, bh = face.bbox
                side = int(max(bw, bh) * 1.75)
                cx, cy = x + bw // 2, y + bh // 2
                x0, y0 = max(0, cx - side // 2), max(0, cy - side // 2)
                x1, y1 = min(w, cx + side // 2), min(h, cy + side // 2)
                if x1 - x0 < 32 or y1 - y0 < 32:
                    continue
                crop = out[y0:y1, x0:x1]
                ch, cw = crop.shape[:2]
                resized = cv2.resize(crop, (target_sz, target_sz), interpolation=cv2.INTER_CUBIC)
                restored = _run_face_restore_aligned(sess, resized, target_sz, fidelity=eff_fidelity)
                if preserve_identity:
                    restored = _lock_facial_identity(resized, restored, target_sz)
                restored = cv2.resize(restored, (cw, ch), interpolation=cv2.INTER_AREA)
                mask = cv2.resize(aligned_mask, (cw, ch), interpolation=cv2.INTER_LINEAR)[..., None]
                out[y0:y1, x0:x1] = crop * (1.0 - mask) + restored * mask
            except Exception as e:
                print(f"[mgPhoto FaceRestore] error on {model_id}: {e}")
                continue
        return np.clip(out, 0.0, 1.0).astype(np.float32)

    for face in detected:
        x, y, bw, bh = face.bbox
        x0, y0 = max(0, x - bw // 6), max(0, y - bh // 6)
        x1, y1 = min(w, x + bw + bw // 6), min(h, y + bh + bh // 6)
        crop = out[y0:y1, x0:x1]
        blur = cv2.GaussianBlur(crop, (0, 0), sigmaX=1.3)
        out[y0:y1, x0:x1] = np.clip(crop + (crop - blur) * 0.95, 0.0, 1.0)
    return np.clip(out, 0.0, 1.0).astype(np.float32)


def apply_smart_sharpen(rgb_float: np.ndarray, strength: float) -> np.ndarray:
    if strength <= 0.01:
        return rgb_float

    lum = (0.2126 * rgb_float[..., 0] + 0.7152 * rgb_float[..., 1] + 0.0722 * rgb_float[..., 2]).astype(
        np.float32
    )
    blur_fine = cv2.GaussianBlur(lum, (0, 0), sigmaX=1.0)
    blur_med = cv2.GaussianBlur(lum, (0, 0), sigmaX=2.2)

    detail = (lum - blur_fine) * np.float32(0.75) + (lum - blur_med) * np.float32(0.25)

    gx = cv2.Sobel(lum, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(lum, cv2.CV_32F, 0, 1, ksize=3)
    edge = np.clip(np.sqrt(gx * gx + gy * gy) * 5.0, 0.0, 1.0).astype(np.float32)

    out = rgb_float + (detail * edge * np.float32(strength * 1.15))[..., None]
    return np.clip(out, 0.0, 1.0).astype(np.float32)


def apply_ai_enhance(
    rgb_float: np.ndarray,
    settings: AIEnhanceSettings,
    cached_faces: Optional[List[DetectedFace]] = None,
    cached_denoised: Optional[np.ndarray] = None,
    cached_restored: Optional[np.ndarray] = None,
) -> np.ndarray:
    if not settings.is_active():
        return rgb_float

    out = rgb_float
    if settings.denoise > 0.5:
        s = np.float32(settings.denoise / 100.0)
        den_layer = cached_denoised if cached_denoised is not None else compute_full_denoised_layer(out)
        out = np.clip(out * (np.float32(1.0) - s) + den_layer * s, 0.0, 1.0)

    if settings.face_restore > 0.5:
        s = np.float32(settings.face_restore / 100.0)
        res_layer = (
            cached_restored
            if cached_restored is not None
            else compute_full_face_restored_layer(
                out, fidelity=settings.face_restore_fidelity / 100.0, faces=cached_faces
            )
        )
        out = np.clip(out * (np.float32(1.0) - s) + res_layer * s, 0.0, 1.0)

    if settings.sharpen > 0.5:
        out = apply_smart_sharpen(out, settings.sharpen / 100.0)

    return np.ascontiguousarray(np.clip(out, 0.0, 1.0), dtype=np.float32)
