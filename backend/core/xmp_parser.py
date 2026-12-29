"""Adobe Lightroom / Camera Raw (.xmp) preset parser."""

from __future__ import annotations

import os
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

CRS_NS = "http://ns.adobe.com/camera-raw-settings/1.0/"
RDF_NS = "http://www.w3.org/1999/02/22-rdf-syntax-ns#"

HSL_CHANNELS = (
    "Red",
    "Orange",
    "Yellow",
    "Green",
    "Aqua",
    "Blue",
    "Purple",
    "Magenta",
)


def _to_float(val: Optional[str], default: float = 0.0) -> float:
    if val is None or val == "":
        return default
    try:
        return float(val)
    except ValueError:
        return default


def _to_bool(val: Optional[str], default: bool = False) -> bool:
    if val is None:
        return default
    return val.strip().lower() in ("true", "1", "yes")


def _parse_curve(desc: ET.Element, tag_name: str) -> List[Tuple[float, float]]:
    elem = desc.find(f"{{{CRS_NS}}}{tag_name}")
    if elem is None:
        return []
    points: List[Tuple[float, float]] = []
    for li in elem.findall(f".//{{{RDF_NS}}}li"):
        if not li.text:
            continue
        parts = [p.strip() for p in li.text.split(",")]
        if len(parts) == 2:
            try:
                points.append((float(parts[0]), float(parts[1])))
            except ValueError:
                continue
    return points


def _parse_alt_text(desc: ET.Element, tag_name: str) -> str:
    elem = desc.find(f"{{{CRS_NS}}}{tag_name}")
    if elem is None:
        return ""
    li = elem.find(f".//{{{RDF_NS}}}li")
    if li is not None and li.text:
        return li.text.strip()
    return ""


@dataclass
class XMPPreset:
    id: str
    name: str
    group: str
    path: str

    # Camera Profile & White Balance
    camera_profile: str = "camera_standard"
    wb_mode: str = "as_shot"
    wb_kelvin: float = 5500.0
    white_balance: str = "As Shot"
    temperature: Optional[float] = None
    tint: Optional[float] = None
    incremental_temperature: float = 0.0
    incremental_tint: float = 0.0

    # Basic Tone
    auto_tone: bool = False
    exposure: float = 0.0
    contrast: float = 0.0
    highlights: float = 0.0
    shadows: float = 0.0
    whites: float = 0.0
    blacks: float = 0.0
    texture: float = 0.0
    clarity: float = 0.0
    dehaze: float = 0.0
    vibrance: float = 0.0
    saturation: float = 0.0

    # Parametric Tone Curve
    parametric_shadows: float = 0.0
    parametric_darks: float = 0.0
    parametric_lights: float = 0.0
    parametric_highlights: float = 0.0
    parametric_shadow_split: float = 25.0
    parametric_midtone_split: float = 50.0
    parametric_highlight_split: float = 75.0

    # Point Tone Curves (list of (x, y) in 0..255)
    tone_curve_rgb: List[Tuple[float, float]] = field(default_factory=list)
    tone_curve_red: List[Tuple[float, float]] = field(default_factory=list)
    tone_curve_green: List[Tuple[float, float]] = field(default_factory=list)
    tone_curve_blue: List[Tuple[float, float]] = field(default_factory=list)

    # 8-Channel HSL & Point Color
    hsl_hue: Dict[str, float] = field(default_factory=dict)
    hsl_sat: Dict[str, float] = field(default_factory=dict)
    hsl_lum: Dict[str, float] = field(default_factory=dict)
    point_colors: List[Dict[str, Any]] = field(default_factory=list)

    # Split Toning & Color Grading
    split_shadow_hue: float = 0.0
    split_shadow_sat: float = 0.0
    split_highlight_hue: float = 0.0
    split_highlight_sat: float = 0.0
    split_balance: float = 0.0

    cg_midtone_hue: float = 0.0
    cg_midtone_sat: float = 0.0
    cg_shadow_lum: float = 0.0
    cg_midtone_lum: float = 0.0
    cg_highlight_lum: float = 0.0
    cg_blending: float = 50.0
    cg_global_hue: float = 0.0
    cg_global_sat: float = 0.0
    cg_global_lum: float = 0.0

    # Camera Calibration
    shadow_tint: float = 0.0
    cal_red_hue: float = 0.0
    cal_red_sat: float = 0.0
    cal_green_hue: float = 0.0
    cal_green_sat: float = 0.0
    cal_blue_hue: float = 0.0
    cal_blue_sat: float = 0.0

    # Detail & Effects
    sharpness: float = 0.0
    sharpen_radius: float = 1.0
    sharpen_detail: float = 25.0
    sharpen_edge_masking: float = 0.0
    luminance_smoothing: float = 0.0
    color_noise_reduction: float = 0.0
    vignette_amount: float = 0.0
    grain_amount: float = 0.0
    convert_to_grayscale: bool = False

    def to_params_dict(self) -> Dict[str, Any]:
        p_temp = self.incremental_temperature
        p_tint = self.incremental_tint
        if self.temperature is not None and abs(p_temp) < 1e-3:
            p_temp = float(max(-100.0, min(100.0, (self.temperature - 5500.0) / 55.0)))
        if self.tint is not None and abs(p_tint) < 1e-3:
            p_tint = float(max(-100.0, min(100.0, self.tint)))
        return {
            "camera_profile": self.camera_profile,
            "wb_mode": self.wb_mode,
            "wb_kelvin": round(self.wb_kelvin, 0),
            "auto_tone": self.auto_tone,
            "temp": round(p_temp, 2),
            "tint": round(p_tint, 2),
            "exposure": round(self.exposure, 2),
            "contrast": round(self.contrast, 1),
            "highlights": round(self.highlights, 1),
            "shadows": round(self.shadows, 1),
            "whites": round(self.whites, 1),
            "blacks": round(self.blacks, 1),
            "texture": round(self.texture, 1),
            "clarity": round(self.clarity, 1),
            "dehaze": round(self.dehaze, 1),
            "vibrance": round(self.vibrance, 1),
            "saturation": round(self.saturation, 1),
            "parametric_shadows": round(self.parametric_shadows, 1),
            "parametric_darks": round(self.parametric_darks, 1),
            "parametric_lights": round(self.parametric_lights, 1),
            "parametric_highlights": round(self.parametric_highlights, 1),
            "parametric_shadow_split": round(self.parametric_shadow_split, 1),
            "parametric_midtone_split": round(self.parametric_midtone_split, 1),
            "parametric_highlight_split": round(self.parametric_highlight_split, 1),
            "tone_curve_rgb": self.tone_curve_rgb,
            "tone_curve_red": self.tone_curve_red,
            "tone_curve_green": self.tone_curve_green,
            "tone_curve_blue": self.tone_curve_blue,
            "hsl_hue": dict(self.hsl_hue),
            "hsl_sat": dict(self.hsl_sat),
            "hsl_lum": dict(self.hsl_lum),
            "point_colors": list(self.point_colors),
            "split_shadow_hue": round(self.split_shadow_hue, 1),
            "split_shadow_sat": round(self.split_shadow_sat, 1),
            "split_highlight_hue": round(self.split_highlight_hue, 1),
            "split_highlight_sat": round(self.split_highlight_sat, 1),
            "split_balance": round(self.split_balance, 1),
            "cg_midtone_hue": round(self.cg_midtone_hue, 1),
            "cg_midtone_sat": round(self.cg_midtone_sat, 1),
            "cg_shadow_lum": round(self.cg_shadow_lum, 1),
            "cg_midtone_lum": round(self.cg_midtone_lum, 1),
            "cg_highlight_lum": round(self.cg_highlight_lum, 1),
            "cg_blending": round(self.cg_blending, 1),
            "cg_global_hue": round(self.cg_global_hue, 1),
            "cg_global_sat": round(self.cg_global_sat, 1),
            "cg_global_lum": round(self.cg_global_lum, 1),
            "shadow_tint": round(self.shadow_tint, 1),
            "cal_red_hue": round(self.cal_red_hue, 1),
            "cal_red_sat": round(self.cal_red_sat, 1),
            "cal_green_hue": round(self.cal_green_hue, 1),
            "cal_green_sat": round(self.cal_green_sat, 1),
            "cal_blue_hue": round(self.cal_blue_hue, 1),
            "cal_blue_sat": round(self.cal_blue_sat, 1),
            "sharpness": round(self.sharpness, 1),
            "sharpen_radius": round(self.sharpen_radius, 2),
            "sharpen_edge_masking": round(self.sharpen_edge_masking, 1),
            "luminance_smoothing": round(self.luminance_smoothing, 1),
            "color_noise_reduction": round(self.color_noise_reduction, 1),
            "vignette_amount": round(self.vignette_amount, 1),
            "convert_to_grayscale": self.convert_to_grayscale,
        }

    def to_summary(self) -> Dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "group": self.group,
            "path": self.path,
            "auto_tone": self.auto_tone,
            "grayscale": self.convert_to_grayscale,
            "params": self.to_params_dict(),
        }


def preset_from_override(data: Dict[str, Any], preset_id: str = "custom") -> XMPPreset:
    """Build an XMPPreset directly from the user's edited Develop panel sliders."""
    def _pts(val: Any) -> List[Tuple[float, float]]:
        if not isinstance(val, list):
            return []
        out = []
        for item in val:
            if isinstance(item, (list, tuple)) and len(item) == 2:
                out.append((float(item[0]), float(item[1])))
        return out

    raw_pc = data.get("point_colors")
    point_colors: List[Dict[str, Any]] = []
    if isinstance(raw_pc, list):
        for item in raw_pc[:8]:
            if isinstance(item, dict):
                point_colors.append(
                    {
                        "id": str(item.get("id", "")),
                        "name": str(item.get("name", "")),
                        "enabled": bool(item.get("enabled", True)),
                        "src_hue": float(item.get("src_hue", 0.0)),
                        "src_sat": float(item.get("src_sat", 50.0)),
                        "src_lum": float(item.get("src_lum", 50.0)),
                        "hue_shift": float(item.get("hue_shift", 0.0)),
                        "sat_shift": float(item.get("sat_shift", 0.0)),
                        "lum_shift": float(item.get("lum_shift", 0.0)),
                        "hue_range": float(item.get("hue_range", 50.0)),
                        "sat_range": float(item.get("sat_range", 50.0)),
                        "lum_range": float(item.get("lum_range", 50.0)),
                    }
                )

    return XMPPreset(
        id=f"custom_{hash(str(sorted((k, str(v)) for k, v in data.items())))}",
        name="Custom",
        group="Custom",
        path=preset_id,
        camera_profile=str(data.get("camera_profile", "camera_standard") or "camera_standard"),
        wb_mode=str(data.get("wb_mode", "as_shot") or "as_shot"),
        wb_kelvin=float(data.get("wb_kelvin", 5500.0) or 5500.0),
        incremental_temperature=float(data.get("temp", 0.0)),
        incremental_tint=float(data.get("tint", 0.0)),
        auto_tone=bool(data.get("auto_tone", False)),
        exposure=float(data.get("exposure", 0.0)),
        contrast=float(data.get("contrast", 0.0)),
        highlights=float(data.get("highlights", 0.0)),
        shadows=float(data.get("shadows", 0.0)),
        whites=float(data.get("whites", 0.0)),
        blacks=float(data.get("blacks", 0.0)),
        texture=float(data.get("texture", 0.0)),
        clarity=float(data.get("clarity", 0.0)),
        dehaze=float(data.get("dehaze", 0.0)),
        vibrance=float(data.get("vibrance", 0.0)),
        saturation=float(data.get("saturation", 0.0)),
        parametric_shadows=float(data.get("parametric_shadows", 0.0)),
        parametric_darks=float(data.get("parametric_darks", 0.0)),
        parametric_lights=float(data.get("parametric_lights", 0.0)),
        parametric_highlights=float(data.get("parametric_highlights", 0.0)),
        parametric_shadow_split=float(data.get("parametric_shadow_split", 25.0)),
        parametric_midtone_split=float(data.get("parametric_midtone_split", 50.0)),
        parametric_highlight_split=float(data.get("parametric_highlight_split", 75.0)),
        tone_curve_rgb=_pts(data.get("tone_curve_rgb")),
        tone_curve_red=_pts(data.get("tone_curve_red")),
        tone_curve_green=_pts(data.get("tone_curve_green")),
        tone_curve_blue=_pts(data.get("tone_curve_blue")),
        hsl_hue={ch: float(data.get("hsl_hue", {}).get(ch, 0.0)) for ch in HSL_CHANNELS},
        hsl_sat={ch: float(data.get("hsl_sat", {}).get(ch, 0.0)) for ch in HSL_CHANNELS},
        hsl_lum={ch: float(data.get("hsl_lum", {}).get(ch, 0.0)) for ch in HSL_CHANNELS},
        point_colors=point_colors,
        split_shadow_hue=float(data.get("split_shadow_hue", 0.0)),
        split_shadow_sat=float(data.get("split_shadow_sat", 0.0)),
        split_highlight_hue=float(data.get("split_highlight_hue", 0.0)),
        split_highlight_sat=float(data.get("split_highlight_sat", 0.0)),
        split_balance=float(data.get("split_balance", 0.0)),
        cg_midtone_hue=float(data.get("cg_midtone_hue", 0.0)),
        cg_midtone_sat=float(data.get("cg_midtone_sat", 0.0)),
        cg_shadow_lum=float(data.get("cg_shadow_lum", 0.0)),
        cg_midtone_lum=float(data.get("cg_midtone_lum", 0.0)),
        cg_highlight_lum=float(data.get("cg_highlight_lum", 0.0)),
        cg_blending=float(data.get("cg_blending", 50.0)),
        cg_global_hue=float(data.get("cg_global_hue", 0.0)),
        cg_global_sat=float(data.get("cg_global_sat", 0.0)),
        cg_global_lum=float(data.get("cg_global_lum", 0.0)),
        shadow_tint=float(data.get("shadow_tint", 0.0)),
        cal_red_hue=float(data.get("cal_red_hue", 0.0)),
        cal_red_sat=float(data.get("cal_red_sat", 0.0)),
        cal_green_hue=float(data.get("cal_green_hue", 0.0)),
        cal_green_sat=float(data.get("cal_green_sat", 0.0)),
        cal_blue_hue=float(data.get("cal_blue_hue", 0.0)),
        cal_blue_sat=float(data.get("cal_blue_sat", 0.0)),
        sharpness=float(data.get("sharpness", 0.0)),
        sharpen_radius=float(data.get("sharpen_radius", 1.0)),
        sharpen_edge_masking=float(data.get("sharpen_edge_masking", 0.0)),
        luminance_smoothing=float(data.get("luminance_smoothing", 0.0)),
        color_noise_reduction=float(data.get("color_noise_reduction", 0.0)),
        vignette_amount=float(data.get("vignette_amount", 0.0)),
        convert_to_grayscale=bool(data.get("convert_to_grayscale", False)),
    )


def parse_xmp_file(file_path: str | Path) -> XMPPreset:
    path = Path(file_path)
    tree = ET.parse(str(path))
    root = tree.getroot()
    desc = root.find(f".//{{{RDF_NS}}}Description")
    if desc is None:
        raise ValueError(f"Không tìm thấy rdf:Description trong file XMP: {path}")

    def attr(name: str) -> Optional[str]:
        return desc.attrib.get(f"{{{CRS_NS}}}{name}")

    name = _parse_alt_text(desc, "Name") or path.stem
    group = _parse_alt_text(desc, "Group") or path.parent.name or "Chung"

    temp_raw = attr("Temperature")
    tint_raw = attr("Tint")

    preset = XMPPreset(
        id=str(path.resolve()),
        name=name,
        group=group,
        path=str(path.resolve()),
        white_balance=attr("WhiteBalance") or "As Shot",
        temperature=_to_float(temp_raw) if temp_raw is not None else None,
        tint=_to_float(tint_raw) if tint_raw is not None else None,
        incremental_temperature=_to_float(attr("IncrementalTemperature"), 0.0),
        incremental_tint=_to_float(attr("IncrementalTint"), 0.0),
        auto_tone=_to_bool(attr("AutoTone"), False),
        exposure=_to_float(attr("Exposure2012"), 0.0),
        contrast=_to_float(attr("Contrast2012"), 0.0),
        highlights=_to_float(attr("Highlights2012"), 0.0),
        shadows=_to_float(attr("Shadows2012"), 0.0),
        whites=_to_float(attr("Whites2012"), 0.0),
        blacks=_to_float(attr("Blacks2012"), 0.0),
        texture=_to_float(attr("Texture"), 0.0),
        clarity=_to_float(attr("Clarity2012"), 0.0),
        dehaze=_to_float(attr("Dehaze"), 0.0),
        vibrance=_to_float(attr("Vibrance"), 0.0),
        saturation=_to_float(attr("Saturation"), 0.0),
        parametric_shadows=_to_float(attr("ParametricShadows"), 0.0),
        parametric_darks=_to_float(attr("ParametricDarks"), 0.0),
        parametric_lights=_to_float(attr("ParametricLights"), 0.0),
        parametric_highlights=_to_float(attr("ParametricHighlights"), 0.0),
        parametric_shadow_split=_to_float(attr("ParametricShadowSplit"), 25.0),
        parametric_midtone_split=_to_float(attr("ParametricMidtoneSplit"), 50.0),
        parametric_highlight_split=_to_float(attr("ParametricHighlightSplit"), 75.0),
        tone_curve_rgb=_parse_curve(desc, "ToneCurvePV2012"),
        tone_curve_red=_parse_curve(desc, "ToneCurvePV2012Red"),
        tone_curve_green=_parse_curve(desc, "ToneCurvePV2012Green"),
        tone_curve_blue=_parse_curve(desc, "ToneCurvePV2012Blue"),
        hsl_hue={ch: _to_float(attr(f"HueAdjustment{ch}"), 0.0) for ch in HSL_CHANNELS},
        hsl_sat={ch: _to_float(attr(f"SaturationAdjustment{ch}"), 0.0) for ch in HSL_CHANNELS},
        hsl_lum={ch: _to_float(attr(f"LuminanceAdjustment{ch}"), 0.0) for ch in HSL_CHANNELS},
        split_shadow_hue=_to_float(attr("SplitToningShadowHue"), 0.0),
        split_shadow_sat=_to_float(attr("SplitToningShadowSaturation"), 0.0),
        split_highlight_hue=_to_float(attr("SplitToningHighlightHue"), 0.0),
        split_highlight_sat=_to_float(attr("SplitToningHighlightSaturation"), 0.0),
        split_balance=_to_float(attr("SplitToningBalance"), 0.0),
        cg_midtone_hue=_to_float(attr("ColorGradeMidtoneHue"), 0.0),
        cg_midtone_sat=_to_float(attr("ColorGradeMidtoneSat"), 0.0),
        cg_shadow_lum=_to_float(attr("ColorGradeShadowLum"), 0.0),
        cg_midtone_lum=_to_float(attr("ColorGradeMidtoneLum"), 0.0),
        cg_highlight_lum=_to_float(attr("ColorGradeHighlightLum"), 0.0),
        cg_blending=_to_float(attr("ColorGradeBlending"), 50.0),
        cg_global_hue=_to_float(attr("ColorGradeGlobalHue"), 0.0),
        cg_global_sat=_to_float(attr("ColorGradeGlobalSat"), 0.0),
        cg_global_lum=_to_float(attr("ColorGradeGlobalLum"), 0.0),
        shadow_tint=_to_float(attr("ShadowTint"), 0.0),
        cal_red_hue=_to_float(attr("RedHue"), 0.0),
        cal_red_sat=_to_float(attr("RedSaturation"), 0.0),
        cal_green_hue=_to_float(attr("GreenHue"), 0.0),
        cal_green_sat=_to_float(attr("GreenSaturation"), 0.0),
        cal_blue_hue=_to_float(attr("BlueHue"), 0.0),
        cal_blue_sat=_to_float(attr("BlueSaturation"), 0.0),
        sharpness=_to_float(attr("Sharpness"), 0.0),
        sharpen_radius=_to_float(attr("SharpenRadius"), 1.0),
        sharpen_detail=_to_float(attr("SharpenDetail"), 25.0),
        sharpen_edge_masking=_to_float(attr("SharpenEdgeMasking"), 0.0),
        luminance_smoothing=_to_float(attr("LuminanceSmoothing"), 0.0),
        color_noise_reduction=_to_float(attr("ColorNoiseReduction"), 0.0),
        vignette_amount=_to_float(attr("PostCropVignetteAmount"), 0.0)
        or _to_float(attr("VignetteAmount"), 0.0),
        grain_amount=_to_float(attr("GrainAmount"), 0.0),
        convert_to_grayscale=_to_bool(attr("ConvertToGrayscale"), False),
    )
    return preset


def scan_preset_folder(folder_path: str | Path) -> List[XMPPreset]:
    root = Path(folder_path)
    if not root.exists() or not root.is_dir():
        return []
    presets: List[XMPPreset] = []
    for dirpath, _, filenames in os.walk(root):
        for fname in sorted(filenames):
            if fname.lower().endswith(".xmp"):
                fpath = Path(dirpath) / fname
                try:
                    preset = parse_xmp_file(fpath)
                    # If nested in a subfolder, prefer subfolder name when Group is empty
                    rel_parent = Path(dirpath).relative_to(root)
                    if str(rel_parent) != "." and not preset.group:
                        preset.group = str(rel_parent)
                    presets.append(preset)
                except Exception:
                    continue
    presets.sort(key=lambda p: (p.group.lower(), p.name.lower()))
    return presets
