import * as THREE from 'three';

const SPARK_POOL_SIZE = 128;
const RING_POOL_SIZE = 16;
const FLASH_POOL_SIZE = 12;

const RING_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const RING_FRAGMENT_SHADER = /* glsl */ `
uniform float uProgress;
uniform float uMode;
uniform vec3 uColorA;
uniform vec3 uColorB;
varying vec2 vUv;

// Fast hexagonal grid pattern for holographic shield ripple shimmer
float hexGrid(vec2 p) {
  p *= 9.5;
  vec2 r = vec2(1.0, 1.7320508);
  vec2 h = r * 0.5;
  vec2 a = mod(p, r) - h;
  vec2 b = mod(p - h, r) - h;
  vec2 gv = dot(a, a) < dot(b, b) ? a : b;
  float edgeDist = max(abs(gv.x), dot(abs(gv), normalize(r)));
  return smoothstep(0.41, 0.49, edgeDist);
}

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float dist = length(p);
  if (dist > 1.0) discard;

  float t = clamp(uProgress, 0.0, 1.0);
  float fade = 1.0 - smoothstep(0.25, 1.0, t);
  vec3 col = vec3(0.0);
  float alpha = 0.0;

  if (uMode < 0.5) {
    // Mode 0: Enemy Hit / Crit electric plasma shockwave & starburst
    float radius = mix(0.10, 0.92, pow(t, 0.65));
    float ringW = mix(0.14, 0.04, t);
    float ring = exp(-pow((dist - radius) / max(ringW, 0.01), 2.0));

    float angle = atan(p.y, p.x);
    float rays = pow(abs(cos(angle * 3.0)), 6.0) * (1.0 - smoothstep(0.0, 0.85, dist)) * (1.0 - t);
    float core = exp(-dist * dist * 16.0) * (1.0 - smoothstep(0.0, 0.55, t));

    col = mix(uColorA, uColorB, clamp(core + rays * 0.8, 0.0, 1.0)) * (ring * 1.35 + rays * 1.2 + core * 1.9);
    alpha = clamp((ring + rays + core) * fade, 0.0, 1.0);
  } else if (uMode < 1.5) {
    // Mode 1: Holographic Shield Hit expanding double ripple ring with hex interference
    float outerR = mix(0.14, 0.94, 1.0 - pow(1.0 - t, 2.2));
    float innerR = mix(0.04, 0.72, pow(t, 0.85));

    float outerRing = exp(-pow((dist - outerR) / 0.065, 2.0));
    float innerRing = exp(-pow((dist - innerR) / 0.045, 2.0)) * 0.72;
    float discMask = (1.0 - smoothstep(outerR - 0.02, outerR + 0.06, dist)) * smoothstep(0.0, 0.15, dist);
    float hex = hexGrid(p * (1.0 + t * 0.35)) * discMask * (1.0 - t) * 0.85;

    // Slight angular arc pulse around shield ripple
    float angle = atan(p.y, p.x);
    float arcMod = 0.78 + 0.22 * sin(angle * 6.0 - t * 14.0);

    float energy = (outerRing * 1.45 + innerRing + hex) * arcMod;
    col = mix(uColorB, uColorA, clamp(outerRing + hex * 0.6, 0.0, 1.0)) * energy;
    alpha = clamp(energy * fade, 0.0, 1.0);
  } else {
    // Mode 2: Cover Ricochet glancing orange-cyan deflection flare
    float radius = mix(0.08, 0.86, pow(t, 0.6));
    float ring = exp(-pow((dist - radius) / 0.075, 2.0));
    float angle = atan(p.y, p.x);
    float slash = pow(abs(cos(angle * 2.0 + 0.6)), 10.0) * (1.0 - dist) * (1.0 - t);
    float hotCore = exp(-dist * dist * 20.0) * (1.0 - smoothstep(0.0, 0.48, t));

    col = uColorA * (hotCore * 2.1 + slash * 1.4) + uColorB * (ring * 1.25);
    alpha = clamp((ring + slash + hotCore) * fade, 0.0, 1.0);
  }

  col *= fade;
  if (alpha < 0.005) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

interface PooledSpark {
  active: boolean;
  dirtyZero: boolean;
  age: number;
  maxLife: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  gravity: number;
  drag: number;
  thickness: number;
  lengthScale: number;
  r: number;
  g: number;
  b: number;
}

interface PooledRing {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  active: boolean;
  age: number;
  maxLife: number;
  startScale: number;
  endScale: number;
  billboard: boolean;
  spinSpeed: number;
}

interface PooledFlash {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  active: boolean;
  age: number;
  maxLife: number;
  startScale: number;
  endScale: number;
}

const UP_AXIS = new THREE.Vector3(0, 1, 0);
const ORIGIN = new THREE.Vector3(0, 0, 0);

/**
 * 100% object-pooled additive 3D impact VFX system attached to `worldScene`.
 * Zero per-hit geometry/material/object allocations:
 * - 128 instanced HDR plasma sparks (1 draw call)
 * - 16 expanding shader shockwave / holographic shield ripple rings
 * - 12 volumetric additive impact core flash orbs
 */
export class ImpactVfx {
  public readonly root = new THREE.Group();

  private readonly sparkGeom: THREE.OctahedronGeometry;
  private readonly sparkMat: THREE.MeshBasicMaterial;
  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly sparks: PooledSpark[] = [];
  private sparkCursor = 0;

  private readonly ringGeom: THREE.PlaneGeometry;
  private readonly rings: PooledRing[] = [];
  private ringCursor = 0;

  private readonly flashGeom: THREE.SphereGeometry;
  private readonly flashes: PooledFlash[] = [];
  private flashCursor = 0;

  private camera: THREE.Camera | null = null;
  private attachedScene: THREE.Scene | null = null;

  // Scratch math objects (zero per-frame allocations)
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpColor = new THREE.Color();
  private readonly tmpNormal = new THREE.Vector3();
  private readonly tmpTangentA = new THREE.Vector3();
  private readonly tmpTangentB = new THREE.Vector3();
  private readonly tmpLookTarget = new THREE.Vector3();
  private readonly zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(scene?: THREE.Scene) {
    this.root.name = 'ImpactVfxRoot';

    // 1. Pre-allocate 128 instanced plasma spark shards (1 draw call for all sparks!)
    this.sparkGeom = new THREE.OctahedronGeometry(1, 0);
    this.sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.sparkMesh = new THREE.InstancedMesh(this.sparkGeom, this.sparkMat, SPARK_POOL_SIZE);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.renderOrder = 12;

    const initWhite = new THREE.Color(1, 1, 1);
    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      this.sparkMesh.setMatrixAt(i, this.zeroMat);
      this.sparkMesh.setColorAt(i, initWhite);
      this.sparks.push({
        active: false,
        dirtyZero: false,
        age: 0,
        maxLife: 0.25,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        gravity: 4.5,
        drag: 3.2,
        thickness: 0.01,
        lengthScale: 0.045,
        r: 0,
        g: 1.8,
        b: 2.2,
      });
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    if (this.sparkMesh.instanceColor) {
      this.sparkMesh.instanceColor.needsUpdate = true;
    }
    this.root.add(this.sparkMesh);

    // 2. Pre-allocate 16 expanding shockwave / holographic shield ripple quads
    this.ringGeom = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < RING_POOL_SIZE; i++) {
      const material = new THREE.ShaderMaterial({
        uniforms: {
          uProgress: { value: 0 },
          uMode: { value: 0 },
          uColorA: { value: new THREE.Color(0x00f0ff) },
          uColorB: { value: new THREE.Color(0xffffff) },
        },
        vertexShader: RING_VERTEX_SHADER,
        fragmentShader: RING_FRAGMENT_SHADER,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(this.ringGeom, material);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 11;
      this.root.add(mesh);

      this.rings.push({
        mesh,
        material,
        active: false,
        age: 0,
        maxLife: 0.3,
        startScale: 0.15,
        endScale: 0.7,
        billboard: true,
        spinSpeed: 0,
      });
    }

    // 3. Pre-allocate 12 volumetric additive core impact flashes
    this.flashGeom = new THREE.SphereGeometry(0.055, 10, 8);
    for (let i = 0; i < FLASH_POOL_SIZE; i++) {
      const material = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(this.flashGeom, material);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 13;
      this.root.add(mesh);

      this.flashes.push({
        mesh,
        material,
        active: false,
        age: 0,
        maxLife: 0.09,
        startScale: 0.5,
        endScale: 2.1,
      });
    }

    if (scene) {
      this.attachToScene(scene);
    }
  }

  public attachToScene(scene: THREE.Scene): void {
    if (this.attachedScene === scene) return;
    if (this.attachedScene) {
      this.attachedScene.remove(this.root);
    }
    this.attachedScene = scene;
    scene.add(this.root);
  }

  public setCamera(camera: THREE.Camera | null): void {
    this.camera = camera;
  }

  /**
   * Electric cyan spark burst on body hit; blazing gold + electric cyan burst & double flare on crit/headshot.
   */
  public spawnEnemyHit(pos: THREE.Vector3, isCrit = false): void {
    const sparkCount = isCrit ? 22 : 14;
    for (let i = 0; i < sparkCount; i++) {
      const sp = this.acquireSpark();
      const theta = Math.random() * Math.PI * 2;
      const cosPhi = Math.random() * 2 - 1;
      const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));
      const speed = (isCrit ? 3.2 : 2.3) + Math.random() * (isCrit ? 3.4 : 2.4);

      sp.pos.copy(pos);
      sp.vel.set(sinPhi * Math.cos(theta) * speed, cosPhi * speed + 0.5, sinPhi * Math.sin(theta) * speed);
      sp.maxLife = (isCrit ? 0.24 : 0.18) + Math.random() * 0.16;
      sp.gravity = 5.2;
      sp.drag = 3.8;
      sp.thickness = isCrit ? 0.011 : 0.0085;
      sp.lengthScale = isCrit ? 0.042 : 0.032;

      if (isCrit && i % 3 !== 0) {
        // Blazing HDR crit gold
        sp.r = 2.65;
        sp.g = 1.95;
        sp.b = 0.28;
      } else if (i % 4 === 0) {
        // Electric ice-white plasma core
        sp.r = 1.85;
        sp.g = 2.35;
        sp.b = 2.6;
      } else {
        // Electric neon cyan
        sp.r = 0.12;
        sp.g = 2.15;
        sp.b = 2.55;
      }
    }

    // Expanding impact shockwave starburst
    const ring = this.acquireRing();
    ring.mesh.position.copy(pos);
    ring.billboard = true;
    ring.maxLife = isCrit ? 0.34 : 0.24;
    ring.startScale = isCrit ? 0.18 : 0.14;
    ring.endScale = isCrit ? 0.88 : 0.56;
    ring.spinSpeed = isCrit ? 2.8 : 1.6;
    ring.material.uniforms.uMode.value = 0.0;
    if (isCrit) {
      (ring.material.uniforms.uColorA.value as THREE.Color).setRGB(2.6, 1.85, 0.25);
      (ring.material.uniforms.uColorB.value as THREE.Color).setRGB(0.25, 2.2, 2.6);
    } else {
      (ring.material.uniforms.uColorA.value as THREE.Color).setRGB(0.12, 2.1, 2.55);
      (ring.material.uniforms.uColorB.value as THREE.Color).setRGB(1.8, 2.4, 2.6);
    }
    this.orientRing(ring, null);

    if (isCrit) {
      // Secondary outer golden crit halo
      const halo = this.acquireRing();
      halo.mesh.position.copy(pos);
      halo.billboard = true;
      halo.maxLife = 0.42;
      halo.startScale = 0.24;
      halo.endScale = 1.15;
      halo.spinSpeed = -2.1;
      halo.material.uniforms.uMode.value = 0.0;
      (halo.material.uniforms.uColorA.value as THREE.Color).setRGB(2.4, 1.65, 0.2);
      (halo.material.uniforms.uColorB.value as THREE.Color).setRGB(2.8, 2.5, 1.4);
      this.orientRing(halo, null);
    }

    // Volumetric flash core
    const flash = this.acquireFlash();
    flash.mesh.position.copy(pos);
    flash.maxLife = isCrit ? 0.12 : 0.085;
    flash.startScale = isCrit ? 1.15 : 0.8;
    flash.endScale = isCrit ? 3.2 : 2.1;
    if (isCrit) {
      flash.material.color.setRGB(2.8, 2.15, 0.55);
    } else {
      flash.material.color.setRGB(0.45, 2.35, 2.7);
    }
  }

  /**
   * Expanding holographic cyan-blue shield ripple ring with tangential ion deflection sparks.
   */
  public spawnShieldHit(pos: THREE.Vector3, normal?: THREE.Vector3): void {
    const faceDir = this.resolveSurfaceNormal(pos, normal);

    // Primary expanding holographic hex ripple ring
    const ring1 = this.acquireRing();
    ring1.mesh.position.copy(pos);
    ring1.billboard = !normal;
    ring1.maxLife = 0.38;
    ring1.startScale = 0.2;
    ring1.endScale = 0.96;
    ring1.spinSpeed = 0.8;
    ring1.material.uniforms.uMode.value = 1.0;
    (ring1.material.uniforms.uColorA.value as THREE.Color).setRGB(0.18, 2.25, 2.75);
    (ring1.material.uniforms.uColorB.value as THREE.Color).setRGB(0.08, 1.15, 2.65);
    this.orientRing(ring1, normal ?? null);

    // Tight inner secondary ripple echo
    const ring2 = this.acquireRing();
    ring2.mesh.position.copy(pos).addScaledVector(faceDir, 0.015);
    ring2.billboard = !normal;
    ring2.maxLife = 0.26;
    ring2.startScale = 0.12;
    ring2.endScale = 0.62;
    ring2.spinSpeed = -1.2;
    ring2.material.uniforms.uMode.value = 1.0;
    (ring2.material.uniforms.uColorA.value as THREE.Color).setRGB(1.4, 2.45, 2.8);
    (ring2.material.uniforms.uColorB.value as THREE.Color).setRGB(0.1, 1.85, 2.5);
    this.orientRing(ring2, normal ?? null);

    // Tangential shield-skimming sparks along the ripple plane
    this.buildTangentBasis(faceDir);
    for (let i = 0; i < 10; i++) {
      const sp = this.acquireSpark();
      const angle = (i / 10) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      const speed = 1.8 + Math.random() * 1.9;
      sp.pos.copy(pos);
      sp.vel
        .set(0, 0, 0)
        .addScaledVector(this.tmpTangentA, Math.cos(angle) * speed)
        .addScaledVector(this.tmpTangentB, Math.sin(angle) * speed)
        .addScaledVector(faceDir, 0.45 + Math.random() * 0.6);
      sp.maxLife = 0.18 + Math.random() * 0.12;
      sp.gravity = 1.4;
      sp.drag = 4.6;
      sp.thickness = 0.008;
      sp.lengthScale = 0.036;
      sp.r = 0.18;
      sp.g = 2.05;
      sp.b = 2.7;
    }

    const flash = this.acquireFlash();
    flash.mesh.position.copy(pos);
    flash.maxLife = 0.11;
    flash.startScale = 0.9;
    flash.endScale = 2.5;
    flash.material.color.setRGB(0.25, 2.05, 2.75);
  }

  /**
   * Deflected orange-cyan ricochet sparks when shots strike real-world desks/walls blocking an enemy.
   */
  public spawnCoverRicochet(pos: THREE.Vector3, normal?: THREE.Vector3): void {
    const deflectDir = this.resolveSurfaceNormal(pos, normal);
    this.buildTangentBasis(deflectDir);

    // 16 bouncing molten-orange + ionized-cyan ricochet sparks in a deflected cone
    for (let i = 0; i < 16; i++) {
      const sp = this.acquireSpark();
      const angle = Math.random() * Math.PI * 2;
      const spread = 0.35 + Math.random() * 0.95;
      const speed = 2.6 + Math.random() * 3.8;

      sp.pos.copy(pos);
      sp.vel
        .copy(deflectDir)
        .multiplyScalar(speed * (0.65 + Math.random() * 0.55))
        .addScaledVector(this.tmpTangentA, Math.cos(angle) * speed * spread)
        .addScaledVector(this.tmpTangentB, Math.sin(angle) * speed * spread);
      sp.vel.y += 0.9 + Math.random() * 1.1; // Crisp upward deflection arc off desks/cover
      sp.maxLife = 0.24 + Math.random() * 0.2;
      sp.gravity = 8.4;
      sp.drag = 2.4;
      sp.thickness = 0.009;
      sp.lengthScale = 0.044;

      if (i % 3 === 0) {
        // Ionized laser cyan spark mixed into the ricochet shower
        sp.r = 0.18;
        sp.g = 2.15;
        sp.b = 2.55;
      } else if (i % 3 === 1) {
        // Hot fiery orange ricochet spark
        sp.r = 2.75;
        sp.g = 1.05;
        sp.b = 0.18;
      } else {
        // Bright molten amber-yellow spark
        sp.r = 2.85;
        sp.g = 1.8;
        sp.b = 0.32;
      }
    }

    // Glancing orange-cyan ricochet flare
    const ring = this.acquireRing();
    ring.mesh.position.copy(pos);
    ring.billboard = !normal;
    ring.maxLife = 0.22;
    ring.startScale = 0.14;
    ring.endScale = 0.54;
    ring.spinSpeed = 3.2;
    ring.material.uniforms.uMode.value = 2.0;
    (ring.material.uniforms.uColorA.value as THREE.Color).setRGB(2.8, 1.25, 0.22);
    (ring.material.uniforms.uColorB.value as THREE.Color).setRGB(0.18, 2.15, 2.55);
    this.orientRing(ring, normal ?? null);

    const flash = this.acquireFlash();
    flash.mesh.position.copy(pos);
    flash.maxLife = 0.08;
    flash.startScale = 0.7;
    flash.endScale = 1.95;
    flash.material.color.setRGB(2.75, 1.45, 0.35);
  }

  public update(dt: number, camera?: THREE.Camera): void {
    const safeDt = Math.min(Math.max(Number.isFinite(dt) ? dt : 1 / 60, 0), 0.05);
    const activeCam = camera ?? this.camera;
    const camPos = activeCam ? activeCam.position : ORIGIN;

    // 1. Update pooled plasma sparks
    let sparkMatrixDirty = false;
    let sparkColorDirty = false;

    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      const sp = this.sparks[i];
      if (!sp.active) {
        if (sp.dirtyZero) {
          this.sparkMesh.setMatrixAt(i, this.zeroMat);
          sp.dirtyZero = false;
          sparkMatrixDirty = true;
        }
        continue;
      }

      sp.age += safeDt;
      if (sp.age >= sp.maxLife) {
        sp.active = false;
        sp.dirtyZero = false;
        this.sparkMesh.setMatrixAt(i, this.zeroMat);
        sparkMatrixDirty = true;
        continue;
      }

      // Ballistic integration with exponential air drag
      const dampFactor = Math.exp(-sp.drag * safeDt);
      sp.vel.multiplyScalar(dampFactor);
      sp.vel.y -= sp.gravity * safeDt;
      sp.pos.addScaledVector(sp.vel, safeDt);

      const lifeRatio = 1 - sp.age / sp.maxLife;
      const speed = sp.vel.length();
      if (speed > 0.001) {
        this.tmpDir.copy(sp.vel).multiplyScalar(1 / speed);
      } else {
        this.tmpDir.copy(UP_AXIS);
      }
      this.tmpQuat.setFromUnitVectors(UP_AXIS, this.tmpDir);

      const width = sp.thickness * (0.35 + lifeRatio * 0.65);
      const streakLen = Math.max(width * 2.2, speed * sp.lengthScale * (0.4 + lifeRatio * 0.6));
      this.tmpScale.set(width, streakLen, width);
      this.tmpMat.compose(sp.pos, this.tmpQuat, this.tmpScale);
      this.sparkMesh.setMatrixAt(i, this.tmpMat);
      sparkMatrixDirty = true;

      const fade = lifeRatio * lifeRatio;
      this.tmpColor.setRGB(sp.r * fade, sp.g * fade, sp.b * fade);
      this.sparkMesh.setColorAt(i, this.tmpColor);
      sparkColorDirty = true;
    }

    if (sparkMatrixDirty) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
    }
    if (sparkColorDirty && this.sparkMesh.instanceColor) {
      this.sparkMesh.instanceColor.needsUpdate = true;
    }

    // 2. Update pooled shockwave / holographic shield ripple rings
    for (let i = 0; i < RING_POOL_SIZE; i++) {
      const ring = this.rings[i];
      if (!ring.active) continue;

      ring.age += safeDt;
      if (ring.age >= ring.maxLife) {
        ring.active = false;
        ring.mesh.visible = false;
        continue;
      }

      const progress = ring.age / ring.maxLife;
      const easeOut = 1 - Math.pow(1 - progress, 2.2);
      const scale = ring.startScale + (ring.endScale - ring.startScale) * easeOut;

      ring.mesh.scale.setScalar(scale);
      ring.material.uniforms.uProgress.value = progress;

      if (ring.billboard) {
        ring.mesh.lookAt(camPos);
        if (ring.spinSpeed !== 0) {
          ring.mesh.rotateZ(ring.age * ring.spinSpeed);
        }
      }
    }

    // 3. Update pooled core flash orbs
    for (let i = 0; i < FLASH_POOL_SIZE; i++) {
      const fl = this.flashes[i];
      if (!fl.active) continue;

      fl.age += safeDt;
      if (fl.age >= fl.maxLife) {
        fl.active = false;
        fl.mesh.visible = false;
        continue;
      }

      const t = fl.age / fl.maxLife;
      const scale = fl.startScale + (fl.endScale - fl.startScale) * (1 - Math.pow(1 - t, 2));
      fl.mesh.scale.setScalar(scale);
      fl.material.opacity = (1 - t) * (1 - t);
    }
  }

  public clear(): void {
    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      this.sparks[i].active = false;
      this.sparks[i].dirtyZero = false;
      this.sparkMesh.setMatrixAt(i, this.zeroMat);
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;

    for (const r of this.rings) {
      r.active = false;
      r.mesh.visible = false;
    }
    for (const f of this.flashes) {
      f.active = false;
      f.mesh.visible = false;
    }
  }

  public dispose(): void {
    this.clear();
    if (this.attachedScene) {
      this.attachedScene.remove(this.root);
      this.attachedScene = null;
    }
    this.sparkGeom.dispose();
    this.sparkMat.dispose();
    this.ringGeom.dispose();
    for (const r of this.rings) {
      r.material.dispose();
    }
    this.flashGeom.dispose();
    for (const f of this.flashes) {
      f.material.dispose();
    }
  }

  private acquireSpark(): PooledSpark {
    for (let n = 0; n < SPARK_POOL_SIZE; n++) {
      const idx = (this.sparkCursor + n) % SPARK_POOL_SIZE;
      const candidate = this.sparks[idx];
      if (!candidate.active) {
        this.sparkCursor = (idx + 1) % SPARK_POOL_SIZE;
        candidate.active = true;
        candidate.age = 0;
        return candidate;
      }
    }
    const recycled = this.sparks[this.sparkCursor];
    this.sparkCursor = (this.sparkCursor + 1) % SPARK_POOL_SIZE;
    recycled.active = true;
    recycled.age = 0;
    return recycled;
  }

  private acquireRing(): PooledRing {
    for (let n = 0; n < RING_POOL_SIZE; n++) {
      const idx = (this.ringCursor + n) % RING_POOL_SIZE;
      const candidate = this.rings[idx];
      if (!candidate.active) {
        this.ringCursor = (idx + 1) % RING_POOL_SIZE;
        candidate.active = true;
        candidate.age = 0;
        candidate.mesh.visible = true;
        candidate.material.uniforms.uProgress.value = 0;
        return candidate;
      }
    }
    const recycled = this.rings[this.ringCursor];
    this.ringCursor = (this.ringCursor + 1) % RING_POOL_SIZE;
    recycled.active = true;
    recycled.age = 0;
    recycled.mesh.visible = true;
    recycled.material.uniforms.uProgress.value = 0;
    return recycled;
  }

  private acquireFlash(): PooledFlash {
    for (let n = 0; n < FLASH_POOL_SIZE; n++) {
      const idx = (this.flashCursor + n) % FLASH_POOL_SIZE;
      const candidate = this.flashes[idx];
      if (!candidate.active) {
        this.flashCursor = (idx + 1) % FLASH_POOL_SIZE;
        candidate.active = true;
        candidate.age = 0;
        candidate.mesh.visible = true;
        candidate.material.opacity = 1;
        return candidate;
      }
    }
    const recycled = this.flashes[this.flashCursor];
    this.flashCursor = (this.flashCursor + 1) % FLASH_POOL_SIZE;
    recycled.active = true;
    recycled.age = 0;
    recycled.mesh.visible = true;
    recycled.material.opacity = 1;
    return recycled;
  }

  private resolveSurfaceNormal(pos: THREE.Vector3, normal?: THREE.Vector3): THREE.Vector3 {
    if (normal && normal.lengthSq() > 1e-6) {
      return this.tmpNormal.copy(normal).normalize();
    }
    const camPos = this.camera ? this.camera.position : ORIGIN;
    this.tmpNormal.copy(camPos).sub(pos);
    if (this.tmpNormal.lengthSq() < 1e-6) {
      return this.tmpNormal.set(0, 0, 1);
    }
    return this.tmpNormal.normalize();
  }

  private buildTangentBasis(normal: THREE.Vector3): void {
    const ref = Math.abs(normal.y) < 0.92 ? UP_AXIS : this.tmpDir.set(1, 0, 0);
    this.tmpTangentA.crossVectors(normal, ref).normalize();
    this.tmpTangentB.crossVectors(normal, this.tmpTangentA).normalize();
  }

  private orientRing(ring: PooledRing, normal: THREE.Vector3 | null): void {
    if (normal && normal.lengthSq() > 1e-6) {
      this.tmpLookTarget.copy(ring.mesh.position).add(normal);
      ring.mesh.lookAt(this.tmpLookTarget);
    } else {
      const camPos = this.camera ? this.camera.position : ORIGIN;
      ring.mesh.lookAt(camPos);
    }
    ring.mesh.scale.setScalar(ring.startScale);
  }
}
