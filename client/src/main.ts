import './styles/main.css';

import * as THREE from 'three';
import { BloomEffect, EffectComposer, EffectPass, RenderPass } from 'postprocessing';
import {
  DEFAULT_SKIN_ID,
  DEFAULT_WEAPON_ID,
  FFA_KILL_LIMIT,
  MATCH_DURATION_SEC,
  MAX_HP,
  MAX_SHIELD,
  RESPAWN_DELAY_MS,
  SHIELD_REGEN_DELAY_MS,
  SHIELD_REGEN_PER_SEC,
  SONAR_COOLDOWN_MS,
  SONAR_DURATION_MS,
  SPAWN_SHIELD_MS,
  WEAPON_IDS,
  WEAPONS,
  getShotIntervalMs,
  type AppearanceSignature,
  type DamageTakenEvent,
  type HitConfirmEvent,
  type KillFeedEvent,
  type MatchVictoryEvent,
  type RoomStateDTO,
  type SkinId,
  type TeamId,
  type WeaponId,
} from '@ar-laser-tag/shared';

import {
  AprilTagTracker,
  CameraManager,
  CyanArEdgeEffect,
  HitboxSystem,
  MobileSensorRig,
  PlayerIdentifier,
  PoseTracker,
  findOutfitCollisions,
  renderAprilTagBadgeCanvas,
  type IdentifiedPose,
  type NormalizedBox,
} from './ar';
import { RoomClient } from './net';
import { ImpactVfx } from './game/ImpactVfx';
import { SoundEngine } from './game/SoundEngine';
import { SoloBotSpawner, type SoloMatchSummary } from './game/SoloBotSpawner';
import { WeaponViewmodel } from './game/WeaponViewmodel';
import {
  CombatHud,
  type ArEdgePreset,
  type HudDebugHitbox,
  type HudTargetBox,
} from './ui/CombatHud';
import { LobbyScreen, type OutfitCameraPreviewInfo } from './ui/LobbyScreen';
import { VictoryLoadout } from './ui/VictoryLoadout';

type AppMode = 'lobby' | 'solo' | 'multiplayer' | 'victory';

const BASE_CAMERA_FOV = 62;
const MULTI_KILL_WINDOW_MS = 6000;
const HIT_COMBO_WINDOW_MS = 1600;

interface LocalWeaponRuntime {
  ammo: number;
  heat: number;
  overheated: boolean;
  reloading: boolean;
  reloadStartMs: number;
  reloadDurationMs: number;
  lastShotMs: number;
  firingHeld: boolean;
  charging: boolean;
  chargeStartMs: number;
  shotSeq: number;
}

interface SoloPlayerRuntime {
  hp: number;
  shield: number;
  alive: boolean;
  lastDamagedMs: number;
  respawnAtMs: number;
  spawnShieldUntilMs: number;
  lastKillerName: string;
}

class ArLaserTagApp {
  private readonly appRoot: HTMLElement;

  // Core Three.js + Postprocessing
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly composer: EffectComposer;
  private readonly arEdgeEffect: CyanArEdgeEffect;
  private readonly bloomEffect: BloomEffect;

  // AR, Sensors, CV, AprilTag, Netcode
  private readonly cameraManager: CameraManager;
  private readonly sensorRig: MobileSensorRig;
  private readonly poseTracker: PoseTracker;
  private readonly hitboxSystem: HitboxSystem;
  private readonly playerIdentifier: PlayerIdentifier;
  private readonly aprilTagTracker: AprilTagTracker;
  private readonly roomClient: RoomClient;

  // Game, VFX & Audio
  private readonly sound: SoundEngine;
  private readonly viewmodel: WeaponViewmodel;
  private readonly impactVfx: ImpactVfx;
  private readonly soloBots: SoloBotSpawner;

  // UI Screens
  private readonly lobby: LobbyScreen;
  private readonly hud: CombatHud;
  private readonly victory: VictoryLoadout;

  // Application state
  private appMode: AppMode = 'lobby';
  private lastActivePlayMode: 'solo' | 'multiplayer' = 'solo';
  private playerName = 'OPERATIVE';
  private weaponId: WeaponId = DEFAULT_WEAPON_ID;
  private skinId: SkinId = DEFAULT_SKIN_ID;
  private adsActive = false;
  private arInitialized = false;
  private poseInitStarted = false;
  private aprilTagInitStarted = false;

  // Room & Multiplayer tracking
  private roomState: RoomStateDTO | null = null;
  private lastCountdownShown = 0;
  private lastGyroSendMs = 0;
  private lastVictoryTimestamp = 0;
  private latestIdentifiedPoses: IdentifiedPose[] = [];
  private lastSyncedTagId: number | null = null;
  private lastMpHitScreenX = 0.5;
  private lastMpHitScreenY = 0.48;
  private lastMpHitDistance = 3.6;

  // Combat juice: hit combo chain & killstreak tracker
  private hitComboStreak = 0;
  private lastHitConfirmMs = 0;
  private lifeKillStreak = 0;
  private multiKillCount = 0;
  private lastKillMs = 0;
  private headshotStreak = 0;

  // Sonar state
  private sonarReadyAtMs = 0;

  // Reusable projection scratch vectors (zero per-frame alloc)
  private readonly vfxRayDir = new THREE.Vector3();
  private readonly vfxWorldPos = new THREE.Vector3();

  // Local weapon runtime
  private weapon: LocalWeaponRuntime = {
    ammo: WEAPONS[DEFAULT_WEAPON_ID].magSize,
    heat: 0,
    overheated: false,
    reloading: false,
    reloadStartMs: 0,
    reloadDurationMs: 0,
    lastShotMs: 0,
    firingHeld: false,
    charging: false,
    chargeStartMs: 0,
    shotSeq: 0,
  };

  // Solo player vitals runtime
  private soloPlayer: SoloPlayerRuntime = {
    hp: MAX_HP,
    shield: MAX_SHIELD,
    alive: true,
    lastDamagedMs: 0,
    respawnAtMs: 0,
    spawnShieldUntilMs: 0,
    lastKillerName: '',
  };

  // Dynamic FPS protection
  private pixelRatio = Math.min(window.devicePixelRatio || 1, 1.75);
  private fpsFrames = 0;
  private fpsWindowStart = performance.now();
  private lastFrameMs = performance.now();
  private lastCameraTexRef: THREE.Texture | null = null;

  // Desktop look / keyboard state
  private desktopDragging = false;
  private desktopDragMoved = false;
  private desktopLastX = 0;
  private desktopLastY = 0;
  private desktopMoveKeys = new Set<string>();
  private cameraEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  constructor() {
    const root = document.getElementById('app');
    if (!root) {
      throw new Error('Missing #app container');
    }
    this.appRoot = root;

    // 1. WebGL2 Renderer (transparent clearAlpha=0 so CyanArEdgeEffect composites over live camera!)
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      alpha: false,
      stencil: false,
      depth: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.domElement.className = 'ar-canvas';
    this.appRoot.appendChild(this.renderer.domElement);

    // 2. Scene & Camera
    this.scene = new THREE.Scene();
    this.scene.background = null;

    this.camera = new THREE.PerspectiveCamera(
      BASE_CAMERA_FOV,
      Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight),
      0.04,
      100
    );
    this.scene.add(this.camera);

    // 3. Postprocessing Composer (RenderPass -> CyanArEdgeEffect -> BloomEffect)
    // Uses V2 bright natural passthrough defaults (cameraDarken: 0.10, adaptive edge threshold)
    this.arEdgeEffect = new CyanArEdgeEffect({
      halfRes: true,
      preset: 'auto',
    });

    this.bloomEffect = new BloomEffect({
      mipmapBlur: true,
      luminanceThreshold: 1.02,
      luminanceSmoothing: 0.18,
      intensity: 0.72,
    });

    this.composer = new EffectComposer(this.renderer, {
      frameBufferType: THREE.HalfFloatType,
    });
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    // Single merged EffectPass (CyanArEdgeEffect + BloomEffect)
    this.composer.addPass(new EffectPass(this.camera, this.arEdgeEffect, this.bloomEffect));

    // 4. AR, Sensor, CV, AprilTag & Network Subsystems
    this.cameraManager = new CameraManager();
    this.sensorRig = new MobileSensorRig();
    this.poseTracker = new PoseTracker({ targetFps: 19, maxExtrapolationMs: 80 });
    this.hitboxSystem = new HitboxSystem();
    this.playerIdentifier = new PlayerIdentifier();
    this.aprilTagTracker = new AprilTagTracker({ targetFps: 10 });
    this.roomClient = new RoomClient();

    // 5. Game, Impact VFX & Audio Subsystems
    this.sound = new SoundEngine();
    this.viewmodel = new WeaponViewmodel();
    this.viewmodel.attachToCamera(this.camera, this.scene);
    this.viewmodel.root.visible = false;

    this.impactVfx = new ImpactVfx();
    this.impactVfx.attachToScene(this.scene);
    this.impactVfx.setCamera(this.camera);

    this.soloBots = new SoloBotSpawner();
    this.soloBots.attachToScene(this.scene);
    this.bindSoloBotEvents();

    // 6. UI Screens
    this.lobby = new LobbyScreen(this.appRoot, {
      onStartSolo: (name, weaponId, skinId) => void this.enterSoloPractice(name, weaponId, skinId),
      onCreateArena: (name, weaponId, skinId) => void this.handleCreateArena(name, weaponId, skinId),
      onJoinByCode: (code, name, weaponId, skinId) =>
        void this.handleJoinByCode(code, name, weaponId, skinId),
      onLeaveRoom: () => void this.handleLeaveRoom(),
      onLoadoutChange: (weaponId, skinId) => this.applyLoadout(weaponId, skinId, true),
      onTeamChange: (team) => this.roomClient.sendSetTeam(team),
      onSettingsChange: (patch) => this.roomClient.sendSetSettings(patch),
      onToggleReady: (ready) => this.roomClient.sendSetReady(ready),
      onEnterArena: () => void this.handleEnterMultiplayerArena(),
      onOpenOutfitCamera: () => this.handleOpenOutfitCamera(),
      onSwitchCameraFacing: (facing) => this.handleSwitchOutfitCamera(facing),
      onEnrollOutfit: (onProgress) => this.handleEnrollOutfit(onProgress),
      onRenderTagBadge: (tagId, callsign) => renderAprilTagBadgeCanvas(tagId, callsign),
      onUiSound: (kind) => {
        void this.sound.unlock();
        this.sound.playUi(kind);
      },
    });

    this.hud = new CombatHud(this.appRoot, {
      onFireStart: () => this.onTriggerDown(),
      onFireEnd: () => this.onTriggerUp(),
      onReload: () => this.triggerReload(),
      onSonar: () => this.triggerSonarPulse(),
      onSwapWeapon: () => this.cycleWeapon(),
      onAdsChange: (active) => {
        this.adsActive = active;
      },
      onToggleMute: () => {
        const next = !this.sound.isMuted();
        this.sound.setMuted(next);
        return next;
      },
      onCalibrateGyro: () => {
        this.sensorRig.calibrateHeading();
        this.sound.playUi('confirm');
      },
      onArEdgePresetChange: (preset: ArEdgePreset) => {
        this.arEdgeEffect.setPreset(preset);
        this.sound.playUi('toggle');
      },
      onDebugHitboxesChange: () => {
        this.sound.playUi('toggle');
      },
      onExitToLobby: () => void this.exitCombatToLobby(),
    });

    this.victory = new VictoryLoadout(this.appRoot, {
      onPlayAgain: (weaponId, skinId) => void this.handlePlayAgain(weaponId, skinId),
      onBackToLobby: (weaponId, skinId) => void this.handleVictoryBackToLobby(weaponId, skinId),
      onLoadoutChange: (weaponId, skinId) => this.applyLoadout(weaponId, skinId, true),
      onUiSound: (kind) => {
        void this.sound.unlock();
        this.sound.playUi(kind);
      },
    });

    this.bindRoomEvents();
    this.bindGlobalInputs();
    window.addEventListener('resize', this.onResize);

    // Warm up synthetic/camera preview background & attempt saved room reconnect
    void this.bootstrap();
    requestAnimationFrame(this.frameLoop);
  }

  private async bootstrap(): Promise<void> {
    this.lobby.show();
    this.hud.hide();
    this.victory.hide();

    // Attempt seamless mobile reconnect if sessionStorage holds a live room token
    try {
      const restored = await this.roomClient.reconnectIfSaved();
      if (restored) {
        this.onRoomStateUpdate(restored);
      }
    } catch {
      // ignore failed reconnect
    }
  }

  /**
   * Unlocks WebAudio, Mobile Gyro/Motion permissions (iOS 13+), and Rear Camera in ONE user gesture.
   */
  private async unlockArHardware(needPoseCv: boolean): Promise<void> {
    await Promise.allSettled([
      this.sound.unlock(),
      this.sensorRig.requestPermissions(),
      this.cameraManager.start(),
    ]);

    this.sensorRig.calibrateHeading();
    this.syncCameraTexture();
    this.arInitialized = true;

    if (needPoseCv && !this.poseInitStarted) {
      this.poseInitStarted = true;
      void this.poseTracker.init();
    }
  }

  private syncCameraTexture(): void {
    const tex = this.cameraManager.texture;
    if (tex && tex !== this.lastCameraTexRef) {
      this.lastCameraTexRef = tex;
      this.arEdgeEffect.setCameraTexture(tex, this.cameraManager.width, this.cameraManager.height);
    } else if (tex) {
      this.arEdgeEffect.setVideoDimensions(this.cameraManager.width, this.cameraManager.height);
    }
  }

  private resetCombatStreaks(): void {
    this.hitComboStreak = 0;
    this.lastHitConfirmMs = 0;
    this.lifeKillStreak = 0;
    this.multiKillCount = 0;
    this.lastKillMs = 0;
    this.headshotStreak = 0;
  }

  private syncLowHealthState(hp: number, alive: boolean): void {
    const isLow = alive && hp > 0 && hp <= 30;
    this.hud.setLowHealth(isLow);
    this.sound.setLowHealth(isLow);
  }

  private advanceHitCombo(nowMs: number): number {
    if (nowMs - this.lastHitConfirmMs <= HIT_COMBO_WINDOW_MS) {
      this.hitComboStreak = Math.min(8, this.hitComboStreak + 1);
    } else {
      this.hitComboStreak = 1;
    }
    this.lastHitConfirmMs = nowMs;
    return this.hitComboStreak;
  }

  private registerLocalKill(isHeadshot: boolean, nowMs: number): void {
    this.lifeKillStreak += 1;
    if (nowMs - this.lastKillMs <= MULTI_KILL_WINDOW_MS) {
      this.multiKillCount += 1;
    } else {
      this.multiKillCount = 1;
    }
    this.lastKillMs = nowMs;
    this.headshotStreak = isHeadshot ? this.headshotStreak + 1 : 0;

    if (this.multiKillCount === 2) {
      this.hud.showKillstreak('DOUBLE KILL', `${this.lifeKillStreak} STREAK`);
      this.sound.playKillstreak(2);
    } else if (this.multiKillCount === 3) {
      this.hud.showKillstreak('TRIPLE KILL', `${this.lifeKillStreak} STREAK`);
      this.sound.playKillstreak(3);
    } else if (this.multiKillCount === 4) {
      this.hud.showKillstreak('MEGA KILL', `${this.lifeKillStreak} STREAK`);
      this.sound.playKillstreak(4);
    } else if (this.multiKillCount >= 5) {
      this.hud.showKillstreak('UNSTOPPABLE', `${this.multiKillCount}× MULTI-KILL`);
      this.sound.playKillstreak(5);
    } else if (this.headshotStreak >= 3) {
      this.hud.showKillstreak('HEADSHOT STREAK', `${this.headshotStreak}× PRECISION`);
      this.sound.playKillstreak(Math.min(5, this.headshotStreak));
    } else if (this.lifeKillStreak >= 5 && this.lifeKillStreak % 2 === 1) {
      this.hud.showKillstreak('UNSTOPPABLE', `${this.lifeKillStreak} KILL STREAK`);
      this.sound.playKillstreak(5);
    }
  }

  private projectScreenToWorld(screenX01: number, screenY01: number, distMeters: number): THREE.Vector3 {
    const ndcX = screenX01 * 2 - 1;
    const ndcY = -(screenY01 * 2 - 1);
    this.vfxRayDir.set(ndcX, ndcY, 0.5).unproject(this.camera).sub(this.camera.position).normalize();
    return this.vfxWorldPos.copy(this.camera.position).addScaledVector(this.vfxRayDir, distMeters);
  }

  private syncAprilTagTrackerState(tagModeEnabled: boolean): void {
    this.playerIdentifier.setTagMode(tagModeEnabled);
    this.aprilTagTracker.setEnabled(tagModeEnabled);
    if (tagModeEnabled && !this.aprilTagInitStarted) {
      this.aprilTagInitStarted = true;
      void this.aprilTagTracker.init();
    }
  }

  private ensureAssignedTagId(state: RoomStateDTO, mySessionId: string): void {
    if (!state.tagMode || !this.roomClient.isConnected || !mySessionId) return;
    const me = state.players[mySessionId];
    if (!me) return;

    if (me.appearance?.tagId !== undefined && me.appearance.tagId >= 0) {
      this.lastSyncedTagId = me.appearance.tagId;
      return;
    }

    const usedIds = new Set<number>();
    for (const p of Object.values(state.players)) {
      if (p.sessionId !== mySessionId && p.appearance?.tagId !== undefined && p.appearance.tagId >= 0) {
        usedIds.add(p.appearance.tagId);
      }
    }

    let slot = 0;
    while (usedIds.has(slot) && slot < 15) {
      slot++;
    }

    if (this.lastSyncedTagId === slot) return;
    this.lastSyncedTagId = slot;

    this.roomClient.sendEnrollAppearance({
      upper: { ...me.appearance.upper },
      lower: { ...me.appearance.lower },
      enrolled: me.appearance.enrolled,
      tagId: slot,
    });
  }

  // =========================================================================
  // LOBBY & MODE TRANSITIONS
  // =========================================================================

  private async enterSoloPractice(
    playerName: string,
    weaponId: WeaponId,
    skinId: SkinId
  ): Promise<void> {
    this.playerName = playerName;
    this.lastActivePlayMode = 'solo';
    this.applyLoadout(weaponId, skinId, false);
    await this.unlockArHardware(false);

    // Ensure rear camera when entering AR combat if user flipped to selfie in lobby
    if (this.cameraManager.currentFacing === 'user') {
      await this.cameraManager.switchFacing('environment');
      this.syncCameraTexture();
    }

    if (this.roomClient.isConnected) {
      await this.roomClient.leave(true);
    }

    this.appMode = 'solo';
    this.adsActive = false;
    this.resetCombatStreaks();
    this.resetLocalWeapon(weaponId);
    this.resetSoloPlayer();
    this.impactVfx.clear();
    this.sonarReadyAtMs = 0;
    this.camera.fov = BASE_CAMERA_FOV;
    this.camera.updateProjectionMatrix();
    this.cameraEuler.set(0, 0, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(this.cameraEuler);

    this.lobby.hide();
    this.victory.hide();
    this.hud.show();
    this.hud.setWeapon(weaponId);
    this.hud.setAdsState(false);
    this.hud.updateCountdown(null);
    this.syncLowHealthState(MAX_HP, true);
    this.viewmodel.root.visible = true;
    this.viewmodel.setTeamColor('alpha');
    this.viewmodel.motion.reset();

    this.soloBots.start(this.camera, FFA_KILL_LIMIT, MATCH_DURATION_SEC);
    this.arEdgeEffect.triggerSonar(1.6);
    this.sound.playSonarPulse();
  }

  private async handleCreateArena(
    playerName: string,
    weaponId: WeaponId,
    skinId: SkinId
  ): Promise<void> {
    this.playerName = playerName;
    this.applyLoadout(weaponId, skinId, false);
    this.lobby.showToast('Creating multiplayer arena...');
    try {
      const state = await this.roomClient.createRoom({
        name: playerName,
        mode: 'ffa',
        weaponId,
        skinId,
      });
      this.lastSyncedTagId = null;
      this.onRoomStateUpdate(state);
      this.lobby.showToast(`Room ${state.roomCode} ready — share QR code!`);
    } catch (err) {
      this.sound.playUi('error');
      const msg = err instanceof Error ? err.message : 'Unable to reach server';
      this.lobby.showToast(`Create failed: ${msg}`, true);
    }
  }

  private async handleJoinByCode(
    code: string,
    playerName: string,
    weaponId: WeaponId,
    skinId: SkinId
  ): Promise<void> {
    this.playerName = playerName;
    this.applyLoadout(weaponId, skinId, false);
    this.lobby.showToast(`Joining room ${code}...`);
    try {
      const state = await this.roomClient.joinByCode(code, playerName, {
        weaponId,
        skinId,
      });
      this.lastSyncedTagId = null;
      this.onRoomStateUpdate(state);
      this.lobby.showToast(`Joined arena ${state.roomCode}!`);
    } catch (err) {
      this.sound.playUi('error');
      const msg = err instanceof Error ? err.message : 'Room not found';
      this.lobby.showToast(msg, true);
    }
  }

  private async handleLeaveRoom(): Promise<void> {
    await this.roomClient.leave(true);
    this.roomState = null;
    this.lastSyncedTagId = null;
    this.syncAprilTagTrackerState(false);
    this.lobby.setRoomState(null, '');
    this.lobby.setOutfitCollisions([]);
    this.lobby.showToast('Left arena room');
  }

  private async handleOpenOutfitCamera(): Promise<OutfitCameraPreviewInfo> {
    await this.unlockArHardware(true);
    return {
      stream: this.cameraManager.stream,
      facing: this.cameraManager.currentFacing,
      fallbackCanvas: this.cameraManager.canvasElement,
    };
  }

  private async handleSwitchOutfitCamera(
    facing: 'user' | 'environment'
  ): Promise<OutfitCameraPreviewInfo> {
    await this.cameraManager.switchFacing(facing);
    this.syncCameraTexture();
    return {
      stream: this.cameraManager.stream,
      facing: this.cameraManager.currentFacing,
      fallbackCanvas: this.cameraManager.canvasElement,
    };
  }

  private async handleEnrollOutfit(
    onProgress?: (progress01: number, liveSample?: AppearanceSignature) => void
  ): Promise<AppearanceSignature | null> {
    await this.unlockArHardware(true);
    await this.poseTracker.init();

    // Sample over ~1.95 seconds and average CIELAB readings for rock-solid indoor lighting immunity
    const samples: AppearanceSignature[] = [];
    const durationMs = 1950;
    const startMs = performance.now();
    const deadline = startMs + durationMs;

    while (performance.now() < deadline) {
      const now = performance.now();
      const src = this.cameraManager.getFrameSource();
      let liveSample: AppearanceSignature | undefined;
      if (src) {
        this.poseTracker.update(src, now, 0, 0);
        const sig = this.poseTracker.sampleEnrollmentAppearance(src);
        if (sig && sig.enrolled) {
          samples.push(sig);
          liveSample = sig;
        }
      }
      onProgress?.(Math.min(0.98, (now - startMs) / durationMs), liveSample);
      await new Promise((r) => window.setTimeout(r, 140));
    }

    onProgress?.(1);
    if (samples.length === 0) return null;

    const myId = this.roomClient.sessionId ?? '';
    const existingTagId = this.roomState?.players[myId]?.appearance?.tagId;
    const avg: AppearanceSignature = {
      upper: { l: 0, a: 0, b: 0 },
      lower: { l: 0, a: 0, b: 0 },
      enrolled: true,
      ...(existingTagId !== undefined && existingTagId >= 0 ? { tagId: existingTagId } : {}),
    };
    for (const s of samples) {
      avg.upper.l += s.upper.l / samples.length;
      avg.upper.a += s.upper.a / samples.length;
      avg.upper.b += s.upper.b / samples.length;
      avg.lower.l += s.lower.l / samples.length;
      avg.lower.a += s.lower.a / samples.length;
      avg.lower.b += s.lower.b / samples.length;
    }

    if (this.roomClient.isConnected) {
      this.roomClient.sendEnrollAppearance(avg);
    }
    return avg;
  }

  private async handleEnterMultiplayerArena(): Promise<void> {
    await this.unlockArHardware(true);
    if (this.cameraManager.currentFacing === 'user') {
      await this.cameraManager.switchFacing('environment');
      this.syncCameraTexture();
    }
    if (!this.roomClient.isConnected || !this.roomState) return;

    const myId = this.roomClient.sessionId ?? '';
    const isHost = this.roomState.hostSessionId === myId;
    this.roomClient.sendSetReady(true);

    if (isHost) {
      this.roomClient.sendStartMatch(true);
    } else {
      this.lobby.showToast('AR sensors unlocked & READY! Waiting for host...');
    }
  }

  private enterMultiplayerCombat(state: RoomStateDTO): void {
    this.lastActivePlayMode = 'multiplayer';
    this.appMode = 'multiplayer';
    this.soloBots.stop();
    this.adsActive = false;
    this.lastCountdownShown = 0;
    this.resetCombatStreaks();
    this.impactVfx.clear();

    if (!this.arInitialized) {
      void this.unlockArHardware(true);
    } else {
      if (!this.poseInitStarted) {
        this.poseInitStarted = true;
        void this.poseTracker.init();
      }
      if (this.cameraManager.currentFacing === 'user') {
        void this.cameraManager.switchFacing('environment').then(() => this.syncCameraTexture());
      }
    }

    this.syncAprilTagTrackerState(state.tagMode);

    const me = this.roomClient.sessionId ? state.players[this.roomClient.sessionId] : undefined;
    if (me) {
      this.applyLoadout(me.weaponId, me.skinId, false);
      this.viewmodel.setTeamColor(me.team);
    }
    this.resetLocalWeapon(this.weaponId);

    this.camera.fov = BASE_CAMERA_FOV;
    this.camera.updateProjectionMatrix();

    this.lobby.hide();
    this.victory.hide();
    this.hud.show();
    this.hud.setWeapon(this.weaponId);
    this.hud.setAdsState(false);
    this.syncLowHealthState(me?.hp ?? MAX_HP, me?.alive ?? true);
    this.viewmodel.root.visible = true;
    this.viewmodel.motion.reset();
    this.arEdgeEffect.triggerSonar(1.4);
  }

  private async exitCombatToLobby(): Promise<void> {
    this.weapon.firingHeld = false;
    this.adsActive = false;
    this.cancelRailCharge();
    this.resetCombatStreaks();
    this.syncLowHealthState(MAX_HP, false);
    this.impactVfx.clear();
    this.soloBots.stop();
    this.hud.hide();
    this.victory.hide();
    this.viewmodel.root.visible = false;
    this.camera.fov = BASE_CAMERA_FOV;
    this.camera.updateProjectionMatrix();
    this.appMode = 'lobby';

    if (this.roomClient.isConnected) {
      await this.roomClient.leave(true);
      this.roomState = null;
      this.lastSyncedTagId = null;
      this.syncAprilTagTrackerState(false);
      this.lobby.setRoomState(null, '');
      this.lobby.setOutfitCollisions([]);
    }

    this.lobby.setLoadout(this.weaponId, this.skinId);
    this.lobby.show();
  }

  private async handlePlayAgain(weaponId: WeaponId, skinId: SkinId): Promise<void> {
    this.applyLoadout(weaponId, skinId, true);
    if (this.lastActivePlayMode === 'multiplayer' && this.roomClient.isConnected) {
      this.roomClient.sendRematch(true);
      this.victory.hide();
      this.appMode = 'lobby';
      this.lobby.setLoadout(weaponId, skinId);
      this.lobby.show();
      return;
    }
    await this.enterSoloPractice(this.playerName, weaponId, skinId);
  }

  private async handleVictoryBackToLobby(weaponId: WeaponId, skinId: SkinId): Promise<void> {
    this.applyLoadout(weaponId, skinId, true);
    this.victory.hide();
    this.hud.hide();
    this.viewmodel.root.visible = false;
    this.syncLowHealthState(MAX_HP, false);
    this.appMode = 'lobby';

    if (this.roomClient.isConnected && this.roomState) {
      this.roomClient.sendRematch(true);
      this.lobby.setRoomState(
        this.roomState,
        this.roomClient.sessionId ?? '',
        this.roomClient.getRoomUrl()
      );
      this.lobby.setOutfitCollisions(findOutfitCollisions(this.roomState.players, 16));
    }
    this.lobby.setLoadout(weaponId, skinId);
    this.lobby.show();
  }

  private applyLoadout(weaponId: WeaponId, skinId: SkinId, notifyServer: boolean): void {
    const weaponChanged = this.weaponId !== weaponId;
    this.weaponId = weaponId;
    this.skinId = skinId;
    void this.viewmodel.setWeapon(weaponId, skinId, !weaponChanged);
    this.hud.setWeapon(weaponId);

    if (weaponChanged) {
      this.resetLocalWeapon(weaponId);
      if (this.appMode === 'solo' || this.appMode === 'multiplayer') {
        this.sound.playWeaponSwitch();
      }
    }

    if (notifyServer && this.roomClient.isConnected) {
      this.roomClient.sendSetLoadout(weaponId, skinId);
    }
  }

  private resetLocalWeapon(weaponId: WeaponId): void {
    const spec = WEAPONS[weaponId];
    this.sound.cancelReloadTimers();
    this.cancelRailCharge();
    this.weapon = {
      ammo: spec.magSize,
      heat: 0,
      overheated: false,
      reloading: false,
      reloadStartMs: 0,
      reloadDurationMs: spec.reloadMs,
      lastShotMs: 0,
      firingHeld: false,
      charging: false,
      chargeStartMs: 0,
      shotSeq: this.weapon.shotSeq,
    };
    this.viewmodel.setHeatLevel(0);
    this.viewmodel.setChargeLevel(0);
    this.hud.setRailCharge(0);
  }

  private resetSoloPlayer(): void {
    this.soloPlayer = {
      hp: MAX_HP,
      shield: MAX_SHIELD,
      alive: true,
      lastDamagedMs: 0,
      respawnAtMs: 0,
      spawnShieldUntilMs: performance.now() + SPAWN_SHIELD_MS,
      lastKillerName: '',
    };
  }

  // =========================================================================
  // SERVER & SOLO EVENT WIRING
  // =========================================================================

  private bindRoomEvents(): void {
    this.roomClient.onStateChange((state) => {
      this.onRoomStateUpdate(state);
    });

    this.roomClient.onEvent('hit_confirm', (ev: HitConfirmEvent) => {
      this.onServerHitConfirm(ev);
    });

    this.roomClient.onEvent('damage_taken', (ev: DamageTakenEvent) => {
      this.onServerDamageTaken(ev);
    });

    this.roomClient.onEvent('kill_feed', (ev: KillFeedEvent) => {
      this.hud.pushKillFeed(ev);
    });

    this.roomClient.onEvent('sonar_triggered', (ev) => {
      const myId = this.roomClient.sessionId;
      if (ev.casterId === myId) {
        this.sonarReadyAtMs = performance.now() + ev.cooldownMs;
      }
      this.arEdgeEffect.triggerSonar(ev.durationMs / 1000);
      this.sound.playSonarPulse();
    });

    this.roomClient.onEvent('match_victory', (ev: MatchVictoryEvent) => {
      this.onServerVictory(ev);
    });

    this.roomClient.onLeave(() => {
      this.lastSyncedTagId = null;
      this.syncAprilTagTrackerState(false);
      if (this.appMode === 'multiplayer') {
        void this.exitCombatToLobby();
        this.lobby.showToast('Disconnected from arena room', true);
      } else {
        this.roomState = null;
        this.lobby.setRoomState(null, '');
        this.lobby.setOutfitCollisions([]);
      }
    });
  }

  private onRoomStateUpdate(state: RoomStateDTO): void {
    const prevPlayerCount = this.roomState ? Object.keys(this.roomState.players).length : 0;
    const nextPlayerCount = Object.keys(state.players).length;
    if (prevPlayerCount > 0 && nextPlayerCount > prevPlayerCount) {
      this.sound.playUi('join');
    }

    this.roomState = state;
    const myId = this.roomClient.sessionId ?? '';

    // Keep CV PlayerIdentifier roster + AprilTag tracker synced live
    this.playerIdentifier.updateRoster(state.players, myId, state.mode);
    this.syncAprilTagTrackerState(state.tagMode);
    this.ensureAssignedTagId(state, myId);

    // Detect outfit color collisions (CIEDE2000 < 16) for Room Lobby warning badge
    const collisions = findOutfitCollisions(state.players, 16);
    this.lobby.setOutfitCollisions(collisions);

    if (state.phase === 'lobby') {
      if (this.appMode === 'multiplayer') {
        this.hud.hide();
        this.viewmodel.root.visible = false;
        this.syncLowHealthState(MAX_HP, false);
        this.appMode = 'lobby';
        this.lobby.show();
      }
      this.lobby.setRoomState(state, myId, this.roomClient.getRoomUrl(state.roomCode));
      return;
    }

    if (state.phase === 'countdown' || state.phase === 'playing') {
      if (this.appMode !== 'multiplayer') {
        this.enterMultiplayerCombat(state);
      }
      const me = state.players[myId];
      if (me) {
        this.viewmodel.setTeamColor(me.team);
      }

      if (state.phase === 'countdown') {
        const sec = Math.ceil(state.countdownSec);
        if (sec > 0 && sec !== this.lastCountdownShown) {
          this.lastCountdownShown = sec;
          this.sound.playCountdown(false);
        }
        this.hud.updateCountdown(state.countdownSec);
      } else {
        if (this.lastCountdownShown > 0) {
          this.lastCountdownShown = 0;
          this.sound.playCountdown(true);
        }
        this.hud.updateCountdown(null);
      }
    }
  }

  private onServerHitConfirm(ev: HitConfirmEvent): void {
    if (ev.shooterId !== this.roomClient.sessionId) return;
    const now = performance.now();

    if (ev.friendlyBlocked) {
      this.hud.spawnStatusBadge('TEAMMATE', 0.5, 0.44);
      this.sound.playUi('error');
      return;
    }

    const impactWorld = this.projectScreenToWorld(
      this.lastMpHitScreenX,
      this.lastMpHitScreenY,
      this.lastMpHitDistance
    );

    if (ev.blockedBySpawnShield) {
      this.hud.spawnStatusBadge('SPAWN SHIELD', 0.5, 0.44);
      this.impactVfx.spawnShieldHit(impactWorld);
      this.sound.playRespawnShield();
      return;
    }

    const combo = this.advanceHitCombo(now);
    const shieldBroken = ev.shieldDamage > 0 && ev.remainingShield <= 0;
    const hmKind = ev.killed ? 'kill' : ev.zone === 'head' ? 'crit' : 'body';
    this.hud.showHitmarker(hmKind);
    this.hud.spawnDamageNumber(ev.damage, ev.zone, 0.5, 0.45, ev.shieldDamage > 0 && ev.hpDamage === 0);

    // 3D Impact VFX bursts on shield / enemy hit
    if (ev.shieldDamage > 0) {
      this.impactVfx.spawnShieldHit(impactWorld);
    }
    if (ev.hpDamage > 0 || ev.zone === 'head' || shieldBroken) {
      this.impactVfx.spawnEnemyHit(impactWorld, ev.zone === 'head');
    }

    if (ev.zone === 'head') {
      this.hud.spawnStatusBadge('HEADSHOT!', 0.5, 0.36);
    } else if (shieldBroken) {
      this.hud.spawnStatusBadge('SHIELD BREAK', 0.5, 0.38);
    }

    if (shieldBroken) {
      this.hud.triggerScreenShake(0.54);
    } else if (ev.killed) {
      this.hud.triggerScreenShake(0.46);
    }

    this.sound.playHitmarker(ev.zone, ev.killed, combo);

    if (ev.killed) {
      this.registerLocalKill(ev.zone === 'head', now);
    }
  }

  private onServerDamageTaken(ev: DamageTakenEvent): void {
    const shieldBroken = ev.shieldDamage > 0 && ev.remainingShield <= 0;
    this.arEdgeEffect.triggerDamageFlash(ev.killed ? 1.0 : 0.85, ev.directionDeg);
    this.hud.showDamageDirection(ev.directionDeg);
    this.sound.playDamageTaken(ev.shieldDamage > 0, shieldBroken, ev.directionDeg);

    if (ev.killed || shieldBroken || ev.damage >= 20) {
      const shake = ev.killed ? 0.92 : shieldBroken ? 0.65 : Math.min(0.75, 0.32 + ev.damage / 95);
      this.hud.triggerScreenShake(shake);
    }

    this.syncLowHealthState(ev.remainingHp, !ev.killed);

    if (ev.killed) {
      this.weapon.firingHeld = false;
      this.cancelRailCharge();
      this.resetCombatStreaks();
    }
  }

  private onServerVictory(ev: MatchVictoryEvent): void {
    if (ev.timestamp === this.lastVictoryTimestamp) return;
    this.lastVictoryTimestamp = ev.timestamp;

    const myId = this.roomClient.sessionId ?? '';
    const me = ev.standings.find((s) => s.sessionId === myId);
    const myTeam: TeamId = me?.team ?? 'none';

    const didWin =
      ev.mode === 'tdm' ? ev.winnerTeam === myTeam && myTeam !== 'none' : ev.winnerId === myId;

    this.appMode = 'victory';
    this.weapon.firingHeld = false;
    this.adsActive = false;
    this.cancelRailCharge();
    this.syncLowHealthState(MAX_HP, false);
    this.impactVfx.clear();
    this.hud.hide();
    this.viewmodel.root.visible = false;
    this.camera.fov = BASE_CAMERA_FOV;
    this.camera.updateProjectionMatrix();
    this.sound.playVictoryFanfare();

    this.victory.show({
      victory: didWin,
      titleText: didWin ? 'VICTORY' : 'DEFEAT',
      subtitleText:
        ev.mode === 'tdm'
          ? `TEAM ${(ev.winnerTeam ?? 'ALPHA').toUpperCase()} WINS (${ev.alphaScore} – ${ev.omegaScore})`
          : `WINNER: ${(ev.winnerName ?? ev.mvpName).toUpperCase()}`,
      kills: me?.kills ?? 0,
      deaths: me?.deaths ?? 0,
      headshots: me?.headshots ?? 0,
      shotsFired: me?.shotsFired ?? 0,
      shotsHit: me?.shotsHit ?? 0,
      mvpName: ev.mvpName,
      standings: ev.standings,
      weaponId: this.weaponId,
      skinId: this.skinId,
    });
  }

  private bindSoloBotEvents(): void {
    this.soloBots.onPlayerDamaged = (ev) => {
      if (this.appMode !== 'solo' || !this.soloPlayer.alive) return;
      const now = performance.now();

      // Spawn shield absorbs incoming drone fire
      if (now < this.soloPlayer.spawnShieldUntilMs) {
        this.hud.spawnStatusBadge('SPAWN SHIELD', 0.5, 0.55);
        this.sound.playRespawnShield();
        return;
      }

      this.soloPlayer.lastDamagedMs = now;
      let rem = ev.damage;
      let shieldDmg = 0;
      let shieldBroken = false;

      if (this.soloPlayer.shield > 0) {
        shieldDmg = Math.min(this.soloPlayer.shield, rem);
        this.soloPlayer.shield -= shieldDmg;
        rem -= shieldDmg;
        if (this.soloPlayer.shield <= 0) shieldBroken = true;
      }
      if (rem > 0) {
        this.soloPlayer.hp = Math.max(0, this.soloPlayer.hp - rem);
      }

      const killed = this.soloPlayer.hp <= 0;
      this.arEdgeEffect.triggerDamageFlash(killed ? 1.0 : 0.85, ev.directionDeg);
      this.hud.showDamageDirection(ev.directionDeg);
      this.sound.playDamageTaken(shieldDmg > 0, shieldBroken, ev.directionDeg);

      if (killed || shieldBroken || ev.damage >= 18) {
        const shake = killed ? 0.9 : shieldBroken ? 0.62 : Math.min(0.7, 0.28 + ev.damage / 85);
        this.hud.triggerScreenShake(shake);
      }

      this.syncLowHealthState(this.soloPlayer.hp, !killed);

      if (killed) {
        this.soloPlayer.alive = false;
        this.soloPlayer.lastKillerName = ev.attackerName;
        this.soloPlayer.respawnAtMs = now + RESPAWN_DELAY_MS;
        this.soloBots.setPlayerAlive(false);
        this.weapon.firingHeld = false;
        this.cancelRailCharge();
        this.resetCombatStreaks();
        this.hud.pushKillFeed({
          id: `kf_${now}`,
          killerId: 'bot',
          killerName: ev.attackerName,
          killerTeam: 'omega',
          victimId: 'solo',
          victimName: this.playerName,
          victimTeam: 'alpha',
          weaponId: 'gepard',
          headshot: false,
          timestamp: now,
        });
      }
    };

    this.soloBots.onBotKilled = (botName, zone) => {
      const now = performance.now();
      this.sound.playDroneExplode();
      this.registerLocalKill(zone === 'head', now);
      this.hud.pushKillFeed({
        id: `kf_${now}`,
        killerId: 'solo',
        killerName: this.playerName,
        killerTeam: 'alpha',
        victimId: botName,
        victimName: botName,
        victimTeam: 'omega',
        weaponId: this.weaponId,
        headshot: zone === 'head',
        timestamp: now,
      });
    };

    this.soloBots.onSoloVictory = (summary: SoloMatchSummary) => {
      this.appMode = 'victory';
      this.weapon.firingHeld = false;
      this.adsActive = false;
      this.cancelRailCharge();
      this.syncLowHealthState(MAX_HP, false);
      this.impactVfx.clear();
      this.hud.hide();
      this.viewmodel.root.visible = false;
      this.camera.fov = BASE_CAMERA_FOV;
      this.camera.updateProjectionMatrix();
      this.sound.playVictoryFanfare();

      this.victory.show({
        victory: summary.victory,
        titleText: summary.victory ? 'VICTORY' : 'TIME UP',
        subtitleText: summary.victory
          ? `SOLO AR CLEARED • ${summary.kills}/${summary.killGoal} DRONES DESTROYED`
          : `SCORE: ${summary.kills}/${summary.killGoal}`,
        kills: summary.kills,
        deaths: summary.deaths,
        headshots: summary.headshots,
        shotsFired: summary.shotsFired,
        shotsHit: summary.shotsHit,
        mvpName: this.playerName,
        weaponId: this.weaponId,
        skinId: this.skinId,
      });
    };
  }

  // =========================================================================
  // COMBAT ACTIONS (FIRE / RELOAD / SONAR / SWAP)
  // =========================================================================

  private isCombatInteractive(): boolean {
    if (this.appMode === 'solo') return this.soloPlayer.alive;
    if (this.appMode === 'multiplayer' && this.roomState) {
      if (this.roomState.phase !== 'playing') return false;
      const me = this.roomClient.sessionId ? this.roomState.players[this.roomClient.sessionId] : null;
      return Boolean(me?.alive);
    }
    return false;
  }

  private onTriggerDown(): void {
    void this.sound.unlock();
    if (!this.isCombatInteractive()) return;

    this.weapon.firingHeld = true;
    const spec = WEAPONS[this.weaponId];

    if (spec.fireMode === 'charge') {
      if (this.weapon.reloading) return;
      if (this.weapon.ammo <= 0) {
        this.sound.playDryFire();
        this.viewmodel.motion.triggerDryFire();
        this.triggerReload();
        return;
      }
      const now = performance.now();
      if (now - this.weapon.lastShotMs < getShotIntervalMs(this.weaponId)) return;
      this.weapon.charging = true;
      this.weapon.chargeStartMs = now;
      this.sound.playRailCharge();
      return;
    }

    this.attemptFireShot(performance.now());
  }

  private onTriggerUp(): void {
    this.weapon.firingHeld = false;
    if (this.weapon.charging) {
      const spec = WEAPONS[this.weaponId];
      const elapsed = performance.now() - this.weapon.chargeStartMs;
      const ratio = spec.chargeMs > 0 ? Math.min(1, elapsed / spec.chargeMs) : 1;
      this.cancelRailCharge();
      if (ratio >= 0.55 && this.isCombatInteractive()) {
        this.attemptFireShot(performance.now(), ratio);
      }
    }
  }

  private cancelRailCharge(): void {
    this.weapon.charging = false;
    this.sound.stopRailCharge();
    this.viewmodel.setChargeLevel(0);
    this.hud.setRailCharge(0);
  }

  private attemptFireShot(nowMs: number, chargeRatio = 1): void {
    if (!this.isCombatInteractive()) return;
    if (this.weapon.reloading) return;

    const spec = WEAPONS[this.weaponId];
    const interval = getShotIntervalMs(this.weaponId);
    if (nowMs - this.weapon.lastShotMs < interval) return;

    if (spec.fireMode === 'overheat') {
      if (this.weapon.overheated) {
        this.sound.playDryFire();
        return;
      }
      this.weapon.heat = Math.min(1, this.weapon.heat + spec.overheatPerShot);
      if (this.weapon.heat >= 1) {
        this.weapon.overheated = true;
      }
    } else {
      if (this.weapon.ammo <= 0) {
        this.sound.playDryFire();
        this.viewmodel.motion.triggerDryFire();
        this.triggerReload();
        return;
      }
      this.weapon.ammo--;
    }

    this.weapon.lastShotMs = nowMs;
    this.weapon.shotSeq++;

    const recoilImpulse = spec.recoilKick * 21;
    this.sound.playWeaponFire(this.weaponId);
    this.hud.pulseCrosshairRecoil();

    // Heavy recoil micro screen-shake on RAIL-X discharge
    if (this.weaponId === 'railx') {
      this.hud.triggerScreenShake(0.68);
    }

    // Evaluate Solo OR Multiplayer hit
    let hitWorldPoint: THREE.Vector3 | null = null;

    if (this.appMode === 'solo') {
      const res = this.soloBots.raycastShot(this.camera, this.weaponId, spec.spreadDeg);
      if (res.hit) {
        hitWorldPoint = res.hitPointWorld ?? null;
        const zone = res.zone ?? 'torso';
        const combo = this.advanceHitCombo(nowMs);
        const hmKind = res.killed ? 'kill' : zone === 'head' ? 'crit' : 'body';
        this.hud.showHitmarker(hmKind);
        this.hud.spawnDamageNumber(
          res.damage,
          zone,
          res.screenX,
          res.screenY,
          res.shieldAbsorbed > 0 && res.remainingShield !== undefined && res.remainingShield > 0
        );

        // Spawn 3D Impact VFX bursts at exact raycast impact point
        if (hitWorldPoint) {
          if (res.shieldAbsorbed > 0) {
            this.impactVfx.spawnShieldHit(hitWorldPoint);
          }
          if (res.shieldBroken || res.shieldAbsorbed === 0 || zone === 'head' || res.killed) {
            this.impactVfx.spawnEnemyHit(hitWorldPoint, zone === 'head');
          }
        }

        if (zone === 'head') {
          this.hud.spawnStatusBadge('HEADSHOT!', res.screenX, Math.max(0.18, res.screenY - 0.08));
        } else if (res.shieldBroken) {
          this.hud.spawnStatusBadge('SHIELD BREAK', res.screenX, Math.max(0.18, res.screenY - 0.08));
        }

        if (res.shieldBroken) {
          this.hud.triggerScreenShake(0.52);
        } else if (res.killed) {
          this.hud.triggerScreenShake(0.45);
        }

        this.sound.playHitmarker(zone, res.killed, combo);
      }
    } else if (this.appMode === 'multiplayer' && this.roomClient.isConnected) {
      const timestamp = Date.now();
      this.roomClient.sendFire({
        weaponId: this.weaponId,
        shotSeq: this.weapon.shotSeq,
        timestamp,
        chargeRatio,
      });

      const evalRes = this.hitboxSystem.evaluateCrosshair(
        this.latestIdentifiedPoses,
        0.5,
        0.5,
        nowMs,
        this.camera.aspect
      );

      if (evalRes.blockedByCover) {
        const estCoverDist = Math.max(1.8, Math.min(7.5, 1.25 / Math.max(0.18, evalRes.distanceScore)));
        const coverPos = this.projectScreenToWorld(evalRes.screenX, evalRes.screenY, estCoverDist).clone();
        hitWorldPoint = coverPos;
        this.impactVfx.spawnCoverRicochet(coverPos);
        this.hud.spawnStatusBadge('COVER BLOCKED', 0.5, 0.43);
        this.sound.playCoverRicochet();
      } else if (evalRes.hit && evalRes.pose && evalRes.zone) {
        const target = evalRes.pose;
        const estTargetDist = Math.max(2.0, Math.min(8.5, 1.35 / Math.max(0.16, evalRes.distanceScore)));
        this.lastMpHitScreenX = evalRes.zoneCenterX;
        this.lastMpHitScreenY = evalRes.zoneCenterY;
        this.lastMpHitDistance = estTargetDist;
        hitWorldPoint = this.projectScreenToWorld(evalRes.screenX, evalRes.screenY, estTargetDist).clone();

        if (target.isTeammate && !this.roomState?.friendlyFire) {
          this.hud.spawnStatusBadge('TEAMMATE', 0.5, 0.43);
          this.sound.playUi('error');
        } else if (target.playerId) {
          this.roomClient.sendHitClaim({
            targetSessionId: target.playerId,
            zone: evalRes.zone,
            weaponId: this.weaponId,
            shotSeq: this.weapon.shotSeq,
            timestamp,
            visibility: evalRes.visibility,
            confidence: target.confidence,
            distanceScore: evalRes.distanceScore,
          });
        }
      }
    }

    this.viewmodel.triggerFire(recoilImpulse, hitWorldPoint);

    // Auto-reload when magazine hits 0
    if (spec.fireMode !== 'overheat' && this.weapon.ammo <= 0) {
      window.setTimeout(() => {
        if (this.weapon.ammo <= 0 && !this.weapon.reloading) {
          this.triggerReload();
        }
      }, 220);
    }
  }

  private triggerReload(): void {
    if (!this.isCombatInteractive()) return;
    const spec = WEAPONS[this.weaponId];
    if (spec.fireMode === 'overheat' || this.weapon.reloading || this.weapon.ammo >= spec.magSize) {
      return;
    }

    this.cancelRailCharge();
    this.weapon.reloading = true;
    this.weapon.reloadStartMs = performance.now();
    this.weapon.reloadDurationMs = spec.reloadMs;
    this.sound.playReloadSequence(spec.reloadMs);

    if (this.appMode === 'multiplayer' && this.roomClient.isConnected) {
      this.roomClient.sendReload(this.weaponId);
    }
  }

  private triggerSonarPulse(): void {
    void this.sound.unlock();
    if (!this.isCombatInteractive()) return;
    const now = performance.now();
    if (now < this.sonarReadyAtMs) {
      this.sound.playUi('error');
      return;
    }

    this.sonarReadyAtMs = now + SONAR_COOLDOWN_MS;
    this.arEdgeEffect.triggerSonar(SONAR_DURATION_MS / 1000);
    this.sound.playSonarPulse();

    if (this.appMode === 'multiplayer' && this.roomClient.isConnected) {
      this.roomClient.sendSonarPulse(Date.now());
    }
  }

  private cycleWeapon(): void {
    const idx = WEAPON_IDS.indexOf(this.weaponId);
    const nextId = WEAPON_IDS[(idx + 1) % WEAPON_IDS.length];
    this.applyLoadout(nextId, this.skinId, this.appMode === 'multiplayer');
  }

  // =========================================================================
  // DESKTOP MOUSE & KEYBOARD FALLBACK CONTROLS
  // =========================================================================

  private bindGlobalInputs(): void {
    const canvas = this.renderer.domElement;

    canvas.addEventListener('pointerdown', (e) => {
      if (this.appMode !== 'solo' && this.appMode !== 'multiplayer') return;
      if (e.button === 2) {
        this.adsActive = true;
        this.hud.setAdsState(true);
        return;
      }
      if (e.pointerType === 'mouse' && e.button === 0) {
        this.desktopDragging = true;
        this.desktopDragMoved = false;
        this.desktopLastX = e.clientX;
        this.desktopLastY = e.clientY;
        this.onTriggerDown();
      } else if (e.pointerType === 'touch') {
        // Allow touch-drag on open viewport to pan aim on non-gyro devices
        this.desktopDragging = true;
        this.desktopLastX = e.clientX;
        this.desktopLastY = e.clientY;
      }
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.desktopDragging) return;
      if (this.appMode !== 'solo' && this.appMode !== 'multiplayer') return;
      const dx = e.clientX - this.desktopLastX;
      const dy = e.clientY - this.desktopLastY;
      this.desktopLastX = e.clientX;
      this.desktopLastY = e.clientY;
      if (Math.abs(dx) + Math.abs(dy) > 2) {
        this.desktopDragMoved = true;
      }
      this.sensorRig.injectDesktopLookDelta(dx, dy);
    });

    window.addEventListener('pointerup', (e) => {
      if (e.button === 2) {
        this.adsActive = false;
        this.hud.setAdsState(false);
        return;
      }
      if (this.desktopDragging) {
        this.desktopDragging = false;
        if (e.pointerType === 'mouse') {
          this.onTriggerUp();
        }
      }
    });

    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('keydown', (e) => {
      if (this.appMode !== 'solo' && this.appMode !== 'multiplayer') return;
      if (e.repeat && e.code !== 'Space') return;

      switch (e.code) {
        case 'Space':
          e.preventDefault();
          if (!e.repeat) this.onTriggerDown();
          break;
        case 'KeyR':
          this.triggerReload();
          break;
        case 'KeyQ':
          this.triggerSonarPulse();
          break;
        case 'Digit1':
          this.applyLoadout('gepard', this.skinId, this.appMode === 'multiplayer');
          break;
        case 'Digit2':
          this.applyLoadout('vortex', this.skinId, this.appMode === 'multiplayer');
          break;
        case 'Digit3':
          this.applyLoadout('railx', this.skinId, this.appMode === 'multiplayer');
          break;
        case 'KeyW':
        case 'KeyA':
        case 'KeyS':
        case 'KeyD':
          this.desktopMoveKeys.add(e.code);
          this.sensorRig.injectDesktopMove(true, 0.85);
          break;
        case 'ArrowLeft':
          this.sensorRig.injectDesktopLookDelta(-22, 0);
          break;
        case 'ArrowRight':
          this.sensorRig.injectDesktopLookDelta(22, 0);
          break;
        case 'ArrowUp':
          this.sensorRig.injectDesktopLookDelta(0, -16);
          break;
        case 'ArrowDown':
          this.sensorRig.injectDesktopLookDelta(0, 16);
          break;
        case 'Escape':
          this.hud.setPauseOpen(true);
          break;
        default:
          break;
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        this.onTriggerUp();
      } else if (this.desktopMoveKeys.delete(e.code)) {
        if (this.desktopMoveKeys.size === 0) {
          this.sensorRig.injectDesktopMove(false, 0);
        }
      }
    });

    // Suppress accidental desktop drag-selection warnings
    void this.desktopDragMoved;
  }

  // =========================================================================
  // MAIN 60FPS RENDER & SIMULATION LOOP
  // =========================================================================

  private readonly frameLoop = (nowMs: number) => {
    requestAnimationFrame(this.frameLoop);

    const dt = Math.min(Math.max((nowMs - this.lastFrameMs) / 1000, 0.001), 0.05);
    this.lastFrameMs = nowMs;

    // 1. Dynamic FPS protection (downgrade pixelRatio if FPS drops < 45)
    this.fpsFrames++;
    if (nowMs - this.fpsWindowStart >= 1200) {
      const fps = (this.fpsFrames * 1000) / (nowMs - this.fpsWindowStart);
      if (fps < 45 && this.pixelRatio > 0.78) {
        this.pixelRatio = Math.max(0.75, this.pixelRatio * 0.82);
        this.renderer.setPixelRatio(this.pixelRatio);
        this.composer.setSize(window.innerWidth, window.innerHeight);
        this.arEdgeEffect.setQuality(true);
      }
      this.fpsFrames = 0;
      this.fpsWindowStart = nowMs;
    }

    // 2. Sensor update (gyro / accelerometer / desktop drag)
    const sensor = this.sensorRig.update(dt);

    // 3. Camera texture update (synthetic stairwell parallax or live video)
    if (this.cameraManager.isReady) {
      this.cameraManager.update(dt, sensor.yawDeg, sensor.pitchDeg);
      this.syncCameraTexture();
    }

    const inCombat = this.appMode === 'solo' || this.appMode === 'multiplayer';
    if (inCombat) {
      // Orient 3D AR camera so Solo drones & tracers stay anchored to real-world look angles
      this.cameraEuler.set(
        THREE.MathUtils.degToRad(sensor.pitchDeg),
        THREE.MathUtils.degToRad(-sensor.yawDeg),
        THREE.MathUtils.degToRad(sensor.rollDeg * 0.15),
        'YXZ'
      );
      this.camera.quaternion.setFromEuler(this.cameraEuler);

      // Update local weapon reload, overheat cooling, continuous auto-fire, and RAIL-X charge
      this.updateWeaponState(dt, nowMs);

      // Update Viewmodel spring physics
      const reloadProgress =
        this.weapon.reloading && this.weapon.reloadDurationMs > 0
          ? Math.min(1, (nowMs - this.weapon.reloadStartMs) / this.weapon.reloadDurationMs)
          : 0;
      const chargeProgress =
        this.weapon.charging && WEAPONS[this.weaponId].chargeMs > 0
          ? Math.min(1, (nowMs - this.weapon.chargeStartMs) / WEAPONS[this.weaponId].chargeMs)
          : 0;

      this.viewmodel.update(dt, {
        gyroDeltaYaw: -sensor.deltaYaw,
        gyroDeltaPitch: sensor.deltaPitch,
        gyroDeltaRoll: sensor.deltaRoll,
        walkBobPhase: sensor.walkBobPhase,
        stepSpeed: sensor.stepSpeed,
        isMoving: sensor.isMoving,
        isAds: this.adsActive,
        chargeProgress,
        isReloading: this.weapon.reloading,
        reloadProgress,
      });

      // Smooth ADS camera FOV zoom (62 -> 48)
      const targetFov = this.viewmodel.getAdsFov(BASE_CAMERA_FOV);
      if (Math.abs(this.camera.fov - targetFov) > 0.02) {
        this.camera.fov = targetFov;
        this.camera.updateProjectionMatrix();
      }

      // Tick pooled 3D impact sparks, shield ripples & ricochet flares
      this.impactVfx.update(dt, this.camera);

      // Mode-specific simulation & HUD updates
      if (this.appMode === 'solo') {
        this.tickSoloMode(dt, nowMs);
      } else {
        this.tickMultiplayerMode(nowMs, sensor.deltaYaw, sensor.deltaPitch, sensor.yawDeg, sensor.pitchDeg);
      }

      // Common HUD widgets
      this.hud.tickKillFeed(nowMs);
      this.hud.updateAmmo(
        this.weaponId,
        this.weapon.ammo,
        this.weapon.overheated,
        this.weapon.reloading,
        reloadProgress
      );
      const sonarRemSec = Math.max(0, (this.sonarReadyAtMs - nowMs) / 1000);
      const sonarRatio = 1 - Math.min(1, sonarRemSec / (SONAR_COOLDOWN_MS / 1000));
      this.hud.updateEnergyAndSonar(
        this.weaponId,
        this.weapon.heat,
        this.weapon.overheated,
        sonarRatio,
        sonarRemSec
      );
    }

    // 4. Render 3D scene + Cyan AR Edge Highlight + Bloom via single EffectComposer
    this.composer.render(dt);
  };

  private updateWeaponState(dt: number, nowMs: number): void {
    const spec = WEAPONS[this.weaponId];

    // Reload completion
    if (this.weapon.reloading && nowMs - this.weapon.reloadStartMs >= this.weapon.reloadDurationMs) {
      this.weapon.reloading = false;
      this.weapon.ammo = spec.magSize;
    }

    // VORTEX cooling
    if (spec.fireMode === 'overheat' && this.weapon.heat > 0) {
      const coolRate = this.weapon.overheated ? spec.coolPerSec * 0.85 : spec.coolPerSec;
      if (!this.weapon.firingHeld || this.weapon.overheated) {
        this.weapon.heat = Math.max(0, this.weapon.heat - coolRate * dt);
      }
      if (this.weapon.overheated && this.weapon.heat <= 0.25) {
        this.weapon.overheated = false;
      }
      this.viewmodel.setHeatLevel(this.weapon.heat);
    } else {
      this.viewmodel.setHeatLevel(0);
    }

    // Continuous auto-fire when held
    if (this.weapon.firingHeld && (spec.fireMode === 'auto' || spec.fireMode === 'overheat')) {
      this.attemptFireShot(nowMs);
    }

    // RAIL-X charge progress & auto-discharge at 100%
    if (this.weapon.charging && spec.fireMode === 'charge') {
      const ratio = Math.min(1, (nowMs - this.weapon.chargeStartMs) / Math.max(1, spec.chargeMs));
      this.viewmodel.setChargeLevel(ratio);
      this.hud.setRailCharge(ratio);
      if (ratio >= 1) {
        this.cancelRailCharge();
        this.attemptFireShot(nowMs, 1);
      }
    }
  }

  private tickSoloMode(dt: number, nowMs: number): void {
    // Respawn handling
    if (!this.soloPlayer.alive) {
      const remMs = this.soloPlayer.respawnAtMs - nowMs;
      if (remMs <= 0) {
        this.soloPlayer.alive = true;
        this.soloPlayer.hp = MAX_HP;
        this.soloPlayer.shield = MAX_SHIELD;
        this.soloPlayer.spawnShieldUntilMs = nowMs + SPAWN_SHIELD_MS;
        this.soloBots.setPlayerAlive(true);
        this.sound.playRespawnShield();
        this.hud.updateRespawnOverlay(true, 0);
      } else {
        this.hud.updateRespawnOverlay(false, remMs, RESPAWN_DELAY_MS, this.soloPlayer.lastKillerName);
      }
    } else {
      this.hud.updateRespawnOverlay(true, 0);
      // 5s shield regen delay + 18/s regen tick
      if (
        this.soloPlayer.shield < MAX_SHIELD &&
        nowMs - this.soloPlayer.lastDamagedMs >= SHIELD_REGEN_DELAY_MS
      ) {
        this.soloPlayer.shield = Math.min(
          MAX_SHIELD,
          this.soloPlayer.shield + SHIELD_REGEN_PER_SEC * dt
        );
      }
    }

    // Update animated Solo drones & projectiles
    this.soloBots.update(dt, this.camera);

    // Update HUD vitals, low-HP heartbeat, timer & scoreboard
    const stats = this.soloBots.getStats();
    this.hud.updateVitals(
      this.soloPlayer.hp,
      this.soloPlayer.shield,
      MAX_HP,
      MAX_SHIELD,
      nowMs < this.soloPlayer.spawnShieldUntilMs
    );
    this.syncLowHealthState(this.soloPlayer.hp, this.soloPlayer.alive);
    this.hud.updateTimer(this.soloBots.getTimeRemainingSec());
    this.hud.updateScoreboard({
      solo: true,
      mode: 'ffa',
      killLimit: stats.killGoal,
      myKills: stats.kills,
    });

    // Project live targets -> AR HUD brackets, crosshair lock tint, and "KEEP THE PLAYER IN VIEW"
    const projected = this.soloBots.getProjectedTargets(this.camera);
    const onScreenBoxes: HudTargetBox[] = [];
    const debugBoxes: HudDebugHitbox[] = [];
    const showDebug = this.hud.isDebugHitboxesEnabled();
    let enemyNearCenter = false;
    let offscreenDir: 'left' | 'right' | 'behind' | null = null;

    for (const t of projected) {
      if (t.onScreen) {
        onScreenBoxes.push({
          id: t.id,
          label: t.name,
          x: t.x,
          y: t.y,
          width: t.width,
          height: t.height,
          isTeammate: false,
          hpRatio: t.hpRatio,
          shieldRatio: t.shieldRatio,
          isTelegraphing: t.isTelegraphing,
        });
        if (Math.abs(t.x - 0.5) < t.width * 0.65 && Math.abs(t.y - 0.5) < t.height * 0.65) {
          enemyNearCenter = true;
        }
        if (showDebug) {
          debugBoxes.push(
            {
              zone: 'head',
              visible: true,
              blockedByCover: false,
              centerX: t.x,
              centerY: t.y - t.height * 0.22,
              radius: Math.max(0.02, t.height * 0.22),
              label: 'CRIT',
            },
            {
              zone: 'torso',
              visible: true,
              blockedByCover: false,
              centerX: t.x,
              centerY: t.y + t.height * 0.04,
              radius: Math.max(0.035, t.height * 0.42),
              label: 'BODY',
            }
          );
        }
      } else if (!offscreenDir && t.offscreenDir) {
        offscreenDir = t.offscreenDir;
      }
    }

    this.hud.renderTargetBrackets(onScreenBoxes);
    if (showDebug) {
      this.hud.updateDebugHitboxes(debugBoxes, this.camera.aspect);
    }
    this.hud.setCrosshairLock(enemyNearCenter ? 'enemy' : 'neutral');
    this.hud.updateViewWarning(onScreenBoxes.length === 0 && offscreenDir !== null, offscreenDir);
    this.arEdgeEffect.setPlayerBoxes([]);
  }

  private tickMultiplayerMode(
    nowMs: number,
    deltaYaw: number,
    deltaPitch: number,
    yawDeg: number,
    pitchDeg: number
  ): void {
    // 1. Send throttled 10Hz gyro heading to server for reciprocity & damage direction
    if (nowMs - this.lastGyroSendMs >= 100 && this.roomClient.isConnected) {
      this.lastGyroSendMs = nowMs;
      this.roomClient.sendGyroHeading(yawDeg, pitchDeg, Date.now());
    }

    // 2. Run AprilTagTracker (when Tag Mode active) + MediaPipe PoseTracker + PlayerIdentifier + HitboxSystem
    const frameSource = this.cameraManager.getFrameSource();
    if (this.roomState?.tagMode) {
      const detections = this.aprilTagTracker.update(frameSource, nowMs, this.camera.aspect);
      this.playerIdentifier.updateTagDetections(detections, nowMs);
    }

    const rawPoses = this.poseTracker.update(
      frameSource,
      nowMs,
      deltaYaw,
      deltaPitch,
      this.camera.aspect
    );
    const identified = this.playerIdentifier.identify(rawPoses, frameSource, yawDeg, nowMs);
    this.latestIdentifiedPoses = identified;

    // Attenuate cyan AR edge glow inside detected real-world human bounding boxes
    const shaderBoxes: NormalizedBox[] = identified.map((p) => p.bbox);
    this.arEdgeEffect.setPlayerBoxes(shaderBoxes);

    // Live crosshair lock & engaged enemy tracking
    const hoverEval = this.hitboxSystem.evaluateCrosshair(
      identified,
      0.5,
      0.5,
      nowMs,
      this.camera.aspect
    );
    if (hoverEval.hit && hoverEval.pose) {
      this.hud.setCrosshairLock(hoverEval.pose.isTeammate ? 'teammate' : 'enemy');
    } else {
      this.hud.setCrosshairLock('neutral');
    }

    // Live Debug Hitboxes SVG overlay when toggled ON in Pause Menu
    if (this.hud.isDebugHitboxesEnabled()) {
      const debugBoxes: HudDebugHitbox[] = [];
      for (const pose of identified) {
        const zones = this.hitboxSystem.buildHitboxes(pose, this.camera.aspect);
        for (const z of zones) {
          debugBoxes.push({
            zone: z.zone,
            visible: z.visible,
            blockedByCover: z.blockedByCover,
            centerX: z.centerX,
            centerY: z.centerY,
            radius: z.radius,
            minVisibility: z.minVisibility,
            polygon: z.polygon,
            segment: z.segment,
          });
        }
      }
      this.hud.updateDebugHitboxes(debugBoxes, this.camera.aspect);
    }

    // Render live Pose target brackets (Cyan teammate / Red enemy)
    const hudBoxes: HudTargetBox[] = identified.map((p) => {
      const playerDto = p.playerId && this.roomState ? this.roomState.players[p.playerId] : undefined;
      return {
        id: `pose_${p.trackId}`,
        label: p.playerName || 'TARGET',
        x: (p.bbox.minX + p.bbox.maxX) * 0.5,
        y: (p.bbox.minY + p.bbox.maxY) * 0.5,
        width: Math.max(0.06, p.bbox.maxX - p.bbox.minX),
        height: Math.max(0.1, p.bbox.maxY - p.bbox.minY),
        isTeammate: p.isTeammate,
        hpRatio: playerDto ? playerDto.hp / Math.max(1, playerDto.maxHp) : undefined,
        shieldRatio: playerDto ? playerDto.shield / Math.max(1, playerDto.maxShield) : undefined,
      };
    });
    this.hud.renderTargetBrackets(hudBoxes);

    // "KEEP THE PLAYER IN VIEW" warning
    const warn = this.hitboxSystem.getEnemyViewWarning(nowMs);
    const mappedDir =
      warn.direction === 'up'
        ? 'top'
        : warn.direction === 'down'
          ? 'bottom'
          : warn.direction === 'center'
            ? 'behind'
            : warn.direction;
    this.hud.updateViewWarning(warn.show, mappedDir);

    // 3. Sync authoritative HUD vitals, low-HP heartbeat, timer, respawn & scoreboard from RoomStateDTO
    if (this.roomState) {
      const myId = this.roomClient.sessionId ?? '';
      const me = this.roomState.players[myId];
      const serverNow = Date.now();

      if (me) {
        this.hud.updateVitals(
          me.hp,
          me.shield,
          me.maxHp,
          me.maxShield,
          me.spawnShieldUntil > serverNow
        );
        this.syncLowHealthState(me.hp, me.alive);
        const respawnRemMs = !me.alive ? Math.max(0, me.respawnAt - serverNow) : 0;
        this.hud.updateRespawnOverlay(me.alive, respawnRemMs, RESPAWN_DELAY_MS);
      }

      this.hud.updateTimer(this.roomState.timeRemainingSec);

      // Compute FFA leader
      const allPlayers = Object.values(this.roomState.players);
      let leader = me;
      for (const p of allPlayers) {
        if (!leader || p.kills > leader.kills) leader = p;
      }

      this.hud.updateScoreboard({
        solo: false,
        mode: this.roomState.mode,
        killLimit: this.roomState.killLimit,
        myKills: me?.kills ?? 0,
        alphaScore: this.roomState.alphaScore,
        omegaScore: this.roomState.omegaScore,
        leaderName: leader?.name,
        leaderKills: leader?.kills ?? 0,
      });
    }
  }

  private readonly onResize = () => {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
  };
}

// Boot app on DOM ready
if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', () => {
    new ArLaserTagApp();
  });
} else {
  new ArLaserTagApp();
}
