import { Client, type Room } from '@colyseus/sdk';
import {
  API_ROOMS_PATH,
  CLIENT_MESSAGE,
  COLYSEUS_WS_PATH,
  DEFAULT_APPEARANCE,
  DEFAULT_LAB_COLOR,
  DEFAULT_SKIN_ID,
  DEFAULT_WEAPON_ID,
  FFA_KILL_LIMIT,
  MATCH_DURATION_SEC,
  MAX_HP,
  MAX_SHIELD,
  ROOM_NAME,
  SERVER_EVENT,
  type AppearanceSignature,
  type ClientMessageMap,
  type ClientMessageType,
  type CreateRoomOptions,
  type EnrollAppearanceMessage,
  type FireMessage,
  type GameMode,
  type HitClaimMessage,
  type MatchPhase,
  type PlayerStateDTO,
  type RoomLookupResponse,
  type RoomStateDTO,
  type ServerEventMap,
  type ServerEventType,
  type SetSettingsMessage,
  type SkinId,
  type TeamId,
  type WeaponId,
} from '@ar-laser-tag/shared';

const RECONNECT_TOKEN_KEY = 'ar_laser_tag_reconnect_token';
const RECONNECT_ROOM_CODE_KEY = 'ar_laser_tag_reconnect_code';

type StateListener = (state: RoomStateDTO) => void;
type LeaveListener = (code: number) => void;
type ErrorListener = (code: number, message?: string) => void;
type EventListener<K extends ServerEventType> = (payload: ServerEventMap[K]) => void;

export interface RoomClientOptions {
  /** Override WebSocket endpoint (defaults to same-origin `ws(s)://<host>/colyseus`). */
  wsEndpoint?: string;
  /** Override HTTP origin for `/api/rooms/:code` lookup (defaults to same-origin). */
  httpBaseUrl?: string;
}

function getDefaultWsEndpoint(): string {
  if (typeof window === 'undefined' || !window.location) {
    return `ws://127.0.0.1:2567${COLYSEUS_WS_PATH}`;
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}${COLYSEUS_WS_PATH}`;
}

function deriveHttpBaseUrl(wsEndpoint: string): string {
  if (typeof window !== 'undefined' && window.location && !wsEndpoint) {
    return window.location.origin;
  }
  try {
    const parsed = new URL(wsEndpoint);
    const httpProto = parsed.protocol === 'wss:' ? 'https:' : 'http:';
    return `${httpProto}//${parsed.host}`;
  } catch {
    if (typeof window !== 'undefined' && window.location) {
      return window.location.origin;
    }
    return 'http://127.0.0.1:2567';
  }
}

function safeSessionStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    // Ignore storage access failures in private browsing modes
  }
  return null;
}

function toAppearanceDTO(raw: Record<string, unknown> | undefined): AppearanceSignature {
  if (!raw) {
    return {
      upper: { ...DEFAULT_LAB_COLOR },
      lower: { ...DEFAULT_LAB_COLOR },
      enrolled: false,
    };
  }
  const upper = (raw.upper as Record<string, unknown> | undefined) ?? {};
  const lower = (raw.lower as Record<string, unknown> | undefined) ?? {};
  const tagId = typeof raw.tagId === 'number' && raw.tagId >= 0 ? raw.tagId : undefined;
  const dto: AppearanceSignature = {
    upper: {
      l: typeof upper.l === 'number' ? upper.l : DEFAULT_APPEARANCE.upper.l,
      a: typeof upper.a === 'number' ? upper.a : DEFAULT_APPEARANCE.upper.a,
      b: typeof upper.b === 'number' ? upper.b : DEFAULT_APPEARANCE.upper.b,
    },
    lower: {
      l: typeof lower.l === 'number' ? lower.l : DEFAULT_APPEARANCE.lower.l,
      a: typeof lower.a === 'number' ? lower.a : DEFAULT_APPEARANCE.lower.a,
      b: typeof lower.b === 'number' ? lower.b : DEFAULT_APPEARANCE.lower.b,
    },
    enrolled: Boolean(raw.enrolled),
  };
  if (tagId !== undefined) {
    dto.tagId = tagId;
  }
  return dto;
}

function toPlayerStateDTO(raw: Record<string, unknown>, key: string): PlayerStateDTO {
  return {
    sessionId: typeof raw.sessionId === 'string' && raw.sessionId ? raw.sessionId : key,
    name: typeof raw.name === 'string' ? raw.name : 'AGENT',
    team: (raw.team as TeamId) ?? 'none',
    weaponId: (raw.weaponId as WeaponId) ?? DEFAULT_WEAPON_ID,
    skinId: (raw.skinId as SkinId) ?? DEFAULT_SKIN_ID,
    hp: typeof raw.hp === 'number' ? raw.hp : MAX_HP,
    maxHp: typeof raw.maxHp === 'number' ? raw.maxHp : MAX_HP,
    shield: typeof raw.shield === 'number' ? raw.shield : MAX_SHIELD,
    maxShield: typeof raw.maxShield === 'number' ? raw.maxShield : MAX_SHIELD,
    ammo: typeof raw.ammo === 'number' ? raw.ammo : 0,
    heat: typeof raw.heat === 'number' ? raw.heat : 0,
    overheated: Boolean(raw.overheated),
    reloadingUntil: typeof raw.reloadingUntil === 'number' ? raw.reloadingUntil : 0,
    kills: typeof raw.kills === 'number' ? raw.kills : 0,
    deaths: typeof raw.deaths === 'number' ? raw.deaths : 0,
    headshots: typeof raw.headshots === 'number' ? raw.headshots : 0,
    shotsFired: typeof raw.shotsFired === 'number' ? raw.shotsFired : 0,
    shotsHit: typeof raw.shotsHit === 'number' ? raw.shotsHit : 0,
    damageDealt: typeof raw.damageDealt === 'number' ? raw.damageDealt : 0,
    alive: raw.alive === undefined ? true : Boolean(raw.alive),
    respawnAt: typeof raw.respawnAt === 'number' ? raw.respawnAt : 0,
    spawnShieldUntil: typeof raw.spawnShieldUntil === 'number' ? raw.spawnShieldUntil : 0,
    sonarReadyAt: typeof raw.sonarReadyAt === 'number' ? raw.sonarReadyAt : 0,
    ready: Boolean(raw.ready),
    connected: raw.connected === undefined ? true : Boolean(raw.connected),
    appearance: toAppearanceDTO(raw.appearance as Record<string, unknown> | undefined),
    lastYawDeg: typeof raw.lastYawDeg === 'number' ? raw.lastYawDeg : 0,
  };
}

function toRoomStateDTO(rawState: unknown, fallbackRoomId: string): RoomStateDTO {
  const s = (rawState ?? {}) as Record<string, unknown>;
  const players: Record<string, PlayerStateDTO> = {};
  const rawPlayers = s.players as
    | { forEach?: (cb: (val: unknown, key: string) => void) => void }
    | Record<string, unknown>
    | undefined;

  if (rawPlayers && typeof (rawPlayers as { forEach?: unknown }).forEach === 'function') {
    (rawPlayers as { forEach: (cb: (val: unknown, key: string) => void) => void }).forEach(
      (val, key) => {
        if (val && typeof val === 'object') {
          players[key] = toPlayerStateDTO(val as Record<string, unknown>, key);
        }
      },
    );
  } else if (rawPlayers && typeof rawPlayers === 'object') {
    for (const [key, val] of Object.entries(rawPlayers)) {
      if (val && typeof val === 'object') {
        players[key] = toPlayerStateDTO(val as Record<string, unknown>, key);
      }
    }
  }

  return {
    roomId: typeof s.roomId === 'string' && s.roomId ? s.roomId : fallbackRoomId,
    roomCode: typeof s.roomCode === 'string' ? s.roomCode : '',
    mode: (s.mode as GameMode) ?? 'ffa',
    phase: (s.phase as MatchPhase) ?? 'lobby',
    friendlyFire: Boolean(s.friendlyFire),
    tagMode: Boolean(s.tagMode),
    killLimit: typeof s.killLimit === 'number' ? s.killLimit : FFA_KILL_LIMIT,
    durationSec: typeof s.durationSec === 'number' ? s.durationSec : MATCH_DURATION_SEC,
    timeRemainingSec:
      typeof s.timeRemainingSec === 'number' ? s.timeRemainingSec : MATCH_DURATION_SEC,
    countdownSec: typeof s.countdownSec === 'number' ? s.countdownSec : 0,
    alphaScore: typeof s.alphaScore === 'number' ? s.alphaScore : 0,
    omegaScore: typeof s.omegaScore === 'number' ? s.omegaScore : 0,
    hostSessionId: typeof s.hostSessionId === 'string' ? s.hostSessionId : '',
    winnerId: typeof s.winnerId === 'string' ? s.winnerId : '',
    winnerTeam: (s.winnerTeam as TeamId) ?? 'none',
    players,
  };
}

export class RoomClient {
  private readonly wsEndpoint: string;
  private readonly httpBaseUrl: string;
  private readonly colyseus: Client;
  private room: Room | null = null;
  private latestState: RoomStateDTO | null = null;

  private readonly stateListeners = new Set<StateListener>();
  private readonly leaveListeners = new Set<LeaveListener>();
  private readonly errorListeners = new Set<ErrorListener>();
  private readonly eventListeners = new Map<ServerEventType, Set<(payload: unknown) => void>>();

  constructor(endpointOrOptions?: string | RoomClientOptions) {
    if (typeof endpointOrOptions === 'string') {
      this.wsEndpoint = endpointOrOptions;
      this.httpBaseUrl = deriveHttpBaseUrl(endpointOrOptions);
    } else {
      this.wsEndpoint = endpointOrOptions?.wsEndpoint ?? getDefaultWsEndpoint();
      this.httpBaseUrl = endpointOrOptions?.httpBaseUrl ?? deriveHttpBaseUrl(this.wsEndpoint);
    }
    this.colyseus = new Client(this.wsEndpoint);
  }

  public get sessionId(): string | null {
    return this.room?.sessionId ?? null;
  }

  public get roomId(): string | null {
    return this.room?.roomId ?? null;
  }

  public get roomCode(): string | null {
    return this.latestState?.roomCode || null;
  }

  public get isConnected(): boolean {
    return this.room !== null;
  }

  public get state(): RoomStateDTO | null {
    return this.latestState;
  }

  public static parseRoomCodeFromUrl(url?: string): string | null {
    try {
      const target =
        url ?? (typeof window !== 'undefined' && window.location ? window.location.href : '');
      if (!target) return null;
      const parsed = new URL(target);
      const raw = parsed.searchParams.get('room') ?? parsed.searchParams.get('code');
      if (!raw) return null;
      const normalized = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      return normalized.length === 4 ? normalized : null;
    } catch {
      return null;
    }
  }

  public getRoomUrl(code?: string): string {
    const resolved = (code ?? this.roomCode ?? '').trim().toUpperCase();
    const origin =
      typeof window !== 'undefined' && window.location
        ? window.location.origin
        : this.httpBaseUrl;
    if (!resolved) {
      return origin;
    }
    return `${origin}/?room=${encodeURIComponent(resolved)}`;
  }

  public async lookupRoom(code: string): Promise<RoomLookupResponse | null> {
    const normalized = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!normalized) {
      return null;
    }
    const response = await fetch(
      `${this.httpBaseUrl}${API_ROOMS_PATH}/${encodeURIComponent(normalized)}`,
    );
    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`Room lookup failed (${response.status})`);
    }
    return (await response.json()) as RoomLookupResponse;
  }

  public async createRoom(options: CreateRoomOptions = {}): Promise<RoomStateDTO> {
    await this.leave(true);
    const room = await this.colyseus.create(ROOM_NAME, options);
    return this.attachRoom(room);
  }

  public async joinByCode(
    code: string,
    name?: string,
    extraOptions: Partial<CreateRoomOptions> = {},
  ): Promise<RoomStateDTO> {
    const normalized = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (normalized.length !== 4) {
      throw new Error('Enter a valid 4-character room code');
    }

    const lookup = await this.lookupRoom(normalized);
    if (!lookup) {
      throw new Error(`Room ${normalized} not found`);
    }

    return this.joinById(lookup.roomId, { ...extraOptions, name });
  }

  public async joinById(
    roomId: string,
    options: CreateRoomOptions = {},
  ): Promise<RoomStateDTO> {
    await this.leave(true);
    const room = await this.colyseus.joinById(roomId, options);
    return this.attachRoom(room);
  }

  public async reconnectIfSaved(): Promise<RoomStateDTO | null> {
    const storage = safeSessionStorage();
    const token = storage?.getItem(RECONNECT_TOKEN_KEY);
    if (!token) {
      return null;
    }
    try {
      const room = await this.colyseus.reconnect(token);
      return await this.attachRoom(room);
    } catch {
      this.clearSavedSession();
      return null;
    }
  }

  public async leave(consented = true): Promise<void> {
    const current = this.room;
    this.room = null;
    this.latestState = null;
    if (consented) {
      this.clearSavedSession();
    }
    if (current) {
      try {
        await current.leave(consented);
      } catch {
        // Ignore leave errors if socket is already closed
      }
    }
  }

  public onStateChange(cb: StateListener): () => void {
    this.stateListeners.add(cb);
    if (this.latestState) {
      cb(this.latestState);
    }
    return () => {
      this.stateListeners.delete(cb);
    };
  }

  public onEvent<K extends ServerEventType>(type: K, cb: EventListener<K>): () => void {
    let listeners = this.eventListeners.get(type);
    if (!listeners) {
      listeners = new Set();
      this.eventListeners.set(type, listeners);
    }
    const wrapped = cb as (payload: unknown) => void;
    listeners.add(wrapped);
    return () => {
      listeners?.delete(wrapped);
    };
  }

  public onLeave(cb: LeaveListener): () => void {
    this.leaveListeners.add(cb);
    return () => {
      this.leaveListeners.delete(cb);
    };
  }

  public onError(cb: ErrorListener): () => void {
    this.errorListeners.add(cb);
    return () => {
      this.errorListeners.delete(cb);
    };
  }

  public send<K extends ClientMessageType>(type: K, payload: ClientMessageMap[K]): void {
    if (!this.room) {
      return;
    }
    this.room.send(type, payload);
  }

  public sendSetProfile(name: string): void {
    this.send(CLIENT_MESSAGE.SET_PROFILE, { name });
  }

  public sendSetTeam(team: TeamId): void {
    this.send(CLIENT_MESSAGE.SET_TEAM, { team });
  }

  public sendSetLoadout(weaponId: WeaponId, skinId?: SkinId): void {
    this.send(CLIENT_MESSAGE.SET_LOADOUT, { weaponId, skinId });
  }

  public sendSetReady(ready: boolean): void {
    this.send(CLIENT_MESSAGE.SET_READY, { ready });
  }

  public sendSetSettings(settings: SetSettingsMessage): void {
    this.send(CLIENT_MESSAGE.SET_SETTINGS, settings);
  }

  public sendEnrollAppearance(appearance: EnrollAppearanceMessage): void {
    this.send(CLIENT_MESSAGE.ENROLL_APPEARANCE, appearance);
  }

  public sendStartMatch(force?: boolean): void {
    this.send(CLIENT_MESSAGE.START_MATCH, { force });
  }

  public sendRematch(keepTeams?: boolean): void {
    this.send(CLIENT_MESSAGE.REMATCH, { keepTeams });
  }

  public sendFire(payload: FireMessage): void {
    this.send(CLIENT_MESSAGE.FIRE, payload);
  }

  public sendHitClaim(payload: HitClaimMessage): void {
    this.send(CLIENT_MESSAGE.HIT_CLAIM, payload);
  }

  public sendReload(weaponId: WeaponId): void {
    this.send(CLIENT_MESSAGE.RELOAD, { weaponId });
  }

  public sendSonarPulse(timestamp = Date.now()): void {
    this.send(CLIENT_MESSAGE.SONAR_PULSE, { timestamp });
  }

  public sendGyroHeading(yawDeg: number, pitchDeg?: number, timestamp = Date.now()): void {
    this.send(CLIENT_MESSAGE.GYRO_HEADING, { yawDeg, pitchDeg, timestamp });
  }

  private async attachRoom(room: Room): Promise<RoomStateDTO> {
    this.room = room;
    this.saveSession(room);

    // Register all ServerEvent channels
    const eventTypes = Object.values(SERVER_EVENT) as ServerEventType[];
    for (const eventType of eventTypes) {
      room.onMessage(eventType, (payload: unknown) => {
        const listeners = this.eventListeners.get(eventType);
        if (!listeners) return;
        for (const listener of listeners) {
          listener(payload);
        }
      });
    }

    room.onError((code, message) => {
      for (const listener of this.errorListeners) {
        listener(code, message);
      }
    });

    room.onReconnect(() => {
      this.saveSession(room);
    });

    room.onLeave((code) => {
      if (this.room === room) {
        this.room = null;
        this.latestState = null;
      }
      // Clear token on normal consented close (1000 or 4000)
      if (code === 1000 || code === 4000) {
        this.clearSavedSession();
      }
      for (const listener of this.leaveListeners) {
        listener(code);
      }
    });

    // Wait for first synchronized state patch before resolving connect promise
    const initialState = await new Promise<RoomStateDTO>((resolve) => {
      let resolved = false;
      const emit = (rawState: unknown) => {
        const dto = toRoomStateDTO(rawState, room.roomId);
        this.latestState = dto;
        this.saveRoomCode(dto.roomCode);
        for (const listener of this.stateListeners) {
          listener(dto);
        }
        if (!resolved && dto.roomCode) {
          resolved = true;
          resolve(dto);
        }
      };

      room.onStateChange((state) => {
        emit(state);
      });

      // Fallback if state was already populated immediately on join
      if (room.state && (room.state as Record<string, unknown>).roomCode) {
        emit(room.state);
      } else {
        setTimeout(() => {
          if (!resolved) {
            resolved = true;
            const dto = toRoomStateDTO(room.state, room.roomId);
            this.latestState = dto;
            resolve(dto);
          }
        }, 1500);
      }
    });

    return initialState;
  }

  private saveSession(room: Room): void {
    const storage = safeSessionStorage();
    if (!storage) return;
    try {
      if (room.reconnectionToken) {
        storage.setItem(RECONNECT_TOKEN_KEY, room.reconnectionToken);
      }
    } catch {
      // Ignore quota errors
    }
  }

  private saveRoomCode(code: string): void {
    if (!code) return;
    const storage = safeSessionStorage();
    if (!storage) return;
    try {
      storage.setItem(RECONNECT_ROOM_CODE_KEY, code);
    } catch {
      // Ignore quota errors
    }
  }

  private clearSavedSession(): void {
    const storage = safeSessionStorage();
    if (!storage) return;
    try {
      storage.removeItem(RECONNECT_TOKEN_KEY);
      storage.removeItem(RECONNECT_ROOM_CODE_KEY);
    } catch {
      // Ignore errors
    }
  }
}
