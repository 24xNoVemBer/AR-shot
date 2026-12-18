import {
  FilesetResolver,
  ObjectDetector,
  PoseLandmarker,
  type NormalizedLandmark,
} from '@mediapipe/tasks-vision';
import {
  FALLBACK_POSE_THRESHOLDS,
  OBJECT_DETECTOR_CONFIG,
  TWO_STAGE_POSE_THRESHOLDS,
  filterVerifiedPersonBoxes,
  filterVerifiedPoses,
  prunePreviousPersonBoxes,
  type VerifiedPersonBox,
} from './humanGate';
import type { PoseLandmark } from './types';

interface InitMessage {
  type: 'init';
  wasmPath: string;
  cdnWasmPath: string;
  /** Ordered list of PoseLandmarker model URLs (local full -> local lite -> CDN full -> CDN lite). */
  poseModelPaths?: string[];
  /** Ordered list of ObjectDetector model URLs (local efficientdet -> CDN fp16 -> CDN int8). */
  objectModelPaths?: string[];
  /** Legacy single local pose model path (kept for backward compatibility). */
  modelPath?: string;
  /** Legacy single CDN pose model path (kept for backward compatibility). */
  cdnModelPath?: string;
  numPoses: number;
  preferGpu: boolean;
}

interface FrameMessage {
  type: 'frame';
  bitmap: ImageBitmap;
  timestampMs: number;
}

interface DisposeMessage {
  type: 'dispose';
}

type WorkerInboundMessage = InitMessage | FrameMessage | DisposeMessage;

interface ReadyReply {
  type: 'ready';
  delegate: 'GPU' | 'CPU';
  usedCdn: boolean;
  personDetectorActive: boolean;
}

interface ResultReply {
  type: 'result';
  timestampMs: number;
  poses: PoseLandmark[][];
  inferenceMs: number;
}

interface ErrorReply {
  type: 'error';
  message: string;
  fatal: boolean;
}

type WorkerOutboundMessage = ReadyReply | ResultReply | ErrorReply;

interface WorkerGlobalLike {
  postMessage(message: WorkerOutboundMessage, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<WorkerInboundMessage>) => void) | null;
  ModuleFactory?: unknown;
}

const workerScope = self as unknown as WorkerGlobalLike;

let objectDetector: ObjectDetector | null = null;
let landmarker: PoseLandmarker | null = null;
let lastVideoTs = -1;
let isBusy = false;
let prevPersonBoxes: VerifiedPersonBox[] = [];

function isRemoteUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

function dedupePaths(paths: ReadonlyArray<string | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of paths) {
    if (!p) continue;
    if (seen.has(p)) continue;
    seen.add(p);
    out.push(p);
  }
  return out;
}

function normalizeLandmarks(rawPose: NormalizedLandmark[]): PoseLandmark[] {
  // Check if at least one core landmark on this pose is clearly visible
  let hasVisibleCore = false;
  for (let i = 0; i < rawPose.length; i++) {
    if ((rawPose[i].visibility ?? 0) >= 0.5) {
      hasVisibleCore = true;
      break;
    }
  }

  const out: PoseLandmark[] = new Array(rawPose.length);
  for (let i = 0; i < rawPose.length; i++) {
    const lm = rawPose[i];
    const vis = typeof lm.visibility === 'number' && Number.isFinite(lm.visibility) ? lm.visibility : 0;
    let pres: number;
    if (typeof lm.presence === 'number' && Number.isFinite(lm.presence)) {
      pres = lm.presence;
    } else {
      const inFrame = lm.x >= -0.05 && lm.x <= 1.05 && lm.y >= -0.05 && lm.y <= 1.05;
      pres = hasVisibleCore && inFrame ? Math.max(vis, 0.75) : vis;
    }
    out[i] = {
      x: lm.x,
      y: lm.y,
      z: lm.z,
      visibility: vis,
      presence: pres,
    };
  }
  return out;
}

async function createPipelinesWithFallback(msg: InitMessage): Promise<{
  detector: ObjectDetector | null;
  poseLandmarker: PoseLandmarker;
  delegate: 'GPU' | 'CPU';
  usedCdn: boolean;
}> {
  const wasmSources = dedupePaths([msg.wasmPath, msg.cdnWasmPath]);
  const poseModelPaths = dedupePaths([
    ...(msg.poseModelPaths ?? []),
    msg.modelPath,
    msg.cdnModelPath,
  ]);
  const objectModelPaths = dedupePaths(msg.objectModelPaths ?? []);

  const baseDelegates: Array<'GPU' | 'CPU'> = msg.preferGpu ? ['GPU', 'CPU'] : ['CPU'];
  let lastError: unknown = null;

  for (const wasmPath of wasmSources) {
    let reusableFileset;
    let moduleFactory: unknown;
    try {
      // useModule=true selects vision_wasm_module_internal.js for ES module workers.
      // MediaPipe wipes `self.ModuleFactory` after the 1st task init while the ES module cache
      // skips re-executing the loader on subsequent tasks or GPU->CPU retries. Import once,
      // cache the default-exported factory, and restore `self.ModuleFactory` before every create call.
      const fileset = await FilesetResolver.forVisionTasks(wasmPath, true);
      const loaderUrl = fileset.wasmLoaderPath.toString();
      const mod = (await import(/* @vite-ignore */ loaderUrl)) as { default?: unknown };
      moduleFactory = mod?.default ?? workerScope.ModuleFactory;
      if (!moduleFactory) {
        throw new Error(`ModuleFactory not exported from ${loaderUrl}`);
      }
      reusableFileset = {
        ...fileset,
        wasmLoaderPath: '',
      };
    } catch (err) {
      lastError = err;
      continue;
    }

    // Stage 1: Try to initialize EfficientDet-Lite0 ObjectDetector (NO categoryAllowlist so
    // non-human furniture classes are reported for cross-class suppression).
    let detector: ObjectDetector | null = null;
    let detectorDelegate: 'GPU' | 'CPU' | null = null;
    let detectorUsedCdn = false;

    for (const objModelPath of objectModelPaths) {
      for (const delegate of baseDelegates) {
        try {
          workerScope.ModuleFactory = moduleFactory;
          detector = await ObjectDetector.createFromOptions(reusableFileset, {
            baseOptions: {
              modelAssetPath: objModelPath,
              delegate,
            },
            runningMode: 'VIDEO',
            scoreThreshold: OBJECT_DETECTOR_CONFIG.scoreThreshold,
            maxResults: OBJECT_DETECTOR_CONFIG.maxResults,
          });
          detectorDelegate = delegate;
          detectorUsedCdn = isRemoteUrl(objModelPath);
          break;
        } catch {
          // Try next delegate or fallback model URL
        }
      }
      if (detector) break;
    }

    // Stage 2: Initialize PoseLandmarker (full preferred -> lite fallback).
    // If ObjectDetector is unavailable offline, enforce stricter PoseLandmarker thresholds.
    const thresholds = detector ? TWO_STAGE_POSE_THRESHOLDS : FALLBACK_POSE_THRESHOLDS;
    const poseDelegates: Array<'GPU' | 'CPU'> =
      detectorDelegate && baseDelegates.includes(detectorDelegate)
        ? [detectorDelegate, ...baseDelegates.filter((d) => d !== detectorDelegate)]
        : baseDelegates;

    for (const poseModelPath of poseModelPaths) {
      for (const delegate of poseDelegates) {
        try {
          workerScope.ModuleFactory = moduleFactory;
          const poseLandmarker = await PoseLandmarker.createFromOptions(reusableFileset, {
            baseOptions: {
              modelAssetPath: poseModelPath,
              delegate,
            },
            runningMode: 'VIDEO',
            numPoses: msg.numPoses,
            minPoseDetectionConfidence: thresholds.minPoseDetectionConfidence,
            minPosePresenceConfidence: thresholds.minPosePresenceConfidence,
            minTrackingConfidence: thresholds.minTrackingConfidence,
            outputSegmentationMasks: false,
          });

          const usedCdn =
            isRemoteUrl(wasmPath) || isRemoteUrl(poseModelPath) || detectorUsedCdn;
          return {
            detector,
            poseLandmarker,
            delegate,
            usedCdn,
          };
        } catch (err) {
          lastError = err;
        }
      }
    }

    // PoseLandmarker failed on this WASM fileset; close detector before trying CDN WASM
    detector?.close();
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(String(lastError ?? 'PoseLandmarker init failed'));
}

function closePipelines(): void {
  objectDetector?.close();
  objectDetector = null;
  landmarker?.close();
  landmarker = null;
  lastVideoTs = -1;
  prevPersonBoxes = [];
}

workerScope.onmessage = async (event: MessageEvent<WorkerInboundMessage>) => {
  const msg = event.data;

  if (msg.type === 'init') {
    try {
      closePipelines();

      const { detector, poseLandmarker, delegate, usedCdn } =
        await createPipelinesWithFallback(msg);
      objectDetector = detector;
      landmarker = poseLandmarker;

      workerScope.postMessage({
        type: 'ready',
        delegate,
        usedCdn,
        personDetectorActive: objectDetector !== null,
      });
    } catch (err) {
      workerScope.postMessage({
        type: 'error',
        message: err instanceof Error ? err.message : String(err),
        fatal: true,
      });
    }
    return;
  }

  if (msg.type === 'dispose') {
    closePipelines();
    return;
  }

  if (msg.type === 'frame') {
    const bitmap = msg.bitmap;
    if (!landmarker || isBusy) {
      bitmap.close();
      return;
    }

    isBusy = true;
    const t0 = performance.now();
    try {
      // MediaPipe VIDEO mode requires strictly monotonically increasing integer ms timestamps
      const tsFloor = Math.floor(msg.timestampMs);
      const safeTs = tsFloor > lastVideoTs ? tsFloor : lastVideoTs + 1;
      lastVideoTs = safeTs;

      let poses: PoseLandmark[][] = [];

      if (objectDetector) {
        const detResult = objectDetector.detectForVideo(bitmap, safeTs);
        const verifiedPersons = filterVerifiedPersonBoxes(
          detResult.detections,
          prevPersonBoxes,
          bitmap.width,
          bitmap.height,
          msg.timestampMs,
        );

        if (verifiedPersons.length > 0) {
          prevPersonBoxes = verifiedPersons;
          const poseResult = landmarker.detectForVideo(bitmap, safeTs);
          const normalized = poseResult.landmarks.map(normalizeLandmarks);
          poses = filterVerifiedPoses(normalized, verifiedPersons, true);
        } else {
          // SHORT-CIRCUIT: 0 verified persons -> skip PoseLandmarker completely (0 furniture hallucinations!)
          prevPersonBoxes = prunePreviousPersonBoxes(prevPersonBoxes, msg.timestampMs);
          poses = [];
        }
      } else {
        // Degraded offline fallback without ObjectDetector: strict PoseLandmarker + anatomical gate
        const poseResult = landmarker.detectForVideo(bitmap, safeTs);
        const normalized = poseResult.landmarks.map(normalizeLandmarks);
        poses = filterVerifiedPoses(normalized, [], false);
      }

      const inferenceMs = performance.now() - t0;

      workerScope.postMessage({
        type: 'result',
        timestampMs: msg.timestampMs,
        poses,
        inferenceMs,
      });
    } catch (err) {
      workerScope.postMessage({
        type: 'error',
        message: err instanceof Error ? err.message : String(err),
        fatal: false,
      });
    } finally {
      bitmap.close();
      isBusy = false;
    }
  }
};
