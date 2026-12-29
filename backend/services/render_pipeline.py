"""Pipeline xử lý ảnh đơn đa tầng có bộ đệm AI + hệ màu chuẩn Linear Rec.2020 / OKLab.

Thứ tự xử lý chuẩn (đồng bộ tuyệt đối giữa Xem trước & Xuất ảnh độ phân giải gốc):
  1. Giải mã RAW 16-bit (theo WB cảm biến) hoặc ảnh tiêu chuẩn có quản lý ICC -> Cắt & Xoay
  2. AI Khử nhiễu (cached 100% layer -> kéo thanh trượt chỉ tốn ~2ms)
  3. AI Phục hồi khuôn mặt (cached delta -> kéo thanh trượt ~2ms)
  4. AI Làm đẹp chân dung (cached mặt & BiSeNet masks -> ~20ms)
  5. Làm nét thông minh (Smart Sharpen)
  6. Xử lý màu chuẩn trong Linear Rec.2020 + OKLab (Camera Profile, Bradford WB, Exposure/Tone,
     Presence, Calibration, Monotone PCHIP Curves, 8-Channel HSL, 3D Point Color, 3-Way Grading)
  7. Mặt nạ cục bộ không phá hủy (Radial / Rectangle / Linear Gradient) trong Linear Rec.2020
  8. Bộ màu 3D `.cube` LUT bằng nội suy tam tuyến tính (trilinear) trùng khớp WebGL2 sampler3D

NOTE (Hiệu năng & dải màu rộng):
- Khi chạy tầng AI trên dữ liệu Linear Rec.2020, ta trích phần dải màu vượt sRGB (`wide_gamut_residual`)
  và cộng trả lại sau bước AI để ảnh xuất Adobe RGB / Display P3 / ProPhoto không bị mất dải màu.
"""

from __future__ import annotations

import base64
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

from ai.face_analyzer import face_analyzer
from ai.model_manager import model_manager
from ai.portrait_beauty import PortraitBeautySettings, apply_portrait_beauty
from ai.restore_denoise import (
    AIEnhanceSettings,
    apply_smart_sharpen,
    compute_full_denoised_layer,
    compute_full_face_restored_layer,
)
from core.cache_manager import (
    denoise_layer_cache,
    face_mask_cache,
    face_restore_cache,
    preset_render_cache,
)
from core.color_engine import (
    QuickAdjustments,
    apply_3d_lut_trilinear,
    apply_quick_adjustments_only,
    apply_xmp_preset_only,
)
from core.crop_transform import apply_crop_and_rotate
from core.icc_manager import (
    M_LIN_REC2020_TO_SRGB,
    M_LIN_SRGB_TO_REC2020,
    apply_3x3,
    gamut_compress_oklab_linear_rgb,
    srgb_eotf,
    srgb_oetf,
)
from core.image_io import FileIdentity, RawDecodeProfile, load_image_rgb_float
from core.local_masks import apply_local_masks
from core.scheduler import scheduler
from core.xmp_parser import preset_from_override
from schemas import (
    AdjustPayload,
    BeautyPayload,
    EnhancePayload,
    LocalMaskPayload,
    Lut3DPayload,
)
from services.storage_service import get_cached_preset


def decode_lut3d_payload(lut_p: Optional[Lut3DPayload]) -> Optional[Tuple[np.ndarray, int, float]]:
    """Giải mã mảng float32 RGB của bộ màu 3D .cube từ Base64 do frontend gửi lên."""
    if lut_p is None or lut_p.size < 2 or lut_p.strength <= 0.05 or not lut_p.float_rgb_base64:
        return None
    try:
        raw = base64.b64decode(lut_p.float_rgb_base64)
        arr = np.frombuffer(raw, dtype=np.float32)
        expected = int(lut_p.size) ** 3 * 3
        if arr.size < expected:
            return None
        return (arr[:expected].copy(), int(lut_p.size), float(lut_p.strength))
    except Exception:
        return None


def extract_raw_wb_from_xmp(xmp_params: Optional[Dict[str, Any]]) -> Tuple[str, Optional[float], float]:
    """Trích chế độ cân bằng trắng RAW (`as_shot`, `auto`, `custom` + Kelvin) từ bộ thông số XMP."""
    if not xmp_params:
        return ("as_shot", None, 0.0)
    wb_mode = str(xmp_params.get("wb_mode", "as_shot") or "as_shot").strip().lower()
    if wb_mode == "as_shot":
        return ("as_shot", None, 0.0)
    wb_kelvin = float(xmp_params.get("wb_kelvin", 5500.0) or 5500.0)
    return (wb_mode, wb_kelvin, 0.0)


def process_single_image(
    image_path: str,
    preset_id: Optional[str],
    adjust_p: AdjustPayload,
    beauty_p: BeautyPayload,
    enhance_p: EnhancePayload,
    xmp_params: Optional[Dict[str, Any]] = None,
    local_masks: Optional[List[LocalMaskPayload]] = None,
    lut3d: Optional[Lut3DPayload] = None,
    max_edge: int = 1400,
    detect_faces: bool = False,
    use_cache: bool = True,
    skip_color: bool = False,
    predecoded_img: Optional[np.ndarray] = None,
    predecoded_is_linear_rec2020: bool = False,
    output_linear_rec2020: bool = False,
    assumed_input_profile: str = "srgb",
    quality_mode: str = "balanced",
) -> Tuple[np.ndarray, List[Dict[str, Any]]]:
    """Thực thi trọn bộ pipeline chỉnh sửa cho 1 ảnh và trả về `(ảnh float32, danh sách mặt)`."""
    fid = FileIdentity.from_path(image_path)
    raw_wb_mode, raw_wb_kelvin, raw_wb_tint = extract_raw_wb_from_xmp(xmp_params)

    # Khóa cache gắn liền danh tính tệp (size + mtime_ns), kích thước, hình học cắt/xoay & WB RAW
    geom_key = (
        fid,
        max_edge,
        round(adjust_p.rotate_deg, 2),
        round(adjust_p.crop_x, 4),
        round(adjust_p.crop_y, 4),
        round(adjust_p.crop_w, 4),
        round(adjust_p.crop_h, 4),
        assumed_input_profile,
        raw_wb_mode,
        round(raw_wb_kelvin or 5500.0, 0),
    )

    if predecoded_img is not None:
        img = predecoded_img
        in_linear = predecoded_is_linear_rec2020
    else:
        prof = RawDecodeProfile.FULL_EXPORT if max_edge <= 0 else RawDecodeProfile.PREVIEW
        want_lin = output_linear_rec2020 and not skip_color
        img = load_image_rgb_float(
            fid.path,
            max_edge=max_edge,
            use_cache=use_cache,
            profile=prof,
            quality_mode=quality_mode,
            output_color_space="linear_rec2020" if want_lin else "srgb",
            assumed_input_profile=assumed_input_profile,
            raw_wb_mode=raw_wb_mode,
            raw_wb_kelvin=raw_wb_kelvin,
            raw_wb_tint=raw_wb_tint,
        )
        in_linear = want_lin

    img = apply_crop_and_rotate(
        img,
        rotate_deg=adjust_p.rotate_deg,
        crop_x=adjust_p.crop_x,
        crop_y=adjust_p.crop_y,
        crop_w=adjust_p.crop_w,
        crop_h=adjust_p.crop_h,
    )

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
    any_ai_stage = (
        need_faces
        or enhance.denoise > 0.5
        or enhance.face_restore > 0.5
        or enhance.sharpen > 0.5
    )

    # Bảo toàn phần dải màu rộng vượt sRGB nếu phải chuyển tạm sang sRGB cho mạng neural AI
    wide_gamut_residual: Optional[np.ndarray] = None
    if in_linear and any_ai_stage:
        srgb_base = srgb_oetf(gamut_compress_oklab_linear_rgb(apply_3x3(img, M_LIN_REC2020_TO_SRGB)))
        reconstructed_lin = apply_3x3(srgb_eotf(srgb_base), M_LIN_SRGB_TO_REC2020)
        wide_gamut_residual = (img - reconstructed_lin).astype(np.float32)
        img = srgb_base
        in_linear = False

    base_geom_img = img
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
        cached_fm = face_mask_cache.get(fm_key) if use_cache else None
        if cached_fm is not None:
            faces, masks = cached_fm
        else:
            u8 = np.clip(base_geom_img * 255.0 + 0.5, 0, 255).astype(np.uint8)
            # NOTE: Dùng `gpu_slot()` để tuần tự hóa phiên DirectML, tránh OOM VRAM trên máy 4-8GB
            with scheduler.gpu_slot():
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
                face_mask_cache.put(fm_key, (faces, masks))

    # Tầng A: AI Khử nhiễu (trộn tuyến tính theo cường độ trên lớp 100% đã cache)
    if enhance.denoise > 0.5:
        denoise_mid = model_manager.get_active_model_id("ai_denoise") or "nlm"
        den_key = geom_key + (denoise_mid,)
        den_layer = denoise_layer_cache.get(den_key) if use_cache else None
        if den_layer is None:
            den_layer = compute_full_denoised_layer(base_geom_img)
            if use_cache:
                denoise_layer_cache.put(den_key, den_layer)
        s = np.float32(enhance.denoise / 100.0)
        img = np.clip(img * (np.float32(1.0) - s) + den_layer * s, 0.0, 1.0)

    # Tầng B: AI Phục hồi khuôn mặt (lưu delta để pha trộn cực nhanh theo thanh trượt)
    if enhance.face_restore > 0.5:
        restore_mid = model_manager.get_active_model_id("face_restore") or "fallback"
        fid_bucket = (
            round(enhance.face_restore_fidelity / 5.0) * 5 if restore_mid == "codeformer" else 65
        )
        res_key = geom_key + (
            restore_mid,
            fid_bucket,
            enhance.preserve_identity,
            tuple(manual_tuples),
            tuple(excluded_tuples),
            tuple(unselected_tuples),
        )
        res_delta = face_restore_cache.get(res_key) if use_cache else None
        if res_delta is None:
            restored_full = compute_full_face_restored_layer(
                base_geom_img,
                fidelity=fid_bucket / 100.0,
                preserve_identity=enhance.preserve_identity,
                faces=faces,
            )
            res_delta = (restored_full - base_geom_img).astype(np.float32)
            if use_cache:
                face_restore_cache.put(res_key, res_delta)
        s = np.float32(enhance.face_restore / 100.0)
        img = np.clip(img + res_delta * s, 0.0, 1.0)

    # Tầng C: AI Làm đẹp chân dung
    if beauty.is_active() and faces:
        img, faces, masks = apply_portrait_beauty(
            img, beauty, cached_faces=faces, cached_masks=masks
        )

    # Tầng D: Làm nét thông minh
    if enhance.sharpen > 0.5:
        img = apply_smart_sharpen(img, enhance.sharpen / 100.0)

    # Khôi phục không gian Linear Rec.2020 + phần dư dải màu rộng trước khi bước vào chỉnh màu
    if wide_gamut_residual is not None and not in_linear:
        img = np.maximum(
            apply_3x3(srgb_eotf(img), M_LIN_SRGB_TO_REC2020) + wide_gamut_residual,
            np.float32(0.0),
        )
        in_linear = True
        del wide_gamut_residual

    # Tầng E-G: Chỉnh màu chuẩn Linear Rec.2020 + Mặt nạ cục bộ + 3D LUT
    # NOTE: Bỏ qua khi `skip_color=True` vì WebGL2 GPU ở frontend đảm nhiệm render 120 FPS
    if not skip_color:
        if not in_linear:
            img = apply_3x3(srgb_eotf(img), M_LIN_SRGB_TO_REC2020)
            in_linear = True

        preset = (
            preset_from_override(xmp_params, preset_id or "custom")
            if xmp_params is not None
            else get_cached_preset(preset_id)
        )
        adj = QuickAdjustments(**adjust_p.model_dump())
        preset_graded = None
        if preset is not None and adj.preset_amount > 0.01:
            if xmp_params is not None:
                preset_graded = apply_xmp_preset_only(
                    img, preset, input_is_linear_rec2020=True, output_linear_rec2020=True
                )
            else:
                ai_state_sig = (
                    geom_key,
                    "lin2020",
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
                preset_graded = preset_render_cache.get(ai_state_sig) if use_cache else None
                if preset_graded is None:
                    preset_graded = apply_xmp_preset_only(
                        img, preset, input_is_linear_rec2020=True, output_linear_rec2020=True
                    )
                    if use_cache:
                        preset_render_cache.put(ai_state_sig, preset_graded)

        if xmp_params is not None:
            blend_only_adj = QuickAdjustments(preset_amount=adj.preset_amount)
            img = apply_quick_adjustments_only(img, preset_graded, blend_only_adj, is_linear_rec2020=True)
        else:
            img = apply_quick_adjustments_only(img, preset_graded, adj, is_linear_rec2020=True)

        # Tầng F: Mặt nạ cục bộ không phá hủy
        if local_masks:
            mask_dicts = [m.model_dump() if hasattr(m, "model_dump") else dict(m) for m in local_masks]
            img = apply_local_masks(img, mask_dicts, is_linear_rec2020=True)

        # Tầng G: Bộ màu 3D .cube LUT (trilinear interpolation trùng khớp WebGL2)
        decoded_lut = decode_lut3d_payload(lut3d)
        if decoded_lut is not None:
            lut_arr, lut_sz, lut_str = decoded_lut
            srgb_pre = srgb_oetf(gamut_compress_oklab_linear_rgb(apply_3x3(img, M_LIN_REC2020_TO_SRGB)))
            srgb_post = apply_3d_lut_trilinear(srgb_pre, lut_arr, lut_sz, lut_str)
            img = np.maximum(apply_3x3(srgb_eotf(srgb_post), M_LIN_SRGB_TO_REC2020), np.float32(0.0))

    if in_linear and not output_linear_rec2020:
        img = srgb_oetf(gamut_compress_oklab_linear_rgb(apply_3x3(img, M_LIN_REC2020_TO_SRGB)))
    elif not in_linear and output_linear_rec2020:
        img = apply_3x3(srgb_eotf(img), M_LIN_SRGB_TO_REC2020)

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
