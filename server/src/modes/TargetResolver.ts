import {
  isHitZone,
  type GameMode,
  type HitZone,
  type TeamId,
  type WeaponId,
} from '@ar-laser-tag/shared';

export interface ResolvablePlayer {
  sessionId: string;
  team: TeamId;
  alive: boolean;
  spawnShieldUntil: number;
  lastYawDeg: number;
  weaponId: WeaponId;
}

export type TargetRejectReason =
  | 'shooter_not_found'
  | 'target_not_found'
  | 'self_hit'
  | 'shooter_dead'
  | 'target_dead'
  | 'friendly_fire'
  | 'occluded_cover'
  | 'duplicate_shot'
  | 'spam_throttled'
  | 'invalid_zone';

export interface TargetValidationInput {
  shooter: ResolvablePlayer | undefined;
  target: ResolvablePlayer | undefined;
  zone: HitZone;
  mode: GameMode;
  friendlyFire: boolean;
  nowMs: number;
  shotSeq?: number;
  visibility?: number;
  confidence?: number;
  shooterYawDeg?: number;
}

export interface TargetValidationResult {
  valid: boolean;
  reason?: TargetRejectReason;
  /** Direction in degrees [-180, 180) relative to target's facing direction (0=front, 90=right, -90=left, 180=behind) */
  directionDeg: number;
  /** Absolute reciprocity difference in degrees [0, 180] (0=face-to-face, 180=shot from behind) */
  reciprocityDeg: number;
}

const SHOT_DEDUPE_TTL_MS = 3000;
const MIN_HIT_CLAIM_BURST_MS = 35;
/** Server-side minimum landmark visibility plausibility floor (client gates at 0.60). */
const MIN_PLAUSIBLE_VISIBILITY = 0.45;

/**
 * Normalizes any angle in degrees into the canonical signed interval (-180, 180].
 */
export function normalizeAngleDeg(deg: number): number {
  if (!Number.isFinite(deg)) {
    return 0;
  }
  const wrapped = ((((deg + 180) % 360) + 360) % 360) - 180;
  return wrapped === -180 ? 180 : wrapped;
}

/**
 * Computes directional damage indicator angle relative to the target's heading.
 * If shooter faces `shooterYawDeg`, the beam travels along `shooterYawDeg`,
 * meaning the hit arrives from `(shooterYawDeg + 180)` in world space.
 * Relative to `targetYawDeg`, 0 deg = front, +90 deg = right, -90 deg = left, 180 deg = behind.
 */
export function computeIncomingDirectionDeg(
  shooterYawDeg: number | undefined,
  targetYawDeg: number | undefined,
): { directionDeg: number; reciprocityDeg: number } {
  if (
    shooterYawDeg === undefined ||
    targetYawDeg === undefined ||
    !Number.isFinite(shooterYawDeg) ||
    !Number.isFinite(targetYawDeg)
  ) {
    return { directionDeg: 0, reciprocityDeg: 0 };
  }
  const incomingFromWorld = shooterYawDeg + 180;
  const directionDeg = normalizeAngleDeg(incomingFromWorld - targetYawDeg);
  const reciprocityDeg = Math.abs(directionDeg);
  return { directionDeg, reciprocityDeg };
}

/**
 * Server-side hit plausibility & anti-spam validator.
 * Adapted from MIT LukeTsengTW/threejs-multiplayer-fps AbuseProtection & SocketEventGuard patterns.
 */
export class TargetResolver {
  private readonly seenShots = new Map<string, number>();
  private readonly lastClaimByPair = new Map<string, number>();

  public validateHit(input: TargetValidationInput): TargetValidationResult {
    const { shooter, target, zone, mode, friendlyFire, nowMs, shotSeq, visibility } = input;

    if (!shooter) {
      return { valid: false, reason: 'shooter_not_found', directionDeg: 0, reciprocityDeg: 0 };
    }
    if (!target) {
      return { valid: false, reason: 'target_not_found', directionDeg: 0, reciprocityDeg: 0 };
    }
    if (!isHitZone(zone)) {
      return { valid: false, reason: 'invalid_zone', directionDeg: 0, reciprocityDeg: 0 };
    }

    const shooterYaw =
      input.shooterYawDeg !== undefined && Number.isFinite(input.shooterYawDeg)
        ? input.shooterYawDeg
        : shooter.lastYawDeg;
    const { directionDeg, reciprocityDeg } = computeIncomingDirectionDeg(
      shooterYaw,
      target.lastYawDeg,
    );

    if (shooter.sessionId === target.sessionId) {
      return { valid: false, reason: 'self_hit', directionDeg, reciprocityDeg };
    }
    if (!shooter.alive) {
      return { valid: false, reason: 'shooter_dead', directionDeg, reciprocityDeg };
    }
    if (!target.alive) {
      return { valid: false, reason: 'target_dead', directionDeg, reciprocityDeg };
    }

    // TDM friendly-fire check
    if (
      mode === 'tdm' &&
      !friendlyFire &&
      shooter.team !== 'none' &&
      shooter.team === target.team
    ) {
      return { valid: false, reason: 'friendly_fire', directionDeg, reciprocityDeg };
    }

    // Cover occlusion plausibility check (reject spoofed hits through desks/walls)
    if (visibility !== undefined && Number.isFinite(visibility) && visibility < MIN_PLAUSIBLE_VISIBILITY) {
      return { valid: false, reason: 'occluded_cover', directionDeg, reciprocityDeg };
    }

    this.pruneOldEntries(nowMs);

    // Double-hit guard via explicit shotSeq
    if (shotSeq !== undefined && Number.isFinite(shotSeq)) {
      const dedupeKey = `${shooter.sessionId}:${shotSeq}`;
      if (this.seenShots.has(dedupeKey)) {
        return { valid: false, reason: 'duplicate_shot', directionDeg, reciprocityDeg };
      }
      this.seenShots.set(dedupeKey, nowMs);
    }

    // Hard burst anti-spam guard per (shooter, target) pair
    const pairKey = `${shooter.sessionId}->${target.sessionId}`;
    const lastPairAt = this.lastClaimByPair.get(pairKey);
    if (lastPairAt !== undefined && nowMs - lastPairAt < MIN_HIT_CLAIM_BURST_MS) {
      return { valid: false, reason: 'spam_throttled', directionDeg, reciprocityDeg };
    }
    this.lastClaimByPair.set(pairKey, nowMs);

    return {
      valid: true,
      directionDeg,
      reciprocityDeg,
    };
  }

  public removePlayer(sessionId: string): void {
    const prefix = `${sessionId}:`;
    for (const key of this.seenShots.keys()) {
      if (key.startsWith(prefix)) {
        this.seenShots.delete(key);
      }
    }
    for (const key of this.lastClaimByPair.keys()) {
      if (key.startsWith(`${sessionId}->`) || key.endsWith(`->${sessionId}`)) {
        this.lastClaimByPair.delete(key);
      }
    }
  }

  public reset(): void {
    this.seenShots.clear();
    this.lastClaimByPair.clear();
  }

  private pruneOldEntries(nowMs: number): void {
    for (const [key, ts] of this.seenShots) {
      if (nowMs - ts > SHOT_DEDUPE_TTL_MS) {
        this.seenShots.delete(key);
      }
    }
    for (const [key, ts] of this.lastClaimByPair) {
      if (nowMs - ts > SHOT_DEDUPE_TTL_MS) {
        this.lastClaimByPair.delete(key);
      }
    }
  }
}
