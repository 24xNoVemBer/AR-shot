import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { SkinId, TeamId, WeaponId } from '@ar-laser-tag/shared';
import { WeaponMotion, clamp, damp, type WeaponMotionInput } from './WeaponMotion';

export const WEAPON_LAYER = 1;

const TRACER_POOL_SIZE = 24;
const ARMS_GLB_PATH = '/assets/models/arms/fps-arm-gloved.glb';
const CLIP_LARGE_PATH = '/assets/models/weapons/kenney-blaster-kit/clip-large.glb';
const CLIP_SMALL_PATH = '/assets/models/weapons/kenney-blaster-kit/clip-small.glb';

interface HandPoseSpec {
  pos: [number, number, number];
  rot: [number, number, number];
  scale: number;
}

interface WeaponModelConfig {
  scifiPath: string;
  arcadePath: string;
  clipPath: string;
  clipScale: number;
  targetLength: number;
  hipOffset: [number, number, number];
  adsOffset: [number, number, number];
  muzzleLocal: [number, number, number];
  defaultMagWellLocal: [number, number, number];
  rightHand: HandPoseSpec;
  leftHand: HandPoseSpec;
  previewScale: number;
}

const WEAPON_MODELS: Record<WeaponId, WeaponModelConfig> = {
  gepard: {
    scifiPath: '/assets/models/weapons/quaternius-scifi/AR_4.glb',
    arcadePath: '/assets/models/weapons/kenney-blaster-kit/blaster-d.glb',
    clipPath: CLIP_LARGE_PATH,
    clipScale: 0.42,
    targetLength: 0.62,
    hipOffset: [0.19, -0.175, -0.49],
    adsOffset: [-0.19, 0.068, 0.075],
    muzzleLocal: [0, 0.048, -0.325],
    defaultMagWellLocal: [0, -0.055, -0.115],
    rightHand: {
      pos: [0.014, -0.022, 0.068],
      rot: [0.94, 0.74, -0.16],
      scale: 0.78,
    },
    leftHand: {
      pos: [-0.02, -0.018, -0.155],
      rot: [1.14, -1.18, -0.1],
      scale: 0.78,
    },
    previewScale: 1.05,
  },
  vortex: {
    scifiPath: '/assets/models/weapons/quaternius-scifi/SMG_1.glb',
    arcadePath: '/assets/models/weapons/kenney-blaster-kit/blaster-r.glb',
    clipPath: CLIP_SMALL_PATH,
    clipScale: 0.44,
    targetLength: 0.46,
    hipOffset: [0.185, -0.17, -0.45],
    adsOffset: [-0.185, 0.056, 0.068],
    muzzleLocal: [0, 0.062, -0.24],
    defaultMagWellLocal: [0, -0.052, -0.162],
    rightHand: {
      pos: [0.014, -0.02, 0.042],
      rot: [0.92, 0.72, -0.16],
      scale: 0.74,
    },
    leftHand: {
      pos: [-0.02, -0.014, -0.112],
      rot: [1.12, -1.2, -0.1],
      scale: 0.74,
    },
    previewScale: 1.15,
  },
  railx: {
    scifiPath: '/assets/models/weapons/quaternius-scifi/Sniper_3.glb',
    arcadePath: '/assets/models/weapons/kenney-blaster-kit/blaster-e.glb',
    clipPath: CLIP_LARGE_PATH,
    clipScale: 0.36,
    targetLength: 0.78,
    hipOffset: [0.2, -0.18, -0.54],
    adsOffset: [-0.2, 0.08, 0.095],
    muzzleLocal: [0, 0.042, -0.405],
    defaultMagWellLocal: [0, -0.052, 0.055],
    rightHand: {
      pos: [0.013, -0.022, 0.145],
      rot: [0.94, 0.74, -0.16],
      scale: 0.78,
    },
    leftHand: {
      pos: [-0.019, 0.002, -0.115],
      rot: [1.14, -1.16, -0.1],
      scale: 0.78,
    },
    previewScale: 0.92,
  },
};

interface SkinPalette {
  primary: number;
  accent: number;
  bodyDark: number;
  bodySteel: number;
  trimCeramic: number;
  emissiveIntensity: number;
  rimIntensity: number;
  arcade: boolean;
}

const SKIN_PALETTES: Record<SkinId, SkinPalette> = {
  nightwatch: {
    primary: 0x00f0ff,
    accent: 0x00a8ff,
    bodyDark: 0x0b121e,
    bodySteel: 0x19283e,
    trimCeramic: 0x243a54,
    emissiveIntensity: 1.72,
    rimIntensity: 1.08,
    arcade: false,
  },
  crimson: {
    primary: 0xff2e63,
    accent: 0xff6b35,
    bodyDark: 0x160b12,
    bodySteel: 0x2b1521,
    trimCeramic: 0x3d1e30,
    emissiveIntensity: 1.7,
    rimIntensity: 1.06,
    arcade: false,
  },
  arcade: {
    primary: 0x22d3ee,
    accent: 0xa855f7,
    bodyDark: 0x0f172a,
    bodySteel: 0x22334c,
    trimCeramic: 0x334155,
    emissiveIntensity: 1.28,
    rimIntensity: 0.56,
    arcade: true,
  },
};

// Bone curl offsets verified against fps-arm-gloved.glb 22-bone skeleton
const RIGHT_TRIGGER_BONES: Record<string, [number, number, number]> = {
  forearm: [-0.3, 0.0, 0.0],
  hand: [0.22, -0.05, 0.0],
  f_index_1: [0.35, 0, 0],
  f_index_2: [0.45, 0, 0],
  f_middle_1: [0.95, 0, 0],
  f_middle_2: [1.1, 0, 0],
  f_ring_1: [1.0, 0, 0],
  f_ring_2: [1.1, 0, 0],
  f_pinky_1: [1.0, 0, 0],
  f_pinky_2: [1.0, 0, 0],
  thumb_1: [0.18, 0.28, 0],
  thumb_2: [0.45, 0, 0],
};

const LEFT_FOREGRIP_BONES: Record<string, [number, number, number]> = {
  forearm: [-0.38, 0.0, 0.0],
  hand: [0.2, 0.08, 0.22],
  f_index_1: [0.75, 0, 0],
  f_index_2: [0.85, 0, 0],
  f_middle_1: [0.85, 0, 0],
  f_middle_2: [0.95, 0, 0],
  f_ring_1: [0.85, 0, 0],
  f_ring_2: [0.95, 0, 0],
  f_pinky_1: [0.8, 0, 0],
  f_pinky_2: [0.85, 0, 0],
  thumb_1: [-0.15, 0.22, 0],
  thumb_2: [0.28, 0, 0],
};

// Shared ArrayBuffer GLB cache so every WebGLRenderer context (main AR + Lobby/Victory previews)
// gets 100% isolated GPU buffers/textures with zero duplicate network fetches.
const glbBufferCache = new Map<string, Promise<ArrayBuffer>>();

function fetchGlbBuffer(path: string): Promise<ArrayBuffer> {
  let cached = glbBufferCache.get(path);
  if (!cached) {
    cached = fetch(path).then((res) => {
      if (!res.ok) throw new Error(`Failed to load GLB ${path} (${res.status})`);
      return res.arrayBuffer();
    });
    glbBufferCache.set(path, cached);
  }
  return cached;
}

function loadGlbScene(path: string): Promise<THREE.Group> {
  const basePath = path.slice(0, path.lastIndexOf('/') + 1);
  return fetchGlbBuffer(path).then(
    (buf) =>
      new Promise<THREE.Group>((resolve, reject) => {
        const loader = new GLTFLoader();
        loader.parse(
          buf.slice(0),
          basePath,
          (gltf) => resolve(gltf.scene),
          (err) => reject(err),
        );
      }),
  );
}

function setLayerRecursive(obj: THREE.Object3D, layer: number): void {
  obj.layers.set(layer);
  obj.traverse((child) => {
    child.layers.set(layer);
  });
}

function disposeObjectTree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry?.dispose();
    if (Array.isArray(mesh.material)) {
      for (const m of mesh.material) m.dispose();
    } else if (mesh.material) {
      mesh.material.dispose();
    }
  });
}

interface FresnelUniformHandle {
  uRimColor: THREE.IUniform<THREE.Color>;
  uRimIntensity: THREE.IUniform<number>;
  uFresnelPower: THREE.IUniform<number>;
  uCoreBoost: THREE.IUniform<number>;
  baseRimIntensity: number;
  isRail: boolean;
}

interface StyledWeaponMaterials {
  railMaterials: THREE.MeshStandardMaterial[];
  fresnelHandles: FresnelUniformHandle[];
}

/**
 * Injects a custom view-space Fresnel Rim-Glow & beveled chamfer highlight into
 * Three.js MeshStandardMaterial (`#include <emissivemap_fragment>` in r187).
 * Flat carbon-steel receiver planes stay dark, sharp & metallic while edges gleam cleanly.
 */
function attachWeaponFresnelShader(
  mat: THREE.MeshStandardMaterial,
  opts: {
    rimColor: THREE.Color;
    rimIntensity: number;
    fresnelPower: number;
    isRail: boolean;
  },
): FresnelUniformHandle {
  const handle: FresnelUniformHandle = {
    uRimColor: { value: opts.rimColor.clone() },
    uRimIntensity: { value: opts.rimIntensity },
    uFresnelPower: { value: opts.fresnelPower },
    uCoreBoost: { value: 1.0 },
    baseRimIntensity: opts.rimIntensity,
    isRail: opts.isRail,
  };

  mat.customProgramCacheKey = () => (opts.isRail ? 'ar-weapon-rail-fresnel-v2' : 'ar-weapon-body-fresnel-v2');
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRimColor = handle.uRimColor;
    shader.uniforms.uRimIntensity = handle.uRimIntensity;
    shader.uniforms.uFresnelPower = handle.uFresnelPower;
    shader.uniforms.uCoreBoost = handle.uCoreBoost;

    shader.fragmentShader =
      `uniform vec3 uRimColor;\nuniform float uRimIntensity;\nuniform float uFresnelPower;\nuniform float uCoreBoost;\n` +
      shader.fragmentShader;

    if (opts.isRail) {
      // Glowing energy rails: bright plasma core + saturated Fresnel edge falloff for 3D depth
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `
        #include <emissivemap_fragment>
        {
          vec3 vDir = normalize(vViewPosition);
          float ndotv = clamp(abs(dot(normal, vDir)), 0.0, 1.0);
          float core = mix(0.68, 1.38, pow(ndotv, 1.35));
          float rim = pow(1.0 - ndotv, uFresnelPower);
          totalEmissiveRadiance = totalEmissiveRadiance * (core * uCoreBoost) + uRimColor * (rim * uRimIntensity);
        }
        `,
      );
    } else {
      // Metallic carbon-steel receiver: crisp Fresnel bevel rim-glow without washing out flat faces
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `
        #include <emissivemap_fragment>
        {
          vec3 vDir = normalize(vViewPosition);
          float ndotv = clamp(abs(dot(normal, vDir)), 0.0, 1.0);
          float rim = pow(1.0 - ndotv, uFresnelPower);
          float bevelEdge = smoothstep(0.16, 0.92, rim);
          float topCatch = mix(0.84, 1.28, clamp(normal.y * 0.5 + 0.5, 0.0, 1.0));
          totalEmissiveRadiance += uRimColor * (bevelEdge * uRimIntensity * topCatch * uCoreBoost);
        }
        `,
      );
    }
  };
  mat.needsUpdate = true;

  return handle;
}

interface ArmSleeveUniformHandle {
  uStripeColor: THREE.IUniform<THREE.Color>;
  uStripeIntensity: THREE.IUniform<number>;
  uRimIntensity: THREE.IUniform<number>;
}

/**
 * Injects glowing Team Alpha Cyan / Team Omega Crimson dual cyber-cuff stripes
 * directly onto the skinned `fps-arm-gloved.glb` Sleeve geometry (zero extra mesh clipping).
 */
function attachArmSleeveShader(
  mat: THREE.MeshStandardMaterial,
  initialColor: THREE.Color,
): ArmSleeveUniformHandle {
  const handle: ArmSleeveUniformHandle = {
    uStripeColor: { value: initialColor.clone() },
    uStripeIntensity: { value: 1.88 },
    uRimIntensity: { value: 0.45 },
  };

  mat.customProgramCacheKey = () => 'ar-arm-sleeve-stripe-v2';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uStripeColor = handle.uStripeColor;
    shader.uniforms.uStripeIntensity = handle.uStripeIntensity;
    shader.uniforms.uRimIntensity = handle.uRimIntensity;

    shader.vertexShader = `varying vec3 vArmLocalPos;\n` + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>\nvArmLocalPos = position;`,
    );

    shader.fragmentShader =
      `varying vec3 vArmLocalPos;\nuniform vec3 uStripeColor;\nuniform float uStripeIntensity;\nuniform float uRimIntensity;\n` +
      shader.fragmentShader;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      /* glsl */ `
      #include <emissivemap_fragment>
      {
        // Rest-pose forearm axis in fps-arm-gloved.glb: wrist (0.329,-0.348,-0.203) -> elbow (0.183,-0.210,0.003)
        vec3 wristPos = vec3(0.329, -0.348, -0.203);
        vec3 forearmDir = normalize(vec3(-0.146, 0.138, 0.206));
        vec3 delta = vArmLocalPos - wristPos;
        float along = dot(delta, forearmDir);

        // Crisp dual cyber-stripe cuff bands + glowing longitudinal tactical ridge piping
        float cuffPrimary = smoothstep(0.016, 0.022, along) * (1.0 - smoothstep(0.044, 0.050, along));
        float cuffAccent = smoothstep(0.060, 0.064, along) * (1.0 - smoothstep(0.074, 0.078, along));
        vec3 radial = delta - forearmDir * along;
        float seamSpan = smoothstep(0.046, 0.058, along) * (1.0 - smoothstep(0.24, 0.275, along));
        float seamLine = smoothstep(0.018, 0.032, radial.y + radial.x * 0.42) * seamSpan * 0.55;
        float stripeMask = clamp(cuffPrimary + cuffAccent * 0.85 + seamLine, 0.0, 1.0);

        vec3 vDir = normalize(vViewPosition);
        float rim = pow(1.0 - clamp(abs(dot(normal, vDir)), 0.0, 1.0), 3.0);
        totalEmissiveRadiance += uStripeColor * (stripeMask * uStripeIntensity + rim * uRimIntensity);
      }
      `,
    );
  };
  mat.needsUpdate = true;

  return handle;
}

/**
 * Adds a subtle cybernetic Fresnel edge catch on the matte dark tactical gloves
 * so every finger gripping the trigger and foregrip stays clearly legible in dim & bright AR rooms.
 */
function attachArmGloveShader(
  mat: THREE.MeshStandardMaterial,
  initialColor: THREE.Color,
): THREE.IUniform<THREE.Color> {
  const uGloveRimColor: THREE.IUniform<THREE.Color> = { value: initialColor.clone() };
  mat.customProgramCacheKey = () => 'ar-arm-glove-rim-v2';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uGloveRimColor = uGloveRimColor;
    shader.fragmentShader = `uniform vec3 uGloveRimColor;\n` + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      /* glsl */ `
      #include <emissivemap_fragment>
      {
        vec3 vDir = normalize(vViewPosition);
        float rim = pow(1.0 - clamp(abs(dot(normal, vDir)), 0.0, 1.0), 3.2);
        totalEmissiveRadiance += uGloveRimColor * (smoothstep(0.22, 0.92, rim) * 0.42);
      }
      `,
    );
  };
  mat.needsUpdate = true;
  return uGloveRimColor;
}

/**
 * Normalize & orient weapon GLB so barrel points along -Z, upright along +Y,
 * centered cleanly at origin with consistent physical length.
 */
function normalizeWeaponModel(
  raw: THREE.Group,
  isArcade: boolean,
  targetLength: number,
): THREE.Group {
  const wrapper = new THREE.Group();
  const inner = new THREE.Group();
  inner.add(raw);

  // Strip embedded lights from any exported GLB
  raw.traverse((child) => {
    if ((child as THREE.Light).isLight) {
      child.visible = false;
    }
  });

  // Quaternius GLBs point barrel along +X; Kenney Blaster Kit points barrel along +Z
  if (isArcade) {
    inner.rotation.y = Math.PI;
  } else {
    inner.rotation.y = Math.PI / 2;
  }
  inner.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(inner);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  const scale = targetLength / maxDim;

  inner.scale.setScalar(scale);
  inner.position.set(-center.x * scale, -center.y * scale, -center.z * scale);
  wrapper.add(inner);
  wrapper.updateMatrixWorld(true);
  return wrapper;
}

/**
 * Apply NIGHTWATCH / CRIMSON / ARCADE sci-fi styling with Fresnel Rim-Glow
 * and metallic carbon-steel beveled receivers (preserving crisp chamfers instead of flat blown-out glow).
 */
function styleWeaponMaterials(root: THREE.Object3D, skinId: SkinId): StyledWeaponMaterials {
  const palette = SKIN_PALETTES[skinId];
  const primaryColor = new THREE.Color(palette.primary);
  const accentColor = new THREE.Color(palette.accent);
  const railMaterials: THREE.MeshStandardMaterial[] = [];
  const fresnelHandles: FresnelUniformHandle[] = [];

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;

    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const cloned = mats.map((m) => {
      const mat = m.clone() as THREE.MeshStandardMaterial;
      const name = (mat.name || '').toLowerCase();

      if (palette.arcade) {
        // Preserve Kenney colormap texture while adding sleek cyan Fresnel rim sheen
        mat.metalness = 0.42;
        mat.roughness = 0.36;
        mat.emissive = new THREE.Color(palette.primary);
        mat.emissiveIntensity = 0.14;
        fresnelHandles.push(
          attachWeaponFresnelShader(mat, {
            rimColor: primaryColor,
            rimIntensity: palette.rimIntensity,
            fresnelPower: 3.1,
            isRail: false,
          }),
        );
        railMaterials.push(mat);
      } else if (name.includes('main') || name.includes('glow')) {
        // True HDR plasma energy rails reacting smoothly to heat/charge
        mat.color = new THREE.Color(palette.primary);
        mat.emissive = new THREE.Color(palette.primary);
        mat.emissiveIntensity = palette.emissiveIntensity;
        mat.roughness = 0.18;
        mat.metalness = 0.35;
        mat.toneMapped = false;
        fresnelHandles.push(
          attachWeaponFresnelShader(mat, {
            rimColor: accentColor,
            rimIntensity: 0.72,
            fresnelPower: 2.2,
            isRail: true,
          }),
        );
        railMaterials.push(mat);
      } else if (name.includes('white')) {
        // Machined carbon-ceramic armor plates with crisp neon Fresnel bevel rims (never flat cyan blobs!)
        mat.color = new THREE.Color(palette.trimCeramic);
        mat.emissive = new THREE.Color(palette.accent);
        mat.emissiveIntensity = 0.12;
        mat.roughness = 0.22;
        mat.metalness = 0.78;
        mat.toneMapped = false;
        fresnelHandles.push(
          attachWeaponFresnelShader(mat, {
            rimColor: primaryColor,
            rimIntensity: palette.rimIntensity * 1.38,
            fresnelPower: 2.45,
            isRail: false,
          }),
        );
      } else if (name.includes('grey') || name.includes('gray')) {
        // Brushed titanium-steel sub-frame with crisp bevel highlights
        mat.color = new THREE.Color(palette.bodySteel);
        mat.emissive = new THREE.Color(palette.accent);
        mat.emissiveIntensity = 0.08;
        mat.roughness = 0.26;
        mat.metalness = 0.84;
        mat.toneMapped = false;
        fresnelHandles.push(
          attachWeaponFresnelShader(mat, {
            rimColor: primaryColor,
            rimIntensity: palette.rimIntensity * 1.05,
            fresnelPower: 2.85,
            isRail: false,
          }),
        );
      } else {
        // Forged dark carbon-steel beveled receiver
        mat.color = new THREE.Color(palette.bodyDark);
        mat.emissive = new THREE.Color(palette.accent);
        mat.emissiveIntensity = 0.05;
        mat.roughness = 0.32;
        mat.metalness = 0.86;
        mat.toneMapped = false;
        fresnelHandles.push(
          attachWeaponFresnelShader(mat, {
            rimColor: primaryColor,
            rimIntensity: palette.rimIntensity * 0.88,
            fresnelPower: 3.15,
            isRail: false,
          }),
        );
      }
      return mat;
    });

    mesh.material = Array.isArray(mesh.material) ? cloned : cloned[0];
    mesh.castShadow = false;
    mesh.receiveShadow = false;
  });

  return { railMaterials, fresnelHandles };
}

/** Procedural fallback blaster silhouette shown immediately while GLB loads. */
function buildProceduralFallbackWeapon(weaponId: WeaponId, skinId: SkinId): THREE.Group {
  const palette = SKIN_PALETTES[skinId];
  const group = new THREE.Group();

  const bodyMat = new THREE.MeshStandardMaterial({
    color: palette.bodyDark,
    metalness: 0.84,
    roughness: 0.3,
    toneMapped: false,
  });
  attachWeaponFresnelShader(bodyMat, {
    rimColor: new THREE.Color(palette.primary),
    rimIntensity: palette.rimIntensity,
    fresnelPower: 2.9,
    isRail: false,
  });

  const glowMat = new THREE.MeshStandardMaterial({
    color: palette.primary,
    emissive: palette.primary,
    emissiveIntensity: palette.emissiveIntensity,
    roughness: 0.2,
    metalness: 0.3,
    toneMapped: false,
  });

  const len = weaponId === 'railx' ? 0.72 : weaponId === 'vortex' ? 0.42 : 0.58;
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.098, len * 0.62), bodyMat);
  group.add(receiver);

  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.019, len * 0.52, 8), bodyMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.024, -len * 0.32);
  group.add(barrel);

  const railLeft = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.012, len * 0.68), glowMat);
  railLeft.position.set(-0.033, 0.034, -len * 0.08);
  group.add(railLeft);

  const railRight = railLeft.clone();
  railRight.position.x = 0.033;
  group.add(railRight);

  const sight = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.024, 0.065), glowMat);
  sight.position.set(0, 0.068, -0.02);
  group.add(sight);

  return group;
}

/** Procedural glowing energy cell fallback if reload clip GLB is still fetching. */
function buildProceduralEnergyCell(skinId: SkinId): THREE.Group {
  const palette = SKIN_PALETTES[skinId];
  const group = new THREE.Group();

  const shellMat = new THREE.MeshStandardMaterial({
    color: palette.bodyDark,
    metalness: 0.82,
    roughness: 0.32,
    toneMapped: false,
  });
  attachWeaponFresnelShader(shellMat, {
    rimColor: new THREE.Color(palette.primary),
    rimIntensity: 0.95,
    fresnelPower: 2.6,
    isRail: false,
  });

  const coreMat = new THREE.MeshStandardMaterial({
    color: palette.primary,
    emissive: palette.primary,
    emissiveIntensity: 2.1,
    roughness: 0.15,
    metalness: 0.25,
    toneMapped: false,
  });

  const shell = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.102, 0.056), shellMat);
  const core = new THREE.Mesh(new THREE.BoxGeometry(0.027, 0.066, 0.024), coreMat);
  group.add(shell, core);
  return group;
}

function styleEnergyCellModel(root: THREE.Object3D, skinId: SkinId): void {
  const palette = SKIN_PALETTES[skinId];
  const primaryColor = new THREE.Color(palette.primary);

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const cloned = mats.map((m) => {
      const mat = m.clone() as THREE.MeshStandardMaterial;
      if (palette.arcade) {
        mat.metalness = 0.4;
        mat.roughness = 0.35;
        mat.emissive = primaryColor.clone();
        mat.emissiveIntensity = 0.38;
      } else {
        mat.color = new THREE.Color(palette.bodySteel);
        mat.emissive = primaryColor.clone();
        mat.emissiveIntensity = 0.72;
        mat.metalness = 0.76;
        mat.roughness = 0.24;
        mat.toneMapped = false;
        attachWeaponFresnelShader(mat, {
          rimColor: primaryColor,
          rimIntensity: 1.65,
          fresnelPower: 2.1,
          isRail: false,
        });
      }
      return mat;
    });
    mesh.material = Array.isArray(mesh.material) ? cloned : cloned[0];
  });
}

interface PooledTracer {
  group: THREE.Group;
  outerMat: THREE.MeshBasicMaterial;
  coreMat: THREE.MeshBasicMaterial;
  active: boolean;
  life: number;
  maxLife: number;
  baseRadius: number;
  dist: number;
}

interface EmbeddedMagRef {
  node: THREE.Object3D;
  restPos: THREE.Vector3;
  restRot: THREE.Euler;
  parentInvScaleY: number;
}

export class WeaponViewmodel {
  public readonly root = new THREE.Group();
  public readonly motion = new WeaponMotion();

  private readonly hipPivot = new THREE.Group();
  private readonly motionPivot = new THREE.Group();
  private readonly weaponSlot = new THREE.Group();
  private readonly armsSlot = new THREE.Group();
  private readonly reloadCellSlot = new THREE.Group();
  private readonly muzzleGroup = new THREE.Group();
  private readonly muzzleLight: THREE.PointLight;
  private readonly chargeOrb: THREE.Mesh;
  private readonly chargeMat: THREE.MeshBasicMaterial;
  private readonly muzzleFlashMat: THREE.MeshBasicMaterial;
  private readonly tracerGroup = new THREE.Group();
  private readonly tracerUnitGeom: THREE.CylinderGeometry;
  private readonly tracerPool: PooledTracer[] = [];

  // Posed FPS arm pivots & bones
  private rightArmPivot: THREE.Group | null = null;
  private leftArmPivot: THREE.Group | null = null;
  private rightIndexBone1: THREE.Object3D | null = null;
  private rightIndexBone2: THREE.Object3D | null = null;
  private rightIndexRestX1 = 0;
  private rightIndexRestX2 = 0;
  private triggerSqueeze = 0;

  // Material & shader uniform handles
  private currentWeapon: WeaponId = 'gepard';
  private currentSkin: SkinId = 'nightwatch';
  private currentTeam: TeamId = 'none';
  private railMaterials: THREE.MeshStandardMaterial[] = [];
  private fresnelHandles: FresnelUniformHandle[] = [];
  private sleeveHandles: ArmSleeveUniformHandle[] = [];
  private gloveRimUniforms: THREE.IUniform<THREE.Color>[] = [];

  // Reload magazine swap state
  private embeddedMag: EmbeddedMagRef | null = null;
  private magWellLocal = new THREE.Vector3(0, -0.055, -0.115);
  private swapCellMesh: THREE.Group | null = null;
  private reloadCellVersion = 0;
  private magSnapFlash = 0;
  private lastReloadSnapTriggered = false;
  private wasReloading = false;

  // Runtime state & pre-allocated scratch objects (zero GC churn per frame/shot!)
  private muzzleFlashTimer = 0;
  private loadVersion = 0;
  private heatLevel = 0;
  private chargeLevel = 0;
  private glowTime = 0;
  private worldScene: THREE.Scene | null = null;
  private camera: THREE.Camera | null = null;

  private readonly tmpStart = new THREE.Vector3();
  private readonly tmpEnd = new THREE.Vector3();
  private readonly tmpMid = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpTargetColor = new THREE.Color();
  private readonly tmpHotColor = new THREE.Color(0xff4226);
  private readonly tmpChargeColor = new THREE.Color(0xdcfbff);

  constructor() {
    this.root.name = 'WeaponViewmodelRoot';
    this.root.add(this.hipPivot);
    this.hipPivot.add(this.motionPivot);
    this.motionPivot.add(this.weaponSlot);
    this.motionPivot.add(this.reloadCellSlot);
    this.motionPivot.add(this.armsSlot);
    this.motionPivot.add(this.muzzleGroup);

    this.reloadCellSlot.visible = false;

    // Dedicated weapon layer 3-point lighting so metallic carbon-steel bevels pop cleanly over AR video
    const keyLight = new THREE.DirectionalLight(0xe6f8ff, 2.35);
    keyLight.position.set(1.4, 2.2, 1.8);
    keyLight.layers.set(WEAPON_LAYER);
    this.root.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x00f0ff, 2.65);
    rimLight.position.set(-1.8, 0.9, -1.6);
    rimLight.layers.set(WEAPON_LAYER);
    this.root.add(rimLight);

    const fillLight = new THREE.DirectionalLight(0x4b77a8, 0.95);
    fillLight.position.set(0.5, -1.5, 1.2);
    fillLight.layers.set(WEAPON_LAYER);
    this.root.add(fillLight);

    const ambLight = new THREE.AmbientLight(0x7ca6cb, 1.05);
    ambLight.layers.set(WEAPON_LAYER);
    this.root.add(ambLight);

    // Additive muzzle flash star + light
    this.muzzleFlashMat = new THREE.MeshBasicMaterial({
      color: 0x00f0ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const flashPlane1 = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 0.18), this.muzzleFlashMat);
    const flashPlane2 = flashPlane1.clone();
    flashPlane2.rotation.z = Math.PI / 4;
    const flashCore = new THREE.Mesh(new THREE.SphereGeometry(0.036, 8, 8), this.muzzleFlashMat);
    this.muzzleGroup.add(flashPlane1, flashPlane2, flashCore);

    this.muzzleLight = new THREE.PointLight(0x00f0ff, 0, 2.5);
    this.muzzleLight.layers.set(WEAPON_LAYER);
    this.muzzleGroup.add(this.muzzleLight);

    // RAIL-X charge orb at barrel tip
    this.chargeMat = new THREE.MeshBasicMaterial({
      color: 0x67e8f9,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.chargeOrb = new THREE.Mesh(new THREE.SphereGeometry(0.038, 12, 12), this.chargeMat);
    this.muzzleGroup.add(this.chargeOrb);

    // Pre-allocate 24 pooled laser tracer beams (single shared unit cylinder, zero GC at 820 RPM!)
    this.tracerUnitGeom = new THREE.CylinderGeometry(1, 0.65, 1, 6, 1, true);
    this.tracerUnitGeom.rotateX(Math.PI / 2);

    for (let i = 0; i < TRACER_POOL_SIZE; i++) {
      const group = new THREE.Group();
      group.visible = false;

      const outerMat = new THREE.MeshBasicMaterial({
        color: 0x00f0ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const coreMat = new THREE.MeshBasicMaterial({
        color: 0xe6ffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });

      const outerMesh = new THREE.Mesh(this.tracerUnitGeom, outerMat);
      const coreMesh = new THREE.Mesh(this.tracerUnitGeom, coreMat);
      coreMesh.scale.set(0.42, 0.42, 1);
      outerMesh.frustumCulled = false;
      coreMesh.frustumCulled = false;

      group.add(outerMesh, coreMesh);
      this.tracerGroup.add(group);

      this.tracerPool.push({
        group,
        outerMat,
        coreMat,
        active: false,
        life: 0,
        maxLife: 0.1,
        baseRadius: 0.0095,
        dist: 1,
      });
    }

    setLayerRecursive(this.root, WEAPON_LAYER);

    // Load gloved FPS arms asynchronously & initial weapon
    void this.loadArms();
    void this.setWeapon('gepard', 'nightwatch', true);
  }

  public attachToCamera(camera: THREE.Camera, worldScene: THREE.Scene): void {
    this.camera = camera;
    this.worldScene = worldScene;
    camera.layers.enable(WEAPON_LAYER);
    camera.add(this.root);
    worldScene.add(this.tracerGroup);
  }

  private async loadArms(): Promise<void> {
    try {
      const [rightArmRaw, leftArmRaw] = await Promise.all([
        loadGlbScene(ARMS_GLB_PATH),
        loadGlbScene(ARMS_GLB_PATH),
      ]);

      this.armsSlot.clear();
      this.sleeveHandles = [];
      this.gloveRimUniforms = [];

      const initialStripeColor = new THREE.Color(this.resolveTeamStripeHex());

      const buildPosedArm = (
        armRoot: THREE.Group,
        isLeft: boolean,
        boneTweaks: Record<string, [number, number, number]>,
      ): THREE.Group => {
        const boneMap = new Map<string, THREE.Object3D>();
        armRoot.traverse((obj) => {
          if (obj.name) {
            boneMap.set(obj.name, obj);
          }
          const mesh = obj as THREE.Mesh;
          if (!mesh.isMesh || !mesh.material) return;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          const cloned = mats.map((m) => {
            const mat = m.clone() as THREE.MeshStandardMaterial;
            const n = (mat.name || '').toLowerCase();
            if (n.includes('sleeve')) {
              mat.color = new THREE.Color(0x101826);
              mat.roughness = 0.6;
              mat.metalness = 0.24;
              mat.toneMapped = false;
              this.sleeveHandles.push(attachArmSleeveShader(mat, initialStripeColor));
            } else {
              // Dark matte tactical cyber-glove with crisp edge Fresnel highlight
              mat.color = new THREE.Color(0x0d131f);
              mat.roughness = 0.54;
              mat.metalness = 0.3;
              mat.toneMapped = false;
              this.gloveRimUniforms.push(attachArmGloveShader(mat, initialStripeColor));
            }
            if (isLeft) {
              mat.side = THREE.DoubleSide;
            }
            return mat;
          });
          mesh.material = Array.isArray(mesh.material) ? cloned : cloned[0];
          mesh.frustumCulled = false;
        });

        // Apply skeletal finger-curl & wrist ergonomics
        for (const [bName, [rx, ry, rz]] of Object.entries(boneTweaks)) {
          const bone = boneMap.get(bName);
          if (bone) {
            bone.rotation.x += rx;
            bone.rotation.y += ry;
            bone.rotation.z += rz;
          }
        }

        if (!isLeft) {
          this.rightIndexBone1 = boneMap.get('f_index_1') ?? null;
          this.rightIndexBone2 = boneMap.get('f_index_2') ?? null;
          this.rightIndexRestX1 = this.rightIndexBone1?.rotation.x ?? 0;
          this.rightIndexRestX2 = this.rightIndexBone2?.rotation.x ?? 0;
        }

        armRoot.updateMatrixWorld(true);

        // Compute exact palm-grip anchor in arm-local space after skeletal curling
        const pMid = new THREE.Vector3();
        const fIdx1 = new THREE.Vector3();
        const palmBone = boneMap.get('palm_middle');
        const idxBone = boneMap.get('f_index_1');
        const anchorLocal = new THREE.Vector3(0.345, -0.385, -0.27);
        if (palmBone && idxBone) {
          palmBone.getWorldPosition(pMid);
          idxBone.getWorldPosition(fIdx1);
          anchorLocal.copy(pMid).lerp(fIdx1, 0.35);
        }

        // Decoupled pivot -> mirrorWrap -> inner so left-hand X mirror never flips Euler axes
        const pivot = new THREE.Group();
        const mirrorWrap = new THREE.Group();
        const inner = new THREE.Group();
        inner.add(armRoot);
        inner.position.copy(anchorLocal).negate();
        mirrorWrap.add(inner);
        mirrorWrap.scale.set(isLeft ? -1 : 1, 1, 1);
        pivot.add(mirrorWrap);
        pivot.rotation.order = 'YXZ';
        return pivot;
      };

      this.rightArmPivot = buildPosedArm(rightArmRaw, false, RIGHT_TRIGGER_BONES);
      this.leftArmPivot = buildPosedArm(leftArmRaw, true, LEFT_FOREGRIP_BONES);

      this.armsSlot.add(this.rightArmPivot, this.leftArmPivot);
      this.applyArmPosesForWeapon(this.currentWeapon);
      this.applyTeamSleeveColor();
      setLayerRecursive(this.armsSlot, WEAPON_LAYER);
    } catch {
      // Arms optional if GLB missing
    }
  }

  private applyArmPosesForWeapon(weaponId: WeaponId): void {
    const cfg = WEAPON_MODELS[weaponId];
    if (this.rightArmPivot) {
      this.rightArmPivot.position.set(cfg.rightHand.pos[0], cfg.rightHand.pos[1], cfg.rightHand.pos[2]);
      this.rightArmPivot.rotation.set(
        cfg.rightHand.rot[0],
        cfg.rightHand.rot[1],
        cfg.rightHand.rot[2],
        'YXZ',
      );
      this.rightArmPivot.scale.setScalar(cfg.rightHand.scale);
    }
    if (this.leftArmPivot) {
      this.leftArmPivot.position.set(cfg.leftHand.pos[0], cfg.leftHand.pos[1], cfg.leftHand.pos[2]);
      this.leftArmPivot.rotation.set(
        cfg.leftHand.rot[0],
        cfg.leftHand.rot[1],
        cfg.leftHand.rot[2],
        'YXZ',
      );
      this.leftArmPivot.scale.setScalar(cfg.leftHand.scale);
    }
  }

  private resolveTeamStripeHex(): number {
    if (this.currentTeam === 'omega') return 0xff2e63;
    if (this.currentTeam === 'alpha') return 0x00f0ff;
    return SKIN_PALETTES[this.currentSkin].primary;
  }

  public setTeamColor(team: TeamId): void {
    this.currentTeam = team;
    this.applyTeamSleeveColor();
  }

  private applyTeamSleeveColor(): void {
    const stripeHex = this.resolveTeamStripeHex();
    for (const handle of this.sleeveHandles) {
      handle.uStripeColor.value.setHex(stripeHex);
    }
    for (const uRim of this.gloveRimUniforms) {
      uRim.value.setHex(stripeHex);
    }
  }

  private async loadReloadEnergyCell(weaponId: WeaponId, skinId: SkinId): Promise<void> {
    const version = ++this.reloadCellVersion;
    const cfg = WEAPON_MODELS[weaponId];

    // Immediate procedural energy cell fallback
    if (this.swapCellMesh) {
      this.reloadCellSlot.remove(this.swapCellMesh);
      disposeObjectTree(this.swapCellMesh);
      this.swapCellMesh = null;
    }
    const fallbackCell = buildProceduralEnergyCell(skinId);
    setLayerRecursive(fallbackCell, WEAPON_LAYER);
    this.reloadCellSlot.add(fallbackCell);
    this.swapCellMesh = fallbackCell;

    try {
      const rawClip = await loadGlbScene(cfg.clipPath);
      if (version !== this.reloadCellVersion) return;

      const wrapper = new THREE.Group();
      const box = new THREE.Box3().setFromObject(rawClip);
      const center = new THREE.Vector3();
      box.getCenter(center);
      rawClip.position.sub(center);
      wrapper.add(rawClip);
      wrapper.scale.setScalar(cfg.clipScale);
      styleEnergyCellModel(wrapper, skinId);
      setLayerRecursive(wrapper, WEAPON_LAYER);

      if (this.swapCellMesh) {
        this.reloadCellSlot.remove(this.swapCellMesh);
        disposeObjectTree(this.swapCellMesh);
      }
      this.reloadCellSlot.add(wrapper);
      this.swapCellMesh = wrapper;
    } catch {
      // Keep procedural glowing energy cell
    }
  }

  public async setWeapon(
    weaponId: WeaponId,
    skinId: SkinId = this.currentSkin,
    silentSwitch = false,
  ): Promise<void> {
    this.currentWeapon = weaponId;
    this.currentSkin = skinId;
    const myVersion = ++this.loadVersion;

    const cfg = WEAPON_MODELS[weaponId];
    const palette = SKIN_PALETTES[skinId];

    this.hipPivot.position.set(cfg.hipOffset[0], cfg.hipOffset[1], cfg.hipOffset[2]);
    this.motion.setAdsTarget(cfg.adsOffset[0], cfg.adsOffset[1], cfg.adsOffset[2]);
    this.muzzleGroup.position.set(cfg.muzzleLocal[0], cfg.muzzleLocal[1], cfg.muzzleLocal[2]);
    this.magWellLocal.set(
      cfg.defaultMagWellLocal[0],
      cfg.defaultMagWellLocal[1],
      cfg.defaultMagWellLocal[2],
    );

    this.muzzleFlashMat.color.setHex(palette.primary);
    this.muzzleLight.color.setHex(palette.primary);
    this.chargeMat.color.setHex(palette.primary);
    this.applyArmPosesForWeapon(weaponId);
    this.applyTeamSleeveColor();

    if (!silentSwitch) {
      this.motion.triggerWeaponSwitch();
    }

    // Immediate procedural silhouette so frame 1 is never empty
    this.embeddedMag = null;
    this.reloadCellSlot.visible = false;
    this.clearWeaponSlot();
    const fallback = buildProceduralFallbackWeapon(weaponId, skinId);
    setLayerRecursive(fallback, WEAPON_LAYER);
    this.weaponSlot.add(fallback);

    // Load matching glowing swap magazine cell in parallel
    void this.loadReloadEnergyCell(weaponId, skinId);

    const modelPath = palette.arcade ? cfg.arcadePath : cfg.scifiPath;
    try {
      const raw = await loadGlbScene(modelPath);
      if (myVersion !== this.loadVersion) return;

      const normalized = normalizeWeaponModel(raw, palette.arcade, cfg.targetLength);
      const styled = styleWeaponMaterials(normalized, skinId);
      this.railMaterials = styled.railMaterials;
      this.fresnelHandles = styled.fresnelHandles;
      setLayerRecursive(normalized, WEAPON_LAYER);

      // Locate embedded magazine mesh & measure its normalized mag-well center
      let foundMag: THREE.Object3D | null = null;
      normalized.traverse((child) => {
        if (!foundMag && child.name && child.name.toLowerCase().includes('mag')) {
          foundMag = child;
        }
      });

      if (foundMag) {
        const magNode = foundMag as THREE.Object3D;
        normalized.updateMatrixWorld(true);
        const magBox = new THREE.Box3().setFromObject(magNode);
        if (!magBox.isEmpty()) {
          magBox.getCenter(this.magWellLocal);
        }
        const parentWorldScale = new THREE.Vector3(1, 1, 1);
        magNode.parent?.getWorldScale(parentWorldScale);
        this.embeddedMag = {
          node: magNode,
          restPos: magNode.position.clone(),
          restRot: magNode.rotation.clone(),
          parentInvScaleY: 1 / Math.max(Math.abs(parentWorldScale.y), 0.001),
        };
      } else {
        this.embeddedMag = null;
      }

      this.clearWeaponSlot();
      this.weaponSlot.add(normalized);
    } catch {
      // Keep procedural fallback if model load fails
    }
  }

  private clearWeaponSlot(): void {
    for (const child of [...this.weaponSlot.children]) {
      this.weaponSlot.remove(child);
      disposeObjectTree(child);
    }
  }

  public setHeatLevel(heat01: number): void {
    this.heatLevel = clamp(heat01, 0, 1);
  }

  public setChargeLevel(charge01: number): void {
    this.chargeLevel = clamp(charge01, 0, 1);
  }

  /** Returns smoothly interpolated ADS camera FOV (`62 -> 48` by default). */
  public getAdsFov(baseFov = 62): number {
    return this.motion.getAdsFov(baseFov);
  }

  public getAdsBlend(): number {
    return this.motion.getAdsBlend();
  }

  public getMuzzleWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    this.muzzleGroup.updateWorldMatrix(true, false);
    return this.muzzleGroup.getWorldPosition(out);
  }

  public triggerFire(recoilKick: number, hitWorldPoint?: THREE.Vector3 | null): void {
    this.motion.triggerRecoil(recoilKick);
    this.muzzleFlashTimer = this.currentWeapon === 'railx' ? 0.095 : 0.055;
    this.muzzleGroup.rotation.z = Math.random() * Math.PI * 2;
    this.triggerSqueeze = 1.0;

    // Spawn pooled glowing hitscan laser tracer beam in world space (zero allocations!)
    if (this.worldScene && this.camera) {
      this.getMuzzleWorldPosition(this.tmpStart);
      if (hitWorldPoint) {
        this.tmpEnd.copy(hitWorldPoint);
      } else {
        this.tmpDir.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
        this.tmpEnd.copy(this.camera.position).addScaledVector(this.tmpDir, 18);
      }
      this.spawnTracerBeam(this.tmpStart, this.tmpEnd);
    }
  }

  private spawnTracerBeam(start: THREE.Vector3, end: THREE.Vector3): void {
    const dist = start.distanceTo(end);
    if (dist < 0.08) return;

    // Acquire free slot from 24-beam object pool (or recycle oldest active beam)
    let slot: PooledTracer | null = null;
    let oldestLife = Infinity;
    let oldestSlot: PooledTracer = this.tracerPool[0];

    for (let i = 0; i < this.tracerPool.length; i++) {
      const candidate = this.tracerPool[i];
      if (!candidate.active) {
        slot = candidate;
        break;
      }
      if (candidate.life < oldestLife) {
        oldestLife = candidate.life;
        oldestSlot = candidate;
      }
    }
    if (!slot) {
      slot = oldestSlot;
    }

    const palette = SKIN_PALETTES[this.currentSkin];
    const radius =
      this.currentWeapon === 'railx' ? 0.016 : this.currentWeapon === 'vortex' ? 0.0068 : 0.0096;
    const maxLife = this.currentWeapon === 'railx' ? 0.22 : 0.1;

    slot.active = true;
    slot.life = maxLife;
    slot.maxLife = maxLife;
    slot.baseRadius = radius;
    slot.dist = dist;

    slot.outerMat.color.setHex(palette.primary);
    slot.outerMat.opacity = 0.96;
    slot.coreMat.opacity = 0.92;

    this.tmpMid.copy(start).lerp(end, 0.5);
    slot.group.position.copy(this.tmpMid);
    slot.group.lookAt(end);
    slot.group.scale.set(radius, radius, dist);
    slot.group.visible = true;
  }

  private updateReloadAnimation(isReloading: boolean, reloadProgress: number): void {
    const cfg = WEAPON_MODELS[this.currentWeapon];

    if (!isReloading) {
      if (this.wasReloading) {
        this.wasReloading = false;
        this.lastReloadSnapTriggered = false;
        if (this.embeddedMag) {
          this.embeddedMag.node.visible = true;
          this.embeddedMag.node.position.copy(this.embeddedMag.restPos);
          this.embeddedMag.node.rotation.copy(this.embeddedMag.restRot);
        }
        this.reloadCellSlot.visible = false;
        if (this.leftArmPivot) {
          this.leftArmPivot.position.set(cfg.leftHand.pos[0], cfg.leftHand.pos[1], cfg.leftHand.pos[2]);
          this.leftArmPivot.rotation.set(
            cfg.leftHand.rot[0],
            cfg.leftHand.rot[1],
            cfg.leftHand.rot[2],
            'YXZ',
          );
        }
      }
      return;
    }

    this.wasReloading = true;
    const rp = clamp(reloadProgress, 0, 1);

    // Phase timings:
    // [0.00..0.16] Left hand reaches from foregrip to mag well
    // [0.16..0.46] Depleted magazine detaches downward out of the receiver
    // [0.46..0.52] Hand retrieves fresh glowing energy cell below viewport
    // [0.52..0.76] Fresh glowing energy cell rises & snaps cleanly into the mag well
    // [0.76..1.00] Left hand returns smoothly to foregrip as rifle locks ready
    let handToMagWeight = 0;
    let cellDropY = 0;
    let cellTiltX = 0;

    if (rp < 0.16) {
      handToMagWeight = rp / 0.16;
      if (this.embeddedMag) {
        this.embeddedMag.node.visible = true;
        this.embeddedMag.node.position.copy(this.embeddedMag.restPos);
        this.embeddedMag.node.rotation.copy(this.embeddedMag.restRot);
      }
      this.reloadCellSlot.visible = false;
    } else if (rp < 0.46) {
      handToMagWeight = 1;
      const t = (rp - 0.16) / 0.3;
      const easeOut = t * t;
      cellDropY = -0.26 * easeOut;
      cellTiltX = 0.28 * easeOut;

      if (this.embeddedMag) {
        this.embeddedMag.node.visible = true;
        // Translate along local parent axis corresponding to weapon -Y
        this.embeddedMag.node.position.copy(this.embeddedMag.restPos);
        this.embeddedMag.node.position.y += cellDropY * this.embeddedMag.parentInvScaleY;
        this.embeddedMag.node.rotation.set(
          this.embeddedMag.restRot.x + cellTiltX,
          this.embeddedMag.restRot.y,
          this.embeddedMag.restRot.z,
        );
        this.reloadCellSlot.visible = false;
      } else {
        this.reloadCellSlot.visible = true;
        this.reloadCellSlot.position.set(
          this.magWellLocal.x,
          this.magWellLocal.y + cellDropY,
          this.magWellLocal.z,
        );
        this.reloadCellSlot.rotation.set(cellTiltX, 0, 0);
      }
    } else if (rp < 0.52) {
      handToMagWeight = 1;
      cellDropY = -0.28;
      if (this.embeddedMag) {
        this.embeddedMag.node.visible = false;
      }
      this.reloadCellSlot.visible = false;
    } else if (rp < 0.76) {
      handToMagWeight = 1;
      const t = (rp - 0.52) / 0.24;
      const easeIn = 1 - Math.pow(1 - t, 3);
      cellDropY = -0.24 * (1 - easeIn);
      cellTiltX = 0.22 * (1 - easeIn);

      if (this.embeddedMag) {
        this.embeddedMag.node.visible = false;
      }
      // Show fresh glowing energy cell snapping up into the mag well
      this.reloadCellSlot.visible = true;
      this.reloadCellSlot.position.set(
        this.magWellLocal.x,
        this.magWellLocal.y + cellDropY,
        this.magWellLocal.z,
      );
      this.reloadCellSlot.rotation.set(cellTiltX, 0, 0);
    } else {
      const t = (rp - 0.76) / 0.24;
      handToMagWeight = 1 - t * t * (3 - 2 * t);

      if (!this.lastReloadSnapTriggered) {
        this.lastReloadSnapTriggered = true;
        this.magSnapFlash = 1.0;
      }

      if (this.embeddedMag) {
        this.embeddedMag.node.visible = true;
        this.embeddedMag.node.position.copy(this.embeddedMag.restPos);
        this.embeddedMag.node.rotation.copy(this.embeddedMag.restRot);
        this.reloadCellSlot.visible = false;
      } else {
        this.reloadCellSlot.visible = false;
      }
    }

    // Drive left gloved hand smoothly between foregrip and mag well / energy cell
    if (this.leftArmPivot) {
      const w = handToMagWeight * handToMagWeight * (3 - 2 * handToMagWeight);
      const magHandX = this.magWellLocal.x - 0.024;
      const magHandY = this.magWellLocal.y - 0.015 + cellDropY * 0.78;
      const magHandZ = this.magWellLocal.z + 0.015;

      this.leftArmPivot.position.set(
        cfg.leftHand.pos[0] + (magHandX - cfg.leftHand.pos[0]) * w,
        cfg.leftHand.pos[1] + (magHandY - cfg.leftHand.pos[1]) * w,
        cfg.leftHand.pos[2] + (magHandZ - cfg.leftHand.pos[2]) * w,
      );
      this.leftArmPivot.rotation.set(
        cfg.leftHand.rot[0] + 0.16 * w,
        cfg.leftHand.rot[1] + 0.18 * w,
        cfg.leftHand.rot[2] - 0.12 * w,
        'YXZ',
      );
    }
  }

  public update(dt: number, motionInput: WeaponMotionInput): void {
    const safeDt = clamp(Number.isFinite(dt) ? dt : 1 / 60, 0.0005, 0.05);
    this.glowTime += safeDt;

    const pose = this.motion.update(safeDt, motionInput);
    this.motionPivot.position.set(pose.posX, pose.posY, pose.posZ);
    this.motionPivot.rotation.set(pose.rotX, pose.rotY, pose.rotZ);

    // Reload magazine swap & left-hand tracking
    this.updateReloadAnimation(Boolean(motionInput.isReloading), motionInput.reloadProgress ?? 0);

    // Tactile right trigger-finger pull & release
    if (this.triggerSqueeze > 0.001) {
      this.triggerSqueeze = damp(this.triggerSqueeze, 0, 22, safeDt);
      if (this.rightIndexBone1) {
        this.rightIndexBone1.rotation.x = this.rightIndexRestX1 + this.triggerSqueeze * 0.34;
      }
      if (this.rightIndexBone2) {
        this.rightIndexBone2.rotation.x = this.rightIndexRestX2 + this.triggerSqueeze * 0.42;
      }
    }

    // Magazine snap-in energy flash decay
    if (this.magSnapFlash > 0.001) {
      this.magSnapFlash = damp(this.magSnapFlash, 0, 8.5, safeDt);
    }

    // Muzzle flash decay
    if (this.muzzleFlashTimer > 0) {
      this.muzzleFlashTimer = Math.max(0, this.muzzleFlashTimer - safeDt);
      const t = this.muzzleFlashTimer / 0.06;
      this.muzzleFlashMat.opacity = Math.min(1, t * 1.15);
      this.muzzleLight.intensity = Math.min(5.0, t * 5.2);
      const flashScale = 0.75 + t * 0.65;
      this.muzzleGroup.scale.setScalar(flashScale);
    } else {
      this.muzzleFlashMat.opacity = 0;
      this.muzzleLight.intensity = 0;
      this.muzzleGroup.scale.setScalar(1);
    }

    // RAIL-X charge orb glow
    if (this.chargeLevel > 0.02) {
      this.chargeMat.opacity = Math.min(0.95, this.chargeLevel * 1.1);
      const s = 0.35 + this.chargeLevel * 1.35;
      this.chargeOrb.scale.setScalar(s);
      this.muzzleLight.intensity = Math.max(this.muzzleLight.intensity, this.chargeLevel * 3.5);
    } else {
      this.chargeMat.opacity = 0;
    }

    // Live heat / charge / reload-snap reactive Fresnel rims & plasma rails (zero allocations!)
    const palette = SKIN_PALETTES[this.currentSkin];
    if (!palette.arcade && (this.railMaterials.length > 0 || this.fresnelHandles.length > 0)) {
      this.tmpTargetColor.setHex(palette.primary);
      if (this.heatLevel > 0.35) {
        const hotT = clamp((this.heatLevel - 0.35) / 0.65, 0, 1);
        this.tmpTargetColor.lerp(this.tmpHotColor, hotT);
      } else if (this.chargeLevel > 0.15) {
        const chT = clamp((this.chargeLevel - 0.15) / 0.85, 0, 1) * 0.58;
        this.tmpTargetColor.lerp(this.tmpChargeColor, chT);
      }

      const idlePulse = 1.0 + Math.sin(this.glowTime * 3.2) * 0.06;
      const energyBoost =
        idlePulse + this.chargeLevel * 0.95 + this.heatLevel * 0.52 + this.magSnapFlash * 0.75;

      for (let i = 0; i < this.railMaterials.length; i++) {
        const mat = this.railMaterials[i];
        mat.emissive.copy(this.tmpTargetColor);
        mat.emissiveIntensity = palette.emissiveIntensity * energyBoost;
      }
      for (let i = 0; i < this.fresnelHandles.length; i++) {
        const h = this.fresnelHandles[i];
        h.uRimColor.value.copy(this.tmpTargetColor);
        h.uCoreBoost.value = h.isRail
          ? energyBoost
          : 1.0 + this.chargeLevel * 0.55 + this.heatLevel * 0.35 + this.magSnapFlash * 0.65;
      }
    }

    // Update pooled laser tracers (zero GC churn!)
    for (let i = 0; i < this.tracerPool.length; i++) {
      const tr = this.tracerPool[i];
      if (!tr.active) continue;
      tr.life -= safeDt;
      if (tr.life <= 0) {
        tr.active = false;
        tr.group.visible = false;
      } else {
        const alpha = tr.life / tr.maxLife;
        tr.outerMat.opacity = alpha * 0.96;
        tr.coreMat.opacity = alpha * alpha * 0.92;
        const r = tr.baseRadius * (0.35 + alpha * 0.65);
        tr.group.scale.set(r, r, tr.dist);
      }
    }
  }

  public dispose(): void {
    for (const tr of this.tracerPool) {
      this.tracerGroup.remove(tr.group);
      tr.outerMat.dispose();
      tr.coreMat.dispose();
    }
    this.tracerUnitGeom.dispose();
    this.clearWeaponSlot();
    if (this.swapCellMesh) {
      this.reloadCellSlot.remove(this.swapCellMesh);
      disposeObjectTree(this.swapCellMesh);
      this.swapCellMesh = null;
    }
    for (const child of [...this.armsSlot.children]) {
      this.armsSlot.remove(child);
      disposeObjectTree(child);
    }
  }
}

/**
 * Lightweight 3D turntable preview canvas for the Lobby Weapon Selector
 * and Post-Match Victory Loadout showcase ("GEPARD / NIGHTWATCH").
 */
export class WeaponPreviewStage {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly pedestal = new THREE.Group();
  private readonly ringMat: THREE.MeshBasicMaterial;
  private readonly innerRingMat: THREE.MeshBasicMaterial;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;

  private fresnelHandles: FresnelUniformHandle[] = [];
  private rafId: number | null = null;
  private running = false;
  private loadVersion = 0;
  private showcaseTime = 0;
  private dragOffset = 0;
  private isDragging = false;
  private lastPointerX = 0;
  private resizeObs: ResizeObserver | null = null;

  constructor(container: HTMLElement) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'low-power',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.24;
    this.renderer.domElement.className = 'weapon-preview-canvas';
    container.appendChild(this.renderer.domElement);

    const w = Math.max(container.clientWidth, 240);
    const h = Math.max(container.clientHeight, 150);
    this.camera = new THREE.PerspectiveCamera(34, w / h, 0.05, 20);
    this.camera.position.set(0, 0.09, 1.18);
    this.camera.lookAt(0, -0.02, 0);
    this.renderer.setSize(w, h, false);

    // 3-point + cool under-fill sci-fi showcase lighting to highlight metallic carbon-steel bevels
    this.scene.add(new THREE.AmbientLight(0x88b4da, 1.05));
    this.keyLight = new THREE.DirectionalLight(0xf2fbff, 2.5);
    this.keyLight.position.set(2.2, 2.8, 2.2);
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0x00f0ff, 3.2);
    this.rimLight.position.set(-2.4, 0.7, -1.8);
    this.scene.add(this.rimLight);

    const fillLight = new THREE.DirectionalLight(0x5282b8, 1.05);
    fillLight.position.set(0.6, -1.8, 1.6);
    this.scene.add(fillLight);

    // Holographic pedestal ring beneath weapon
    this.ringMat = new THREE.MeshBasicMaterial({
      color: 0x00f0ff,
      transparent: true,
      opacity: 0.48,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.455, 48), this.ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = -0.26;
    this.scene.add(ring);

    this.innerRingMat = new THREE.MeshBasicMaterial({
      color: 0x00f0ff,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
    });
    const innerRing = new THREE.Mesh(new THREE.RingGeometry(0.24, 0.255, 36), this.innerRingMat);
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = -0.26;
    this.scene.add(innerRing);

    this.scene.add(this.pedestal);

    // Pointer drag-to-inspect
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObs = new ResizeObserver(() => this.resize());
      this.resizeObs.observe(container);
    }
  }

  private readonly onPointerDown = (e: PointerEvent) => {
    this.isDragging = true;
    this.lastPointerX = e.clientX;
  };

  private readonly onPointerMove = (e: PointerEvent) => {
    if (!this.isDragging) return;
    const dx = e.clientX - this.lastPointerX;
    this.lastPointerX = e.clientX;
    this.dragOffset += dx * 0.012;
  };

  private readonly onPointerUp = () => {
    this.isDragging = false;
  };

  private clearPedestal(): void {
    for (const child of [...this.pedestal.children]) {
      this.pedestal.remove(child);
      disposeObjectTree(child);
    }
    this.fresnelHandles = [];
  }

  public async setWeapon(weaponId: WeaponId, skinId: SkinId): Promise<void> {
    const version = ++this.loadVersion;
    const cfg = WEAPON_MODELS[weaponId];
    const palette = SKIN_PALETTES[skinId];

    this.ringMat.color.setHex(palette.primary);
    this.innerRingMat.color.setHex(palette.primary);
    this.rimLight.color.setHex(palette.primary);

    this.clearPedestal();
    const fallback = buildProceduralFallbackWeapon(weaponId, skinId);
    // Bold right-facing side profile (barrel along +X) for hero showcase
    fallback.rotation.y = -Math.PI / 2;
    fallback.scale.setScalar(1.42 * cfg.previewScale);
    this.pedestal.add(fallback);

    const modelPath = palette.arcade ? cfg.arcadePath : cfg.scifiPath;
    try {
      const raw = await loadGlbScene(modelPath);
      if (version !== this.loadVersion) return;
      const normalized = normalizeWeaponModel(raw, palette.arcade, 1.04 * cfg.previewScale);
      const styled = styleWeaponMaterials(normalized, skinId);
      // Display bold side-profile broadside facing right (+X)
      normalized.rotation.y = -Math.PI / 2;
      this.clearPedestal();
      this.fresnelHandles = styled.fresnelHandles;
      this.pedestal.add(normalized);
    } catch {
      // Keep fallback
    }
  }

  public resize(): void {
    const w = Math.max(this.container.clientWidth, 160);
    const h = Math.max(this.container.clientHeight, 120);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.resize();
    let lastTime = performance.now();
    const loop = (now: number) => {
      if (!this.running) return;
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      if (!this.isDragging) {
        this.showcaseTime += dt;
      }
      // Subtle 3/4 hero profile oscillation (never spins awkwardly end-on unless user drags!)
      const heroYaw = -0.26 + Math.sin(this.showcaseTime * 0.85) * 0.22;
      this.pedestal.rotation.y = heroYaw + this.dragOffset;
      this.pedestal.rotation.z = 0.04;
      this.pedestal.position.y = Math.sin(now * 0.0022) * 0.022;

      // Subtle live energy rail pulse on the showcase weapon
      const pulse = 1.0 + Math.sin(now * 0.0036) * 0.1;
      for (let i = 0; i < this.fresnelHandles.length; i++) {
        const h = this.fresnelHandles[i];
        h.uCoreBoost.value = h.isRail ? pulse : 1.0 + (pulse - 1.0) * 0.45;
      }

      this.renderer.render(this.scene, this.camera);
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  public stop(): void {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public dispose(): void {
    this.stop();
    this.clearPedestal();
    this.resizeObs?.disconnect();
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
