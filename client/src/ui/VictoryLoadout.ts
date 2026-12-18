import {
  DEFAULT_SKIN_ID,
  DEFAULT_WEAPON_ID,
  SKIN_IDS,
  SKINS,
  WEAPON_IDS,
  WEAPONS,
  type PlayerStandingDTO,
  type SkinId,
  type WeaponId,
} from '@ar-laser-tag/shared';
import { WeaponPreviewStage } from '../game/WeaponViewmodel';

export interface VictorySummaryData {
  victory: boolean;
  titleText?: string;
  subtitleText?: string;
  kills: number;
  deaths: number;
  headshots: number;
  shotsFired: number;
  shotsHit: number;
  mvpName?: string;
  standings?: PlayerStandingDTO[];
  weaponId: WeaponId;
  skinId: SkinId;
}

export interface VictoryCallbacks {
  onPlayAgain: (weaponId: WeaponId, skinId: SkinId) => void;
  onBackToLobby: (weaponId: WeaponId, skinId: SkinId) => void;
  onLoadoutChange: (weaponId: WeaponId, skinId: SkinId) => void;
  onUiSound?: (kind: 'click' | 'confirm' | 'back') => void;
}

export class VictoryLoadout {
  public readonly el: HTMLDivElement;

  private readonly callbacks: VictoryCallbacks;
  private bannerStageEl!: HTMLElement;
  private bannerTitleEl!: HTMLElement;
  private bannerSubEl!: HTMLElement;
  private loadoutStageEl!: HTMLElement;
  private previewContainer!: HTMLDivElement;
  private showcaseWeaponEl!: HTMLElement;
  private showcaseSkinEl!: HTMLElement;
  private statsGridEl!: HTMLElement;
  private standingsWrapEl!: HTMLElement;
  private weaponPillsEl!: HTMLElement;
  private skinPillsEl!: HTMLElement;

  private previewStage: WeaponPreviewStage | null = null;
  private selectedWeapon: WeaponId = DEFAULT_WEAPON_ID;
  private selectedSkin: SkinId = DEFAULT_SKIN_ID;
  private revealTimer: number | null = null;

  constructor(parent: HTMLElement, callbacks: VictoryCallbacks) {
    this.callbacks = callbacks;
    this.el = document.createElement('div');
    this.el.className = 'screen victory-screen hidden';
    this.buildDom();
    parent.appendChild(this.el);

    try {
      this.previewStage = new WeaponPreviewStage(this.previewContainer);
    } catch {
      this.previewStage = null;
    }
  }

  private buildDom(): void {
    this.el.innerHTML = `
      <!-- Stage 1: Fullscreen Bold Italic VICTORY / DEFEAT Reveal Banner -->
      <div class="victory-banner-stage" data-ref="bannerStage">
        <div class="victory-slash-bg"></div>
        <div class="victory-banner-content">
          <div class="victory-title" data-ref="bannerTitle">VICTORY</div>
          <div class="victory-subtitle" data-ref="bannerSub">ARENA DOMINATED</div>
        </div>
      </div>

      <!-- Stage 2: Post-Match 3D Loadout Showcase & MVP Stats -->
      <div class="victory-loadout-stage hidden" data-ref="loadoutStage">
        <div class="victory-grid">
          <section class="victory-showcase-col">
            <div class="showcase-header">
              <span class="showcase-kicker">MATCH LOADOUT</span>
              <h2 class="showcase-weapon" data-ref="showcaseWeapon">GEPARD</h2>
              <div class="showcase-skin" data-ref="showcaseSkin">NIGHTWATCH</div>
            </div>

            <div class="victory-3d-canvas" data-ref="previewContainer"></div>

            <div class="victory-selectors">
              <div class="pill-row" data-ref="weaponPills"></div>
              <div class="pill-row" data-ref="skinPills"></div>
            </div>
          </section>

          <section class="victory-stats-col glass-card">
            <div class="card-section-title">COMBAT REPORT</div>
            <div class="victory-stats-grid" data-ref="statsGrid"></div>
            <div class="victory-standings" data-ref="standingsWrap"></div>

            <div class="victory-actions">
              <button type="button" class="btn btn-hero-green" data-action="playAgain">PLAY AGAIN</button>
              <button type="button" class="btn btn-ghost" data-action="lobby">BACK TO LOBBY</button>
            </div>
          </section>
        </div>
      </div>
    `;

    const q = <T extends HTMLElement>(sel: string) => this.el.querySelector<T>(sel)!;

    this.bannerStageEl = q('[data-ref="bannerStage"]');
    this.bannerTitleEl = q('[data-ref="bannerTitle"]');
    this.bannerSubEl = q('[data-ref="bannerSub"]');
    this.loadoutStageEl = q('[data-ref="loadoutStage"]');
    this.previewContainer = q('[data-ref="previewContainer"]');
    this.showcaseWeaponEl = q('[data-ref="showcaseWeapon"]');
    this.showcaseSkinEl = q('[data-ref="showcaseSkin"]');
    this.statsGridEl = q('[data-ref="statsGrid"]');
    this.standingsWrapEl = q('[data-ref="standingsWrap"]');
    this.weaponPillsEl = q('[data-ref="weaponPills"]');
    this.skinPillsEl = q('[data-ref="skinPills"]');

    // Tap anywhere on the reveal banner to advance early
    this.bannerStageEl.addEventListener('click', () => {
      this.transitionToLoadout();
    });

    q('[data-action="playAgain"]').addEventListener('click', () => {
      this.callbacks.onUiSound?.('confirm');
      this.callbacks.onPlayAgain(this.selectedWeapon, this.selectedSkin);
    });

    q('[data-action="lobby"]').addEventListener('click', () => {
      this.callbacks.onUiSound?.('back');
      this.callbacks.onBackToLobby(this.selectedWeapon, this.selectedSkin);
    });
  }

  public show(summary: VictorySummaryData): void {
    this.selectedWeapon = summary.weaponId || DEFAULT_WEAPON_ID;
    this.selectedSkin = summary.skinId || DEFAULT_SKIN_ID;

    this.el.classList.remove('hidden');
    this.el.classList.toggle('is-defeat', !summary.victory);
    this.bannerStageEl.classList.remove('hidden', 'fade-out');
    this.loadoutStageEl.classList.add('hidden');

    this.bannerTitleEl.textContent = summary.titleText ?? (summary.victory ? 'VICTORY' : 'DEFEAT');
    this.bannerSubEl.textContent =
      summary.subtitleText ?? (summary.mvpName ? `MVP: ${summary.mvpName.toUpperCase()}` : 'MATCH COMPLETE');

    const acc =
      summary.shotsFired > 0 ? Math.round((summary.shotsHit / summary.shotsFired) * 100) : 0;
    const kd = summary.deaths > 0 ? (summary.kills / summary.deaths).toFixed(2) : summary.kills.toFixed(1);

    this.statsGridEl.innerHTML = `
      <div class="vstat-box"><span>KILLS</span><strong>${summary.kills}</strong></div>
      <div class="vstat-box"><span>DEATHS</span><strong>${summary.deaths}</strong></div>
      <div class="vstat-box"><span>K/D RATIO</span><strong>${kd}</strong></div>
      <div class="vstat-box"><span>ACCURACY</span><strong>${acc}%</strong></div>
      <div class="vstat-box"><span>HEADSHOTS</span><strong>${summary.headshots}</strong></div>
      <div class="vstat-box"><span>MVP</span><strong>${this.escapeHtml(summary.mvpName || 'YOU')}</strong></div>
    `;

    if (summary.standings && summary.standings.length > 0) {
      const rows = summary.standings
        .slice(0, 6)
        .map((p, idx) => {
          const teamCls = p.team === 'omega' ? 'kf-omega' : 'kf-alpha';
          const badge = idx === 0 ? '★ ' : `${idx + 1}. `;
          return `
            <div class="standing-row">
              <span class="st-name ${teamCls}">${badge}${this.escapeHtml(p.name)}</span>
              <span class="st-kd">${p.kills}K / ${p.deaths}D</span>
              <span class="st-acc">${Math.round(p.accuracy * 100)}%</span>
            </div>
          `;
        })
        .join('');
      this.standingsWrapEl.innerHTML = `<div class="micro-label">LEADERBOARD</div>${rows}`;
    } else {
      const grade = acc >= 55 && summary.deaths === 0 ? 'S+' : acc >= 40 ? 'A' : 'B';
      this.standingsWrapEl.innerHTML = `
        <div class="micro-label">SOLO AR PERFORMANCE</div>
        <div class="solo-grade-pill">TACTICAL RANK <strong>${grade}</strong> • ${summary.headshots} CRITS</div>
      `;
    }

    this.renderLoadoutSelectors();
    void this.previewStage?.setWeapon(this.selectedWeapon, this.selectedSkin);

    if (this.revealTimer !== null) window.clearTimeout(this.revealTimer);
    this.revealTimer = window.setTimeout(() => {
      this.transitionToLoadout();
    }, 1850);
  }

  private transitionToLoadout(): void {
    if (this.revealTimer !== null) {
      window.clearTimeout(this.revealTimer);
      this.revealTimer = null;
    }
    this.bannerStageEl.classList.add('fade-out');
    window.setTimeout(() => {
      this.bannerStageEl.classList.add('hidden');
      this.loadoutStageEl.classList.remove('hidden');
      this.previewStage?.start();
    }, 280);
  }

  private renderLoadoutSelectors(): void {
    const spec = WEAPONS[this.selectedWeapon];
    const skin = SKINS[this.selectedSkin];
    this.showcaseWeaponEl.textContent = spec.name;
    this.showcaseSkinEl.textContent = skin.name;
    this.showcaseSkinEl.style.color = skin.primaryHex;

    this.weaponPillsEl.innerHTML = '';
    for (const id of WEAPON_IDS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `pill-btn${id === this.selectedWeapon ? ' active' : ''}`;
      btn.textContent = WEAPONS[id].name;
      btn.addEventListener('click', () => {
        if (this.selectedWeapon === id) return;
        this.selectedWeapon = id;
        this.callbacks.onUiSound?.('click');
        this.renderLoadoutSelectors();
        void this.previewStage?.setWeapon(this.selectedWeapon, this.selectedSkin);
        this.callbacks.onLoadoutChange(this.selectedWeapon, this.selectedSkin);
      });
      this.weaponPillsEl.appendChild(btn);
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
        this.renderLoadoutSelectors();
        void this.previewStage?.setWeapon(this.selectedWeapon, this.selectedSkin);
        this.callbacks.onLoadoutChange(this.selectedWeapon, this.selectedSkin);
      });
      this.skinPillsEl.appendChild(btn);
    }
  }

  public hide(): void {
    if (this.revealTimer !== null) {
      window.clearTimeout(this.revealTimer);
      this.revealTimer = null;
    }
    this.el.classList.add('hidden');
    this.previewStage?.stop();
  }

  private escapeHtml(str: string): string {
    return str.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
  }

  public dispose(): void {
    this.hide();
    this.previewStage?.dispose();
    this.el.remove();
  }
}
