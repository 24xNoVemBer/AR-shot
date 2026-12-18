export { CameraManager, type CameraManagerOptions } from './CameraManager';
export { MobileSensorRig, type MobileSensorRigOptions } from './MobileSensorRig';
export {
  CyanArEdgeEffect,
  createStandaloneArBackgroundMaterial,
  type CyanArEdgeEffectOptions,
  type StandaloneArBackgroundRig,
} from './CyanArEdgeEffect';
export {
  PoseTracker,
  computeDampedExtrapolationSec,
  samplePlayerAppearance,
  type PoseTrackerBackend,
  type PoseTrackerOptions,
} from './PoseTracker';
export {
  HitboxSystem,
  type HitboxPoint,
  type HitboxSystemOptions,
  type HitboxZoneGeometry,
} from './HitboxSystem';
export {
  PlayerIdentifier,
  computeLabDistance,
  findOutfitCollisions,
  labColorToCssHex,
  type OutfitCollision,
  type PlayerIdentifierOptions,
} from './PlayerIdentifier';
export {
  AprilTagTracker,
  TAG36H11_CODES,
  buildTag36h11Matrix,
  renderAprilTagBadgeCanvas,
  type AprilTagTrackerOptions,
  type AprilTagTrackerStatus,
} from './AprilTagTracker';

export {
  clamp,
  computeBoxIoU,
  mapScreenToVideo,
  mapVideoToScreen,
  shortestAngleDiffDeg,
  wrapAngleDeg,
  type AppearanceSignature,
  type AprilTagDetection,
  type CameraFacing,
  type CameraSource,
  type CameraStatus,
  type EnemyViewWarning,
  type EnemyWarningDirection,
  type GameMode,
  type HitEvaluation,
  type HitZone,
  type HitZoneGeometry,
  type IdentifiedPose,
  type LabColor,
  type MatchSource,
  type NormalizedBox,
  type PlayerStateDTO,
  type PoseLandmark,
  type RosterPlayer,
  type SensorPermissionResult,
  type SensorPermissionState,
  type SensorSample,
  type TeamId,
  type TrackedPose,
} from './types';
