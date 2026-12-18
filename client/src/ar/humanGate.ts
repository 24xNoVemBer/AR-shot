import { clamp, computeBoxIoU, type NormalizedBox, type PoseLandmark } from './types';

/**
 * Structural subset of MediaPipe's `Detection` so `humanGate.ts` stays pure TypeScript
 * with zero DOM/WASM runtime dependencies and can be unit-tested directly in Node/tsx.
 */
export interface ObjectDetectionLike {
  categories: ReadonlyArray<{
    categoryName?: string;
    displayName?: string;
    score: number;
    index?: number;
  }>;
  boundingBox?: {
    originX: number;
    originY: number;
    width: number;
    height: number;
  };
}

/**
 * Normalized `[0..1]` COCO `person` bounding box that survived score gating,
 * hysteresis, degenerate-size filtering, and cross-class non-human suppression.
 */
export interface VerifiedPersonBox {
  box: NormalizedBox;
  score: number;
  timestampMs?: number;
}

/**
 * Output of `matchPoseToVerifiedPerson`.
 */
export interface PosePersonMatchResult {
  matched: boolean;
  personScore: number;
  personBox: NormalizedBox | null;
}

/** MediaPipe PoseLandmarker confidence thresholds when ObjectDetector stage 1 is active. */
export const TWO_STAGE_POSE_THRESHOLDS = {
  minPoseDetectionConfidence: 0.66,
  minPosePresenceConfidence: 0.65,
  minTrackingConfidence: 0.62,
} as const;

/** Stricter PoseLandmarker thresholds when ObjectDetector is unavailable (degraded offline fallback). */
export const FALLBACK_POSE_THRESHOLDS = {
  minPoseDetectionConfidence: 0.78,
  minPosePresenceConfidence: 0.76,
  minTrackingConfidence: 0.72,
} as const;

/** MediaPipe ObjectDetector (EfficientDet-Lite0) options. Deliberately no categoryAllowlist so furniture is seen. */
export const OBJECT_DETECTOR_CONFIG = {
  scoreThreshold: 0.38,
  maxResults: 12,
} as const;

export const PERSON_NEW_SCORE_THRESHOLD = 0.55;
export const PERSON_HYSTERESIS_SCORE_THRESHOLD = 0.45;
export const PERSON_HYSTERESIS_WINDOW_MS = 260;
export const PERSON_HYSTERESIS_IOU = 0.3;

export const CROSS_CLASS_SUPPRESSION_IOU = 0.48;
export const CROSS_CLASS_SCORE_MARGIN = 0.06;

const MIN_PERSON_BOX_W = 0.035;
const MIN_PERSON_BOX_H = 0.07;
const MAX_PERSON_BOX_AREA = 0.94;

const MIN_POSE_SPAN_W = 0.035;
const MIN_POSE_SPAN_H = 0.07;
const MAX_POSE_SPAN_AREA = 0.93;

const POSE_MATCH_EXPAND_RATIO = 0.12;
const POSE_MATCH_MIN_INSIDE_RATIO = 0.55;
const POSE_MATCH_MIN_IOU = 0.25;

// MediaPipe Pose 33-landmark indices
const HEAD_INDICES = [0, 2, 5, 7, 8] as const;
const SHOULDER_INDICES = [11, 12] as const;
const HIP_INDICES = [23, 24] as const;
const CORE_UPPER_INDICES = [0, 2, 5, 7, 8, 11, 12, 13, 14, 23, 24] as const;

function isFiniteLandmark(lm: PoseLandmark | undefined): lm is PoseLandmark {
  return (
    lm !== undefined &&
    Number.isFinite(lm.x) &&
    Number.isFinite(lm.y) &&
    Number.isFinite(lm.visibility)
  );
}

/**
 * Prunes cached `VerifiedPersonBox` entries outside the hysteresis window (`<= 260ms`).
 */
export function prunePreviousPersonBoxes(
  prevPersonBoxes: ReadonlyArray<VerifiedPersonBox>,
  nowMs: number,
): VerifiedPersonBox[] {
  if (!Number.isFinite(nowMs) || prevPersonBoxes.length === 0) return [];
  const out: VerifiedPersonBox[] = [];
  for (let i = 0; i < prevPersonBoxes.length; i++) {
    const prev = prevPersonBoxes[i];
    if (prev.timestampMs === undefined || !Number.isFinite(prev.timestampMs)) {
      out.push(prev);
      continue;
    }
    const ageMs = nowMs - prev.timestampMs;
    if (ageMs >= 0 && ageMs <= PERSON_HYSTERESIS_WINDOW_MS) {
      out.push(prev);
    }
  }
  return out;
}

/**
 * Stage 1 Human Gate: filters raw COCO `ObjectDetector` detections into verified `person` boxes.
 *
 * - Separates COCO `person` detections from all non-person classes (chairs, couches, tables, TVs,
 *   laptops, plants, beds, backpacks, bottles, refrigerators, vases, clocks, books, etc.).
 * - Rejects degenerate person boxes (`w < 0.035 || h < 0.07 || area > 0.94`).
 * - Enforces score >= `0.55` for newly detected persons, or hysteresis >= `0.45` ONLY when
 *   overlapping a previously confirmed `prevPersonBox` (`<= 260ms` old) with `IoU >= 0.30`.
 * - **Cross-Class Non-Human Suppression:** rejects any `person` box overlapped by a non-person
 *   detection with `IoU >= 0.48` and `nonPersonScore >= personScore - 0.06`.
 */
export function filterVerifiedPersonBoxes(
  detections: ReadonlyArray<ObjectDetectionLike>,
  prevPersonBoxes: ReadonlyArray<VerifiedPersonBox>,
  imgW: number,
  imgH: number,
  nowMs?: number,
): VerifiedPersonBox[] {
  if (!Number.isFinite(imgW) || !Number.isFinite(imgH) || imgW <= 0 || imgH <= 0) {
    return [];
  }
  if (!detections || detections.length === 0) {
    return [];
  }

  const hasNowMs = typeof nowMs === 'number' && Number.isFinite(nowMs);
  const personCandidates: Array<{ box: NormalizedBox; score: number }> = [];
  const nonPersonBoxes: Array<{ box: NormalizedBox; score: number }> = [];

  for (let i = 0; i < detections.length; i++) {
    const det = detections[i];
    const bb = det.boundingBox;
    if (!bb || !det.categories || det.categories.length === 0) continue;
    if (
      !Number.isFinite(bb.originX) ||
      !Number.isFinite(bb.originY) ||
      !Number.isFinite(bb.width) ||
      !Number.isFinite(bb.height) ||
      bb.width <= 0 ||
      bb.height <= 0
    ) {
      continue;
    }

    const minX = clamp(bb.originX / imgW, 0, 1);
    const minY = clamp(bb.originY / imgH, 0, 1);
    const maxX = clamp((bb.originX + bb.width) / imgW, 0, 1);
    const maxY = clamp((bb.originY + bb.height) / imgH, 0, 1);
    if (maxX <= minX || maxY <= minY) continue;

    const box: NormalizedBox = { minX, minY, maxX, maxY };

    let bestPersonScore = -1;
    let bestNonPersonScore = -1;

    for (let c = 0; c < det.categories.length; c++) {
      const cat = det.categories[c];
      if (!cat || !Number.isFinite(cat.score) || cat.score <= 0) continue;
      const label = (cat.categoryName || cat.displayName || '').trim().toLowerCase();
      if (!label) continue;

      if (label === 'person') {
        if (cat.score > bestPersonScore) bestPersonScore = cat.score;
      } else if (cat.score > bestNonPersonScore) {
        bestNonPersonScore = cat.score;
      }
    }

    if (bestNonPersonScore > 0) {
      nonPersonBoxes.push({ box, score: bestNonPersonScore });
    }
    if (bestPersonScore > 0) {
      personCandidates.push({ box, score: bestPersonScore });
    }
  }

  if (personCandidates.length === 0) {
    return [];
  }

  const verified: VerifiedPersonBox[] = [];

  for (let i = 0; i < personCandidates.length; i++) {
    const cand = personCandidates[i];
    const w = cand.box.maxX - cand.box.minX;
    const h = cand.box.maxY - cand.box.minY;
    const area = w * h;

    // 1. Reject degenerate tiny noise or full-frame boxes
    if (w < MIN_PERSON_BOX_W || h < MIN_PERSON_BOX_H || area > MAX_PERSON_BOX_AREA) {
      continue;
    }

    // 2. Score threshold with prior-track hysteresis for peeking humans
    let passesScore = cand.score >= PERSON_NEW_SCORE_THRESHOLD;
    if (!passesScore && cand.score >= PERSON_HYSTERESIS_SCORE_THRESHOLD && prevPersonBoxes.length > 0) {
      for (let p = 0; p < prevPersonBoxes.length; p++) {
        const prev = prevPersonBoxes[p];
        if (hasNowMs && prev.timestampMs !== undefined && Number.isFinite(prev.timestampMs)) {
          const ageMs = nowMs - prev.timestampMs;
          if (ageMs < 0 || ageMs > PERSON_HYSTERESIS_WINDOW_MS) {
            continue;
          }
        }
        if (computeBoxIoU(cand.box, prev.box) >= PERSON_HYSTERESIS_IOU) {
          passesScore = true;
          break;
        }
      }
    }
    if (!passesScore) continue;

    // 3. Cross-Class Non-Human Suppression (chairs, TVs, desks, lamps, backpacks, etc.)
    let suppressedByNonHuman = false;
    for (let n = 0; n < nonPersonBoxes.length; n++) {
      const np = nonPersonBoxes[n];
      if (
        np.score >= cand.score - CROSS_CLASS_SCORE_MARGIN &&
        computeBoxIoU(cand.box, np.box) >= CROSS_CLASS_SUPPRESSION_IOU
      ) {
        suppressedByNonHuman = true;
        break;
      }
    }
    if (suppressedByNonHuman) continue;

    const entry: VerifiedPersonBox = {
      box: cand.box,
      score: cand.score,
    };
    if (hasNowMs) {
      entry.timestampMs = nowMs;
    }
    verified.push(entry);
  }

  verified.sort((a, b) => b.score - a.score);
  return verified;
}

/**
 * Anatomical sanity gate rejecting non-human furniture hallucinations, collapsed noise,
 * full-wall skeletons, and upside-down / distorted landmark layouts while preserving
 * standing players and tight side-profile desk-peeks.
 */
export function isAnatomicallyPlausibleHuman(lms: ReadonlyArray<PoseLandmark>): boolean {
  if (!lms || lms.length < 25) return false;

  // 1. Require >= 3 visible core/upper landmarks >= 0.60, OR >= 2 head + >= 1 shoulder >= 0.62
  let visibleCoreCount = 0;
  for (let i = 0; i < CORE_UPPER_INDICES.length; i++) {
    const lm = lms[CORE_UPPER_INDICES[i]];
    if (isFiniteLandmark(lm) && lm.visibility >= 0.6) {
      visibleCoreCount += 1;
    }
  }

  let visibleHeadPeek = 0;
  for (let i = 0; i < HEAD_INDICES.length; i++) {
    const lm = lms[HEAD_INDICES[i]];
    if (isFiniteLandmark(lm) && lm.visibility >= 0.62) {
      visibleHeadPeek += 1;
    }
  }

  let visibleShoulderPeek = 0;
  for (let i = 0; i < SHOULDER_INDICES.length; i++) {
    const lm = lms[SHOULDER_INDICES[i]];
    if (isFiniteLandmark(lm) && lm.visibility >= 0.62) {
      visibleShoulderPeek += 1;
    }
  }

  if (visibleCoreCount < 3 && !(visibleHeadPeek >= 2 && visibleShoulderPeek >= 1)) {
    return false;
  }

  // 2. Visible landmark span must be neither tiny noise nor a full-wall artifact
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  let visibleSpanCount = 0;

  for (let i = 0; i < lms.length; i++) {
    const lm = lms[i];
    if (isFiniteLandmark(lm) && lm.visibility >= 0.5) {
      const cx = clamp(lm.x, 0, 1);
      const cy = clamp(lm.y, 0, 1);
      visibleSpanCount += 1;
      if (cx < minX) minX = cx;
      if (cy < minY) minY = cy;
      if (cx > maxX) maxX = cx;
      if (cy > maxY) maxY = cy;
    }
  }

  if (visibleSpanCount < 3) return false;

  const spanW = maxX - minX;
  const spanH = maxY - minY;
  const spanArea = spanW * spanH;
  if (spanW < MIN_POSE_SPAN_W || spanH < MIN_POSE_SPAN_H || spanArea > MAX_POSE_SPAN_AREA) {
    return false;
  }

  // 3. Anatomical vertical ordering & shoulder/torso proportions
  let headYSum = 0;
  let headCount = 0;
  for (let i = 0; i < HEAD_INDICES.length; i++) {
    const lm = lms[HEAD_INDICES[i]];
    if (isFiniteLandmark(lm) && lm.visibility >= 0.55) {
      headYSum += lm.y;
      headCount += 1;
    }
  }

  let shXSum = 0;
  let shYSum = 0;
  let shCount = 0;
  for (let i = 0; i < SHOULDER_INDICES.length; i++) {
    const lm = lms[SHOULDER_INDICES[i]];
    if (isFiniteLandmark(lm) && lm.visibility >= 0.55) {
      shXSum += lm.x;
      shYSum += lm.y;
      shCount += 1;
    }
  }

  let hipXSum = 0;
  let hipYSum = 0;
  let hipCount = 0;
  for (let i = 0; i < HIP_INDICES.length; i++) {
    const lm = lms[HIP_INDICES[i]];
    if (isFiniteLandmark(lm) && lm.visibility >= 0.55) {
      hipXSum += lm.x;
      hipYSum += lm.y;
      hipCount += 1;
    }
  }

  const headY = headCount > 0 ? headYSum / headCount : 0;
  const shMidX = shCount > 0 ? shXSum / shCount : 0;
  const shMidY = shCount > 0 ? shYSum / shCount : 0;
  const hipMidX = hipCount > 0 ? hipXSum / hipCount : 0;
  const hipMidY = hipCount > 0 ? hipYSum / hipCount : 0;

  // Reject inverted skeletons (head below hips, head well below shoulders, shoulders below hips)
  if (headCount > 0 && hipCount > 0 && headY > hipMidY + 0.06) {
    return false;
  }
  if (headCount > 0 && shCount > 0 && headY > shMidY + 0.1) {
    return false;
  }
  if (shCount > 0 && hipCount > 0 && shMidY > hipMidY + 0.08) {
    return false;
  }

  // Reject horizontally flattened hallucinations when both shoulders & hips are visible
  if (shCount === 2 && hipCount > 0) {
    const lSh = lms[11];
    const rSh = lms[12];
    const shoulderWidth = Math.hypot(rSh.x - lSh.x, rSh.y - lSh.y);
    const torsoHeight = Math.hypot(hipMidX - shMidX, hipMidY - shMidY);
    if (torsoHeight < 0.015 || shoulderWidth > torsoHeight * 4.5) {
      return false;
    }
  }

  return true;
}

/**
 * Stage 2 Gate: verifies that a detected pose skeleton actually belongs to one of the
 * Stage 1 verified COCO `person` bounding boxes.
 *
 * Passes if `>= 55%` of visible core landmarks fall inside an expanded (`+12%` margin)
 * verified `person` box, OR if the pose's visible bbox has `IoU >= 0.25` with a verified `person` box.
 */
export function matchPoseToVerifiedPerson(
  lms: ReadonlyArray<PoseLandmark>,
  verifiedPersonBoxes: ReadonlyArray<VerifiedPersonBox>,
): PosePersonMatchResult {
  if (!lms || lms.length === 0 || !verifiedPersonBoxes || verifiedPersonBoxes.length === 0) {
    return { matched: false, personScore: 0, personBox: null };
  }

  const visibleCore: PoseLandmark[] = [];
  for (let i = 0; i < CORE_UPPER_INDICES.length; i++) {
    const lm = lms[CORE_UPPER_INDICES[i]];
    if (isFiniteLandmark(lm) && lm.visibility >= 0.5) {
      visibleCore.push(lm);
    }
  }
  const hadVisibleCore = visibleCore.length > 0;

  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  let anyVisible = false;

  for (let i = 0; i < lms.length; i++) {
    const lm = lms[i];
    if (isFiniteLandmark(lm) && lm.visibility >= 0.5) {
      anyVisible = true;
      const cx = clamp(lm.x, 0, 1);
      const cy = clamp(lm.y, 0, 1);
      if (cx < minX) minX = cx;
      if (cy < minY) minY = cy;
      if (cx > maxX) maxX = cx;
      if (cy > maxY) maxY = cy;
      if (!hadVisibleCore) {
        visibleCore.push(lm);
      }
    }
  }

  if (!anyVisible || visibleCore.length === 0) {
    return { matched: false, personScore: 0, personBox: null };
  }

  const poseBox: NormalizedBox = { minX, minY, maxX, maxY };

  let bestMatch: VerifiedPersonBox | null = null;
  let bestQuality = -1;

  for (let i = 0; i < verifiedPersonBoxes.length; i++) {
    const cand = verifiedPersonBoxes[i];
    const bw = Math.max(0, cand.box.maxX - cand.box.minX);
    const bh = Math.max(0, cand.box.maxY - cand.box.minY);
    const padX = bw * POSE_MATCH_EXPAND_RATIO;
    const padY = bh * POSE_MATCH_EXPAND_RATIO;

    const expMinX = cand.box.minX - padX;
    const expMinY = cand.box.minY - padY;
    const expMaxX = cand.box.maxX + padX;
    const expMaxY = cand.box.maxY + padY;

    let insideCount = 0;
    for (let k = 0; k < visibleCore.length; k++) {
      const lm = visibleCore[k];
      if (lm.x >= expMinX && lm.x <= expMaxX && lm.y >= expMinY && lm.y <= expMaxY) {
        insideCount += 1;
      }
    }

    const insideRatio = insideCount / visibleCore.length;
    const iou = computeBoxIoU(poseBox, cand.box);

    if (insideRatio >= POSE_MATCH_MIN_INSIDE_RATIO || iou >= POSE_MATCH_MIN_IOU) {
      const quality = insideRatio * 0.65 + iou * 0.35 + cand.score * 0.1;
      if (quality > bestQuality) {
        bestQuality = quality;
        bestMatch = cand;
      }
    }
  }

  if (!bestMatch) {
    return { matched: false, personScore: 0, personBox: null };
  }

  return {
    matched: true,
    personScore: bestMatch.score,
    personBox: bestMatch.box,
  };
}

/**
 * Convenience pipeline helper shared by `pose.worker.ts` and `PoseTracker.ts` main-thread fallback.
 */
export function filterVerifiedPoses(
  poses: ReadonlyArray<PoseLandmark[]>,
  verifiedPersonBoxes: ReadonlyArray<VerifiedPersonBox>,
  objectDetectorActive: boolean,
): PoseLandmark[][] {
  if (poses.length === 0) return [];
  if (objectDetectorActive && verifiedPersonBoxes.length === 0) return [];

  const accepted: PoseLandmark[][] = [];
  for (let i = 0; i < poses.length; i++) {
    const lms = poses[i];
    if (!isAnatomicallyPlausibleHuman(lms)) continue;
    if (objectDetectorActive) {
      const match = matchPoseToVerifiedPerson(lms, verifiedPersonBoxes);
      if (!match.matched) continue;
    }
    accepted.push(lms);
  }
  return accepted;
}
