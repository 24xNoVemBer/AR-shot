import { Room, type Client } from '@colyseus/core';
import {
  CLIENT_MESSAGE,
  COUNTDOWN_DURATION_SEC,
  DEFAULT_SKIN_ID,
  DEFAULT_WEAPON_ID,
  FFA_KILL_LIMIT,
  MATCH_DURATION_SEC,
  MAX_PLAYERS,
  RECONNECT_GRACE_SEC,
  ROOM_CODE_LENGTH,
  SERVER_EVENT,
  SERVER_TICK_RATE_HZ,
  TDM_KILL_LIMIT,
  isGameMode,
  isHitZone,
  isSkinId,
  isTeamId,
  isWeaponId,
  type CreateRoomOptions,
  type DamageTakenEvent,
  type EnrollAppearanceMessage,
  type FireMessage,
  type GameMode,
  type GyroHeadingMessage,
  type HitClaimMessage,
  type HitConfirmEvent,
  type KillFeedEvent,
  type MatchVictoryEvent,
  type ReloadMessage,
  type RematchMessage,
  type RoomLookupResponse,
  type SetLoadoutMessage,
  type SetProfileMessage,
  type SetReadyMessage,
  type SetSettingsMessage,
  type SetTeamMessage,
  type SonarPulseMessage,
  type SonarTriggeredEvent,
  type StartMatchMessage,
  type TeamId,
} from '@ar-laser-tag/shared';
import { CombatEngine } from '../modes/CombatEngine.js';
import { normalizeAngleDeg } from '../modes/TargetResolver.js';
import { MatchState, PlayerState } from '../schema/MatchState.js';

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const TICK_INTERVAL_MS = Math.round(1000 / SERVER_TICK_RATE_HZ);

export interface LaserTagRoomCreateOptions extends CreateRoomOptions {
  /** Optional deterministic room code (primarily for tests). */
  roomCode?: string;
  /** Optional countdown override in seconds (0 = instant start, primarily for tests). */
  countdownSec?: number;
  /** Optional reconnection timeout override in seconds (primarily for tests). */
  reconnectGraceSec?: number;
}

export interface LaserTagJoinOptions {
  name?: string;
  team?: TeamId;
  weaponId?: string;
  skinId?: string;
}

interface RegisteredRoomEntry {
  roomId: string;
  roomCode: string;
  getSnapshot: () => RoomLookupResponse;
}

const roomCodeRegistry = new Map<string, RegisteredRoomEntry>();

export function normalizeRoomCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function generateUniqueRoomCode(preferred?: string): string {
  if (preferred) {
    const clean = normalizeRoomCode(preferred).slice(0, ROOM_CODE_LENGTH);
    if (clean.length === ROOM_CODE_LENGTH && !roomCodeRegistry.has(clean)) {
      return clean;
    }
  }

  for (let attempt = 0; attempt < 1000; attempt++) {
    let code = '';
    for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
      const idx = Math.floor(Math.random() * ROOM_CODE_ALPHABET.length);
      code += ROOM_CODE_ALPHABET[idx];
    }
    if (!roomCodeRegistry.has(code)) {
      return code;
    }
  }

  // Fallback with timestamp mix if namespace is saturated
  return `${Date.now().toString(36).toUpperCase().slice(-ROOM_CODE_LENGTH)}`;
}

export function lookupRoomByCode(code: string): RoomLookupResponse | null {
  const normalized = normalizeRoomCode(code);
  const entry = roomCodeRegistry.get(normalized);
  return entry ? entry.getSnapshot() : null;
}

export function getActiveRoomCount(): number {
  return roomCodeRegistry.size;
}

export function listActiveRooms(): RoomLookupResponse[] {
  return Array.from(roomCodeRegistry.values()).map((entry) => entry.getSnapshot());
}

function sanitizePlayerName(raw: unknown, fallbackId: string): string {
  if (typeof raw === 'string') {
    const cleaned = raw.trim().replace(/\s+/g, ' ').slice(0, 16);
    if (cleaned.length > 0) {
      return cleaned;
    }
  }
  return `AGENT-${fallbackId.slice(0, 4).toUpperCase()}`;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, Math.round(value)));
}

export class LaserTagRoom extends Room<{ state: MatchState }> {
  public maxClients = MAX_PLAYERS;

  private readonly combat = new CombatEngine();
  private countdownDurationSec = COUNTDOWN_DURATION_SEC;
  private reconnectGraceSec = RECONNECT_GRACE_SEC;
  private countdownRemainingMs = 0;
  private matchTimeRemainingMs = MATCH_DURATION_SEC * 1000;
  private killEventCounter = 0;
  private roomCode = '';

  public onCreate(options: LaserTagRoomCreateOptions = {}): void {
    const state = new MatchState();
    const mode: GameMode = isGameMode(options.mode) ? options.mode : 'ffa';
    const defaultKills = mode === 'tdm' ? TDM_KILL_LIMIT : FFA_KILL_LIMIT;
    const killLimit = clampInt(options.killLimit, 1, 100, defaultKills);
    const durationSec = clampInt(options.durationSec, 30, 1800, MATCH_DURATION_SEC);

    this.roomCode = generateUniqueRoomCode(options.roomCode);
    this.countdownDurationSec = clampInt(
      options.countdownSec,
      0,
      10,
      COUNTDOWN_DURATION_SEC,
    );
    this.reconnectGraceSec = clampInt(
      options.reconnectGraceSec,
      0,
      60,
      RECONNECT_GRACE_SEC,
    );

    state.roomId = this.roomId;
    state.roomCode = this.roomCode;
    state.mode = mode;
    state.phase = 'lobby';
    state.friendlyFire = Boolean(options.friendlyFire);
    state.tagMode = Boolean(options.tagMode);
    state.killLimit = killLimit;
    state.durationSec = durationSec;
    state.timeRemainingSec = durationSec;
    state.countdownSec = 0;
    state.alphaScore = 0;
    state.omegaScore = 0;
    state.hostSessionId = '';
    state.winnerId = '';
    state.winnerTeam = 'none';

    this.matchTimeRemainingMs = durationSec * 1000;
    this.state = state;

    roomCodeRegistry.set(this.roomCode, {
      roomId: this.roomId,
      roomCode: this.roomCode,
      getSnapshot: () => ({
        roomId: this.roomId,
        roomCode: this.roomCode,
        mode: this.state.mode,
        phase: this.state.phase,
        playerCount: this.state.players.size,
        maxPlayers: this.maxClients,
      }),
    });

    void this.setMetadata({
      roomCode: this.roomCode,
      mode: state.mode,
      phase: state.phase,
    });

    this.registerMessageHandlers();

    this.setTimestep((deltaTime) => {
      this.onSimulationTick(deltaTime);
    }, TICK_INTERVAL_MS);
  }

  public onJoin(client: Client, options: LaserTagJoinOptions = {}): void {
    const nowMs = Date.now();
    const player = new PlayerState();
    player.sessionId = client.sessionId;
    player.name = sanitizePlayerName(options.name, client.sessionId);
    player.weaponId = isWeaponId(options.weaponId) ? options.weaponId : DEFAULT_WEAPON_ID;
    player.skinId = isSkinId(options.skinId) ? options.skinId : DEFAULT_SKIN_ID;
    player.connected = true;
    player.ready = false;

    if (this.state.mode === 'tdm') {
      if (options.team === 'alpha' || options.team === 'omega') {
        player.team = options.team;
      } else {
        player.team = this.pickBalancedTeam();
      }
    } else {
      player.team = 'none';
    }

    this.combat.initPlayer(player, nowMs, this.state.phase === 'playing');
    this.state.players.set(client.sessionId, player);

    if (!this.state.hostSessionId || !this.state.players.has(this.state.hostSessionId)) {
      this.state.hostSessionId = client.sessionId;
    }
  }

  public onDrop(client: Client): void {
    const player = this.state.players.get(client.sessionId);
    if (!player) {
      return;
    }
    player.connected = false;
    if (this.reconnectGraceSec > 0) {
      this.allowReconnection(client, this.reconnectGraceSec);
    }
  }

  public onReconnect(client: Client): void {
    const player = this.state.players.get(client.sessionId);
    if (player) {
      player.connected = true;
    }
  }

  public onLeave(client: Client): void {
    this.removePlayerAndMigrateHost(client.sessionId);
  }

  public onDispose(): void {
    if (this.roomCode) {
      const registered = roomCodeRegistry.get(this.roomCode);
      if (registered && registered.roomId === this.roomId) {
        roomCodeRegistry.delete(this.roomCode);
      }
    }
    this.combat.resetAll();
  }

  private registerMessageHandlers(): void {
    this.onMessage<SetProfileMessage>(CLIENT_MESSAGE.SET_PROFILE, (client, msg) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !msg) return;
      player.name = sanitizePlayerName(msg.name, client.sessionId);
    });

    this.onMessage<SetTeamMessage>(CLIENT_MESSAGE.SET_TEAM, (client, msg) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !msg || !isTeamId(msg.team)) return;
      if (this.state.phase === 'countdown') return;
      if (this.state.mode === 'ffa') {
        player.team = 'none';
      } else if (msg.team === 'alpha' || msg.team === 'omega') {
        player.team = msg.team;
      }
    });

    this.onMessage<SetLoadoutMessage>(CLIENT_MESSAGE.SET_LOADOUT, (client, msg) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !msg) return;
      if (isWeaponId(msg.weaponId)) {
        this.combat.syncWeapon(player, msg.weaponId);
      }
      if (msg.skinId !== undefined && isSkinId(msg.skinId)) {
        player.skinId = msg.skinId;
      }
    });

    this.onMessage<SetReadyMessage>(CLIENT_MESSAGE.SET_READY, (client, msg) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !msg) return;
      player.ready = Boolean(msg.ready);
    });

    this.onMessage<SetSettingsMessage>(CLIENT_MESSAGE.SET_SETTINGS, (client, msg) => {
      if (client.sessionId !== this.state.hostSessionId) return;
      if (this.state.phase !== 'lobby' && this.state.phase !== 'victory') return;
      if (!msg) return;

      const prevMode = this.state.mode;
      if (msg.mode !== undefined && isGameMode(msg.mode)) {
        this.state.mode = msg.mode;
      }
      if (msg.friendlyFire !== undefined) {
        this.state.friendlyFire = Boolean(msg.friendlyFire);
      }
      if (msg.tagMode !== undefined) {
        this.state.tagMode = Boolean(msg.tagMode);
      }
      if (msg.killLimit !== undefined) {
        this.state.killLimit = clampInt(msg.killLimit, 1, 100, this.state.killLimit);
      } else if (prevMode !== this.state.mode) {
        this.state.killLimit = this.state.mode === 'tdm' ? TDM_KILL_LIMIT : FFA_KILL_LIMIT;
      }
      if (msg.durationSec !== undefined) {
        this.state.durationSec = clampInt(msg.durationSec, 30, 1800, this.state.durationSec);
        this.state.timeRemainingSec = this.state.durationSec;
        this.matchTimeRemainingMs = this.state.durationSec * 1000;
      }

      if (prevMode !== this.state.mode) {
        this.reassignTeamsForMode(this.state.mode);
      }

      void this.setMetadata({
        roomCode: this.roomCode,
        mode: this.state.mode,
        phase: this.state.phase,
      });
    });

    this.onMessage<EnrollAppearanceMessage>(CLIENT_MESSAGE.ENROLL_APPEARANCE, (client, msg) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !msg) return;
      player.appearance.applySignature(msg);
    });

    this.onMessage<StartMatchMessage>(CLIENT_MESSAGE.START_MATCH, (client, msg) => {
      if (client.sessionId !== this.state.hostSessionId) return;
      if (this.state.phase !== 'lobby' && !(this.state.phase === 'victory' && msg?.force)) {
        return;
      }
      this.beginCountdown();
    });

    this.onMessage<RematchMessage>(CLIENT_MESSAGE.REMATCH, (client, msg) => {
      if (client.sessionId !== this.state.hostSessionId) return;
      if (this.state.phase !== 'victory' && this.state.phase !== 'lobby') return;
      if (msg?.keepTeams === false && this.state.mode === 'tdm') {
        this.reassignTeamsForMode('tdm');
      }
      this.beginCountdown();
    });

    this.onMessage<FireMessage>(CLIENT_MESSAGE.FIRE, (client, msg) => {
      if (this.state.phase !== 'playing' || !msg) return;
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      this.combat.validateFire(player, msg.weaponId, Date.now(), msg.shotSeq);
    });

    this.onMessage<HitClaimMessage>(CLIENT_MESSAGE.HIT_CLAIM, (client, msg) => {
      if (this.state.phase !== 'playing' || !msg) return;
      if (!isHitZone(msg.zone)) return;

      const nowMs = Date.now();
      const shooter = this.state.players.get(client.sessionId);
      const target = this.state.players.get(msg.targetSessionId);
      if (!shooter || !target) return;

      const result = this.combat.processHitClaim({
        shooter,
        target,
        zone: msg.zone,
        weaponId: isWeaponId(msg.weaponId) ? msg.weaponId : shooter.weaponId,
        shotSeq: msg.shotSeq,
        visibility: msg.visibility,
        confidence: msg.confidence,
        mode: this.state.mode,
        friendlyFire: this.state.friendlyFire,
        nowMs,
      });

      // Notify shooter when blocked by TDM friendly-fire guard
      if (result.friendlyBlocked) {
        const event: HitConfirmEvent = {
          shooterId: shooter.sessionId,
          targetId: target.sessionId,
          targetName: target.name,
          zone: msg.zone,
          weaponId: result.weaponId,
          damage: 0,
          shieldDamage: 0,
          hpDamage: 0,
          remainingShield: target.shield,
          remainingHp: target.hp,
          killed: false,
          blockedBySpawnShield: false,
          friendlyBlocked: true,
          shotSeq: msg.shotSeq ?? 0,
          timestamp: nowMs,
        };
        client.send(SERVER_EVENT.HIT_CONFIRM, event);
        return;
      }

      if (!result.accepted) {
        return;
      }

      // Notify shooter when absorbed by Spawn Shield invulnerability
      if (result.blockedBySpawnShield) {
        const event: HitConfirmEvent = {
          shooterId: shooter.sessionId,
          targetId: target.sessionId,
          targetName: target.name,
          zone: msg.zone,
          weaponId: result.weaponId,
          damage: 0,
          shieldDamage: 0,
          hpDamage: 0,
          remainingShield: target.shield,
          remainingHp: target.hp,
          killed: false,
          blockedBySpawnShield: true,
          friendlyBlocked: false,
          shotSeq: msg.shotSeq ?? 0,
          timestamp: nowMs,
        };
        client.send(SERVER_EVENT.HIT_CONFIRM, event);
        return;
      }

      // Apply TDM team score delta
      if (result.teamScoreDelta.alpha > 0) {
        this.state.alphaScore += result.teamScoreDelta.alpha;
      }
      if (result.teamScoreDelta.omega > 0) {
        this.state.omegaScore += result.teamScoreDelta.omega;
      }

      // Confirm hit to shooter
      const hitConfirm: HitConfirmEvent = {
        shooterId: shooter.sessionId,
        targetId: target.sessionId,
        targetName: target.name,
        zone: result.zone,
        weaponId: result.weaponId,
        damage: result.damage,
        shieldDamage: result.shieldDamage,
        hpDamage: result.hpDamage,
        remainingShield: target.shield,
        remainingHp: target.hp,
        killed: result.killed,
        blockedBySpawnShield: false,
        friendlyBlocked: false,
        shotSeq: msg.shotSeq ?? 0,
        timestamp: nowMs,
      };
      client.send(SERVER_EVENT.HIT_CONFIRM, hitConfirm);

      // Deliver directional damage alert to target
      const targetClient = this.findClientBySessionId(target.sessionId);
      if (targetClient) {
        const damageTaken: DamageTakenEvent = {
          attackerId: shooter.sessionId,
          attackerName: shooter.name,
          weaponId: result.weaponId,
          zone: result.zone,
          damage: result.damage,
          shieldDamage: result.shieldDamage,
          hpDamage: result.hpDamage,
          remainingShield: target.shield,
          remainingHp: target.hp,
          killed: result.killed,
          directionDeg: result.directionDeg,
          timestamp: nowMs,
        };
        targetClient.send(SERVER_EVENT.DAMAGE_TAKEN, damageTaken);
      }

      // Broadcast killfeed and evaluate victory
      if (result.killed) {
        this.killEventCounter += 1;
        const killFeed: KillFeedEvent = {
          id: `${this.roomId}-${this.killEventCounter}`,
          killerId: shooter.sessionId,
          killerName: shooter.name,
          killerTeam: shooter.team,
          victimId: target.sessionId,
          victimName: target.name,
          victimTeam: target.team,
          weaponId: result.weaponId,
          headshot: result.zone === 'head',
          timestamp: nowMs,
        };
        this.broadcast(SERVER_EVENT.KILL_FEED, killFeed);

        this.checkAndFinalizeVictory(nowMs);
      }
    });

    this.onMessage<ReloadMessage>(CLIENT_MESSAGE.RELOAD, (client, msg) => {
      if (this.state.phase !== 'playing') return;
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      if (msg?.weaponId && isWeaponId(msg.weaponId)) {
        this.combat.syncWeapon(player, msg.weaponId);
      }
      this.combat.startReload(player, Date.now());
    });

    this.onMessage<SonarPulseMessage>(CLIENT_MESSAGE.SONAR_PULSE, (client) => {
      if (this.state.phase !== 'playing') return;
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      const nowMs = Date.now();
      const sonar = this.combat.triggerSonar(player, nowMs);
      if (sonar.accepted) {
        const event: SonarTriggeredEvent = {
          casterId: player.sessionId,
          casterName: player.name,
          casterTeam: player.team,
          durationMs: sonar.durationMs,
          cooldownMs: sonar.cooldownMs,
          timestamp: nowMs,
        };
        this.broadcast(SERVER_EVENT.SONAR_TRIGGERED, event);
      }
    });

    this.onMessage<GyroHeadingMessage>(CLIENT_MESSAGE.GYRO_HEADING, (client, msg) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !msg || !Number.isFinite(msg.yawDeg)) return;
      player.lastYawDeg = normalizeAngleDeg(msg.yawDeg);
    });
  }

  private beginCountdown(): void {
    const nowMs = Date.now();
    this.state.alphaScore = 0;
    this.state.omegaScore = 0;
    this.state.winnerId = '';
    this.state.winnerTeam = 'none';
    this.state.timeRemainingSec = this.state.durationSec;
    this.matchTimeRemainingMs = this.state.durationSec * 1000;

    this.state.players.forEach((player) => {
      this.combat.resetPlayerForMatch(player, nowMs);
      player.ready = false;
    });

    if (this.countdownDurationSec <= 0) {
      this.enterPlayingPhase(nowMs);
      return;
    }

    this.state.phase = 'countdown';
    this.countdownRemainingMs = this.countdownDurationSec * 1000;
    this.state.countdownSec = this.countdownDurationSec;

    void this.setMetadata({
      roomCode: this.roomCode,
      mode: this.state.mode,
      phase: this.state.phase,
    });
  }

  private enterPlayingPhase(nowMs: number): void {
    this.state.phase = 'playing';
    this.state.countdownSec = 0;
    this.countdownRemainingMs = 0;
    this.state.timeRemainingSec = this.state.durationSec;
    this.matchTimeRemainingMs = this.state.durationSec * 1000;

    this.state.players.forEach((player) => {
      this.combat.resetPlayerForMatch(player, nowMs);
    });

    void this.setMetadata({
      roomCode: this.roomCode,
      mode: this.state.mode,
      phase: this.state.phase,
    });
  }

  private onSimulationTick(deltaTimeMs: number): void {
    const nowMs = Date.now();

    if (this.state.phase === 'countdown') {
      this.countdownRemainingMs = Math.max(0, this.countdownRemainingMs - deltaTimeMs);
      this.state.countdownSec = Math.ceil(this.countdownRemainingMs / 1000);
      if (this.countdownRemainingMs <= 0) {
        this.enterPlayingPhase(nowMs);
      }
      return;
    }

    if (this.state.phase !== 'playing') {
      return;
    }

    this.combat.tick(this.state.players.values(), deltaTimeMs, nowMs);

    this.matchTimeRemainingMs = Math.max(0, this.matchTimeRemainingMs - deltaTimeMs);
    this.state.timeRemainingSec = Math.ceil(this.matchTimeRemainingMs / 1000);

    this.checkAndFinalizeVictory(nowMs);
  }

  private checkAndFinalizeVictory(nowMs: number): void {
    if (this.state.phase !== 'playing') {
      return;
    }

    const players = Array.from(this.state.players.values());
    const evaluation = this.combat.evaluateWinCondition({
      mode: this.state.mode,
      killLimit: this.state.killLimit,
      timeRemainingSec: this.state.timeRemainingSec,
      alphaScore: this.state.alphaScore,
      omegaScore: this.state.omegaScore,
      players,
    });

    if (!evaluation.finished) {
      return;
    }

    this.state.phase = 'victory';
    this.state.winnerId = evaluation.winnerSessionId ?? '';
    this.state.winnerTeam = evaluation.winnerTeam;

    const winner = evaluation.winnerSessionId
      ? this.state.players.get(evaluation.winnerSessionId)
      : undefined;
    const mvp = evaluation.mvpSessionId
      ? this.state.players.get(evaluation.mvpSessionId)
      : undefined;

    const victoryEvent: MatchVictoryEvent = {
      mode: this.state.mode,
      winnerId: evaluation.winnerSessionId ?? undefined,
      winnerName: winner?.name,
      winnerTeam: this.state.mode === 'tdm' ? evaluation.winnerTeam : undefined,
      reason: evaluation.reason ?? 'kill_limit',
      mvpId: mvp?.sessionId ?? '',
      mvpName: mvp?.name ?? '',
      alphaScore: this.state.alphaScore,
      omegaScore: this.state.omegaScore,
      standings: this.combat.buildStandings(players),
      timestamp: nowMs,
    };

    this.broadcast(SERVER_EVENT.MATCH_VICTORY, victoryEvent);

    void this.setMetadata({
      roomCode: this.roomCode,
      mode: this.state.mode,
      phase: this.state.phase,
    });
  }

  private removePlayerAndMigrateHost(sessionId: string): void {
    this.state.players.delete(sessionId);
    this.combat.removePlayer(sessionId);

    if (this.state.hostSessionId === sessionId) {
      let nextHost = '';
      this.state.players.forEach((p, key) => {
        if (!nextHost && p.connected) {
          nextHost = key;
        }
      });
      if (!nextHost) {
        const firstKey = this.state.players.keys().next();
        if (!firstKey.done) {
          nextHost = firstKey.value;
        }
      }
      this.state.hostSessionId = nextHost;
    }
  }

  private pickBalancedTeam(): TeamId {
    let alpha = 0;
    let omega = 0;
    this.state.players.forEach((p) => {
      if (p.team === 'alpha') alpha += 1;
      else if (p.team === 'omega') omega += 1;
    });
    return alpha <= omega ? 'alpha' : 'omega';
  }

  private reassignTeamsForMode(mode: GameMode): void {
    if (mode === 'ffa') {
      this.state.players.forEach((p) => {
        p.team = 'none';
      });
      return;
    }
    let idx = 0;
    this.state.players.forEach((p) => {
      p.team = idx % 2 === 0 ? 'alpha' : 'omega';
      idx += 1;
    });
  }

  private findClientBySessionId(sessionId: string): Client | undefined {
    return this.clients.find((c) => c.sessionId === sessionId);
  }
}
