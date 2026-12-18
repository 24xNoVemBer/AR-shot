import type { HitZone, WeaponId } from '@ar-laser-tag/shared';

type UiSoundKind = 'click' | 'hover' | 'toggle' | 'confirm' | 'back' | 'error' | 'join';

export const AUDIO_PATHS: Record<string, string> = {
  // Weapons
  'gepard-fire-01': '/assets/audio/weapons/gepard-fire-01.mp3',
  'gepard-fire-02': '/assets/audio/weapons/gepard-fire-02.mp3',
  'gepard-fire-03': '/assets/audio/weapons/gepard-fire-03.mp3',
  'vortex-fire-01': '/assets/audio/weapons/vortex-fire-01.mp3',
  'vortex-fire-02': '/assets/audio/weapons/vortex-fire-02.mp3',
  'vortex-fire-03': '/assets/audio/weapons/vortex-fire-03.mp3',
  'railx-charge': '/assets/audio/weapons/railx-charge.mp3',
  'railx-fire-01': '/assets/audio/weapons/railx-fire-01.mp3',
  'railx-fire-02': '/assets/audio/weapons/railx-fire-02.mp3',
  'reload-mag-out': '/assets/audio/weapons/reload-mag-out.wav',
  'reload-mag-in': '/assets/audio/weapons/reload-mag-in.wav',
  'reload-chamber': '/assets/audio/weapons/reload-chamber.wav',
  'reload-scifi-cycle': '/assets/audio/weapons/reload-scifi-cycle.mp3',
  'dry-fire': '/assets/audio/weapons/dry-fire.mp3',
  'weapon-switch': '/assets/audio/weapons/weapon-switch.mp3',

  // Feedback
  'hitmarker-01': '/assets/audio/feedback/hitmarker-01.mp3',
  'hitmarker-02': '/assets/audio/feedback/hitmarker-02.mp3',
  'crit-headshot-01': '/assets/audio/feedback/crit-headshot-01.mp3',
  'crit-headshot-02': '/assets/audio/feedback/crit-headshot-02.mp3',
  'damage-taken-01': '/assets/audio/feedback/damage-taken-01.mp3',
  'damage-taken-02': '/assets/audio/feedback/damage-taken-02.mp3',
  'shield-hit': '/assets/audio/feedback/shield-hit.mp3',
  'shield-break': '/assets/audio/feedback/shield-break.mp3',
  'elimination-confirm': '/assets/audio/feedback/elimination-confirm.mp3',
  'drone-explode': '/assets/audio/feedback/drone-explode.mp3',
  'respawn-shield': '/assets/audio/feedback/respawn-shield.mp3',

  // UI & Match
  'ui-click': '/assets/audio/ui/ui-click.mp3',
  'ui-hover': '/assets/audio/ui/ui-hover.mp3',
  'ui-toggle': '/assets/audio/ui/ui-toggle.mp3',
  'ui-confirm': '/assets/audio/ui/ui-confirm.mp3',
  'ui-back': '/assets/audio/ui/ui-back.mp3',
  'ui-error': '/assets/audio/ui/ui-error.mp3',
  'lobby-join': '/assets/audio/ui/lobby-join.mp3',
  'countdown-tick': '/assets/audio/ui/countdown-tick.mp3',
  'countdown-go': '/assets/audio/ui/countdown-go.mp3',
  'victory-fanfare': '/assets/audio/ui/victory-fanfare.mp3',
  'victory-stinger': '/assets/audio/ui/victory-stinger-alt.mp3',
};

/**
 * ZzFX parameter presets (MIT KilledByAPixel/ZzFX) used automatically as a
 * zero-latency emergency fallback while universal .mp3/.wav clips warm up or if offline.
 */
type ZzfxParams = Array<number | undefined>;
const ZZFX_PRESETS: Record<string, ZzfxParams> = {
  'gepard-fire': [0.55, 0.05, 420, 0.01, 0.06, 0.12, 1, 1.4, -22, 0, 0, 0, 0, 0.25, 0, 0, 0, 0.72, 0.02],
  'vortex-fire': [0.45, 0.06, 680, 0.005, 0.035, 0.075, 2, 1.1, -35, 0, 0, 0, 0, 0.18, 0, 0, 0, 0.7, 0.01],
  'railx-fire': [0.85, 0.03, 210, 0.01, 0.14, 0.26, 3, 2.2, -9, 0, 0, 0, 0, 0.65, 0, 0.1, 0, 0.8, 0.04],
  'railx-charge': [0.35, 0, 180, 0.16, 0.18, 0.08, 0, 0.9, 14, 0, 0, 0, 0, 0, 0, 0, 0, 0.7, 0.05],
  'dry-fire': [0.4, 0.04, 1250, 0.004, 0.012, 0.025, 4, 0.6, 0, 0, 0, 0, 0, 0.8, 0, 0, 0, 0.5],
  'weapon-switch': [0.35, 0.02, 320, 0.01, 0.04, 0.07, 1, 1.2, 8, 0, 0, 0, 0, 0.2, 0, 0, 0, 0.6],
  'reload-cycle': [0.35, 0, 260, 0.03, 0.08, 0.12, 0, 1.4, 6, 0, 80, 0.05, 0, 0.1, 0, 0, 0, 0.65],
  'hitmarker': [0.48, 0.02, 1650, 0.002, 0.018, 0.035, 1, 0.8, -12, 0, 0, 0, 0, 0.1, 0, 0, 0, 0.85],
  'crit-headshot': [0.6, 0, 1320, 0.004, 0.055, 0.14, 0, 1.1, 0, 0, 480, 0.04, 0, 0, 0, 0, 0, 0.85, 0.02],
  'elimination': [0.65, 0, 620, 0.01, 0.09, 0.22, 0, 1.2, 4, 0, 240, 0.06, 0, 0, 0, 0, 0, 0.8, 0.03],
  'damage-taken': [0.7, 0.05, 110, 0.01, 0.08, 0.16, 4, 1.8, -6, 0, 0, 0, 0, 0.8, 0, 0.2, 0, 0.65],
  'shield-hit': [0.45, 0.04, 520, 0.01, 0.05, 0.14, 0, 1.8, -8, 0, 0, 0, 0, 0.3, 0, 0, 0, 0.65],
  'shield-break': [0.65, 0.03, 390, 0.01, 0.11, 0.26, 4, 1.7, -14, 0, -120, 0.05, 0, 0.7, 0, 0.15, 0, 0.65],
  'drone-explode': [0.75, 0.05, 95, 0.01, 0.16, 0.38, 4, 2.4, -3, 0, 0, 0, 0, 1.4, 0, 0.35, 0, 0.55, 0.05],
  'respawn-shield': [0.45, 0, 340, 0.03, 0.14, 0.22, 0, 1.0, 9, 0, 180, 0.08, 0, 0, 0, 0, 0, 0.75, 0.04],
  'sonar-pulse': [0.5, 0, 560, 0.02, 0.16, 0.42, 0, 0.7, -4, 0, 220, 0.08, 0, 0, 0, 0, 0, 0.7, 0.05],
  'ui-click': [0.3, 0.02, 920, 0.002, 0.015, 0.025, 0, 0.9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.75],
  'ui-confirm': [0.4, 0, 660, 0.005, 0.05, 0.09, 0, 1.0, 0, 0, 220, 0.04, 0, 0, 0, 0, 0, 0.8],
  'ui-error': [0.42, 0, 220, 0.005, 0.06, 0.12, 2, 1.2, -8, 0, 0, 0, 0, 0.2, 0, 0, 0, 0.7],
  'countdown-tick': [0.45, 0, 740, 0.005, 0.04, 0.08, 0, 0.8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.8],
  'countdown-go': [0.6, 0, 980, 0.008, 0.14, 0.24, 0, 1.1, 2, 0, 260, 0.06, 0, 0, 0, 0, 0, 0.85],
  'victory-fanfare': [0.65, 0, 523, 0.02, 0.22, 0.45, 0, 1.0, 0, 0, 262, 0.1, 0.12, 0, 0, 0, 0, 0.85, 0.05],
};

/**
 * Self-contained ZzFX sample generator (MIT, KilledByAPixel/ZzFX) that renders directly
 * into a Float32Array playable on our own unlocked WebAudio AudioContext (iOS-safe).
 */
function generateZzfxSamples(
  volume = 1,
  randomness = 0.05,
  frequency = 220,
  attack = 0,
  sustain = 0,
  release = 0.1,
  shape = 0,
  shapeCurve = 1,
  slide = 0,
  deltaSlide = 0,
  pitchJump = 0,
  pitchJumpTime = 0,
  repeatTime = 0,
  noise = 0,
  modulation = 0,
  bitCrush = 0,
  delay = 0,
  sustainVolume = 1,
  decay = 0,
  tremolo = 0,
  sampleRate = 44100
): Float32Array {
  const PI2 = Math.PI * 2;
  const sign = (v: number) => (v > 0 ? 1 : -1);
  let startSlide = (slide *= (500 * PI2) / sampleRate / sampleRate);
  let startFrequency = (frequency *= ((1 + randomness * 2 * Math.random() - randomness) * PI2) / sampleRate);
  const b: number[] = [];
  let t = 0;
  let tm = 0;
  let i = 0;
  let j = 1;
  let r = 0;
  let c = 0;
  let s = 0;
  let f = 0;

  attack = attack * sampleRate + 9;
  decay *= sampleRate;
  sustain *= sampleRate;
  release *= sampleRate;
  delay *= sampleRate;
  deltaSlide *= (500 * PI2) / sampleRate ** 3;
  modulation *= PI2 / sampleRate;
  pitchJump *= PI2 / sampleRate;
  pitchJumpTime *= sampleRate;
  repeatTime = (repeatTime * sampleRate) | 0;

  const length = (attack + decay + sustain + release + delay) | 0;
  for (; i < length; b[i++] = s) {
    if (!(++c % ((bitCrush * 100) | 0))) {
      s = shape
        ? shape > 1
          ? shape > 2
            ? shape > 3
              ? Math.sin((t % PI2) ** 3)
              : Math.max(Math.min(Math.tan(t), 1), -1)
            : 1 - (((((2 * t) / PI2) % 2) + 2) % 2)
          : 1 - 4 * Math.abs(Math.round(t / PI2) - t / PI2)
        : Math.sin(t);
      s =
        (repeatTime ? 1 - tremolo + tremolo * Math.sin((PI2 * i) / repeatTime) : 1) *
        sign(s) *
        Math.abs(s) ** shapeCurve *
        volume *
        (i < attack
          ? i / attack
          : i < attack + decay
            ? 1 - ((i - attack) / decay) * (1 - sustainVolume)
            : i < attack + decay + sustain
              ? sustainVolume
              : i < length - delay
                ? ((length - i - delay) / release) * sustainVolume
                : 0);
      s = delay
        ? s / 2 + (delay > i ? 0 : ((i < length - delay ? 1 : (length - i) / delay) * b[(i - delay) | 0]) / 2)
        : s;
    }
    f = (frequency += slide += deltaSlide) * Math.cos(modulation * tm++);
    t += f - f * noise * (1 - (((Math.sin(i) + 1) * 1e9) % 2));
    if (j && ++j > pitchJumpTime) {
      frequency += pitchJump;
      startFrequency += pitchJump;
      j = 0;
    }
    if (repeatTime && !(++r % repeatTime)) {
      frequency = startFrequency;
      slide = startSlide;
      j = j || 1;
    }
  }
  return Float32Array.from(b);
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private failedKeys = new Set<string>();
  private loadingPromise: Promise<void> | null = null;
  private muted = false;
  private masterVolume = 0.85;
  private fireCounter = 0;
  private activeChargeSource: AudioBufferSourceNode | null = null;
  private reloadTimers: number[] = [];
  private ricochetNoiseBuffer: AudioBuffer | null = null;
  private lowHealthActive = false;
  private lowHealthTimer: number | null = null;
  private lowHealthBus: GainNode | null = null;
  private lowHealthFilter: BiquadFilterNode | null = null;
  private disposed = false;

  /** Must be called from a user gesture (click / pointerdown) on iOS Safari. */
  public async unlock(): Promise<void> {
    if (this.disposed || typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.masterVolume;
      this.masterGain.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        // Ignore browser autoplay rejection until next gesture
      }
    }

    // Play a 1-sample silent buffer to guarantee iOS Safari audio output unlocks
    try {
      const silent = this.ctx.createBuffer(1, 1, 22050);
      const src = this.ctx.createBufferSource();
      src.buffer = silent;
      src.connect(this.ctx.destination);
      src.start(0);
    } catch {
      // ignore
    }

    if (!this.loadingPromise) {
      this.loadingPromise = this.preloadAll();
    }

    if (this.lowHealthActive && !this.muted) {
      this.startHeartbeatLoop();
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : this.masterVolume, this.ctx.currentTime, 0.015);
    }
    if (muted) {
      this.stopHeartbeatLoop();
    } else if (this.lowHealthActive && this.ctx) {
      this.startHeartbeatLoop();
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setVolume(volume: number): void {
    this.masterVolume = Math.max(0, Math.min(1, volume));
    if (this.masterGain && this.ctx && !this.muted) {
      this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.02);
    }
  }

  private decodeAudioBuffer(arrayBuf: ArrayBuffer): Promise<AudioBuffer> {
    if (!this.ctx) return Promise.reject(new Error('AudioContext unavailable'));
    const ctx = this.ctx;
    const copy = arrayBuf.slice(0);
    return new Promise<AudioBuffer>((resolve, reject) => {
      let settled = false;
      const done = (buf: AudioBuffer) => {
        if (settled) return;
        settled = true;
        resolve(buf);
      };
      const fail = (err: unknown) => {
        if (settled) return;
        settled = true;
        reject(err);
      };
      try {
        const maybePromise = ctx.decodeAudioData(copy, done, fail);
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(done, fail);
        }
      } catch (err) {
        fail(err);
      }
    });
  }

  private async preloadAll(): Promise<void> {
    if (!this.ctx) return;
    const entries = Object.entries(AUDIO_PATHS);
    await Promise.allSettled(
      entries.map(async ([key, url]) => {
        if (this.disposed || this.buffers.has(key) || this.failedKeys.has(key) || !this.ctx) return;
        try {
          const res = await fetch(url);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const arrayBuf = await res.arrayBuffer();
          if (this.disposed || !this.ctx) return;
          const decoded = await this.decodeAudioBuffer(arrayBuf);
          this.buffers.set(key, decoded);
        } catch {
          // Network/decode fallback — mark for instant ZzFX synthesis
          this.failedKeys.add(key);
        }
      })
    );
  }

  private routeToMaster(node: AudioNode, pan = 0): void {
    if (!this.ctx || !this.masterGain) return;
    const clampedPan = Number.isFinite(pan) ? Math.max(-0.85, Math.min(0.85, pan)) : 0;
    if (Math.abs(clampedPan) > 0.001 && typeof this.ctx.createStereoPanner === 'function') {
      try {
        const panner = this.ctx.createStereoPanner();
        panner.pan.setValueAtTime(clampedPan, this.ctx.currentTime);
        node.connect(panner);
        panner.connect(this.masterGain);
        return;
      } catch {
        // Fall back cleanly if StereoPannerNode is unavailable
      }
    }
    node.connect(this.masterGain);
  }

  private playClipOrFallback(
    clipKey: string,
    fallbackPreset: string,
    opts?: { gain?: number; pitchJitter?: number; rate?: number; pan?: number }
  ): AudioBufferSourceNode | null {
    if (this.muted || !this.ctx || !this.masterGain) return null;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    const gainVal = opts?.gain ?? 0.8;
    const jitter = opts?.pitchJitter ?? 0;
    const rate = (opts?.rate ?? 1) * (1 + (Math.random() * 2 - 1) * jitter);
    const pan = opts?.pan ?? 0;

    const buffer = this.buffers.get(clipKey);
    if (buffer) {
      try {
        const src = this.ctx.createBufferSource();
        src.buffer = buffer;
        src.playbackRate.value = Math.max(0.4, Math.min(2.2, rate));
        const g = this.ctx.createGain();
        g.gain.value = gainVal;
        src.connect(g);
        this.routeToMaster(g, pan);
        src.start(0);
        return src;
      } catch {
        // fall through to ZzFX
      }
    }

    return this.playZzfx(fallbackPreset, gainVal, rate, pan);
  }

  private playZzfx(
    presetKey: string,
    gainScale = 0.75,
    rate = 1,
    pan = 0
  ): AudioBufferSourceNode | null {
    if (this.muted || !this.ctx || !this.masterGain) return null;
    const params = ZZFX_PRESETS[presetKey];
    if (!params) return null;

    try {
      const sampleRate = this.ctx.sampleRate || 44100;
      const samples = generateZzfxSamples(
        params[0],
        params[1],
        params[2],
        params[3],
        params[4],
        params[5],
        params[6],
        params[7],
        params[8],
        params[9],
        params[10],
        params[11],
        params[12],
        params[13],
        params[14],
        params[15],
        params[16],
        params[17],
        params[18],
        params[19],
        sampleRate
      );
      if (samples.length === 0) return null;
      const buf = this.ctx.createBuffer(1, samples.length, sampleRate);
      buf.getChannelData(0).set(samples);

      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = Math.max(0.5, Math.min(2.0, rate));
      const g = this.ctx.createGain();
      g.gain.value = gainScale;
      src.connect(g);
      this.routeToMaster(g, pan);
      src.start(0);
      return src;
    } catch {
      return null;
    }
  }

  /**
   * Punchy 55Hz sub-bass tactile impact thump for iPhone speakers
   * (compensates for iOS Safari lacking navigator.vibrate).
   */
  public playSubBassThump(intensity = 0.55): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(84, now);
      osc.frequency.exponentialRampToValueAtTime(55, now + 0.035);
      osc.frequency.exponentialRampToValueAtTime(38, now + 0.11);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(Math.min(0.85, intensity), now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.115);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.125);
    } catch {
      // ignore
    }
  }

  private vibrate(pattern: number | number[]): void {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch {
        // ignore unsupported browser
      }
    }
  }

  public playWeaponFire(weaponId: WeaponId): void {
    this.fireCounter = (this.fireCounter + 1) % 3;
    if (weaponId === 'gepard') {
      const key = `gepard-fire-0${(this.fireCounter % 3) + 1}`;
      this.playClipOrFallback(key, 'gepard-fire', { gain: 0.72, pitchJitter: 0.05 });
      this.playSubBassThump(0.45);
      this.vibrate(14);
    } else if (weaponId === 'vortex') {
      const key = `vortex-fire-0${(this.fireCounter % 3) + 1}`;
      this.playClipOrFallback(key, 'vortex-fire', { gain: 0.62, pitchJitter: 0.075 });
      this.playSubBassThump(0.28);
      this.vibrate(8);
    } else {
      const key = this.fireCounter % 2 === 0 ? 'railx-fire-01' : 'railx-fire-02';
      this.playClipOrFallback(key, 'railx-fire', { gain: 0.9, pitchJitter: 0.03 });
      this.playSubBassThump(0.82);
      this.vibrate([22, 12, 30]);
    }
  }

  public playRailCharge(): void {
    this.stopRailCharge();
    this.activeChargeSource = this.playClipOrFallback('railx-charge', 'railx-charge', { gain: 0.5 });
  }

  public stopRailCharge(): void {
    if (this.activeChargeSource) {
      try {
        this.activeChargeSource.stop();
      } catch {
        // already stopped
      }
      this.activeChargeSource = null;
    }
  }

  public playReloadSequence(durationMs: number): void {
    this.cancelReloadTimers();
    this.playClipOrFallback('reload-mag-out', 'reload-cycle', { gain: 0.65 });
    const t1 = window.setTimeout(() => {
      this.playClipOrFallback('reload-mag-in', 'reload-cycle', { gain: 0.72, rate: 1.08 });
    }, Math.round(durationMs * 0.48));
    const t2 = window.setTimeout(() => {
      this.playClipOrFallback('reload-chamber', 'weapon-switch', { gain: 0.68 });
      this.playClipOrFallback('reload-scifi-cycle', 'reload-cycle', { gain: 0.35 });
    }, Math.round(durationMs * 0.78));
    this.reloadTimers.push(t1, t2);
  }

  public cancelReloadTimers(): void {
    for (const id of this.reloadTimers) {
      window.clearTimeout(id);
    }
    this.reloadTimers = [];
  }

  public playDryFire(): void {
    this.playClipOrFallback('dry-fire', 'dry-fire', { gain: 0.55, pitchJitter: 0.04 });
  }

  public playWeaponSwitch(): void {
    this.playClipOrFallback('weapon-switch', 'weapon-switch', { gain: 0.55 });
  }

  public playHitmarker(zone: HitZone, killed = false, comboStreak = 1): void {
    const streak = Math.max(1, Number.isFinite(comboStreak) ? comboStreak : 1);
    const pitchMult = 1.0 + Math.min(streak - 1, 6) * 0.055;

    if (zone === 'head') {
      this.playClipOrFallback('crit-headshot-01', 'crit-headshot', { gain: 0.85, rate: pitchMult });
      this.playClipOrFallback('crit-headshot-02', 'hitmarker', { gain: 0.65, rate: 1.15 * pitchMult });
      this.playSubBassThump(0.5);
    } else {
      const key = Math.random() < 0.5 ? 'hitmarker-01' : 'hitmarker-02';
      this.playClipOrFallback(key, 'hitmarker', { gain: 0.7, pitchJitter: 0.04, rate: pitchMult });
    }

    // Subtle rising harmonic chime on rapid hit chains (comboStreak >= 2)
    if (streak >= 2 && !this.muted && this.ctx && this.masterGain) {
      try {
        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        const baseFreq = (zone === 'head' ? 1320 : 980) * pitchMult;
        osc.frequency.setValueAtTime(baseFreq, now);
        osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.12, now + 0.055);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(0.11, now + 0.005);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
        osc.connect(gain);
        gain.connect(this.masterGain);
        osc.start(now);
        osc.stop(now + 0.072);
      } catch {
        // ignore
      }
    }

    if (killed) {
      const elimRate = 1.0 + Math.min(streak - 1, 6) * 0.025;
      window.setTimeout(() => {
        if (this.disposed) return;
        this.playClipOrFallback('elimination-confirm', 'elimination', { gain: 0.82, rate: elimRate });
      }, 55);
      this.vibrate([18, 20, 28]);
    }
  }

  public playDamageTaken(shieldHit: boolean, shieldBreak: boolean, directionDeg = 0): void {
    const rawPan = Number.isFinite(directionDeg) ? Math.sin((directionDeg * Math.PI) / 180) : 0;
    const pan = Math.max(-0.85, Math.min(0.85, rawPan));

    const key = Math.random() < 0.5 ? 'damage-taken-01' : 'damage-taken-02';
    this.playClipOrFallback(key, 'damage-taken', { gain: 0.85, pitchJitter: 0.05, pan });
    if (shieldBreak) {
      this.playClipOrFallback('shield-break', 'shield-break', { gain: 0.82, pan });
    } else if (shieldHit) {
      this.playClipOrFallback('shield-hit', 'shield-hit', { gain: 0.55, pan });
    }
    this.playSubBassThump(shieldBreak ? 0.85 : 0.75);
    this.vibrate(shieldBreak ? [32, 18, 44] : 42);
  }

  /**
   * Crisp metallic/energy ricochet ping when a shot strikes real-world cover blocking an enemy.
   */
  public playCoverRicochet(): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    try {
      const now = this.ctx.currentTime;
      const pitchVar = 0.92 + Math.random() * 0.18;

      // Layer 1: Primary metallic energy deflection zip
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(720, now);
      hp.connect(this.masterGain);

      const osc1 = this.ctx.createOscillator();
      const g1 = this.ctx.createGain();
      osc1.type = 'triangle';
      osc1.frequency.setValueAtTime(2550 * pitchVar, now);
      osc1.frequency.exponentialRampToValueAtTime(1160 * pitchVar, now + 0.045);
      osc1.frequency.exponentialRampToValueAtTime(1720 * pitchVar, now + 0.115);
      g1.gain.setValueAtTime(0.0001, now);
      g1.gain.linearRampToValueAtTime(0.28, now + 0.004);
      g1.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);
      osc1.connect(g1);
      g1.connect(hp);
      osc1.start(now);
      osc1.stop(now + 0.14);

      // Layer 2: Inharmonic metallic ring overtone
      const osc2 = this.ctx.createOscillator();
      const g2 = this.ctx.createGain();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(3840 * pitchVar, now);
      osc2.frequency.exponentialRampToValueAtTime(1920 * pitchVar, now + 0.088);
      g2.gain.setValueAtTime(0.0001, now);
      g2.gain.linearRampToValueAtTime(0.14, now + 0.003);
      g2.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);
      osc2.connect(g2);
      g2.connect(hp);
      osc2.start(now);
      osc2.stop(now + 0.105);

      // Layer 3: Crisp filtered spark transient (cached noise buffer)
      if (!this.ricochetNoiseBuffer) {
        const sr = this.ctx.sampleRate || 44100;
        const len = Math.max(256, Math.floor(sr * 0.032));
        const noiseBuf = this.ctx.createBuffer(1, len, sr);
        const data = noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) {
          data[i] = (Math.random() * 2 - 1) * (1 - i / len);
        }
        this.ricochetNoiseBuffer = noiseBuf;
      }

      const noiseSrc = this.ctx.createBufferSource();
      noiseSrc.buffer = this.ricochetNoiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(3600 * pitchVar, now);
      bp.Q.setValueAtTime(2.4, now);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.24, now);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.03);
      noiseSrc.connect(bp);
      bp.connect(ng);
      ng.connect(this.masterGain);
      noiseSrc.start(now);
    } catch {
      // ignore
    }

    this.vibrate(10);
  }

  /**
   * Distinct ascending sci-fi triumph chords for multi-kill streaks:
   * 2 = Double Kill, 3 = Triple Kill, 4 = Mega Kill, 5+ = Unstoppable.
   */
  public playKillstreak(streakCount: number): void {
    if (streakCount < 2 || this.muted || !this.ctx || !this.masterGain) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    const tier = Math.min(5, Math.floor(streakCount));
    try {
      const now = this.ctx.currentTime;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(3600, now);
      filter.frequency.exponentialRampToValueAtTime(1900, now + 0.75);
      filter.Q.setValueAtTime(1.2, now);
      filter.connect(this.masterGain);

      const scheduleVoice = (
        freq: number,
        delay: number,
        dur: number,
        peakGain: number,
        type: OscillatorType = 'triangle',
        detuneCents = 0
      ) => {
        if (!this.ctx) return;
        const t0 = now + delay;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, t0);
        if (detuneCents !== 0) {
          osc.detune.setValueAtTime(detuneCents, t0);
        }
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(peakGain, t0 + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        osc.connect(g);
        g.connect(filter);
        osc.start(t0);
        osc.stop(t0 + dur + 0.02);
      };

      if (tier === 2) {
        // Double Kill: crisp rising fifth + octave glint (E5 -> B5)
        scheduleVoice(659.25, 0.0, 0.18, 0.22, 'triangle');
        scheduleVoice(987.77, 0.085, 0.3, 0.25, 'triangle');
        scheduleVoice(987.77, 0.085, 0.28, 0.12, 'sine', 6);
        scheduleVoice(1318.51, 0.095, 0.24, 0.1, 'sine');
        this.vibrate([18, 28, 26]);
      } else if (tier === 3) {
        // Triple Kill: energetic E-major ascending arpeggio + octave peak
        scheduleVoice(659.25, 0.0, 0.16, 0.2, 'triangle');
        scheduleVoice(830.61, 0.075, 0.18, 0.22, 'triangle');
        scheduleVoice(987.77, 0.15, 0.24, 0.24, 'triangle');
        scheduleVoice(1318.51, 0.215, 0.38, 0.26, 'triangle');
        scheduleVoice(1318.51, 0.215, 0.36, 0.13, 'sawtooth', 7);
        scheduleVoice(659.25, 0.215, 0.34, 0.12, 'sine');
        this.playSubBassThump(0.42);
        this.vibrate([18, 22, 22, 22, 32]);
      } else if (tier === 4) {
        // Mega Kill: heroic 4-step D-major fanfare + radiant chord bloom
        scheduleVoice(587.33, 0.0, 0.15, 0.2, 'triangle');
        scheduleVoice(739.99, 0.07, 0.17, 0.22, 'triangle');
        scheduleVoice(880.0, 0.14, 0.22, 0.24, 'triangle');
        scheduleVoice(1174.66, 0.21, 0.46, 0.27, 'triangle');
        scheduleVoice(1174.66, 0.21, 0.44, 0.13, 'sawtooth', 8);
        scheduleVoice(880.0, 0.22, 0.42, 0.14, 'sine', -5);
        scheduleVoice(1479.98, 0.225, 0.4, 0.12, 'sine');
        this.playSubBassThump(0.62);
        this.vibrate([20, 20, 24, 20, 42]);
      } else {
        // Unstoppable (5+): soaring 5-note cyber-arena crescendo + lush chorus triad
        scheduleVoice(659.25, 0.0, 0.14, 0.2, 'triangle');
        scheduleVoice(830.61, 0.065, 0.16, 0.22, 'triangle');
        scheduleVoice(987.77, 0.13, 0.18, 0.24, 'triangle');
        scheduleVoice(1244.51, 0.195, 0.2, 0.25, 'triangle');
        scheduleVoice(1318.51, 0.26, 0.58, 0.28, 'triangle');
        scheduleVoice(1318.51, 0.26, 0.56, 0.14, 'sawtooth', 9);
        scheduleVoice(987.77, 0.265, 0.54, 0.15, 'triangle', -6);
        scheduleVoice(659.25, 0.265, 0.54, 0.14, 'sine');
        scheduleVoice(1661.22, 0.275, 0.5, 0.12, 'sine', 4);
        if (this.buffers.has('victory-stinger')) {
          this.playClipOrFallback('victory-stinger', 'victory-fanfare', { gain: 0.28, rate: 1.08 });
        }
        this.playSubBassThump(0.78);
        this.vibrate([22, 18, 24, 18, 28, 22, 50]);
      }
    } catch {
      // ignore
    }
  }

  /**
   * Subtle low-pass muffled double-pulse heartbeat loop when HP <= 30.
   * Stops cleanly when healed, killed, muted, respawning, exiting combat, or disposed.
   */
  public setLowHealth(active: boolean): void {
    this.lowHealthActive = active;
    if (active && !this.muted && this.ctx && !this.disposed) {
      this.startHeartbeatLoop();
    } else {
      this.stopHeartbeatLoop();
    }
  }

  private ensureLowHealthBus(): GainNode | null {
    if (!this.ctx || !this.masterGain) return null;
    if (!this.lowHealthBus || !this.lowHealthFilter) {
      this.lowHealthBus = this.ctx.createGain();
      this.lowHealthBus.gain.value = 0;
      this.lowHealthFilter = this.ctx.createBiquadFilter();
      this.lowHealthFilter.type = 'lowpass';
      this.lowHealthFilter.frequency.value = 145;
      this.lowHealthFilter.Q.value = 1.3;
      this.lowHealthBus.connect(this.lowHealthFilter);
      this.lowHealthFilter.connect(this.masterGain);
    }
    return this.lowHealthBus;
  }

  private scheduleHeartbeatPulse(): void {
    if (!this.lowHealthActive || this.muted || this.disposed || !this.ctx || this.ctx.state !== 'running') {
      return;
    }
    const bus = this.ensureLowHealthBus();
    if (!bus) return;

    try {
      const now = this.ctx.currentTime;
      const triggerBeat = (offset: number, startHz: number, endHz: number, dur: number, peak: number) => {
        if (!this.ctx) return;
        const t0 = now + offset;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(startHz, t0);
        osc.frequency.exponentialRampToValueAtTime(endHz, t0 + dur);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(peak, t0 + 0.014);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        osc.connect(g);
        g.connect(bus);
        osc.start(t0);
        osc.stop(t0 + dur + 0.015);
      };

      // Muffled physiological "lub-dub" double pulse
      triggerBeat(0.0, 66, 40, 0.115, 0.34);
      triggerBeat(0.185, 76, 46, 0.095, 0.24);
    } catch {
      // ignore
    }
  }

  private startHeartbeatLoop(): void {
    if (typeof window === 'undefined' || this.lowHealthTimer !== null || !this.ctx || this.muted) return;
    const bus = this.ensureLowHealthBus();
    if (!bus) return;

    try {
      const now = this.ctx.currentTime;
      bus.gain.cancelScheduledValues(now);
      bus.gain.setTargetAtTime(1.0, now, 0.04);
    } catch {
      // ignore
    }

    this.scheduleHeartbeatPulse();
    this.lowHealthTimer = window.setInterval(() => {
      this.scheduleHeartbeatPulse();
    }, 840);
  }

  private stopHeartbeatLoop(): void {
    if (this.lowHealthTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.lowHealthTimer);
      this.lowHealthTimer = null;
    }
    if (this.lowHealthBus && this.ctx) {
      try {
        const now = this.ctx.currentTime;
        this.lowHealthBus.gain.cancelScheduledValues(now);
        this.lowHealthBus.gain.setTargetAtTime(0, now, 0.025);
      } catch {
        // ignore
      }
    }
  }

  public playDroneExplode(): void {
    this.playClipOrFallback('drone-explode', 'drone-explode', { gain: 0.72, pitchJitter: 0.06 });
    this.playSubBassThump(0.62);
  }

  public playRespawnShield(): void {
    this.setLowHealth(false);
    this.playClipOrFallback('respawn-shield', 'respawn-shield', { gain: 0.65 });
  }

  public playSonarPulse(): void {
    // Rich sci-fi sonar ping combining WebAudio sweep + ZzFX resonance
    this.playZzfx('sonar-pulse', 0.62, 1.0);
    if (!this.muted && this.ctx && this.masterGain) {
      try {
        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(920, now);
        osc.frequency.exponentialRampToValueAtTime(280, now + 0.55);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.28, now + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.58);
        osc.connect(gain);
        gain.connect(this.masterGain);
        osc.start(now);
        osc.stop(now + 0.6);
      } catch {
        // ignore
      }
    }
    this.vibrate([15, 30, 25]);
  }

  public playUi(kind: UiSoundKind): void {
    const map: Record<UiSoundKind, [string, string]> = {
      click: ['ui-click', 'ui-click'],
      hover: ['ui-hover', 'ui-click'],
      toggle: ['ui-toggle', 'ui-click'],
      confirm: ['ui-confirm', 'ui-confirm'],
      back: ['ui-back', 'ui-click'],
      error: ['ui-error', 'ui-error'],
      join: ['lobby-join', 'ui-confirm'],
    };
    const [clip, fallback] = map[kind];
    this.playClipOrFallback(clip, fallback, { gain: 0.5 });
  }

  public playCountdown(go: boolean): void {
    if (go) {
      this.playClipOrFallback('countdown-go', 'countdown-go', { gain: 0.8 });
      this.playSubBassThump(0.6);
    } else {
      this.playClipOrFallback('countdown-tick', 'countdown-tick', { gain: 0.65 });
    }
  }

  public playVictoryFanfare(): void {
    this.setLowHealth(false);
    this.playClipOrFallback('victory-fanfare', 'victory-fanfare', { gain: 0.78 });
  }

  public dispose(): void {
    this.disposed = true;
    this.lowHealthActive = false;
    this.stopHeartbeatLoop();
    this.cancelReloadTimers();
    this.stopRailCharge();
    this.ricochetNoiseBuffer = null;
    this.lowHealthBus = null;
    this.lowHealthFilter = null;
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.masterGain = null;
    }
  }
}
