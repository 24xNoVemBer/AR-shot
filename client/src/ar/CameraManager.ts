import * as THREE from 'three';
import type { CameraFacing, CameraSource, CameraStatus } from './types';

export interface CameraManagerOptions {
  idealWidth?: number;
  idealHeight?: number;
  idealFrameRate?: number;
  /** Force synthetic stairwell canvas mode (useful for deterministic testing). */
  forceFallback?: boolean;
  /** Dimensions of synthetic indoor stairwell fallback canvas. */
  fallbackWidth?: number;
  fallbackHeight?: number;
}

/**
 * Opens the rear mobile camera (`environment`, 1280x720 @ 60fps) into a hidden
 * iOS-Safari-compatible `<video playsInline muted autoplay>` and exposes a Three.js
 * texture + frame source.
 *
 * Gracefully falls back: rear camera -> default webcam -> animated synthetic indoor
 * stairwell/hallway `<canvas>` so desktop and headless testing always render rich
 * architectural geometry for the Cyan AR Edge Highlight shader.
 */
export class CameraManager {
  private readonly idealWidth: number;
  private readonly idealHeight: number;
  private readonly idealFrameRate: number;
  private readonly forceFallback: boolean;
  private readonly fallbackWidth: number;
  private readonly fallbackHeight: number;

  private _video: HTMLVideoElement | null = null;
  private _stream: MediaStream | null = null;
  private _fallbackCanvas: HTMLCanvasElement | null = null;
  private _fallbackCtx: CanvasRenderingContext2D | null = null;
  private _texture: THREE.Texture | null = null;

  private _status: CameraStatus = 'idle';
  private _facingMode: CameraFacing = 'synthetic';
  private _isFallbackMode = false;
  private _width = 1280;
  private _height = 720;
  private _lastError: string | null = null;

  private _syntheticTime = 0;
  private _lookYawDeg = 0;
  private _lookPitchDeg = 0;
  private _startPromise: Promise<void> | null = null;
  private _switchPromise: Promise<void> | null = null;

  constructor(options: CameraManagerOptions = {}) {
    this.idealWidth = options.idealWidth ?? 1280;
    this.idealHeight = options.idealHeight ?? 720;
    this.idealFrameRate = options.idealFrameRate ?? 60;
    this.forceFallback = options.forceFallback ?? false;
    this.fallbackWidth = options.fallbackWidth ?? 960;
    this.fallbackHeight = options.fallbackHeight ?? 540;
  }

  get status(): CameraStatus {
    return this._status;
  }

  get isFallbackMode(): boolean {
    return this._isFallbackMode;
  }

  get isReady(): boolean {
    return this._status === 'live' || this._status === 'fallback';
  }

  get facingMode(): CameraFacing {
    return this._facingMode;
  }

  /** Current active camera facing mode (`'environment' | 'user' | 'synthetic'`). */
  get currentFacing(): CameraFacing {
    return this._facingMode;
  }

  get width(): number {
    return this._width;
  }

  get height(): number {
    return this._height;
  }

  get aspect(): number {
    return this._height > 0 ? this._width / this._height : 16 / 9;
  }

  get videoElement(): HTMLVideoElement | null {
    return this._video;
  }

  get canvasElement(): HTMLCanvasElement | null {
    return this._fallbackCanvas;
  }

  get stream(): MediaStream | null {
    return this._stream;
  }

  get texture(): THREE.Texture | null {
    return this._texture;
  }

  get lastError(): string | null {
    return this._lastError;
  }

  /**
   * Returns the active frame source (`<video>` in live mode, `<canvas>` in fallback mode)
   * suitable for PoseTracker and appearance color sampling.
   */
  getFrameSource(): CameraSource | null {
    if (!this._isFallbackMode && this._video && this._video.readyState >= 2) {
      return this._video;
    }
    if (this._fallbackCanvas) {
      return this._fallbackCanvas;
    }
    return null;
  }

  /**
   * Starts the camera pipeline. Idempotent; never throws if camera hardware or
   * permissions are unavailable — automatically activates the synthetic stairwell feed.
   */
  async start(): Promise<void> {
    if (this.isReady) return;
    if (this._startPromise) return this._startPromise;

    this._status = 'starting';
    this._lastError = null;

    this._startPromise = this.initPipeline().finally(() => {
      this._startPromise = null;
    });

    return this._startPromise;
  }

  /**
   * Switches between selfie (`'user'`) and rear (`'environment'`) cameras.
   * Cleanly stops old stream tracks before requesting the new stream so mobile
   * camera hardware (iOS Safari / Android Chrome) releases the active lens first.
   * Gracefully no-ops in synthetic fallback mode.
   */
  async switchFacing(mode: 'user' | 'environment'): Promise<void> {
    if (this._startPromise) {
      await this._startPromise;
    }
    if (this._switchPromise) {
      await this._switchPromise;
    }

    if (
      this._isFallbackMode ||
      this.forceFallback ||
      typeof navigator === 'undefined' ||
      typeof navigator.mediaDevices?.getUserMedia !== 'function'
    ) {
      return;
    }

    if (this._status === 'live' && this._facingMode === mode) {
      return;
    }

    const previousFacing: 'user' | 'environment' =
      this._facingMode === 'user' || this._facingMode === 'environment'
        ? this._facingMode
        : 'environment';

    const runSwitch = async (): Promise<void> => {
      // Stop existing tracks & detach old video BEFORE opening the opposite lens
      this.stopStreamTracks(this._stream);
      this._stream = null;
      if (this._video) {
        this._video.pause();
        this._video.srcObject = null;
      }

      const nextStream = await this.acquireCameraStream(mode, true);
      if (nextStream) {
        try {
          await this.attachLiveVideo(nextStream.stream, nextStream.facing);
          return;
        } catch (err) {
          this._lastError = err instanceof Error ? err.message : String(err);
          this.stopStreamTracks(nextStream.stream);
        }
      }

      // Single-camera device or lens unavailable -> recover previous camera stream cleanly
      const recovery = await this.acquireCameraStream(previousFacing, false);
      if (recovery) {
        try {
          await this.attachLiveVideo(recovery.stream, recovery.facing);
          return;
        } catch (err) {
          this._lastError = err instanceof Error ? err.message : String(err);
          this.stopStreamTracks(recovery.stream);
        }
      }

      // Last-resort recovery: synthetic stairwell canvas so rendering never breaks
      this.detachVideoElement();
      this.initSyntheticFallback();
    };

    this._switchPromise = runSwitch().finally(() => {
      this._switchPromise = null;
    });
    return this._switchPromise;
  }

  private async initPipeline(): Promise<void> {
    if (
      !this.forceFallback &&
      typeof navigator !== 'undefined' &&
      typeof navigator.mediaDevices?.getUserMedia === 'function'
    ) {
      const streamResult = await this.acquireCameraStream('environment', false);
      if (streamResult) {
        try {
          await this.attachLiveVideo(streamResult.stream, streamResult.facing);
          return;
        } catch (err) {
          this._lastError = err instanceof Error ? err.message : String(err);
          this.stopStreamTracks(streamResult.stream);
        }
      }
    }

    // Automatic synthetic indoor stairwell/hallway fallback for desktop/headless/denied environments
    this.initSyntheticFallback();
  }

  private async acquireCameraStream(
    preferredFacing: 'user' | 'environment' = 'environment',
    preferExact = false,
  ): Promise<{ stream: MediaStream; facing: CameraFacing } | null> {
    const attempts: Array<{ constraints: MediaStreamConstraints; facing: CameraFacing }> = [];

    if (preferExact) {
      // Exact lens request first when explicitly flipping selfie <-> rear on dual-camera phones
      attempts.push(
        {
          facing: preferredFacing,
          constraints: {
            audio: false,
            video: {
              facingMode: { exact: preferredFacing },
              width: { ideal: this.idealWidth },
              height: { ideal: this.idealHeight },
              frameRate: { ideal: this.idealFrameRate },
            },
          },
        },
        {
          facing: preferredFacing,
          constraints: {
            audio: false,
            video: {
              facingMode: { exact: preferredFacing },
              width: { ideal: this.idealWidth },
              height: { ideal: this.idealHeight },
            },
          },
        },
      );
    }

    attempts.push(
      // 1. Ideal requested camera 720p @ 60fps
      {
        facing: preferredFacing,
        constraints: {
          audio: false,
          video: {
            facingMode: { ideal: preferredFacing },
            width: { ideal: this.idealWidth },
            height: { ideal: this.idealHeight },
            frameRate: { ideal: this.idealFrameRate },
          },
        },
      },
      // 2. Relaxed requested camera without strict 60fps hint
      {
        facing: preferredFacing,
        constraints: {
          audio: false,
          video: {
            facingMode: { ideal: preferredFacing },
            width: { ideal: this.idealWidth },
            height: { ideal: this.idealHeight },
          },
        },
      },
      // 3. Default webcam fallback (laptops / desktops with single webcam)
      {
        facing: 'user',
        constraints: {
          audio: false,
          video: {
            width: { ideal: this.idealWidth },
            height: { ideal: this.idealHeight },
          },
        },
      },
      // 4. Bare minimum camera request
      {
        facing: 'user',
        constraints: {
          audio: false,
          video: true,
        },
      },
    );

    for (const attempt of attempts) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia(attempt.constraints);
        const track = stream.getVideoTracks()[0];
        const settings = track?.getSettings?.();
        const actualFacing: CameraFacing =
          settings?.facingMode === 'environment'
            ? 'environment'
            : settings?.facingMode === 'user'
              ? 'user'
              : attempt.facing;
        return { stream, facing: actualFacing };
      } catch (err) {
        this._lastError = err instanceof Error ? err.message : String(err);
        // If user explicitly denied permission, skip further redundant prompts.
        if (err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')) {
          break;
        }
      }
    }

    return null;
  }

  private async attachLiveVideo(stream: MediaStream, facing: CameraFacing): Promise<void> {
    const video = document.createElement('video');
    video.playsInline = true;
    video.muted = true;
    video.autoplay = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.setAttribute('muted', '');
    video.setAttribute('autoplay', '');

    // Keep attached to DOM at 1x1 transparent so iOS Safari continues decoding frames.
    video.style.position = 'fixed';
    video.style.left = '-10px';
    video.style.top = '-10px';
    video.style.width = '1px';
    video.style.height = '1px';
    video.style.opacity = '0.001';
    video.style.pointerEvents = 'none';
    video.style.zIndex = '-1';
    document.body.appendChild(video);

    video.srcObject = stream;

    await new Promise<void>((resolve, reject) => {
      const timeoutId = window.setTimeout(() => {
        cleanup();
        reject(new Error('Camera video metadata timeout'));
      }, 6000);

      const onLoaded = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error('Camera video element failed to load stream'));
      };
      const cleanup = () => {
        window.clearTimeout(timeoutId);
        video.removeEventListener('loadedmetadata', onLoaded);
        video.removeEventListener('error', onError);
      };

      if (video.readyState >= 1 && video.videoWidth > 0) {
        cleanup();
        resolve();
        return;
      }

      video.addEventListener('loadedmetadata', onLoaded, { once: true });
      video.addEventListener('error', onError, { once: true });
    });

    await video.play();

    // Remove any previous video element cleanly once the replacement stream is live
    if (this._video && this._video !== video) {
      this._video.pause();
      this._video.srcObject = null;
      this._video.remove();
    }

    this._stream = stream;
    this._video = video;
    this._isFallbackMode = false;
    this._facingMode = facing;
    this._width = video.videoWidth || this.idealWidth;
    this._height = video.videoHeight || this.idealHeight;

    const videoTex = new THREE.VideoTexture(video);
    videoTex.minFilter = THREE.LinearFilter;
    videoTex.magFilter = THREE.LinearFilter;
    videoTex.generateMipmaps = false;
    videoTex.wrapS = THREE.ClampToEdgeWrapping;
    videoTex.wrapT = THREE.ClampToEdgeWrapping;
    videoTex.colorSpace = THREE.NoColorSpace;

    this._texture?.dispose();
    this._texture = videoTex;
    this._status = 'live';
  }

  private initSyntheticFallback(): void {
    const canvas = document.createElement('canvas');
    canvas.width = this.fallbackWidth;
    canvas.height = this.fallbackHeight;
    const ctx = canvas.getContext('2d', { alpha: false });

    this._fallbackCanvas = canvas;
    this._fallbackCtx = ctx;
    this._isFallbackMode = true;
    this._facingMode = 'synthetic';
    this._width = canvas.width;
    this._height = canvas.height;

    this.renderSyntheticStairwell(0);

    // Optional captureStream for any API expecting a MediaStream (safe no-op if unsupported)
    const capturable = canvas as HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream };
    if (typeof capturable.captureStream === 'function') {
      try {
        this._stream = capturable.captureStream(30);
      } catch {
        this._stream = null;
      }
    }

    const canvasTex = new THREE.CanvasTexture(canvas);
    canvasTex.minFilter = THREE.LinearFilter;
    canvasTex.magFilter = THREE.LinearFilter;
    canvasTex.generateMipmaps = false;
    canvasTex.wrapS = THREE.ClampToEdgeWrapping;
    canvasTex.wrapT = THREE.ClampToEdgeWrapping;
    canvasTex.colorSpace = THREE.NoColorSpace;
    canvasTex.needsUpdate = true;

    this._texture?.dispose();
    this._texture = canvasTex;
    this._status = 'fallback';
  }

  /**
   * Optional desktop/gyro parallax feed for the synthetic stairwell background so
   * mouse-drag aiming visibly pans across the hallway architecture.
   */
  setLookOffset(yawDeg: number, pitchDeg: number): void {
    this._lookYawDeg = yawDeg;
    this._lookPitchDeg = pitchDeg;
  }

  /**
   * Call once per animation frame. Keeps live video dimensions synced (e.g. after mobile
   * rotation) and animates the synthetic stairwell canvas when in fallback mode.
   */
  update(dtSec = 1 / 60, yawDeg?: number, pitchDeg?: number): void {
    if (yawDeg !== undefined) this._lookYawDeg = yawDeg;
    if (pitchDeg !== undefined) this._lookPitchDeg = pitchDeg;

    if (!this._isFallbackMode && this._video) {
      if (this._video.videoWidth > 0 && this._video.videoHeight > 0) {
        this._width = this._video.videoWidth;
        this._height = this._video.videoHeight;
      }
      return;
    }

    if (this._isFallbackMode && this._fallbackCtx && this._fallbackCanvas) {
      this._syntheticTime += Math.min(Math.max(dtSec, 0), 0.1);
      this.renderSyntheticStairwell(this._syntheticTime);
      if (this._texture) {
        this._texture.needsUpdate = true;
      }
    }
  }

  /**
   * Renders a crisp, high-contrast indoor concrete stairwell & office corridor with
   * stair treads, steel handrails, doorways, recessed ceiling lights, and tactical
   * cover desks so the Cyan AR Edge Highlight shader produces vivid `#00F0FF` geometry.
   */
  private renderSyntheticStairwell(time: number): void {
    const ctx = this._fallbackCtx;
    const canvas = this._fallbackCanvas;
    if (!ctx || !canvas) return;

    const w = canvas.width;
    const h = canvas.height;

    // Gentle idle breathing + look parallax clamped within hallway framing
    const panX = Math.sin(time * 0.45) * 14 - Math.max(-45, Math.min(45, this._lookYawDeg)) * 2.2;
    const panY = Math.cos(time * 0.35) * 7 + Math.max(-25, Math.min(25, this._lookPitchDeg)) * 2.0;

    // Vanishing point of corridor/stairwell landing
    const vx = w * 0.52 + panX;
    const vy = h * 0.43 + panY;

    // 1. Base ceiling / floor / walls in moody indoor architectural tones
    const ceilingGrad = ctx.createLinearGradient(0, 0, 0, vy);
    ceilingGrad.addColorStop(0, '#18222e');
    ceilingGrad.addColorStop(1, '#263445');
    ctx.fillStyle = ceilingGrad;
    ctx.fillRect(0, 0, w, h);

    // Back landing wall
    const backW = w * 0.34;
    const backH = h * 0.42;
    const bx = vx - backW * 0.5;
    const by = vy - backH * 0.46;

    // Left wall polygon
    const leftWallGrad = ctx.createLinearGradient(0, 0, bx, 0);
    leftWallGrad.addColorStop(0, '#1e2937');
    leftWallGrad.addColorStop(1, '#334457');
    ctx.fillStyle = leftWallGrad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(bx, by);
    ctx.lineTo(bx, by + backH);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();

    // Right wall polygon
    const rightWallGrad = ctx.createLinearGradient(bx + backW, 0, w, 0);
    rightWallGrad.addColorStop(0, '#304154');
    rightWallGrad.addColorStop(1, '#182330');
    ctx.fillStyle = rightWallGrad;
    ctx.beginPath();
    ctx.moveTo(w, 0);
    ctx.lineTo(bx + backW, by);
    ctx.lineTo(bx + backW, by + backH);
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();

    // Floor polygon
    const floorGrad = ctx.createLinearGradient(0, by + backH, 0, h);
    floorGrad.addColorStop(0, '#2a3746');
    floorGrad.addColorStop(1, '#121922');
    ctx.fillStyle = floorGrad;
    ctx.beginPath();
    ctx.moveTo(bx, by + backH);
    ctx.lineTo(bx + backW, by + backH);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();

    // Back wall panel
    ctx.fillStyle = '#253344';
    ctx.fillRect(bx, by, backW, backH);

    // 2. High-contrast structural corner seams (strong edge shader signal)
    ctx.strokeStyle = '#9bb8d3';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(bx, by, backW, backH);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(bx, by);
    ctx.moveTo(w, 0);
    ctx.lineTo(bx + backW, by);
    ctx.moveTo(0, h);
    ctx.lineTo(bx, by + backH);
    ctx.moveTo(w, h);
    ctx.lineTo(bx + backW, by + backH);
    ctx.stroke();

    // 3. Ascending stairwell steps on the left-center leading to upper landing
    const stepCount = 9;
    for (let i = 0; i < stepCount; i++) {
      const t0 = i / stepCount;
      const t1 = (i + 1) / stepCount;
      const yTop = by + backH * (0.28 + t0 * 0.72);
      const yBot = by + backH * (0.28 + t1 * 0.72);
      const xLeft = bx + backW * (0.04 + t0 * 0.04);
      const xRight = bx + backW * 0.54;

      // Riser (dark)
      ctx.fillStyle = i % 2 === 0 ? '#182330' : '#1d2a39';
      ctx.fillRect(xLeft, yTop, xRight - xLeft, yBot - yTop);
      // Bright metallic nosing edge on each stair step
      ctx.fillStyle = '#d4e6f5';
      ctx.fillRect(xLeft, yTop, xRight - xLeft, 3);
    }

    // Stairwell steel handrail & balusters
    ctx.strokeStyle = '#dbeafe';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(bx + backW * 0.54, by + backH * 0.06);
    ctx.lineTo(bx + backW * 0.54, by + backH);
    ctx.moveTo(bx + backW * 0.04, by + backH * 0.14);
    ctx.lineTo(bx + backW * 0.54, by + backH * 0.62);
    ctx.stroke();

    ctx.lineWidth = 2;
    for (let i = 1; i <= 5; i++) {
      const u = i / 6;
      const rx = bx + backW * (0.04 + u * 0.5);
      const ryTop = by + backH * (0.14 + u * 0.48);
      const ryBot = by + backH * (0.36 + u * 0.62);
      ctx.beginPath();
      ctx.moveTo(rx, ryTop);
      ctx.lineTo(rx, ryBot);
      ctx.stroke();
    }

    // 4. Right-side security doorway & frame on back wall
    const doorX = bx + backW * 0.63;
    const doorY = by + backH * 0.18;
    const doorW = backW * 0.30;
    const doorH = backH * 0.82;
    ctx.fillStyle = '#0e1620';
    ctx.fillRect(doorX, doorY, doorW, doorH);
    ctx.strokeStyle = '#cfe5f7';
    ctx.lineWidth = 3;
    ctx.strokeRect(doorX, doorY, doorW, doorH);
    // Frosted glass window in door
    ctx.fillStyle = '#607d99';
    ctx.fillRect(doorX + doorW * 0.18, doorY + doorH * 0.1, doorW * 0.64, doorH * 0.36);

    // 5. Perspective recessed overhead LED ceiling light panels
    for (let i = 0; i < 4; i++) {
      const z0 = 0.16 + i * 0.21;
      const z1 = z0 + 0.11;
      const lx0 = vx + (0 - vx) * z0 * 0.36;
      const rx0 = vx + (w - vx) * z0 * 0.36;
      const y0 = by * (1 - z0);
      const lx1 = vx + (0 - vx) * z1 * 0.36;
      const rx1 = vx + (w - vx) * z1 * 0.36;
      const y1 = by * (1 - z1);

      const flicker = 0.92 + 0.08 * Math.sin(time * 2.2 + i * 1.7);
      ctx.fillStyle = `rgba(215, 236, 250, ${flicker.toFixed(2)})`;
      ctx.beginPath();
      ctx.moveTo(lx0, y0);
      ctx.lineTo(rx0, y0);
      ctx.lineTo(rx1, y1);
      ctx.lineTo(lx1, y1);
      ctx.closePath();
      ctx.fill();
    }

    // 6. Left wall architectural pillars & wall vents
    for (let i = 0; i < 3; i++) {
      const t = 0.22 + i * 0.28;
      const px = bx * (1 - t);
      const topY = by * (1 - t);
      const botY = h - (h - (by + backH)) * (1 - t);
      const pillarW = 14 + t * 26;

      ctx.fillStyle = '#141d28';
      ctx.fillRect(px - pillarW, topY, pillarW, botY - topY);
      ctx.strokeStyle = '#aac7e0';
      ctx.lineWidth = 2;
      ctx.strokeRect(px - pillarW, topY, pillarW, botY - topY);
    }

    // 7. Right wall handrail & corridor windows
    const rRailY0 = by + backH * 0.62;
    const rRailY1 = h * 0.72;
    ctx.strokeStyle = '#d3e7f7';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(bx + backW, rRailY0);
    ctx.lineTo(w, rRailY1);
    ctx.stroke();

    // Right-wall vertical window panels
    for (let i = 0; i < 2; i++) {
      const t0 = 0.22 + i * 0.36;
      const t1 = t0 + 0.22;
      const x0 = bx + backW + (w - (bx + backW)) * t0;
      const x1 = bx + backW + (w - (bx + backW)) * t1;
      const top0 = by * (1 - t0) + (by + backH * 0.16 - by) * (1 - t0);
      const top1 = by * (1 - t1) + (by + backH * 0.16 - by) * (1 - t1);
      const bot0 = by + backH * 0.54 + (h * 0.6 - (by + backH * 0.54)) * t0;
      const bot1 = by + backH * 0.54 + (h * 0.6 - (by + backH * 0.54)) * t1;

      ctx.fillStyle = '#4f6b85';
      ctx.beginPath();
      ctx.moveTo(x0, top0);
      ctx.lineTo(x1, top1);
      ctx.lineTo(x1, bot1);
      ctx.lineTo(x0, bot0);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#d9edff';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    // 8. Foreground waist-high cover desk/crate on bottom-left (classic arena cover prop)
    const deskX = w * 0.08 + panX * 1.4;
    const deskY = h * 0.68 + panY * 1.1;
    const deskW = w * 0.24;
    const deskH = h * 0.26;
    ctx.fillStyle = '#192431';
    ctx.fillRect(deskX, deskY, deskW, deskH);
    // Bright top bevel
    ctx.fillStyle = '#5c7894';
    ctx.beginPath();
    ctx.moveTo(deskX, deskY);
    ctx.lineTo(deskX + deskW, deskY);
    ctx.lineTo(deskX + deskW - 22, deskY - 20);
    ctx.lineTo(deskX + 18, deskY - 20);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#d8ecfc';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(deskX, deskY, deskW, deskH);
    ctx.stroke();

    // 9. Floor perspective tile grid lines
    ctx.strokeStyle = 'rgba(180, 212, 238, 0.45)';
    ctx.lineWidth = 1.5;
    for (let i = 1; i <= 5; i++) {
      const f = i / 6;
      const fy = by + backH + (h - (by + backH)) * (f * f);
      const flx = bx * (1 - f * f);
      const frx = bx + backW + (w - (bx + backW)) * (f * f);
      ctx.beginPath();
      ctx.moveTo(flx, fy);
      ctx.lineTo(frx, fy);
      ctx.stroke();
    }
    for (let i = 1; i <= 3; i++) {
      const u = i / 4;
      const topX = bx + backW * u;
      const botX = w * u;
      ctx.beginPath();
      ctx.moveTo(topX, by + backH);
      ctx.lineTo(botX, h);
      ctx.stroke();
    }

    // Subtle moving laser-scanner reflection sheen across back landing
    const sweepX = bx + ((time * 55) % (backW + 80)) - 40;
    const sheen = ctx.createLinearGradient(sweepX - 24, 0, sweepX + 24, 0);
    sheen.addColorStop(0, 'rgba(140, 210, 245, 0)');
    sheen.addColorStop(0.5, 'rgba(170, 228, 255, 0.14)');
    sheen.addColorStop(1, 'rgba(140, 210, 245, 0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(bx, by, backW, backH);
  }

  private stopStreamTracks(stream: MediaStream | null): void {
    if (!stream) return;
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // Ignore track cleanup errors on already-ended streams
      }
    }
  }

  private detachVideoElement(): void {
    if (this._video) {
      this._video.pause();
      this._video.srcObject = null;
      this._video.remove();
      this._video = null;
    }
  }

  stop(): void {
    this.stopStreamTracks(this._stream);
    this._stream = null;
    this.detachVideoElement();
    this._status = 'idle';
  }

  dispose(): void {
    this.stop();
    this._texture?.dispose();
    this._texture = null;
    this._fallbackCanvas = null;
    this._fallbackCtx = null;
  }
}
