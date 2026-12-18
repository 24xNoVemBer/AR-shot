import {
  MAX_HP,
  MAX_SHIELD,
  WEAPONS,
  type GameMode,
  type HitZone,
  type KillFeedEvent,
  type WeaponId,
} from '@ar-laser-tag/shared';

export type ArEdgePreset = 'low' | 'auto' | 'high';

export interface HudTargetBox {
  id: string;
  label: string;
  x: number; // 0..1 normalized center X
  y: number; // 0..1 normalized center Y
  width: number; // 0..1 normalized width
  height: number; // 0..1 normalized height
  isTeammate: boolean;
  hpRatio?: number;
  shieldRatio?: number;
  isTelegraphing?: boolean;
}

export interface HudDebugHitbox {
  zone: HitZone;
  visible: boolean;
  blockedByCover: boolean;
  centerX: number; // 0..1 normalized screen X
  centerY: number; // 0..1 normalized screen Y
  radius: number; // normalized screen height units
  minVisibility?: number;
  polygon?: ReadonlyArray<{ x: number; y: number }>;
  segment?: readonly [{ x: number; y: number }, { x: number; y: number }];
  label?: string;
}

export interface CombatHudCallbacks {
  onFireStart: () => void;
  onFireEnd: () => void;
  onReload: () => void;
  onSonar: () => void;
  onSwapWeapon: () => void;
  onAdsChange: (active: boolean) => void;
  onPauseResume?: () => void;
  onToggleMute: () => boolean;
  onCalibrateGyro: () => void;
  onExitToLobby: () => void;
  onArEdgePresetChange?: (preset: ArEdgePreset) => void;
  onDebugHitboxesChange?: (enabled: boolean) => void;
}

interface KillFeedEntry {
  el: HTMLDivElement;
  expiresAt: number;
}

export class CombatHud {
  public readonly el: HTMLDivElement;
  private readonly callbacks: CombatHudCallbacks;

  // Juice / Debug layers
  private lowHpVignetteEl!: HTMLElement;
  private debugHitboxSvg!: SVGSVGElement;
  private safeFrameEl!: HTMLElement;
  private centerStageEl!: HTMLElement;

  // Killstreak banner
  private killstreakBannerEl!: HTMLElement;
  private killstreakLabelEl!: HTMLElement;
  private killstreakSubEl!: HTMLElement;
  private killstreakTimer: number | null = null;

  // Top-left
  private pauseBtn!: HTMLButtonElement;
  private timerEl!: HTMLElement;
  private ammoValueEl!: HTMLElement;
  private ammoWeaponEl!: HTMLElement;
  private reloadRingProgress!: SVGCircleElement;
  private reloadRingWrap!: HTMLElement;

  // Left vitals
  private hpFillEl!: HTMLElement;
  private shieldFillEl!: HTMLElement;
  private hpNumEl!: HTMLElement;
  private shieldNumEl!: HTMLElement;
  private spawnShieldBadge!: HTMLElement;

  // Top-center scoreboard
  private scoreboardEl!: HTMLElement;

  // Top-right view warning + killfeed
  private viewWarningEl!: HTMLElement;
  private viewWarningArrowEl!: HTMLElement;
  private killfeedEl!: HTMLElement;
  private killfeedEntries: KillFeedEntry[] = [];

  // Center reticle, hitmarkers, damage numbers, brackets
  private crosshairEl!: HTMLElement;
  private chargeRingEl!: SVGSVGElement;
  private chargeCircleEl!: SVGCircleElement;
  private hitmarkerEl!: HTMLElement;
  private floatingLayerEl!: HTMLElement;
  private bracketsLayerEl!: HTMLElement;
  private damageDirEl!: HTMLElement;

  // Right heat/sonar + touch controls
  private energyFillEl!: HTMLElement;
  private energyLabelEl!: HTMLElement;
  private fireBtn!: HTMLButtonElement;
  private sonarBtn!: HTMLButtonElement;
  private sonarCooldownEl!: HTMLElement;
  private swapBtn!: HTMLButtonElement;
  private reloadBtn!: HTMLButtonElement;
  private adsBtn!: HTMLButtonElement;

  // Overlays & Pause quick AR settings
  private countdownOverlay!: HTMLElement;
  private countdownNumEl!: HTMLElement;
  private respawnOverlay!: HTMLElement;
  private respawnByEl!: HTMLElement;
  private respawnTimerEl!: HTMLElement;
  private respawnBarEl!: HTMLElement;
  private pauseModal!: HTMLElement;
  private muteBtn!: HTMLButtonElement;
  private arEdgePresetBtns: Record<ArEdgePreset, HTMLButtonElement> = {} as Record<
    ArEdgePreset,
    HTMLButtonElement
  >;
  private debugHitboxesOffBtn!: HTMLButtonElement;
  private debugHitboxesOnBtn!: HTMLButtonElement;
  private portraitOverlay!: HTMLElement;

  private activeWeapon: WeaponId = 'gepard';
  private isAds = false;
  private arEdgePreset: ArEdgePreset = 'auto';
  private debugHitboxesEnabled = false;
  private lowHealthActive = false;
  private firePointerId: number | null = null;
  private hitmarkerTimer: number | null = null;
  private damageDirTimer: number | null = null;
  private crosshairBloomTimer: number | null = null;
  private portraitDismissed = false;
  private wakeLockSentinel: { release: () => Promise<void> } | null = null;
  private active = false;

  // Screen-shake state
  private shakeIntensity = 0;
  private shakeRaf: number | null = null;
  private lastShakeMs = 0;

  constructor(parent: HTMLElement, callbacks: CombatHudCallbacks) {
    this.callbacks = callbacks;
    this.el = document.createElement('div');
    this.el.className = 'screen combat-hud hidden';
    this.buildDom();
    parent.appendChild(this.el);

    document.addEventListener('visibilitychange', this.onVisibilityChange);
    window.addEventListener('resize', this.checkOrientation);
    window.addEventListener('orientationchange', this.checkOrientation);
  }

  private buildDom(): void {
    this.el.innerHTML = `
      <!-- Low-HP Crimson Edge Heartbeat Vignette -->
      <div class="hud-low-hp-vignette" data-ref="lowHpVignette" aria-hidden="true"></div>

      <!-- Live Debug Hitbox Skeleton Overlay (green exposed vs orange dashed cover-blocked) -->
      <svg
        class="hud-debug-hitboxes hidden"
        data-ref="debugHitboxSvg"
        viewBox="0 0 1000 1000"
        preserveAspectRatio="none"
        aria-hidden="true"
      ></svg>

      <!-- Live Pose / Drone Target Lock Brackets Layer -->
      <div class="hud-brackets-layer" data-ref="bracketsLayer"></div>

      <!-- Floating Damage Numbers & Tactical Callouts -->
      <div class="hud-floating-layer" data-ref="floatingLayer"></div>

      <!-- Center Crosshair, Charge Arc, Hitmarker & Directional Damage Ring -->
      <div class="hud-center-stage" data-ref="centerStage">
        <div class="damage-dir-arc" data-ref="damageDir"></div>
        <svg class="rail-charge-ring hidden" data-ref="chargeRing" viewBox="0 0 64 64">
          <circle class="charge-bg" cx="32" cy="32" r="26" />
          <circle class="charge-fg" data-ref="chargeCircle" cx="32" cy="32" r="26" />
        </svg>
        <div class="hud-crosshair" data-ref="crosshair"></div>
        <div class="hud-hitmarker" data-ref="hitmarker"></div>
      </div>

      <!-- Safe-Area HUD Frame -->
      <div class="hud-safe-frame" data-ref="safeFrame">
        <!-- Top-Left: Pause, Timer, Blue Ammo Counter + Reload Ring -->
        <div class="hud-top-left">
          <div class="hud-top-left-row">
            <button type="button" class="hud-icon-btn" data-ref="pauseBtn" aria-label="Pause">
              <span class="pause-bars"><i></i><i></i></span>
            </button>
            <div class="hud-timer" data-ref="timer">04:00</div>
          </div>

          <div class="hud-ammo-box">
            <div class="reload-ring-wrap hidden" data-ref="reloadRingWrap">
              <svg viewBox="0 0 40 40">
                <circle class="reload-track" cx="20" cy="20" r="16" />
                <circle class="reload-prog" data-ref="reloadRingProgress" cx="20" cy="20" r="16" />
              </svg>
            </div>
            <div class="ammo-readout">
              <span class="ammo-value" data-ref="ammoValue">26</span>
              <span class="ammo-weapon" data-ref="ammoWeapon">GEPARD</span>
            </div>
          </div>
        </div>

        <!-- Top-Center: Compact FFA / TDM / Solo Scoreboard Pill + Killstreak Banner -->
        <div class="hud-top-center">
          <div class="scoreboard-pill" data-ref="scoreboard">SOLO AR • 0 / 10</div>
          <div class="killstreak-banner hidden" data-ref="killstreakBanner">
            <div class="killstreak-slash"></div>
            <div class="killstreak-label" data-ref="killstreakLabel">DOUBLE KILL</div>
            <div class="killstreak-sub" data-ref="killstreakSub"></div>
          </div>
        </div>

        <!-- Top-Right: KEEP THE PLAYER IN VIEW Alert + Killfeed -->
        <div class="hud-top-right">
          <div class="view-warning-badge hidden" data-ref="viewWarning">
            <span class="vw-arrow" data-ref="viewWarningArrow">◀</span>
            <span class="vw-text">KEEP THE PLAYER IN VIEW</span>
          </div>
          <div class="killfeed-stack" data-ref="killfeed"></div>
        </div>

        <!-- Left Edge: Vertical White HP + Cyan Shield Bar -->
        <div class="hud-left-vitals">
          <div class="spawn-shield-pill hidden" data-ref="spawnShieldBadge">SPAWN SHIELD</div>
          <div class="vitals-bars">
            <div class="vital-col">
              <div class="vital-track shield-track">
                <div class="vital-fill shield-fill" data-ref="shieldFill" style="height:100%"></div>
              </div>
              <span class="vital-num shield-num" data-ref="shieldNum">50</span>
            </div>
            <div class="vital-col">
              <div class="vital-track hp-track">
                <div class="vital-fill hp-fill" data-ref="hpFill" style="height:100%"></div>
              </div>
              <span class="vital-num hp-num" data-ref="hpNum">100</span>
            </div>
          </div>
        </div>

        <!-- Left Thumb Touch Controls: RELOAD + ADS -->
        <div class="hud-bottom-left-controls">
          <button type="button" class="touch-btn touch-btn-sm" data-ref="adsBtn">ADS</button>
          <button type="button" class="touch-btn touch-btn-md" data-ref="reloadBtn">RLD</button>
        </div>

        <!-- Right Edge: Vertical Heat / Sonar Energy Meter -->
        <div class="hud-right-meter">
          <div class="energy-track">
            <div class="energy-fill" data-ref="energyFill" style="height:100%"></div>
          </div>
          <span class="energy-label" data-ref="energyLabel">SNR</span>
        </div>

        <!-- Right Thumb Multi-Touch Action Cluster -->
        <div class="hud-bottom-right-controls">
          <div class="right-secondary-arc">
            <button type="button" class="touch-btn touch-btn-sm" data-ref="swapBtn">GEP</button>
            <button type="button" class="touch-btn touch-btn-md touch-sonar" data-ref="sonarBtn">
              <span>SONAR</span>
              <em class="sonar-cd" data-ref="sonarCd"></em>
            </button>
          </div>
          <button type="button" class="touch-btn touch-fire" data-ref="fireBtn">FIRE</button>
        </div>

        <!-- Desktop Controls Hint Strip -->
        <div class="desktop-hint-bar">
          DRAG AIM • CLICK / SPACE FIRE • R RELOAD • Q SONAR • 1-3 WEAPONS • RIGHT-CLICK ADS
        </div>
      </div>

      <!-- Pre-Match Countdown Overlay -->
      <div class="hud-countdown-overlay hidden" data-ref="countdownOverlay">
        <div class="countdown-label">LOCKING AR SENSORS</div>
        <div class="countdown-number" data-ref="countdownNum">3</div>
      </div>

      <!-- Eliminated / Respawn Overlay -->
      <div class="hud-respawn-overlay hidden" data-ref="respawnOverlay">
        <div class="respawn-card">
          <div class="respawn-title">ELIMINATED</div>
          <div class="respawn-by" data-ref="respawnBy">TAGGED BY ENEMY</div>
          <div class="respawn-countdown" data-ref="respawnTimer">5.0s</div>
          <div class="respawn-bar-track"><span data-ref="respawnBar"></span></div>
          <div class="respawn-sub">2.5s SPAWN SHIELD ENGAGES ON RESPAWN</div>
        </div>
      </div>

      <!-- Pause Modal with Quick AR Controls -->
      <div class="hud-pause-modal hidden" data-ref="pauseModal">
        <div class="pause-card glass-card">
          <h2>ARENA PAUSED</h2>

          <div class="pause-ar-controls">
            <div class="pause-setting-row">
              <span class="micro-label">AR EDGE GLOW</span>
              <div class="seg-group pause-seg-group">
                <button type="button" class="seg-btn" data-ar-preset="low">LOW</button>
                <button type="button" class="seg-btn active" data-ar-preset="auto">AUTO</button>
                <button type="button" class="seg-btn" data-ar-preset="high">HIGH</button>
              </div>
            </div>

            <div class="pause-setting-row">
              <span class="micro-label">DEBUG HITBOXES</span>
              <div class="seg-group pause-seg-group">
                <button type="button" class="seg-btn active" data-ref="debugHitboxesOff">OFF</button>
                <button type="button" class="seg-btn" data-ref="debugHitboxesOn">ON</button>
              </div>
            </div>
          </div>

          <div class="pause-actions">
            <button type="button" class="btn btn-hero-cyan" data-action="resume">RESUME COMBAT</button>
            <div class="pause-secondary-grid">
              <button type="button" class="btn btn-outline" data-ref="muteBtn">AUDIO: ON</button>
              <button type="button" class="btn btn-outline" data-action="calibrate">RE-CENTER GYRO</button>
            </div>
            <button type="button" class="btn btn-ghost" data-action="exit">EXIT TO LOBBY</button>
          </div>
        </div>
      </div>

      <!-- Portrait Orientation Prompt -->
      <div class="portrait-prompt hidden" data-ref="portraitOverlay">
        <div class="portrait-card">
          <div class="rotate-icon">📱↻</div>
          <h2>ROTATE PHONE TO LANDSCAPE</h2>
          <p>AR Laser Tag is designed for two-thumb horizontal combat.</p>
          <button type="button" class="btn btn-outline" data-action="dismissPortrait">CONTINUE ANYWAY</button>
        </div>
      </div>
    `;

    const q = <T extends HTMLElement>(sel: string) => this.el.querySelector<T>(sel)!;
    const qs = <T extends SVGElement>(sel: string) => this.el.querySelector<T>(sel)!;

    this.lowHpVignetteEl = q('[data-ref="lowHpVignette"]');
    this.debugHitboxSvg = qs<SVGSVGElement>('[data-ref="debugHitboxSvg"]');
    this.safeFrameEl = q('[data-ref="safeFrame"]');
    this.centerStageEl = q('[data-ref="centerStage"]');

    this.killstreakBannerEl = q('[data-ref="killstreakBanner"]');
    this.killstreakLabelEl = q('[data-ref="killstreakLabel"]');
    this.killstreakSubEl = q('[data-ref="killstreakSub"]');

    this.pauseBtn = q<HTMLButtonElement>('[data-ref="pauseBtn"]');
    this.timerEl = q('[data-ref="timer"]');
    this.ammoValueEl = q('[data-ref="ammoValue"]');
    this.ammoWeaponEl = q('[data-ref="ammoWeapon"]');
    this.reloadRingWrap = q('[data-ref="reloadRingWrap"]');
    this.reloadRingProgress = qs<SVGCircleElement>('[data-ref="reloadRingProgress"]');

    this.hpFillEl = q('[data-ref="hpFill"]');
    this.shieldFillEl = q('[data-ref="shieldFill"]');
    this.hpNumEl = q('[data-ref="hpNum"]');
    this.shieldNumEl = q('[data-ref="shieldNum"]');
    this.spawnShieldBadge = q('[data-ref="spawnShieldBadge"]');

    this.scoreboardEl = q('[data-ref="scoreboard"]');
    this.viewWarningEl = q('[data-ref="viewWarning"]');
    this.viewWarningArrowEl = q('[data-ref="viewWarningArrow"]');
    this.killfeedEl = q('[data-ref="killfeed"]');

    this.crosshairEl = q('[data-ref="crosshair"]');
    this.chargeRingEl = qs<SVGSVGElement>('[data-ref="chargeRing"]');
    this.chargeCircleEl = qs<SVGCircleElement>('[data-ref="chargeCircle"]');
    this.hitmarkerEl = q('[data-ref="hitmarker"]');
    this.floatingLayerEl = q('[data-ref="floatingLayer"]');
    this.bracketsLayerEl = q('[data-ref="bracketsLayer"]');
    this.damageDirEl = q('[data-ref="damageDir"]');

    this.energyFillEl = q('[data-ref="energyFill"]');
    this.energyLabelEl = q('[data-ref="energyLabel"]');
    this.fireBtn = q<HTMLButtonElement>('[data-ref="fireBtn"]');
    this.sonarBtn = q<HTMLButtonElement>('[data-ref="sonarBtn"]');
    this.sonarCooldownEl = q('[data-ref="sonarCd"]');
    this.swapBtn = q<HTMLButtonElement>('[data-ref="swapBtn"]');
    this.reloadBtn = q<HTMLButtonElement>('[data-ref="reloadBtn"]');
    this.adsBtn = q<HTMLButtonElement>('[data-ref="adsBtn"]');

    this.countdownOverlay = q('[data-ref="countdownOverlay"]');
    this.countdownNumEl = q('[data-ref="countdownNum"]');
    this.respawnOverlay = q('[data-ref="respawnOverlay"]');
    this.respawnByEl = q('[data-ref="respawnBy"]');
    this.respawnTimerEl = q('[data-ref="respawnTimer"]');
    this.respawnBarEl = q('[data-ref="respawnBar"]');
    this.pauseModal = q('[data-ref="pauseModal"]');
    this.muteBtn = q<HTMLButtonElement>('[data-ref="muteBtn"]');
    this.arEdgePresetBtns = {
      low: q<HTMLButtonElement>('[data-ar-preset="low"]'),
      auto: q<HTMLButtonElement>('[data-ar-preset="auto"]'),
      high: q<HTMLButtonElement>('[data-ar-preset="high"]'),
    };
    this.debugHitboxesOffBtn = q<HTMLButtonElement>('[data-ref="debugHitboxesOff"]');
    this.debugHitboxesOnBtn = q<HTMLButtonElement>('[data-ref="debugHitboxesOn"]');
    this.portraitOverlay = q('[data-ref="portraitOverlay"]');

    this.bindTouchControls();
    this.setWeapon('gepard');
  }

  private bindTouchControls(): void {
    // Multi-touch FIRE button using PointerCapture (zero conflict with other thumbs!)
    this.fireBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.firePointerId !== null) return;
      this.firePointerId = e.pointerId;
      try {
        this.fireBtn.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic events
      }
      this.fireBtn.classList.add('pressed');
      this.callbacks.onFireStart();
    });

    const endFire = (e: PointerEvent) => {
      if (this.firePointerId !== e.pointerId) return;
      e.preventDefault();
      e.stopPropagation();
      this.firePointerId = null;
      this.fireBtn.classList.remove('pressed');
      this.callbacks.onFireEnd();
    };

    this.fireBtn.addEventListener('pointerup', endFire);
    this.fireBtn.addEventListener('pointercancel', endFire);
    this.fireBtn.addEventListener('lostpointercapture', endFire);

    // SONAR PULSE
    this.sonarBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.sonarBtn.classList.add('pressed');
      this.callbacks.onSonar();
      window.setTimeout(() => this.sonarBtn.classList.remove('pressed'), 140);
    });

    // SWAP WEAPON
    this.swapBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.swapBtn.classList.add('pressed');
      this.callbacks.onSwapWeapon();
      window.setTimeout(() => this.swapBtn.classList.remove('pressed'), 140);
    });

    // RELOAD
    this.reloadBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.reloadBtn.classList.add('pressed');
      this.callbacks.onReload();
      window.setTimeout(() => this.reloadBtn.classList.remove('pressed'), 140);
    });

    // ADS Toggle (tap on touch works much cleaner than dual-hold on mobile)
    this.adsBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.setAdsState(!this.isAds);
      this.callbacks.onAdsChange(this.isAds);
    });

    // Pause Menu
    this.pauseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setPauseOpen(true);
    });

    this.pauseModal.querySelector('[data-action="resume"]')?.addEventListener('click', () => {
      this.setPauseOpen(false);
      this.callbacks.onPauseResume?.();
    });

    this.muteBtn.addEventListener('click', () => {
      const muted = this.callbacks.onToggleMute();
      this.muteBtn.textContent = muted ? 'AUDIO: MUTED' : 'AUDIO: ON';
    });

    // AR Edge Glow Preset controls (LOW / AUTO / HIGH)
    (['low', 'auto', 'high'] as const).forEach((preset) => {
      this.arEdgePresetBtns[preset].addEventListener('click', () => {
        if (this.arEdgePreset === preset) return;
        this.setArEdgePreset(preset);
        this.callbacks.onArEdgePresetChange?.(preset);
      });
    });

    // Debug Hitboxes controls (OFF / ON)
    this.debugHitboxesOffBtn.addEventListener('click', () => {
      if (!this.debugHitboxesEnabled) return;
      this.setDebugHitboxesEnabled(false);
      this.callbacks.onDebugHitboxesChange?.(false);
    });

    this.debugHitboxesOnBtn.addEventListener('click', () => {
      if (this.debugHitboxesEnabled) return;
      this.setDebugHitboxesEnabled(true);
      this.callbacks.onDebugHitboxesChange?.(true);
    });

    this.pauseModal.querySelector('[data-action="calibrate"]')?.addEventListener('click', () => {
      this.callbacks.onCalibrateGyro();
      this.setPauseOpen(false);
    });

    this.pauseModal.querySelector('[data-action="exit"]')?.addEventListener('click', () => {
      this.setPauseOpen(false);
      this.callbacks.onExitToLobby();
    });

    this.portraitOverlay.querySelector('[data-action="dismissPortrait"]')?.addEventListener('click', () => {
      this.portraitDismissed = true;
      this.portraitOverlay.classList.add('hidden');
    });
  }

  public setPauseOpen(open: boolean): void {
    this.pauseModal.classList.toggle('hidden', !open);
  }

  public setArEdgePreset(preset: ArEdgePreset): void {
    this.arEdgePreset = preset;
    (['low', 'auto', 'high'] as const).forEach((mode) => {
      this.arEdgePresetBtns[mode].classList.toggle('active', mode === preset);
    });
  }

  public setDebugHitboxesEnabled(enabled: boolean): void {
    this.debugHitboxesEnabled = enabled;
    this.debugHitboxesOffBtn.classList.toggle('active', !enabled);
    this.debugHitboxesOnBtn.classList.toggle('active', enabled);
    this.debugHitboxSvg.classList.toggle('hidden', !enabled);
    if (!enabled && this.debugHitboxSvg.childElementCount > 0) {
      this.debugHitboxSvg.innerHTML = '';
    }
  }

  public isDebugHitboxesEnabled(): boolean {
    return this.debugHitboxesEnabled;
  }

  /**
   * Renders lightweight SVG debug hitbox circles/polygons/capsules over detected human
   * anatomical zones (`green` = exposed hittable, `orange dashed` = cover-blocked).
   */
  public updateDebugHitboxes(boxes: ReadonlyArray<HudDebugHitbox>, viewportAspect?: number): void {
    if (!this.debugHitboxesEnabled) {
      if (!this.debugHitboxSvg.classList.contains('hidden')) {
        this.debugHitboxSvg.classList.add('hidden');
      }
      return;
    }

    this.debugHitboxSvg.classList.remove('hidden');
    if (boxes.length === 0) {
      if (this.debugHitboxSvg.childElementCount > 0) {
        this.debugHitboxSvg.innerHTML = '';
      }
      return;
    }

    const aspect =
      viewportAspect && Number.isFinite(viewportAspect) && viewportAspect > 0
        ? viewportAspect
        : Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight);

    const parts: string[] = [];

    for (const box of boxes) {
      const isExposed = box.visible && !box.blockedByCover;
      const cls = isExposed ? 'dbg-exposed' : 'dbg-blocked';
      const cx = Math.max(-100, Math.min(1100, box.centerX * 1000));
      const cy = Math.max(-100, Math.min(1100, box.centerY * 1000));

      if (box.polygon && box.polygon.length >= 3) {
        const pts = box.polygon
          .map((p) => `${(p.x * 1000).toFixed(1)},${(p.y * 1000).toFixed(1)}`)
          .join(' ');
        parts.push(`<polygon class="dbg-shape ${cls}" points="${pts}" />`);
      } else if (box.segment) {
        const [a, b] = box.segment;
        const sw = Math.max(4, Math.min(40, box.radius * 1200));
        parts.push(
          `<line class="dbg-limb ${cls}" x1="${(a.x * 1000).toFixed(1)}" y1="${(a.y * 1000).toFixed(1)}" x2="${(b.x * 1000).toFixed(1)}" y2="${(b.y * 1000).toFixed(1)}" stroke-width="${sw.toFixed(1)}" />`
        );
      } else {
        const ry = Math.max(8, Math.min(240, box.radius * 1000));
        const rx = Math.max(6, Math.min(240, ry / aspect));
        parts.push(
          `<ellipse class="dbg-shape ${cls}" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" />`
        );
      }

      // Label head & torso (and cover-blocked zones) cleanly without cluttering every limb
      if (box.zone !== 'limb' || box.blockedByCover) {
        const tag = box.label
          ? this.escapeHtml(box.label)
          : box.blockedByCover
            ? 'COVER'
            : box.zone.toUpperCase();
        const visTxt =
          typeof box.minVisibility === 'number' ? ` ${Math.round(box.minVisibility * 100)}%` : '';
        parts.push(
          `<text class="dbg-label ${cls}" x="${cx.toFixed(1)}" y="${Math.max(18, cy - 6).toFixed(1)}" text-anchor="middle">${tag}${visTxt}</text>`
        );
      }
    }

    this.debugHitboxSvg.innerHTML = parts.join('');
  }

  /**
   * Displays a crisp upper-center animated electric-cyan/gold Killstreak callout
   * (`DOUBLE KILL`, `TRIPLE KILL`, `MEGA KILL`, `UNSTOPPABLE`, `HEADSHOT STREAK`).
   */
  public showKillstreak(label: string, sublabel = ''): void {
    const upper = label.toUpperCase();
    const isGold =
      upper.includes('HEADSHOT') ||
      upper.includes('UNSTOPPABLE') ||
      upper.includes('MEGA') ||
      upper.includes('GODLIKE');

    this.killstreakLabelEl.textContent = upper;
    this.killstreakSubEl.textContent = sublabel.toUpperCase();
    this.killstreakSubEl.classList.toggle('hidden', !sublabel);

    this.killstreakBannerEl.classList.remove('hidden', 'ks-gold', 'ks-animate');
    if (isGold) {
      this.killstreakBannerEl.classList.add('ks-gold');
    }
    // Force reflow so rapid consecutive streaks re-trigger the crisp spring pop animation
    void this.killstreakBannerEl.offsetWidth;
    this.killstreakBannerEl.classList.add('ks-animate');

    if (this.killstreakTimer !== null) window.clearTimeout(this.killstreakTimer);
    this.killstreakTimer = window.setTimeout(() => {
      this.killstreakBannerEl.classList.add('hidden');
      this.killstreakBannerEl.classList.remove('ks-animate');
    }, 1950);
  }

  /**
   * Toggles the pulsing crimson edge heartbeat vignette when HP <= 30.
   */
  public setLowHealth(active: boolean): void {
    if (this.lowHealthActive === active) return;
    this.lowHealthActive = active;
    this.lowHpVignetteEl.classList.toggle('active', active);
  }

  /**
   * Applies crisp damped HUD micro-shake recoil punch (`intensity01` in 0..1)
   * on RAIL-X discharge, Shield Break, kill hit, or heavy incoming damage.
   */
  public triggerScreenShake(intensity01: number): void {
    const clamped = Math.max(0, Math.min(1, intensity01));
    if (clamped <= 0.01) return;
    this.shakeIntensity = Math.min(1, Math.max(this.shakeIntensity, clamped));
    if (this.shakeRaf === null) {
      this.lastShakeMs = performance.now();
      this.shakeRaf = requestAnimationFrame(this.stepScreenShake);
    }
  }

  private readonly stepScreenShake = (nowMs: number) => {
    const dt = Math.min(Math.max((nowMs - this.lastShakeMs) / 1000, 0.001), 0.05);
    this.lastShakeMs = nowMs;

    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 4.8);
    if (this.shakeIntensity <= 0.008 || !this.active) {
      this.shakeIntensity = 0;
      this.safeFrameEl.style.transform = '';
      this.centerStageEl.style.transform = '';
      this.shakeRaf = null;
      return;
    }

    const mag = this.shakeIntensity * this.shakeIntensity;
    const tx = (Math.random() - 0.5) * 18 * mag;
    const ty = (Math.random() - 0.5) * 14 * mag;
    const rot = (Math.random() - 0.5) * 1.4 * mag;

    this.safeFrameEl.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) rotate(${rot.toFixed(2)}deg)`;
    this.centerStageEl.style.transform = `translate3d(${(tx * 0.65).toFixed(2)}px, ${(ty * 0.65).toFixed(2)}px, 0)`;

    this.shakeRaf = requestAnimationFrame(this.stepScreenShake);
  };

  public setAdsState(active: boolean): void {
    this.isAds = active;
    this.adsBtn.classList.toggle('active', active);
    this.updateCrosshairSvg();
  }

  public setWeapon(weaponId: WeaponId): void {
    this.activeWeapon = weaponId;
    const spec = WEAPONS[weaponId];
    this.ammoWeaponEl.textContent = spec.name;
    this.swapBtn.textContent = weaponId === 'gepard' ? 'GEP' : weaponId === 'vortex' ? 'VTX' : 'RLX';
    this.updateCrosshairSvg();
  }

  private updateCrosshairSvg(): void {
    let svgPath = WEAPONS[this.activeWeapon].crosshairSvg;
    if (this.activeWeapon === 'railx' && this.isAds) {
      svgPath = '/assets/ui/crosshairs/svg/railx-scope-ads.svg';
    }
    this.crosshairEl.style.setProperty('--reticle-url', `url("${svgPath}")`);
    this.crosshairEl.classList.toggle('is-ads', this.isAds);
  }

  public setCrosshairLock(state: 'neutral' | 'enemy' | 'teammate'): void {
    this.crosshairEl.classList.toggle('lock-enemy', state === 'enemy');
    this.crosshairEl.classList.toggle('lock-team', state === 'teammate');
  }

  public pulseCrosshairRecoil(): void {
    this.crosshairEl.classList.add('firing');
    if (this.crosshairBloomTimer !== null) window.clearTimeout(this.crosshairBloomTimer);
    this.crosshairBloomTimer = window.setTimeout(() => {
      this.crosshairEl.classList.remove('firing');
    }, 95);
  }

  public setRailCharge(progress01: number): void {
    if (progress01 <= 0.02) {
      this.chargeRingEl.classList.add('hidden');
      return;
    }
    this.chargeRingEl.classList.remove('hidden');
    const circumference = 2 * Math.PI * 26;
    this.chargeCircleEl.style.strokeDasharray = `${circumference}`;
    this.chargeCircleEl.style.strokeDashoffset = `${circumference * (1 - Math.min(1, progress01))}`;
  }

  public updateVitals(hp: number, shield: number, maxHp = MAX_HP, maxShield = MAX_SHIELD, spawnShieldActive = false): void {
    const hpPct = Math.max(0, Math.min(100, (hp / Math.max(1, maxHp)) * 100));
    const shPct = Math.max(0, Math.min(100, (shield / Math.max(1, maxShield)) * 100));

    this.hpFillEl.style.height = `${hpPct}%`;
    this.shieldFillEl.style.height = `${shPct}%`;
    this.hpNumEl.textContent = String(Math.ceil(hp));
    this.shieldNumEl.textContent = String(Math.ceil(shield));

    this.hpFillEl.classList.toggle('low-hp', hpPct <= 30);
    this.spawnShieldBadge.classList.toggle('hidden', !spawnShieldActive);
  }

  public updateAmmo(
    weaponId: WeaponId,
    ammo: number,
    overheated: boolean,
    isReloading: boolean,
    reloadProgress01: number
  ): void {
    const spec = WEAPONS[weaponId];
    if (spec.fireMode === 'overheat') {
      this.ammoValueEl.textContent = overheated ? 'OVERHEAT' : '∞';
      this.ammoValueEl.classList.toggle('is-overheat', overheated);
      this.ammoValueEl.classList.remove('is-low');
    } else {
      this.ammoValueEl.textContent = String(Math.max(0, ammo));
      this.ammoValueEl.classList.remove('is-overheat');
      this.ammoValueEl.classList.toggle('is-low', ammo <= Math.ceil(spec.magSize * 0.25));
    }

    if (isReloading) {
      this.reloadRingWrap.classList.remove('hidden');
      const circ = 2 * Math.PI * 16;
      this.reloadRingProgress.style.strokeDasharray = `${circ}`;
      this.reloadRingProgress.style.strokeDashoffset = `${circ * (1 - Math.max(0, Math.min(1, reloadProgress01)))}`;
    } else {
      this.reloadRingWrap.classList.add('hidden');
    }
  }

  public updateEnergyAndSonar(
    weaponId: WeaponId,
    heat01: number,
    overheated: boolean,
    sonarReadyRatio: number,
    sonarRemainingSec: number
  ): void {
    if (weaponId === 'vortex') {
      this.energyLabelEl.textContent = 'HEAT';
      this.energyFillEl.style.height = `${Math.round(Math.max(0, Math.min(1, heat01)) * 100)}%`;
      this.energyFillEl.classList.toggle('is-hot', heat01 > 0.7 || overheated);
    } else {
      this.energyLabelEl.textContent = 'SNR';
      this.energyFillEl.style.height = `${Math.round(Math.max(0, Math.min(1, sonarReadyRatio)) * 100)}%`;
      this.energyFillEl.classList.remove('is-hot');
    }

    const ready = sonarRemainingSec <= 0.05;
    this.sonarBtn.classList.toggle('on-cooldown', !ready);
    this.sonarCooldownEl.textContent = ready ? '' : `${Math.ceil(sonarRemainingSec)}s`;
  }

  public updateTimer(seconds: number): void {
    const s = Math.max(0, Math.floor(seconds));
    const mins = Math.floor(s / 60);
    const secs = s % 60;
    this.timerEl.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    this.timerEl.classList.toggle('timer-urgent', s > 0 && s <= 30);
  }

  public updateScoreboard(opts: {
    solo?: boolean;
    mode: GameMode;
    killLimit: number;
    myKills: number;
    alphaScore?: number;
    omegaScore?: number;
    leaderName?: string;
    leaderKills?: number;
  }): void {
    if (opts.solo) {
      this.scoreboardEl.innerHTML = `<span class="sb-tag">SOLO AR</span> <span class="sb-num">${opts.myKills} / ${opts.killLimit}</span> <span class="sb-tag">KILLS</span>`;
      return;
    }

    if (opts.mode === 'tdm') {
      this.scoreboardEl.innerHTML = `
        <span class="sb-alpha">ALPHA <strong>${opts.alphaScore ?? 0}</strong></span>
        <span class="sb-vs">/ ${opts.killLimit} /</span>
        <span class="sb-omega"><strong>${opts.omegaScore ?? 0}</strong> OMEGA</span>
      `;
    } else {
      const leader = opts.leaderName ? this.escapeHtml(opts.leaderName) : 'YOU';
      this.scoreboardEl.innerHTML = `
        <span class="sb-tag">FFA</span>
        <span class="sb-leader">★ ${leader} <strong>${opts.leaderKills ?? opts.myKills}</strong></span>
        <span class="sb-vs">•</span>
        <span class="sb-me">YOU <strong>${opts.myKills}/${opts.killLimit}</strong></span>
      `;
    }
  }

  public updateViewWarning(show: boolean, direction: 'left' | 'right' | 'top' | 'bottom' | 'behind' | null = null): void {
    this.viewWarningEl.classList.toggle('hidden', !show);
    if (!show) return;
    if (direction === 'right') {
      this.viewWarningArrowEl.textContent = '▶';
    } else if (direction === 'left') {
      this.viewWarningArrowEl.textContent = '◀';
    } else if (direction === 'top') {
      this.viewWarningArrowEl.textContent = '▲';
    } else if (direction === 'bottom') {
      this.viewWarningArrowEl.textContent = '▼';
    } else {
      this.viewWarningArrowEl.textContent = '⚠';
    }
  }

  public showHitmarker(kind: 'body' | 'crit' | 'kill'): void {
    const svg =
      kind === 'kill'
        ? '/assets/ui/crosshairs/svg/hitmarker-kill.svg'
        : kind === 'crit'
          ? '/assets/ui/crosshairs/svg/hitmarker-crit.svg'
          : '/assets/ui/crosshairs/svg/hitmarker-body.svg';

    this.hitmarkerEl.style.setProperty('--hm-url', `url("${svg}")`);
    this.hitmarkerEl.className = `hud-hitmarker visible hm-${kind}`;

    if (this.hitmarkerTimer !== null) window.clearTimeout(this.hitmarkerTimer);
    this.hitmarkerTimer = window.setTimeout(
      () => {
        this.hitmarkerEl.classList.remove('visible');
      },
      kind === 'kill' ? 260 : kind === 'crit' ? 200 : 140
    );
  }

  public spawnDamageNumber(
    damage: number,
    zone: HitZone,
    screenX01 = 0.5,
    screenY01 = 0.46,
    shieldHit = false
  ): void {
    const el = document.createElement('div');
    const isCrit = zone === 'head';
    el.className = `dmg-float${isCrit ? ' dmg-crit' : shieldHit ? ' dmg-shield' : ' dmg-body'}`;
    el.textContent = String(Math.round(damage));

    const jitterX = (Math.random() - 0.5) * 4.5;
    const jitterY = (Math.random() - 0.5) * 2.5;
    el.style.left = `${(screenX01 * 100 + jitterX).toFixed(2)}%`;
    el.style.top = `${(screenY01 * 100 + jitterY).toFixed(2)}%`;

    this.floatingLayerEl.appendChild(el);
    window.setTimeout(() => el.remove(), 820);
  }

  public spawnStatusBadge(
    label: 'COVER BLOCKED' | 'SPAWN SHIELD' | 'TEAMMATE' | 'SHIELD BREAK' | 'HEADSHOT!',
    screenX01 = 0.5,
    screenY01 = 0.42
  ): void {
    const el = document.createElement('div');
    const cls =
      label === 'TEAMMATE'
        ? 'badge-team'
        : label === 'SPAWN SHIELD'
          ? 'badge-shield'
          : label === 'HEADSHOT!'
            ? 'badge-crit'
            : 'badge-warn';
    el.className = `status-float ${cls}`;
    el.textContent = label;
    el.style.left = `${(screenX01 * 100).toFixed(1)}%`;
    el.style.top = `${(screenY01 * 100).toFixed(1)}%`;
    this.floatingLayerEl.appendChild(el);
    window.setTimeout(() => el.remove(), 950);
  }

  public showDamageDirection(directionDeg: number): void {
    this.damageDirEl.style.transform = `translate(-50%, -50%) rotate(${directionDeg.toFixed(1)}deg)`;
    this.damageDirEl.classList.add('visible');
    if (this.damageDirTimer !== null) window.clearTimeout(this.damageDirTimer);
    this.damageDirTimer = window.setTimeout(() => {
      this.damageDirEl.classList.remove('visible');
    }, 520);
  }

  public pushKillFeed(event: KillFeedEvent): void {
    const row = document.createElement('div');
    row.className = 'killfeed-item';
    const kClass = event.killerTeam === 'omega' ? 'kf-omega' : 'kf-alpha';
    const vClass = event.victimTeam === 'omega' ? 'kf-omega' : 'kf-alpha';
    const wName = WEAPONS[event.weaponId]?.name ?? event.weaponId;
    const hs = event.headshot ? '<span class="kf-hs">⌖</span>' : '';

    row.innerHTML = `
      <span class="kf-name ${kClass}">${this.escapeHtml(event.killerName)}</span>
      <span class="kf-weapon">[${wName}]${hs}</span>
      <span class="kf-name ${vClass}">${this.escapeHtml(event.victimName)}</span>
    `;

    this.killfeedEl.prepend(row);
    this.killfeedEntries.unshift({ el: row, expiresAt: performance.now() + 5200 });

    while (this.killfeedEntries.length > 4) {
      const oldest = this.killfeedEntries.pop();
      oldest?.el.remove();
    }
  }

  public tickKillFeed(nowMs: number): void {
    for (let i = this.killfeedEntries.length - 1; i >= 0; i--) {
      if (nowMs >= this.killfeedEntries[i].expiresAt) {
        this.killfeedEntries[i].el.remove();
        this.killfeedEntries.splice(i, 1);
      }
    }
  }

  public renderTargetBrackets(targets: HudTargetBox[]): void {
    if (targets.length === 0) {
      if (this.bracketsLayerEl.childElementCount > 0) {
        this.bracketsLayerEl.innerHTML = '';
      }
      return;
    }

    const html: string[] = [];
    for (const t of targets) {
      const left = Math.max(2, Math.min(98, (t.x - t.width * 0.5) * 100));
      const top = Math.max(2, Math.min(98, (t.y - t.height * 0.5) * 100));
      const w = Math.max(5, Math.min(48, t.width * 100));
      const h = Math.max(7, Math.min(68, t.height * 100));
      const cls = t.isTeammate ? 'bracket-team' : t.isTelegraphing ? 'bracket-telegraph' : 'bracket-enemy';

      const bars =
        typeof t.hpRatio === 'number'
          ? `<div class="tb-bars">
              ${typeof t.shieldRatio === 'number' && t.shieldRatio > 0 ? `<div class="tb-sh" style="width:${Math.round(t.shieldRatio * 100)}%"></div>` : ''}
              <div class="tb-hp" style="width:${Math.round(Math.max(0, t.hpRatio) * 100)}%"></div>
            </div>`
          : '';

      html.push(`
        <div class="target-bracket ${cls}" style="left:${left.toFixed(1)}%;top:${top.toFixed(1)}%;width:${w.toFixed(1)}%;height:${h.toFixed(1)}%">
          <span class="tb-corner tl"></span>
          <span class="tb-corner tr"></span>
          <span class="tb-corner bl"></span>
          <span class="tb-corner br"></span>
          <div class="tb-tag">${this.escapeHtml(t.label)}</div>
          ${bars}
        </div>
      `);
    }
    this.bracketsLayerEl.innerHTML = html.join('');
  }

  public updateCountdown(sec: number | null): void {
    if (sec === null || sec <= 0) {
      this.countdownOverlay.classList.add('hidden');
      return;
    }
    this.countdownOverlay.classList.remove('hidden');
    this.countdownNumEl.textContent = String(Math.ceil(sec));
  }

  public updateRespawnOverlay(alive: boolean, remainingMs: number, totalMs = 5000, killerName = ''): void {
    if (alive || remainingMs <= 0) {
      this.respawnOverlay.classList.add('hidden');
      return;
    }
    this.respawnOverlay.classList.remove('hidden');
    this.respawnByEl.textContent = killerName ? `TAGGED BY ${killerName.toUpperCase()}` : 'SYSTEM REBOOTING';
    this.respawnTimerEl.textContent = `${(remainingMs / 1000).toFixed(1)}s`;
    const pct = Math.max(0, Math.min(100, (1 - remainingMs / Math.max(1, totalMs)) * 100));
    this.respawnBarEl.style.width = `${pct.toFixed(1)}%`;
  }

  private readonly checkOrientation = () => {
    if (!this.active || this.portraitDismissed) {
      this.portraitOverlay.classList.add('hidden');
      return;
    }
    const isNarrowMobilePortrait = window.innerHeight > window.innerWidth && window.innerWidth < 680;
    this.portraitOverlay.classList.toggle('hidden', !isNarrowMobilePortrait);
  };

  private readonly onVisibilityChange = () => {
    if (document.visibilityState === 'visible' && this.active) {
      void this.acquireWakeLock();
    }
  };

  private async acquireWakeLock(): Promise<void> {
    try {
      const nav = navigator as unknown as {
        wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
      };
      if (nav.wakeLock && !this.wakeLockSentinel) {
        this.wakeLockSentinel = await nav.wakeLock.request('screen');
      }
    } catch {
      // Wake lock unsupported or denied
    }
  }

  private async releaseWakeLock(): Promise<void> {
    if (this.wakeLockSentinel) {
      try {
        await this.wakeLockSentinel.release();
      } catch {
        // ignore
      }
      this.wakeLockSentinel = null;
    }
  }

  public show(): void {
    this.active = true;
    this.el.classList.remove('hidden');
    this.setPauseOpen(false);
    this.checkOrientation();
    void this.acquireWakeLock();
  }

  public hide(): void {
    this.active = false;
    this.firePointerId = null;
    this.fireBtn.classList.remove('pressed');
    this.el.classList.add('hidden');
    this.portraitOverlay.classList.add('hidden');
    this.respawnOverlay.classList.add('hidden');
    this.countdownOverlay.classList.add('hidden');
    this.killstreakBannerEl.classList.add('hidden');
    this.setLowHealth(false);
    this.shakeIntensity = 0;
    if (this.shakeRaf !== null) {
      cancelAnimationFrame(this.shakeRaf);
      this.shakeRaf = null;
    }
    this.safeFrameEl.style.transform = '';
    this.centerStageEl.style.transform = '';
    this.bracketsLayerEl.innerHTML = '';
    this.debugHitboxSvg.innerHTML = '';
    void this.releaseWakeLock();
  }

  private escapeHtml(str: string): string {
    return str.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
  }

  public dispose(): void {
    this.hide();
    if (this.killstreakTimer !== null) window.clearTimeout(this.killstreakTimer);
    if (this.hitmarkerTimer !== null) window.clearTimeout(this.hitmarkerTimer);
    if (this.damageDirTimer !== null) window.clearTimeout(this.damageDirTimer);
    if (this.crosshairBloomTimer !== null) window.clearTimeout(this.crosshairBloomTimer);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    window.removeEventListener('resize', this.checkOrientation);
    window.removeEventListener('orientationchange', this.checkOrientation);
    this.el.remove();
  }
}
