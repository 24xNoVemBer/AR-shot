import {
  FilesetResolver,
  ObjectDetector,
  PoseLandmarker,
  type NormalizedLandmark,
} from '@mediapipe/tasks-vision';
import { OneEuroFilter } from '1eurofilter';
import { converter, modeLab, modeRgb, useMode } from 'culori/fn';
import {
  FALLBACK_POSE_THRESHOLDS,
  OBJECT_DETECTOR_CONFIG,
  TWO_STAGE_POSE_THRESHOLDS,
  filterVerifiedPersonBoxes,
  filterVerifiedPoses,
  prunePreviousPersonBoxes,
  type VerifiedPersonBox,
} from './humanGate';
import {
  clamp,
  computeBoxIoU,
  mapVideoToScreen,
  type AppearanceSignature,
  type CameraSource,
  type LabColor,
  type NormalizedBox,
  type PoseLandmark,
  type TrackedPose,
} from './types';

// Register minimal tree-shaken culori modes for sRGB -> CIELAB conversion
useMode(modeRgb);
useMode(modeLab);
const rgbToLab = converter('lab');

const MAX_POSES = 6;
const NUM_LANDMARKS = 33;
const DEFAULT_WASM_PATH = '/wasm';
const DEFAULT_MODEL_PATH = '/models/pose_landmarker_full.task';
const DEFAULT_LITE_MODEL_PATH = '/models/pose_landmarker_lite.task';
const DEFAULT_OBJECT_MODEL_PATH = '/models/efficientdet_lite0.tflite';
const CDN_WASM_PATH = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/wasm';
const CDN_MODEL_PATH =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task';
const CDN_LITE_MODEL_PATH =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task';
const CDN_OBJECT_MODEL_PATH =
  'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/latest/efficientdet_lite0.tflite';
const CDN_OBJECT_MODEL_INT8_PATH =
  'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/latest/efficientdet_lite0.tflite';

const DEFAULT_MIN_CONFIRM_FRAMES = 3;
const STALE_TRACK_EXPIRY_MS = 200;
const MAX_CONSECUTIVE_EMPTY_FRAMES = 2;

export type PoseTrackerBackend = 'idle' | 'worker' | 'main-thread' | 'degraded';

export interface PoseTrackerOptions {
  /** Maximum tracked players (1..6). Default 6. */
  numPoses?: number;
  /** Target CV inference rate in Hz (18-20 Hz keeps mobile 60fps smooth). Default 19. */
  targetFps?: number;
  /** Downscaled inference width. Default 480. */
  inputWidth?: number;
  /** Downscaled inference height. Default 270. */
  inputHeight?: number;
  /** Horizontal camera FOV in degrees for gyro inter-frame compensation. Default 62. */
  cameraHorizontalFovDeg?: number;
  /** Local WASM directory path. Default '/wasm'. */
  wasmPath?: string;
  /** Preferred local PoseLandmarker model path. Default '/models/pose_landmarker_full.task'. */
  modelPath?: string;
  /** Preferred local ObjectDetector model path. Default '/models/efficientdet_lite0.tflite'. */
  objectModelPath?: string;
  /** Prefer GPU delegate before falling back to CPU. Default true. */
  preferGpu?: boolean;
  /** Disable Web Worker and force main-thread fallback. Default false. */
  disableWorker?: boolean;
  /** Maximum damped 2D velocity extrapolation horizon in ms (clamped 0..80). Default 80. */
  maxExtrapolationMs?: number;
  /** Consecutive/accumulated CV frames required before emitting a new pose track. Default 3. */
  minConfirmFrames?: number;
}

const VELOCITY_EMA_ALPHA = 0.42;
const VELOCITY_DAMPING_RATE = 8.0; // 1/sec exponential velocity decay over <= 80ms
const VELOCITY_DEADZONE = 0.03; // normalized video units/sec below which velocity decays to 0
const MAX_LANDMARK_SPEED = 2.2; // normalized video units/sec spike clamp
const MAX_PREDICTION_OFFSET = 0.14; // normalized video coordinate cap per landmark

/**
 * Computes the exponentially damped effective extrapolation time (in seconds)
 * for an elapsed interval `elapsedMs` since the last CV observation, strictly
 * capped at `maxMs` (<= 80ms) so fast lateral peeks track smoothly without overshoot.
 */
export function computeDampedExtrapolationSec(elapsedMs: number, maxMs = 80): number {
  const clampedMaxMs = clamp(maxMs, 0, 80);
  const clampedSec = clamp(elapsedMs, 0, clampedMaxMs) * 0.001;
  if (clampedSec <= 0) return 0;
  return (1 - Math.exp(-VELOCITY_DAMPING_RATE * clampedSec)) / VELOCITY_DAMPING_RATE;
}

interface PoseTrackSlot {
  trackId: number;
  active: boolean;
  ageFrames: number;
  lastCvMs: number;
  /** 33 pairs of pre-allocated 1-Euro filters (x, y) per landmark. */
  filtersX: OneEuroFilter[];
  filtersY: OneEuroFilter[];
  /** Smoothed landmarks in video [0..1] space at last CV update. */
  filteredVideoLandmarks: PoseLandmark[];
  /** Previous CV frame's filtered video coordinates for velocity estimation. */
  prevFilteredX: Float32Array;
  prevFilteredY: Float32Array;
  /** Exponentially smoothed 2D landmark velocity (normalized video units/sec). */
  velX: Float32Array;
  velY: Float32Array;
  /** Raw unsmoothed landmarks in video [0..1] space for color sampling. */
  rawVideoLandmarks: PoseLandmark[];
  /** Accumulated gyro shift in normalized screen units since last CV update. */
  gyroOffsetX: number;
  gyroOffsetY: number;
  /** Latest projected, velocity-extrapolated & gyro-compensated TrackedPose snapshot. */
  pose: TrackedPose;
}

interface WorkerOutboundMsg {
  type: 'ready' | 'result' | 'error';
  delegate?: 'GPU' | 'CPU';
  usedCdn?: boolean;
  personDetectorActive?: boolean;
  timestampMs?: number;
  poses?: PoseLandmark[][];
  inferenceMs?: number;
  message?: string;
  fatal?: boolean;
}

// Reusable tiny offscreen canvas for fast 12x12 torso/leg CIELAB appearance sampling
let sharedSampleCanvas: HTMLCanvasElement | null = null;
let sharedSampleCtx: CanvasRenderingContext2D | null = null;
const SAMPLE_CANVAS_W = 240;
const SAMPLE_CANVAS_H = 135;

/**
 * Multi-player Two-Stage Verified-Human MediaPipe tracker:
 * Stage 1: COCO `ObjectDetector` (`efficientdet_lite0.tflite`) with cross-class non-human
 * suppression + hysteresis (`person` vs furniture). Short-circuits when 0 verified persons exist.
 * Stage 2: `PoseLandmarker` (`pose_landmarker_full.task`, lite fallback) gated by anatomical
 * plausibility, pose-in-person-box matching, and 3-frame temporal track confirmation.
 *
 * - Runs off the main thread in `pose.worker.ts` at 18–20 Hz on downscaled `480×270` frames,
 *   with automatic graceful fallback to main-thread throttled inference if a mobile browser
 *   lacks Worker OffscreenCanvas/WASM support.
 * - Smooths tracked pose keypoints at 60fps via pre-allocated `1eurofilter` instances AND
 *   applies `gyroDeltaYaw` / `gyroDeltaPitch` angular offset compensation between CV ticks.
 * - Maps poses accurately into cover-fit viewport screen coordinates `[0..1]`.
 */
export class PoseTracker {
  private readonly numPoses: number;
  private readonly inferenceIntervalMs: number;
  private readonly inputWidth: number;
  private readonly inputHeight: number;
  private readonly hFovRad: number;
  private readonly wasmPath: string;
  private readonly modelPath: string;
  private readonly objectModelPath: string;
  private readonly preferGpu: boolean;
  private readonly disableWorker: boolean;
  private readonly maxExtrapolationMs: number;
  private readonly minConfirmFrames: number;

  private backend: PoseTrackerBackend = 'idle';
  private activeDelegate: 'GPU' | 'CPU' | 'none' = 'none';
  private isPersonDetectorActive = false;
  private lastError: string | null = null;
  private lastInferenceMs = 0;

  private worker: Worker | null = null;
  private workerInFlight = false;
  private mainObjectDetector: ObjectDetector | null = null;
  private mainLandmarker: PoseLandmarker | null = null;
  private mainLastVideoTs = -1;
  private mainPrevPersonBoxes: VerifiedPersonBox[] = [];

  private downscaleCanvas: HTMLCanvasElement | null = null;
  private downscaleCtx: CanvasRenderingContext2D | null = null;

  private lastDispatchMs = -Infinity;
  private nextTrackId = 1;
  private consecutiveEmptyFrames = 0;
  private readonly slots: PoseTrackSlot[] = [];
  private activePoses: TrackedPose[] = [];
  private lastVideoAspect = 16 / 9;
  private lastViewportAspect = 16 / 9;

  private initPromise: Promise<void> | null = null;
  private disposed = false;

  constructor(options: PoseTrackerOptions = {}) {
    this.numPoses = clamp(options.numPoses ?? MAX_POSES, 1, MAX_POSES);
    const targetFps = clamp(options.targetFps ?? 19, 10, 30);
    this.inferenceIntervalMs = 1000 / targetFps;
    this.inputWidth = options.inputWidth ?? 480;
    this.inputHeight = options.inputHeight ?? 270;
    this.hFovRad = ((options.cameraHorizontalFovDeg ?? 62) * Math.PI) / 180;
    this.wasmPath = options.wasmPath ?? DEFAULT_WASM_PATH;
    this.modelPath = options.modelPath ?? DEFAULT_MODEL_PATH;
    this.objectModelPath = options.objectModelPath ?? DEFAULT_OBJECT_MODEL_PATH;
    this.preferGpu = options.preferGpu ?? true;
    this.disableWorker = options.disableWorker ?? false;
    this.maxExtrapolationMs = clamp(options.maxExtrapolationMs ?? 80, 0, 80);
    this.minConfirmFrames = Math.max(1, Math.round(options.minConfirmFrames ?? DEFAULT_MIN_CONFIRM_FRAMES));

    for (let i = 0; i < this.numPoses; i++) {
      this.slots.push(this.createEmptySlot());
    }
  }

  get status(): PoseTrackerBackend {
    return this.backend;
  }

  get delegate(): 'GPU' | 'CPU' | 'none' {
    return this.activeDelegate;
  }

  get isReady(): boolean {
    return this.backend === 'worker' || this.backend === 'main-thread';
  }

  get personDetectorActive(): boolean {
    return this.isPersonDetectorActive;
  }

  get inferenceMs(): number {
    return this.lastInferenceMs;
  }

  get error(): string | null {
    return this.lastError;
  }

  /**
   * Initializes MediaPipe PoseLandmarker (Web Worker first, main-thread fallback second,
   * degraded no-throw mode if offline without model assets).
   */
  async init(): Promise<void> {
    if (this.isReady || this.disposed) return;
    if (this.initPromise) return this.initPromise;

    this.ensureDownscaleCanvas();

    this.initPromise = this.initInternal().finally(() => {
      this.initPromise = null;
    });
    return this.initPromise;
  }

  private async initInternal(): Promise<void> {
    const canUseWorker =
      !this.disableWorker &&
      typeof Worker !== 'undefined' &&
      typeof createImageBitmap === 'function';

    if (canUseWorker) {
      const workerOk = await this.initWorkerBackend();
      if (workerOk) return;
    }

    const mainOk = await this.initMainThreadBackend();
    if (mainOk) return;

    this.backend = 'degraded';
    this.activeDelegate = 'none';
    this.isPersonDetectorActive = false;
  }

  private getPoseModelPaths(): string[] {
    return dedupeStrings([
      this.modelPath,
      DEFAULT_MODEL_PATH,
      DEFAULT_LITE_MODEL_PATH,
      CDN_MODEL_PATH,
      CDN_LITE_MODEL_PATH,
    ]);
  }

  private getObjectModelPaths(): string[] {
    return dedupeStrings([
      this.objectModelPath,
      DEFAULT_OBJECT_MODEL_PATH,
      CDN_OBJECT_MODEL_PATH,
      CDN_OBJECT_MODEL_INT8_PATH,
    ]);
  }

  private initWorkerBackend(): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeoutId);
        if (!ok && this.worker) {
          this.worker.terminate();
          this.worker = null;
        }
        resolve(ok);
      };

      const timeoutId = window.setTimeout(() => {
        this.lastError = 'Pose worker initialization timeout';
        finish(false);
      }, 20000);

      try {
        const worker = new Worker(new URL('./pose.worker.ts', import.meta.url), {
          type: 'module',
        });
        this.worker = worker;

        worker.onerror = (ev) => {
          this.lastError = ev.message || 'Pose worker script error';
          this.workerInFlight = false;
          if (!settled) {
            finish(false);
          } else if (!this.disposed) {
            // Runtime crash after init -> switch cleanly to main-thread fallback
            worker.terminate();
            this.worker = null;
            this.backend = 'idle';
            this.isPersonDetectorActive = false;
            void this.initMainThreadBackend();
          }
        };

        worker.onmessage = (ev: MessageEvent<WorkerOutboundMsg>) => {
          const msg = ev.data;
          if (msg.type === 'ready') {
            this.backend = 'worker';
            this.activeDelegate = msg.delegate ?? 'GPU';
            this.isPersonDetectorActive = Boolean(msg.personDetectorActive);
            finish(true);
            return;
          }

          if (msg.type === 'result') {
            this.workerInFlight = false;
            this.lastInferenceMs = msg.inferenceMs ?? 0;
            if (msg.poses) {
              this.ingestCvDetections(msg.poses, msg.timestampMs ?? performance.now());
            }
            return;
          }

          if (msg.type === 'error') {
            this.workerInFlight = false;
            this.lastError = msg.message ?? 'Pose worker error';
            if (msg.fatal && !settled) {
              finish(false);
            }
          }
        };

        worker.postMessage({
          type: 'init',
          wasmPath: this.wasmPath,
          cdnWasmPath: CDN_WASM_PATH,
          poseModelPaths: this.getPoseModelPaths(),
          objectModelPaths: this.getObjectModelPaths(),
          modelPath: this.modelPath,
          cdnModelPath: CDN_MODEL_PATH,
          numPoses: this.numPoses,
          preferGpu: this.preferGpu,
        });
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : String(err);
        finish(false);
      }
    });
  }

  private async initMainThreadBackend(): Promise<boolean> {
    if (this.disposed) return false;

    const wasmSources = dedupeStrings([this.wasmPath, CDN_WASM_PATH]);
    const poseModelPaths = this.getPoseModelPaths();
    const objectModelPaths = this.getObjectModelPaths();
    const baseDelegates: Array<'GPU' | 'CPU'> = this.preferGpu ? ['GPU', 'CPU'] : ['CPU'];

    for (const wasmPath of wasmSources) {
      let fileset;
      try {
        fileset = await FilesetResolver.forVisionTasks(wasmPath);
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : String(err);
        continue;
      }

      // Stage 1: Try to initialize EfficientDet-Lite0 ObjectDetector (no categoryAllowlist)
      let detector: ObjectDetector | null = null;
      let detectorDelegate: 'GPU' | 'CPU' | null = null;

      for (const objModelPath of objectModelPaths) {
        for (const delegate of baseDelegates) {
          try {
            detector = await ObjectDetector.createFromOptions(fileset, {
              baseOptions: {
                modelAssetPath: objModelPath,
                delegate,
              },
              runningMode: 'VIDEO',
              scoreThreshold: OBJECT_DETECTOR_CONFIG.scoreThreshold,
              maxResults: OBJECT_DETECTOR_CONFIG.maxResults,
            });
            detectorDelegate = delegate;
            break;
          } catch {
            // Try next delegate or fallback ObjectDetector model URL
          }
        }
        if (detector) break;
      }

      if (this.disposed) {
        detector?.close();
        return false;
      }

      // Stage 2: Initialize PoseLandmarker (full preferred -> lite fallback)
      const thresholds = detector ? TWO_STAGE_POSE_THRESHOLDS : FALLBACK_POSE_THRESHOLDS;
      const poseDelegates: Array<'GPU' | 'CPU'> =
        detectorDelegate && baseDelegates.includes(detectorDelegate)
          ? [detectorDelegate, ...baseDelegates.filter((d) => d !== detectorDelegate)]
          : baseDelegates;

      for (const poseModelPath of poseModelPaths) {
        for (const delegate of poseDelegates) {
          try {
            const instance = await PoseLandmarker.createFromOptions(fileset, {
              baseOptions: {
                modelAssetPath: poseModelPath,
                delegate,
              },
              runningMode: 'VIDEO',
              numPoses: this.numPoses,
              minPoseDetectionConfidence: thresholds.minPoseDetectionConfidence,
              minPosePresenceConfidence: thresholds.minPosePresenceConfidence,
              minTrackingConfidence: thresholds.minTrackingConfidence,
              outputSegmentationMasks: false,
            });
            if (this.disposed) {
              instance.close();
              detector?.close();
              return false;
            }
            this.mainObjectDetector?.close();
            this.mainLandmarker?.close();
            this.mainObjectDetector = detector;
            this.mainLandmarker = instance;
            this.mainPrevPersonBoxes = [];
            this.mainLastVideoTs = -1;
            this.backend = 'main-thread';
            this.activeDelegate = delegate;
            this.isPersonDetectorActive = detector !== null;
            return true;
          } catch (err) {
            this.lastError = err instanceof Error ? err.message : String(err);
          }
        }
      }

      detector?.close();
    }

    return false;
  }

  /**
   * Call once per 60fps render frame.
   *
   * - Dispatches downscaled `480×270` camera frames at ~18–20 Hz to the CV backend.
   * - Applies immediate gyro delta compensation (`gyroDeltaYaw`, `gyroDeltaPitch` in radians)
   *   and refreshes viewport cover-fit projection on all active tracked poses at 60fps.
   */
  update(
    source: CameraSource | null,
    nowMs = performance.now(),
    gyroDeltaYaw = 0,
    gyroDeltaPitch = 0,
    viewportAspect?: number,
  ): TrackedPose[] {
    if (viewportAspect && Number.isFinite(viewportAspect) && viewportAspect > 0) {
      this.lastViewportAspect = viewportAspect;
    } else if (typeof window !== 'undefined' && window.innerHeight > 0) {
      this.lastViewportAspect = window.innerWidth / window.innerHeight;
    }

    // 1. Apply 60fps gyro angular compensation between CV ticks
    const vFovRad = 2 * Math.atan(Math.tan(this.hFovRad * 0.5) / Math.max(0.5, this.lastViewportAspect));
    const dScreenX = Number.isFinite(gyroDeltaYaw) ? -gyroDeltaYaw / Math.max(0.25, this.hFovRad) : 0;
    const dScreenY = Number.isFinite(gyroDeltaPitch) ? gyroDeltaPitch / Math.max(0.25, vFovRad) : 0;

    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (!slot.active) continue;

      // Expire stale tracks not refreshed by CV within 200 ms
      if (nowMs - slot.lastCvMs > STALE_TRACK_EXPIRY_MS) {
        this.resetSlot(slot);
        continue;
      }

      slot.gyroOffsetX = clamp(slot.gyroOffsetX + dScreenX, -0.25, 0.25);
      slot.gyroOffsetY = clamp(slot.gyroOffsetY + dScreenY, -0.25, 0.25);
      this.rebuildSlotPose(slot, nowMs);
    }

    // 2. Throttled 18–20 Hz CV dispatch on downscaled 480×270 canvas
    if (source && this.isReady && nowMs - this.lastDispatchMs >= this.inferenceIntervalMs) {
      const dims = getSourceDimensions(source);
      if (dims && dims.width > 0 && dims.height > 0) {
        this.lastVideoAspect = dims.width / dims.height;
        this.dispatchFrame(source, nowMs);
      }
    }

    // 3. Collect confirmed active poses sorted by proximity (largest distanceScore first)
    this.refreshActivePoses();
    return this.activePoses;
  }

  private refreshActivePoses(): void {
    this.activePoses = [];
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (slot.active && slot.ageFrames >= this.minConfirmFrames) {
        this.activePoses.push(slot.pose);
      }
    }
    this.activePoses.sort((a, b) => b.distanceScore - a.distanceScore);
  }

  private resetSlot(slot: PoseTrackSlot): void {
    slot.active = false;
    slot.ageFrames = 0;
    slot.gyroOffsetX = 0;
    slot.gyroOffsetY = 0;
    slot.velX.fill(0);
    slot.velY.fill(0);
  }

  private clearAllSlots(): void {
    for (let i = 0; i < this.slots.length; i++) {
      this.resetSlot(this.slots[i]);
    }
  }

  getPoses(): TrackedPose[] {
    return this.activePoses;
  }

  /**
   * Samples a 12×12 inner torso quad `[11,12,23,24]` and upper-leg quad `[23,24,25,26]`
   * from `source` into CIELAB via `culori/fn`.
   */
  samplePlayerAppearance(source: CameraSource, pose: TrackedPose): AppearanceSignature | null {
    return samplePlayerAppearance(source, pose);
  }

  /**
   * Convenience helper for Lobby 2-Second Camera Outfit Enrollment: samples the most
   * prominent detected pose, or falls back to center chest/waist crops if standing close.
   */
  sampleEnrollmentAppearance(source: CameraSource): AppearanceSignature | null {
    if (this.activePoses.length > 0) {
      const sampled = samplePlayerAppearance(source, this.activePoses[0]);
      if (sampled) return sampled;
    }
    return sampleCenterFallbackAppearance(source);
  }

  private dispatchFrame(source: CameraSource, nowMs: number): void {
    this.ensureDownscaleCanvas();
    if (!this.downscaleCanvas || !this.downscaleCtx) return;

    if (this.backend === 'worker' && this.worker) {
      if (this.workerInFlight) return;

      this.lastDispatchMs = nowMs;
      this.workerInFlight = true;

      try {
        this.downscaleCtx.drawImage(source, 0, 0, this.inputWidth, this.inputHeight);
      } catch {
        this.workerInFlight = false;
        return;
      }

      void createImageBitmap(this.downscaleCanvas)
        .then((bitmap) => {
          if (!this.worker || this.disposed) {
            bitmap.close();
            this.workerInFlight = false;
            return;
          }
          this.worker.postMessage({ type: 'frame', bitmap, timestampMs: nowMs }, [bitmap]);
        })
        .catch(() => {
          this.workerInFlight = false;
        });
      return;
    }

    if (this.backend === 'main-thread' && this.mainLandmarker) {
      this.lastDispatchMs = nowMs;
      const t0 = performance.now();
      try {
        this.downscaleCtx.drawImage(source, 0, 0, this.inputWidth, this.inputHeight);
        const tsFloor = Math.floor(nowMs);
        const safeTs = tsFloor > this.mainLastVideoTs ? tsFloor : this.mainLastVideoTs + 1;
        this.mainLastVideoTs = safeTs;

        let poses: PoseLandmark[][] = [];

        if (this.mainObjectDetector) {
          const detResult = this.mainObjectDetector.detectForVideo(this.downscaleCanvas, safeTs);
          const verifiedPersons = filterVerifiedPersonBoxes(
            detResult.detections,
            this.mainPrevPersonBoxes,
            this.downscaleCanvas.width,
            this.downscaleCanvas.height,
            nowMs,
          );

          if (verifiedPersons.length > 0) {
            this.mainPrevPersonBoxes = verifiedPersons;
            const result = this.mainLandmarker.detectForVideo(this.downscaleCanvas, safeTs);
            const normalized = result.landmarks.map(normalizeMainLandmarks);
            poses = filterVerifiedPoses(normalized, verifiedPersons, true);
          } else {
            // SHORT-CIRCUIT: 0 verified persons -> skip PoseLandmarker completely
            this.mainPrevPersonBoxes = prunePreviousPersonBoxes(this.mainPrevPersonBoxes, nowMs);
            poses = [];
          }
        } else {
          // Degraded offline fallback without ObjectDetector: strict PoseLandmarker + anatomical gate
          const result = this.mainLandmarker.detectForVideo(this.downscaleCanvas, safeTs);
          const normalized = result.landmarks.map(normalizeMainLandmarks);
          poses = filterVerifiedPoses(normalized, [], false);
        }

        this.lastInferenceMs = performance.now() - t0;
        this.ingestCvDetections(poses, nowMs);
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : String(err);
      }
    }
  }

  /**
   * Matches incoming CV pose detections to persistent `PoseTrackSlot` instances via
   * IoU + torso proximity so each player's OneEuroFilter bank stays uncontaminated.
   * Enforces temporal confirmation (`ageFrames >= minConfirmFrames`) and clears all
   * stale slots immediately after `MAX_CONSECUTIVE_EMPTY_FRAMES` empty CV frames.
   */
  private ingestCvDetections(detectedPoses: PoseLandmark[][], timestampMs: number): void {
    // Expire any stale slots before matching incoming detections
    for (let s = 0; s < this.slots.length; s++) {
      const slot = this.slots[s];
      if (slot.active && timestampMs - slot.lastCvMs > STALE_TRACK_EXPIRY_MS) {
        this.resetSlot(slot);
      }
    }

    const validPoses: PoseLandmark[][] = [];
    const detBoxes: Array<{ valid: boolean; box: NormalizedBox; centerX: number; centerY: number }> = [];

    for (let i = 0; i < detectedPoses.length && validPoses.length < this.numPoses; i++) {
      const raw = detectedPoses[i];
      const info = computeRawBoxAndCenter(raw);
      if (!info.valid) continue;
      validPoses.push(raw);
      detBoxes.push(info);
    }

    const detCount = validPoses.length;
    if (detCount === 0) {
      this.consecutiveEmptyFrames += 1;
      if (this.consecutiveEmptyFrames >= MAX_CONSECUTIVE_EMPTY_FRAMES) {
        this.clearAllSlots();
      }
      this.refreshActivePoses();
      return;
    }

    this.consecutiveEmptyFrames = 0;

    const matchedSlotIdx = new Array<number>(detCount).fill(-1);
    const slotUsed = new Array<boolean>(this.slots.length).fill(false);

    // Pairwise similarity candidates (IoU + center proximity)
    const pairs: Array<{ detIdx: number; slotIdx: number; score: number }> = [];
    for (let d = 0; d < detCount; d++) {
      for (let s = 0; s < this.slots.length; s++) {
        const slot = this.slots[s];
        if (!slot.active) continue;
        const prevBox = computeRawBoxAndCenter(slot.rawVideoLandmarks);
        if (!prevBox.valid) continue;
        const iou = computeBoxIoU(detBoxes[d].box, prevBox.box);
        const dist = Math.hypot(
          detBoxes[d].centerX - prevBox.centerX,
          detBoxes[d].centerY - prevBox.centerY,
        );
        if (iou > 0.12 || dist < 0.22) {
          const score = iou * 2.0 + Math.max(0, 1 - dist / 0.25);
          pairs.push({ detIdx: d, slotIdx: s, score });
        }
      }
    }

    pairs.sort((a, b) => b.score - a.score);
    for (const pair of pairs) {
      if (matchedSlotIdx[pair.detIdx] !== -1 || slotUsed[pair.slotIdx]) continue;
      matchedSlotIdx[pair.detIdx] = pair.slotIdx;
      slotUsed[pair.slotIdx] = true;
    }

    const tsSec = timestampMs * 0.001;

    // Update matched tracks & allocate free slots for newly entering players
    for (let d = 0; d < detCount; d++) {
      let sIdx = matchedSlotIdx[d];
      let isNewTrack = false;

      if (sIdx === -1) {
        // Find an inactive slot or reuse the stalest unmatched slot
        sIdx = this.slots.findIndex((s, idx) => !s.active && !slotUsed[idx]);
        if (sIdx === -1) {
          let stalestIdx = -1;
          let stalestMs = Infinity;
          for (let s = 0; s < this.slots.length; s++) {
            if (!slotUsed[s] && this.slots[s].lastCvMs < stalestMs) {
              stalestMs = this.slots[s].lastCvMs;
              stalestIdx = s;
            }
          }
          sIdx = stalestIdx;
        }
        if (sIdx === -1) continue;
        slotUsed[sIdx] = true;
        isNewTrack = true;
      }

      const slot = this.slots[sIdx];
      const raw = validPoses[d];

      const prevCvMs = slot.lastCvMs;
      const prevGyroX = slot.gyroOffsetX;
      const prevGyroY = slot.gyroOffsetY;

      if (isNewTrack) {
        slot.trackId = this.nextTrackId++;
        slot.active = true;
        slot.ageFrames = 1;
        slot.velX.fill(0);
        slot.velY.fill(0);
        for (let k = 0; k < NUM_LANDMARKS; k++) {
          slot.filtersX[k].reset();
          slot.filtersY[k].reset();
        }
      } else {
        slot.ageFrames += 1;
      }

      const dtSec = !isNewTrack ? (timestampMs - prevCvMs) * 0.001 : 0;
      const validVelDt = !isNewTrack && dtSec >= 0.015 && dtSec <= 0.25;

      // Convert accumulated camera gyro offset from screen space back into video space so
      // shooter camera pans do not inject artificial velocity into the target's motion estimate.
      let gyroVideoX = prevGyroX;
      let gyroVideoY = prevGyroY;
      if (this.lastViewportAspect > this.lastVideoAspect) {
        gyroVideoY = prevGyroY * (this.lastVideoAspect / Math.max(0.5, this.lastViewportAspect));
      } else {
        gyroVideoX = prevGyroX * (this.lastViewportAspect / Math.max(0.5, this.lastVideoAspect));
      }

      slot.lastCvMs = timestampMs;
      // Reset inter-tick gyro prediction now that a fresh CV observation arrived
      slot.gyroOffsetX = 0;
      slot.gyroOffsetY = 0;

      const count = Math.min(raw.length, NUM_LANDMARKS);
      for (let k = 0; k < count; k++) {
        const lm = raw[k];
        slot.rawVideoLandmarks[k] = {
          x: lm.x,
          y: lm.y,
          z: lm.z,
          visibility: lm.visibility,
          presence: lm.presence,
        };

        const fx = slot.filtersX[k].filter(lm.x, tsSec);
        const fy = slot.filtersY[k].filter(lm.y, tsSec);

        if (validVelDt) {
          if (lm.visibility < 0.45) {
            // Damp velocity when a landmark becomes occluded so inferred jumps don't overshoot
            slot.velX[k] *= 0.5;
            slot.velY[k] *= 0.5;
          } else {
            const dx = fx - slot.prevFilteredX[k] - gyroVideoX;
            const dy = fy - slot.prevFilteredY[k] - gyroVideoY;
            const rawVx = clamp(dx / dtSec, -MAX_LANDMARK_SPEED, MAX_LANDMARK_SPEED);
            const rawVy = clamp(dy / dtSec, -MAX_LANDMARK_SPEED, MAX_LANDMARK_SPEED);

            if (Math.hypot(rawVx, rawVy) < VELOCITY_DEADZONE) {
              slot.velX[k] *= 0.65;
              slot.velY[k] *= 0.65;
            } else {
              slot.velX[k] = slot.velX[k] * (1 - VELOCITY_EMA_ALPHA) + rawVx * VELOCITY_EMA_ALPHA;
              slot.velY[k] = slot.velY[k] * (1 - VELOCITY_EMA_ALPHA) + rawVy * VELOCITY_EMA_ALPHA;
            }
          }
        } else if (!isNewTrack) {
          slot.velX[k] = 0;
          slot.velY[k] = 0;
        }

        slot.prevFilteredX[k] = fx;
        slot.prevFilteredY[k] = fy;

        slot.filteredVideoLandmarks[k] = {
          x: fx,
          y: fy,
          z: lm.z,
          visibility: lm.visibility,
          presence: lm.presence,
        };
      }

      this.rebuildSlotPose(slot, timestampMs);
    }

    this.refreshActivePoses();
  }

  /**
   * Projects smoothed video-space landmarks into viewport cover-fit screen space [0..1]
   * with short-horizon damped 2D velocity extrapolation (<= 80ms) AND live gyro offset
   * compensation, computing tight bbox & proximity distanceScore.
   */
  private rebuildSlotPose(slot: PoseTrackSlot, nowMs: number): void {
    const screenLandmarks = slot.pose.landmarks;
    const extrapSec =
      slot.ageFrames >= 2
        ? computeDampedExtrapolationSec(nowMs - slot.lastCvMs, this.maxExtrapolationMs)
        : 0;

    let minX = 1;
    let minY = 1;
    let maxX = 0;
    let maxY = 0;
    let anyVisible = false;

    for (let k = 0; k < NUM_LANDMARKS; k++) {
      const lm = slot.filteredVideoLandmarks[k];
      const predDx = extrapSec > 0 ? clamp(slot.velX[k] * extrapSec, -MAX_PREDICTION_OFFSET, MAX_PREDICTION_OFFSET) : 0;
      const predDy = extrapSec > 0 ? clamp(slot.velY[k] * extrapSec, -MAX_PREDICTION_OFFSET, MAX_PREDICTION_OFFSET) : 0;

      const mapped = mapVideoToScreen(
        lm.x + predDx,
        lm.y + predDy,
        this.lastVideoAspect,
        this.lastViewportAspect,
      );
      const sx = mapped.x + slot.gyroOffsetX;
      const sy = mapped.y + slot.gyroOffsetY;

      screenLandmarks[k].x = sx;
      screenLandmarks[k].y = sy;
      screenLandmarks[k].z = lm.z;
      screenLandmarks[k].visibility = lm.visibility;
      screenLandmarks[k].presence = lm.presence;

      if (lm.visibility >= 0.35) {
        anyVisible = true;
        if (sx < minX) minX = sx;
        if (sy < minY) minY = sy;
        if (sx > maxX) maxX = sx;
        if (sy > maxY) maxY = sy;
      }
    }

    if (!anyVisible) {
      this.resetSlot(slot);
      return;
    }

    // Pad bbox slightly so head crown & shoulders are comfortably framed
    const padX = Math.max(0.015, (maxX - minX) * 0.08);
    const padY = Math.max(0.02, (maxY - minY) * 0.06);
    slot.pose.bbox.minX = clamp(minX - padX, 0, 1);
    slot.pose.bbox.minY = clamp(minY - padY, 0, 1);
    slot.pose.bbox.maxX = clamp(maxX + padX, 0, 1);
    slot.pose.bbox.maxY = clamp(maxY + padY, 0, 1);

    // Torso center & shoulder-hip span (proximity metric)
    const lSh = screenLandmarks[11];
    const rSh = screenLandmarks[12];
    const lHip = screenLandmarks[23];
    const rHip = screenLandmarks[24];

    const shMidX = (lSh.x + rSh.x) * 0.5;
    const shMidY = (lSh.y + rSh.y) * 0.5;
    const hipMidX = (lHip.x + rHip.x) * 0.5;
    const hipMidY = (lHip.y + rHip.y) * 0.5;

    const aspect = Math.max(0.5, this.lastViewportAspect);
    const shoulderWidth = Math.hypot((rSh.x - lSh.x) * aspect, rSh.y - lSh.y);
    const torsoHeight = Math.hypot((hipMidX - shMidX) * aspect, hipMidY - shMidY);

    slot.pose.trackId = slot.trackId;
    slot.pose.centerX = (shMidX + hipMidX) * 0.5;
    slot.pose.centerY = (shMidY + hipMidY) * 0.5;
    slot.pose.distanceScore = Math.max(torsoHeight, shoulderWidth * 1.35, slot.pose.bbox.maxY - slot.pose.bbox.minY);

    const coreVis =
      (screenLandmarks[0].visibility +
        lSh.visibility +
        rSh.visibility +
        lHip.visibility +
        rHip.visibility) /
      5;
    slot.pose.visibility = clamp(coreVis, 0, 1);
    slot.pose.lastUpdatedMs = slot.lastCvMs;
    slot.pose.ageFrames = slot.ageFrames;
  }

  private createEmptySlot(): PoseTrackSlot {
    const filtersX: OneEuroFilter[] = [];
    const filtersY: OneEuroFilter[] = [];
    const filteredVideoLandmarks: PoseLandmark[] = [];
    const rawVideoLandmarks: PoseLandmark[] = [];
    const screenLandmarks: PoseLandmark[] = [];

    for (let k = 0; k < NUM_LANDMARKS; k++) {
      // OneEuroFilter(freq=60, minCutoff=1.4, beta=0.05, dCutoff=1.0): zero jitter at rest, <1 frame lag on peeks
      filtersX.push(new OneEuroFilter(60, 1.4, 0.05, 1.0));
      filtersY.push(new OneEuroFilter(60, 1.4, 0.05, 1.0));
      filteredVideoLandmarks.push({ x: 0.5, y: 0.5, z: 0, visibility: 0, presence: 0 });
      rawVideoLandmarks.push({ x: 0.5, y: 0.5, z: 0, visibility: 0, presence: 0 });
      screenLandmarks.push({ x: 0.5, y: 0.5, z: 0, visibility: 0, presence: 0 });
    }

    return {
      trackId: 0,
      active: false,
      ageFrames: 0,
      lastCvMs: 0,
      filtersX,
      filtersY,
      filteredVideoLandmarks,
      prevFilteredX: new Float32Array(NUM_LANDMARKS),
      prevFilteredY: new Float32Array(NUM_LANDMARKS),
      velX: new Float32Array(NUM_LANDMARKS),
      velY: new Float32Array(NUM_LANDMARKS),
      rawVideoLandmarks,
      gyroOffsetX: 0,
      gyroOffsetY: 0,
      pose: {
        trackId: 0,
        landmarks: screenLandmarks,
        rawLandmarks: rawVideoLandmarks,
        bbox: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
        centerX: 0.5,
        centerY: 0.5,
        distanceScore: 0,
        visibility: 0,
        lastUpdatedMs: 0,
        ageFrames: 0,
      },
    };
  }

  private ensureDownscaleCanvas(): void {
    if (this.downscaleCanvas || typeof document === 'undefined') return;
    const canvas = document.createElement('canvas');
    canvas.width = this.inputWidth;
    canvas.height = this.inputHeight;
    this.downscaleCanvas = canvas;
    this.downscaleCtx = canvas.getContext('2d', { alpha: false, willReadFrequently: false });
  }

  dispose(): void {
    this.disposed = true;
    if (this.worker) {
      try {
        this.worker.postMessage({ type: 'dispose' });
      } catch {
        // Ignore postMessage on terminated worker
      }
      this.worker.terminate();
      this.worker = null;
    }
    this.mainObjectDetector?.close();
    this.mainObjectDetector = null;
    this.mainLandmarker?.close();
    this.mainLandmarker = null;
    this.mainPrevPersonBoxes = [];
    this.isPersonDetectorActive = false;
    this.consecutiveEmptyFrames = 0;
    this.clearAllSlots();
    this.downscaleCanvas = null;
    this.downscaleCtx = null;
    this.activePoses = [];
    this.backend = 'idle';
  }
}

/**
 * Samples a 12×12 inner torso quad (`[11, 12, 23, 24]`) and 12×12 upper-leg quad
 * (`[23, 24, 25, 26]`) from the source video/canvas into `CIELAB` via `culori/fn`.
 * Uses trimmed-mean RGB sampling to resist indoor shadows and specular highlights.
 */
export function samplePlayerAppearance(
  source: CameraSource,
  pose: TrackedPose,
): AppearanceSignature | null {
  const ctx = getSharedSampleContext();
  if (!ctx) return null;

  const dims = getSourceDimensions(source);
  if (!dims || dims.width <= 0 || dims.height <= 0) return null;

  const lms = pose.rawLandmarks.length >= 27 ? pose.rawLandmarks : pose.landmarks;
  if (lms.length < 27) return null;

  const lSh = lms[11];
  const rSh = lms[12];
  const lHip = lms[23];
  const rHip = lms[24];

  // Require reasonable torso visibility to avoid sampling background walls
  const torsoVis = (lSh.visibility + rSh.visibility + lHip.visibility + rHip.visibility) * 0.25;
  if (torsoVis < 0.35) return null;

  try {
    ctx.drawImage(source, 0, 0, SAMPLE_CANVAS_W, SAMPLE_CANVAS_H);
  } catch {
    return null;
  }

  const imageData = ctx.getImageData(0, 0, SAMPLE_CANVAS_W, SAMPLE_CANVAS_H);

  // Inner torso quad shrunk 18% toward centroid to stay off arms & background edges
  const upperLab = sampleQuadToLab(imageData, [lSh, rSh, rHip, lHip], 12, 0.18);
  if (!upperLab) return null;

  // Upper-leg quad [23, 24, 25, 26] -> order [lHip, rHip, rKnee, lKnee]
  const lKnee = lms[25];
  const rKnee = lms[26];
  const legVis = (lHip.visibility + rHip.visibility + lKnee.visibility + rKnee.visibility) * 0.25;

  let lowerLab: LabColor | null = null;
  if (legVis >= 0.35) {
    lowerLab = sampleQuadToLab(imageData, [lHip, rHip, rKnee, lKnee], 12, 0.15);
  }

  // If legs are behind a desk/table, sample lower-waist strip or mirror upperLab
  if (!lowerLab) {
    const midLeft = { x: (lSh.x + lHip.x) * 0.5, y: (lSh.y + lHip.y) * 0.5 };
    const midRight = { x: (rSh.x + rHip.x) * 0.5, y: (rSh.y + rHip.y) * 0.5 };
    lowerLab = sampleQuadToLab(imageData, [midLeft, midRight, rHip, lHip], 8, 0.15) ?? { ...upperLab };
  }

  return {
    upper: upperLab,
    lower: lowerLab,
    enrolled: true,
  };
}

/**
 * Fallback swatch sampler for Lobby 2-Second Outfit Enrollment when no full skeleton is in frame.
 */
function sampleCenterFallbackAppearance(source: CameraSource): AppearanceSignature | null {
  const ctx = getSharedSampleContext();
  if (!ctx) return null;
  const dims = getSourceDimensions(source);
  if (!dims || dims.width <= 0 || dims.height <= 0) return null;

  try {
    ctx.drawImage(source, 0, 0, SAMPLE_CANVAS_W, SAMPLE_CANVAS_H);
  } catch {
    return null;
  }

  const imageData = ctx.getImageData(0, 0, SAMPLE_CANVAS_W, SAMPLE_CANVAS_H);
  const upperLab = sampleQuadToLab(
    imageData,
    [
      { x: 0.4, y: 0.3 },
      { x: 0.6, y: 0.3 },
      { x: 0.6, y: 0.55 },
      { x: 0.4, y: 0.55 },
    ],
    12,
    0,
  );
  const lowerLab = sampleQuadToLab(
    imageData,
    [
      { x: 0.4, y: 0.58 },
      { x: 0.6, y: 0.58 },
      { x: 0.6, y: 0.82 },
      { x: 0.4, y: 0.82 },
    ],
    12,
    0,
  );

  if (!upperLab) return null;
  return {
    upper: upperLab,
    lower: lowerLab ?? { ...upperLab },
    enrolled: true,
  };
}

function sampleQuadToLab(
  imageData: ImageData,
  quad: ReadonlyArray<{ x: number; y: number }>,
  gridSize: number,
  shrinkRatio: number,
): LabColor | null {
  const [tl, tr, br, bl] = quad;
  const cx = (tl.x + tr.x + br.x + bl.x) * 0.25;
  const cy = (tl.y + tr.y + br.y + bl.y) * 0.25;

  const s = 1 - shrinkRatio;
  const p0x = cx + (tl.x - cx) * s;
  const p0y = cy + (tl.y - cy) * s;
  const p1x = cx + (tr.x - cx) * s;
  const p1y = cy + (tr.y - cy) * s;
  const p2x = cx + (br.x - cx) * s;
  const p2y = cy + (br.y - cy) * s;
  const p3x = cx + (bl.x - cx) * s;
  const p3y = cy + (bl.y - cy) * s;

  const w = imageData.width;
  const h = imageData.height;
  const data = imageData.data;

  const samples: Array<{ r: number; g: number; b: number; luma: number }> = [];

  for (let gy = 0; gy < gridSize; gy++) {
    const v = (gy + 0.5) / gridSize;
    for (let gx = 0; gx < gridSize; gx++) {
      const u = (gx + 0.5) / gridSize;
      // Bilinear interpolation across shrunk anatomical quad
      const topX = p0x + (p1x - p0x) * u;
      const topY = p0y + (p1y - p0y) * u;
      const botX = p3x + (p2x - p3x) * u;
      const botY = p3y + (p2y - p3y) * u;

      const nx = topX + (botX - topX) * v;
      const ny = topY + (botY - topY) * v;
      if (nx < 0 || nx > 1 || ny < 0 || ny > 1) continue;

      const px = clamp(Math.floor(nx * (w - 1)), 0, w - 1);
      const py = clamp(Math.floor(ny * (h - 1)), 0, h - 1);
      const idx = (py * w + px) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      samples.push({ r, g, b, luma });
    }
  }

  if (samples.length < 8) return null;

  // Sort by luminance and trim darkest 15% (shadows) & brightest 15% (specular glare)
  samples.sort((a, b) => a.luma - b.luma);
  const trim = Math.floor(samples.length * 0.15);
  const start = trim;
  const end = Math.max(start + 1, samples.length - trim);

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  const count = end - start;
  for (let i = start; i < end; i++) {
    sumR += samples[i].r;
    sumG += samples[i].g;
    sumB += samples[i].b;
  }

  const lab = rgbToLab({
    mode: 'rgb',
    r: sumR / (count * 255),
    g: sumG / (count * 255),
    b: sumB / (count * 255),
  });

  if (!lab || !Number.isFinite(lab.l) || !Number.isFinite(lab.a) || !Number.isFinite(lab.b)) {
    return null;
  }

  return {
    l: Math.round(lab.l * 100) / 100,
    a: Math.round(lab.a * 100) / 100,
    b: Math.round(lab.b * 100) / 100,
  };
}

function getSharedSampleContext(): CanvasRenderingContext2D | null {
  if (sharedSampleCtx) return sharedSampleCtx;
  if (typeof document === 'undefined') return null;
  sharedSampleCanvas = document.createElement('canvas');
  sharedSampleCanvas.width = SAMPLE_CANVAS_W;
  sharedSampleCanvas.height = SAMPLE_CANVAS_H;
  sharedSampleCtx = sharedSampleCanvas.getContext('2d', {
    alpha: false,
    willReadFrequently: true,
  });
  return sharedSampleCtx;
}

function getSourceDimensions(source: CameraSource): { width: number; height: number } | null {
  if (typeof HTMLVideoElement !== 'undefined' && source instanceof HTMLVideoElement) {
    if (source.readyState < 2 || source.videoWidth <= 0 || source.videoHeight <= 0) return null;
    return { width: source.videoWidth, height: source.videoHeight };
  }
  if (source.width <= 0 || source.height <= 0) return null;
  return { width: source.width, height: source.height };
}

function normalizeMainLandmarks(rawPose: NormalizedLandmark[]): PoseLandmark[] {
  let hasVisibleCore = false;
  for (let i = 0; i < rawPose.length; i++) {
    if ((rawPose[i].visibility ?? 0) >= 0.5) {
      hasVisibleCore = true;
      break;
    }
  }

  return rawPose.map((lm) => {
    const vis = typeof lm.visibility === 'number' && Number.isFinite(lm.visibility) ? lm.visibility : 0;
    let pres: number;
    if (typeof lm.presence === 'number' && Number.isFinite(lm.presence)) {
      pres = lm.presence;
    } else {
      const inFrame = lm.x >= -0.05 && lm.x <= 1.05 && lm.y >= -0.05 && lm.y <= 1.05;
      pres = hasVisibleCore && inFrame ? Math.max(vis, 0.75) : vis;
    }
    return {
      x: lm.x,
      y: lm.y,
      z: lm.z,
      visibility: vis,
      presence: pres,
    };
  });
}

function dedupeStrings(items: ReadonlyArray<string | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (!item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

function computeRawBoxAndCenter(landmarks: ReadonlyArray<PoseLandmark>): {
  valid: boolean;
  box: NormalizedBox;
  centerX: number;
  centerY: number;
} {
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  let any = false;

  for (let i = 0; i < landmarks.length; i++) {
    const lm = landmarks[i];
    if (lm.visibility >= 0.35) {
      any = true;
      if (lm.x < minX) minX = lm.x;
      if (lm.y < minY) minY = lm.y;
      if (lm.x > maxX) maxX = lm.x;
      if (lm.y > maxY) maxY = lm.y;
    }
  }

  if (!any) {
    return {
      valid: false,
      box: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
      centerX: 0,
      centerY: 0,
    };
  }

  const lSh = landmarks[11];
  const rSh = landmarks[12];
  const lHip = landmarks[23];
  const rHip = landmarks[24];
  const centerX = lSh && rSh && lHip && rHip ? (lSh.x + rSh.x + lHip.x + rHip.x) * 0.25 : (minX + maxX) * 0.5;
  const centerY = lSh && rSh && lHip && rHip ? (lSh.y + rSh.y + lHip.y + rHip.y) * 0.25 : (minY + maxY) * 0.5;

  return {
    valid: true,
    box: { minX, minY, maxX, maxY },
    centerX,
    centerY,
  };
}
