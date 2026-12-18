import {
  DEFAULT_WEAPON_ID,
  FFA_KILL_LIMIT,
  MAX_HP,
  MAX_SHIELD,
  RESPAWN_DELAY_MS,
  SHIELD_REGEN_DELAY_MS,
  SHIELD_REGEN_PER_SEC,
  SONAR_COOLDOWN_MS,
  SONAR_DURATION_MS,
  SPAWN_SHIELD_MS,
  TDM_KILL_LIMIT,
  WEAPONS,
  isWeaponId,
  type GameMode,
  type HitZone,
  type PlayerStandingDTO,
  type SkinId,
  type TeamId,
  type WeaponId,
} from '@ar-laser-tag/shared';
import { TargetResolver, type TargetRejectReason } from './TargetResolver.js';

export interface CombatPlayerRecord {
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
  lastYawDeg: number;
}

export interface PlayerCombatRuntime {
  weaponId: WeaponId;
  lastFireAt: number;
  lastDamagedAt: number;
  lastSonarAt: number;
  sonarActiveUntil: number;
  recentShots: Map<number, { timestampMs: number; weaponId: WeaponId; hitClaimed: boolean }>;
}

export type CombatRejectReason =
  | TargetRejectReason
  | 'rate_limited'
  | 'empty_mag'
  | 'overheated'
  | 'reloading'
  | 'invalid_weapon'
  | 'sonar_cooldown';

export interface FireResult {
  accepted: boolean;
  reason?: CombatRejectReason;
  weaponId: WeaponId;
  ammo: number;
  heat: number;
  overheated: boolean;
}

export interface ReloadResult {
  accepted: boolean;
  reason?: 'shooter_dead' | 'no_mag' | 'full_mag' | 'already_reloading';
  reloadingUntil: number;
}

export interface SonarResult {
  accepted: boolean;
  reason?: 'shooter_dead' | 'sonar_cooldown';
  cooldownRemainingMs: number;
  durationMs: number;
  cooldownMs: number;
}

export interface HitClaimInput {
  shooter: CombatPlayerRecord | undefined;
  target: CombatPlayerRecord | undefined;
  zone: HitZone;
  weaponId?: WeaponId;
  shotSeq?: number;
  visibility?: number;
  confidence?: number;
  shooterYawDeg?: number;
  mode: GameMode;
  friendlyFire: boolean;
  nowMs: number;
}

export interface HitClaimResult {
  accepted: boolean;
  reason?: CombatRejectReason;
  blockedBySpawnShield: boolean;
  friendlyBlocked: boolean;
  weaponId: WeaponId;
  zone: HitZone;
  damage: number;
  shieldDamage: number;
  hpDamage: number;
  shieldBroken: boolean;
  killed: boolean;
  isTeamKill: boolean;
  directionDeg: number;
  targetHp: number;
  targetShield: number;
  teamScoreDelta: { alpha: number; omega: number };
}

export interface TickEvents {
  respawnedSessionIds: string[];
  reloadedSessionIds: string[];
}

export interface MatchWinEvaluation {
  finished: boolean;
  reason?: 'kill_limit' | 'time_limit';
  winnerSessionId: string | null;
  winnerTeam: TeamId;
  mvpSessionId: string | null;
}

/** 20% jitter tolerance on fire interval for mobile Wi-Fi while rejecting fire-rate abuse. */
const FIRE_RATE_TOLERANCE = 0.8;
const OVERHEAT_RECOVERY_THRESHOLD = 0.2;
const RECENT_SHOT_TTL_MS = 2500;

/**
 * Pure TypeScript authoritative combat engine for WebAR Laser Tag.
 * Adapted from MIT LukeTsengTW/threejs-multiplayer-fps (FFA/TDM modes + respawn shield)
 * and MIT drvitalaraujo/simbiose (abuse guards & match lifecycle).
 */
export class CombatEngine {
  private readonly runtimes = new Map<string, PlayerCombatRuntime>();
  private readonly targetResolver: TargetResolver;

  constructor(targetResolver = new TargetResolver()) {
    this.targetResolver = targetResolver;
  }

  public initPlayer(player: CombatPlayerRecord, nowMs: number, grantSpawnShield = false): void {
    const weaponId = isWeaponId(player.weaponId) ? player.weaponId : DEFAULT_WEAPON_ID;
    const spec = WEAPONS[weaponId];

    player.weaponId = weaponId;
    player.maxHp = MAX_HP;
    player.maxShield = MAX_SHIELD;
    player.hp = MAX_HP;
    player.shield = MAX_SHIELD;
    player.ammo = spec.magSize;
    player.heat = 0;
    player.overheated = false;
    player.reloadingUntil = 0;
    player.alive = true;
    player.respawnAt = 0;
    player.spawnShieldUntil = grantSpawnShield ? nowMs + SPAWN_SHIELD_MS : 0;
    player.sonarReadyAt = 0;

    this.runtimes.set(player.sessionId, {
      weaponId,
      lastFireAt: 0,
      lastDamagedAt: 0,
      lastSonarAt: 0,
      sonarActiveUntil: 0,
      recentShots: new Map(),
    });
  }

  public resetPlayerForMatch(player: CombatPlayerRecord, nowMs: number): void {
    player.kills = 0;
    player.deaths = 0;
    player.headshots = 0;
    player.shotsFired = 0;
    player.shotsHit = 0;
    player.damageDealt = 0;
    this.initPlayer(player, nowMs, false);
  }

  public removePlayer(sessionId: string): void {
    this.runtimes.delete(sessionId);
    this.targetResolver.removePlayer(sessionId);
  }

  public resetAll(): void {
    this.runtimes.clear();
    this.targetResolver.reset();
  }

  public getRuntime(sessionId: string): PlayerCombatRuntime | undefined {
    return this.runtimes.get(sessionId);
  }

  public syncWeapon(player: CombatPlayerRecord, weaponId: WeaponId): void {
    if (!isWeaponId(weaponId)) {
      return;
    }
    const spec = WEAPONS[weaponId];
    const rt = this.ensureRuntime(player);
    const changed = player.weaponId !== weaponId || rt.weaponId !== weaponId;
    player.weaponId = weaponId;
    rt.weaponId = weaponId;
    if (changed) {
      player.ammo = spec.magSize;
      player.heat = 0;
      player.overheated = false;
      player.reloadingUntil = 0;
    }
  }

  public validateFire(
    player: CombatPlayerRecord,
    weaponId: WeaponId | undefined,
    nowMs: number,
    shotSeq?: number,
  ): FireResult {
    const resolvedWeaponId = weaponId ?? player.weaponId;
    if (!isWeaponId(resolvedWeaponId)) {
      return {
        accepted: false,
        reason: 'invalid_weapon',
        weaponId: player.weaponId,
        ammo: player.ammo,
        heat: player.heat,
        overheated: player.overheated,
      };
    }

    const spec = WEAPONS[resolvedWeaponId];
    const rt = this.ensureRuntime(player);
    if (player.weaponId !== resolvedWeaponId || rt.weaponId !== resolvedWeaponId) {
      this.syncWeapon(player, resolvedWeaponId);
    }

    if (!player.alive) {
      return {
        accepted: false,
        reason: 'shooter_dead',
        weaponId: spec.id,
        ammo: player.ammo,
        heat: player.heat,
        overheated: player.overheated,
      };
    }

    // Complete reload immediately if timer already elapsed before tick ran
    if (player.reloadingUntil > 0 && nowMs >= player.reloadingUntil) {
      player.ammo = spec.magSize;
      player.reloadingUntil = 0;
    }
    if (player.reloadingUntil > nowMs) {
      return {
        accepted: false,
        reason: 'reloading',
        weaponId: spec.id,
        ammo: player.ammo,
        heat: player.heat,
        overheated: player.overheated,
      };
    }

    // Authoritative fire-rate check
    const minIntervalMs = Math.floor((60_000 / spec.rpm) * FIRE_RATE_TOLERANCE);
    if (rt.lastFireAt > 0 && nowMs - rt.lastFireAt < minIntervalMs) {
      return {
        accepted: false,
        reason: 'rate_limited',
        weaponId: spec.id,
        ammo: player.ammo,
        heat: player.heat,
        overheated: player.overheated,
      };
    }

    // Magazine / Overheat enforcement
    if (spec.fireMode === 'overheat') {
      if (player.overheated) {
        return {
          accepted: false,
          reason: 'overheated',
          weaponId: spec.id,
          ammo: 0,
          heat: player.heat,
          overheated: true,
        };
      }
      player.heat = Number(Math.min(1, player.heat + spec.overheatPerShot).toFixed(4));
      if (player.heat >= 1) {
        player.overheated = true;
      }
    } else {
      if (player.ammo <= 0) {
        return {
          accepted: false,
          reason: 'empty_mag',
          weaponId: spec.id,
          ammo: 0,
          heat: player.heat,
          overheated: false,
        };
      }
      player.ammo -= 1;
    }

    rt.lastFireAt = nowMs;
    player.shotsFired += 1;

    if (shotSeq !== undefined && Number.isFinite(shotSeq)) {
      this.pruneRecentShots(rt, nowMs);
      rt.recentShots.set(shotSeq, {
        timestampMs: nowMs,
        weaponId: spec.id,
        hitClaimed: false,
      });
    }

    return {
      accepted: true,
      weaponId: spec.id,
      ammo: player.ammo,
      heat: player.heat,
      overheated: player.overheated,
    };
  }

  public startReload(player: CombatPlayerRecord, nowMs: number): ReloadResult {
    if (!player.alive) {
      return { accepted: false, reason: 'shooter_dead', reloadingUntil: 0 };
    }
    const spec = WEAPONS[player.weaponId] ?? WEAPONS[DEFAULT_WEAPON_ID];
    if (spec.fireMode === 'overheat' || spec.magSize <= 0) {
      return { accepted: false, reason: 'no_mag', reloadingUntil: 0 };
    }
    if (player.reloadingUntil > nowMs) {
      return {
        accepted: false,
        reason: 'already_reloading',
        reloadingUntil: player.reloadingUntil,
      };
    }
    if (player.ammo >= spec.magSize) {
      return { accepted: false, reason: 'full_mag', reloadingUntil: 0 };
    }
    player.reloadingUntil = nowMs + spec.reloadMs;
    return { accepted: true, reloadingUntil: player.reloadingUntil };
  }

  public triggerSonar(player: CombatPlayerRecord, nowMs: number): SonarResult {
    if (!player.alive) {
      return {
        accepted: false,
        reason: 'shooter_dead',
        cooldownRemainingMs: 0,
        durationMs: 0,
        cooldownMs: SONAR_COOLDOWN_MS,
      };
    }
    const rt = this.ensureRuntime(player);
    if (rt.lastSonarAt > 0 && nowMs - rt.lastSonarAt < SONAR_COOLDOWN_MS) {
      return {
        accepted: false,
        reason: 'sonar_cooldown',
        cooldownRemainingMs: SONAR_COOLDOWN_MS - (nowMs - rt.lastSonarAt),
        durationMs: 0,
        cooldownMs: SONAR_COOLDOWN_MS,
      };
    }
    rt.lastSonarAt = nowMs;
    rt.sonarActiveUntil = nowMs + SONAR_DURATION_MS;
    player.sonarReadyAt = nowMs + SONAR_COOLDOWN_MS;
    return {
      accepted: true,
      cooldownRemainingMs: 0,
      durationMs: SONAR_DURATION_MS,
      cooldownMs: SONAR_COOLDOWN_MS,
    };
  }

  public processHitClaim(input: HitClaimInput): HitClaimResult {
    const {
      shooter,
      target,
      zone,
      mode,
      friendlyFire,
      nowMs,
      shotSeq,
      visibility,
      confidence,
      shooterYawDeg,
    } = input;
    const fallbackWeapon: WeaponId = input.weaponId ?? shooter?.weaponId ?? DEFAULT_WEAPON_ID;

    const validation = this.targetResolver.validateHit({
      shooter,
      target,
      zone,
      mode,
      friendlyFire,
      nowMs,
      shotSeq,
      visibility,
      confidence,
      shooterYawDeg,
    });

    if (!validation.valid || !shooter || !target) {
      return {
        accepted: false,
        reason: validation.reason,
        blockedBySpawnShield: false,
        friendlyBlocked: validation.reason === 'friendly_fire',
        weaponId: fallbackWeapon,
        zone,
        damage: 0,
        shieldDamage: 0,
        hpDamage: 0,
        shieldBroken: false,
        killed: false,
        isTeamKill: false,
        directionDeg: validation.directionDeg,
        targetHp: target?.hp ?? 0,
        targetShield: target?.shield ?? 0,
        teamScoreDelta: { alpha: 0, omega: 0 },
      };
    }

    const shooterRt = this.ensureRuntime(shooter);
    const targetRt = this.ensureRuntime(target);
    this.pruneRecentShots(shooterRt, nowMs);

    const resolvedWeaponId = input.weaponId ?? shooter.weaponId;
    if (!isWeaponId(resolvedWeaponId)) {
      return {
        accepted: false,
        reason: 'invalid_weapon',
        blockedBySpawnShield: false,
        friendlyBlocked: false,
        weaponId: shooter.weaponId,
        zone,
        damage: 0,
        shieldDamage: 0,
        hpDamage: 0,
        shieldBroken: false,
        killed: false,
        isTeamKill: false,
        directionDeg: validation.directionDeg,
        targetHp: target.hp,
        targetShield: target.shield,
        teamScoreDelta: { alpha: 0, omega: 0 },
      };
    }
    const spec = WEAPONS[resolvedWeaponId];

    // Link hit_claim to prior validated `fire` message (by shotSeq), or validate fire inline
    const existingShot =
      shotSeq !== undefined && Number.isFinite(shotSeq)
        ? shooterRt.recentShots.get(shotSeq)
        : undefined;

    if (existingShot) {
      if (existingShot.hitClaimed) {
        return {
          accepted: false,
          reason: 'duplicate_shot',
          blockedBySpawnShield: false,
          friendlyBlocked: false,
          weaponId: existingShot.weaponId,
          zone,
          damage: 0,
          shieldDamage: 0,
          hpDamage: 0,
          shieldBroken: false,
          killed: false,
          isTeamKill: false,
          directionDeg: validation.directionDeg,
          targetHp: target.hp,
          targetShield: target.shield,
          teamScoreDelta: { alpha: 0, omega: 0 },
        };
      }
      existingShot.hitClaimed = true;
    } else {
      const fireCheck = this.validateFire(shooter, resolvedWeaponId, nowMs, shotSeq);
      if (!fireCheck.accepted) {
        return {
          accepted: false,
          reason: fireCheck.reason,
          blockedBySpawnShield: false,
          friendlyBlocked: false,
          weaponId: resolvedWeaponId,
          zone,
          damage: 0,
          shieldDamage: 0,
          hpDamage: 0,
          shieldBroken: false,
          killed: false,
          isTeamKill: false,
          directionDeg: validation.directionDeg,
          targetHp: target.hp,
          targetShield: target.shield,
          teamScoreDelta: { alpha: 0, omega: 0 },
        };
      }
      if (shotSeq !== undefined && Number.isFinite(shotSeq)) {
        const created = shooterRt.recentShots.get(shotSeq);
        if (created) {
          created.hitClaimed = true;
        }
      }
    }

    // Spawn Shield invulnerability (2.5s after respawn)
    if (target.spawnShieldUntil > nowMs) {
      return {
        accepted: true,
        blockedBySpawnShield: true,
        friendlyBlocked: false,
        weaponId: spec.id,
        zone,
        damage: 0,
        shieldDamage: 0,
        hpDamage: 0,
        shieldBroken: false,
        killed: false,
        isTeamKill: false,
        directionDeg: validation.directionDeg,
        targetHp: target.hp,
        targetShield: target.shield,
        teamScoreDelta: { alpha: 0, omega: 0 },
      };
    }

    // Authoritative damage application: Shield absorbs before HP
    const rawDamage = spec.damage[zone];
    const prevShield = target.shield;
    const shieldDamage = Number(Math.min(target.shield, rawDamage).toFixed(2));
    target.shield = Number(Math.max(0, target.shield - shieldDamage).toFixed(2));
    const overflow = Math.max(0, rawDamage - shieldDamage);
    const hpDamage = Number(Math.min(target.hp, overflow).toFixed(2));
    target.hp = Number(Math.max(0, target.hp - hpDamage).toFixed(2));

    const shieldBroken = prevShield > 0 && target.shield <= 0;
    targetRt.lastDamagedAt = nowMs;

    shooter.shotsHit += 1;
    shooter.damageDealt = Number((shooter.damageDealt + shieldDamage + hpDamage).toFixed(2));
    if (zone === 'head') {
      shooter.headshots += 1;
    }

    let killed = false;
    let isTeamKill = false;
    const teamScoreDelta = { alpha: 0, omega: 0 };

    if (target.hp <= 0) {
      killed = true;
      target.hp = 0;
      target.shield = 0;
      target.alive = false;
      target.respawnAt = nowMs + RESPAWN_DELAY_MS;
      target.deaths += 1;

      isTeamKill = mode === 'tdm' && shooter.team !== 'none' && shooter.team === target.team;

      if (!isTeamKill) {
        shooter.kills += 1;
        if (mode === 'tdm') {
          if (shooter.team === 'alpha') {
            teamScoreDelta.alpha = 1;
          } else if (shooter.team === 'omega') {
            teamScoreDelta.omega = 1;
          }
        }
      }
    }

    return {
      accepted: true,
      blockedBySpawnShield: false,
      friendlyBlocked: false,
      weaponId: spec.id,
      zone,
      damage: rawDamage,
      shieldDamage,
      hpDamage,
      shieldBroken,
      killed,
      isTeamKill,
      directionDeg: validation.directionDeg,
      targetHp: target.hp,
      targetShield: target.shield,
      teamScoreDelta,
    };
  }

  /**
   * 10Hz server tick for shield regen (5s delay + 18/s), weapon cooling, reload completion, and respawns.
   */
  public tick(players: Iterable<CombatPlayerRecord>, dtMs: number, nowMs: number): TickEvents {
    const dtSec = Math.max(0, dtMs / 1000);
    const respawnedSessionIds: string[] = [];
    const reloadedSessionIds: string[] = [];

    for (const player of players) {
      const rt = this.ensureRuntime(player);
      const spec = WEAPONS[player.weaponId] ?? WEAPONS[DEFAULT_WEAPON_ID];

      // Respawn timer -> full HP/Shield + 2.5s Spawn Shield
      if (!player.alive && player.respawnAt > 0 && nowMs >= player.respawnAt) {
        player.alive = true;
        player.hp = MAX_HP;
        player.shield = MAX_SHIELD;
        player.respawnAt = 0;
        player.spawnShieldUntil = nowMs + SPAWN_SHIELD_MS;
        player.ammo = spec.magSize;
        player.heat = 0;
        player.overheated = false;
        player.reloadingUntil = 0;
        rt.lastDamagedAt = 0;
        respawnedSessionIds.push(player.sessionId);
        continue;
      }

      // Clear expired spawn shield timestamp
      if (player.spawnShieldUntil > 0 && nowMs >= player.spawnShieldUntil) {
        player.spawnShieldUntil = 0;
      }

      // Clear expired sonar ready timestamp
      if (player.sonarReadyAt > 0 && nowMs >= player.sonarReadyAt) {
        player.sonarReadyAt = 0;
      }

      if (!player.alive) {
        continue;
      }

      // Shield regeneration after 5s out of combat (+18/s up to MAX_SHIELD)
      if (
        player.shield < MAX_SHIELD &&
        (rt.lastDamagedAt === 0 || nowMs - rt.lastDamagedAt >= SHIELD_REGEN_DELAY_MS)
      ) {
        const nextShield = Math.min(MAX_SHIELD, player.shield + SHIELD_REGEN_PER_SEC * dtSec);
        player.shield = Number(nextShield.toFixed(2));
      }

      // Overheat cooling (VORTEX SMG)
      if (spec.fireMode === 'overheat' && player.heat > 0) {
        player.heat = Number(Math.max(0, player.heat - spec.coolPerSec * dtSec).toFixed(4));
        if (player.overheated && player.heat <= OVERHEAT_RECOVERY_THRESHOLD) {
          player.overheated = false;
        }
      }

      // Reload completion
      if (player.reloadingUntil > 0 && nowMs >= player.reloadingUntil) {
        player.ammo = spec.magSize;
        player.reloadingUntil = 0;
        reloadedSessionIds.push(player.sessionId);
      }
    }

    return { respawnedSessionIds, reloadedSessionIds };
  }

  /**
   * Evaluates FFA (10 kills) / TDM (20 kills) / timer win conditions and computes match MVP.
   */
  public evaluateWinCondition(params: {
    mode: GameMode;
    killLimit: number;
    timeRemainingSec: number;
    alphaScore: number;
    omegaScore: number;
    players: CombatPlayerRecord[];
  }): MatchWinEvaluation {
    const { mode, timeRemainingSec, alphaScore, omegaScore, players } = params;
    const effectiveKillLimit =
      params.killLimit > 0
        ? params.killLimit
        : mode === 'tdm'
          ? TDM_KILL_LIMIT
          : FFA_KILL_LIMIT;

    const mvpSessionId = this.calculateMvp(players);

    if (mode === 'ffa') {
      const limitWinner = players.find((p) => p.kills >= effectiveKillLimit);
      if (limitWinner) {
        return {
          finished: true,
          reason: 'kill_limit',
          winnerSessionId: limitWinner.sessionId,
          winnerTeam: 'none',
          mvpSessionId: mvpSessionId ?? limitWinner.sessionId,
        };
      }
      if (timeRemainingSec <= 0) {
        const sorted = this.rankPlayers(players);
        return {
          finished: true,
          reason: 'time_limit',
          winnerSessionId: sorted[0]?.sessionId ?? null,
          winnerTeam: 'none',
          mvpSessionId,
        };
      }
      return { finished: false, winnerSessionId: null, winnerTeam: 'none', mvpSessionId };
    }

    // Team Deathmatch (TDM)
    if (alphaScore >= effectiveKillLimit) {
      return {
        finished: true,
        reason: 'kill_limit',
        winnerSessionId: null,
        winnerTeam: 'alpha',
        mvpSessionId,
      };
    }
    if (omegaScore >= effectiveKillLimit) {
      return {
        finished: true,
        reason: 'kill_limit',
        winnerSessionId: null,
        winnerTeam: 'omega',
        mvpSessionId,
      };
    }
    if (timeRemainingSec <= 0) {
      const winnerTeam: TeamId =
        alphaScore > omegaScore ? 'alpha' : omegaScore > alphaScore ? 'omega' : 'none';
      return {
        finished: true,
        reason: 'time_limit',
        winnerSessionId: null,
        winnerTeam,
        mvpSessionId,
      };
    }

    return { finished: false, winnerSessionId: null, winnerTeam: 'none', mvpSessionId };
  }

  public calculateMvp(players: CombatPlayerRecord[]): string | null {
    if (players.length === 0) {
      return null;
    }
    return this.rankPlayers(players)[0]?.sessionId ?? null;
  }

  public buildStandings(players: CombatPlayerRecord[]): PlayerStandingDTO[] {
    return this.rankPlayers(players).map((p) => ({
      sessionId: p.sessionId,
      name: p.name,
      team: p.team,
      weaponId: p.weaponId,
      skinId: p.skinId,
      kills: p.kills,
      deaths: p.deaths,
      headshots: p.headshots,
      shotsFired: p.shotsFired,
      shotsHit: p.shotsHit,
      accuracy: p.shotsFired > 0 ? Number(((p.shotsHit / p.shotsFired) * 100).toFixed(1)) : 0,
      damageDealt: Math.round(p.damageDealt),
    }));
  }

  private rankPlayers(players: CombatPlayerRecord[]): CombatPlayerRecord[] {
    return [...players].sort((a, b) => {
      if (b.kills !== a.kills) return b.kills - a.kills;
      if (a.deaths !== b.deaths) return a.deaths - b.deaths;
      if (b.headshots !== a.headshots) return b.headshots - a.headshots;
      if (b.damageDealt !== a.damageDealt) return b.damageDealt - a.damageDealt;
      return a.sessionId.localeCompare(b.sessionId);
    });
  }

  private ensureRuntime(player: CombatPlayerRecord): PlayerCombatRuntime {
    let rt = this.runtimes.get(player.sessionId);
    if (!rt) {
      const weaponId = isWeaponId(player.weaponId) ? player.weaponId : DEFAULT_WEAPON_ID;
      rt = {
        weaponId,
        lastFireAt: 0,
        lastDamagedAt: 0,
        lastSonarAt: 0,
        sonarActiveUntil: 0,
        recentShots: new Map(),
      };
      this.runtimes.set(player.sessionId, rt);
    }
    return rt;
  }

  private pruneRecentShots(rt: PlayerCombatRuntime, nowMs: number): void {
    for (const [seq, entry] of rt.recentShots) {
      if (nowMs - entry.timestampMs > RECENT_SHOT_TTL_MS) {
        rt.recentShots.delete(seq);
      }
    }
  }
}
