import * as ort from 'onnxruntime-web';
import { AIImageAnalyzer } from './AIImageAnalyzer';
import {
  DEFAULT_SCORING_WEIGHTS,
  ModelAvailability,
  QualityBreakdown,
  SceneMetrics,
  ScoringWeights,
} from './types';

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Multi-Objective Image Quality Evaluator with honest ONNX Runtime Web (WebGPU / WASM) hooks
 * for MUSIQ & Q-Align models and calibrated perceptual CV fallback.
 */
export class ImageQualityEvaluator {
  private static musiqSession: ort.InferenceSession | null = null;
  private static qAlignSession: ort.InferenceSession | null = null;
  private static availabilityCache: ModelAvailability | null = null;

  static async checkModelAvailability(): Promise<ModelAvailability> {
    if (this.availabilityCache) {
      return {
        ...this.availabilityCache,
        musiqLoaded: this.musiqSession !== null,
        qAlignLoaded: this.qAlignSession !== null,
      };
    }

    const webgpuSupported = typeof navigator !== 'undefined' && 'gpu' in navigator;
    const wasmSupported = typeof WebAssembly === 'object';
    let webgl2Supported = false;
    try {
      const c = document.createElement('canvas');
      webgl2Supported = !!c.getContext('webgl2');
    } catch {
      webgl2Supported = false;
    }

    const activeRuntimeLabel = this.musiqSession
      ? webgpuSupported
        ? 'ONNX WebGPU + WebGL2'
        : 'ONNX WASM + WebGL2'
      : webgl2Supported
      ? 'WebGL2 GPU + Perceptual CV'
      : 'CPU Perceptual CV';

    this.availabilityCache = {
      webgpuSupported,
      wasmSupported,
      webgl2Supported,
      musiqLoaded: this.musiqSession !== null,
      qAlignLoaded: this.qAlignSession !== null,
      retinexformerLoaded: false,
      restormerLoaded: false,
      activeRuntimeLabel,
    };
    return this.availabilityCache;
  }

  /**
   * Optional real ONNX weight loader for MUSIQ or Q-Align when local .onnx weights are provided.
   * Never fakes availability if weights are missing.
   */
  static async loadOptionalQualityModel(
    kind: 'musiq' | 'qalign',
    source: string | ArrayBuffer
  ): Promise<boolean> {
    try {
      const avail = await this.checkModelAvailability();
      const providers: string[] = [];
      if (avail.webgpuSupported) providers.push('webgpu');
      if (avail.wasmSupported) providers.push('wasm');

      const session =
        typeof source === 'string'
          ? await ort.InferenceSession.create(source, { executionProviders: providers })
          : await ort.InferenceSession.create(new Uint8Array(source), {
              executionProviders: providers,
            });

      if (kind === 'musiq') this.musiqSession = session;
      else this.qAlignSession = session;
      this.availabilityCache = null;
      return true;
    } catch {
      return false;
    }
  }

  private static async runOptionalOnnxScore(
    session: ort.InferenceSession | null,
    rgba: Uint8ClampedArray,
    width: number,
    height: number
  ): Promise<number | null> {
    if (!session) return null;
    try {
      const sz = 224;
      const input = new Float32Array(1 * 3 * sz * sz);
      for (let y = 0; y < sz; y++) {
        const sy = Math.min(height - 1, Math.floor((y / sz) * height));
        for (let x = 0; x < sz; x++) {
          const sx = Math.min(width - 1, Math.floor((x / sz) * width));
          const p = (sy * width + sx) * 4;
          const o = y * sz + x;
          input[o] = rgba[p] / 255;
          input[sz * sz + o] = rgba[p + 1] / 255;
          input[2 * sz * sz + o] = rgba[p + 2] / 255;
        }
      }
      const tensor = new ort.Tensor('float32', input, [1, 3, sz, sz]);
      const feeds: Record<string, ort.Tensor> = { [session.inputNames[0]]: tensor };
      const out = await session.run(feeds);
      const val = Number(out[session.outputNames[0]].data[0]);
      if (!Number.isFinite(val)) return null;
      return val <= 1 ? clamp(val * 100, 0, 100) : clamp(val, 0, 100);
    } catch {
      return null;
    }
  }

  /**
   * Evaluates a rendered candidate RGBA frame against the original metrics using the
   * 5-part weighted multi-objective scoring function:
   *   Technical (30%) + Aesthetic (25%) + Natural Color (20%) + Exposure Balance (15%) + Detail (10%)
   */
  static async evaluate(
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    originalMetrics?: SceneMetrics,
    weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS
  ): Promise<{ score: QualityBreakdown; metrics: SceneMetrics }> {
    const m = AIImageAnalyzer.computeMetrics(rgba, width, height);

    // 1. Technical Quality (30%): dynamic range utilization, sharpness vs noise, low haze
    const dynScore = clamp((m.dynamicRange / 0.86) * 100, 15, 100);
    const sharpTerm = clamp(m.sharpnessScore * 1.15, 15, 98);
    const noisePenalty = clamp(Math.max(0, m.noiseScore - 18) * 1.1, 0, 45);
    const hazePenalty = clamp(Math.max(0, m.hazeScore - 0.08) * 180, 0, 35);
    let technical = clamp(dynScore * 0.45 + sharpTerm * 0.55 - noisePenalty * 0.5 - hazePenalty * 0.45, 0, 100);

    // 2. Aesthetic Quality (25%): tonal contrast balance, pleasant saturation richness, clean blacks
    const rmsDist = Math.abs(m.contrastRMS - 0.225);
    const contrastHarmony = clamp(100 - rmsDist * 310, 20, 100);
    const satTarget = m.skinPixelRatio > 0.08 ? 0.34 : 0.38;
    const satHarmony = clamp(100 - Math.abs(m.meanSaturation - satTarget) * 210, 15, 100);
    let aesthetic = clamp(contrastHarmony * 0.58 + satHarmony * 0.42, 0, 100);

    // Optional real ONNX MUSIQ / Q-Align fusion when actual weights are loaded
    const musiqScore = await this.runOptionalOnnxScore(this.musiqSession, rgba, width, height);
    const qAlignScore = await this.runOptionalOnnxScore(this.qAlignSession, rgba, width, height);
    if (musiqScore !== null) technical = technical * 0.45 + musiqScore * 0.55;
    if (qAlignScore !== null) aesthetic = aesthetic * 0.45 + qAlignScore * 0.55;

    // 3. Natural Color Reproduction (20%): neutral WB cast + strict skin-tone preservation
    const wbErr = Math.hypot(m.labACast - 1.2, m.labBCast - 2.6);
    const wbScore = clamp(100 - wbErr * 4.2, 15, 100);
    const overSatPenalty = clamp(Math.max(0, m.meanSaturation - 0.54) * 170, 0, 40);
    let skinPenalty = 0;
    if (
      originalMetrics &&
      originalMetrics.skinHueDeg !== null &&
      m.skinHueDeg !== null &&
      originalMetrics.skinPixelRatio > 0.03
    ) {
      let hueDiff = Math.abs(m.skinHueDeg - originalMetrics.skinHueDeg);
      if (hueDiff > 180) hueDiff = 360 - hueDiff;
      if (hueDiff > 9) skinPenalty = clamp((hueDiff - 9) * 3.8, 0, 35);
    }
    const naturalColor = clamp(wbScore - overSatPenalty - skinPenalty, 0, 100);

    // 4. Exposure Balance (15%): midtone/skin target + strong highlight clip & shadow crush guard
    const effMid =
      m.skinMeanLum !== null && m.skinPixelRatio > 0.04
        ? m.skinMeanLum * 0.6 + m.p50 * 0.4
        : m.p50;
    const midScore = clamp(100 - Math.abs(effMid - 0.49) * 220, 10, 100);
    const clipPenalty = clamp(Math.max(0, m.highlightClipPct - 1.5) * 4.5, 0, 45);
    const crushPenalty = clamp(Math.max(0, m.shadowCrushPct - 4.0) * 3.2, 0, 38);
    const exposureBalance = clamp(midScore - clipPenalty - crushPenalty, 0, 100);

    // 5. Detail Preservation (10%): avoids washing out or oversharpening edges relative to original
    let detailPreservation = clamp(75 + (m.sharpnessScore - 25) * 0.45 - noisePenalty * 0.4, 20, 100);
    if (originalMetrics && originalMetrics.sharpnessScore > 5) {
      const ratio = m.sharpnessScore / originalMetrics.sharpnessScore;
      if (ratio < 0.82) detailPreservation -= (0.82 - ratio) * 90;
      else if (ratio > 1.48) detailPreservation -= (ratio - 1.48) * 65; // Halo / oversharpen penalty
      detailPreservation = clamp(detailPreservation, 10, 100);
    }

    const wSum =
      weights.technical +
      weights.aesthetic +
      weights.naturalColor +
      weights.exposureBalance +
      weights.detailPreservation;
    const norm = wSum > 0 ? 1 / wSum : 1;

    const total =
      (technical * weights.technical +
        aesthetic * weights.aesthetic +
        naturalColor * weights.naturalColor +
        exposureBalance * weights.exposureBalance +
        detailPreservation * weights.detailPreservation) *
      norm;

    const avail = await this.checkModelAvailability();
    const evaluatorBackend =
      musiqScore !== null || qAlignScore !== null
        ? avail.webgpuSupported
          ? 'onnx-webgpu'
          : 'onnx-wasm'
        : 'perceptual-cv';

    return {
      metrics: m,
      score: {
        technical: Math.round(technical * 10) / 10,
        aesthetic: Math.round(aesthetic * 10) / 10,
        naturalColor: Math.round(naturalColor * 10) / 10,
        exposureBalance: Math.round(exposureBalance * 10) / 10,
        detailPreservation: Math.round(detailPreservation * 10) / 10,
        total: Math.round(total * 10) / 10,
        evaluatorBackend,
        musiqScore,
        qAlignScore,
      },
    };
  }
}
