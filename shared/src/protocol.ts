import {
  FFA_KILL_LIMIT,
  MATCH_DURATION_SEC,
  type HitZone,
  type SkinId,
  type WeaponId,
} from './weapons.js';

export type GameMode = 'ffa' | 'tdm';
export type TeamId = 'none' | 'alpha' | 'omega';
export type MatchPhase = 'lobby' | 'countdown' | 'playing' | 'victory';

export const ROOM_NAME = 'laser_tag';
export const COLYSEUS_WS_PATH = '/colyseus';
export const API_HEALTH_PATH = '/api/health';
export const API_ROOMS_PATH = '/api/rooms';

export interface LabColor {
  l: number;
  a: number;
  b: number;
}

export interface AppearanceSignature {
  upper: LabColor;
  lower: LabColor;
  tagId?: number;
  enrolled: boolean;
}

export const DEFAULT_LAB_COLOR: LabColor = { l: 50, a: 0, b: 0 };

export const DEFAULT_APPEARANCE: AppearanceSignature = {
  upper: { ...DEFAULT_LAB_COLOR },
  lower: { ...DEFAULT_LAB_COLOR },
  enrolled: false,
};

export interface RoomSettingsDTO {
  mode: GameMode;
  friendlyFire: boolean;
  tagMode: boolean;
  killLimit: number;
  durationSec: number;
}

export const DEFAULT_ROOM_SETTINGS: RoomSettingsDTO = {
  mode: 'ffa',
  friendlyFire: false,
  tagMode: false,
  killLimit: FFA_KILL_LIMIT,
  durationSec: MATCH_DURATION_SEC,
};

export const TEAM_COLORS: Record<TeamId, { name: string; primaryHex: string; accentHex: string }> = {
  none: { name: 'FREE-FOR-ALL', primaryHex: '#00f0ff', accentHex: '#38bdf8' },
  alpha: { name: 'ALPHA', primaryHex: '#00f0ff', accentHex: '#00a3ff' },
  omega: { name: 'OMEGA', primaryHex: '#ff2e63', accentHex: '#ff6b6b' },
};

export interface PlayerStateDTO {
  sessionId: string;
  name: string;
  team: TeamId;
  weaponId: WeaponId;
  skinId: SkinId;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  ammo: number;
  heat: number;
  overheated: boolean;
  reloadingUntil: number;
  kills: number;
  deaths: number;
  headshots: number;
  shotsFired: number;
  shotsHit: number;
  damageDealt: number;
  alive: boolean;
  respawnAt: number;
  spawnShieldUntil: number;
  sonarReadyAt: number;
  ready: boolean;
  connected: boolean;
  appearance: AppearanceSignature;
  lastYawDeg: number;
}

export interface RoomStateDTO {
  roomId: string;
  roomCode: string;
  mode: GameMode;
  phase: MatchPhase;
  friendlyFire: boolean;
  tagMode: boolean;
  killLimit: number;
  durationSec: number;
  timeRemainingSec: number;
  countdownSec: number;
  alphaScore: number;
  omegaScore: number;
  hostSessionId: string;
  winnerId: string;
  winnerTeam: TeamId;
  players: Record<string, PlayerStateDTO>;
}

export interface RoomLookupResponse {
  roomId: string;
  roomCode: string;
  mode: GameMode;
  phase: MatchPhase;
  playerCount: number;
  maxPlayers: number;
}

export interface CreateRoomOptions {
  name?: string;
  mode?: GameMode;
  friendlyFire?: boolean;
  tagMode?: boolean;
  killLimit?: number;
  durationSec?: number;
  weaponId?: WeaponId;
  skinId?: SkinId;
}

// ---------------------------------------------------------------------------
// Client -> Server Messages
// ---------------------------------------------------------------------------

export const CLIENT_MESSAGE = {
  SET_PROFILE: 'set_profile',
  SET_TEAM: 'set_team',
  SET_LOADOUT: 'set_loadout',
  SET_READY: 'set_ready',
  SET_SETTINGS: 'set_settings',
  ENROLL_APPEARANCE: 'enroll_appearance',
  START_MATCH: 'start_match',
  REMATCH: 'rematch',
  FIRE: 'fire',
  HIT_CLAIM: 'hit_claim',
  RELOAD: 'reload',
  SONAR_PULSE: 'sonar_pulse',
  GYRO_HEADING: 'gyro_heading',
} as const;

export interface SetProfileMessage {
  name: string;
}

export interface SetTeamMessage {
  team: TeamId;
}

export interface SetLoadoutMessage {
  weaponId: WeaponId;
  skinId?: SkinId;
}

export interface SetReadyMessage {
  ready: boolean;
}

export type SetSettingsMessage = Partial<RoomSettingsDTO>;

export type EnrollAppearanceMessage = AppearanceSignature;

export interface StartMatchMessage {
  force?: boolean;
}

export interface RematchMessage {
  keepTeams?: boolean;
}

export interface FireMessage {
  weaponId: WeaponId;
  shotSeq: number;
  timestamp: number;
  chargeRatio?: number;
}

export interface HitClaimMessage {
  targetSessionId: string;
  zone: HitZone;
  weaponId: WeaponId;
  shotSeq: number;
  timestamp: number;
  visibility: number;
  confidence: number;
  distanceScore?: number;
}

export interface ReloadMessage {
  weaponId: WeaponId;
}

export interface SonarPulseMessage {
  timestamp?: number;
}

export interface GyroHeadingMessage {
  yawDeg: number;
  pitchDeg?: number;
  timestamp?: number;
}

export interface ClientMessageMap {
  set_profile: SetProfileMessage;
  set_team: SetTeamMessage;
  set_loadout: SetLoadoutMessage;
  set_ready: SetReadyMessage;
  set_settings: SetSettingsMessage;
  enroll_appearance: EnrollAppearanceMessage;
  start_match: StartMatchMessage;
  rematch: RematchMessage;
  fire: FireMessage;
  hit_claim: HitClaimMessage;
  reload: ReloadMessage;
  sonar_pulse: SonarPulseMessage;
  gyro_heading: GyroHeadingMessage;
}

export type ClientMessageType = keyof ClientMessageMap;

// ---------------------------------------------------------------------------
// Server -> Client Events
// ---------------------------------------------------------------------------

export const SERVER_EVENT = {
  HIT_CONFIRM: 'hit_confirm',
  DAMAGE_TAKEN: 'damage_taken',
  KILL_FEED: 'kill_feed',
  SONAR_TRIGGERED: 'sonar_triggered',
  MATCH_VICTORY: 'match_victory',
} as const;

export interface HitConfirmEvent {
  shooterId: string;
  targetId: string;
  targetName: string;
  zone: HitZone;
  weaponId: WeaponId;
  damage: number;
  shieldDamage: number;
  hpDamage: number;
  remainingShield: number;
  remainingHp: number;
  killed: boolean;
  blockedBySpawnShield: boolean;
  friendlyBlocked: boolean;
  shotSeq: number;
  timestamp: number;
}

export interface DamageTakenEvent {
  attackerId: string;
  attackerName: string;
  weaponId: WeaponId;
  zone: HitZone;
  damage: number;
  shieldDamage: number;
  hpDamage: number;
  remainingShield: number;
  remainingHp: number;
  killed: boolean;
  directionDeg: number;
  timestamp: number;
}

export interface KillFeedEvent {
  id: string;
  killerId: string;
  killerName: string;
  killerTeam: TeamId;
  victimId: string;
  victimName: string;
  victimTeam: TeamId;
  weaponId: WeaponId;
  headshot: boolean;
  timestamp: number;
}

export interface SonarTriggeredEvent {
  casterId: string;
  casterName: string;
  casterTeam: TeamId;
  durationMs: number;
  cooldownMs: number;
  timestamp: number;
}

export interface PlayerStandingDTO {
  sessionId: string;
  name: string;
  team: TeamId;
  weaponId: WeaponId;
  skinId: SkinId;
  kills: number;
  deaths: number;
  headshots: number;
  shotsFired: number;
  shotsHit: number;
  accuracy: number;
  damageDealt: number;
}

export interface MatchVictoryEvent {
  mode: GameMode;
  winnerId?: string;
  winnerName?: string;
  winnerTeam?: TeamId;
  reason: 'kill_limit' | 'time_limit' | 'forfeit';
  mvpId: string;
  mvpName: string;
  alphaScore: number;
  omegaScore: number;
  standings: PlayerStandingDTO[];
  timestamp: number;
}

export interface ServerEventMap {
  hit_confirm: HitConfirmEvent;
  damage_taken: DamageTakenEvent;
  kill_feed: KillFeedEvent;
  sonar_triggered: SonarTriggeredEvent;
  match_victory: MatchVictoryEvent;
}

export type ServerEventType = keyof ServerEventMap;

export function isGameMode(value: unknown): value is GameMode {
  return value === 'ffa' || value === 'tdm';
}

export function isTeamId(value: unknown): value is TeamId {
  return value === 'none' || value === 'alpha' || value === 'omega';
}

export function isMatchPhase(value: unknown): value is MatchPhase {
  return value === 'lobby' || value === 'countdown' || value === 'playing' || value === 'victory';
}
