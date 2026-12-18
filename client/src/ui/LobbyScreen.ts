import QRCode from 'qrcode';
import QrScanner from 'qr-scanner';
import {
  DEFAULT_SKIN_ID,
  DEFAULT_WEAPON_ID,
  FFA_KILL_LIMIT,
  SKIN_IDS,
  SKINS,
  TDM_KILL_LIMIT,
  WEAPON_IDS,
  WEAPONS,
  type AppearanceSignature,
  type GameMode,
  type LabColor,
  type RoomSettingsDTO,
  type RoomStateDTO,
  type SkinId,
  type TeamId,
  type WeaponId,
} from '@ar-laser-tag/shared';
import { WeaponPreviewStage } from '../game/WeaponViewmodel';

export interface LobbyOutfitCollision {
  playerAId: string;
  playerAName: string;
  playerBId: string;
  playerBName: string;
  deltaE: number;
}

export interface OutfitCameraPreviewInfo {
  stream: MediaStream | null;
  facing: 'user' | 'environment' | 'synthetic';
  fallbackCanvas?: HTMLCanvasElement | null;
}

export interface LobbyCallbacks {
  onStartSolo: (playerName: string, weaponId: WeaponId, skinId: SkinId) => void;
  onCreateArena: (playerName: string, weaponId: WeaponId, skinId: SkinId) => void;
  onJoinByCode: (code: string, playerName: string, weaponId: WeaponId, skinId: SkinId) => void;
  onLeaveRoom: () => void;
  onLoadoutChange: (weaponId: WeaponId, skinId: SkinId) => void;
  onTeamChange: (team: TeamId) => void;
  onSettingsChange: (patch: Partial<RoomSettingsDTO>) => void;
  onToggleReady: (ready: boolean) => void;
  onEnterArena: () => void;
  onEnrollOutfit: (
    onProgress?: (progress01: number, liveSample?: AppearanceSignature) => void
  ) => Promise<AppearanceSignature | null>;
  onOpenOutfitCamera?: () => Promise<OutfitCameraPreviewInfo>;
  onSwitchCameraFacing?: (facing: 'user' | 'environment') => Promise<OutfitCameraPreviewInfo>;
  onCloseOutfitCamera?: () => void;
  onRenderTagBadge?: (tagId: number, callsign: string) => HTMLCanvasElement | null;
  onUiSound?: (kind: 'click' | 'toggle' | 'confirm' | 'back' | 'error') => void;
}

/** Fast approximate CIELAB (D65) -> CSS rgb() string for live outfit color swatches. */
function labToCssRgb(lab: LabColor): string {
  const fy = (lab.l + 16) / 116;
  const fx = lab.a / 500 + fy;
  const fz = fy - lab.b / 200;

  const cube = (t: number) => (t > 0.206893 ? t * t * t : (t - 16 / 116) / 7.787);
  const x = 0.95047 * cube(fx);
  const y = 1.0 * cube(fy);
  const z = 1.08883 * cube(fz);

  let r = x * 3.2406 + y * -1.5372 + z * -0.4986;
  let g = x * -0.9689 + y * 1.8758 + z * 0.0415;
  let b = x * 0.0557 + y * -0.204 + z * 1.057;

  const gamma = (u: number) =>
    u <= 0.0031308 ? 12.92 * u : 1.055 * Math.pow(Math.max(0, u), 1 / 2.4) - 0.055;
  const toByte = (u: number) => Math.max(0, Math.min(255, Math.round(gamma(u) * 255)));

  r = toByte(r);
  g = toByte(g);
  b = toByte(b);
  return `rgb(${r}, ${g}, ${b})`;
}

/** Extracts a valid 4-character room code from either a room invite URL (`?room=XXXX`) or raw code. */
function extractRoomCodeFromQr(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/^[A-Za-z0-9]{4}$/.test(trimmed)) {
    return trimmed.toUpperCase();
  }

  try {
    const parsed = new URL(trimmed);
    const param = parsed.searchParams.get('room') ?? parsed.searchParams.get('code');
    if (param) {
      const clean = param.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (clean.length === 4) return clean;
    }
  } catch {
    // Fallback regex below
  }

  const match = trimmed.match(/[?&](?:room|code)=([A-Za-z0-9]{4})(?:[&#/\s]|$)/i);
  if (match?.[1]) {
    return match[1].toUpperCase();
  }

  return null;
}

function getDefaultCallsign(): string {
  try {
    const saved = localStorage.getItem('arlt_callsign');
    if (saved && saved.trim().length > 0) return saved.trim().slice(0, 14);
  } catch {
    // ignore storage errors
  }
  const num = Math.floor(10 + Math.random() * 89);
  return `OPERATIVE-${num}`;
}

export class LobbyScreen {
  public readonly el: HTMLDivElement;

  private readonly callbacks: LobbyCallbacks;
  private previewStage: WeaponPreviewStage | null = null;
  private previewContainer!: HTMLDivElement;
  private landingPanel!: HTMLDivElement;
  private roomPanel!: HTMLDivElement;
  private statusToast!: HTMLDivElement;

  // Landing elements
  private nameInput!: HTMLInputElement;
  private codeInput!: HTMLInputElement;
  private scanQrBtn!: HTMLButtonElement;
  private weaponTitleEl!: HTMLElement;
  private weaponSubtitleEl!: HTMLElement;
  private weaponStatsEl!: HTMLElement;
  private weaponTabsEl!: HTMLElement;
  private skinPillsEl!: HTMLElement;

  // Room elements
  private qrCanvas!: HTMLCanvasElement;
  private roomCodeDisplay!: HTMLElement;
  private copyBtn!: HTMLButtonElement;
  private modeFfaBtn!: HTMLButtonElement;
  private modeTdmBtn!: HTMLButtonElement;
  private ffToggleBtn!: HTMLButtonElement;
  private tagModeToggleBtn!: HTMLButtonElement;
  private killLimitSelect!: HTMLSelectElement;
  private teamSectionEl!: HTMLElement;
  private alphaBtn!: HTMLButtonElement;
  private omegaBtn!: HTMLButtonElement;
  private rosterListEl!: HTMLElement;
  private enrollBtn!: HTMLButtonElement;
  private myTagBtn!: HTMLButtonElement;
  private enrollProgressEl!: HTMLElement;
  private upperSwatchEl!: HTMLElement;
  private lowerSwatchEl!: HTMLElement;
  private enrollStatusEl!: HTMLElement;
  private collisionBannerEl!: HTMLElement;
  private collisionTextEl!: HTMLElement;
  private collisionEnableTagBtn!: HTMLButtonElement;
  private readyBtn!: HTMLButtonElement;
  private startBtn!: HTMLButtonElement;
  private hostOnlyBadge!: HTMLElement;

  // QR Scanner Modal elements
  private qrScannerModal!: HTMLElement;
  private qrScanVideo!: HTMLVideoElement;
  private qrScanStatusEl!: HTMLElement;
  private qrScanner: QrScanner | null = null;
  private qrScanLocked = false;

  // Live Camera Outfit Enrollment Modal elements
  private outfitModal!: HTMLElement;
  private outfitVideo!: HTMLVideoElement;
  private outfitFallbackCanvas!: HTMLCanvasElement;
  private outfitFacingPill!: HTMLElement;
  private outfitFlipBtn!: HTMLButtonElement;
  private outfitScanBtn!: HTMLButtonElement;
  private outfitStatusEl!: HTMLElement;
  private outfitProgressFillEl!: HTMLElement;
  private outfitUpperDotEl!: HTMLElement;
  private outfitLowerDotEl!: HTMLElement;
  private outfitFacing: 'user' | 'environment' = 'environment';
  private outfitFallbackSource: HTMLCanvasElement | null = null;
  private outfitFallbackRaf: number | null = null;
  private outfitCloseTimer: number | null = null;
  private outfitSwitching = false;

  // AprilTag Chest Badge Modal ("MY TAG") elements
  private tagBadgeModal!: HTMLElement;
  private tagBadgeTitleEl!: HTMLElement;
  private tagBadgeMountEl!: HTMLElement;
  private tagBadgeSubtitleEl!: HTMLElement;
  private activeTagCanvas: HTMLCanvasElement | null = null;

  private selectedWeapon: WeaponId = DEFAULT_WEAPON_ID;
  private selectedSkin: SkinId = DEFAULT_SKIN_ID;
  private currentRoom: RoomStateDTO | null = null;
  private mySessionId = '';
  private currentRoomUrl = '';
  private lastRenderedQrUrl = '';
  private currentCollisions: LobbyOutfitCollision[] = [];
  private enrolling = false;
  private toastTimer: number | null = null;

  constructor(parent: HTMLElement, callbacks: LobbyCallbacks) {
    this.callbacks = callbacks;
    this.el = document.createElement('div');
    this.el.className = 'screen lobby-screen';
    this.buildDom();
    parent.appendChild(this.el);

    try {
      this.previewStage = new WeaponPreviewStage(this.previewContainer);
      void this.previewStage.setWeapon(this.selectedWeapon, this.selectedSkin);
    } catch {
      this.previewStage = null;
    }
    this.renderLoadoutControls();
    this.parseUrlRoomCode();
  }

  private buildDom(): void {
    this.el.innerHTML = `
      <div class="lobby-backdrop"></div>
      <div class="lobby-shell">
        <header class="lobby-header">
          <div class="brand-lockup">
            <span class="brand-kicker">WEBAR TACTICAL FPS</span>
            <h1 class="brand-title">AR LASER <span>TAG</span></h1>
          </div>
          <div class="callsign-box">
            <label for="lobby-callsign">CALLSIGN</label>
            <input id="lobby-callsign" class="callsign-input" maxlength="14" autocomplete="off" spellcheck="false" />
          </div>
        </header>

        <div class="lobby-grid">
          <!-- Left Column: Entry OR Active Room -->
          <section class="lobby-main-col">
            <div class="glass-card landing-panel" data-ref="landing">
              <div class="card-section-title">DEPLOY TO ARENA</div>

              <button type="button" class="btn btn-hero-cyan" data-action="solo">
                <span class="btn-title">SOLO AR PRACTICE</span>
                <span class="btn-sub">Instant 1-tap combat drones &amp; targets • 10-kill Victory run</span>
              </button>

              <div class="entry-divider"><span>MULTIPLAYER ARENA (2–6 PLAYERS)</span></div>

              <div class="multiplayer-actions">
                <button type="button" class="btn btn-primary" data-action="create">
                  <span class="btn-title">CREATE ARENA</span>
                  <span class="btn-sub">Host FFA / TDM + QR Code</span>
                </button>

                <div class="join-code-box">
                  <input
                    type="text"
                    class="code-input"
                    data-ref="codeInput"
                    maxlength="4"
                    placeholder="CODE"
                    autocomplete="off"
                    autocapitalize="characters"
                    spellcheck="false"
                  />
                  <button type="button" class="btn btn-outline join-btn" data-action="join">JOIN</button>
                  <button
                    type="button"
                    class="btn btn-outline btn-scan-qr"
                    data-ref="scanQrBtn"
                    title="Scan Arena QR Code"
                  >
                    <svg class="qr-btn-icon" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M3 3h6v6H3V3zm2 2v2h2V5H5zm10-2h6v6h-6V3zm2 2v2h2V5h-2zM3 15h6v6H3v-6zm2 2v2h2v-2H5zm10-2h2v2h-2v-2zm4 0h2v2h-2v-2zm-4 4h2v2h-2v-2zm4 0h2v2h-2v-2zm-2-2h2v2h-2v-2z" fill="currentColor"/>
                    </svg>
                    <span>SCAN QR</span>
                  </button>
                </div>
              </div>

              <div class="lobby-tips">
                <span>📱 Hold landscape for live AR camera edges</span>
                <span>🎯 Cover &amp; walls physically block shots</span>
              </div>
            </div>

            <div class="glass-card room-panel hidden" data-ref="room">
              <div class="room-top-row">
                <div class="qr-card">
                  <canvas data-ref="qrCanvas" width="132" height="132"></canvas>
                </div>
                <div class="room-code-block">
                  <span class="micro-label">ROOM CODE — SCAN TO JOIN</span>
                  <div class="room-code-row">
                    <span class="room-code-value" data-ref="roomCode">----</span>
                    <button type="button" class="btn-chip" data-ref="copyBtn">COPY LINK</button>
                  </div>
                  <div class="room-settings-row">
                    <div class="seg-group">
                      <button type="button" class="seg-btn active" data-ref="modeFfa">FFA</button>
                      <button type="button" class="seg-btn" data-ref="modeTdm">TDM</button>
                    </div>
                    <button type="button" class="seg-btn seg-standalone" data-ref="ffToggle">FF: OFF</button>
                    <button type="button" class="seg-btn seg-standalone" data-ref="tagModeToggle" title="Toggle AprilTag Chest Badge Tracking">TAG MODE: OFF</button>
                    <select class="kill-select" data-ref="killLimit" aria-label="Kill Limit">
                      <option value="5">5 KILLS</option>
                      <option value="10" selected>10 KILLS</option>
                      <option value="15">15 KILLS</option>
                      <option value="20">20 KILLS</option>
                    </select>
                  </div>
                  <span class="host-hint" data-ref="hostHint">HOST CONTROLS ACTIVE</span>
                </div>
              </div>

              <div class="team-selector hidden" data-ref="teamSection">
                <button type="button" class="team-btn team-alpha" data-ref="alphaBtn">TEAM ALPHA (CYAN)</button>
                <button type="button" class="team-btn team-omega" data-ref="omegaBtn">TEAM OMEGA (CRIMSON)</button>
              </div>

              <div class="outfit-enroll-bar">
                <div class="enroll-left">
                  <span class="micro-label">CAMERA OUTFIT ID (2s)</span>
                  <div class="swatch-row">
                    <span class="swatch-dot" data-ref="upperSwatch" title="Upper Outfit"></span>
                    <span class="swatch-dot" data-ref="lowerSwatch" title="Lower Outfit"></span>
                    <span class="enroll-status" data-ref="enrollStatus">Not enrolled</span>
                  </div>
                  <div class="enroll-progress"><span data-ref="enrollProgress"></span></div>
                </div>
                <div class="enroll-btn-group">
                  <button type="button" class="btn-chip btn-chip-cyan" data-ref="enrollBtn">SCAN OUTFIT</button>
                  <button type="button" class="btn-chip btn-chip-tag" data-ref="myTagBtn" title="Show Printable AprilTag Chest Badge">MY TAG</button>
                </div>
              </div>

              <!-- Outfit Collision Warning Badge (CIEDE2000 < 16) -->
              <div class="collision-banner hidden" data-ref="collisionBanner">
                <span class="collision-icon">⚠</span>
                <span class="collision-text" data-ref="collisionText">Similar outfits detected</span>
                <button type="button" class="btn-chip btn-chip-amber" data-ref="collisionEnableTagBtn">TAG MODE</button>
              </div>

              <div class="roster-wrap">
                <div class="micro-label">SQUAD ROSTER</div>
                <div class="roster-list" data-ref="rosterList"></div>
              </div>

              <div class="room-footer-actions">
                <button type="button" class="btn btn-ghost" data-action="leave">LEAVE</button>
                <button type="button" class="btn btn-outline" data-ref="readyBtn">READY UP</button>
                <button type="button" class="btn btn-hero-green" data-ref="startBtn">ENTER AR ARENA</button>
              </div>
            </div>
          </section>

          <!-- Right Column: 3D Weapon & Skin Showcase -->
          <section class="lobby-loadout-col glass-card">
            <div class="loadout-header">
              <div>
                <div class="loadout-weapon-name" data-ref="weaponTitle">GEPARD</div>
                <div class="loadout-weapon-sub" data-ref="weaponSubtitle">Tactical Assault Rifle • NIGHTWATCH</div>
              </div>
              <span class="drag-hint">DRAG 3D ↻</span>
            </div>

            <div class="weapon-stage-box" data-ref="previewStage"></div>

            <div class="weapon-stats-strip" data-ref="weaponStats"></div>

            <div class="selector-block">
              <span class="micro-label">WEAPON CLASS</span>
              <div class="pill-row" data-ref="weaponTabs"></div>
            </div>

            <div class="selector-block">
              <span class="micro-label">FINISH / SKIN</span>
              <div class="pill-row" data-ref="skinPills"></div>
            </div>
          </section>
        </div>

        <div class="lobby-toast hidden" data-ref="toast"></div>
      </div>

      <!-- In-App QR Scanner Modal -->
      <div class="lobby-modal-backdrop hidden" data-ref="qrScannerModal">
        <div class="lobby-modal-card qr-scanner-card glass-card">
          <div class="modal-head">
            <div>
              <span class="micro-label">ARENA JOIN SCANNER</span>
              <h2 class="modal-title">SCAN ROOM QR CODE</h2>
            </div>
            <button type="button" class="modal-close-btn" data-action="closeQrModal" aria-label="Close QR Scanner">✕</button>
          </div>

          <div class="qr-viewport-frame">
            <video class="qr-scan-video" data-ref="qrScanVideo" playsinline muted autoplay></video>
            <div class="qr-reticle-overlay" aria-hidden="true">
              <span class="qr-corner tl"></span>
              <span class="qr-corner tr"></span>
              <span class="qr-corner bl"></span>
              <span class="qr-corner br"></span>
              <span class="qr-scanline"></span>
            </div>
          </div>

          <div class="modal-footer-row">
            <span class="modal-status-text" data-ref="qrScanStatus">Point rear camera at host QR code...</span>
            <button type="button" class="btn btn-ghost modal-sm-btn" data-action="closeQrModal">CANCEL</button>
          </div>
        </div>
      </div>

      <!-- Live Camera Outfit Enrollment Modal -->
      <div class="lobby-modal-backdrop hidden" data-ref="outfitModal">
        <div class="lobby-modal-card outfit-modal-card glass-card">
          <div class="modal-head">
            <div>
              <span class="micro-label">CV TARGET APPEARANCE CALIBRATION</span>
              <h2 class="modal-title">LIVE OUTFIT SCANNER</h2>
            </div>
            <div class="modal-head-actions">
              <span class="facing-pill" data-ref="outfitFacingPill">REAR CAM</span>
              <button type="button" class="btn-chip btn-chip-cyan" data-ref="outfitFlipBtn">↻ FLIP CAM</button>
              <button type="button" class="modal-close-btn" data-action="closeOutfitModal" aria-label="Close Outfit Scanner">✕</button>
            </div>
          </div>

          <div class="outfit-modal-body">
            <div class="outfit-camera-stage">
              <video class="outfit-live-video" data-ref="outfitVideo" playsinline muted autoplay></video>
              <canvas class="outfit-fallback-canvas hidden" data-ref="outfitFallbackCanvas" width="640" height="360"></canvas>

              <!-- Glowing Cyan Human Alignment Silhouette + Upper/Lower Sampling Boxes -->
              <svg class="outfit-silhouette-svg" viewBox="0 0 400 260" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
                <defs>
                  <filter id="arCyanGlow" x="-25%" y="-25%" width="150%" height="150%">
                    <feGaussianBlur stdDeviation="2.5" result="blur" />
                    <feMerge>
                      <feMergeNode in="blur" />
                      <feMergeNode in="SourceGraphic" />
                    </feMerge>
                  </filter>
                </defs>
                <!-- Head + Shoulders + Torso + Legs Outline -->
                <g class="sil-outline" filter="url(#arCyanGlow)">
                  <ellipse cx="200" cy="46" rx="22" ry="26" />
                  <path d="M160 88 C166 76 184 74 200 74 C216 74 234 76 240 88 L256 146 L240 150 L232 108 L228 164 L236 248 L212 248 L202 182 L198 182 L188 248 L164 248 L172 164 L168 108 L160 150 L144 146 Z" />
                </g>
                <!-- Upper Outfit Sampling Guide Box -->
                <g class="sil-sample-box sil-upper">
                  <rect x="172" y="88" width="56" height="58" rx="6" />
                  <text x="200" y="102" text-anchor="middle">UPPER</text>
                </g>
                <!-- Lower Outfit Sampling Guide Box -->
                <g class="sil-sample-box sil-lower">
                  <rect x="170" y="168" width="60" height="54" rx="6" />
                  <text x="200" y="182" text-anchor="middle">LOWER</text>
                </g>
              </svg>
            </div>

            <div class="outfit-controls-panel">
              <div class="outfit-live-swatches">
                <div class="outfit-swatch-item">
                  <span class="swatch-dot swatch-lg" data-ref="outfitUpperDot"></span>
                  <span>UPPER</span>
                </div>
                <div class="outfit-swatch-item">
                  <span class="swatch-dot swatch-lg" data-ref="outfitLowerDot"></span>
                  <span>LOWER</span>
                </div>
              </div>

              <div class="outfit-scan-status" data-ref="outfitStatus">
                Align chest &amp; legs inside the cyan guide, then tap START SCAN.
              </div>

              <div class="outfit-progress-track">
                <div class="outfit-progress-fill" data-ref="outfitProgressFill"></div>
              </div>

              <div class="outfit-modal-actions">
                <button type="button" class="btn btn-hero-cyan modal-sm-btn" data-ref="outfitScanBtn">START 2s SCAN</button>
                <button type="button" class="btn btn-ghost modal-sm-btn" data-action="closeOutfitModal">CLOSE</button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- AprilTag Chest Badge Modal ("MY TAG") -->
      <div class="lobby-modal-backdrop hidden" data-ref="tagBadgeModal">
        <div class="lobby-modal-card tag-badge-card glass-card">
          <div class="modal-head">
            <div>
              <span class="micro-label">APRILTAG TAG36H11 CHEST MARKER</span>
              <h2 class="modal-title" data-ref="tagBadgeTitle">MY TAG BADGE #0</h2>
            </div>
            <button type="button" class="modal-close-btn" data-action="closeTagModal" aria-label="Close Tag Badge">✕</button>
          </div>

          <div class="tag-badge-body">
            <div class="tag-badge-canvas-frame" data-ref="tagBadgeMount"></div>
            <div class="tag-badge-side">
              <p class="tag-badge-info" data-ref="tagBadgeSubtitle">
                Display at full brightness or print &amp; pin to chest for 100% deterministic player tracking even when wearing identical outfits.
              </p>
              <div class="tag-badge-actions">
                <button type="button" class="btn btn-primary modal-sm-btn" data-action="saveTagPng">SAVE PNG</button>
                <button type="button" class="btn btn-outline modal-sm-btn" data-action="printTagBadge">PRINT BADGE</button>
                <button type="button" class="btn btn-ghost modal-sm-btn" data-action="closeTagModal">CLOSE</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    const q = <T extends HTMLElement>(sel: string) => this.el.querySelector<T>(sel)!;

    this.landingPanel = q('[data-ref="landing"]');
    this.roomPanel = q('[data-ref="room"]');
    this.statusToast = q('[data-ref="toast"]');
    this.previewContainer = q('[data-ref="previewStage"]');
    this.nameInput = q<HTMLInputElement>('#lobby-callsign');
    this.codeInput = q<HTMLInputElement>('[data-ref="codeInput"]');
    this.scanQrBtn = q<HTMLButtonElement>('[data-ref="scanQrBtn"]');
    this.weaponTitleEl = q('[data-ref="weaponTitle"]');
    this.weaponSubtitleEl = q('[data-ref="weaponSubtitle"]');
    this.weaponStatsEl = q('[data-ref="weaponStats"]');
    this.weaponTabsEl = q('[data-ref="weaponTabs"]');
    this.skinPillsEl = q('[data-ref="skinPills"]');

    this.qrCanvas = q<HTMLCanvasElement>('[data-ref="qrCanvas"]');
    this.roomCodeDisplay = q('[data-ref="roomCode"]');
    this.copyBtn = q<HTMLButtonElement>('[data-ref="copyBtn"]');
    this.modeFfaBtn = q<HTMLButtonElement>('[data-ref="modeFfa"]');
    this.modeTdmBtn = q<HTMLButtonElement>('[data-ref="modeTdm"]');
    this.ffToggleBtn = q<HTMLButtonElement>('[data-ref="ffToggle"]');
    this.tagModeToggleBtn = q<HTMLButtonElement>('[data-ref="tagModeToggle"]');
    this.killLimitSelect = q<HTMLSelectElement>('[data-ref="killLimit"]');
    this.teamSectionEl = q('[data-ref="teamSection"]');
    this.alphaBtn = q<HTMLButtonElement>('[data-ref="alphaBtn"]');
    this.omegaBtn = q<HTMLButtonElement>('[data-ref="omegaBtn"]');
    this.rosterListEl = q('[data-ref="rosterList"]');
    this.enrollBtn = q<HTMLButtonElement>('[data-ref="enrollBtn"]');
    this.myTagBtn = q<HTMLButtonElement>('[data-ref="myTagBtn"]');
    this.enrollProgressEl = q('[data-ref="enrollProgress"]');
    this.upperSwatchEl = q('[data-ref="upperSwatch"]');
    this.lowerSwatchEl = q('[data-ref="lowerSwatch"]');
    this.enrollStatusEl = q('[data-ref="enrollStatus"]');
    this.collisionBannerEl = q('[data-ref="collisionBanner"]');
    this.collisionTextEl = q('[data-ref="collisionText"]');
    this.collisionEnableTagBtn = q<HTMLButtonElement>('[data-ref="collisionEnableTagBtn"]');
    this.readyBtn = q<HTMLButtonElement>('[data-ref="readyBtn"]');
    this.startBtn = q<HTMLButtonElement>('[data-ref="startBtn"]');
    this.hostOnlyBadge = q('[data-ref="hostHint"]');

    // QR Scanner modal refs
    this.qrScannerModal = q('[data-ref="qrScannerModal"]');
    this.qrScanVideo = q<HTMLVideoElement>('[data-ref="qrScanVideo"]');
    this.qrScanStatusEl = q('[data-ref="qrScanStatus"]');

    // Outfit modal refs
    this.outfitModal = q('[data-ref="outfitModal"]');
    this.outfitVideo = q<HTMLVideoElement>('[data-ref="outfitVideo"]');
    this.outfitFallbackCanvas = q<HTMLCanvasElement>('[data-ref="outfitFallbackCanvas"]');
    this.outfitFacingPill = q('[data-ref="outfitFacingPill"]');
    this.outfitFlipBtn = q<HTMLButtonElement>('[data-ref="outfitFlipBtn"]');
    this.outfitScanBtn = q<HTMLButtonElement>('[data-ref="outfitScanBtn"]');
    this.outfitStatusEl = q('[data-ref="outfitStatus"]');
    this.outfitProgressFillEl = q('[data-ref="outfitProgressFill"]');
    this.outfitUpperDotEl = q('[data-ref="outfitUpperDot"]');
    this.outfitLowerDotEl = q('[data-ref="outfitLowerDot"]');

    // Tag badge modal refs
    this.tagBadgeModal = q('[data-ref="tagBadgeModal"]');
    this.tagBadgeTitleEl = q('[data-ref="tagBadgeTitle"]');
    this.tagBadgeMountEl = q('[data-ref="tagBadgeMount"]');
    this.tagBadgeSubtitleEl = q('[data-ref="tagBadgeSubtitle"]');

    this.nameInput.value = getDefaultCallsign();
    this.nameInput.addEventListener('change', () => {
      const cleaned = this.getPlayerName();
      this.nameInput.value = cleaned;
      try {
        localStorage.setItem('arlt_callsign', cleaned);
      } catch {
        // ignore
      }
    });

    this.codeInput.addEventListener('input', () => {
      this.codeInput.value = this.codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    });

    // Primary buttons
    q('[data-action="solo"]').addEventListener('click', () => {
      this.callbacks.onUiSound?.('confirm');
      this.callbacks.onStartSolo(this.getPlayerName(), this.selectedWeapon, this.selectedSkin);
    });

    q('[data-action="create"]').addEventListener('click', () => {
      this.callbacks.onUiSound?.('confirm');
      this.callbacks.onCreateArena(this.getPlayerName(), this.selectedWeapon, this.selectedSkin);
    });

    q('[data-action="join"]').addEventListener('click', () => {
      const code = this.codeInput.value.trim().toUpperCase();
      if (code.length !== 4) {
        this.callbacks.onUiSound?.('error');
        this.showToast('Enter a valid 4-character room code', true);
        return;
      }
      this.callbacks.onUiSound?.('confirm');
      this.callbacks.onJoinByCode(code, this.getPlayerName(), this.selectedWeapon, this.selectedSkin);
    });

    this.scanQrBtn.addEventListener('click', () => {
      this.callbacks.onUiSound?.('click');
      void this.openQrScanner();
    });

    this.qrScannerModal.querySelectorAll('[data-action="closeQrModal"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.callbacks.onUiSound?.('back');
        this.closeQrScanner();
      });
    });

    this.qrScannerModal.addEventListener('click', (e) => {
      if (e.target === this.qrScannerModal) {
        this.callbacks.onUiSound?.('back');
        this.closeQrScanner();
      }
    });

    q('[data-action="leave"]').addEventListener('click', () => {
      this.callbacks.onUiSound?.('back');
      this.callbacks.onLeaveRoom();
    });

    // Copy room link/code
    this.copyBtn.addEventListener('click', async () => {
      this.callbacks.onUiSound?.('click');
      const text = this.currentRoomUrl || this.roomCodeDisplay.textContent || '';
      try {
        await navigator.clipboard.writeText(text);
        this.showToast('Room invite link copied!');
      } catch {
        this.showToast(`Room code: ${this.roomCodeDisplay.textContent}`);
      }
    });

    // Host controls
    this.modeFfaBtn.addEventListener('click', () => {
      if (!this.isHost()) return;
      this.callbacks.onUiSound?.('toggle');
      this.callbacks.onSettingsChange({ mode: 'ffa', killLimit: FFA_KILL_LIMIT });
    });

    this.modeTdmBtn.addEventListener('click', () => {
      if (!this.isHost()) return;
      this.callbacks.onUiSound?.('toggle');
      this.callbacks.onSettingsChange({ mode: 'tdm', killLimit: TDM_KILL_LIMIT });
    });

    this.ffToggleBtn.addEventListener('click', () => {
      if (!this.isHost() || !this.currentRoom) return;
      this.callbacks.onUiSound?.('toggle');
      this.callbacks.onSettingsChange({ friendlyFire: !this.currentRoom.friendlyFire });
    });

    this.tagModeToggleBtn.addEventListener('click', () => {
      if (!this.isHost() || !this.currentRoom) return;
      const next = !this.currentRoom.tagMode;
      this.callbacks.onUiSound?.('toggle');
      this.callbacks.onSettingsChange({ tagMode: next });
      this.showToast(next ? 'AprilTag Mode ON — tap MY TAG for chest badges!' : 'AprilTag Mode OFF');
    });

    this.collisionEnableTagBtn.addEventListener('click', () => {
      if (!this.currentRoom) return;
      if (this.currentRoom.tagMode) {
        this.callbacks.onUiSound?.('click');
        this.openTagBadgeModal();
        return;
      }
      if (!this.isHost()) {
        this.callbacks.onUiSound?.('click');
        this.showToast('Ask host to enable TAG MODE for identical outfits');
        return;
      }
      this.callbacks.onUiSound?.('confirm');
      this.callbacks.onSettingsChange({ tagMode: true });
      this.showToast('AprilTag Mode enabled to resolve outfit collision!');
    });

    this.killLimitSelect.addEventListener('change', () => {
      if (!this.isHost()) return;
      this.callbacks.onUiSound?.('toggle');
      const val = parseInt(this.killLimitSelect.value, 10);
      if (Number.isFinite(val)) {
        this.callbacks.onSettingsChange({ killLimit: val });
      }
    });

    // Team switch
    this.alphaBtn.addEventListener('click', () => {
      this.callbacks.onUiSound?.('toggle');
      this.callbacks.onTeamChange('alpha');
    });
    this.omegaBtn.addEventListener('click', () => {
      this.callbacks.onUiSound?.('toggle');
      this.callbacks.onTeamChange('omega');
    });

    // Live Camera Outfit Enrollment Modal
    this.enrollBtn.addEventListener('click', () => {
      this.callbacks.onUiSound?.('click');
      void this.openOutfitModal();
    });

    this.outfitFlipBtn.addEventListener('click', () => {
      if (this.enrolling || this.outfitSwitching) return;
      this.callbacks.onUiSound?.('toggle');
      void this.toggleOutfitCameraFacing();
    });

    this.outfitScanBtn.addEventListener('click', () => {
      void this.runLiveOutfitScan();
    });

    this.outfitModal.querySelectorAll('[data-action="closeOutfitModal"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.callbacks.onUiSound?.('back');
        this.closeOutfitModal();
      });
    });

    this.outfitModal.addEventListener('click', (e) => {
      if (e.target === this.outfitModal && !this.enrolling) {
        this.callbacks.onUiSound?.('back');
        this.closeOutfitModal();
      }
    });

    // MY TAG AprilTag Chest Badge Modal
    this.myTagBtn.addEventListener('click', () => {
      this.callbacks.onUiSound?.('click');
      this.openTagBadgeModal();
    });

    this.tagBadgeModal.querySelectorAll('[data-action="closeTagModal"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.callbacks.onUiSound?.('back');
        this.closeTagBadgeModal();
      });
    });

    this.tagBadgeModal.addEventListener('click', (e) => {
      if (e.target === this.tagBadgeModal) {
        this.callbacks.onUiSound?.('back');
        this.closeTagBadgeModal();
      }
    });

    this.tagBadgeModal.querySelector('[data-action="saveTagPng"]')?.addEventListener('click', () => {
      this.callbacks.onUiSound?.('confirm');
      this.downloadActiveTagPng();
    });

    this.tagBadgeModal.querySelector('[data-action="printTagBadge"]')?.addEventListener('click', () => {
      this.callbacks.onUiSound?.('click');
      this.printActiveTagBadge();
    });

    // Ready & Enter AR Arena
    this.readyBtn.addEventListener('click', () => {
      const me = this.currentRoom?.players[this.mySessionId];
      const nextReady = !(me?.ready ?? false);
      this.callbacks.onUiSound?.('toggle');
      this.callbacks.onToggleReady(nextReady);
    });

    this.startBtn.addEventListener('click', () => {
      this.callbacks.onUiSound?.('confirm');
      this.callbacks.onEnterArena();
    });
  }

  // =========================================================================
  // IN-APP QR SCANNER MODAL
  // =========================================================================

  private async openQrScanner(): Promise<void> {
    this.closeQrScanner();
    this.qrScanLocked = false;
    this.qrScanStatusEl.textContent = 'Starting camera scanner...';
    this.qrScanStatusEl.classList.remove('is-error');
    this.qrScannerModal.classList.remove('hidden');

    try {
      const scanner = new QrScanner(
        this.qrScanVideo,
        (result) => {
          if (this.qrScanLocked) return;
          const code = extractRoomCodeFromQr(result.data);
          if (!code) {
            this.qrScanStatusEl.textContent = 'QR detected — not an AR Laser Tag room link';
            return;
          }
          this.qrScanLocked = true;
          this.codeInput.value = code;
          this.callbacks.onUiSound?.('confirm');
          this.closeQrScanner();
          this.showToast(`QR scanned — joining room ${code}!`);
          this.callbacks.onJoinByCode(
            code,
            this.getPlayerName(),
            this.selectedWeapon,
            this.selectedSkin
          );
        },
        {
          preferredCamera: 'environment',
          maxScansPerSecond: 10,
          highlightScanRegion: false,
          highlightCodeOutline: false,
          returnDetailedScanResult: true,
          onDecodeError: () => {
            // Normal per-frame no-QR state; keep silent
          },
        }
      );

      this.qrScanner = scanner;
      await scanner.start();

      // Guard if user closed modal while camera permission prompt was pending
      if (this.qrScanner !== scanner) {
        scanner.stop();
        scanner.destroy();
        return;
      }

      this.qrScanStatusEl.textContent = 'Align room QR code inside the cyan frame';
    } catch {
      this.stopQrVideoStream();
      this.qrScanStatusEl.textContent = 'Camera unavailable — enter 4-char code manually';
      this.qrScanStatusEl.classList.add('is-error');
      this.callbacks.onUiSound?.('error');
    }
  }

  private stopQrVideoStream(): void {
    const stream = this.qrScanVideo.srcObject as MediaStream | null;
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      this.qrScanVideo.srcObject = null;
    }
  }

  public closeQrScanner(): void {
    if (this.qrScanner) {
      try {
        this.qrScanner.stop();
        this.qrScanner.destroy();
      } catch {
        // ignore cleanup errors
      }
      this.qrScanner = null;
    }
    this.stopQrVideoStream();
    this.qrScannerModal.classList.add('hidden');
  }

  // =========================================================================
  // LIVE CAMERA OUTFIT ENROLLMENT MODAL
  // =========================================================================

  private async openOutfitModal(): Promise<void> {
    if (this.outfitCloseTimer !== null) {
      window.clearTimeout(this.outfitCloseTimer);
      this.outfitCloseTimer = null;
    }
    this.outfitModal.classList.remove('hidden');
    this.outfitProgressFillEl.style.width = '0%';
    this.outfitStatusEl.textContent = 'Starting live camera preview...';
    this.outfitStatusEl.classList.remove('is-error');
    this.outfitScanBtn.disabled = true;
    this.outfitFlipBtn.disabled = true;

    // Mirror existing swatches into modal if already enrolled
    const me = this.currentRoom?.players[this.mySessionId];
    if (me?.appearance?.enrolled) {
      this.outfitUpperDotEl.style.background = labToCssRgb(me.appearance.upper);
      this.outfitLowerDotEl.style.background = labToCssRgb(me.appearance.lower);
    }

    try {
      const preview = await this.callbacks.onOpenOutfitCamera?.();
      if (this.outfitModal.classList.contains('hidden')) return;

      if (preview) {
        this.applyOutfitPreview(preview);
      }
      this.outfitStatusEl.textContent = 'Align inside the cyan silhouette & tap START 2s SCAN';
    } catch {
      this.outfitStatusEl.textContent = 'Camera preview unavailable — tap START 2s SCAN to retry';
      this.outfitStatusEl.classList.add('is-error');
    } finally {
      this.outfitScanBtn.disabled = false;
      this.outfitFlipBtn.disabled = false;
    }
  }

  private applyOutfitPreview(info: OutfitCameraPreviewInfo): void {
    this.stopOutfitFallbackLoop();

    if (info.facing === 'user') {
      this.outfitFacing = 'user';
      this.outfitFacingPill.textContent = 'SELFIE CAM';
      this.outfitVideo.classList.add('is-mirrored');
    } else if (info.facing === 'environment') {
      this.outfitFacing = 'environment';
      this.outfitFacingPill.textContent = 'REAR CAM';
      this.outfitVideo.classList.remove('is-mirrored');
    } else {
      this.outfitFacing = 'environment';
      this.outfitFacingPill.textContent = 'AR PREVIEW';
      this.outfitVideo.classList.remove('is-mirrored');
    }

    if (info.stream) {
      this.outfitFallbackCanvas.classList.add('hidden');
      this.outfitVideo.classList.remove('hidden');
      this.outfitVideo.srcObject = info.stream;
      void this.outfitVideo.play().catch(() => {
        if (info.fallbackCanvas) {
          this.startOutfitFallbackLoop(info.fallbackCanvas);
        }
      });
    } else if (info.fallbackCanvas) {
      this.startOutfitFallbackLoop(info.fallbackCanvas);
    }
  }

  private startOutfitFallbackLoop(sourceCanvas: HTMLCanvasElement): void {
    this.outfitFallbackSource = sourceCanvas;
    this.outfitVideo.classList.add('hidden');
    this.outfitFallbackCanvas.classList.remove('hidden');
    const ctx = this.outfitFallbackCanvas.getContext('2d');
    if (!ctx) return;

    const draw = () => {
      if (!this.outfitFallbackSource || this.outfitModal.classList.contains('hidden')) {
        this.outfitFallbackRaf = null;
        return;
      }
      ctx.drawImage(
        this.outfitFallbackSource,
        0,
        0,
        this.outfitFallbackCanvas.width,
        this.outfitFallbackCanvas.height
      );
      this.outfitFallbackRaf = requestAnimationFrame(draw);
    };
    this.outfitFallbackRaf = requestAnimationFrame(draw);
  }

  private stopOutfitFallbackLoop(): void {
    if (this.outfitFallbackRaf !== null) {
      cancelAnimationFrame(this.outfitFallbackRaf);
      this.outfitFallbackRaf = null;
    }
    this.outfitFallbackSource = null;
  }

  private async toggleOutfitCameraFacing(): Promise<void> {
    if (!this.callbacks.onSwitchCameraFacing) return;
    this.outfitSwitching = true;
    this.outfitFlipBtn.disabled = true;
    this.outfitScanBtn.disabled = true;

    const targetFacing: 'user' | 'environment' =
      this.outfitFacing === 'environment' ? 'user' : 'environment';
    this.outfitStatusEl.textContent =
      targetFacing === 'user' ? 'Switching to Selfie camera...' : 'Switching to Rear camera...';

    try {
      const nextPreview = await this.callbacks.onSwitchCameraFacing(targetFacing);
      if (!this.outfitModal.classList.contains('hidden')) {
        this.applyOutfitPreview(nextPreview);
        this.outfitStatusEl.textContent = 'Camera ready — align inside guide & tap START 2s SCAN';
      }
    } catch {
      this.outfitStatusEl.textContent = 'Camera flip unavailable on this device';
    } finally {
      this.outfitSwitching = false;
      this.outfitFlipBtn.disabled = false;
      this.outfitScanBtn.disabled = false;
    }
  }

  private async runLiveOutfitScan(): Promise<void> {
    if (this.enrolling) return;
    this.enrolling = true;
    this.callbacks.onUiSound?.('click');
    this.outfitScanBtn.disabled = true;
    this.outfitFlipBtn.disabled = true;
    this.enrollBtn.disabled = true;
    this.outfitStatusEl.classList.remove('is-error');
    this.outfitStatusEl.textContent = 'Scanning outfit colors (2s) — hold steady...';
    this.enrollStatusEl.textContent = 'Scanning outfit (2s)...';
    this.outfitProgressFillEl.style.width = '4%';
    this.enrollProgressEl.style.transition = 'width 0.12s linear';
    this.enrollProgressEl.style.width = '4%';

    try {
      const sig = await this.callbacks.onEnrollOutfit((progress01, liveSample) => {
        const pct = `${Math.round(Math.max(0, Math.min(1, progress01)) * 100)}%`;
        this.outfitProgressFillEl.style.width = pct;
        this.enrollProgressEl.style.width = pct;
        if (liveSample?.enrolled) {
          this.outfitUpperDotEl.style.background = labToCssRgb(liveSample.upper);
          this.outfitLowerDotEl.style.background = labToCssRgb(liveSample.lower);
        }
      });

      if (sig && sig.enrolled) {
        this.outfitProgressFillEl.style.width = '100%';
        this.enrollProgressEl.style.width = '100%';
        this.outfitUpperDotEl.style.background = labToCssRgb(sig.upper);
        this.outfitLowerDotEl.style.background = labToCssRgb(sig.lower);
        this.updateOutfitSwatches(sig);
        this.outfitStatusEl.textContent = 'Outfit colors enrolled ✓';
        this.callbacks.onUiSound?.('confirm');
        this.showToast('Outfit colors enrolled for CV target ID!');

        this.outfitCloseTimer = window.setTimeout(() => {
          this.closeOutfitModal();
        }, 700);
      } else {
        this.outfitStatusEl.textContent = 'No player detected — step back inside silhouette & retry';
        this.outfitStatusEl.classList.add('is-error');
        this.enrollStatusEl.textContent = 'No player detected — retry';
        this.callbacks.onUiSound?.('error');
      }
    } catch {
      this.outfitStatusEl.textContent = 'Camera unavailable';
      this.outfitStatusEl.classList.add('is-error');
      this.enrollStatusEl.textContent = 'Camera unavailable';
      this.callbacks.onUiSound?.('error');
    } finally {
      this.enrolling = false;
      this.outfitScanBtn.disabled = false;
      this.outfitFlipBtn.disabled = false;
      this.enrollBtn.disabled = false;
      window.setTimeout(() => {
        this.enrollProgressEl.style.transition = 'none';
        this.enrollProgressEl.style.width = '0%';
      }, 450);
    }
  }

  public closeOutfitModal(): void {
    if (this.outfitCloseTimer !== null) {
      window.clearTimeout(this.outfitCloseTimer);
      this.outfitCloseTimer = null;
    }
    this.stopOutfitFallbackLoop();
    // Detach shared CameraManager MediaStream from preview video without stopping CameraManager tracks
    this.outfitVideo.pause();
    this.outfitVideo.srcObject = null;
    this.outfitModal.classList.add('hidden');
    this.callbacks.onCloseOutfitCamera?.();
  }

  // =========================================================================
  // APRILTAG CHEST BADGE MODAL ("MY TAG")
  // =========================================================================

  public getMyTagSlotIndex(): number {
    if (!this.currentRoom) return 0;
    const me = this.currentRoom.players[this.mySessionId];
    if (me?.appearance?.tagId !== undefined && me.appearance.tagId >= 0) {
      return me.appearance.tagId;
    }
    const keys = Object.keys(this.currentRoom.players);
    const idx = keys.indexOf(this.mySessionId);
    return idx >= 0 ? idx : 0;
  }

  private openTagBadgeModal(): void {
    const slotIndex = this.getMyTagSlotIndex();
    const callsign = this.getPlayerName();

    this.tagBadgeTitleEl.textContent = `TAG36H11 #${slotIndex} • ${callsign}`;
    this.tagBadgeMountEl.innerHTML = '';
    this.activeTagCanvas = null;

    const canvas = this.callbacks.onRenderTagBadge?.(slotIndex, callsign) ?? null;
    if (canvas) {
      canvas.className = 'tag-badge-canvas';
      this.tagBadgeMountEl.appendChild(canvas);
      this.activeTagCanvas = canvas;
    } else {
      const placeholder = document.createElement('div');
      placeholder.className = 'tag-badge-placeholder';
      placeholder.textContent = `TAG #${slotIndex}`;
      this.tagBadgeMountEl.appendChild(placeholder);
    }

    this.tagBadgeSubtitleEl.textContent = this.currentRoom?.tagMode
      ? `TAG MODE ACTIVE — Display or print Tag #${slotIndex} on your chest for instant optical ID.`
      : `Print or display Tag #${slotIndex} on your chest, then toggle TAG MODE ON when outfits look alike.`;

    this.tagBadgeModal.classList.remove('hidden');
  }

  public closeTagBadgeModal(): void {
    this.tagBadgeModal.classList.add('hidden');
  }

  private downloadActiveTagPng(): void {
    if (!this.activeTagCanvas) return;
    try {
      const slotIndex = this.getMyTagSlotIndex();
      const link = document.createElement('a');
      link.download = `ar-laser-tag-badge-${slotIndex}.png`;
      link.href = this.activeTagCanvas.toDataURL('image/png');
      link.click();
      this.showToast(`Saved Tag #${slotIndex} badge PNG!`);
    } catch {
      this.showToast('Unable to export badge PNG', true);
    }
  }

  private printActiveTagBadge(): void {
    if (!this.activeTagCanvas) return;
    try {
      const dataUrl = this.activeTagCanvas.toDataURL('image/png');
      const win = window.open('', '_blank', 'width=540,height=640');
      if (!win) {
        window.print();
        return;
      }
      const slotIndex = this.getMyTagSlotIndex();
      const safeName = this.escapeHtml(this.getPlayerName());
      win.document.write(`
        <!doctype html>
        <html>
          <head>
            <title>AR Laser Tag Badge #${slotIndex}</title>
            <style>
              body { margin: 0; min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; background: #fff; font-family: sans-serif; }
              img { width: 82vmin; max-width: 520px; image-rendering: pixelated; border: 2px solid #000; }
              p { margin-top: 12px; font-weight: 800; letter-spacing: 0.14em; }
            </style>
          </head>
          <body>
            <img src="${dataUrl}" alt="AprilTag ${slotIndex}" />
            <p>TAG36H11 #${slotIndex} • ${safeName}</p>
          </body>
        </html>
      `);
      win.document.close();
      win.focus();
      win.print();
    } catch {
      window.print();
    }
  }

  // =========================================================================
  // OUTFIT COLLISION WARNING UI
  // =========================================================================

  public setOutfitCollisions(collisions: ReadonlyArray<LobbyOutfitCollision>): void {
    this.currentCollisions = collisions.slice();
    this.renderCollisionBanner();
  }

  private renderCollisionBanner(): void {
    if (!this.currentRoom || this.currentCollisions.length === 0) {
      this.collisionBannerEl.classList.add('hidden');
      return;
    }

    const first = this.currentCollisions[0];
    const extra = this.currentCollisions.length > 1 ? ` (+${this.currentCollisions.length - 1})` : '';
    const deStr = Number.isFinite(first.deltaE) ? `ΔE ${first.deltaE.toFixed(1)}` : 'CLOSE';
    this.collisionTextEl.textContent = `Similar outfits: ${first.playerAName} & ${first.playerBName} (${deStr})${extra}`;

    if (this.currentRoom.tagMode) {
      this.collisionEnableTagBtn.textContent = 'MY TAG ✓';
      this.collisionEnableTagBtn.classList.add('is-active');
    } else {
      this.collisionEnableTagBtn.textContent = 'TAG MODE';
      this.collisionEnableTagBtn.classList.remove('is-active');
    }

    this.collisionBannerEl.classList.remove('hidden');
  }

  // =========================================================================
  // EXISTING LOBBY API
  // =========================================================================

  private parseUrlRoomCode(): void {
    try {
      const params = new URLSearchParams(window.location.search);
      const room = params.get('room');
      if (room && room.trim().length === 4) {
        this.codeInput.value = room.trim().toUpperCase();
        this.showToast(`Invite code ${this.codeInput.value} detected — tap JOIN!`);
      }
    } catch {
      // ignore
    }
  }

  public getPendingRoomCode(): string | null {
    const val = this.codeInput.value.trim().toUpperCase();
    return val.length === 4 ? val : null;
  }

  public getPlayerName(): string {
    const raw = this.nameInput.value.trim();
    return raw.length > 0 ? raw.slice(0, 14) : 'OPERATIVE';
  }

  public getSelectedLoadout(): { weaponId: WeaponId; skinId: SkinId } {
    return { weaponId: this.selectedWeapon, skinId: this.selectedSkin };
  }

  public setLoadout(weaponId: WeaponId, skinId: SkinId): void {
    this.selectedWeapon = weaponId;
    this.selectedSkin = skinId;
    this.renderLoadoutControls();
    void this.previewStage?.setWeapon(weaponId, skinId);
  }

  private isHost(): boolean {
    return Boolean(this.currentRoom && this.currentRoom.hostSessionId === this.mySessionId);
  }

  private renderLoadoutControls(): void {
    const spec = WEAPONS[this.selectedWeapon];
    const skin = SKINS[this.selectedSkin];

    this.weaponTitleEl.textContent = spec.name;
    this.weaponSubtitleEl.textContent = `${spec.subtitle} • ${skin.name}`;
    this.weaponTitleEl.style.color = skin.primaryHex;

    const modeBadge =
      spec.fireMode === 'auto'
        ? `MAG ${spec.magSize}`
        : spec.fireMode === 'overheat'
          ? 'OVERHEAT ∞'
          : `CHARGE ${spec.chargeMs}ms`;

    this.weaponStatsEl.innerHTML = `
      <div class="stat-pill"><span>HEAD</span><strong>${spec.damage.head}</strong></div>
      <div class="stat-pill"><span>TORSO</span><strong>${spec.damage.torso}</strong></div>
      <div class="stat-pill"><span>RPM</span><strong>${spec.rpm}</strong></div>
      <div class="stat-pill"><span>SYS</span><strong>${modeBadge}</strong></div>
    `;

    this.weaponTabsEl.innerHTML = '';
    for (const id of WEAPON_IDS) {
      const w = WEAPONS[id];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `pill-btn${id === this.selectedWeapon ? ' active' : ''}`;
      btn.textContent = w.name;
      btn.addEventListener('click', () => {
        if (this.selectedWeapon === id) return;
        this.selectedWeapon = id;
        this.callbacks.onUiSound?.('click');
        this.renderLoadoutControls();
        void this.previewStage?.setWeapon(this.selectedWeapon, this.selectedSkin);
        this.callbacks.onLoadoutChange(this.selectedWeapon, this.selectedSkin);
      });
      this.weaponTabsEl.appendChild(btn);
    }

    this.skinPillsEl.innerHTML = '';
    for (const id of SKIN_IDS) {
      const s = SKINS[id];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `pill-btn skin-pill${id === this.selectedSkin ? ' active' : ''}`;
      btn.innerHTML = `<span class="skin-dot" style="background:${s.primaryHex}"></span>${s.name}`;
      btn.addEventListener('click', () => {
        if (this.selectedSkin === id) return;
        this.selectedSkin = id;
        this.callbacks.onUiSound?.('click');
        this.renderLoadoutControls();
        void this.previewStage?.setWeapon(this.selectedWeapon, this.selectedSkin);
        this.callbacks.onLoadoutChange(this.selectedWeapon, this.selectedSkin);
      });
      this.skinPillsEl.appendChild(btn);
    }
  }

  public updateOutfitSwatches(sig: AppearanceSignature): void {
    if (!sig.enrolled) {
      this.enrollStatusEl.textContent = 'Not enrolled';
      return;
    }
    this.upperSwatchEl.style.background = labToCssRgb(sig.upper);
    this.lowerSwatchEl.style.background = labToCssRgb(sig.lower);
    this.enrollStatusEl.textContent = 'Enrolled ✓';
  }

  public setRoomState(state: RoomStateDTO | null, mySessionId: string, roomUrl = ''): void {
    this.currentRoom = state;
    this.mySessionId = mySessionId;
    this.currentRoomUrl = roomUrl;

    if (!state) {
      this.landingPanel.classList.remove('hidden');
      this.roomPanel.classList.add('hidden');
      this.lastRenderedQrUrl = '';
      this.currentCollisions = [];
      this.collisionBannerEl.classList.add('hidden');
      this.closeOutfitModal();
      this.closeTagBadgeModal();
      return;
    }

    this.landingPanel.classList.add('hidden');
    this.roomPanel.classList.remove('hidden');
    this.roomCodeDisplay.textContent = state.roomCode || '----';

    // Render QR code when URL changes
    const qrTarget = roomUrl || `${window.location.origin}/?room=${state.roomCode}`;
    if (qrTarget !== this.lastRenderedQrUrl) {
      this.lastRenderedQrUrl = qrTarget;
      void QRCode.toCanvas(this.qrCanvas, qrTarget, {
        width: 132,
        margin: 1,
        color: {
          dark: '#00f0ff',
          light: '#050b14',
        },
      }).catch(() => {
        // ignore QR render error
      });
    }

    const host = this.isHost();
    const mode: GameMode = state.mode;
    this.modeFfaBtn.classList.toggle('active', mode === 'ffa');
    this.modeTdmBtn.classList.toggle('active', mode === 'tdm');
    this.modeFfaBtn.disabled = !host;
    this.modeTdmBtn.disabled = !host;

    this.ffToggleBtn.textContent = `FF: ${state.friendlyFire ? 'ON' : 'OFF'}`;
    this.ffToggleBtn.classList.toggle('active', state.friendlyFire);
    this.ffToggleBtn.disabled = !host || mode !== 'tdm';

    this.tagModeToggleBtn.textContent = `TAG MODE: ${state.tagMode ? 'ON' : 'OFF'}`;
    this.tagModeToggleBtn.classList.toggle('active', state.tagMode);
    this.tagModeToggleBtn.disabled = !host;
    this.myTagBtn.classList.toggle('is-highlighted', state.tagMode);

    this.killLimitSelect.value = String(state.killLimit);
    this.killLimitSelect.disabled = !host;

    this.hostOnlyBadge.textContent = host
      ? 'YOU ARE HOST — START WHEN SQUAD IS READY'
      : 'WAITING FOR HOST TO LAUNCH ARENA';

    // TDM team selector
    this.teamSectionEl.classList.toggle('hidden', mode !== 'tdm');
    const me = state.players[mySessionId];
    if (me) {
      this.alphaBtn.classList.toggle('active', me.team === 'alpha');
      this.omegaBtn.classList.toggle('active', me.team === 'omega');
      if (me.appearance?.enrolled) {
        this.updateOutfitSwatches(me.appearance);
      }
      this.readyBtn.textContent = me.ready ? 'READY ✓' : 'READY UP';
      this.readyBtn.classList.toggle('active', me.ready);
    }

    // Start / Enter CTA
    this.startBtn.textContent = host ? 'ENTER AR ARENA' : 'UNLOCK AR & READY';
    this.startBtn.disabled = false;

    // Roster list
    const players = Object.values(state.players);
    this.rosterListEl.innerHTML = '';
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      const row = document.createElement('div');
      row.className = `roster-row${p.sessionId === mySessionId ? ' is-me' : ''}`;
      const teamClass = p.team === 'alpha' ? 'team-alpha' : p.team === 'omega' ? 'team-omega' : 'team-ffa';
      const crown = p.sessionId === state.hostSessionId ? ' ★' : '';
      const upperColor = p.appearance?.enrolled ? labToCssRgb(p.appearance.upper) : '#334155';
      const tagChip = state.tagMode
        ? `<span class="roster-tag-id">#${p.appearance?.tagId !== undefined && p.appearance.tagId >= 0 ? p.appearance.tagId : i}</span>`
        : '';
      row.innerHTML = `
        <span class="roster-team-bar ${teamClass}"></span>
        <span class="roster-swatch" style="background:${upperColor}" title="${p.appearance?.enrolled ? 'Outfit Enrolled' : 'Not Enrolled'}"></span>
        <span class="roster-name">${this.escapeHtml(p.name)}${crown}</span>
        ${tagChip}
        <span class="roster-weapon">${WEAPONS[p.weaponId]?.name ?? p.weaponId}</span>
        <span class="roster-ready ${p.ready ? 'ready' : ''}">${p.ready ? 'READY' : 'WAIT'}</span>
      `;
      this.rosterListEl.appendChild(row);
    }

    this.renderCollisionBanner();
  }

  public showToast(msg: string, isError = false): void {
    this.statusToast.textContent = msg;
    this.statusToast.classList.toggle('is-error', isError);
    this.statusToast.classList.remove('hidden');
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.statusToast.classList.add('hidden');
    }, 3200);
  }

  public show(): void {
    this.el.classList.remove('hidden');
    this.previewStage?.start();
  }

  public hide(): void {
    this.closeQrScanner();
    this.closeOutfitModal();
    this.closeTagBadgeModal();
    this.el.classList.add('hidden');
    this.previewStage?.stop();
  }

  private escapeHtml(str: string): string {
    return str.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
  }

  public dispose(): void {
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.closeQrScanner();
    this.closeOutfitModal();
    this.closeTagBadgeModal();
    this.previewStage?.dispose();
    this.el.remove();
  }
}
