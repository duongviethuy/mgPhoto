/**
 * Dedicated Web Worker for mgPhoto Image Engine:
 *   1. Browser-fallback Camera RAW decoding via LibRaw WASM (`libraw-wasm`).
 *      (Electron desktop uses Python rawpy as the primary RAW processing path.)
 *   2. Off-main-thread 256-bin RGB + Luminance Histogram computation.
 *   3. Request cancellation, stale-response dropping, transferable ArrayBuffers,
 *      and deterministic LibRaw resource cleanup.
 */

export interface HistogramData {
  r: Uint32Array;
  g: Uint32Array;
  b: Uint32Array;
  luma: Uint32Array;
  maxVal: number;
}

type WorkerRequest =
  | { id: number; type: 'histogram'; rgba: Uint8ClampedArray }
  | { id: number; type: 'decode_raw'; buffer: ArrayBuffer; halfSize?: boolean }
  | { id: number; type: 'cancel'; targetType?: 'histogram' | 'decode_raw' };

let latestHistogramId = 0;
let latestRawDecodeId = 0;
let cancelledRawIds = new Set<number>();
let cachedLibRawCtor: any = null;

async function getLibRawCtor(): Promise<any> {
  if (cachedLibRawCtor) return cachedLibRawCtor;
  const mod: any = await import('libraw-wasm');
  cachedLibRawCtor = mod.default || mod.LibRaw;
  return cachedLibRawCtor;
}

function releaseLibRaw(raw: any): void {
  if (!raw) return;
  try {
    if (typeof raw.close === 'function') raw.close();
    else if (typeof raw.recycle === 'function') raw.recycle();
    else if (typeof raw.free === 'function') raw.free();
  } catch {
    // ignore decoder cleanup errors
  }
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'cancel') {
    if (!msg.targetType || msg.targetType === 'decode_raw') {
      cancelledRawIds.add(msg.id);
      if (msg.id >= latestRawDecodeId) {
        latestRawDecodeId = msg.id;
      }
    }
    if (!msg.targetType || msg.targetType === 'histogram') {
      if (msg.id >= latestHistogramId) {
        latestHistogramId = msg.id;
      }
    }
    return;
  }

  if (msg.type === 'histogram') {
    if (msg.id < latestHistogramId) {
      // Stale histogram request — drop without wasting CPU
      return;
    }
    latestHistogramId = msg.id;

    const data = msg.rgba;
    const r = new Uint32Array(256);
    const g = new Uint32Array(256);
    const b = new Uint32Array(256);
    const luma = new Uint32Array(256);

    // Sample every 2nd pixel for blazing speed (< 1.5ms)
    for (let i = 0; i < data.length; i += 8) {
      const rv = data[i];
      const gv = data[i + 1];
      const bv = data[i + 2];
      r[rv]++;
      g[gv]++;
      b[bv]++;
      const lv = Math.min(255, (rv * 54 + gv * 183 + bv * 19) >> 8);
      luma[lv]++;
    }

    let maxVal = 1;
    for (let i = 2; i < 254; i++) {
      if (r[i] > maxVal) maxVal = r[i];
      if (g[i] > maxVal) maxVal = g[i];
      if (b[i] > maxVal) maxVal = b[i];
      if (luma[i] > maxVal) maxVal = luma[i];
    }

    if (msg.id < latestHistogramId) {
      return;
    }

    self.postMessage(
      { id: msg.id, type: 'histogram', histogram: { r, g, b, luma, maxVal } },
      // @ts-expect-error DedicatedWorkerGlobalScope transferables
      [r.buffer, g.buffer, b.buffer, luma.buffer]
    );
    return;
  }

  if (msg.type === 'decode_raw') {
    if (msg.id < latestRawDecodeId || cancelledRawIds.has(msg.id)) {
      cancelledRawIds.delete(msg.id);
      self.postMessage({ id: msg.id, type: 'decode_raw', cancelled: true });
      return;
    }
    latestRawDecodeId = msg.id;

    let raw: any = null;
    try {
      const LibRaw = await getLibRawCtor();
      if (msg.id < latestRawDecodeId || cancelledRawIds.has(msg.id)) {
        cancelledRawIds.delete(msg.id);
        self.postMessage({ id: msg.id, type: 'decode_raw', cancelled: true });
        return;
      }

      raw = new LibRaw();
      await raw.open(new Uint8Array(msg.buffer), {
        useCameraWb: true,
        noAutoBright: true,
        halfSize: msg.halfSize ?? true,
        outputBps: 8,
      });

      if (msg.id < latestRawDecodeId || cancelledRawIds.has(msg.id)) {
        cancelledRawIds.delete(msg.id);
        self.postMessage({ id: msg.id, type: 'decode_raw', cancelled: true });
        return;
      }

      const imgData = await raw.imageData();
      const { width, height, data } = imgData;
      const pixelCount = width * height;

      // Avoid extra allocation if LibRaw already returns 4-channel RGBA
      let rgba: Uint8ClampedArray;
      if (data.length === pixelCount * 4) {
        rgba = data instanceof Uint8ClampedArray ? data : new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength);
      } else {
        rgba = new Uint8ClampedArray(pixelCount * 4);
        for (let i = 0, j = 0; i < data.length; i += 3, j += 4) {
          rgba[j] = data[i];
          rgba[j + 1] = data[i + 1];
          rgba[j + 2] = data[i + 2];
          rgba[j + 3] = 255;
        }
      }

      if (msg.id < latestRawDecodeId || cancelledRawIds.has(msg.id)) {
        cancelledRawIds.delete(msg.id);
        self.postMessage({ id: msg.id, type: 'decode_raw', cancelled: true });
        return;
      }

      self.postMessage(
        { id: msg.id, type: 'decode_raw', width, height, rgba },
        // @ts-expect-error DedicatedWorkerGlobalScope transferables
        [rgba.buffer]
      );
    } catch (err: any) {
      self.postMessage({
        id: msg.id,
        type: 'decode_raw',
        error: err?.message || 'LibRaw WASM decode failed',
      });
    } finally {
      releaseLibRaw(raw);
      if (cancelledRawIds.size > 64) {
        cancelledRawIds = new Set();
      }
    }
  }
};
