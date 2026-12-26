import { api } from '../api/client';
import { AIImageAnalyzer } from './AIImageAnalyzer';
import { ImageQualityEvaluator } from './ImageQualityEvaluator';
import { OptimizationProgress, ParameterOptimizer } from './ParameterOptimizer';
import {
  AutoDevelopMode,
  AutoDevelopReport,
  CustomAutoDevelopPrefs,
  DEFAULT_CUSTOM_PREFS,
  DEFAULT_SCORING_WEIGHTS,
  SceneMetrics,
  ScoringWeights,
} from './types';

const PROXY_MAX_EDGE = 280;

async function loadImageProxy(
  imageUrl: string
): Promise<{
  canvas: HTMLCanvasElement;
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
}> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Không thể tải ảnh để phân tích AI.'));
    img.src = imageUrl;
  });

  const scale = Math.min(1, PROXY_MAX_EDGE / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const width = Math.max(16, Math.round((img.naturalWidth || 256) * scale));
  const height = Math.max(16, Math.round((img.naturalHeight || 256) * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Không khởi tạo được Canvas 2D proxy.');
  ctx.drawImage(img, 0, 0, width, height);
  const rgba = ctx.getImageData(0, 0, width, height).data;

  return { canvas, rgba, width, height };
}

/**
 * Top-level Hybrid Neural + WebGL2 AI Auto-Develop Engine.
 * Primary: Local Python ONNX Engine (BiSeNet True Face Skin + Google MUSIQ + CLIP-IQA+ + Zero-DCE++).
 * Fallback: In-browser WebGL2 GLSL Multi-Candidate Optimizer when offline/browser-only.
 */
export class AutoDevelopEngine {
  static async analyzeReference(imageUrl: string): Promise<SceneMetrics> {
    const { rgba, width, height } = await loadImageProxy(imageUrl);
    return AIImageAnalyzer.computeMetrics(rgba, width, height);
  }

  static async run(
    imageUrl: string,
    mode: AutoDevelopMode = 'auto',
    options?: {
      imagePath?: string;
      referencePath?: string | null;
      fastBatch?: boolean;
      faceCount?: number;
      weights?: ScoringWeights;
      customPrefs?: CustomAutoDevelopPrefs;
      referenceMetrics?: SceneMetrics | null;
      onProgress?: (p: OptimizationProgress) => void;
    }
  ): Promise<AutoDevelopReport> {
    // 1. Primary Studio Neural Engine (BiSeNet True Face Skin + Google MUSIQ + CLIP-IQA+ + Zero-DCE++)
    if (options?.imagePath) {
      try {
        options.onProgress?.({
          stage: 'Tách vùng da mặt BiSeNet & chạy Google MUSIQ + CLIP-IQA+...',
          percent: 35,
        });
        const report = await api.autoDevelopPhoto({
          image_path: options.imagePath,
          mode,
          custom_prefs: options.customPrefs ?? DEFAULT_CUSTOM_PREFS,
          weights: options.weights ?? DEFAULT_SCORING_WEIGHTS,
          reference_path: options.referencePath ?? null,
          fast_batch: options.fastBatch ?? false,
        });
        options.onProgress?.({ stage: 'Hoàn tất tối ưu Neural AI!', percent: 100 });
        return report;
      } catch (err) {
        console.warn('Neural backend auto-develop fallback to WebGL2:', err);
      }
    }

    // 2. Graceful WebGL2 + Perceptual CV Fallback
    const t0 = performance.now();
    options?.onProgress?.({ stage: 'Nạp bản xem trước WebGL2...', percent: 10 });

    const { canvas, rgba, width, height } = await loadImageProxy(imageUrl);
    const modelAvailability = await ImageQualityEvaluator.checkModelAvailability();

    options?.onProgress?.({ stage: 'Phân tích ánh sáng, cân bằng trắng & thể loại...', percent: 22 });
    const analysis = AIImageAnalyzer.analyze(rgba, width, height, options?.faceCount ?? 0);

    const opt = await ParameterOptimizer.optimize(
      canvas,
      rgba,
      width,
      height,
      analysis,
      mode,
      {
        weights: options?.weights ?? DEFAULT_SCORING_WEIGHTS,
        customPrefs: options?.customPrefs ?? DEFAULT_CUSTOM_PREFS,
        referenceMetrics: options?.referenceMetrics ?? null,
        onProgress: options?.onProgress,
      }
    );

    const improvement = Number((opt.bestCandidate.score.total - opt.originalScore.total).toFixed(1));
    const validRatio =
      opt.candidates.filter((c) => !c.rejectedReason).length / Math.max(1, opt.candidates.length);
    const confidence = Math.round(
      Math.max(
        60,
        Math.min(
          96,
          70 +
            Math.max(0, improvement) * 2.2 +
            validRatio * 12 +
            (modelAvailability.webgl2Supported ? 5 : 0)
        )
      )
    );

    options?.onProgress?.({ stage: 'Hoàn tất tối ưu WebGL2!', percent: 100 });

    return {
      mode,
      analysis,
      originalScore: opt.originalScore,
      optimizedScore: opt.bestCandidate.score,
      improvement,
      confidence,
      appliedParams: opt.bestCandidate.params,
      winningCandidateLabel: opt.bestCandidate.label,
      preservedOriginal: opt.preservedOriginal,
      candidatesTested: opt.candidates.length,
      elapsedMs: Math.round(performance.now() - t0),
      modelAvailability,
      recommendedEnhancements: {
        retinexformerLowLight: analysis.metrics.p50 < 0.25 || analysis.genre === 'low_light',
        restormerDenoise: analysis.metrics.noiseScore > 36,
      },
    };
  }
}
