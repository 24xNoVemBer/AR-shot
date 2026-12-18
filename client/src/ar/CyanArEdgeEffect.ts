import * as THREE from 'three';
import { BlendFunction, Effect, EffectAttribute } from 'postprocessing';
import { clamp, type NormalizedBox } from './types';

const MAX_PLAYER_BOXES = 6;

export type ArEdgePreset = 'auto' | 'low' | 'high';

interface ArEdgePresetConfig {
  halfRes: boolean;
  edgeIntensity: number;
  edgeThreshold: number;
  cameraDarken: number;
  chromaWeight: number;
}

const AR_EDGE_PRESETS: Record<ArEdgePreset, ArEdgePresetConfig> = {
  low: {
    halfRes: true,
    edgeIntensity: 0.88,
    edgeThreshold: 0.12,
    cameraDarken: 0.06,
    chromaWeight: 0.24,
  },
  auto: {
    halfRes: true,
    edgeIntensity: 1.32,
    edgeThreshold: 0.092,
    cameraDarken: 0.10,
    chromaWeight: 0.30,
  },
  high: {
    halfRes: false,
    edgeIntensity: 1.72,
    edgeThreshold: 0.078,
    cameraDarken: 0.13,
    chromaWeight: 0.34,
  },
};

export interface CyanArEdgeEffectOptions {
  cameraTexture?: THREE.Texture | null;
  videoWidth?: number;
  videoHeight?: number;
  /** Optional quality/glow preset ('auto' | 'low' | 'high'). Individual options override preset defaults. */
  preset?: ArEdgePreset;
  /** Start in fast 5-tap pre-smoothed mode for 60fps mobile protection. Default true. */
  halfRes?: boolean;
  /** Cyan neon edge glow intensity [0..3.0]. Default 1.32. */
  edgeIntensity?: number;
  /** Base adaptive luminance gradient threshold [0.02..0.5]. Default 0.092. */
  edgeThreshold?: number;
  /** Subtle darkening of raw camera feed so cyan AR edges & 3D weapon pop. Default 0.10 (bright clean passthrough). */
  cameraDarken?: number;
  /** Neon edge color. Default #00F0FF. */
  edgeColor?: THREE.ColorRepresentation;
}

const AR_EDGE_COMMON_GLSL = /* glsl */ `
uniform sampler2D uCameraTex;
uniform float uHasCamera;
uniform float uLinearizeCamera;
uniform float uVideoAspect;
uniform float uViewAspect;
uniform vec2 uCameraTexelSize;
uniform float uHalfRes;
uniform float uEdgeIntensity;
uniform float uEdgeThreshold;
uniform float uCameraDarken;
uniform float uChromaWeight;
uniform vec3 uEdgeColor;
uniform float uTime;
uniform float uScanProgress;
uniform float uDamageFlash;
uniform float uDamageDir;
uniform int uPlayerBoxCount;
uniform vec4 uPlayerBoxes[${MAX_PLAYER_BOXES}];

float arSrgbLuma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

float arLinearLuma(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

// Aspect-ratio COVER UV fit so live rear camera never stretches on ultra-wide phones.
vec2 arCoverUv(vec2 screenUv) {
  float va = max(uVideoAspect, 0.001);
  float sa = max(uViewAspect, 0.001);
  vec2 camUv = screenUv;
  if (sa > va) {
    float scaleY = va / sa;
    camUv.y = (screenUv.y - 0.5) * scaleY + 0.5;
  } else {
    float scaleX = sa / va;
    camUv.x = (screenUv.x - 0.5) * scaleX + 0.5;
  }
  return clamp(camUv, vec2(0.001), vec2(0.999));
}

// 5-tap pre-smoothed structural edge filter (half-res / mobile) or 9-tap pre-smoothed Scharr (high).
// Returns vec2(structuralGradient, smoothedLocalLuma) in perceptual sRGB space so dim stairwells
// and bright sunlit rooms share clean, shimmer-free furniture/wall/desk edges.
vec2 arStructuralEdgeAndLuma(vec2 camUv, vec3 c0) {
  // Fractional half-texel stride leverages GPU bilinear filtering (2x2 hardware pre-smooth per tap)
  vec2 stepUv = uCameraTexelSize * mix(1.5, 1.85, uHalfRes);

  vec3 tl = texture2D(uCameraTex, camUv + vec2(-stepUv.x,  stepUv.y)).rgb;
  vec3 tr = texture2D(uCameraTex, camUv + vec2( stepUv.x,  stepUv.y)).rgb;
  vec3 bl = texture2D(uCameraTex, camUv + vec2(-stepUv.x, -stepUv.y)).rgb;
  vec3 br = texture2D(uCameraTex, camUv + vec2( stepUv.x, -stepUv.y)).rgb;

  // 5-tap Gaussian-like pre-smoothed local color & luminance for adaptive exposure thresholding
  vec3 diagAvg = (tl + tr + bl + br) * 0.25;
  vec3 smoothRgb = c0 * 0.36 + diagAvg * 0.64;
  float localLuma = arSrgbLuma(smoothRgb);

  float l0 = arSrgbLuma(c0);
  float ltl = arSrgbLuma(tl);
  float ltr = arSrgbLuma(tr);
  float lbl = arSrgbLuma(bl);
  float lbr = arSrgbLuma(br);

  float lumaGrad = 0.0;
  float chromaGrad = 0.0;

  if (uHalfRes > 0.5) {
    // 5-tap pre-smoothed box-derivative (averages perpendicular axis before differencing,
    // suppressing ISO grain and fine wallpaper static while keeping straight desk/wall edges crisp)
    float gx = ((ltr + lbr) - (ltl + lbl)) * 0.5;
    float gy = ((ltl + ltr) - (lbl + lbr)) * 0.5;
    lumaGrad = length(vec2(gx, gy)) * 1.18;

    // Subtle chrominance structural gradient catches same-luma colored edges (wood desk vs gray wall)
    vec3 cGx = ((tr + br) - (tl + bl)) * 0.5;
    vec3 cGy = ((tl + tr) - (bl + br)) * 0.5;
    vec3 pureCx = cGx - vec3(arSrgbLuma(cGx));
    vec3 pureCy = cGy - vec3(arSrgbLuma(cGy));
    chromaGrad = sqrt(dot(pureCx, pureCx) + dot(pureCy, pureCy));
  } else {
    // 9-tap bilinear-smoothed Scharr rotational-invariant structural filter
    vec3 tc = texture2D(uCameraTex, camUv + vec2(      0.0,  stepUv.y)).rgb;
    vec3 ml = texture2D(uCameraTex, camUv + vec2(-stepUv.x,       0.0)).rgb;
    vec3 mr = texture2D(uCameraTex, camUv + vec2( stepUv.x,       0.0)).rgb;
    vec3 bc = texture2D(uCameraTex, camUv + vec2(      0.0, -stepUv.y)).rgb;

    float ltc = arSrgbLuma(tc);
    float lml = arSrgbLuma(ml);
    float lmr = arSrgbLuma(mr);
    float lbc = arSrgbLuma(bc);

    // Refine pre-smoothed local luma with all 9 taps
    localLuma = l0 * 0.24 + (ltc + lml + lmr + lbc) * 0.12 + (ltl + ltr + lbl + lbr) * 0.07;

    float gx = (-3.0 * ltl - 10.0 * lml - 3.0 * lbl) + (3.0 * ltr + 10.0 * lmr + 3.0 * lbr);
    float gy = (-3.0 * ltl - 10.0 * ltc - 3.0 * ltr) + (3.0 * lbl + 10.0 * lbc + 3.0 * lbr);
    lumaGrad = length(vec2(gx, gy)) * 0.098;

    vec3 cGx = (-3.0 * tl - 10.0 * ml - 3.0 * bl) + (3.0 * tr + 10.0 * mr + 3.0 * br);
    vec3 cGy = (-3.0 * tl - 10.0 * tc - 3.0 * tr) + (3.0 * bl + 10.0 * bc + 3.0 * br);
    vec3 pureCx = (cGx - vec3(arSrgbLuma(cGx))) * 0.098;
    vec3 pureCy = (cGy - vec3(arSrgbLuma(cGy))) * 0.098;
    chromaGrad = sqrt(dot(pureCx, pureCx) + dot(pureCy, pureCy));
  }

  float rawGrad = lumaGrad + chromaGrad * uChromaWeight;

  // Reject isolated 1-pixel camera sensor speckles (high center deviation but weak directional coherence)
  float speckle = abs(l0 - arSrgbLuma(diagAvg));
  float coherence = smoothstep(0.0, 0.045, rawGrad - speckle * 0.32);
  float cleanGrad = rawGrad * mix(0.45, 1.0, coherence);

  return vec2(cleanGrad, localLuma);
}

// Softly attenuates cyan edge glow inside detected real-world player bounding boxes
// so human enemies remain crisp and visually readable.
float arPlayerEdgeMask(vec2 screenUv) {
  float mask = 1.0;
  for (int i = 0; i < ${MAX_PLAYER_BOXES}; i++) {
    if (i >= uPlayerBoxCount) break;
    vec4 box = uPlayerBoxes[i];
    // box = (minX, minY_gl, maxX, maxY_gl) in WebGL bottom-up UV
    vec2 feather = vec2(0.018, 0.024);
    float inX = smoothstep(box.x - feather.x, box.x + feather.x, screenUv.x)
              * (1.0 - smoothstep(box.z - feather.x, box.z + feather.x, screenUv.x));
    float inY = smoothstep(box.y - feather.y, box.y + feather.y, screenUv.y)
              * (1.0 - smoothstep(box.w - feather.y, box.w + feather.y, screenUv.y));
    float inside = inX * inY;
    mask = min(mask, 1.0 - inside * 0.86);
  }
  return mask;
}

vec3 computeArBackground(vec2 screenUv) {
  vec2 camUv = arCoverUv(screenUv);
  vec3 camSrgb = uHasCamera > 0.5
    ? texture2D(uCameraTex, camUv).rgb
    : vec3(0.06, 0.09, 0.13);

  // Convert sRGB camera texture to linear working space when running inside EffectPass
  vec3 camRgb = mix(camSrgb, pow(max(camSrgb, vec3(0.0)), vec3(2.2)), uLinearizeCamera);

  // Clean, bright natural passthrough (default cameraDarken = 0.10) with subtle tactical cool polish
  vec3 baseVideo = camRgb * (1.0 - uCameraDarken);
  baseVideo = mix(baseVideo, baseVideo * vec3(0.93, 0.99, 1.05), 0.18);

  // Soft highlight compression clamping raw camera passthrough strictly below 0.90 luminance (~0.86 cap)
  // so real ceiling LEDs / sunlit windows NEVER blow out into bloom blobs while preserving natural contrast.
  float baseLuma = arLinearLuma(baseVideo);
  if (baseLuma > 0.64) {
    float excess = baseLuma - 0.64;
    float compressedLuma = 0.64 + (0.22 * excess) / (excess + 0.26);
    baseVideo *= compressedLuma / max(baseLuma, 0.0001);
  }
  baseVideo = min(baseVideo, vec3(0.88));

  float edge = 0.0;
  if (uHasCamera > 0.5) {
    vec2 edgeLuma = arStructuralEdgeAndLuma(camUv, camSrgb);
    float grad = edgeLuma.x;
    float localLuma = edgeLuma.y;

    // Adaptive exposure/luminance threshold (Weber-Fechner scaling):
    // lowers threshold in dim stairwells so furniture/wall edges stay crisp,
    // raises threshold in sunlit rooms so plaster/wallpaper texture stays clean.
    float adaptiveScale = mix(0.66, 1.42, smoothstep(0.11, 0.78, localLuma));
    float effThreshold = uEdgeThreshold * adaptiveScale;
    float feather = mix(0.10, 0.19, smoothstep(0.10, 0.80, localLuma));

    // Gently guard deep-black sensor ISO noise (< 0.08 sRGB luma) without losing dim-room contours
    float darkNoiseGuard = smoothstep(0.025, 0.10, localLuma);
    edge = smoothstep(effThreshold, effThreshold + feather, grad) * mix(0.32, 1.0, darkNoiseGuard);
  }

  // Subtle radial aim-cone highlight (stronger near center tactical awareness cone)
  vec2 centered = screenUv - 0.5;
  centered.x *= max(uViewAspect, 0.5);
  float radialDist = length(centered);
  float aimCone = mix(0.68, 1.22, exp(-radialDist * radialDist * 1.45));

  // Expanding Sonar Pulse ring (radial mask falloff adapted from Unlicense Post-Processing-Scan)
  float sonarBoost = 0.0;
  float sonarRing = 0.0;
  if (uScanProgress > 0.001 && uScanProgress < 0.999) {
    float maxR = length(vec2(0.5 * max(uViewAspect, 1.0), 0.5)) * 1.15;
    float radius = uScanProgress * maxR;
    float bandWidth = 0.18;
    float distFromFront = radius - radialDist;
    float inTrail = smoothstep(0.0, 0.025, distFromFront)
                  * (1.0 - smoothstep(bandWidth * 0.35, bandWidth, distFromFront));
    float leadingEdge = exp(-pow(abs(radialDist - radius) / 0.016, 2.0));
    float fadeOut = 1.0 - smoothstep(0.78, 1.0, uScanProgress);

    // Subtle holographic grid ripple inside the sonar trail
    float gridX = smoothstep(0.92, 1.0, abs(sin(screenUv.x * 75.0)));
    float gridY = smoothstep(0.92, 1.0, abs(sin(screenUv.y * 42.0)));
    float grid = max(gridX, gridY) * 0.22;

    sonarBoost = (inTrail * 2.1 + leadingEdge * 1.6) * fadeOut;
    sonarRing = (leadingEdge * 0.52 + inTrail * (0.14 + grid)) * fadeOut;
  }

  float playerMask = arPlayerEdgeMask(screenUv);
  float edgeGlow = edge * uEdgeIntensity * (aimCone + sonarBoost) * playerMask;

  // Dual-layer neon cyan: crisp #00F0FF core + electric-ice bloom peak (> 1.08 linear luminance on edges)
  vec3 cyanCore = uEdgeColor;
  vec3 electricIce = vec3(0.62, 0.98, 1.0);
  vec3 glowColor = mix(cyanCore, electricIce, smoothstep(0.55, 1.35, edgeGlow));

  // Push crisp structural edges cleanly above bloom threshold (> 1.08) while baseVideo stays <= 0.86
  float hdrEdgeBoost = edgeGlow * mix(1.0, 1.32, smoothstep(0.35, 1.0, edge));
  vec3 arColor = baseVideo + glowColor * hdrEdgeBoost + cyanCore * (sonarRing * 1.25) * mix(0.35, 1.0, playerMask);
  return arColor;
}

vec3 applyDamageVignette(vec3 color, vec2 screenUv) {
  if (uDamageFlash <= 0.002) return color;

  vec2 p = screenUv * 2.0 - 1.0; // [-1, 1]
  float edgeDist = length(p * vec2(0.92, 1.05));
  float baseVignette = smoothstep(0.42, 1.28, edgeDist);

  // Directional bias: uDamageDir = 0 (front/top), +PI/2 (right), -PI/2 (left), PI (behind/bottom)
  vec2 hitVec = vec2(sin(uDamageDir), cos(uDamageDir));
  vec2 dirNorm = length(p) > 0.001 ? normalize(p) : vec2(0.0, 1.0);
  float dirAlign = clamp(dot(dirNorm, hitVec) * 0.5 + 0.5, 0.0, 1.0);
  float directionalMask = mix(0.45, 1.35, pow(dirAlign, 1.8));

  float pulse = 0.88 + 0.12 * sin(uTime * 32.0);
  float redStrength = clamp(baseVignette * directionalMask * uDamageFlash * pulse, 0.0, 0.92);

  vec3 crimsonSrgb = vec3(0.96, 0.06, 0.12);
  vec3 hotEdgeSrgb = vec3(1.0, 0.22, 0.18);
  vec3 crimson = mix(crimsonSrgb, pow(crimsonSrgb, vec3(2.2)), uLinearizeCamera);
  vec3 hotEdge = mix(hotEdgeSrgb, pow(hotEdgeSrgb, vec3(2.2)), uLinearizeCamera);
  vec3 tint = mix(crimson, hotEdge, smoothstep(0.5, 1.0, redStrength));

  return mix(color, tint, redStrength * 0.80) + crimson * (redStrength * 0.32);
}
`;

const POSTPROCESSING_FRAGMENT_SHADER = /* glsl */ `
${AR_EDGE_COMMON_GLSL}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec3 arBg = computeArBackground(uv);

  // Composite transparent 3D scene (RenderPass with clearAlpha = 0) over AR camera feed:
  // - Opaque 3D weapons/drones (alpha = 1) fully cover arBg (preserving HDR > 1.15 weapon emissives!).
  // - Premultiplied transparent meshes blend cleanly.
  // - Additive muzzle flash / laser tracers / impact VFX glow cleanly on top of arBg!
  float sceneA = clamp(inputColor.a, 0.0, 1.0);
  vec3 composed = arBg * (1.0 - sceneA) + inputColor.rgb;

  // Apply intense directional Red Damage Flash Vignette over both AR feed and 3D weapon
  vec3 finalRgb = applyDamageVignette(composed, uv);

  outputColor = vec4(finalRgb, 1.0);
}
`;

/**
 * Single-pass WebGL2 `pmndrs/postprocessing` Effect implementing:
 * 1. Bright, natural aspect-cover rear camera passthrough (`cameraDarken: 0.10` default, luminance clamped <= 0.86)
 * 2. 5-tap pre-smoothed luminance + subtle chroma structural edge filter (half-res / mobile)
 *    or 9-tap pre-smoothed Scharr (high preset) with adaptive exposure/luminance thresholding
 * 3. Expanding Sonar Pulse wave (`uScanProgress` / `triggerSonar()`)
 * 4. Soft edge-glow attenuation inside up to 6 real-world player bounding boxes (`uPlayerBoxes[6]`)
 * 5. Transparent 3D weapon/drone/VFX scene compositing + directional Red Damage Flash Vignette
 *
 * NOTE: Set `renderer.setClearColor(0x000000, 0)` and `scene.background = null` so `RenderPass`
 * preserves scene alpha for crisp 3D weapon compositing over the AR camera feed.
 */
export class CyanArEdgeEffect extends Effect {
  private readonly playerBoxUniforms: THREE.Vector4[];
  private videoWidth: number;
  private videoHeight: number;
  private halfRes: boolean;
  private preset: ArEdgePreset;

  private sonarActive = false;
  private sonarElapsed = 0;
  private sonarDurationSec = 2.2;

  private damageIntensity = 0;
  private damageDecayRate = 2.8;

  constructor(options: CyanArEdgeEffectOptions = {}) {
    const initialPreset: ArEdgePreset = options.preset ?? 'auto';
    const presetCfg = AR_EDGE_PRESETS[initialPreset];

    const videoWidth = options.videoWidth ?? 1280;
    const videoHeight = options.videoHeight ?? 720;
    const halfRes = options.halfRes ?? presetCfg.halfRes;
    const edgeIntensity = options.edgeIntensity ?? presetCfg.edgeIntensity;
    const edgeThreshold = options.edgeThreshold ?? presetCfg.edgeThreshold;
    const cameraDarken = options.cameraDarken ?? presetCfg.cameraDarken;
    const edgeColor = new THREE.Color(options.edgeColor ?? 0x00f0ff);
    const playerBoxes = Array.from({ length: MAX_PLAYER_BOXES }, () => new THREE.Vector4(0, 0, 0, 0));

    const uniforms = new Map<string, THREE.Uniform<unknown>>([
      ['uCameraTex', new THREE.Uniform<THREE.Texture | null>(options.cameraTexture ?? null)],
      ['uHasCamera', new THREE.Uniform<number>(options.cameraTexture ? 1.0 : 0.0)],
      ['uLinearizeCamera', new THREE.Uniform<number>(1.0)],
      ['uVideoAspect', new THREE.Uniform<number>(videoWidth / Math.max(1, videoHeight))],
      ['uViewAspect', new THREE.Uniform<number>(16 / 9)],
      ['uCameraTexelSize', new THREE.Uniform<THREE.Vector2>(new THREE.Vector2(1 / videoWidth, 1 / videoHeight))],
      ['uHalfRes', new THREE.Uniform<number>(halfRes ? 1.0 : 0.0)],
      ['uEdgeIntensity', new THREE.Uniform<number>(edgeIntensity)],
      ['uEdgeThreshold', new THREE.Uniform<number>(edgeThreshold)],
      ['uCameraDarken', new THREE.Uniform<number>(cameraDarken)],
      ['uChromaWeight', new THREE.Uniform<number>(presetCfg.chromaWeight)],
      ['uEdgeColor', new THREE.Uniform<THREE.Color>(edgeColor)],
      ['uTime', new THREE.Uniform<number>(0)],
      ['uScanProgress', new THREE.Uniform<number>(0)],
      ['uDamageFlash', new THREE.Uniform<number>(0)],
      ['uDamageDir', new THREE.Uniform<number>(0)],
      ['uPlayerBoxCount', new THREE.Uniform<number>(0)],
      ['uPlayerBoxes', new THREE.Uniform<THREE.Vector4[]>(playerBoxes)],
    ]);

    super('CyanArEdgeEffect', POSTPROCESSING_FRAGMENT_SHADER, {
      blendFunction: BlendFunction.NORMAL,
      attributes: EffectAttribute.CONVOLUTION,
      uniforms,
    });

    this.playerBoxUniforms = playerBoxes;
    this.videoWidth = videoWidth;
    this.videoHeight = videoHeight;
    this.halfRes = halfRes;
    this.preset = initialPreset;
  }

  /**
   * Applies a curated AR edge-glow & filter preset:
   * - `'low'`: subtle wireframe hints, bright passthrough, fastest 5-tap pre-smooth
   * - `'auto'`: crisp Reel-grade cyan outlines, clean natural passthrough, 60fps mobile safe
   * - `'high'`: ultra-crisp 9-tap Scharr structural filter with stronger neon bloom edges
   */
  setPreset(mode: ArEdgePreset): void {
    const cfg = AR_EDGE_PRESETS[mode] ?? AR_EDGE_PRESETS.auto;
    this.preset = mode;
    this.setQuality(cfg.halfRes);
    this.setEdgeIntensity(cfg.edgeIntensity);
    this.setEdgeThreshold(cfg.edgeThreshold);
    this.setCameraDarken(cfg.cameraDarken);
    this.getUniform<number>('uChromaWeight').value = cfg.chromaWeight;
  }

  getPreset(): ArEdgePreset {
    return this.preset;
  }

  setCameraTexture(texture: THREE.Texture | null, videoWidth?: number, videoHeight?: number): void {
    this.getUniform<THREE.Texture | null>('uCameraTex').value = texture;
    this.getUniform<number>('uHasCamera').value = texture ? 1.0 : 0.0;
    if (videoWidth && videoHeight) {
      this.setVideoDimensions(videoWidth, videoHeight);
    }
  }

  setVideoDimensions(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    this.videoWidth = width;
    this.videoHeight = height;
    this.getUniform<number>('uVideoAspect').value = width / height;
    this.getUniform<THREE.Vector2>('uCameraTexelSize').value.set(1 / width, 1 / height);
  }

  /**
   * Switches between fast 5-tap pre-smoothed structural filter (`halfRes = true`, mobile 60fps protection)
   * and sharp 9-tap pre-smoothed Scharr (`halfRes = false`, high-tier mobile/desktop).
   */
  setQuality(halfRes: boolean): void {
    this.halfRes = halfRes;
    this.getUniform<number>('uHalfRes').value = halfRes ? 1.0 : 0.0;
  }

  isHalfRes(): boolean {
    return this.halfRes;
  }

  setEdgeIntensity(intensity: number): void {
    this.getUniform<number>('uEdgeIntensity').value = clamp(intensity, 0, 3.0);
  }

  setEdgeThreshold(threshold: number): void {
    this.getUniform<number>('uEdgeThreshold').value = clamp(threshold, 0.01, 0.6);
  }

  setCameraDarken(amount: number): void {
    this.getUniform<number>('uCameraDarken').value = clamp(amount, 0, 0.85);
  }

  setEdgeColor(color: THREE.ColorRepresentation): void {
    this.getUniform<THREE.Color>('uEdgeColor').value.set(color);
  }

  /**
   * Manually sets sonar pulse expansion progress in [0..1]. Values <= 0 or >= 1 hide the wave.
   */
  setScanProgress(progress: number): void {
    this.sonarActive = false;
    this.getUniform<number>('uScanProgress').value = clamp(progress, 0, 1);
  }

  /**
   * Triggers an expanding radial cyan sonar scan wave that auto-animates in `update()`.
   */
  triggerSonar(durationSec = 2.2): void {
    this.sonarActive = true;
    this.sonarElapsed = 0;
    this.sonarDurationSec = Math.max(0.3, durationSec);
    this.getUniform<number>('uScanProgress').value = 0.005;
  }

  /**
   * Manually sets Red Damage Flash Vignette intensity [0..1] and direction in radians
   * (0 = front/top, +PI/2 = right, -PI/2 = left, PI = behind/bottom).
   */
  setDamageFlash(intensity: number, directionRad?: number): void {
    this.damageIntensity = clamp(intensity, 0, 1);
    this.getUniform<number>('uDamageFlash').value = this.damageIntensity;
    if (directionRad !== undefined && Number.isFinite(directionRad)) {
      this.getUniform<number>('uDamageDir').value = directionRad;
    }
  }

  /**
   * Triggers a directional Red Damage Flash Vignette (`directionDeg`: 0 = front, +90 = right,
   * -90 = left, 180 = rear) that smoothly decays automatically each frame.
   */
  triggerDamageFlash(intensity = 0.92, directionDeg = 0): void {
    this.damageIntensity = Math.max(this.damageIntensity, clamp(intensity, 0, 1));
    this.getUniform<number>('uDamageFlash').value = this.damageIntensity;
    this.getUniform<number>('uDamageDir').value = (directionDeg * Math.PI) / 180;
  }

  /**
   * Updates up to 6 active player screen-space bounding boxes (top-down [0..1]) so the shader
   * softly attenuates cyan AR edge glow over real players, keeping silhouettes crisp.
   */
  setPlayerBoxes(boxes: ReadonlyArray<NormalizedBox>): void {
    const count = Math.min(boxes.length, MAX_PLAYER_BOXES);
    this.getUniform<number>('uPlayerBoxCount').value = count;
    for (let i = 0; i < MAX_PLAYER_BOXES; i++) {
      if (i < count) {
        const b = boxes[i];
        // Convert top-down screen [0..1] -> WebGL bottom-up UV [0..1]
        const glMinY = clamp(1 - b.maxY, 0, 1);
        const glMaxY = clamp(1 - b.minY, 0, 1);
        this.playerBoxUniforms[i].set(clamp(b.minX, 0, 1), glMinY, clamp(b.maxX, 0, 1), glMaxY);
      } else {
        this.playerBoxUniforms[i].set(0, 0, 0, 0);
      }
    }
  }

  override update(
    _renderer: THREE.WebGLRenderer,
    inputBuffer: THREE.WebGLRenderTarget,
    deltaTime = 1 / 60,
  ): void {
    const dt = clamp(Number.isFinite(deltaTime) ? deltaTime : 1 / 60, 0, 0.1);
    const timeUniform = this.getUniform<number>('uTime');
    timeUniform.value += dt;

    if (inputBuffer && inputBuffer.width > 0 && inputBuffer.height > 0) {
      this.getUniform<number>('uViewAspect').value = inputBuffer.width / inputBuffer.height;
    }

    if (this.sonarActive) {
      this.sonarElapsed += dt;
      const progress = this.sonarElapsed / this.sonarDurationSec;
      if (progress >= 1) {
        this.sonarActive = false;
        this.getUniform<number>('uScanProgress').value = 0;
      } else {
        this.getUniform<number>('uScanProgress').value = progress;
      }
    }

    if (this.damageIntensity > 0) {
      this.damageIntensity = Math.max(0, this.damageIntensity - dt * this.damageDecayRate);
      this.getUniform<number>('uDamageFlash').value = this.damageIntensity;
    }
  }

  private getUniform<T>(name: string): THREE.Uniform<T> {
    return this.uniforms.get(name) as THREE.Uniform<T>;
  }
}

export interface StandaloneArBackgroundRig {
  material: THREE.ShaderMaterial;
  setCameraTexture: (texture: THREE.Texture | null, videoWidth?: number, videoHeight?: number) => void;
  setViewportSize: (width: number, height: number) => void;
  setQuality: (halfRes: boolean) => void;
  setPreset: (mode: ArEdgePreset) => void;
  setScanProgress: (progress: number) => void;
  setDamageFlash: (intensity: number, directionDeg?: number) => void;
  setPlayerBoxes: (boxes: ReadonlyArray<NormalizedBox>) => void;
  update: (dtSec: number) => void;
}

/**
 * Standalone fullscreen ShaderMaterial fallback (for rendering onto a background NDC quad
 * `PlaneGeometry(2, 2)` without EffectComposer if a device ever needs a minimal pass).
 */
export function createStandaloneArBackgroundMaterial(
  options: CyanArEdgeEffectOptions = {},
): StandaloneArBackgroundRig {
  const initialPreset: ArEdgePreset = options.preset ?? 'auto';
  const presetCfg = AR_EDGE_PRESETS[initialPreset];

  const videoWidth = options.videoWidth ?? 1280;
  const videoHeight = options.videoHeight ?? 720;
  const playerBoxes = Array.from({ length: MAX_PLAYER_BOXES }, () => new THREE.Vector4(0, 0, 0, 0));

  const uniforms: Record<string, THREE.IUniform<unknown>> = {
    uCameraTex: { value: options.cameraTexture ?? null },
    uHasCamera: { value: options.cameraTexture ? 1.0 : 0.0 },
    uLinearizeCamera: { value: 0.0 },
    uVideoAspect: { value: videoWidth / Math.max(1, videoHeight) },
    uViewAspect: { value: 16 / 9 },
    uCameraTexelSize: { value: new THREE.Vector2(1 / videoWidth, 1 / videoHeight) },
    uHalfRes: { value: (options.halfRes ?? presetCfg.halfRes) ? 1.0 : 0.0 },
    uEdgeIntensity: { value: options.edgeIntensity ?? presetCfg.edgeIntensity },
    uEdgeThreshold: { value: options.edgeThreshold ?? presetCfg.edgeThreshold },
    uCameraDarken: { value: options.cameraDarken ?? presetCfg.cameraDarken },
    uChromaWeight: { value: presetCfg.chromaWeight },
    uEdgeColor: { value: new THREE.Color(options.edgeColor ?? 0x00f0ff) },
    uTime: { value: 0 },
    uScanProgress: { value: 0 },
    uDamageFlash: { value: 0 },
    uDamageDir: { value: 0 },
    uPlayerBoxCount: { value: 0 },
    uPlayerBoxes: { value: playerBoxes },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    depthTest: false,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      ${AR_EDGE_COMMON_GLSL}
      void main() {
        vec3 arBg = computeArBackground(vUv);
        vec3 finalRgb = applyDamageVignette(arBg, vUv);
        gl_FragColor = vec4(finalRgb, 1.0);
      }
    `,
  });

  return {
    material,
    setCameraTexture(texture, vw, vh) {
      uniforms.uCameraTex.value = texture;
      uniforms.uHasCamera.value = texture ? 1.0 : 0.0;
      if (vw && vh && vw > 0 && vh > 0) {
        uniforms.uVideoAspect.value = vw / vh;
        (uniforms.uCameraTexelSize.value as THREE.Vector2).set(1 / vw, 1 / vh);
      }
    },
    setViewportSize(width, height) {
      if (width > 0 && height > 0) {
        uniforms.uViewAspect.value = width / height;
      }
    },
    setQuality(halfRes) {
      uniforms.uHalfRes.value = halfRes ? 1.0 : 0.0;
    },
    setPreset(mode) {
      const cfg = AR_EDGE_PRESETS[mode] ?? AR_EDGE_PRESETS.auto;
      uniforms.uHalfRes.value = cfg.halfRes ? 1.0 : 0.0;
      uniforms.uEdgeIntensity.value = cfg.edgeIntensity;
      uniforms.uEdgeThreshold.value = cfg.edgeThreshold;
      uniforms.uCameraDarken.value = cfg.cameraDarken;
      uniforms.uChromaWeight.value = cfg.chromaWeight;
    },
    setScanProgress(progress) {
      uniforms.uScanProgress.value = clamp(progress, 0, 1);
    },
    setDamageFlash(intensity, directionDeg = 0) {
      uniforms.uDamageFlash.value = clamp(intensity, 0, 1);
      uniforms.uDamageDir.value = (directionDeg * Math.PI) / 180;
    },
    setPlayerBoxes(boxes) {
      const count = Math.min(boxes.length, MAX_PLAYER_BOXES);
      uniforms.uPlayerBoxCount.value = count;
      for (let i = 0; i < MAX_PLAYER_BOXES; i++) {
        if (i < count) {
          const b = boxes[i];
          playerBoxes[i].set(
            clamp(b.minX, 0, 1),
            clamp(1 - b.maxY, 0, 1),
            clamp(b.maxX, 0, 1),
            clamp(1 - b.minY, 0, 1),
          );
        } else {
          playerBoxes[i].set(0, 0, 0, 0);
        }
      }
    },
    update(dtSec) {
      uniforms.uTime.value = (uniforms.uTime.value as number) + clamp(dtSec, 0, 0.1);
    },
  };
}
