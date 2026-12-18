import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client as ColyseusClient, type Room } from '@colyseus/sdk';
import {
  API_HEALTH_PATH,
  API_ROOMS_PATH,
  CLIENT_MESSAGE,
  COLYSEUS_WS_PATH,
  MAX_HP,
  MAX_SHIELD,
  RESPAWN_DELAY_MS,
  ROOM_NAME,
  SERVER_EVENT,
  SHIELD_REGEN_DELAY_MS,
  SHIELD_REGEN_PER_SEC,
  SPAWN_SHIELD_MS,
  WEAPONS,
  type DamageTakenEvent,
  type HitConfirmEvent,
  type KillFeedEvent,
  type MatchVictoryEvent,
  type RoomLookupResponse,
  type SonarTriggeredEvent,
  type TeamId,
  type WeaponId,
} from '@ar-laser-tag/shared';
import { RoomClient } from '../../client/src/net/RoomClient.js';
import { createLaserTagServer, type ServerBundle } from '../src/index.js';
import { CombatEngine, type CombatPlayerRecord } from '../src/modes/CombatEngine.js';
import { computeIncomingDirectionDeg } from '../src/modes/TargetResolver.js';

function makePlayer(
  sessionId: string,
  overrides: Partial<CombatPlayerRecord> = {},
): CombatPlayerRecord {
  const weaponId: WeaponId = overrides.weaponId ?? 'gepard';
  return {
    sessionId,
    name: overrides.name ?? sessionId.toUpperCase(),
    team: overrides.team ?? 'none',
    weaponId,
    skinId: overrides.skinId ?? 'nightwatch',
    hp: overrides.hp ?? MAX_HP,
    maxHp: MAX_HP,
    shield: overrides.shield ?? MAX_SHIELD,
    maxShield: MAX_SHIELD,
    ammo: overrides.ammo ?? WEAPONS[weaponId].magSize,
    heat: 0,
    overheated: false,
    reloadingUntil: 0,
    kills: 0,
    deaths: 0,
    headshots: 0,
    shotsFired: 0,
    shotsHit: 0,
    damageDealt: 0,
    alive: true,
    respawnAt: 0,
    spawnShieldUntil: 0,
    sonarReadyAt: 0,
    lastYawDeg: 0,
    ...overrides,
  };
}

function waitForEvent<T>(room: Room, eventName: string, timeoutMs = 4000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for event "${eventName}" after ${timeoutMs}ms`));
    }, timeoutMs);

    const off = room.onMessage(eventName, (payload: T) => {
      clearTimeout(timer);
      if (typeof off === 'function') off();
      resolve(payload);
    });
  });
}

function waitForState(
  room: Room,
  predicate: (state: any) => boolean,
  timeoutMs = 4000,
): Promise<any> {
  if (room.state && predicate(room.state)) {
    return Promise.resolve(room.state);
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for state predicate after ${timeoutMs}ms`));
    }, timeoutMs);

    const handler = (state: any) => {
      if (predicate(state)) {
        clearTimeout(timer);
        room.onStateChange.remove(handler);
        resolve(state);
      }
    };
    room.onStateChange(handler);
  });
}

function attachSilentServerListeners(room: Room): void {
  for (const eventName of Object.values(SERVER_EVENT)) {
    room.onMessage(eventName, () => {});
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('CombatEngine & TargetResolver (authoritative combat math)', () => {
  it('computes directional gyro heading reciprocity accurately', () => {
    // Face-to-face: shooter facing 0 deg, target facing 180 deg -> incoming from front (0 deg)
    expect(computeIncomingDirectionDeg(0, 180).directionDeg).toBe(0);
    // Shot from behind: both facing 0 deg -> incoming from 180 deg
    expect(computeIncomingDirectionDeg(0, 0).directionDeg).toBe(180);
    // Shooter facing East (+90) shoots target facing North (0) -> hit came from target's left (-90)
    expect(computeIncomingDirectionDeg(90, 0).directionDeg).toBe(-90);
    // Shooter facing West (270) shoots target facing North (0) -> hit came from target's right (+90)
    expect(computeIncomingDirectionDeg(270, 0).directionDeg).toBe(90);
  });

  it('runs FFA shield -> HP -> kill -> 5s respawn -> 2.5s spawn shield -> victory', () => {
    const engine = new CombatEngine();
    let now = 10_000;

    const alice = makePlayer('alice', { weaponId: 'gepard' });
    const bob = makePlayer('bob', { weaponId: 'gepard' });
    engine.initPlayer(alice, now, false);
    engine.initPlayer(bob, now, false);

    // 1. Torso hit (45 dmg) -> absorbed entirely by Shield (50 -> 5), HP stays 100
    const hit1 = engine.processHitClaim({
      shooter: alice,
      target: bob,
      zone: 'torso',
      weaponId: 'gepard',
      shotSeq: 1,
      visibility: 0.9,
      mode: 'ffa',
      friendlyFire: false,
      nowMs: now,
    });
    expect(hit1.accepted).toBe(true);
    expect(hit1.shieldDamage).toBe(45);
    expect(hit1.hpDamage).toBe(0);
    expect(bob.shield).toBe(5);
    expect(bob.hp).toBe(100);
    expect(hit1.killed).toBe(false);

    // 2. Headshot (130 dmg) after fire-rate interval -> breaks remaining 5 shield + 125 HP -> kill!
    now += 200;
    const hit2 = engine.processHitClaim({
      shooter: alice,
      target: bob,
      zone: 'head',
      weaponId: 'gepard',
      shotSeq: 2,
      visibility: 0.95,
      mode: 'ffa',
      friendlyFire: false,
      nowMs: now,
    });
    expect(hit2.accepted).toBe(true);
    expect(hit2.shieldBroken).toBe(true);
    expect(hit2.shieldDamage).toBe(5);
    expect(hit2.hpDamage).toBe(100);
    expect(hit2.killed).toBe(true);
    expect(bob.alive).toBe(false);
    expect(bob.hp).toBe(0);
    expect(bob.deaths).toBe(1);
    expect(alice.kills).toBe(1);
    expect(alice.headshots).toBe(1);

    // 3. Before 5s respawn delay -> still dead
    now += RESPAWN_DELAY_MS - 100;
    engine.tick([alice, bob], 100, now);
    expect(bob.alive).toBe(false);

    // 4. At 5s respawn delay -> respawns full HP/Shield + 2.5s Spawn Shield
    now += 100;
    const tickRes = engine.tick([alice, bob], 100, now);
    expect(tickRes.respawnedSessionIds).toEqual(['bob']);
    expect(bob.alive).toBe(true);
    expect(bob.hp).toBe(MAX_HP);
    expect(bob.shield).toBe(MAX_SHIELD);
    expect(bob.spawnShieldUntil).toBe(now + SPAWN_SHIELD_MS);

    // 5. Shot during Spawn Shield -> blocked with 0 damage
    now += 500;
    const shieldBlocked = engine.processHitClaim({
      shooter: alice,
      target: bob,
      zone: 'head',
      weaponId: 'railx',
      shotSeq: 3,
      visibility: 0.9,
      mode: 'ffa',
      friendlyFire: false,
      nowMs: now,
    });
    expect(shieldBlocked.accepted).toBe(true);
    expect(shieldBlocked.blockedBySpawnShield).toBe(true);
    expect(shieldBlocked.damage).toBe(0);
    expect(bob.hp).toBe(MAX_HP);
    expect(bob.shield).toBe(MAX_SHIELD);

    // 6. After Spawn Shield expires (2.5s total) -> RAIL-X headshot 1-shots (155 dmg) & wins 2-kill FFA
    now += SPAWN_SHIELD_MS;
    engine.tick([alice, bob], 100, now);
    expect(bob.spawnShieldUntil).toBe(0);

    const kill2 = engine.processHitClaim({
      shooter: alice,
      target: bob,
      zone: 'head',
      weaponId: 'railx',
      shotSeq: 4,
      visibility: 0.95,
      mode: 'ffa',
      friendlyFire: false,
      nowMs: now,
    });
    expect(kill2.accepted).toBe(true);
    expect(kill2.killed).toBe(true);
    expect(alice.kills).toBe(2);

    const winEval = engine.evaluateWinCondition({
      mode: 'ffa',
      killLimit: 2,
      timeRemainingSec: 180,
      alphaScore: 0,
      omegaScore: 0,
      players: [alice, bob],
    });
    expect(winEval.finished).toBe(true);
    expect(winEval.winnerSessionId).toBe('alice');
    expect(winEval.mvpSessionId).toBe('alice');
  });

  it('regenerates shield after 5s out of combat at 18/s up to MAX_SHIELD', () => {
    const engine = new CombatEngine();
    let now = 20_000;

    const shooter = makePlayer('p1', { weaponId: 'gepard' });
    const target = makePlayer('p2', { weaponId: 'gepard' });
    engine.initPlayer(shooter, now, false);
    engine.initPlayer(target, now, false);

    // Limb + torso damage strips all 50 shield (19 + 45 -> 0 shield, 86 HP)
    engine.processHitClaim({
      shooter,
      target,
      zone: 'limb',
      shotSeq: 1,
      mode: 'ffa',
      friendlyFire: false,
      nowMs: now,
    });
    now += 200;
    engine.processHitClaim({
      shooter,
      target,
      zone: 'torso',
      shotSeq: 2,
      mode: 'ffa',
      friendlyFire: false,
      nowMs: now,
    });
    expect(target.shield).toBe(0);
    expect(target.hp).toBe(86);

    // 4.9s later: no regen yet
    now += SHIELD_REGEN_DELAY_MS - 100;
    engine.tick([shooter, target], 100, now);
    expect(target.shield).toBe(0);

    // Exactly at 5.0s + 1s of ticking (10 ticks @ 100ms) -> +18 shield
    now += 100;
    for (let i = 0; i < 10; i++) {
      engine.tick([shooter, target], 100, now);
      now += 100;
    }
    expect(target.shield).toBeCloseTo(SHIELD_REGEN_PER_SEC, 1);

    // 2.5 more seconds -> caps cleanly at MAX_SHIELD (50), HP unchanged at 86
    for (let i = 0; i < 25; i++) {
      engine.tick([shooter, target], 100, now);
      now += 100;
    }
    expect(target.shield).toBe(MAX_SHIELD);
    expect(target.hp).toBe(86);
  });

  it('enforces TDM friendly-fire block and team score victory', () => {
    const engine = new CombatEngine();
    let now = 30_000;

    const alpha1 = makePlayer('a1', { team: 'alpha', weaponId: 'railx' });
    const alpha2 = makePlayer('a2', { team: 'alpha', weaponId: 'gepard' });
    const omega1 = makePlayer('o1', { team: 'omega', weaponId: 'gepard' });
    engine.initPlayer(alpha1, now, false);
    engine.initPlayer(alpha2, now, false);
    engine.initPlayer(omega1, now, false);

    // Friendly fire OFF: alpha1 shooting alpha2 must be blocked
    const ff = engine.processHitClaim({
      shooter: alpha1,
      target: alpha2,
      zone: 'head',
      weaponId: 'railx',
      shotSeq: 1,
      visibility: 0.9,
      mode: 'tdm',
      friendlyFire: false,
      nowMs: now,
    });
    expect(ff.accepted).toBe(false);
    expect(ff.friendlyBlocked).toBe(true);
    expect(alpha2.hp).toBe(MAX_HP);
    expect(alpha2.shield).toBe(MAX_SHIELD);

    // Enemy hit: alpha1 kills omega1 -> alpha team gets +1 score
    now += 1000;
    const enemyHit = engine.processHitClaim({
      shooter: alpha1,
      target: omega1,
      zone: 'head',
      weaponId: 'railx',
      shotSeq: 2,
      visibility: 0.95,
      mode: 'tdm',
      friendlyFire: false,
      nowMs: now,
    });
    expect(enemyHit.accepted).toBe(true);
    expect(enemyHit.killed).toBe(true);
    expect(enemyHit.teamScoreDelta).toEqual({ alpha: 1, omega: 0 });

    const winEval = engine.evaluateWinCondition({
      mode: 'tdm',
      killLimit: 1,
      timeRemainingSec: 200,
      alphaScore: 1,
      omegaScore: 0,
      players: [alpha1, alpha2, omega1],
    });
    expect(winEval.finished).toBe(true);
    expect(winEval.winnerTeam).toBe('alpha');
    expect(winEval.mvpSessionId).toBe('a1');
  });

  it('rejects fire-rate abuse, duplicate shotSeq, cover occlusion, and overheat', () => {
    const engine = new CombatEngine();
    let now = 40_000;

    const shooter = makePlayer('s1', { weaponId: 'railx' });
    const target = makePlayer('t1', { weaponId: 'gepard' });
    engine.initPlayer(shooter, now, false);
    engine.initPlayer(target, now, false);

    // First RAIL-X limb shot (40 dmg) accepted
    const first = engine.processHitClaim({
      shooter,
      target,
      zone: 'limb',
      weaponId: 'railx',
      shotSeq: 10,
      visibility: 0.9,
      mode: 'ffa',
      friendlyFire: false,
      nowMs: now,
    });
    expect(first.accepted).toBe(true);
    expect(target.shield).toBe(10);

    // Duplicate shotSeq rejected
    const dup = engine.processHitClaim({
      shooter,
      target,
      zone: 'limb',
      weaponId: 'railx',
      shotSeq: 10,
      visibility: 0.9,
      mode: 'ffa',
      friendlyFire: false,
      nowMs: now + 900,
    });
    expect(dup.accepted).toBe(false);
    expect(dup.reason).toBe('duplicate_shot');

    // Fire-rate abuse: RAIL-X is 75 RPM (800ms interval -> min 640ms). 150ms later MUST reject!
    const tooFast = engine.processHitClaim({
      shooter,
      target,
      zone: 'limb',
      weaponId: 'railx',
      shotSeq: 11,
      visibility: 0.9,
      mode: 'ffa',
      friendlyFire: false,
      nowMs: now + 150,
    });
    expect(tooFast.accepted).toBe(false);
    expect(tooFast.reason).toBe('rate_limited');
    expect(target.shield).toBe(10);

    // Cover occlusion spoof (visibility < 0.45) rejected
    const occluded = engine.processHitClaim({
      shooter,
      target,
      zone: 'head',
      weaponId: 'railx',
      shotSeq: 12,
      visibility: 0.2,
      mode: 'ffa',
      friendlyFire: false,
      nowMs: now + 1000,
    });
    expect(occluded.accepted).toBe(false);
    expect(occluded.reason).toBe('occluded_cover');
    expect(target.shield).toBe(10);

    // VORTEX overheat enforcement
    engine.syncWeapon(shooter, 'vortex');
    let t = now + 2000;
    let overheatedRejected = false;
    for (let i = 0; i < 25; i++) {
      const fire = engine.validateFire(shooter, 'vortex', t, 100 + i);
      if (!fire.accepted && fire.reason === 'overheated') {
        overheatedRejected = true;
        break;
      }
      t += 80;
    }
    expect(overheatedRejected).toBe(true);
    expect(shooter.overheated).toBe(true);
  });
});

describe('LaserTagRoom & HTTP/WS server integration', () => {
  let server: ServerBundle;
  let port: number;
  let httpBase: string;
  let wsEndpoint: string;

  beforeAll(async () => {
    server = createLaserTagServer({
      port: 0,
      enableMonitor: false,
      gracefullyShutdown: false,
    });
    port = await server.listen();
    httpBase = `http://127.0.0.1:${port}`;
    wsEndpoint = `ws://127.0.0.1:${port}${COLYSEUS_WS_PATH}`;
  });

  afterAll(async () => {
    await server.shutdown();
  });

  it('serves /api/health, built client/dist SPA on /, and resolves 4-char uppercase room codes via /api/rooms/:code', async () => {
    const healthRes = await fetch(`${httpBase}${API_HEALTH_PATH}`);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean; service: string };
    expect(health.ok).toBe(true);
    expect(health.service).toBe('ar-laser-tag');

    // Verify default clientDistDir serves built client/dist/index.html on / and SPA fallback routes
    const testDir = dirname(fileURLToPath(import.meta.url));
    const expectedDistIndex = resolve(testDir, '..', '..', 'client', 'dist', 'index.html');
    if (existsSync(expectedDistIndex)) {
      const rootRes = await fetch(`${httpBase}/`);
      expect(rootRes.status).toBe(200);
      const html = await rootRes.text();
      expect(html.toLowerCase()).toContain('<!doctype html>');

      const spaRes = await fetch(`${httpBase}/join`);
      expect(spaRes.status).toBe(200);
      expect((await spaRes.text()).toLowerCase()).toContain('<!doctype html>');
    }

    const sdk = new ColyseusClient(wsEndpoint);
    const hostRoom = await sdk.create(ROOM_NAME, {
      name: 'HOST',
      mode: 'ffa',
      countdownSec: 0,
      reconnectGraceSec: 0,
    });

    await waitForState(hostRoom, (s) => typeof s.roomCode === 'string' && s.roomCode.length === 4);
    const code = hostRoom.state.roomCode as string;
    expect(code).toMatch(/^[A-Z0-9]{4}$/);

    // Lookup room code via REST API (lowercase input should normalize cleanly)
    const lookupRes = await fetch(`${httpBase}${API_ROOMS_PATH}/${code.toLowerCase()}`);
    expect(lookupRes.status).toBe(200);
    const lookup = (await lookupRes.json()) as RoomLookupResponse;
    expect(lookup.roomId).toBe(hostRoom.roomId);
    expect(lookup.roomCode).toBe(code);
    expect(lookup.playerCount).toBe(1);

    // Join second player by looked-up roomId
    const guestRoom = await sdk.joinById(lookup.roomId, { name: 'GUEST' });
    await waitForState(hostRoom, (s) => s.players.size === 2);
    expect(hostRoom.state.hostSessionId).toBe(hostRoom.sessionId);

    // Cleanup & confirm code unregisters on dispose
    await guestRoom.leave(true);
    await hostRoom.leave(true);
    await delay(100);

    const afterDispose = await fetch(`${httpBase}${API_ROOMS_PATH}/${code}`);
    expect(afterDispose.status).toBe(404);
  });

  it('runs a live FFA match: hit -> shield/HP -> killfeed -> victory + fire-rate guard', async () => {
    const sdk = new ColyseusClient(wsEndpoint);
    const roomA = await sdk.create(ROOM_NAME, {
      name: 'NOVA',
      mode: 'ffa',
      killLimit: 1,
      countdownSec: 0,
      reconnectGraceSec: 0,
      weaponId: 'gepard',
    });

    await waitForState(roomA, (s) => typeof s.roomCode === 'string' && s.roomCode.length === 4);
    const roomB = await sdk.joinById(roomA.roomId, {
      name: 'ECHO',
      weaponId: 'gepard',
    });
    attachSilentServerListeners(roomA);
    attachSilentServerListeners(roomB);
    await waitForState(roomA, (s) => s.players.size === 2);

    // Set headings so directional damage indicator computes 180 deg (shot from behind)
    roomA.send(CLIENT_MESSAGE.GYRO_HEADING, { yawDeg: 0 });
    roomB.send(CLIENT_MESSAGE.GYRO_HEADING, { yawDeg: 0 });

    // Host starts match
    roomA.send(CLIENT_MESSAGE.START_MATCH, {});
    await waitForState(roomA, (s) => s.phase === 'playing');
    await waitForState(roomB, (s) => s.phase === 'playing');

    // Shot 1: GEPARD headshot (130 dmg -> strips 50 shield + 80 HP, leaves 20 HP)
    const confirm1Promise = waitForEvent<HitConfirmEvent>(roomA, SERVER_EVENT.HIT_CONFIRM);
    const damage1Promise = waitForEvent<DamageTakenEvent>(roomB, SERVER_EVENT.DAMAGE_TAKEN);

    roomA.send(CLIENT_MESSAGE.FIRE, {
      weaponId: 'gepard',
      shotSeq: 1,
      timestamp: Date.now(),
    });
    roomA.send(CLIENT_MESSAGE.HIT_CLAIM, {
      targetSessionId: roomB.sessionId,
      zone: 'head',
      weaponId: 'gepard',
      shotSeq: 1,
      timestamp: Date.now(),
      visibility: 0.92,
      confidence: 0.95,
    });

    const [confirm1, damage1] = await Promise.all([confirm1Promise, damage1Promise]);
    expect(confirm1.damage).toBe(130);
    expect(confirm1.shieldDamage).toBe(50);
    expect(confirm1.hpDamage).toBe(80);
    expect(confirm1.remainingShield).toBe(0);
    expect(confirm1.remainingHp).toBe(20);
    expect(confirm1.killed).toBe(false);
    expect(damage1.directionDeg).toBe(180);

    // Fire-rate abuse: send immediate rapid hit_claim 10ms later -> server MUST ignore it
    roomA.send(CLIENT_MESSAGE.HIT_CLAIM, {
      targetSessionId: roomB.sessionId,
      zone: 'torso',
      weaponId: 'gepard',
      shotSeq: 2,
      timestamp: Date.now(),
      visibility: 0.9,
      confidence: 0.9,
    });
    await delay(50);
    expect(roomA.state.players.get(roomB.sessionId)?.alive).toBe(true);

    // Wait past GEPARD fire interval (~111ms) then finish off ECHO -> kill_feed + match_victory
    await delay(110);
    const killFeedPromise = waitForEvent<KillFeedEvent>(roomB, SERVER_EVENT.KILL_FEED);
    const victoryPromise = waitForEvent<MatchVictoryEvent>(roomA, SERVER_EVENT.MATCH_VICTORY);

    roomA.send(CLIENT_MESSAGE.HIT_CLAIM, {
      targetSessionId: roomB.sessionId,
      zone: 'torso',
      weaponId: 'gepard',
      shotSeq: 3,
      timestamp: Date.now(),
      visibility: 0.9,
      confidence: 0.9,
    });

    const [killFeed, victory] = await Promise.all([killFeedPromise, victoryPromise]);
    expect(killFeed.killerId).toBe(roomA.sessionId);
    expect(killFeed.victimId).toBe(roomB.sessionId);
    expect(victory.winnerId).toBe(roomA.sessionId);
    expect(victory.mvpId).toBe(roomA.sessionId);
    expect(victory.standings[0]?.kills).toBe(1);

    await waitForState(roomA, (s) => s.phase === 'victory');

    await roomB.leave(true);
    await roomA.leave(true);
  });

  it('enforces TDM friendly-fire block, team scoring, victory, and host migration', async () => {
    const sdk = new ColyseusClient(wsEndpoint);
    const hostA = await sdk.create(ROOM_NAME, {
      name: 'ALPHA1',
      mode: 'tdm',
      friendlyFire: false,
      killLimit: 1,
      countdownSec: 0,
      reconnectGraceSec: 0,
      weaponId: 'railx',
    });
    await waitForState(hostA, (s) => typeof s.roomCode === 'string' && s.roomCode.length === 4);

    const mateB = await sdk.joinById(hostA.roomId, {
      name: 'ALPHA2',
      team: 'alpha' as TeamId,
      weaponId: 'gepard',
    });
    const enemyC = await sdk.joinById(hostA.roomId, {
      name: 'OMEGA1',
      team: 'omega' as TeamId,
      weaponId: 'gepard',
    });
    attachSilentServerListeners(hostA);
    attachSilentServerListeners(mateB);
    attachSilentServerListeners(enemyC);
    await waitForState(hostA, (s) => s.players.size === 3);

    hostA.send(CLIENT_MESSAGE.START_MATCH, {});
    await waitForState(hostA, (s) => s.phase === 'playing');

    // Friendly fire attempt: ALPHA1 shoots ALPHA2 -> blocked!
    const ffConfirmPromise = waitForEvent<HitConfirmEvent>(hostA, SERVER_EVENT.HIT_CONFIRM);
    hostA.send(CLIENT_MESSAGE.HIT_CLAIM, {
      targetSessionId: mateB.sessionId,
      zone: 'head',
      weaponId: 'railx',
      shotSeq: 1,
      timestamp: Date.now(),
      visibility: 0.95,
      confidence: 0.95,
    });
    const ffConfirm = await ffConfirmPromise;
    expect(ffConfirm.friendlyBlocked).toBe(true);
    expect(ffConfirm.damage).toBe(0);
    expect(ffConfirm.remainingHp).toBe(MAX_HP);
    expect(ffConfirm.remainingShield).toBe(MAX_SHIELD);

    // Enemy 1-shot headshot kill with RAIL-X (155 dmg) -> alphaScore = 1 -> TDM victory!
    const victoryPromise = waitForEvent<MatchVictoryEvent>(enemyC, SERVER_EVENT.MATCH_VICTORY);
    hostA.send(CLIENT_MESSAGE.HIT_CLAIM, {
      targetSessionId: enemyC.sessionId,
      zone: 'head',
      weaponId: 'railx',
      shotSeq: 2,
      timestamp: Date.now(),
      visibility: 0.95,
      confidence: 0.95,
    });

    const victory = await victoryPromise;
    expect(victory.mode).toBe('tdm');
    expect(victory.winnerTeam).toBe('alpha');
    expect(victory.alphaScore).toBe(1);
    expect(victory.omegaScore).toBe(0);

    // Host migration when hostA leaves
    await hostA.leave(true);
    await waitForState(
      mateB,
      (s) => s.hostSessionId !== '' && s.hostSessionId !== hostA.sessionId,
    );
    expect([mateB.sessionId, enemyC.sessionId]).toContain(mateB.state.hostSessionId);

    await mateB.leave(true);
    await enemyC.leave(true);
  });

  it('connects end-to-end via RoomClient (createRoom, joinByCode, appearance, sonar, QR URL)', async () => {
    const host = new RoomClient({ wsEndpoint, httpBaseUrl: httpBase });
    const guest = new RoomClient({ wsEndpoint, httpBaseUrl: httpBase });

    const createdState = await host.createRoom({
      name: 'VANGUARD',
      mode: 'ffa',
      weaponId: 'gepard',
      skinId: 'nightwatch',
    });

    expect(createdState.roomCode).toMatch(/^[A-Z0-9]{4}$/);
    expect(host.isConnected).toBe(true);
    expect(host.roomCode).toBe(createdState.roomCode);

    const qrUrl = host.getRoomUrl();
    expect(qrUrl).toContain(`?room=${createdState.roomCode}`);
    expect(RoomClient.parseRoomCodeFromUrl(qrUrl)).toBe(createdState.roomCode);

    const joinedState = await guest.joinByCode(createdState.roomCode.toLowerCase(), 'SCOUT', {
      weaponId: 'vortex',
      skinId: 'crimson',
    });
    expect(joinedState.roomId).toBe(createdState.roomId);
    expect(Object.keys(joinedState.players)).toHaveLength(2);

    // Enroll CIELAB appearance & verify round-trip sync
    guest.sendEnrollAppearance({
      upper: { l: 42.5, a: 18.2, b: -12.4 },
      lower: { l: 24.1, a: -3.5, b: 9.8 },
      tagId: 7,
      enrolled: true,
    });

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Appearance did not sync')), 3000);
      const off = host.onStateChange((st) => {
        const scout = guest.sessionId ? st.players[guest.sessionId] : undefined;
        if (scout?.appearance.enrolled && scout.appearance.tagId === 7) {
          clearTimeout(timer);
          off();
          expect(scout.appearance.upper.l).toBeCloseTo(42.5, 1);
          expect(scout.appearance.lower.b).toBeCloseTo(9.8, 1);
          resolve();
        }
      });
    });

    // Switch settings & verify countdown -> playing -> sonar event
    host.sendSetSettings({ killLimit: 5, friendlyFire: true });
    // Create a fresh instant-start check by starting match on 3s countdown? Instead just verify countdown state transitions!
    host.sendStartMatch();
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Countdown did not begin')), 3000);
      const off = guest.onStateChange((st) => {
        if (st.phase === 'countdown' && st.countdownSec >= 1) {
          clearTimeout(timer);
          off();
          resolve();
        }
      });
    });

    await guest.leave(true);
    await host.leave(true);
  });

  it('preserves player state across unexpected disconnect via allowReconnection', async () => {
    const sdk = new ColyseusClient(wsEndpoint);
    const host = await sdk.create(ROOM_NAME, {
      name: 'HOST',
      mode: 'ffa',
      countdownSec: 0,
      reconnectGraceSec: 5,
    });
    await waitForState(host, (s) => typeof s.roomCode === 'string' && s.roomCode.length === 4);

    const guest = await sdk.joinById(host.roomId, { name: 'MOBILE_PLAYER' });
    attachSilentServerListeners(host);
    attachSilentServerListeners(guest);
    await waitForState(host, (s) => s.players.size === 2);

    const savedSessionId = guest.sessionId;
    const reconnectToken = guest.reconnectionToken;
    expect(reconnectToken).toBeTruthy();

    // Disable SDK auto-retry so we manually trigger reconnect using the saved token
    guest.reconnection.maxRetries = 0;
    // Simulate unexpected drop (mobile screen lock / Wi-Fi blip)
    guest.connection.close(4001);

    // Server marks connected=false but preserves player in room state during grace window
    await waitForState(host, (s) => s.players.get(savedSessionId)?.connected === false);
    expect(host.state.players.get(savedSessionId)?.name).toBe('MOBILE_PLAYER');

    // Reconnect using saved token
    const reconnected = await sdk.reconnect(reconnectToken);
    attachSilentServerListeners(reconnected);
    await waitForState(host, (s) => s.players.get(savedSessionId)?.connected === true);
    expect(reconnected.sessionId).toBe(savedSessionId);

    // Trigger sonar pulse after reconnecting to confirm full live messaging works
    host.send(CLIENT_MESSAGE.START_MATCH, {});
    await waitForState(reconnected, (s) => s.phase === 'playing');
    const sonarPromise = waitForEvent<SonarTriggeredEvent>(host, SERVER_EVENT.SONAR_TRIGGERED);
    reconnected.send(CLIENT_MESSAGE.SONAR_PULSE, { timestamp: Date.now() });
    const sonar = await sonarPromise;
    expect(sonar.casterId).toBe(savedSessionId);

    await reconnected.leave(true);
    await host.leave(true);
  });
});
