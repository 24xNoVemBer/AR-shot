import * as THREE from 'three';
import {
  clamp,
  wrapAngleDeg,
  type SensorPermissionResult,
  type SensorPermissionState,
  type SensorSample,
} from './types';

interface IOSDeviceEventConstructor {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

export interface MobileSensorRigOptions {
  /** Angular delta smoothing rate (higher = snappier, lower = smoother). Default 18. */
  smoothRate?: number;
  /** Desktop mouse drag look sensitivity in radians per pixel. Default 0.0032. */
  desktopSensitivity?: number;
  /** Minimum ms between detected footsteps. Default 280. */
  stepCooldownMs?: number;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const Q_SCREEN_ADJUST = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // -PI/2 around X

/**
 * Mobile IMU & Desktop Fallback Sensor Rig.
 *
 * - iOS 13+ compliant `requestPermissions()` for DeviceOrientationEvent & DeviceMotionEvent
 *   (must be called from a user click/touch gesture).
 * - Corrects landscape screen-orientation angle via `screen.orientation?.angle ?? window.orientation ?? 0`
 *   using Three.js quaternion composition (avoiding gimbal lock and deprecated-API drift).
 * - Outputs smoothed angular velocity (`deltaYaw`, `deltaPitch`, `deltaRoll`), zeroable relative
 *   `yawDeg`, and an adaptive accelerometer peak step-counter (`walkBobPhase`, `stepSpeed`, `isMoving`)
 *   for realistic stair-climb weapon bob.
 * - Accepts desktop mouse/keyboard deltas via `injectDesktopLookDelta(dx, dy)` and `injectDesktopMove()`.
 */
export class MobileSensorRig {
  private readonly smoothRate: number;
  private readonly desktopSensitivity: number;
  private readonly stepCooldownMs: number;

  private isListening = false;
  private hasGyro = false;
  private screenAngle = 0;

  // Raw orientation state
  private hasInitialOrientation = false;
  private rawYawRad = 0;
  private rawPitchRad = 0;
  private rawRollRad = 0;
  private prevRawYawRad = 0;
  private prevRawPitchRad = 0;
  private prevRawRollRad = 0;
  private yawZeroOffsetDeg = 0;

  // Accumulated unread deltas between render frames
  private pendingDeltaYaw = 0;
  private pendingDeltaPitch = 0;
  private pendingDeltaRoll = 0;

  // Smoothed per-frame outputs
  private smoothedDeltaYaw = 0;
  private smoothedDeltaPitch = 0;
  private smoothedDeltaRoll = 0;

  // Desktop fallback absolute look angles (used when no mobile gyro is present)
  private desktopYawDeg = 0;
  private desktopPitchDeg = 0;
  private desktopRollDeg = 0;
  private desktopMoving = false;
  private desktopMoveSpeed = 0;

  // Adaptive accelerometer peak step-counter (inspired by MIT sensor-zoo AdaptiveStepCounter)
  private gravityEma = 9.81;
  private filteredDynAccel = 0;
  private prevFilteredDynAccel = 0;
  private prevPrevFilteredDynAccel = 0;
  private readonly accelWindow: number[] = [];
  private readonly accelWindowSize = 40;
  private lastStepMs = 0;
  private stepIntervalsMs: number[] = [];
  private stepCount = 0;
  private walkBobPhase = 0;
  private stepSpeed = 0;
  private isMoving = false;

  // Scratch math objects (zero per-frame GC allocation)
  private readonly scratchEuler = new THREE.Euler();
  private readonly scratchQuat = new THREE.Quaternion();
  private readonly scratchOrientQuat = new THREE.Quaternion();
  private readonly scratchOutEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  private lastSample: SensorSample;

  private readonly handleDeviceOrientationBound: (ev: DeviceOrientationEvent) => void;
  private readonly handleDeviceMotionBound: (ev: DeviceMotionEvent) => void;
  private readonly handleOrientationChangeBound: () => void;

  constructor(options: MobileSensorRigOptions = {}) {
    this.smoothRate = options.smoothRate ?? 18;
    this.desktopSensitivity = options.desktopSensitivity ?? 0.0032;
    this.stepCooldownMs = options.stepCooldownMs ?? 280;

    this.screenAngle = this.readScreenOrientationAngle();
    this.lastSample = {
      deltaYaw: 0,
      deltaPitch: 0,
      deltaRoll: 0,
      yawDeg: 0,
      pitchDeg: 0,
      rollDeg: 0,
      walkBobPhase: 0,
      stepSpeed: 0,
      isMoving: false,
      stepCount: 0,
      screenAngle: this.screenAngle,
      hasGyro: false,
      timestamp: typeof performance !== 'undefined' ? performance.now() : 0,
    };

    this.handleDeviceOrientationBound = (ev) => this.onDeviceOrientation(ev);
    this.handleDeviceMotionBound = (ev) => this.onDeviceMotion(ev);
    this.handleOrientationChangeBound = () => {
      this.screenAngle = this.readScreenOrientationAngle();
      // Reset delta baseline on screen flip so a 180deg orientation snap doesn't spike weapon sway
      this.hasInitialOrientation = false;
    };
  }

  /**
   * Requests iOS 13+ motion & orientation permissions. Must be called inside a user gesture
   * (click / touchend handler). Automatically starts listening once permissions are resolved.
   */
  async requestPermissions(): Promise<SensorPermissionResult> {
    let orientation: SensorPermissionState = 'unsupported';
    let motion: SensorPermissionState = 'unsupported';

    if (typeof window !== 'undefined') {
      const OrientationCtor = (
        window as unknown as { DeviceOrientationEvent?: IOSDeviceEventConstructor }
      ).DeviceOrientationEvent;

      if (OrientationCtor) {
        if (typeof OrientationCtor.requestPermission === 'function') {
          try {
            const res = await OrientationCtor.requestPermission();
            orientation = res === 'granted' ? 'granted' : 'denied';
          } catch {
            orientation = 'denied';
          }
        } else {
          orientation = 'granted';
        }
      }

      const MotionCtor = (
        window as unknown as { DeviceMotionEvent?: IOSDeviceEventConstructor }
      ).DeviceMotionEvent;

      if (MotionCtor) {
        if (typeof MotionCtor.requestPermission === 'function') {
          try {
            const res = await MotionCtor.requestPermission();
            motion = res === 'granted' ? 'granted' : 'denied';
          } catch {
            motion = 'denied';
          }
        } else {
          motion = 'granted';
        }
      }
    }

    this.start();
    return { orientation, motion };
  }

  /**
   * Attaches browser orientation, motion, and screen-orientation listeners.
   */
  start(): void {
    if (this.isListening || typeof window === 'undefined') return;
    this.isListening = true;
    this.screenAngle = this.readScreenOrientationAngle();

    window.addEventListener('deviceorientation', this.handleDeviceOrientationBound, { passive: true });
    window.addEventListener('devicemotion', this.handleDeviceMotionBound, { passive: true });
    window.addEventListener('orientationchange', this.handleOrientationChangeBound, { passive: true });
    window.screen?.orientation?.addEventListener?.('change', this.handleOrientationChangeBound);
  }

  /**
   * Detaches sensor listeners.
   */
  stop(): void {
    if (!this.isListening || typeof window === 'undefined') return;
    this.isListening = false;

    window.removeEventListener('deviceorientation', this.handleDeviceOrientationBound);
    window.removeEventListener('devicemotion', this.handleDeviceMotionBound);
    window.removeEventListener('orientationchange', this.handleOrientationChangeBound);
    window.screen?.orientation?.removeEventListener?.('change', this.handleOrientationChangeBound);
  }

  /**
   * Zeroes the relative `yawDeg` heading to the player's current physical facing direction.
   * Call at lobby ready-up / match start for gyro heading reciprocity.
   */
  calibrateHeading(): void {
    if (this.hasGyro) {
      this.yawZeroOffsetDeg = this.rawYawRad * RAD2DEG;
    } else {
      this.yawZeroOffsetDeg = this.desktopYawDeg;
    }
  }

  /**
   * Desktop mouse/touch-drag look fallback.
   * Positive `dx` turns right (+yaw), positive `dy` looks down (-pitch).
   */
  injectDesktopLookDelta(dx: number, dy: number): void {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    const dYaw = dx * this.desktopSensitivity;
    const dPitch = -dy * this.desktopSensitivity;
    const dRoll = clamp(-dYaw * 0.28, -0.06, 0.06);

    this.pendingDeltaYaw += dYaw;
    this.pendingDeltaPitch += dPitch;
    this.pendingDeltaRoll += dRoll;

    this.desktopYawDeg = wrapAngleDeg(this.desktopYawDeg + dYaw * RAD2DEG);
    this.desktopPitchDeg = clamp(this.desktopPitchDeg + dPitch * RAD2DEG, -75, 75);
    this.desktopRollDeg = clamp(dRoll * RAD2DEG * 2.5, -12, 12);
  }

  /**
   * Optional desktop keyboard movement helper to drive walking bob during PC testing.
   */
  injectDesktopMove(moving: boolean, speed = 0.75): void {
    this.desktopMoving = moving;
    this.desktopMoveSpeed = moving ? clamp(speed, 0, 1) : 0;
  }

  /**
   * Advances smoothing, angular delta decay, and walk-bob phase once per render frame.
   */
  update(dtSec: number): SensorSample {
    const dt = clamp(Number.isFinite(dtSec) ? dtSec : 1 / 60, 1 / 240, 0.1);
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

    // Consume pending deltas collected since last frame
    const rawDYaw = clamp(this.pendingDeltaYaw, -0.6, 0.6);
    const rawDPitch = clamp(this.pendingDeltaPitch, -0.6, 0.6);
    const rawDRoll = clamp(this.pendingDeltaRoll, -0.6, 0.6);
    this.pendingDeltaYaw = 0;
    this.pendingDeltaPitch = 0;
    this.pendingDeltaRoll = 0;

    // Exponential smoothing for responsive, jitter-free angular velocity
    const alpha = 1 - Math.exp(-dt * this.smoothRate);
    this.smoothedDeltaYaw += (rawDYaw - this.smoothedDeltaYaw) * alpha;
    this.smoothedDeltaPitch += (rawDPitch - this.smoothedDeltaPitch) * alpha;
    this.smoothedDeltaRoll += (rawDRoll - this.smoothedDeltaRoll) * alpha;

    // Step cadence & stair-climb walk bob update
    const sinceLastStepMs = nowMs - this.lastStepMs;
    const imuMoving = this.lastStepMs > 0 && sinceLastStepMs < 850;
    this.isMoving = imuMoving || this.desktopMoving;

    let targetSpeed = 0;
    let cadenceHz = 0;
    if (imuMoving) {
      const avgIntervalMs =
        this.stepIntervalsMs.length > 0
          ? this.stepIntervalsMs.reduce((acc, v) => acc + v, 0) / this.stepIntervalsMs.length
          : 540;
      cadenceHz = clamp(1000 / Math.max(avgIntervalMs, 260), 1.0, 3.2);
      // Scale 1.0..2.8 steps/sec into [0.35..1.0]
      targetSpeed = clamp((cadenceHz - 0.7) / 2.1, 0.3, 1.0);
    } else if (this.desktopMoving) {
      targetSpeed = this.desktopMoveSpeed;
      cadenceHz = 1.85 * Math.max(0.4, targetSpeed);
    }

    const speedAlpha = 1 - Math.exp(-dt * (this.isMoving ? 10 : 5));
    this.stepSpeed += (targetSpeed - this.stepSpeed) * speedAlpha;
    if (this.stepSpeed < 0.01) {
      this.stepSpeed = 0;
    }

    if (this.stepSpeed > 0.01) {
      // One full bob sine cycle per two steps (left + right foot) -> PI rad per step
      const effectiveCadence = cadenceHz > 0 ? cadenceHz : 1.6;
      this.walkBobPhase = (this.walkBobPhase + dt * effectiveCadence * Math.PI) % (Math.PI * 2);
    }

    const yawDeg = this.hasGyro
      ? wrapAngleDeg(this.rawYawRad * RAD2DEG - this.yawZeroOffsetDeg)
      : wrapAngleDeg(this.desktopYawDeg - this.yawZeroOffsetDeg);
    const pitchDeg = this.hasGyro ? this.rawPitchRad * RAD2DEG : this.desktopPitchDeg;
    const rollDeg = this.hasGyro ? this.rawRollRad * RAD2DEG : this.desktopRollDeg;

    this.lastSample = {
      deltaYaw: this.smoothedDeltaYaw,
      deltaPitch: this.smoothedDeltaPitch,
      deltaRoll: this.smoothedDeltaRoll,
      yawDeg,
      pitchDeg,
      rollDeg,
      walkBobPhase: this.walkBobPhase,
      stepSpeed: this.stepSpeed,
      isMoving: this.isMoving,
      stepCount: this.stepCount,
      screenAngle: this.screenAngle,
      hasGyro: this.hasGyro,
      timestamp: nowMs,
    };

    return this.lastSample;
  }

  getSample(): SensorSample {
    return this.lastSample;
  }

  private readScreenOrientationAngle(): number {
    if (typeof window === 'undefined') return 0;
    const modernAngle = window.screen?.orientation?.angle;
    if (typeof modernAngle === 'number' && Number.isFinite(modernAngle)) {
      return ((modernAngle % 360) + 360) % 360;
    }
    const legacyAngle = (window as unknown as { orientation?: number }).orientation;
    if (typeof legacyAngle === 'number' && Number.isFinite(legacyAngle)) {
      return ((legacyAngle % 360) + 360) % 360;
    }
    return 0;
  }

  private onDeviceOrientation(ev: DeviceOrientationEvent): void {
    if (ev.alpha === null || ev.beta === null || ev.gamma === null) return;
    if (!Number.isFinite(ev.alpha) || !Number.isFinite(ev.beta) || !Number.isFinite(ev.gamma)) {
      return;
    }

    this.screenAngle = this.readScreenOrientationAngle();

    // Standard W3C DeviceOrientation -> Three.js camera quaternion
    // (patched from pmndrs/three-stdlib DeviceOrientationControls with screen.orientation.angle)
    const alpha = ev.alpha * DEG2RAD; // Z
    const beta = ev.beta * DEG2RAD; // X'
    const gamma = ev.gamma * DEG2RAD; // Y''
    const orient = this.screenAngle * DEG2RAD;

    this.scratchEuler.set(beta, alpha, -gamma, 'YXZ');
    this.scratchQuat.setFromEuler(this.scratchEuler);
    this.scratchQuat.multiply(Q_SCREEN_ADJUST); // camera looks out back of phone
    this.scratchOrientQuat.setFromAxisAngle(Z_AXIS, -orient);
    this.scratchQuat.multiply(this.scratchOrientQuat);

    // Extract YXZ camera orientation angles: y = yaw, x = pitch, z = roll
    this.scratchOutEuler.setFromQuaternion(this.scratchQuat, 'YXZ');

    // Convert so turning right = positive yaw, tilting up = positive pitch
    const yawRad = -this.scratchOutEuler.y;
    const pitchRad = this.scratchOutEuler.x;
    const rollRad = this.scratchOutEuler.z;

    if (!this.hasGyro) {
      this.hasGyro = true;
      this.yawZeroOffsetDeg = yawRad * RAD2DEG;
    }

    if (!this.hasInitialOrientation) {
      this.hasInitialOrientation = true;
      this.rawYawRad = yawRad;
      this.rawPitchRad = pitchRad;
      this.rawRollRad = rollRad;
      this.prevRawYawRad = yawRad;
      this.prevRawPitchRad = pitchRad;
      this.prevRawRollRad = rollRad;
      return;
    }

    const dYaw = shortestAngleDiffRad(yawRad, this.prevRawYawRad);
    const dPitch = shortestAngleDiffRad(pitchRad, this.prevRawPitchRad);
    const dRoll = shortestAngleDiffRad(rollRad, this.prevRawRollRad);

    this.prevRawYawRad = yawRad;
    this.prevRawPitchRad = pitchRad;
    this.prevRawRollRad = rollRad;
    this.rawYawRad = yawRad;
    this.rawPitchRad = pitchRad;
    this.rawRollRad = rollRad;

    // Ignore absurd spikes (> 35 deg in one sensor tick) from magnetometer resets
    if (Math.abs(dYaw) < 0.6 && Math.abs(dPitch) < 0.6 && Math.abs(dRoll) < 0.6) {
      this.pendingDeltaYaw += dYaw;
      this.pendingDeltaPitch += dPitch;
      this.pendingDeltaRoll += dRoll;
    }
  }

  private onDeviceMotion(ev: DeviceMotionEvent): void {
    const accel = ev.accelerationIncludingGravity ?? ev.acceleration;
    if (!accel) return;
    const ax = accel.x ?? 0;
    const ay = accel.y ?? 0;
    const az = accel.z ?? 0;
    if (!Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(az)) return;

    const mag = Math.sqrt(ax * ax + ay * ay + az * az);

    // High-pass remove gravity component via slow EMA
    this.gravityEma = this.gravityEma * 0.92 + mag * 0.08;
    const dynAccel = mag - this.gravityEma;

    // Short low-pass smooth to suppress hand-tremor high-frequency noise
    const smoothed = this.filteredDynAccel * 0.65 + dynAccel * 0.35;

    // Update rolling adaptive statistics window
    this.accelWindow.push(smoothed);
    if (this.accelWindow.length > this.accelWindowSize) {
      this.accelWindow.shift();
    }

    // Peak detection on previous sample: prev > prevPrev && prev > current
    const candidate = this.filteredDynAccel;
    const isLocalPeak = candidate > this.prevFilteredDynAccel && candidate >= smoothed;

    if (isLocalPeak && this.accelWindow.length >= 12) {
      let sum = 0;
      for (let i = 0; i < this.accelWindow.length; i++) {
        sum += this.accelWindow[i];
      }
      const mean = sum / this.accelWindow.length;

      let varSum = 0;
      for (let i = 0; i < this.accelWindow.length; i++) {
        const diff = this.accelWindow[i] - mean;
        varSum += diff * diff;
      }
      const std = Math.sqrt(varSum / this.accelWindow.length);
      const adaptiveThreshold = clamp(mean + 1.15 * std, 0.72, 2.6);

      const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (candidate > adaptiveThreshold && nowMs - this.lastStepMs >= this.stepCooldownMs) {
        if (this.lastStepMs > 0) {
          const interval = nowMs - this.lastStepMs;
          if (interval < 1200) {
            this.stepIntervalsMs.push(interval);
            if (this.stepIntervalsMs.length > 5) {
              this.stepIntervalsMs.shift();
            }
          } else {
            this.stepIntervalsMs = [];
          }
        }
        this.lastStepMs = nowMs;
        this.stepCount += 1;
      }
    }

    this.prevPrevFilteredDynAccel = this.prevFilteredDynAccel;
    this.prevFilteredDynAccel = this.filteredDynAccel;
    this.filteredDynAccel = smoothed;
    void this.prevPrevFilteredDynAccel;
  }

  dispose(): void {
    this.stop();
  }
}

function shortestAngleDiffRad(target: number, source: number): number {
  let diff = (target - source + Math.PI) % (Math.PI * 2);
  if (diff < 0) diff += Math.PI * 2;
  return diff - Math.PI;
}
