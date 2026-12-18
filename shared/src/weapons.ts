export type WeaponId = 'gepard' | 'vortex' | 'railx';
export type SkinId = 'nightwatch' | 'crimson' | 'arcade';
export type HitZone = 'head' | 'torso' | 'limb';
export type FireMode = 'auto' | 'overheat' | 'charge';

export const MAX_HP = 100;
export const MAX_SHIELD = 50;
export const SHIELD_REGEN_DELAY_MS = 5000;
export const SHIELD_REGEN_PER_SEC = 18;
export const RESPAWN_DELAY_MS = 5000;
export const SPAWN_SHIELD_MS = 2500;
export const SONAR_COOLDOWN_MS = 10000;
export const SONAR_DURATION_MS = 2500;
export const FFA_KILL_LIMIT = 10;
export const TDM_KILL_LIMIT = 20;
export const MATCH_DURATION_SEC = 240;

export const MAX_PLAYERS = 6;
export const COUNTDOWN_DURATION_SEC = 3;
export const ROOM_CODE_LENGTH = 4;
export const SERVER_TICK_RATE_HZ = 10;
export const RECONNECT_GRACE_SEC = 15;

export interface WeaponSpec {
  id: WeaponId;
  name: string;
  subtitle: string;
  fireMode: FireMode;
  rpm: number;
  magSize: number;
  reloadMs: number;
  overheatPerShot: number;
  coolPerSec: number;
  chargeMs: number;
  damage: Record<HitZone, number>;
  spreadDeg: number;
  recoilKick: number;
  modelPath: string;
  arcadeModelPath: string;
  crosshairSvg: string;
  fireSfx: string[];
  chargeSfx?: string;
  colorHex: string;
}

export interface SkinSpec {
  id: SkinId;
  name: string;
  primaryHex: string;
  accentHex: string;
  arcade: boolean;
}

export const WEAPON_IDS: readonly WeaponId[] = ['gepard', 'vortex', 'railx'] as const;
export const SKIN_IDS: readonly SkinId[] = ['nightwatch', 'crimson', 'arcade'] as const;

export const DEFAULT_WEAPON_ID: WeaponId = 'gepard';
export const DEFAULT_SKIN_ID: SkinId = 'nightwatch';

export const WEAPONS: Record<WeaponId, WeaponSpec> = {
  gepard: {
    id: 'gepard',
    name: 'GEPARD',
    subtitle: 'Tactical Assault Rifle',
    fireMode: 'auto',
    rpm: 540,
    magSize: 26,
    reloadMs: 1600,
    overheatPerShot: 0,
    coolPerSec: 0,
    chargeMs: 0,
    damage: {
      head: 130,
      torso: 45,
      limb: 19,
    },
    spreadDeg: 1.4,
    recoilKick: 0.045,
    modelPath: '/assets/models/weapons/quaternius-scifi/AR_4.glb',
    arcadeModelPath: '/assets/models/weapons/kenney-blaster-kit/blaster-d.glb',
    crosshairSvg: '/assets/ui/crosshairs/svg/gepard-reticle.svg',
    fireSfx: [
      '/assets/audio/weapons/gepard-fire-01.ogg',
      '/assets/audio/weapons/gepard-fire-02.ogg',
      '/assets/audio/weapons/gepard-fire-03.ogg',
    ],
    colorHex: '#00f0ff',
  },
  vortex: {
    id: 'vortex',
    name: 'VORTEX',
    subtitle: 'Rapid Pulse SMG',
    fireMode: 'overheat',
    rpm: 820,
    magSize: 0,
    reloadMs: 0,
    overheatPerShot: 0.055,
    coolPerSec: 0.42,
    chargeMs: 0,
    damage: {
      head: 75,
      torso: 28,
      limb: 14,
    },
    spreadDeg: 2.6,
    recoilKick: 0.028,
    modelPath: '/assets/models/weapons/quaternius-scifi/SMG_1.glb',
    arcadeModelPath: '/assets/models/weapons/kenney-blaster-kit/blaster-r.glb',
    crosshairSvg: '/assets/ui/crosshairs/svg/vortex-reticle.svg',
    fireSfx: [
      '/assets/audio/weapons/vortex-fire-01.ogg',
      '/assets/audio/weapons/vortex-fire-02.ogg',
      '/assets/audio/weapons/vortex-fire-03.ogg',
    ],
    colorHex: '#38bdf8',
  },
  railx: {
    id: 'railx',
    name: 'RAIL-X',
    subtitle: 'Charged Rail Sniper',
    fireMode: 'charge',
    rpm: 75,
    magSize: 6,
    reloadMs: 2000,
    overheatPerShot: 0,
    coolPerSec: 0,
    chargeMs: 420,
    damage: {
      head: 155,
      torso: 91,
      limb: 40,
    },
    spreadDeg: 0.25,
    recoilKick: 0.11,
    modelPath: '/assets/models/weapons/quaternius-scifi/Sniper_3.glb',
    arcadeModelPath: '/assets/models/weapons/kenney-blaster-kit/blaster-e.glb',
    crosshairSvg: '/assets/ui/crosshairs/svg/railx-reticle.svg',
    fireSfx: [
      '/assets/audio/weapons/railx-fire-01.ogg',
      '/assets/audio/weapons/railx-fire-02.ogg',
    ],
    chargeSfx: '/assets/audio/weapons/railx-charge.ogg',
    colorHex: '#67e8f9',
  },
};

export const SKINS: Record<SkinId, SkinSpec> = {
  nightwatch: {
    id: 'nightwatch',
    name: 'NIGHTWATCH',
    primaryHex: '#00f0ff',
    accentHex: '#00a3ff',
    arcade: false,
  },
  crimson: {
    id: 'crimson',
    name: 'CRIMSON',
    primaryHex: '#ff2e63',
    accentHex: '#ff6b6b',
    arcade: false,
  },
  arcade: {
    id: 'arcade',
    name: 'ARCADE',
    primaryHex: '#22d3ee',
    accentHex: '#a855f7',
    arcade: true,
  },
};

export function isWeaponId(value: unknown): value is WeaponId {
  return value === 'gepard' || value === 'vortex' || value === 'railx';
}

export function isSkinId(value: unknown): value is SkinId {
  return value === 'nightwatch' || value === 'crimson' || value === 'arcade';
}

export function isHitZone(value: unknown): value is HitZone {
  return value === 'head' || value === 'torso' || value === 'limb';
}

export function getWeaponSpec(weaponId: WeaponId): WeaponSpec {
  return WEAPONS[weaponId];
}

export function getSkinSpec(skinId: SkinId): SkinSpec {
  return SKINS[skinId];
}

export function getShotIntervalMs(weaponId: WeaponId): number {
  const spec = WEAPONS[weaponId];
  return Math.round(60000 / spec.rpm);
}

export function getWeaponModelPath(weaponId: WeaponId, skinId: SkinId): string {
  const weapon = WEAPONS[weaponId];
  const skin = SKINS[skinId];
  return skin.arcade ? weapon.arcadeModelPath : weapon.modelPath;
}
