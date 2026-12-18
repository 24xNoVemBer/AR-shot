import {
  clamp,
  type EnemyViewWarning,
  type EnemyWarningDirection,
  type HitEvaluation,
  type HitZone,
  type HitZoneGeometry,
  type IdentifiedPose,
  type PoseLandmark,
  type TrackedPose,
} from './types';

// MediaPipe Pose 33-landmark anatomical indices
const HEAD_INDICES = [0, 2, 5, 7, 8] as const; // nose, L eye, R eye, L ear, R ear
const TORSO_INDICES = [11, 12, 24, 23] as const; // L shoulder, R shoulder, R hip, L hip (polygon order)
const ARM_SEGMENTS: ReadonlyArray<readonly [number, number]> = [
  [11, 13], // L upper arm
  [13, 15], // L forearm
  [12, 14], // R upper arm
  [14, 16], // R forearm
];
const LEG_SEGMENTS: ReadonlyArray<readonly [number, number]> = [
  [23, 25], // L thigh
  [25, 27], // L shin
  [24, 26], // R thigh
  [26, 28], // R shin
];

export interface HitboxPoint {
  x: number;
  y: number;
}

/**
 * Extended screen-space hitbox geometry returned by `HitboxSystem.buildHitboxes()`
 * for the live Debug Hitbox Overlay (`exposed` green vs `cover-blocked` orange).
 * Strictly extends `HitZoneGeometry` for 100% backward compatibility.
 */
export interface HitboxZoneGeometry extends HitZoneGeometry {
  /** Optional screen-space polygon vertices (e.g. full or half-body peek torso quad). */
  polygon?: HitboxPoint[];
  /** Optional screen-space capsule endpoints (e.g. limbs or side-profile torso centerline). */
  segment?: [HitboxPoint, HitboxPoint];
}

export interface HitboxSystemOptions {
  /** Strict visibility gate required for an anatomical landmark/zone to be hittable. Default 0.60. */
  minVisibility?: number;
  /** Presence threshold for cover-occlusion detection (`presence >= 0.50`). Default 0.50. */
  coverPresenceThreshold?: number;
  /**
   * Legacy visibility ceiling option kept for backward compatibility.
   * For head/torso zones, any present zone failing the visibility gate (`< minVisibility`)
   * is marked `blockedByCover: true` without a dead band.
   */
  coverVisibilityCeiling?: number;
  /** Duration (ms) after an engaged enemy disappears/occludes to show "KEEP THE PLAYER IN VIEW". Default 2500. */
  enemyWarningWindowMs?: number;
  /** Subtle forgiving reticle hit radius in normalized screen height units. Default 0.014. */
  crosshairRadius?: number;
}

interface ZoneCheckResult {
  zone: HitZone;
  intersects: boolean;
  visible: boolean;
  blockedByCover: boolean;
  minVisibility: number;
  minPresence: number;
  centerX: number;
  centerY: number;
  radius: number;
  polygon?: HitboxPoint[];
  segment?: [HitboxPoint, HitboxPoint];
}

interface EngagedEnemyRecord {
  key: string;
  playerId?: string;
  playerName?: string;
  lastVisibleMs: number;
  lastCenterX: number;
  lastCenterY: number;
  currentlyVisible: boolean;
  currentlyBehindCover: boolean;
  lastCoverMs: number;
}

/**
 * Anatomical Pose Hitbox Engine + Visibility-Gated Real-World Cover Occlusion +
 * "KEEP THE PLAYER IN VIEW" Enemy Tracking Alert.
 *
 * - Builds side-profile-friendly `head` sphere (`[0,2,5,7,8]`, requires >= 2 landmarks >= 0.60),
 *   half-body-peek-capable `torso` quads/capsules (`[11,12,24,23]`, exposes visible half when
 *   >= 2 corners >= 0.60 while keeping the occluded half cover-blocked), and `limb` capsules.
 * - Marks occluded zones (`presence >= 0.50` failing the visibility gate) as `blockedByCover: true`
 *   so desks, stairwells, and corner walls block shots cleanly while allowing crisp peeks!
 */
export class HitboxSystem {
  private readonly minVisibility: number;
  private readonly coverPresenceThreshold: number;
  private readonly coverVisibilityCeiling: number;
  private readonly enemyWarningWindowMs: number;
  private readonly crosshairRadius: number;

  private readonly engagedEnemies = new Map<string, EngagedEnemyRecord>();

  constructor(options: HitboxSystemOptions = {}) {
    this.minVisibility = options.minVisibility ?? 0.6;
    this.coverPresenceThreshold = options.coverPresenceThreshold ?? 0.5;
    this.coverVisibilityCeiling = options.coverVisibilityCeiling ?? this.minVisibility;
    this.enemyWarningWindowMs = options.enemyWarningWindowMs ?? 2500;
    this.crosshairRadius = options.crosshairRadius ?? 0.014;
  }

  /**
   * Evaluates a crosshair point `(cx, cy)` in top-down normalized screen space `[0..1]`
   * (default screen center `0.5, 0.5`) against all detected poses.
   *
   * Prioritizes the closest skeleton (largest shoulder-hip screen span `distanceScore`)
   * on overlap, and within one skeleton prioritizes `head` > `torso` > `limb`.
   */
  evaluateCrosshair<TPose extends TrackedPose>(
    poses: ReadonlyArray<TPose>,
    cx = 0.5,
    cy = 0.5,
    nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now(),
    viewportAspect?: number,
  ): HitEvaluation<TPose> {
    const aspect = resolveAspect(viewportAspect);
    this.updateEnemyTracking(poses, nowMs);

    if (poses.length === 0) {
      return {
        hit: false,
        blockedByCover: false,
        pose: null,
        zone: null,
        distanceScore: 0,
        visibility: 0,
        screenX: cx,
        screenY: cy,
        zoneCenterX: cx,
        zoneCenterY: cy,
      };
    }

    // Sort descending by shoulder-hip proximity span so closer players win overlap
    const ranked = poses
      .map((pose) => ({ pose, distanceScore: computeShoulderHipSpan(pose, aspect) }))
      .sort((a, b) => b.distanceScore - a.distanceScore);

    let bestBlocked: {
      pose: TPose;
      check: ZoneCheckResult;
      distanceScore: number;
    } | null = null;

    for (const entry of ranked) {
      const checks = this.evaluatePoseZones(entry.pose, cx, cy, aspect);

      // 1. Check exposed hittable zones first (head -> torso -> limb)
      for (const check of checks) {
        if (check.intersects && check.visible) {
          return {
            hit: true,
            blockedByCover: false,
            pose: entry.pose,
            zone: check.zone,
            distanceScore: entry.distanceScore,
            visibility: check.minVisibility,
            screenX: cx,
            screenY: cy,
            zoneCenterX: check.centerX,
            zoneCenterY: check.centerY,
          };
        }
      }

      // 2. Record closest cover-blocked intersection (desks/walls blocking head/torso/legs)
      if (!bestBlocked) {
        for (const check of checks) {
          if (check.intersects && check.blockedByCover) {
            bestBlocked = {
              pose: entry.pose,
              check,
              distanceScore: entry.distanceScore,
            };
            break;
          }
        }
      }
    }

    if (bestBlocked) {
      return {
        hit: false,
        blockedByCover: true,
        pose: bestBlocked.pose,
        zone: bestBlocked.check.zone,
        distanceScore: bestBlocked.distanceScore,
        visibility: bestBlocked.check.minVisibility,
        screenX: cx,
        screenY: cy,
        zoneCenterX: bestBlocked.check.centerX,
        zoneCenterY: bestBlocked.check.centerY,
      };
    }

    return {
      hit: false,
      blockedByCover: false,
      pose: null,
      zone: null,
      distanceScore: 0,
      visibility: 0,
      screenX: cx,
      screenY: cy,
      zoneCenterX: cx,
      zoneCenterY: cy,
    };
  }

  /**
   * Builds crisp screen-space hitbox zone geometries (including optional `polygon` / `segment`
   * points) for the live Debug Hitbox Overlay (`exposed` green vs `cover-blocked` orange).
   */
  buildHitboxes(pose: TrackedPose, viewportAspect?: number): HitboxZoneGeometry[] {
    const aspect = resolveAspect(viewportAspect);
    return this.evaluatePoseZones(pose, -10, -10, aspect).map((z) => {
      const out: HitboxZoneGeometry = {
        zone: z.zone,
        visible: z.visible,
        blockedByCover: z.blockedByCover,
        minVisibility: z.minVisibility,
        minPresence: z.minPresence,
        centerX: z.centerX,
        centerY: z.centerY,
        radius: z.radius,
      };
      if (z.polygon) out.polygon = z.polygon;
      if (z.segment) out.segment = z.segment;
      return out;
    });
  }

  /**
   * Updates the internal engaged-enemy view memory. Called automatically inside
   * `evaluateCrosshair()`, and may also be called directly every render frame.
   */
  updateEnemyTracking(
    poses: ReadonlyArray<TrackedPose | IdentifiedPose>,
    nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now(),
  ): void {
    for (const rec of this.engagedEnemies.values()) {
      rec.currentlyVisible = false;
      rec.currentlyBehindCover = false;
    }

    for (const pose of poses) {
      if (isIdentifiedPose(pose) && pose.isTeammate) continue;

      const key = isIdentifiedPose(pose) && pose.playerId ? `p:${pose.playerId}` : `t:${pose.trackId}`;
      const lms = pose.landmarks;
      if (lms.length < 25) continue;

      const head = computeHeadMetrics(lms, this.minVisibility);
      const torso = computeTorsoMetrics(lms, this.minVisibility);

      const hasExposedZone = head.visibleCount >= 2 || torso.visibleCount >= 2;
      const isBehindCover =
        !hasExposedZone &&
        (head.avgPresence >= this.coverPresenceThreshold ||
          torso.avgPresence >= this.coverPresenceThreshold);

      const focusX = head.visibleCount >= 2 ? head.centerX : pose.centerX;
      const focusY = head.visibleCount >= 2 ? head.centerY : pose.centerY;

      const inSafeFrustum =
        focusX >= 0.06 && focusX <= 0.94 && focusY >= 0.06 && focusY <= 0.94;

      const existing = this.engagedEnemies.get(key);
      if (hasExposedZone && inSafeFrustum) {
        this.engagedEnemies.set(key, {
          key,
          playerId: isIdentifiedPose(pose) ? pose.playerId ?? undefined : existing?.playerId,
          playerName: isIdentifiedPose(pose) ? pose.playerName : existing?.playerName,
          lastVisibleMs: nowMs,
          lastCenterX: focusX,
          lastCenterY: focusY,
          currentlyVisible: true,
          currentlyBehindCover: false,
          lastCoverMs: existing?.lastCoverMs ?? 0,
        });
      } else if (existing) {
        existing.lastCenterX = focusX;
        existing.lastCenterY = focusY;
        existing.currentlyVisible = false;
        existing.currentlyBehindCover = isBehindCover;
        if (isBehindCover) {
          existing.lastCoverMs = nowMs;
        }
      }
    }

    for (const [key, rec] of this.engagedEnemies.entries()) {
      if (!rec.currentlyVisible && nowMs - rec.lastVisibleMs > this.enemyWarningWindowMs) {
        this.engagedEnemies.delete(key);
      }
    }
  }

  /**
   * Triggers `{ show: true, direction, message: 'KEEP THE PLAYER IN VIEW' }` when an engaged
   * enemy tracked within the last `2.5s` exits the camera frustum or drops behind cover.
   */
  getEnemyViewWarning(
    nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now(),
  ): EnemyViewWarning {
    for (const rec of this.engagedEnemies.values()) {
      if (rec.currentlyVisible) {
        return {
          show: false,
          direction: 'center',
          reason: 'none',
          message: '',
          timeSinceSeenMs: 0,
        };
      }
    }

    let mostRecent: EngagedEnemyRecord | null = null;
    for (const rec of this.engagedEnemies.values()) {
      const elapsed = nowMs - rec.lastVisibleMs;
      if (elapsed > 140 && elapsed <= this.enemyWarningWindowMs) {
        if (!mostRecent || rec.lastVisibleMs > mostRecent.lastVisibleMs) {
          mostRecent = rec;
        }
      }
    }

    if (!mostRecent) {
      return {
        show: false,
        direction: 'center',
        reason: 'none',
        message: '',
        timeSinceSeenMs: 0,
      };
    }

    const dx = mostRecent.lastCenterX - 0.5;
    const dy = mostRecent.lastCenterY - 0.5;
    let direction: EnemyWarningDirection = 'center';

    if (mostRecent.currentlyBehindCover && Math.hypot(dx, dy) < 0.25) {
      direction = 'center';
    } else if (Math.abs(dx) >= Math.abs(dy)) {
      direction = dx < 0 ? 'left' : 'right';
    } else {
      direction = dy < 0 ? 'up' : 'down';
    }

    return {
      show: true,
      direction,
      reason: mostRecent.currentlyBehindCover ? 'behind_cover' : 'out_of_view',
      message: 'KEEP THE PLAYER IN VIEW',
      targetPlayerId: mostRecent.playerId,
      targetName: mostRecent.playerName,
      timeSinceSeenMs: nowMs - mostRecent.lastVisibleMs,
    };
  }

  reset(): void {
    this.engagedEnemies.clear();
  }

  private evaluatePoseZones(
    pose: TrackedPose,
    cx: number,
    cy: number,
    aspect: number,
  ): ZoneCheckResult[] {
    const lms = pose.landmarks;
    if (lms.length < 29) return [];

    const lSh = lms[11];
    const rSh = lms[12];
    const lHip = lms[23];
    const rHip = lms[24];

    const shMidX = (lSh.x + rSh.x) * 0.5;
    const shMidY = (lSh.y + rSh.y) * 0.5;
    const hipMidX = (lHip.x + rHip.x) * 0.5;
    const hipMidY = (lHip.y + rHip.y) * 0.5;

    const shoulderSpan = Math.hypot((rSh.x - lSh.x) * aspect, rSh.y - lSh.y);
    const torsoHeight = Math.hypot((hipMidX - shMidX) * aspect, hipMidY - shMidY);
    // Use bodyScale so pure 90-degree side profiles (where L/R shoulders overlap) never collapse radii
    const bodyScale = Math.max(0.04, shoulderSpan, torsoHeight * 0.55);

    const results: ZoneCheckResult[] = [];

    // 1. HEAD SPHERE ([0, 2, 5, 7, 8]) — Side-Profile Peek Aware (>= 2 landmarks >= minVisibility)
    const head = computeHeadMetrics(lms, this.minVisibility);
    const headVisible = head.visibleCount >= 2;
    const headSourceIndices = headVisible ? head.visibleIndices : HEAD_INDICES;

    let headSpread = 0;
    for (const idx of headSourceIndices) {
      const lm = lms[idx];
      const d = Math.hypot((lm.x - head.centerX) * aspect, lm.y - head.centerY);
      if (d > headSpread) headSpread = d;
    }

    // Adaptive radius: 2 exposed landmarks span roughly half a head, 3-5 span most of the head
    const spreadMultiplier = headVisible && head.visibleCount === 2 ? 2.0 : 1.45;
    const headRadius = clamp(Math.max(headSpread * spreadMultiplier, bodyScale * 0.29), 0.026, 0.22);

    const headDist = Math.hypot((cx - head.centerX) * aspect, cy - head.centerY);
    const headBlocked =
      !headVisible &&
      (head.avgPresence >= this.coverPresenceThreshold || head.presentCount >= 2);

    results.push({
      zone: 'head',
      intersects: headDist <= headRadius + this.crosshairRadius,
      visible: headVisible,
      blockedByCover: headBlocked,
      minVisibility: head.effectiveVisibility,
      minPresence: head.avgPresence,
      centerX: head.centerX,
      centerY: head.centerY,
      radius: headRadius,
    });

    // 2. TORSO QUAD + CAPSULE ([11, 12, 24, 23]) — Half-Body Corner & Desk Peek Aware
    const torsoChecks = this.evaluateTorsoZones(
      lms,
      cx,
      cy,
      aspect,
      bodyScale,
    );
    for (const tc of torsoChecks) {
      results.push(tc);
    }

    // 3. LIMB CAPSULES (Arms + Legs)
    const armRadius = clamp(bodyScale * 0.16, 0.016, 0.09);
    const legRadius = clamp(bodyScale * 0.2, 0.02, 0.11);

    for (const [aIdx, bIdx] of ARM_SEGMENTS) {
      results.push(this.checkLimbSegment(lms[aIdx], lms[bIdx], cx, cy, armRadius, aspect));
    }
    for (const [aIdx, bIdx] of LEG_SEGMENTS) {
      results.push(this.checkLimbSegment(lms[aIdx], lms[bIdx], cx, cy, legRadius, aspect));
    }

    return results;
  }

  private evaluateTorsoZones(
    lms: ReadonlyArray<PoseLandmark>,
    cx: number,
    cy: number,
    aspect: number,
    bodyScale: number,
  ): ZoneCheckResult[] {
    const lSh = lms[11];
    const rSh = lms[12];
    const rHip = lms[24];
    const lHip = lms[23];
    const corners = [lSh, rSh, rHip, lHip] as const;

    const visFlags = corners.map((c) => c.visibility >= this.minVisibility);
    const visibleCorners: PoseLandmark[] = [];
    const occludedCorners: PoseLandmark[] = [];
    for (let i = 0; i < 4; i++) {
      if (visFlags[i]) visibleCorners.push(corners[i]);
      else occludedCorners.push(corners[i]);
    }

    const shMid = midPoint(lSh, rSh);
    const hipMid = midPoint(lHip, rHip);
    const leftMid = midPoint(lSh, lHip);
    const rightMid = midPoint(rSh, rHip);

    const torsoPadding = clamp(bodyScale * 0.07, 0.006, 0.024) + this.crosshairRadius;
    const fullCapsuleRadius = clamp(bodyScale * 0.34, 0.028, 0.24);
    const fullPoly: HitboxPoint[] = [
      { x: lSh.x, y: lSh.y },
      { x: rSh.x, y: rSh.y },
      { x: rHip.x, y: rHip.y },
      { x: lHip.x, y: lHip.y },
    ];

    // Case A: All 4 torso corners exposed
    if (visibleCorners.length === 4) {
      const center = polyCentroid(fullPoly);
      const minVis = Math.min(lSh.visibility, rSh.visibility, rHip.visibility, lHip.visibility);
      const avgPres = (lSh.presence + rSh.presence + rHip.presence + lHip.presence) * 0.25;
      const inQuad =
        pointInPolygon(cx, cy, fullPoly) ||
        distPointToPolygonEdges(cx, cy, fullPoly, aspect) <= torsoPadding;
      const inCapsule =
        distPointToSegment(cx, cy, shMid.x, shMid.y, hipMid.x, hipMid.y, aspect) <=
        fullCapsuleRadius + this.crosshairRadius;

      return [
        {
          zone: 'torso',
          intersects: inQuad || inCapsule,
          visible: true,
          blockedByCover: false,
          minVisibility: minVis,
          minPresence: avgPres,
          centerX: center.x,
          centerY: center.y,
          radius: fullCapsuleRadius,
          polygon: fullPoly,
          segment: [shMid, hipMid],
        },
      ];
    }

    // Case B: Fewer than 2 torso corners visible -> entire torso non-hittable / cover-blocked
    if (visibleCorners.length < 2) {
      const center = polyCentroid(fullPoly);
      const visSorted = corners.map((c) => c.visibility).sort((a, b) => b - a);
      const avgPres = (lSh.presence + rSh.presence + rHip.presence + lHip.presence) * 0.25;
      const presentCount = corners.filter((c) => c.presence >= this.coverPresenceThreshold).length;
      const inQuad =
        pointInPolygon(cx, cy, fullPoly) ||
        distPointToPolygonEdges(cx, cy, fullPoly, aspect) <= torsoPadding;
      const inCapsule =
        distPointToSegment(cx, cy, shMid.x, shMid.y, hipMid.x, hipMid.y, aspect) <=
        fullCapsuleRadius + this.crosshairRadius;

      return [
        {
          zone: 'torso',
          intersects: inQuad || inCapsule,
          visible: false,
          blockedByCover: avgPres >= this.coverPresenceThreshold || presentCount >= 2,
          minVisibility: visSorted[1],
          minPresence: avgPres,
          centerX: center.x,
          centerY: center.y,
          radius: fullCapsuleRadius,
          polygon: fullPoly,
          segment: [shMid, hipMid],
        },
      ];
    }

    // Case C: 3 of 4 torso corners visible -> expose 3/4 polygon, block the single occluded corner
    if (visibleCorners.length === 3) {
      const occIdx = visFlags.findIndex((v) => !v);
      const prevIdx = (occIdx + 3) % 4;
      const nextIdx = (occIdx + 1) % 4;
      const oppIdx = (occIdx + 2) % 4;

      const occPt = corners[occIdx];
      const prevPt = corners[prevIdx];
      const nextPt = corners[nextIdx];
      const oppPt = corners[oppIdx];
      const mPrev = midPoint(prevPt, occPt);
      const mNext = midPoint(nextPt, occPt);

      const exposedPoly: HitboxPoint[] = [
        { x: oppPt.x, y: oppPt.y },
        { x: prevPt.x, y: prevPt.y },
        mPrev,
        mNext,
        { x: nextPt.x, y: nextPt.y },
      ];
      const exposedCenter = polyCentroid(exposedPoly);
      const exposedSegEnd = midPoint(mPrev, mNext);
      const exposedSeg: [HitboxPoint, HitboxPoint] = [
        { x: oppPt.x, y: oppPt.y },
        exposedSegEnd,
      ];
      const exposedRadius = clamp(bodyScale * 0.24, 0.026, 0.18);
      const exposedMinVis = Math.min(
        visibleCorners[0].visibility,
        visibleCorners[1].visibility,
        visibleCorners[2].visibility,
      );
      const exposedAvgPres =
        (visibleCorners[0].presence + visibleCorners[1].presence + visibleCorners[2].presence) / 3;

      const exposedIntersects =
        pointInPolygon(cx, cy, exposedPoly) ||
        distPointToPolygonEdges(cx, cy, exposedPoly, aspect) <= torsoPadding ||
        distPointToSegment(
          cx,
          cy,
          exposedSeg[0].x,
          exposedSeg[0].y,
          exposedSeg[1].x,
          exposedSeg[1].y,
          aspect,
        ) <=
          exposedRadius + this.crosshairRadius;

      const zones: ZoneCheckResult[] = [
        {
          zone: 'torso',
          intersects: exposedIntersects,
          visible: true,
          blockedByCover: false,
          minVisibility: exposedMinVis,
          minPresence: exposedAvgPres,
          centerX: exposedCenter.x,
          centerY: exposedCenter.y,
          radius: exposedRadius,
          polygon: exposedPoly,
          segment: exposedSeg,
        },
      ];

      if (occPt.presence >= this.coverPresenceThreshold) {
        const occPoly: HitboxPoint[] = [mPrev, { x: occPt.x, y: occPt.y }, mNext];
        const occCenter = polyCentroid(occPoly);
        const occRadius = clamp(bodyScale * 0.14, 0.018, 0.1);
        const occIntersects =
          pointInPolygon(cx, cy, occPoly) ||
          distPointToPolygonEdges(cx, cy, occPoly, aspect) <= torsoPadding;
        zones.push({
          zone: 'torso',
          intersects: occIntersects,
          visible: false,
          blockedByCover: true,
          minVisibility: occPt.visibility,
          minPresence: occPt.presence,
          centerX: occCenter.x,
          centerY: occCenter.y,
          radius: occRadius,
          polygon: occPoly,
        });
      }

      return zones;
    }

    // Case D: Exactly 2 of 4 torso corners visible -> half-body corner peek or desk peek!
    const exposedMinVis = Math.min(visibleCorners[0].visibility, visibleCorners[1].visibility);
    const exposedAvgPres = (visibleCorners[0].presence + visibleCorners[1].presence) * 0.5;
    const occMinVis = Math.min(occludedCorners[0].visibility, occludedCorners[1].visibility);
    const occAvgPres = (occludedCorners[0].presence + occludedCorners[1].presence) * 0.5;
    const occIsBlocked = occAvgPres >= this.coverPresenceThreshold;

    let exposedPoly: HitboxPoint[] | undefined;
    let occludedPoly: HitboxPoint[] | undefined;
    let exposedSeg: [HitboxPoint, HitboxPoint];
    let occludedSeg: [HitboxPoint, HitboxPoint];
    let exposedRadius: number;
    let occludedRadius: number;

    if (visFlags[0] && visFlags[3]) {
      // Left-half corner peek (L shoulder + L hip exposed; R side behind wall)
      exposedPoly = [{ x: lSh.x, y: lSh.y }, shMid, hipMid, { x: lHip.x, y: lHip.y }];
      occludedPoly = [shMid, { x: rSh.x, y: rSh.y }, { x: rHip.x, y: rHip.y }, hipMid];
      exposedSeg = [midPoint(lSh, shMid), midPoint(lHip, hipMid)];
      occludedSeg = [midPoint(shMid, rSh), midPoint(hipMid, rHip)];
      const halfSpan = Math.hypot((shMid.x - lSh.x) * aspect, shMid.y - lSh.y);
      exposedRadius =
        halfSpan < 0.04
          ? clamp(bodyScale * 0.24, 0.028, 0.16)
          : clamp(halfSpan * 0.48, 0.022, 0.16);
      occludedRadius = exposedRadius;
    } else if (visFlags[1] && visFlags[2]) {
      // Right-half corner peek (R shoulder + R hip exposed; L side behind wall)
      exposedPoly = [shMid, { x: rSh.x, y: rSh.y }, { x: rHip.x, y: rHip.y }, hipMid];
      occludedPoly = [{ x: lSh.x, y: lSh.y }, shMid, hipMid, { x: lHip.x, y: lHip.y }];
      exposedSeg = [midPoint(shMid, rSh), midPoint(hipMid, rHip)];
      occludedSeg = [midPoint(lSh, shMid), midPoint(lHip, hipMid)];
      const halfSpan = Math.hypot((rSh.x - shMid.x) * aspect, rSh.y - shMid.y);
      exposedRadius =
        halfSpan < 0.04
          ? clamp(bodyScale * 0.24, 0.028, 0.16)
          : clamp(halfSpan * 0.48, 0.022, 0.16);
      occludedRadius = exposedRadius;
    } else if (visFlags[0] && visFlags[1]) {
      // Upper-torso peek over desk/railing (L shoulder + R shoulder exposed; hips behind cover)
      exposedPoly = [{ x: lSh.x, y: lSh.y }, { x: rSh.x, y: rSh.y }, rightMid, leftMid];
      occludedPoly = [leftMid, rightMid, { x: rHip.x, y: rHip.y }, { x: lHip.x, y: lHip.y }];
      exposedSeg = [midPoint(lSh, leftMid), midPoint(rSh, rightMid)];
      occludedSeg = [midPoint(leftMid, lHip), midPoint(rightMid, rHip)];
      const halfH = Math.hypot((leftMid.x - lSh.x) * aspect, leftMid.y - lSh.y);
      exposedRadius =
        halfH < 0.04
          ? clamp(bodyScale * 0.24, 0.028, 0.16)
          : clamp(halfH * 0.48, 0.022, 0.16);
      occludedRadius = exposedRadius;
    } else if (visFlags[2] && visFlags[3]) {
      // Lower-torso exposed (L hip + R hip exposed; upper chest occluded)
      exposedPoly = [leftMid, rightMid, { x: rHip.x, y: rHip.y }, { x: lHip.x, y: lHip.y }];
      occludedPoly = [{ x: lSh.x, y: lSh.y }, { x: rSh.x, y: rSh.y }, rightMid, leftMid];
      exposedSeg = [midPoint(leftMid, lHip), midPoint(rightMid, rHip)];
      occludedSeg = [midPoint(lSh, leftMid), midPoint(rSh, rightMid)];
      const halfH = Math.hypot((lHip.x - leftMid.x) * aspect, lHip.y - leftMid.y);
      exposedRadius =
        halfH < 0.04
          ? clamp(bodyScale * 0.24, 0.028, 0.16)
          : clamp(halfH * 0.48, 0.022, 0.16);
      occludedRadius = exposedRadius;
    } else {
      // Diagonal pair visible (e.g. L shoulder + R hip) -> capsule between exposed landmarks
      exposedSeg = [
        { x: visibleCorners[0].x, y: visibleCorners[0].y },
        { x: visibleCorners[1].x, y: visibleCorners[1].y },
      ];
      occludedSeg = [
        { x: occludedCorners[0].x, y: occludedCorners[0].y },
        { x: occludedCorners[1].x, y: occludedCorners[1].y },
      ];
      exposedRadius = clamp(bodyScale * 0.22, 0.024, 0.15);
      occludedRadius = exposedRadius;
    }

    const exposedCenter = exposedPoly
      ? polyCentroid(exposedPoly)
      : midPoint(exposedSeg[0], exposedSeg[1]);
    // Keep half-peek padding tight so exposed half doesn't bleed deeply across the cover boundary
    const halfPadding = this.crosshairRadius + 0.004;
    const exposedIntersects =
      (exposedPoly
        ? pointInPolygon(cx, cy, exposedPoly) ||
          distPointToPolygonEdges(cx, cy, exposedPoly, aspect) <= halfPadding
        : false) ||
      distPointToSegment(
        cx,
        cy,
        exposedSeg[0].x,
        exposedSeg[0].y,
        exposedSeg[1].x,
        exposedSeg[1].y,
        aspect,
      ) <=
        exposedRadius + this.crosshairRadius;

    const zones: ZoneCheckResult[] = [
      {
        zone: 'torso',
        intersects: exposedIntersects,
        visible: true,
        blockedByCover: false,
        minVisibility: exposedMinVis,
        minPresence: exposedAvgPres,
        centerX: exposedCenter.x,
        centerY: exposedCenter.y,
        radius: exposedRadius,
        polygon: exposedPoly,
        segment: exposedSeg,
      },
    ];

    if (occIsBlocked) {
      const occCenter = occludedPoly
        ? polyCentroid(occludedPoly)
        : midPoint(occludedSeg[0], occludedSeg[1]);
      const occIntersects =
        (occludedPoly
          ? pointInPolygon(cx, cy, occludedPoly) ||
            distPointToPolygonEdges(cx, cy, occludedPoly, aspect) <= halfPadding
          : false) ||
        distPointToSegment(
          cx,
          cy,
          occludedSeg[0].x,
          occludedSeg[0].y,
          occludedSeg[1].x,
          occludedSeg[1].y,
          aspect,
        ) <=
          occludedRadius + this.crosshairRadius;

      zones.push({
        zone: 'torso',
        intersects: occIntersects,
        visible: false,
        blockedByCover: true,
        minVisibility: occMinVis,
        minPresence: occAvgPres,
        centerX: occCenter.x,
        centerY: occCenter.y,
        radius: occludedRadius,
        polygon: occludedPoly,
        segment: occludedSeg,
      });
    }

    return zones;
  }

  private checkLimbSegment(
    a: PoseLandmark,
    b: PoseLandmark,
    cx: number,
    cy: number,
    radius: number,
    aspect: number,
  ): ZoneCheckResult {
    const minVis = Math.min(a.visibility, b.visibility);
    const avgPres = (a.presence + b.presence) * 0.5;
    const dist = distPointToSegment(cx, cy, a.x, a.y, b.x, b.y, aspect);
    const visible = minVis >= this.minVisibility;
    const blockedByCover =
      !visible &&
      avgPres >= this.coverPresenceThreshold &&
      minVis < Math.max(this.coverVisibilityCeiling, this.minVisibility);

    return {
      zone: 'limb',
      intersects: dist <= radius + this.crosshairRadius,
      visible,
      blockedByCover,
      minVisibility: minVis,
      minPresence: avgPres,
      centerX: (a.x + b.x) * 0.5,
      centerY: (a.y + b.y) * 0.5,
      radius,
      segment: [
        { x: a.x, y: a.y },
        { x: b.x, y: b.y },
      ],
    };
  }
}

function computeHeadMetrics(
  lms: ReadonlyArray<PoseLandmark>,
  minVisibility: number,
): {
  centerX: number;
  centerY: number;
  effectiveVisibility: number;
  avgPresence: number;
  visibleCount: number;
  presentCount: number;
  visibleIndices: number[];
} {
  const visibleIndices: number[] = [];
  const visList: number[] = [];
  let sumPres = 0;
  let presentCount = 0;

  for (const idx of HEAD_INDICES) {
    const lm = lms[idx];
    visList.push(lm.visibility);
    sumPres += lm.presence;
    if (lm.presence >= 0.5) presentCount += 1;
    if (lm.visibility >= minVisibility) {
      visibleIndices.push(idx);
    }
  }

  // Weighted center from exposed head landmarks when >= 2 are visible (side-profile peeks),
  // falling back to all 5 head landmarks for cover-blocked bounding sphere estimation.
  const centerSource = visibleIndices.length >= 2 ? visibleIndices : HEAD_INDICES;
  let sumX = 0;
  let sumY = 0;
  let sumW = 0;

  for (const idx of centerSource) {
    const lm = lms[idx];
    const baseW = idx === 0 ? 1.5 : 1.0;
    const w = visibleIndices.length >= 2 ? baseW * Math.max(0.2, lm.visibility) : baseW;
    sumX += lm.x * w;
    sumY += lm.y * w;
    sumW += w;
  }

  // 2nd-highest visibility across the 5 head landmarks: >= minVisibility iff visibleCount >= 2
  visList.sort((a, b) => b - a);
  const effectiveVisibility = visList[1] ?? 0;

  return {
    centerX: sumW > 0 ? sumX / sumW : lms[0].x,
    centerY: sumW > 0 ? sumY / sumW : lms[0].y,
    effectiveVisibility,
    avgPresence: sumPres / HEAD_INDICES.length,
    visibleCount: visibleIndices.length,
    presentCount,
    visibleIndices,
  };
}

function computeTorsoMetrics(
  lms: ReadonlyArray<PoseLandmark>,
  minVisibility: number,
): {
  visibleCount: number;
  avgPresence: number;
  effectiveVisibility: number;
} {
  let visibleCount = 0;
  let sumPres = 0;
  const visList: number[] = [];
  for (const idx of TORSO_INDICES) {
    const lm = lms[idx];
    visList.push(lm.visibility);
    sumPres += lm.presence;
    if (lm.visibility >= minVisibility) visibleCount += 1;
  }
  visList.sort((a, b) => b - a);
  return {
    visibleCount,
    avgPresence: sumPres / TORSO_INDICES.length,
    effectiveVisibility: visList[1] ?? 0,
  };
}

function midPoint(a: HitboxPoint, b: HitboxPoint): HitboxPoint {
  return {
    x: (a.x + b.x) * 0.5,
    y: (a.y + b.y) * 0.5,
  };
}

function polyCentroid(poly: ReadonlyArray<HitboxPoint>): HitboxPoint {
  if (poly.length === 0) return { x: 0.5, y: 0.5 };
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < poly.length; i++) {
    sx += poly[i].x;
    sy += poly[i].y;
  }
  return { x: sx / poly.length, y: sy / poly.length };
}

function computeShoulderHipSpan(pose: TrackedPose, aspect: number): number {
  const lms = pose.landmarks;
  if (lms.length >= 25) {
    const lSh = lms[11];
    const rSh = lms[12];
    const lHip = lms[23];
    const rHip = lms[24];
    const shMidX = (lSh.x + rSh.x) * 0.5;
    const shMidY = (lSh.y + rSh.y) * 0.5;
    const hipMidX = (lHip.x + rHip.x) * 0.5;
    const hipMidY = (lHip.y + rHip.y) * 0.5;
    const torsoH = Math.hypot((hipMidX - shMidX) * aspect, hipMidY - shMidY);
    const shoulderW = Math.hypot((rSh.x - lSh.x) * aspect, rSh.y - lSh.y);
    const span = Math.max(torsoH, shoulderW * 1.35);
    if (span > 0.01) return span;
  }
  return pose.distanceScore;
}

function distPointToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  aspect: number,
): number {
  const sx = (bx - ax) * aspect;
  const sy = by - ay;
  const dx = (px - ax) * aspect;
  const dy = py - ay;
  const lenSq = sx * sx + sy * sy;
  if (lenSq <= 1e-8) {
    return Math.hypot(dx, dy);
  }
  const t = clamp((dx * sx + dy * sy) / lenSq, 0, 1);
  return Math.hypot(dx - sx * t, dy - sy * t);
}

function pointInPolygon(px: number, py: number, poly: ReadonlyArray<HitboxPoint>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;

    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distPointToPolygonEdges(
  px: number,
  py: number,
  poly: ReadonlyArray<HitboxPoint>,
  aspect: number,
): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const d = distPointToSegment(px, py, a.x, a.y, b.x, b.y, aspect);
    if (d < best) best = d;
  }
  return best;
}

function resolveAspect(viewportAspect?: number): number {
  if (viewportAspect && Number.isFinite(viewportAspect) && viewportAspect > 0) {
    return viewportAspect;
  }
  if (typeof window !== 'undefined' && window.innerHeight > 0) {
    return window.innerWidth / window.innerHeight;
  }
  return 16 / 9;
}

function isIdentifiedPose(pose: TrackedPose | IdentifiedPose): pose is IdentifiedPose {
  return 'isTeammate' in pose && 'playerId' in pose;
}
