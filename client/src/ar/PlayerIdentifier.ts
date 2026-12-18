import {
  converter,
  differenceCiede2000,
  formatHex,
  modeLab,
  modeLab65,
  modeRgb,
  useMode,
} from 'culori/fn';
import { samplePlayerAppearance } from './PoseTracker';
import {
  clamp,
  computeBoxIoU,
  shortestAngleDiffDeg,
  type AppearanceSignature,
  type AprilTagDetection,
  type CameraSource,
  type GameMode,
  type IdentifiedPose,
  type LabColor,
  type MatchSource,
  type NormalizedBox,
  type RosterPlayer,
  type TeamId,
  type TrackedPose,
} from './types';

// Register minimal tree-shaken culori modes (lab65 is required internally by differenceCiede2000!)
useMode(modeRgb);
useMode(modeLab);
useMode(modeLab65);

const toRgb = converter('rgb');

/**
 * CIEDE2000 color difference with 0.5× lightness weight (Kl = 2, Kc = 1, Kh = 1).
 * In the CIEDE2000 formula `dL / (Kl * Sl)`, `Kl = 2` scales ΔL* by 0.5 so indoor
 * lighting/shadow changes do not confuse clothing color matching.
 */
const deltaE2000HalfLightness = differenceCiede2000(2, 1, 1);

export interface PlayerIdentifierOptions {
  /** Minimum interval (ms) between clothing color re-samples per trackId. Default 240ms (~4Hz). */
  colorSampleIntervalMs?: number;
  /** Maximum acceptable CIEDE2000 distance to consider a clothing color match. Default 38. */
  maxColorDeltaE?: number;
  /** Enable optional AprilTag chest-marker override mode. Default false. */
  tagMode?: boolean;
}

/**
 * Pair of enrolled room players whose clothing colors are perceptually too close
 * in CIELAB space (blended CIEDE2000 < thresholdDeltaE) for reliable color-only disambiguation.
 */
export interface OutfitCollision {
  playerAId: string;
  playerAName: string;
  playerBId: string;
  playerBName: string;
  /** Blended upper (65%) + lower (35%) CIEDE2000 color difference. */
  deltaE: number;
  /** Upper-torso CIEDE2000 color difference. */
  upperDeltaE: number;
  /** Lower-body CIEDE2000 color difference. */
  lowerDeltaE: number;
}

interface TrackMemory {
  playerId: string | null;
  lastBox: NormalizedBox;
  lastSeenMs: number;
  appearance: AppearanceSignature | null;
  lastSampleMs: number;
  lockStrength: number; // grows with consecutive matched frames [0..1]
}

/**
 * Multi-player target identification engine for 1v1, FFA (3–6), and TDM (2v2 / 3v3).
 *
 * - Uses `culori/fn` CIEDE2000 (`0.5×` ΔL* lightness weighting) to compare each detected
 *   pose's upper-torso + upper-leg CIELAB appearance against enrolled room players.
 * - Combines appearance scores with frame-to-frame IoU & `trackId` persistence lock and
 *   optional gyro heading reciprocity (`abs(yaw_A - (yaw_B + 180))`).
 * - Solves exact optimal 1-to-1 assignment (zero greedy swaps up to 6 players).
 * - Auto-locks in 1v1 (single opponent in room) even before outfit enrollment.
 * - Flags `isTeammate` in TDM and exposes a clean `setTagMode(enabled)` hook for optional
 *   AprilTag WASM chest-badge overrides.
 */
export class PlayerIdentifier {
  private readonly colorSampleIntervalMs: number;
  private readonly maxColorDeltaE: number;

  private roster: RosterPlayer[] = [];
  private localSessionId: string | null = null;
  private localTeam: TeamId = 'none';
  private mode: GameMode = 'ffa';

  private tagModeEnabled = false;
  private recentTags: AprilTagDetection[] = [];
  private recentTagsMs = 0;

  private readonly trackMemories = new Map<number, TrackMemory>();

  constructor(options: PlayerIdentifierOptions = {}) {
    this.colorSampleIntervalMs = options.colorSampleIntervalMs ?? 240;
    this.maxColorDeltaE = options.maxColorDeltaE ?? 38;
    this.tagModeEnabled = options.tagMode ?? false;
  }

  /**
   * Updates the active room roster from either an array or `RoomStateDTO.players` map.
   * Automatically extracts the local player's team if `localSessionId` is provided.
   */
  updateRoster(
    players: ReadonlyArray<RosterPlayer> | Record<string, RosterPlayer>,
    localSessionId?: string,
    mode?: GameMode,
  ): void {
    const list = Array.isArray(players) ? players : Object.values(players);

    if (localSessionId !== undefined) {
      this.localSessionId = localSessionId;
    }
    if (mode !== undefined) {
      this.mode = mode;
    }

    if (this.localSessionId) {
      const selfEntry = list.find((p) => p.sessionId === this.localSessionId);
      if (selfEntry) {
        this.localTeam = selfEntry.team;
      }
    }

    // Keep all non-local connected players as identification candidates
    this.roster = list.filter(
      (p) => p.sessionId !== this.localSessionId && p.connected !== false,
    );
  }

  setLocalSession(sessionId: string, team?: TeamId, mode?: GameMode): void {
    this.localSessionId = sessionId;
    if (team !== undefined) this.localTeam = team;
    if (mode !== undefined) this.mode = mode;
    this.roster = this.roster.filter((p) => p.sessionId !== sessionId);
  }

  /**
   * Enables/disables optional AprilTag (`tag36h11`) printed chest-badge mode.
   */
  setTagMode(enabled: boolean): void {
    this.tagModeEnabled = enabled;
    if (!enabled) {
      this.recentTags = [];
    }
  }

  isTagModeEnabled(): boolean {
    return this.tagModeEnabled;
  }

  /**
   * Optional hook for feeding AprilTag worker detections (`tag36h11`) into identification.
   */
  updateTagDetections(
    detections: ReadonlyArray<AprilTagDetection>,
    nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now(),
  ): void {
    this.recentTags = detections.slice();
    this.recentTagsMs = nowMs;
  }

  /**
   * Identifies every tracked pose in the current frame, returning `IdentifiedPose[]`.
   */
  identify(
    poses: ReadonlyArray<TrackedPose>,
    source: CameraSource | null = null,
    localYawDeg?: number,
    nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now(),
  ): IdentifiedPose[] {
    // Expire stale track memories (> 1.5s old)
    for (const [trackId, mem] of this.trackMemories.entries()) {
      if (nowMs - mem.lastSeenMs > 1500) {
        this.trackMemories.delete(trackId);
      }
    }

    if (poses.length === 0) return [];

    // 1. Refresh cached CIELAB appearance signatures at ~4 Hz per track
    const poseAppearances: Array<AppearanceSignature | null> = poses.map((pose) => {
      let mem = this.trackMemories.get(pose.trackId);
      if (!mem) {
        mem = {
          playerId: null,
          lastBox: { ...pose.bbox },
          lastSeenMs: nowMs,
          appearance: null,
          lastSampleMs: -Infinity,
          lockStrength: 0,
        };
        this.trackMemories.set(pose.trackId, mem);
      }

      if (source && nowMs - mem.lastSampleMs >= this.colorSampleIntervalMs) {
        const sampled = samplePlayerAppearance(source, pose);
        if (sampled) {
          mem.appearance = mem.appearance
            ? blendAppearance(mem.appearance, sampled, 0.35)
            : sampled;
          mem.lastSampleMs = nowMs;
        }
      }
      return mem.appearance;
    });

    // If no remote players are in the roster (e.g. solo test / empty lobby), return labeled tracks
    if (this.roster.length === 0) {
      return poses.map((pose, idx) => this.buildIdentified(pose, null, 0, 'unidentified', poseAppearances[idx], nowMs));
    }

    // 2. 1v1 FAST AUTO-LOCK: when only 1 opponent is in the room, lock primary pose directly
    // even before outfit color enrollment!
    const opponents = this.roster.filter((p) => !this.checkIsTeammate(p));
    if (this.roster.length === 1 && opponents.length === 1) {
      const soleOpponent = opponents[0];
      // Closest pose (largest distanceScore) gets the high-confidence 1v1 auto-lock
      let primaryIdx = 0;
      for (let i = 1; i < poses.length; i++) {
        if (poses[i].distanceScore > poses[primaryIdx].distanceScore) {
          primaryIdx = i;
        }
      }

      return poses.map((pose, idx) => {
        if (idx === primaryIdx) {
          const conf = this.compute1v1Confidence(pose, poseAppearances[idx], soleOpponent, localYawDeg);
          return this.buildIdentified(pose, soleOpponent, conf, 'auto_1v1', poseAppearances[idx], nowMs);
        }
        return this.buildIdentified(pose, null, 0.1, 'unidentified', poseAppearances[idx], nowMs);
      });
    }

    // 3. Multi-player (FFA 3–6 / TDM 2v2, 3v3):
    // First apply deterministic AprilTag overrides if Tag Mode is enabled
    const assignedPlayerByPose = new Array<RosterPlayer | null>(poses.length).fill(null);
    const assignedConfidence = new Array<number>(poses.length).fill(0);
    const assignedSource = new Array<MatchSource>(poses.length).fill('unidentified');
    const claimedPlayerIds = new Set<string>();

    if (this.tagModeEnabled && nowMs - this.recentTagsMs < 450 && this.recentTags.length > 0) {
      for (let pIdx = 0; pIdx < poses.length; pIdx++) {
        const tagMatch = this.matchAprilTagForPose(poses[pIdx], claimedPlayerIds);
        if (tagMatch) {
          assignedPlayerByPose[pIdx] = tagMatch.player;
          assignedConfidence[pIdx] = tagMatch.confidence;
          assignedSource[pIdx] = 'apriltag';
          claimedPlayerIds.add(tagMatch.player.sessionId);
        }
      }
    }

    // Build cost matrix for remaining poses vs remaining roster players
    const freePoseIndices: number[] = [];
    for (let i = 0; i < poses.length; i++) {
      if (!assignedPlayerByPose[i]) freePoseIndices.push(i);
    }
    const freePlayers = this.roster.filter((p) => !claimedPlayerIds.has(p.sessionId));

    if (freePoseIndices.length > 0 && freePlayers.length > 0) {
      const nPoses = freePoseIndices.length;
      const nPlayers = freePlayers.length;
      const costMatrix: number[][] = Array.from({ length: nPoses }, () => new Array(nPlayers).fill(100));
      const metaMatrix: Array<Array<{ confidence: number; source: MatchSource }>> = Array.from(
        { length: nPoses },
        () => new Array(nPlayers),
      );

      for (let r = 0; r < nPoses; r++) {
        const poseIdx = freePoseIndices[r];
        const pose = poses[poseIdx];
        const appearance = poseAppearances[poseIdx];
        const mem = this.trackMemories.get(pose.trackId);

        for (let c = 0; c < nPlayers; c++) {
          const candidate = freePlayers[c];
          const evalRes = this.scorePoseCandidate(pose, appearance, mem, candidate, localYawDeg);
          costMatrix[r][c] = evalRes.cost;
          metaMatrix[r][c] = { confidence: evalRes.confidence, source: evalRes.source };
        }
      }

      // Optimal 1-to-1 assignment (exact search for <= 6 players: max 720 perms, <0.05 ms)
      const assignment = solveMinCostAssignment(costMatrix, 72);
      for (let r = 0; r < nPoses; r++) {
        const c = assignment[r];
        if (c >= 0) {
          const poseIdx = freePoseIndices[r];
          assignedPlayerByPose[poseIdx] = freePlayers[c];
          assignedConfidence[poseIdx] = metaMatrix[r][c].confidence;
          assignedSource[poseIdx] = metaMatrix[r][c].source;
        }
      }
    }

    return poses.map((pose, idx) =>
      this.buildIdentified(
        pose,
        assignedPlayerByPose[idx],
        assignedConfidence[idx],
        assignedSource[idx],
        poseAppearances[idx],
        nowMs,
      ),
    );
  }

  reset(): void {
    this.trackMemories.clear();
    this.recentTags = [];
  }

  private scorePoseCandidate(
    pose: TrackedPose,
    poseApp: AppearanceSignature | null,
    mem: TrackMemory | undefined,
    candidate: RosterPlayer,
    localYawDeg?: number,
  ): { cost: number; confidence: number; source: MatchSource } {
    let cost = 45; // neutral baseline cost when appearance not yet enrolled
    let hasColorScore = false;
    let colorScore = 0.5;

    // A. CIELAB ΔE2000 (0.5x lightness weight) clothing color match
    if (poseApp?.enrolled && candidate.appearance?.enrolled) {
      const upperDe = computeLabDistance(poseApp.upper, candidate.appearance.upper);
      const lowerDe = computeLabDistance(poseApp.lower, candidate.appearance.lower);
      const blendedDe = upperDe * 0.65 + lowerDe * 0.35;
      cost = blendedDe;
      hasColorScore = true;
      colorScore = clamp(1 - blendedDe / (this.maxColorDeltaE * 1.4), 0, 1);
    }

    // B. Frame-to-frame trackId + IoU lock bonus
    let hasLockBonus = false;
    if (mem && mem.playerId === candidate.sessionId) {
      const iou = computeBoxIoU(pose.bbox, mem.lastBox);
      const lockBonus = (8 + 10 * mem.lockStrength) * (0.4 + 0.6 * iou);
      cost -= lockBonus;
      hasLockBonus = true;
    } else {
      // Cross-track IoU handoff if MediaPipe briefly dropped and recreated a trackId
      for (const otherMem of this.trackMemories.values()) {
        if (otherMem.playerId !== candidate.sessionId) continue;
        const iou = computeBoxIoU(pose.bbox, otherMem.lastBox);
        if (iou > 0.42) {
          cost -= 9 * iou;
          hasLockBonus = true;
          break;
        }
      }
    }

    // C. Optional gyro heading reciprocity boost:
    // If shooter faces +yaw and opponent faces shooter (~yaw + 180°), reward mutual face-off
    if (
      localYawDeg !== undefined &&
      Number.isFinite(localYawDeg) &&
      typeof candidate.lastYawDeg === 'number' &&
      Number.isFinite(candidate.lastYawDeg)
    ) {
      const facingErrorDeg = Math.abs(shortestAngleDiffDeg(localYawDeg + 180, candidate.lastYawDeg));
      if (facingErrorDeg < 55) {
        cost -= (1 - facingErrorDeg / 55) * 4.5;
      }
    }

    // Slight penalty for currently dead/respawning players so alive opponents match preferentially
    if (candidate.alive === false) {
      cost += 12;
    }

    const source: MatchSource = hasColorScore
      ? 'cielab_iou'
      : hasLockBonus
        ? 'iou_lock'
        : 'unidentified';
    const confidence = hasColorScore
      ? clamp(colorScore * 0.8 + (hasLockBonus ? 0.18 : 0.05), 0.15, 0.98)
      : hasLockBonus
        ? 0.68
        : 0.35;

    return { cost, confidence, source };
  }

  private compute1v1Confidence(
    _pose: TrackedPose,
    poseApp: AppearanceSignature | null,
    opponent: RosterPlayer,
    localYawDeg?: number,
  ): number {
    let conf = 0.9;
    if (poseApp?.enrolled && opponent.appearance?.enrolled) {
      const de = computeLabDistance(poseApp.upper, opponent.appearance.upper);
      conf = de < 35 ? 0.97 : 0.88;
    }
    if (
      localYawDeg !== undefined &&
      typeof opponent.lastYawDeg === 'number' &&
      Math.abs(shortestAngleDiffDeg(localYawDeg + 180, opponent.lastYawDeg)) < 50
    ) {
      conf = Math.min(0.99, conf + 0.02);
    }
    return conf;
  }

  private matchAprilTagForPose(
    pose: TrackedPose,
    claimedIds: Set<string>,
  ): { player: RosterPlayer; confidence: number } | null {
    for (const tag of this.recentTags) {
      const inBbox =
        tag.centerX >= pose.bbox.minX - 0.04 &&
        tag.centerX <= pose.bbox.maxX + 0.04 &&
        tag.centerY >= pose.bbox.minY - 0.04 &&
        tag.centerY <= pose.bbox.maxY + 0.04;
      if (!inBbox) continue;

      const player = this.roster.find(
        (p) => !claimedIds.has(p.sessionId) && p.appearance?.tagId === tag.tagId,
      );
      if (player) {
        return { player, confidence: clamp(tag.confidence ?? 0.99, 0.85, 1.0) };
      }
    }
    return null;
  }

  private checkIsTeammate(player: RosterPlayer): boolean {
    return this.mode === 'tdm' && this.localTeam !== 'none' && player.team === this.localTeam;
  }

  private buildIdentified(
    pose: TrackedPose,
    player: RosterPlayer | null,
    confidence: number,
    matchSource: MatchSource,
    appearance: AppearanceSignature | null,
    nowMs: number,
  ): IdentifiedPose {
    const mem = this.trackMemories.get(pose.trackId);
    if (mem) {
      const samePlayer = player !== null && mem.playerId === player.sessionId;
      mem.playerId = player?.sessionId ?? null;
      mem.lastBox = { ...pose.bbox };
      mem.lastSeenMs = nowMs;
      mem.lockStrength = samePlayer ? Math.min(1, mem.lockStrength + 0.2) : player ? 0.25 : 0;
    }

    const isTeammate = player ? this.checkIsTeammate(player) : false;

    return {
      ...pose,
      playerId: player?.sessionId ?? null,
      playerName: player?.name ?? `TARGET #${pose.trackId}`,
      team: player?.team ?? 'none',
      isTeammate,
      confidence: clamp(confidence, 0, 1),
      matchSource,
      appearance,
    };
  }
}

/**
 * Detects pairs of connected, enrolled players whose outfits are perceptually too similar
 * (`blended CIEDE2000 < thresholdDeltaE`, default `16`) so the Lobby can warn them to
 * enable `TAG MODE` (AprilTag chest badges) or switch jackets/shirts.
 */
export function findOutfitCollisions(
  players: ReadonlyArray<RosterPlayer> | Record<string, RosterPlayer>,
  thresholdDeltaE = 16,
): OutfitCollision[] {
  const list = Array.isArray(players) ? players : Object.values(players);
  const enrolled = list.filter(
    (p) =>
      p.connected !== false &&
      p.appearance?.enrolled === true &&
      p.appearance.upper != null &&
      p.appearance.lower != null,
  );

  const collisions: OutfitCollision[] = [];
  for (let i = 0; i < enrolled.length; i++) {
    const a = enrolled[i];
    const appA = a.appearance!;
    for (let j = i + 1; j < enrolled.length; j++) {
      const b = enrolled[j];
      const appB = b.appearance!;
      const upperDeltaE = computeLabDistance(appA.upper, appB.upper);
      const lowerDeltaE = computeLabDistance(appA.lower, appB.lower);
      const deltaE = upperDeltaE * 0.65 + lowerDeltaE * 0.35;

      if (deltaE < thresholdDeltaE) {
        collisions.push({
          playerAId: a.sessionId,
          playerAName: a.name,
          playerBId: b.sessionId,
          playerBName: b.name,
          deltaE: Math.round(deltaE * 100) / 100,
          upperDeltaE: Math.round(upperDeltaE * 100) / 100,
          lowerDeltaE: Math.round(lowerDeltaE * 100) / 100,
        });
      }
    }
  }

  collisions.sort((x, y) => x.deltaE - y.deltaE);
  return collisions;
}

/**
 * Computes perceptual CIEDE2000 color difference between two `LabColor` swatches with
 * 0.5× ΔL* lightness weighting (`Kl = 2, Kc = 1, Kh = 1`) for indoor shadow invariance.
 */
export function computeLabDistance(a: LabColor, b: LabColor): number {
  const dist = deltaE2000HalfLightness(
    { mode: 'lab', l: a.l, a: a.a, b: a.b },
    { mode: 'lab', l: b.l, a: b.a, b: b.b },
  );
  return Number.isFinite(dist) ? dist : 100;
}

/**
 * Converts a `LabColor` swatch into a CSS `#rrggbb` hex string (e.g. for Lobby enrollment UI).
 */
export function labColorToCssHex(lab: LabColor): string {
  const rgb = toRgb({ mode: 'lab', l: lab.l, a: lab.a, b: lab.b });
  if (!rgb) return '#00f0ff';
  const clamped = {
    mode: 'rgb' as const,
    r: clamp(rgb.r, 0, 1),
    g: clamp(rgb.g, 0, 1),
    b: clamp(rgb.b, 0, 1),
  };
  return formatHex(clamped) ?? '#00f0ff';
}

function blendAppearance(
  prev: AppearanceSignature,
  next: AppearanceSignature,
  alpha: number,
): AppearanceSignature {
  const inv = 1 - alpha;
  return {
    upper: {
      l: prev.upper.l * inv + next.upper.l * alpha,
      a: prev.upper.a * inv + next.upper.a * alpha,
      b: prev.upper.b * inv + next.upper.b * alpha,
    },
    lower: {
      l: prev.lower.l * inv + next.lower.l * alpha,
      a: prev.lower.a * inv + next.lower.a * alpha,
      b: prev.lower.b * inv + next.lower.b * alpha,
    },
    tagId: next.tagId ?? prev.tagId,
    enrolled: true,
  };
}

/**
 * Exact minimum-cost bipartite assignment for small matrices (`rows, cols <= 6`).
 * Returns `assignment[row] = col` (or `-1` if no match under `maxAllowedCost`).
 */
function solveMinCostAssignment(costMatrix: number[][], maxAllowedCost: number): number[] {
  const rows = costMatrix.length;
  const cols = costMatrix[0]?.length ?? 0;
  const bestAssign = new Array<number>(rows).fill(-1);
  let bestScore = Infinity;

  const current = new Array<number>(rows).fill(-1);
  const usedCols = new Array<boolean>(cols).fill(false);

  // Penalty for leaving a pose unmatched slightly exceeds maxAllowedCost
  const unmatchedPenalty = maxAllowedCost + 1;

  function dfs(r: number, accCost: number): void {
    if (accCost >= bestScore) return;
    if (r === rows) {
      bestScore = accCost;
      for (let i = 0; i < rows; i++) bestAssign[i] = current[i];
      return;
    }

    // Try assigning row r to each free column with cost <= maxAllowedCost
    for (let c = 0; c < cols; c++) {
      if (usedCols[c]) continue;
      const cellCost = costMatrix[r][c];
      if (cellCost <= maxAllowedCost) {
        usedCols[c] = true;
        current[r] = c;
        dfs(r + 1, accCost + cellCost);
        usedCols[c] = false;
      }
    }

    // Option: leave row r unmatched
    current[r] = -1;
    dfs(r + 1, accCost + unmatchedPenalty);
  }

  dfs(0, 0);
  return bestAssign;
}
