/**
 * Pure-TS 240Hz sub-stepped damped spring solver for FPS weapon viewmodel motion.
 * Inspired by MIT drvitalaraujo/simbiose (motion.ts) & xilinnihao-afk/sandline-threejs-fps.
 * Zero Three.js coupling for deterministic frame-rate-independent mobile/desktop feel.
 */

export interface WeaponMotionInput {
  /** Frame angular yaw delta in radians (positive = turning left). */
  gyroDeltaYaw: number;
  /** Frame angular pitch delta in radians (positive = looking up). */
  gyroDeltaPitch: number;
  /** Frame angular roll delta in radians. */
  gyroDeltaRoll?: number;
  /** Accelerometer / walking phase in radians. */
  walkBobPhase: number;
  /** Normalized movement speed (0 = idle, 1 = brisk walk/stair climb). */
  stepSpeed: number;
  /** True when player is physically moving/stepping. */
  isMoving: boolean;
  /** Aim-down-sights state (tightens sway & centers sight). */
  isAds?: boolean;
  /** RAIL-X charge progress 0..1 for harmonic coil vibration. */
  chargeProgress?: number;
  /** Reload progress 0..1 when actively reloading, or 0 if not reloading. */
  reloadProgress?: number;
  /** Whether a reload is currently active. */
  isReloading?: boolean;
}

export interface WeaponMotionPose {
  posX: number;
  posY: number;
  posZ: number;
  rotX: number;
  rotY: number;
  rotZ: number;
}

const FIXED_SUBSTEP = 1 / 240;
const MAX_FRAME_DT = 0.05;
const DEFAULT_BASE_FOV = 62;
const DEFAULT_ADS_FOV = 48;

/** Frame-rate independent exponential smoothing (sandline pattern). */
export function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function smoothstep01(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

/** 1D second-order spring integrated with fixed 240Hz sub-steps. */
export class Spring {
  public value = 0;
  public velocity = 0;
  public target = 0;
  public stiffness: number;
  public damping: number;

  constructor(stiffness: number, damping: number, initial = 0) {
    this.stiffness = stiffness;
    this.damping = damping;
    this.value = initial;
    this.target = initial;
  }

  public impulse(deltaVelocity: number): void {
    this.velocity += deltaVelocity;
  }

  public snap(val: number): void {
    this.value = val;
    this.target = val;
    this.velocity = 0;
  }

  public step(dt: number): number {
    let remaining = Math.min(Math.max(dt, 0), MAX_FRAME_DT);
    while (remaining > 1e-6) {
      const h = remaining > FIXED_SUBSTEP ? FIXED_SUBSTEP : remaining;
      const force = (this.target - this.value) * this.stiffness;
      const drag = -this.velocity * this.damping;
      this.velocity += (force + drag) * h;
      this.value += this.velocity * h;
      remaining -= h;
    }
    return this.value;
  }
}

export class WeaponMotion {
  // Gyro / look inertia springs
  private readonly swayX = new Spring(175, 19);
  private readonly swayY = new Spring(175, 19);
  private readonly swayRoll = new Spring(150, 17);
  private readonly swayYaw = new Spring(170, 18);
  private readonly swayPitch = new Spring(170, 18);

  // Recoil springs (snappy kickback + crisp recovery)
  private readonly recoilZ = new Spring(320, 24);
  private readonly recoilPitch = new Spring(280, 22);
  private readonly recoilRoll = new Spring(240, 20);
  private readonly recoilYaw = new Spring(240, 20);

  // Weapon switch drop/raise spring (0 = raised, 1 = lowered out of view)
  private readonly equipDrop = new Spring(160, 18, 0.85);

  // Reload cant springs
  private readonly reloadTilt = new Spring(125, 16);
  private readonly reloadDrop = new Spring(135, 17);

  // Per-weapon centered ADS target offsets (updated by WeaponViewmodel.setWeapon)
  private adsTargetX = -0.19;
  private adsTargetY = 0.068;
  private adsTargetZ = 0.078;

  // Smooth state accumulators
  private adsBlend = 0;
  private idleTime = 0;
  private smoothStepSpeed = 0;
  private lastReloadEjectPulse = false;
  private lastReloadMagPulse = false;
  private lastReloadChamberPulse = false;

  public reset(): void {
    this.swayX.snap(0);
    this.swayY.snap(0);
    this.swayRoll.snap(0);
    this.swayYaw.snap(0);
    this.swayPitch.snap(0);
    this.recoilZ.snap(0);
    this.recoilPitch.snap(0);
    this.recoilRoll.snap(0);
    this.recoilYaw.snap(0);
    this.equipDrop.snap(0.7);
    this.equipDrop.target = 0;
    this.reloadTilt.snap(0);
    this.reloadDrop.snap(0);
    this.adsBlend = 0;
    this.smoothStepSpeed = 0;
    this.lastReloadEjectPulse = false;
    this.lastReloadMagPulse = false;
    this.lastReloadChamberPulse = false;
  }

  /**
   * Configures the exact translation delta (relative to hipOffset) that brings the active
   * weapon's sight rail dead-center along the camera aim axis during ADS.
   */
  public setAdsTarget(offsetX: number, offsetY: number, offsetZ: number): void {
    this.adsTargetX = offsetX;
    this.adsTargetY = offsetY;
    this.adsTargetZ = offsetZ;
  }

  /** Trigger weapon kickback impulse scaled by weapon recoilKick stat. */
  public triggerRecoil(recoilKick = 1.0): void {
    const adsScale = 1 - this.adsBlend * 0.52;
    const kick = clamp(recoilKick, 0.25, 3.0) * adsScale;
    const sideDir = Math.random() < 0.5 ? -1 : 1;

    this.recoilZ.impulse(1.12 * kick);
    this.recoilPitch.impulse(2.05 * kick);
    this.recoilRoll.impulse(sideDir * (0.62 + Math.random() * 0.5) * kick);
    this.recoilYaw.impulse((Math.random() - 0.5) * 0.85 * kick);
  }

  /** Trigger weapon switch lower -> raise animation. */
  public triggerWeaponSwitch(): void {
    this.equipDrop.snap(1.0);
    this.equipDrop.velocity = -0.6;
    this.equipDrop.target = 0;
    this.recoilRoll.impulse(-1.4);
  }

  /** Small tactile tap when dry-firing an empty magazine. */
  public triggerDryFire(): void {
    this.recoilZ.impulse(0.22);
    this.recoilRoll.impulse(0.35);
  }

  /** Small upward pump impulse during reload beats (mag eject / mag insert / bolt charge). */
  public triggerReloadBeat(strength = 1.0): void {
    this.recoilPitch.impulse(0.75 * strength);
    this.reloadDrop.impulse(-0.65 * strength);
  }

  public update(dt: number, input: WeaponMotionInput): WeaponMotionPose {
    const safeDt = clamp(dt, 0.0005, MAX_FRAME_DT);
    this.idleTime += safeDt;

    const isReloading = Boolean(input.isReloading);
    const wantAds = Boolean(input.isAds) && !isReloading;

    // Smooth ADS factor (snappy raise, silky settle)
    this.adsBlend = damp(this.adsBlend, wantAds ? 1 : 0, wantAds ? 16 : 14, safeDt);
    const adsEase = smoothstep01(this.adsBlend);
    const swayScale = 1 - adsEase * 0.78;

    // 1. Inertial Gyro / Look Sway
    const yawRate = clamp(input.gyroDeltaYaw / Math.max(safeDt, 0.008), -7, 7);
    const pitchRate = clamp(input.gyroDeltaPitch / Math.max(safeDt, 0.008), -7, 7);
    const rollRate = clamp((input.gyroDeltaRoll ?? 0) / Math.max(safeDt, 0.008), -6, 6);

    this.swayX.target = clamp(-yawRate * 0.011, -0.055, 0.055) * swayScale;
    this.swayY.target = clamp(-pitchRate * 0.009, -0.045, 0.045) * swayScale;
    this.swayRoll.target = clamp(yawRate * 0.032 - rollRate * 0.02, -0.16, 0.16) * swayScale;
    this.swayYaw.target = clamp(-yawRate * 0.022, -0.11, 0.11) * swayScale;
    this.swayPitch.target = clamp(-pitchRate * 0.02, -0.1, 0.1) * swayScale;

    const sx = this.swayX.step(safeDt);
    const sy = this.swayY.step(safeDt);
    const sRoll = this.swayRoll.step(safeDt);
    const sYaw = this.swayYaw.step(safeDt);
    const sPitch = this.swayPitch.step(safeDt);

    // 2. Walking / Stair-Climb Bob + Subtle Idle Breathing
    const targetSpeed = input.isMoving ? clamp(input.stepSpeed, 0, 1.5) : 0;
    this.smoothStepSpeed = damp(this.smoothStepSpeed, targetSpeed, 10, safeDt);
    const bobScale = swayScale * this.smoothStepSpeed;
    const phase = input.walkBobPhase;

    // Figure-8 locomotion bob (horizontal half-frequency, vertical double-frequency stair drop)
    const walkX = Math.cos(phase) * 0.013 * bobScale;
    const walkY = Math.abs(Math.sin(phase)) * -0.015 * bobScale;
    const walkRoll = Math.sin(phase) * 0.026 * bobScale;
    const walkPitch = Math.cos(phase * 2) * 0.011 * bobScale;

    // Gentle breathing when steady
    const breathAmp = (1 - adsEase * 0.8) * 0.003;
    const breathY = Math.sin(this.idleTime * 1.9) * breathAmp;
    const breathX = Math.cos(this.idleTime * 0.95) * breathAmp * 0.55;
    const breathRoll = Math.sin(this.idleTime * 0.95) * 0.004 * (1 - adsEase * 0.75);

    // 3. Recoil kickback
    this.recoilZ.target = 0;
    this.recoilPitch.target = 0;
    this.recoilRoll.target = 0;
    this.recoilYaw.target = 0;

    const rZ = clamp(this.recoilZ.step(safeDt), -0.03, 0.14);
    const rPitch = clamp(this.recoilPitch.step(safeDt), -0.08, 0.28);
    const rRoll = clamp(this.recoilRoll.step(safeDt), -0.22, 0.22);
    const rYaw = clamp(this.recoilYaw.step(safeDt), -0.12, 0.12);

    // 4. Equip / Weapon Switch Drop
    const drop = clamp(this.equipDrop.step(safeDt), 0, 1.2);
    const equipY = -drop * 0.27;
    const equipZ = drop * 0.08;
    const equipPitch = -drop * 0.48;
    const equipRoll = drop * 0.22;

    // 5. Reload Tilt Choreography (synced with magazine eject -> fresh cell snap -> lock)
    const rp = clamp(input.reloadProgress ?? 0, 0, 1);
    if (isReloading) {
      // Envelope peaks while mag well is open and settles crisply near 1.0
      const env = Math.sin(rp * Math.PI);
      this.reloadTilt.target = 0.54 * env + 0.12 * (1 - rp);
      this.reloadDrop.target = 0.072 * env + 0.014 * (1 - rp);

      if (!this.lastReloadEjectPulse && rp >= 0.22) {
        this.lastReloadEjectPulse = true;
        this.triggerReloadBeat(-0.45);
      }
      if (!this.lastReloadMagPulse && rp >= 0.72) {
        this.lastReloadMagPulse = true;
        this.triggerReloadBeat(0.95);
      }
      if (!this.lastReloadChamberPulse && rp >= 0.86) {
        this.lastReloadChamberPulse = true;
        this.triggerReloadBeat(0.6);
      }
    } else {
      this.reloadTilt.target = 0;
      this.reloadDrop.target = 0;
      this.lastReloadEjectPulse = false;
      this.lastReloadMagPulse = false;
      this.lastReloadChamberPulse = false;
    }

    const relTilt = this.reloadTilt.step(safeDt);
    const relDrop = this.reloadDrop.step(safeDt);

    // 6. RAIL-X Charge Harmonic Vibration
    const charge = clamp(input.chargeProgress ?? 0, 0, 1);
    const chargeVib = charge > 0.05 ? charge * charge * 0.0022 : 0;
    const vibX = chargeVib * Math.sin(this.idleTime * 95);
    const vibY = chargeVib * Math.cos(this.idleTime * 112);

    // 7. Centered ADS sight alignment (brings weapon directly onto X=0 sightline with subtle transit cant)
    const adsOffsetX = this.adsTargetX * adsEase;
    const adsOffsetY = this.adsTargetY * adsEase;
    const adsOffsetZ = this.adsTargetZ * adsEase;
    const adsTransitRoll = -Math.sin(adsEase * Math.PI) * 0.055;

    return {
      posX: sx + walkX + breathX + adsOffsetX + vibX,
      posY: sy + walkY + breathY + equipY - relDrop + adsOffsetY + vibY,
      posZ: rZ + equipZ + adsOffsetZ,
      rotX: sPitch + rPitch + walkPitch + equipPitch - relTilt * 0.32,
      rotY: sYaw + rYaw + relTilt * 0.14,
      rotZ: sRoll + rRoll + walkRoll + breathRoll + equipRoll + relTilt + adsTransitRoll,
    };
  }

  public getAdsBlend(): number {
    return this.adsBlend;
  }

  /**
   * Returns smoothly interpolated camera FOV for ADS zoom (`62 -> 48` by default).
   */
  public getAdsFov(baseFov = DEFAULT_BASE_FOV): number {
    const t = smoothstep01(this.adsBlend);
    const targetFov = baseFov * (DEFAULT_ADS_FOV / DEFAULT_BASE_FOV);
    return baseFov + (targetFov - baseFov) * t;
  }
}
