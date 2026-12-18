import {
  clamp,
  mapVideoToScreen,
  type AprilTagDetection,
  type CameraSource,
} from './types';
import type { RawAprilTagWorkerDetection } from './apriltag.worker';

export type AprilTagTrackerStatus = 'idle' | 'worker' | 'degraded';

export interface AprilTagTrackerOptions {
  /** Target AprilTag scan rate in Hz when enabled. Default 10 (~100ms interval). */
  targetFps?: number;
  /** Downscaled grayscale detection width. Default 480. */
  inputWidth?: number;
  /** Downscaled grayscale detection height. Default 270. */
  inputHeight?: number;
  /** AprilTag quad_decimate factor (higher = faster on mobile). Default 2.0. */
  quadDecimate?: number;
  /** Maximum detections per frame (`0` = all). Default 0. */
  maxDetections?: number;
  /** Path to vendored `apriltag_wasm.js`. Default `'/wasm/apriltag_wasm.js'`. */
  wasmJsPath?: string;
  /** Path to vendored `apriltag_wasm.wasm`. Default `'/wasm/apriltag_wasm.wasm'`. */
  wasmBinaryPath?: string;
  /** Duration (ms) before stale detections clear if no fresh worker result arrives. Default 450. */
  staleDetectionMs?: number;
  /** Whether frame scanning starts enabled. Default true. */
  enabled?: boolean;
}

interface WorkerOutboundMsg {
  type: 'ready' | 'result' | 'error';
  timestampMs?: number;
  detections?: RawAprilTagWorkerDetection[];
  inferenceMs?: number;
  message?: string;
  fatal?: boolean;
}

/**
 * Official University of Michigan `tag36h11` 36-bit codes for IDs `0..15`
 * (from `AprilRobotics/apriltag` `tag36h11.c`, BSD-2-Clause).
 */
export const TAG36H11_CODES: readonly bigint[] = [
  0x0000000d7e00984bn, // 0
  0x0000000dda664ca7n, // 1
  0x0000000dc4a1c821n, // 2
  0x0000000e17b470e9n, // 3
  0x0000000ef91d01b1n, // 4
  0x0000000f429cdd73n, // 5
  0x000000005da29225n, // 6
  0x00000001106cba43n, // 7
  0x0000000223bed79dn, // 8
  0x000000021f51213cn, // 9
  0x000000033eb19ca6n, // 10
  0x00000003f76eb0f8n, // 11
  0x0000000469a97414n, // 12
  0x000000045dcfe0b0n, // 13
  0x00000004a6465f72n, // 14
  0x000000051801db96n, // 15
] as const;

/** Official `tag36h11` bit X coordinates inside the 8×8 bordered payload (`1..6`). */
const TAG36H11_BIT_X = [
  1, 2, 3, 4, 5, 2, 3, 4, 3,
  6, 6, 6, 6, 6, 5, 5, 5, 4,
  6, 5, 4, 3, 2, 5, 4, 3, 4,
  1, 1, 1, 1, 1, 2, 2, 2, 3,
] as const;

/** Official `tag36h11` bit Y coordinates inside the 8×8 bordered payload (`1..6`). */
const TAG36H11_BIT_Y = [
  1, 1, 1, 1, 1, 2, 2, 2, 3,
  1, 2, 3, 4, 5, 2, 3, 4, 3,
  6, 6, 6, 6, 6, 5, 5, 5, 4,
  6, 5, 4, 3, 2, 5, 4, 3, 4,
] as const;

/**
 * Generates the exact official `10×10` `tag36h11` matrix for `tagId` (`0..15`, wrapped mod 16):
 * - Outer 1-cell ring (`0` and `9`): white (`255`) quiet zone
 * - Inner 1-cell ring (`1` and `8`): black (`0`) fiduciary border
 * - Interior `6×6` cells (`2..7` × `2..7`): 36-bit payload (`255` = white, `0` = black)
 */
export function buildTag36h11Matrix(tagId: number): Uint8Array {
  const safeId = ((Math.floor(tagId) % TAG36H11_CODES.length) + TAG36H11_CODES.length) % TAG36H11_CODES.length;
  const code = TAG36H11_CODES[safeId];
  const width = 10;
  const grid = new Uint8Array(width * width); // initialized to 0 (black)

  // Outer 1-cell white border (row 0, row 9, col 0, col 9)
  for (let i = 0; i < width; i++) {
    grid[i] = 255; // top row
    grid[(width - 1) * width + i] = 255; // bottom row
    grid[i * width] = 255; // left col
    grid[i * width + (width - 1)] = 255; // right col
  }

  // Interior 6x6 data bits placed at (bit_x + border_start, bit_y + border_start), border_start = 1
  const nBits = 36;
  for (let i = 0; i < nBits; i++) {
    const bitSet = ((code >> BigInt(nBits - 1 - i)) & 1n) === 1n;
    if (bitSet) {
      const gx = TAG36H11_BIT_X[i] + 1;
      const gy = TAG36H11_BIT_Y[i] + 1;
      grid[gy * width + gx] = 255;
    }
  }

  return grid;
}

/**
 * Renders a crisp, high-contrast, machine-scannable `tag36h11` 10×10 matrix chest badge
 * onto an `HTMLCanvasElement`, ready for displaying on screen or printing.
 */
export function renderAprilTagBadgeCanvas(tagId: number, label: string): HTMLCanvasElement {
  const safeId = ((Math.floor(tagId) % TAG36H11_CODES.length) + TAG36H11_CODES.length) % TAG36H11_CODES.length;
  const displayLabel = (label || `OPERATIVE ${safeId}`).trim().toUpperCase().slice(0, 18);

  const canvas = document.createElement('canvas');
  const width = 440;
  const height = 520;
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  // Solid high-contrast white page background (acts as generous quiet zone for camera scanning)
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Subtle dark print trim border well outside the tag quiet zone
  ctx.strokeStyle = '#0b1320';
  ctx.lineWidth = 4;
  ctx.strokeRect(8, 8, width - 16, height - 16);

  // Compact top tactical header (kept clear of the white quiet zone above the tag)
  ctx.fillStyle = '#0b1320';
  ctx.fillRect(14, 14, width - 28, 38);
  ctx.fillStyle = '#00f0ff';
  ctx.font = '700 15px "Orbitron", "Rajdhani", system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('AR LASER TAG  //  TAG36H11 BADGE', width * 0.5, 33);

  // Exact integer-aligned 10x10 tag36h11 matrix (cellPx = 36 -> 360x360 + 40px white margin around it)
  const cellPx = 36;
  const tagPx = cellPx * 10;
  const originX = Math.floor((width - tagPx) * 0.5); // 40px left/right extra quiet margin
  const originY = 66; // 14px extra white margin below header + 36px built-in white ring = 50px quiet zone!

  ctx.imageSmoothingEnabled = false;
  const matrix = buildTag36h11Matrix(safeId);
  for (let gy = 0; gy < 10; gy++) {
    for (let gx = 0; gx < 10; gx++) {
      const val = matrix[gy * 10 + gx];
      ctx.fillStyle = val > 127 ? '#ffffff' : '#000000';
      ctx.fillRect(originX + gx * cellPx, originY + gy * cellPx, cellPx, cellPx);
    }
  }

  // Bottom callsign + tag ID strip (well below the tag's white quiet zone)
  const footerY = originY + tagPx + 14;
  ctx.fillStyle = '#0b1320';
  ctx.fillRect(14, footerY, width - 28, height - footerY - 14);

  const idText = `TAG #${String(safeId).padStart(2, '0')}`;
  ctx.fillStyle = '#00f0ff';
  ctx.font = '700 22px "Orbitron", "Rajdhani", system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(idText, width * 0.5, footerY + 26);

  ctx.fillStyle = '#ffffff';
  ctx.font = '700 18px "Rajdhani", system-ui, -apple-system, sans-serif';
  ctx.fillText(displayLabel, width * 0.5, footerY + 54);

  return canvas;
}

/**
 * Tier-2 optional AprilTag (`tag36h11`) WASM tracker running off the main thread in
 * `apriltag.worker.ts` at ~10 Hz on downscaled grayscale frames.
 *
 * Returns viewport cover-fit `AprilTagDetection[]` directly compatible with
 * `PlayerIdentifier.updateTagDetections()`. Fails gracefully to a silent no-op if
 * Web Workers or vendored WASM assets are unavailable.
 */
export class AprilTagTracker {
  private readonly intervalMs: number;
  private readonly inputWidth: number;
  private readonly inputHeight: number;
  private readonly quadDecimate: number;
  private readonly maxDetections: number;
  private readonly wasmJsPath: string;
  private readonly wasmBinaryPath: string;
  private readonly staleDetectionMs: number;

  private _status: AprilTagTrackerStatus = 'idle';
  private _enabled: boolean;
  private _lastError: string | null = null;
  private _lastInferenceMs = 0;

  private worker: Worker | null = null;
  private workerInFlight = false;
  private initPromise: Promise<void> | null = null;
  private disposed = false;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;

  private lastDispatchMs = -Infinity;
  private lastResultMs = -Infinity;
  private lastVideoAspect = 16 / 9;
  private lastViewportAspect = 16 / 9;

  private rawDetections: RawAprilTagWorkerDetection[] = [];
  private projectedDetections: AprilTagDetection[] = [];

  constructor(options: AprilTagTrackerOptions = {}) {
    const targetFps = clamp(options.targetFps ?? 10, 2, 20);
    this.intervalMs = 1000 / targetFps;
    this.inputWidth = options.inputWidth ?? 480;
    this.inputHeight = options.inputHeight ?? 270;
    this.quadDecimate = options.quadDecimate ?? 2.0;
    this.maxDetections = options.maxDetections ?? 0;
    this.wasmJsPath = options.wasmJsPath ?? '/wasm/apriltag_wasm.js';
    this.wasmBinaryPath = options.wasmBinaryPath ?? '/wasm/apriltag_wasm.wasm';
    this.staleDetectionMs = options.staleDetectionMs ?? 450;
    this._enabled = options.enabled ?? true;
  }

  get status(): AprilTagTrackerStatus {
    return this._status;
  }

  get isReady(): boolean {
    return this._status === 'worker';
  }

  get enabled(): boolean {
    return this._enabled;
  }

  get inferenceMs(): number {
    return this._lastInferenceMs;
  }

  get error(): string | null {
    return this._lastError;
  }

  setEnabled(enabled: boolean): void {
    this._enabled = enabled;
    if (!enabled) {
      this.rawDetections = [];
      this.projectedDetections = [];
    }
  }

  /**
   * Initializes the local AprilTag WASM Web Worker. Idempotent; never throws if
   * Web Workers or WASM assets are unavailable (enters `'degraded'` mode cleanly).
   */
  async init(): Promise<void> {
    if (this.isReady || this.disposed) return;
    if (this.initPromise) return this.initPromise;

    this.ensureCanvas();

    this.initPromise = this.initWorker().finally(() => {
      this.initPromise = null;
    });
    return this.initPromise;
  }

  private initWorker(): Promise<void> {
    if (typeof Worker === 'undefined' || typeof window === 'undefined') {
      this._status = 'degraded';
      this._lastError = 'Web Worker API unavailable';
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeoutId);
        if (!ok) {
          this._status = 'degraded';
          if (this.worker) {
            this.worker.terminate();
            this.worker = null;
          }
        }
        resolve();
      };

      const timeoutId = window.setTimeout(() => {
        this._lastError = 'AprilTag WASM worker initialization timeout';
        finish(false);
      }, 10000);

      try {
        const worker = new Worker(new URL('./apriltag.worker.ts', import.meta.url), {
          type: 'module',
        });
        this.worker = worker;

        worker.onerror = (ev) => {
          this._lastError = ev.message || 'AprilTag worker script error';
          this.workerInFlight = false;
          if (!settled) {
            finish(false);
          } else {
            this._status = 'degraded';
            this.rawDetections = [];
            this.projectedDetections = [];
          }
        };

        worker.onmessage = (ev: MessageEvent<WorkerOutboundMsg>) => {
          const msg = ev.data;
          if (msg.type === 'ready') {
            this._status = 'worker';
            this._lastError = null;
            finish(true);
            return;
          }

          if (msg.type === 'result') {
            this.workerInFlight = false;
            this._lastInferenceMs = msg.inferenceMs ?? 0;
            this.lastResultMs = msg.timestampMs ?? performance.now();
            this.rawDetections = msg.detections ?? [];
            this.projectDetections();
            return;
          }

          if (msg.type === 'error') {
            this.workerInFlight = false;
            this._lastError = msg.message ?? 'AprilTag worker error';
            if (msg.fatal && !settled) {
              finish(false);
            }
          }
        };

        const wasmJsUrl = new URL(this.wasmJsPath, window.location.href).href;
        const wasmBinaryUrl = new URL(this.wasmBinaryPath, window.location.href).href;

        worker.postMessage({
          type: 'init',
          wasmJsUrl,
          wasmBinaryUrl,
          quadDecimate: this.quadDecimate,
          maxDetections: this.maxDetections,
        });
      } catch (err) {
        this._lastError = err instanceof Error ? err.message : String(err);
        finish(false);
      }
    });
  }

  /**
   * Call once per render frame when Tag Mode is active.
   * Throttles grayscale downscaling & WASM worker dispatch to ~10 Hz and returns
   * viewport cover-fit `AprilTagDetection[]` ready for `PlayerIdentifier.updateTagDetections()`.
   */
  update(
    source: CameraSource | null,
    nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now(),
    viewportAspect?: number,
  ): AprilTagDetection[] {
    if (viewportAspect && Number.isFinite(viewportAspect) && viewportAspect > 0) {
      this.lastViewportAspect = viewportAspect;
    } else if (typeof window !== 'undefined' && window.innerHeight > 0) {
      this.lastViewportAspect = window.innerWidth / window.innerHeight;
    }

    if (!this._enabled || !this.isReady) {
      return [];
    }

    // Expire stale detections if worker hasn't reported recently
    if (this.projectedDetections.length > 0 && nowMs - this.lastResultMs > this.staleDetectionMs) {
      this.rawDetections = [];
      this.projectedDetections = [];
    }

    if (
      source &&
      this.worker &&
      !this.workerInFlight &&
      nowMs - this.lastDispatchMs >= this.intervalMs
    ) {
      const dims = getSourceDimensions(source);
      if (dims && dims.width > 0 && dims.height > 0) {
        this.lastVideoAspect = dims.width / dims.height;
        this.dispatchGrayscaleFrame(source, nowMs);
      }
    }

    return this.projectedDetections;
  }

  getDetections(): AprilTagDetection[] {
    return this.projectedDetections;
  }

  private dispatchGrayscaleFrame(source: CameraSource, nowMs: number): void {
    this.ensureCanvas();
    if (!this.canvas || !this.ctx || !this.worker) return;

    this.lastDispatchMs = nowMs;
    this.workerInFlight = true;

    const w = this.inputWidth;
    const h = this.inputHeight;
    let rgba: Uint8ClampedArray;
    try {
      this.ctx.drawImage(source, 0, 0, w, h);
      rgba = this.ctx.getImageData(0, 0, w, h).data;
    } catch {
      this.workerInFlight = false;
      return;
    }

    // Fast integer Rec.601 grayscale conversion (zero per-pixel floats)
    const pixelCount = w * h;
    const gray = new Uint8Array(pixelCount);
    for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
      gray[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
    }

    try {
      this.worker.postMessage(
        {
          type: 'detect',
          grayscale: gray.buffer,
          width: w,
          height: h,
          timestampMs: nowMs,
        },
        [gray.buffer],
      );
    } catch {
      this.workerInFlight = false;
    }
  }

  private projectDetections(): void {
    const projected: AprilTagDetection[] = [];
    for (const det of this.rawDetections) {
      const center = mapVideoToScreen(
        det.centerX,
        det.centerY,
        this.lastVideoAspect,
        this.lastViewportAspect,
      );
      const topLeft = mapVideoToScreen(
        det.minX,
        det.minY,
        this.lastVideoAspect,
        this.lastViewportAspect,
      );
      const botRight = mapVideoToScreen(
        det.maxX,
        det.maxY,
        this.lastVideoAspect,
        this.lastViewportAspect,
      );

      projected.push({
        tagId: det.tagId,
        centerX: clamp(center.x, 0, 1),
        centerY: clamp(center.y, 0, 1),
        bbox: {
          minX: clamp(Math.min(topLeft.x, botRight.x), 0, 1),
          minY: clamp(Math.min(topLeft.y, botRight.y), 0, 1),
          maxX: clamp(Math.max(topLeft.x, botRight.x), 0, 1),
          maxY: clamp(Math.max(topLeft.y, botRight.y), 0, 1),
        },
        confidence: det.confidence,
      });
    }
    this.projectedDetections = projected;
  }

  private ensureCanvas(): void {
    if (this.canvas || typeof document === 'undefined') return;
    const canvas = document.createElement('canvas');
    canvas.width = this.inputWidth;
    canvas.height = this.inputHeight;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  }

  dispose(): void {
    this.disposed = true;
    this._enabled = false;
    if (this.worker) {
      try {
        this.worker.postMessage({ type: 'dispose' });
      } catch {
        // Ignore postMessage on terminated worker
      }
      this.worker.terminate();
      this.worker = null;
    }
    this.workerInFlight = false;
    this.canvas = null;
    this.ctx = null;
    this.rawDetections = [];
    this.projectedDetections = [];
    this._status = 'idle';
  }
}

function getSourceDimensions(source: CameraSource): { width: number; height: number } | null {
  if (typeof HTMLVideoElement !== 'undefined' && source instanceof HTMLVideoElement) {
    if (source.readyState < 2 || source.videoWidth <= 0 || source.videoHeight <= 0) return null;
    return { width: source.videoWidth, height: source.videoHeight };
  }
  if (source.width <= 0 || source.height <= 0) return null;
  return { width: source.width, height: source.height };
}
