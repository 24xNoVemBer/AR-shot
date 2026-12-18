import { MapSchema, Schema, type } from '@colyseus/schema';
import {
  DEFAULT_LAB_COLOR,
  DEFAULT_SKIN_ID,
  DEFAULT_WEAPON_ID,
  FFA_KILL_LIMIT,
  MATCH_DURATION_SEC,
  MAX_HP,
  MAX_SHIELD,
  WEAPONS,
  type AppearanceSignature,
  type GameMode,
  type MatchPhase,
  type PlayerStateDTO,
  type RoomStateDTO,
  type SkinId,
  type TeamId,
  type WeaponId,
} from '@ar-laser-tag/shared';

export class LabColorState extends Schema {
  @type('number') l: number = DEFAULT_LAB_COLOR.l;
  @type('number') a: number = DEFAULT_LAB_COLOR.a;
  @type('number') b: number = DEFAULT_LAB_COLOR.b;
}

export class AppearanceState extends Schema {
  @type(LabColorState) upper: LabColorState = new LabColorState();
  @type(LabColorState) lower: LabColorState = new LabColorState();
  /** Negative value indicates no AprilTag / marker assigned. */
  @type('number') tagId: number = -1;
  @type('boolean') enrolled: boolean = false;

  public applySignature(sig: AppearanceSignature): void {
    if (sig.upper) {
      this.upper.l = Number.isFinite(sig.upper.l) ? sig.upper.l : DEFAULT_LAB_COLOR.l;
      this.upper.a = Number.isFinite(sig.upper.a) ? sig.upper.a : DEFAULT_LAB_COLOR.a;
      this.upper.b = Number.isFinite(sig.upper.b) ? sig.upper.b : DEFAULT_LAB_COLOR.b;
    }
    if (sig.lower) {
      this.lower.l = Number.isFinite(sig.lower.l) ? sig.lower.l : DEFAULT_LAB_COLOR.l;
      this.lower.a = Number.isFinite(sig.lower.a) ? sig.lower.a : DEFAULT_LAB_COLOR.a;
      this.lower.b = Number.isFinite(sig.lower.b) ? sig.lower.b : DEFAULT_LAB_COLOR.b;
    }
    this.tagId =
      sig.tagId !== undefined && Number.isFinite(sig.tagId) && sig.tagId >= 0
        ? Math.floor(sig.tagId)
        : -1;
    this.enrolled = Boolean(sig.enrolled);
  }

  public toDTO(): AppearanceSignature {
    const dto: AppearanceSignature = {
      upper: { l: this.upper.l, a: this.upper.a, b: this.upper.b },
      lower: { l: this.lower.l, a: this.lower.a, b: this.lower.b },
      enrolled: this.enrolled,
    };
    if (this.tagId >= 0) {
      dto.tagId = this.tagId;
    }
    return dto;
  }
}

export class PlayerState extends Schema {
  @type('string') sessionId: string = '';
  @type('string') name: string = 'AGENT';
  @type('string') team: TeamId = 'none';
  @type('string') weaponId: WeaponId = DEFAULT_WEAPON_ID;
  @type('string') skinId: SkinId = DEFAULT_SKIN_ID;

  @type('number') hp: number = MAX_HP;
  @type('number') maxHp: number = MAX_HP;
  @type('number') shield: number = MAX_SHIELD;
  @type('number') maxShield: number = MAX_SHIELD;

  @type('number') ammo: number = WEAPONS[DEFAULT_WEAPON_ID].magSize;
  @type('number') heat: number = 0;
  @type('boolean') overheated: boolean = false;
  @type('float64') reloadingUntil: number = 0;

  @type('number') kills: number = 0;
  @type('number') deaths: number = 0;
  @type('number') headshots: number = 0;
  @type('number') shotsFired: number = 0;
  @type('number') shotsHit: number = 0;
  @type('number') damageDealt: number = 0;

  @type('boolean') alive: boolean = true;
  @type('float64') respawnAt: number = 0;
  @type('float64') spawnShieldUntil: number = 0;
  @type('float64') sonarReadyAt: number = 0;

  @type('boolean') ready: boolean = false;
  @type('boolean') connected: boolean = true;

  @type(AppearanceState) appearance: AppearanceState = new AppearanceState();
  @type('number') lastYawDeg: number = 0;

  public toDTO(): PlayerStateDTO {
    return {
      sessionId: this.sessionId,
      name: this.name,
      team: this.team,
      weaponId: this.weaponId,
      skinId: this.skinId,
      hp: this.hp,
      maxHp: this.maxHp,
      shield: this.shield,
      maxShield: this.maxShield,
      ammo: this.ammo,
      heat: this.heat,
      overheated: this.overheated,
      reloadingUntil: this.reloadingUntil,
      kills: this.kills,
      deaths: this.deaths,
      headshots: this.headshots,
      shotsFired: this.shotsFired,
      shotsHit: this.shotsHit,
      damageDealt: this.damageDealt,
      alive: this.alive,
      respawnAt: this.respawnAt,
      spawnShieldUntil: this.spawnShieldUntil,
      sonarReadyAt: this.sonarReadyAt,
      ready: this.ready,
      connected: this.connected,
      appearance: this.appearance.toDTO(),
      lastYawDeg: this.lastYawDeg,
    };
  }
}

export class MatchState extends Schema {
  @type('string') roomId: string = '';
  @type('string') roomCode: string = '';
  @type('string') mode: GameMode = 'ffa';
  @type('string') phase: MatchPhase = 'lobby';
  @type('boolean') friendlyFire: boolean = false;
  @type('boolean') tagMode: boolean = false;
  @type('number') killLimit: number = FFA_KILL_LIMIT;
  @type('number') durationSec: number = MATCH_DURATION_SEC;
  @type('number') timeRemainingSec: number = MATCH_DURATION_SEC;
  @type('number') countdownSec: number = 0;
  @type('number') alphaScore: number = 0;
  @type('number') omegaScore: number = 0;
  @type('string') hostSessionId: string = '';
  @type('string') winnerId: string = '';
  @type('string') winnerTeam: TeamId = 'none';

  @type({ map: PlayerState }) players = new MapSchema<PlayerState>();

  public toDTO(): RoomStateDTO {
    const players: Record<string, PlayerStateDTO> = {};
    this.players.forEach((player, key) => {
      players[key] = player.toDTO();
    });

    return {
      roomId: this.roomId,
      roomCode: this.roomCode,
      mode: this.mode,
      phase: this.phase,
      friendlyFire: this.friendlyFire,
      tagMode: this.tagMode,
      killLimit: this.killLimit,
      durationSec: this.durationSec,
      timeRemainingSec: this.timeRemainingSec,
      countdownSec: this.countdownSec,
      alphaScore: this.alphaScore,
      omegaScore: this.omegaScore,
      hostSessionId: this.hostSessionId,
      winnerId: this.winnerId,
      winnerTeam: this.winnerTeam,
      players,
    };
  }
}
