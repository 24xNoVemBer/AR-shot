import type {
  AppearanceSignature,
  GameMode,
  HitZone,
  LabColor,
  PlayerStateDTO,
  TeamId,
} from '@ar-laser-tag/shared';

export type { AppearanceSignature, GameMode, HitZone, LabColor, PlayerStateDTO, TeamId };

export type CameraSource = HTMLVideoElement | HTMLCanvasElement;
export type CameraFacing = 'environment' | 'user' | 'synthetic';
export type CameraStatus = 'idle' | 'starting' | 'live' | 'fallback' | 'error';

/**
 * Normalized bounding box in top-down screen space [0..1].
 * (0,0) = top-left of viewport, (1,1) = bottom-right of viewport.
 */
export interface NormalizedBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * Single 3D pose landmark with MediaPipe visibility & presence confidence.
 */
export interface PoseLandmark {
  x: number;
  y: number;
  z: number;
  visibility: number;
  presence: number;
}

/**
 * 60fps smoothed + gyro-compensated pose track produced by PoseTracker.
 */
export interface TrackedPose {
  /** Stable tracking ID across consecutive frames. */
  trackId: number;
  /** 33 MediaPipe Pose landmarks mapped to viewport cover-fit [0..1] top-down screen space. */
  landmarks: PoseLandmark[];
  /** 33 MediaPipe Pose landmarks in raw source video [0..1] top-down space (for pixel color sampling). */
  rawLandmarks: PoseLandmark[];
  /** Tight screen-space bounding box of visible landmarks [0..1] top-down. */
  bbox: NormalizedBox;
  /** Screen-space torso center X [0..1]. */
  centerX: number;
  /** Screen-space torso center Y [0..1]. */
  centerY: number;
  /** Shoulder-hip screen span proxy for distance/closeness (larger = closer). */
  distanceScore: number;
  /** Core visibility score across head/torso landmarks [0..1]. */
  visibility: number;
  /** Timestamp (ms) of the most recent CV observation updating this track. */
  lastUpdatedMs: number;
  /** Number of CV observations accumulated by this track. */
  ageFrames: number;
}

export type MatchSource =
  | 'apriltag'
  | 'auto_1v1'
  | 'cielab_iou'
  | 'iou_lock'
  | 'unidentified';

/**
 * TrackedPose enriched with multiplayer identity & team affiliation.
 */
export interface IdentifiedPose extends TrackedPose {
  /** Matched room player sessionId, or null when unidentified. */
  playerId: string | null;
  /** Matched player display name (or fallback label). */
  playerName: string;
  /** Matched player team ('none' | 'alpha' | 'omega'). */
  team: TeamId;
  /** True in TDM when matched player shares the local player's team. */
  isTeammate: boolean;
  /** Identity match confidence [0..1]. */
  confidence: number;
  /** Mechanism that established this identity assignment. */
  matchSource: MatchSource;
  /** Sampled CIELAB torso/leg clothing signature for this track, if available. */
  appearance: AppearanceSignature | null;
}

/**
 * Anatomical hitbox zone summary for HUD overlay or debugging.
 */
export interface HitZoneGeometry {
  zone: HitZone;
  visible: boolean;
  blockedByCover: boolean;
  minVisibility: number;
  minPresence: number;
  centerX: number;
  centerY: number;
  radius: number;
}

/**
 * Result of HitboxSystem.evaluateCrosshair().
 */
export interface HitEvaluation<TPose extends TrackedPose = TrackedPose> {
  hit: boolean;
  blockedByCover: boolean;
  pose: TPose | null;
  zone: HitZone | null;
  distanceScore: number;
  visibility: number;
  screenX: number;
  screenY: number;
  zoneCenterX: number;
  zoneCenterY: number;
}

export type EnemyWarningDirection = 'left' | 'right' | 'up' | 'down' | 'center';

/**
 * "KEEP THE PLAYER IN VIEW" warning output from HitboxSystem.getEnemyViewWarning().
 */
export interface EnemyViewWarning {
  show: boolean;
  direction: EnemyWarningDirection;
  reason: 'none' | 'out_of_view' | 'behind_cover';
  message: string;
  targetPlayerId?: string;
  targetName?: string;
  timeSinceSeenMs: number;
}

export type SensorPermissionState = 'granted' | 'denied' | 'unsupported' | 'prompt';

export interface SensorPermissionResult {
  orientation: SensorPermissionState;
  motion: SensorPermissionState;
}

/**
 * Frame-rate sensor output from MobileSensorRig.update().
 */
export interface SensorSample {
  /** Smoothed frame angular yaw delta in radians (+right / -left). */
  deltaYaw: number;
  /** Smoothed frame angular pitch delta in radians (+up / -down). */
  deltaPitch: number;
  /** Smoothed frame angular roll delta in radians. */
  deltaRoll: number;
  /** Relative heading in degrees from calibrateHeading(), wrapped to [-180, 180). */
  yawDeg: number;
  /** Pitch angle in degrees (+up / -down). */
  pitchDeg: number;
  /** Roll angle in degrees. */
  rollDeg: number;
  /** Continuous phase (radians) for procedural walking/stair-climb weapon bob. */
  walkBobPhase: number;
  /** Normalized movement speed intensity [0..1]. */
  stepSpeed: number;
  /** True while active walking/stair footsteps are detected. */
  isMoving: boolean;
  /** Total detected footsteps since start. */
  stepCount: number;
  /** Current landscape/portrait screen orientation angle (0, 90, 180, 270). */
  screenAngle: number;
  /** True once real mobile DeviceOrientation events have been received. */
  hasGyro: boolean;
  /** Sample timestamp in ms (performance.now()). */
  timestamp: number;
}

/**
 * Optional AprilTag detection input when Tag Mode is enabled.
 */
export interface AprilTagDetection {
  tagId: number;
  centerX: number;
  centerY: number;
  bbox?: NormalizedBox;
  confidence?: number;
}

/**
 * Minimal roster entry accepted by PlayerIdentifier.updateRoster().
 * Structurally compatible with PlayerStateDTO from @ar-laser-tag/shared.
 */
export interface RosterPlayer {
  sessionId: string;
  name: string;
  team: TeamId;
  appearance?: AppearanceSignature | null;
  lastYawDeg?: number;
  alive?: boolean;
  connected?: boolean;
}

/**
 * Maps a point from video-normalized [0..1] top-down coordinates into
 * viewport cover-fit [0..1] top-down screen coordinates.
 */
export function mapVideoToScreen(
  vx: number,
  vy: number,
  videoAspect: number,
  viewAspect: number,
): { x: number; y: number } {
  if (!Number.isFinite(videoAspect) || !Number.isFinite(viewAspect) || videoAspect <= 0 || viewAspect <= 0) {
    return { x: vx, y: vy };
  }
  if (viewAspect > videoAspect) {
    // Viewport is wider than camera feed: vertical top/bottom cropped symmetrically.
    const scaleY = videoAspect / viewAspect;
    return {
      x: vx,
      y: (vy - 0.5) / scaleY + 0.5,
    };
  }
  // Viewport is taller/narrower than camera feed: horizontal left/right cropped symmetrically.
  const scaleX = viewAspect / videoAspect;
  return {
    x: (vx - 0.5) / scaleX + 0.5,
    y: vy,
  };
}

/**
 * Inverse of mapVideoToScreen: maps viewport [0..1] coordinates into video [0..1] coordinates.
 */
export function mapScreenToVideo(
  sx: number,
  sy: number,
  videoAspect: number,
  viewAspect: number,
): { x: number; y: number } {
  if (!Number.isFinite(videoAspect) || !Number.isFinite(viewAspect) || videoAspect <= 0 || viewAspect <= 0) {
    return { x: sx, y: sy };
  }
  if (viewAspect > videoAspect) {
    const scaleY = videoAspect / viewAspect;
    return {
      x: sx,
      y: (sy - 0.5) * scaleY + 0.5,
    };
  }
  const scaleX = viewAspect / videoAspect;
  return {
    x: (sx - 0.5) * scaleX + 0.5,
    y: sy,
  };
}

/**
 * Intersection-over-Union for two normalized screen bounding boxes.
 */
export function computeBoxIoU(a: NormalizedBox, b: NormalizedBox): number {
  const interMinX = Math.max(a.minX, b.minX);
  const interMinY = Math.max(a.minY, b.minY);
  const interMaxX = Math.min(a.maxX, b.maxX);
  const interMaxY = Math.min(a.maxY, b.maxY);

  const interW = Math.max(0, interMaxX - interMinX);
  const interH = Math.max(0, interMaxY - interMinY);
  const interArea = interW * interH;
  if (interArea <= 0) return 0;

  const areaA = Math.max(0, a.maxX - a.minX) * Math.max(0, a.maxY - a.minY);
  const areaB = Math.max(0, b.maxX - b.minX) * Math.max(0, b.maxY - b.minY);
  const unionArea = areaA + areaB - interArea;
  return unionArea > 1e-6 ? interArea / unionArea : 0;
}

/**
 * Wraps an angle in degrees to [-180, 180).
 */
export function wrapAngleDeg(deg: number): number {
  let wrapped = ((deg + 180) % 360 + 360) % 360 - 180;
  if (wrapped === -180) wrapped = 180;
  return wrapped === 180 ? -180 : wrapped;
}

/**
 * Signed shortest angular difference (target - source) in degrees within [-180, 180].
 */
export function shortestAngleDiffDeg(targetDeg: number, sourceDeg: number): number {
  let diff = ((targetDeg - sourceDeg + 180) % 360 + 360) % 360 - 180;
  if (diff < -180) diff += 360;
  return diff;
}

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}
