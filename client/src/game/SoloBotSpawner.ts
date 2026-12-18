import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { HitZone, WeaponId } from '@ar-laser-tag/shared';

export type SoloTargetKind = 'hover' | 'combat' | 'range';

export interface SoloShotResult {
  hit: boolean;
  botId?: string;
  botName?: string;
  zone?: HitZone;
  damage: number;
  shieldAbsorbed: number;
  shieldBroken: boolean;
  killed: boolean;
  hitPointWorld?: THREE.Vector3;
  screenX: number;
  screenY: number;
  remainingHp?: number;
  remainingShield?: number;
}

export interface SoloPlayerDamageEvent {
  damage: number;
  attackerName: string;
  directionDeg: number;
}

export interface SoloProjectedTarget {
  id: string;
  name: string;
  kind: SoloTargetKind;
  x: number; // normalized 0..1 screen coords
  y: number;
  width: number; // normalized 0..1
  height: number;
  hpRatio: number;
  shieldRatio: number;
  isTelegraphing: boolean;
  onScreen: boolean;
  offscreenDir: 'left' | 'right' | 'behind' | null;
  distance: number;
}

export interface SoloMatchSummary {
  victory: boolean;
  kills: number;
  killGoal: number;
  deaths: number;
  headshots: number;
  shotsFired: number;
  shotsHit: number;
  durationSec: number;
}

interface DroneTemplate {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
}

interface ActiveTarget {
  id: string;
  name: string;
  kind: SoloTargetKind;
  root: THREE.Group;
  modelHolder: THREE.Group;
  mixer: THREE.AnimationMixer | null;
  actions: Map<string, THREE.AnimationAction>;
  currentAnim: string;
  telegraphOrb: THREE.Mesh;
  hitMaterials: THREE.MeshStandardMaterial[];

  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  alive: boolean;
  deadTimer: number;
  hitFlashTimer: number;

  // Motion orbit around arena center relative to spawn facing
  orbitBaseYaw: number;
  orbitPhase: number;
  orbitSpeed: number;
  orbitAmp: number;
  radius: number;
  baseHeight: number;
  bobPhase: number;

  // Combat telegraph & plasma fire
  attackCooldown: number;
  telegraphTimer: number;
  isTelegraphing: boolean;

  // Hit radii in local meters
  bodyRadius: number;
  headOffsetY: number;
  headRadius: number;
}

interface PlasmaBolt {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  life: number;
  damage: number;
  attackerName: string;
  originWorld: THREE.Vector3;
}

interface ShatterPiece {
  mesh: THREE.Object3D;
  velocity: THREE.Vector3;
  rotSpeed: THREE.Vector3;
  life: number;
  maxLife: number;
}

const TARGET_PATHS = {
  hover: '/assets/models/targets/drone-hover.glb',
  combat: '/assets/models/targets/drone-combat.glb',
  range: '/assets/models/targets/target-detail.glb',
  fragLarge: '/assets/models/targets/target-fragment-large.glb',
  fragSmall: '/assets/models/targets/target-fragment-small.glb',
} as const;

const WEAPON_DAMAGE_TABLE: Record<WeaponId, Record<HitZone, number>> = {
  gepard: { head: 130, torso: 45, limb: 19 },
  vortex: { head: 75, torso: 28, limb: 14 },
  railx: { head: 155, torso: 91, limb: 40 },
};

const BOT_CALLSIGNS = [
  'DRONE-A1',
  'VIPER-02',
  'STRIKER-X',
  'PHANTOM-4',
  'AEGIS-05',
  'SPECTRE-6',
  'NOVA-07',
  'KESTREL-8',
  'REAPER-9',
  'OVERLORD',
];

export class SoloBotSpawner {
  public readonly group = new THREE.Group();

  private readonly loader = new GLTFLoader();
  private templates = new Map<string, DroneTemplate>();
  private loadingStarted = false;

  private targets: ActiveTarget[] = [];
  private bolts: PlasmaBolt[] = [];
  private fragments: ShatterPiece[] = [];
  private raycaster = new THREE.Raycaster();

  private active = false;
  private kills = 0;
  private killGoal = 10;
  private deaths = 0;
  private headshots = 0;
  private shotsFired = 0;
  private shotsHit = 0;
  private elapsedSec = 0;
  private matchDurationSec = 240;
  private spawnIndex = 0;
  private spawnDelayTimer = 0;
  private anchorYaw = 0;
  private playerAlive = true;
  private victoryTimerId: number | null = null;

  public onPlayerDamaged: ((ev: SoloPlayerDamageEvent) => void) | null = null;
  public onBotKilled: ((botName: string, zone: HitZone, kills: number, goal: number) => void) | null = null;
  public onSoloVictory: ((summary: SoloMatchSummary) => void) | null = null;

  constructor() {
    this.group.name = 'SoloBotSpawnerGroup';

    // World lighting for AR drones/targets (layer 0)
    const dir = new THREE.DirectionalLight(0xe0f7ff, 2.0);
    dir.position.set(2.5, 4.5, 3.0);
    this.group.add(dir);

    const cyanFill = new THREE.DirectionalLight(0x00f0ff, 1.35);
    cyanFill.position.set(-3.0, 1.5, -2.0);
    this.group.add(cyanFill);

    const hemi = new THREE.HemisphereLight(0xbbeeff, 0x16243b, 1.0);
    this.group.add(hemi);
  }

  public attachToScene(scene: THREE.Scene): void {
    scene.add(this.group);
    if (!this.loadingStarted) {
      this.loadingStarted = true;
      void this.preloadAssets();
    }
  }

  private async preloadAssets(): Promise<void> {
    const entries = Object.entries(TARGET_PATHS);
    await Promise.allSettled(
      entries.map(
        ([key, url]) =>
          new Promise<void>((resolve) => {
            this.loader.load(
              url,
              (gltf: GLTF) => {
                // Remove embedded scene lights from GLBs (drone-combat has Sun/Sun.001)
                gltf.scene.traverse((obj) => {
                  if ((obj as THREE.Light).isLight) {
                    obj.visible = false;
                  }
                });
                this.templates.set(key, {
                  scene: gltf.scene,
                  animations: gltf.animations || [],
                });
                resolve();
              },
              undefined,
              () => resolve()
            );
          })
      )
    );
  }

  public start(camera: THREE.Camera, killGoal = 10, durationSec = 240): void {
    this.clearAllEntities();
    this.active = true;
    this.kills = 0;
    this.killGoal = killGoal;
    this.deaths = 0;
    this.headshots = 0;
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.elapsedSec = 0;
    this.matchDurationSec = durationSec;
    this.spawnIndex = 0;
    this.spawnDelayTimer = 0.25;
    this.playerAlive = true;

    // Anchor spawn arc directly in front of player's initial camera facing
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    this.anchorYaw = Math.atan2(forward.x, -forward.z);

    // Immediately spawn 3 opening targets (1 hover drone, 1 combat drone, 1 range target)
    this.spawnTarget('hover', -0.34);
    this.spawnTarget('combat', 0.04);
    this.spawnTarget('range', 0.38);
  }

  public stop(): void {
    this.active = false;
    if (this.victoryTimerId !== null) {
      window.clearTimeout(this.victoryTimerId);
      this.victoryTimerId = null;
    }
    this.clearAllEntities();
  }

  public isActive(): boolean {
    return this.active;
  }

  public setPlayerAlive(alive: boolean): void {
    this.playerAlive = alive;
    if (!alive) {
      this.deaths++;
    }
  }

  public getStats(): SoloMatchSummary {
    return {
      victory: this.kills >= this.killGoal,
      kills: this.kills,
      killGoal: this.killGoal,
      deaths: this.deaths,
      headshots: this.headshots,
      shotsFired: this.shotsFired,
      shotsHit: this.shotsHit,
      durationSec: Math.round(this.elapsedSec),
    };
  }

  public getTimeRemainingSec(): number {
    return Math.max(0, Math.ceil(this.matchDurationSec - this.elapsedSec));
  }

  private clearAllEntities(): void {
    for (const t of this.targets) {
      t.mixer?.stopAllAction();
      this.group.remove(t.root);
    }
    this.targets = [];

    for (const b of this.bolts) {
      this.group.remove(b.mesh);
      b.mesh.geometry.dispose();
      (b.mesh.material as THREE.Material).dispose();
    }
    this.bolts = [];

    for (const f of this.fragments) {
      this.group.remove(f.mesh);
    }
    this.fragments = [];
  }

  private spawnTarget(kind: SoloTargetKind, yawOffsetRad?: number): void {
    const idx = this.spawnIndex++;
    const id = `bot_${idx}`;
    const name =
      kind === 'range' ? `TARGET-0${(idx % 9) + 1}` : BOT_CALLSIGNS[idx % BOT_CALLSIGNS.length];

    const root = new THREE.Group();
    root.name = id;
    const modelHolder = new THREE.Group();
    root.add(modelHolder);

    let mixer: THREE.AnimationMixer | null = null;
    const actions = new Map<string, THREE.AnimationAction>();
    const hitMaterials: THREE.MeshStandardMaterial[] = [];

    const tmpl = this.templates.get(kind);
    if (tmpl) {
      const cloned =
        kind === 'range'
          ? (tmpl.scene.clone(true) as THREE.Group)
          : (SkeletonUtils.clone(tmpl.scene) as THREE.Group);

      // Normalize size to crisp AR engagement scale
      if (kind === 'range') {
        cloned.rotation.y = Math.PI / 2;
      }
      cloned.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(cloned);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);

      const targetSpan = kind === 'combat' ? 1.12 : kind === 'hover' ? 0.98 : 0.72;
      const scale = targetSpan / Math.max(size.x, size.y, size.z, 0.001);
      cloned.scale.multiplyScalar(scale);
      cloned.position.set(-center.x * scale, -center.y * scale, -center.z * scale);

      // Tint drones with fierce crimson/cyan accents so they pop on AR feed
      cloned.traverse((obj) => {
        if ((obj as THREE.Light).isLight) {
          obj.visible = false;
          return;
        }
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh || !mesh.material) return;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const clonedMats = mats.map((m) => {
          const mat = m.clone() as THREE.MeshStandardMaterial;
          if (kind !== 'range') {
            const mn = (mat.name || '').toLowerCase();
            if (mn.includes('edge') || mn.includes('main2')) {
              mat.emissive = new THREE.Color(kind === 'combat' ? 0xff2e63 : 0x00f0ff);
              mat.emissiveIntensity = 1.6;
              mat.toneMapped = false;
            }
          }
          hitMaterials.push(mat);
          return mat;
        });
        mesh.material = Array.isArray(mesh.material) ? clonedMats : clonedMats[0];
        mesh.frustumCulled = false;
      });

      modelHolder.add(cloned);

      if (tmpl.animations.length > 0) {
        mixer = new THREE.AnimationMixer(cloned);
        for (const clip of tmpl.animations) {
          const shortName = clip.name.includes('|') ? clip.name.split('|')[1] : clip.name;
          actions.set(shortName.toLowerCase(), mixer.clipAction(clip));
        }
      }
    } else {
      // Crisp procedural sci-fi drone fallback if GLB is still streaming
      const bodyMat = new THREE.MeshStandardMaterial({
        color: kind === 'combat' ? 0x261522 : 0x162238,
        emissive: kind === 'combat' ? 0xff2e63 : 0x00f0ff,
        emissiveIntensity: 0.45,
        metalness: 0.65,
        roughness: 0.35,
      });
      hitMaterials.push(bodyMat);
      const core = new THREE.Mesh(
        kind === 'range'
          ? new THREE.CylinderGeometry(0.36, 0.36, 0.08, 20)
          : new THREE.OctahedronGeometry(0.38, 1),
        bodyMat
      );
      if (kind === 'range') core.rotation.x = Math.PI / 2;
      modelHolder.add(core);

      const eyeMat = new THREE.MeshBasicMaterial({
        color: kind === 'combat' ? 0xff2e63 : 0x00f0ff,
        toneMapped: false,
      });
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 12), eyeMat);
      eye.position.set(0, 0.14, 0.3);
      modelHolder.add(eye);
    }

    // Telegraph plasma charge orb (glows bright red right before drone fires back!)
    const telegraphMat = new THREE.MeshBasicMaterial({
      color: 0xff2244,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const telegraphOrb = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 12), telegraphMat);
    telegraphOrb.position.set(0, 0.02, 0.36);
    root.add(telegraphOrb);

    const spreadYaw = yawOffsetRad ?? (Math.random() - 0.5) * 1.15;
    const radius = kind === 'range' ? 4.4 + Math.random() * 1.4 : 4.2 + Math.random() * 2.6;
    const baseHeight = kind === 'range' ? -0.05 + Math.random() * 0.45 : 0.12 + Math.random() * 0.72;

    const maxHp = kind === 'combat' ? 110 : kind === 'hover' ? 85 : 50;
    const maxShield = kind === 'combat' ? 50 : kind === 'hover' ? 25 : 0;

    const target: ActiveTarget = {
      id,
      name,
      kind,
      root,
      modelHolder,
      mixer,
      actions,
      currentAnim: '',
      telegraphOrb,
      hitMaterials,
      hp: maxHp,
      maxHp,
      shield: maxShield,
      maxShield,
      alive: true,
      deadTimer: 0,
      hitFlashTimer: 0,
      orbitBaseYaw: this.anchorYaw + spreadYaw,
      orbitPhase: Math.random() * Math.PI * 2,
      orbitSpeed: kind === 'range' ? 0.45 : kind === 'hover' ? 1.15 : 0.78,
      orbitAmp: kind === 'range' ? 0.14 : kind === 'hover' ? 0.38 : 0.28,
      radius,
      baseHeight,
      bobPhase: Math.random() * Math.PI * 2,
      attackCooldown: kind === 'range' ? 999 : 2.6 + Math.random() * 2.8,
      telegraphTimer: 0,
      isTelegraphing: false,
      bodyRadius: kind === 'combat' ? 0.52 : kind === 'hover' ? 0.46 : 0.42,
      headOffsetY: kind === 'range' ? 0.0 : 0.17,
      headRadius: kind === 'range' ? 0.15 : 0.21,
    };

    this.playAnimation(target, kind === 'hover' ? 'run' : 'idle', true);
    this.positionTarget(target, 0);
    this.group.add(root);
    this.targets.push(target);
  }

  private playAnimation(target: ActiveTarget, name: string, loop = true): void {
    if (target.currentAnim === name) return;
    const next = target.actions.get(name) ?? target.actions.get('idle');
    if (!next) return;
    const prev = target.actions.get(target.currentAnim);
    if (prev && prev !== next) {
      prev.fadeOut(0.16);
    }
    next.reset();
    next.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    next.clampWhenFinished = !loop;
    next.fadeIn(0.16).play();
    target.currentAnim = name;
  }

  private positionTarget(t: ActiveTarget, dt: number): void {
    t.orbitPhase += dt * t.orbitSpeed;
    t.bobPhase += dt * 2.1;

    const yaw = t.orbitBaseYaw + Math.sin(t.orbitPhase) * t.orbitAmp;
    const x = Math.sin(yaw) * t.radius;
    const z = -Math.cos(yaw) * t.radius;
    const y = t.baseHeight + Math.sin(t.bobPhase) * (t.kind === 'range' ? 0.06 : 0.18);

    t.root.position.set(x, y, z);
    t.root.lookAt(0, y * 0.4, 0);
  }

  private spawnShatterBurst(origin: THREE.Vector3, isCombat: boolean): void {
    const largeTmpl = this.templates.get('fragLarge')?.scene;
    const smallTmpl = this.templates.get('fragSmall')?.scene;
    const pieceCount = isCombat ? 9 : 6;

    for (let i = 0; i < pieceCount; i++) {
      let mesh: THREE.Object3D;
      const src = i % 2 === 0 ? largeTmpl : smallTmpl;
      if (src) {
        mesh = src.clone(true);
        mesh.scale.setScalar(0.32 + Math.random() * 0.25);
      } else {
        const mat = new THREE.MeshBasicMaterial({
          color: isCombat ? 0xff4d6d : 0x00f0ff,
          toneMapped: false,
        });
        mesh = new THREE.Mesh(new THREE.TetrahedronGeometry(0.12), mat);
      }
      mesh.position.copy(origin);
      this.group.add(mesh);

      const velocity = new THREE.Vector3(
        (Math.random() - 0.5) * 4.8,
        1.2 + Math.random() * 2.8,
        (Math.random() - 0.5) * 4.8
      );
      const rotSpeed = new THREE.Vector3(
        (Math.random() - 0.5) * 10,
        (Math.random() - 0.5) * 10,
        (Math.random() - 0.5) * 10
      );
      this.fragments.push({
        mesh,
        velocity,
        rotSpeed,
        life: 0.95 + Math.random() * 0.35,
        maxLife: 1.25,
      });
    }
  }

  private fireEnemyPlasma(target: ActiveTarget, camera: THREE.Camera): void {
    const origin = target.root.position.clone().add(new THREE.Vector3(0, 0.02, 0));
    const playerPos = camera.position.clone().add(new THREE.Vector3(0, -0.05, 0));
    const dir = playerPos.sub(origin).normalize();

    const geom = new THREE.SphereGeometry(0.085, 8, 8);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xff2244,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.copy(origin);
    this.group.add(mesh);

    const speed = target.kind === 'combat' ? 7.8 : 6.4;
    this.bolts.push({
      mesh,
      velocity: dir.multiplyScalar(speed),
      life: 2.2,
      damage: target.kind === 'combat' ? 22 : 14,
      attackerName: target.name,
      originWorld: origin,
    });
  }

  public update(dt: number, camera: THREE.Camera): void {
    if (!this.active) return;
    const safeDt = Math.min(dt, 0.05);
    this.elapsedSec += safeDt;

    // Timer expiration check
    if (this.elapsedSec >= this.matchDurationSec) {
      this.active = false;
      this.onSoloVictory?.(this.getStats());
      return;
    }

    // Keep 3–4 active targets alive dynamically
    const aliveCount = this.targets.filter((t) => t.alive).length;
    const desiredActive = this.kills >= 6 ? 4 : 3;
    if (aliveCount < desiredActive && this.kills < this.killGoal) {
      this.spawnDelayTimer -= safeDt;
      if (this.spawnDelayTimer <= 0) {
        const roll = Math.random();
        const kind: SoloTargetKind =
          this.kills >= 5
            ? roll < 0.55
              ? 'combat'
              : roll < 0.85
                ? 'hover'
                : 'range'
            : roll < 0.45
              ? 'hover'
              : roll < 0.78
                ? 'combat'
                : 'range';
        this.spawnTarget(kind);
        this.spawnDelayTimer = 0.85;
      }
    }

    // Update targets
    for (let i = this.targets.length - 1; i >= 0; i--) {
      const t = this.targets[i];
      t.mixer?.update(safeDt);

      // Hit flash decay
      if (t.hitFlashTimer > 0) {
        t.hitFlashTimer = Math.max(0, t.hitFlashTimer - safeDt);
        const flashIntensity = t.hitFlashTimer > 0 ? 1.8 : 0;
        for (const mat of t.hitMaterials) {
          if (flashIntensity > 0) {
            mat.emissiveIntensity = 2.4;
          } else if (t.kind !== 'range') {
            const mn = (mat.name || '').toLowerCase();
            mat.emissiveIntensity = mn.includes('edge') || mn.includes('main2') ? 1.6 : 0;
          } else {
            mat.emissiveIntensity = 0;
          }
        }
      }

      if (!t.alive) {
        t.deadTimer -= safeDt;
        t.root.position.y -= safeDt * 0.9;
        t.root.rotation.x += safeDt * 1.4;
        if (t.deadTimer <= 0) {
          t.mixer?.stopAllAction();
          this.group.remove(t.root);
          this.targets.splice(i, 1);
        }
        continue;
      }

      this.positionTarget(t, safeDt);

      // Drone telegraph & plasma attack cycle
      if (t.kind !== 'range' && this.playerAlive) {
        if (t.isTelegraphing) {
          t.telegraphTimer -= safeDt;
          const pulse = 1 - Math.max(0, t.telegraphTimer) / 0.7;
          const mat = t.telegraphOrb.material as THREE.MeshBasicMaterial;
          mat.opacity = 0.35 + pulse * 0.65;
          t.telegraphOrb.scale.setScalar(0.65 + pulse * 1.15);

          if (t.telegraphTimer <= 0) {
            t.isTelegraphing = false;
            mat.opacity = 0;
            this.playAnimation(t, 'shoot', false);
            this.fireEnemyPlasma(t, camera);
            t.attackCooldown = t.kind === 'combat' ? 3.2 + Math.random() * 2.0 : 4.2 + Math.random() * 2.4;
            window.setTimeout(() => {
              if (t.alive) this.playAnimation(t, t.kind === 'hover' ? 'run' : 'idle', true);
            }, 420);
          }
        } else {
          t.attackCooldown -= safeDt;
          if (t.attackCooldown <= 0) {
            t.isTelegraphing = true;
            t.telegraphTimer = 0.7;
            this.playAnimation(t, 'attack', false);
          }
        }
      } else {
        (t.telegraphOrb.material as THREE.MeshBasicMaterial).opacity = 0;
        t.isTelegraphing = false;
      }
    }

    // Update enemy plasma bolts
    const camPos = camera.position;
    const camForward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);

    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const bolt = this.bolts[i];
      bolt.life -= safeDt;
      bolt.mesh.position.addScaledVector(bolt.velocity, safeDt);

      const distToPlayer = bolt.mesh.position.distanceTo(camPos);
      if (distToPlayer < 0.78 && this.playerAlive) {
        // Compute relative incoming angle (0 = front, +90 = right, -90 = left)
        const toSrc = bolt.originWorld.clone().sub(camPos).normalize();
        const fDot = toSrc.dot(camForward);
        const rDot = toSrc.dot(camRight);
        const directionDeg = (Math.atan2(rDot, fDot) * 180) / Math.PI;

        this.onPlayerDamaged?.({
          damage: bolt.damage,
          attackerName: bolt.attackerName,
          directionDeg,
        });

        this.group.remove(bolt.mesh);
        bolt.mesh.geometry.dispose();
        (bolt.mesh.material as THREE.Material).dispose();
        this.bolts.splice(i, 1);
        continue;
      }

      if (bolt.life <= 0) {
        this.group.remove(bolt.mesh);
        bolt.mesh.geometry.dispose();
        (bolt.mesh.material as THREE.Material).dispose();
        this.bolts.splice(i, 1);
      }
    }

    // Update shatter fragments
    for (let i = this.fragments.length - 1; i >= 0; i--) {
      const f = this.fragments[i];
      f.life -= safeDt;
      f.velocity.y -= 9.5 * safeDt;
      f.mesh.position.addScaledVector(f.velocity, safeDt);
      f.mesh.rotation.x += f.rotSpeed.x * safeDt;
      f.mesh.rotation.y += f.rotSpeed.y * safeDt;
      f.mesh.rotation.z += f.rotSpeed.z * safeDt;

      const s = Math.max(0.01, f.life / f.maxLife);
      f.mesh.scale.multiplyScalar(0.97);
      if (f.life <= 0 || s <= 0.02) {
        this.group.remove(f.mesh);
        this.fragments.splice(i, 1);
      }
    }
  }

  /**
   * Perform center-screen hitscan check against all live Solo drones/targets.
   * Returns exact anatomical zone (head / torso / limb) and updates drone HP/Shield.
   */
  public raycastShot(camera: THREE.Camera, weaponId: WeaponId, spreadDeg = 0): SoloShotResult {
    this.shotsFired++;

    // Slight spread perturbation in NDC
    const spreadRad = ((spreadDeg * Math.PI) / 180) * 0.45;
    const ndcX = (Math.random() - 0.5) * spreadRad;
    const ndcY = (Math.random() - 0.5) * spreadRad;
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
    const ray = this.raycaster.ray;

    let bestTarget: ActiveTarget | null = null;
    let bestDist = Infinity;
    let bestPoint = new THREE.Vector3();
    let bestZone: HitZone = 'torso';

    const tmpClosest = new THREE.Vector3();
    const headCenter = new THREE.Vector3();

    for (const t of this.targets) {
      if (!t.alive) continue;
      const center = t.root.position;
      headCenter.set(center.x, center.y + t.headOffsetY, center.z);

      // Distance from ray to head sphere first (generous crit precision)
      const headClosest = ray.closestPointToPoint(headCenter, tmpClosest);
      const distRayToHead = headClosest.distanceTo(headCenter);
      const distFromCam = headClosest.distanceTo(ray.origin);

      // Must be in front of camera
      const toCenter = center.clone().sub(ray.origin);
      if (toCenter.dot(ray.direction) <= 0.2) continue;

      if (distRayToHead <= t.headRadius * 1.15 && distFromCam < bestDist) {
        bestTarget = t;
        bestDist = distFromCam;
        bestPoint.copy(headClosest);
        bestZone = 'head';
        continue;
      }

      // Check body/torso vs outer limb/wing
      const bodyClosest = ray.closestPointToPoint(center, tmpClosest);
      const distRayToBody = bodyClosest.distanceTo(center);
      if (distRayToBody <= t.bodyRadius * 1.25 && distFromCam < bestDist) {
        bestTarget = t;
        bestDist = distFromCam;
        bestPoint.copy(bodyClosest);
        bestZone = distRayToBody <= t.bodyRadius * 0.72 ? 'torso' : 'limb';
      }
    }

    if (!bestTarget) {
      return {
        hit: false,
        damage: 0,
        shieldAbsorbed: 0,
        shieldBroken: false,
        killed: false,
        screenX: 0.5,
        screenY: 0.5,
      };
    }

    this.shotsHit++;
    if (bestZone === 'head') this.headshots++;

    const rawDamage = WEAPON_DAMAGE_TABLE[weaponId][bestZone];
    let remaining = rawDamage;
    let shieldAbsorbed = 0;
    let shieldBroken = false;

    if (bestTarget.shield > 0) {
      shieldAbsorbed = Math.min(bestTarget.shield, remaining);
      bestTarget.shield -= shieldAbsorbed;
      remaining -= shieldAbsorbed;
      if (bestTarget.shield <= 0) {
        shieldBroken = true;
      }
    }

    if (remaining > 0) {
      bestTarget.hp = Math.max(0, bestTarget.hp - remaining);
    }

    bestTarget.hitFlashTimer = 0.11;

    // Project hit point to screen normalized coordinates for floating damage numbers
    const proj = bestPoint.clone().project(camera);
    const screenX = Math.max(0.15, Math.min(0.85, (proj.x + 1) * 0.5));
    const screenY = Math.max(0.15, Math.min(0.85, (1 - proj.y) * 0.5));

    let killed = false;
    if (bestTarget.hp <= 0) {
      killed = true;
      bestTarget.alive = false;
      bestTarget.isTelegraphing = false;
      (bestTarget.telegraphOrb.material as THREE.MeshBasicMaterial).opacity = 0;
      bestTarget.deadTimer = 0.65;
      this.playAnimation(bestTarget, 'dead', false);
      this.spawnShatterBurst(bestTarget.root.position.clone(), bestTarget.kind === 'combat');

      this.kills++;
      this.onBotKilled?.(bestTarget.name, bestZone, this.kills, this.killGoal);

      if (this.kills >= this.killGoal) {
        this.active = false;
        this.victoryTimerId = window.setTimeout(() => {
          this.victoryTimerId = null;
          this.onSoloVictory?.(this.getStats());
        }, 420);
      }
    }

    return {
      hit: true,
      botId: bestTarget.id,
      botName: bestTarget.name,
      zone: bestZone,
      damage: rawDamage,
      shieldAbsorbed,
      shieldBroken,
      killed,
      hitPointWorld: bestPoint,
      screenX,
      screenY,
      remainingHp: bestTarget.hp,
      remainingShield: bestTarget.shield,
    };
  }

  /** Project live solo targets into screen space for HUD lock-on brackets & view warning. */
  public getProjectedTargets(camera: THREE.Camera): SoloProjectedTarget[] {
    if (!this.active) return [];
    const results: SoloProjectedTarget[] = [];
    const camPos = camera.position;
    const camForward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    const tmp = new THREE.Vector3();

    for (const t of this.targets) {
      if (!t.alive) continue;
      const worldPos = t.root.position;
      const dist = worldPos.distanceTo(camPos);
      const toTarget = tmp.copy(worldPos).sub(camPos).normalize();
      const inFront = toTarget.dot(camForward) > 0.08;

      const projected = worldPos.clone().project(camera);
      const sx = (projected.x + 1) * 0.5;
      const sy = (1 - projected.y) * 0.5;
      const onScreen = inFront && sx >= 0.04 && sx <= 0.96 && sy >= 0.05 && sy <= 0.95;

      let offscreenDir: 'left' | 'right' | 'behind' | null = null;
      if (!onScreen) {
        const rightDot = toTarget.dot(camRight);
        if (!inFront) {
          offscreenDir = rightDot >= 0 ? 'right' : 'left';
        } else {
          offscreenDir = sx < 0.5 ? 'left' : 'right';
        }
      }

      const span = Math.max(0.06, Math.min(0.24, (t.bodyRadius * 1.4) / Math.max(dist, 1.5)));
      results.push({
        id: t.id,
        name: t.name,
        kind: t.kind,
        x: sx,
        y: sy,
        width: span,
        height: span * 1.45,
        hpRatio: t.hp / t.maxHp,
        shieldRatio: t.maxShield > 0 ? t.shield / t.maxShield : 0,
        isTelegraphing: t.isTelegraphing,
        onScreen,
        offscreenDir,
        distance: dist,
      });
    }

    return results;
  }

  public dispose(): void {
    this.stop();
  }
}
