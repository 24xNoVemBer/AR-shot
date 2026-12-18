# Open-License 3D, Audio & HUD Assets Inventory (`ar-laser-tag`)

All production assets in `assets/` are **pre-downloaded, unpacked, pruned of unused formats** (`.zip`, `.fbx`, `.obj`, `.stl`, `.dae`), and **binary-validated** (`glTF` v2 header + JSON + external texture URI resolution, `OggS`, `RIFF/WAVE`, `ID3`/MP3 frame sync, PNG signature, `<svg>` tag).

- **Total Local Assets:** `114` files (**3.52 MB** total — lightweight for mobile WebAR over LAN/tunnel)
  - **3D Models:** `36` `.glb` files + `3` `.png` texture maps
  - **Audio SFX:** `39` audio clips (`35` `.ogg`, `3` `.wav`, `1` `.mp3`)
  - **HUD Crosshairs & Hitmarkers:** `36` files (`12` `.svg` + `12` glow `.png` + `12` outline `.png`)
- **License Footprint:** **100% CC0 1.0 Universal (Public Domain)** across every local file (see [`assets/LICENSES.md`](../assets/LICENSES.md)).

---

## 1. Search Hubs & Keywords Matrix

| Hub / Source | Queries Explored | Outcome |
|---|---|---|
| **Kenney.nl** (`kenney.nl`) | `blaster kit`, `sci-fi sounds`, `interface sounds`, `crosshair pack`, `digital audio`, `impact sounds`, `space kit` | Downloaded 6 official CC0 ZIPs directly; curated GLBs, OGGs, SVGs & PNGs into `assets/` |
| **Quaternius** (`quaternius.com` + verified CC0 mirror `trebeljahr/quaternius-showcase`) | `sci-fi modular gun pack`, `ultimate gun pack`, `cyberpunk game kit`, `modular sci-fi`, `sci-fi drone glb` | Downloaded 11 self-contained CC0 `.glb` models (8 sci-fi weapons, 2 animated flying combat/hover drones, 1 health pickup) |
| **GitHub CC0/MIT GLB Repos** | `fps hands glb`, `fps arms glb`, `kenney blaster glb`, `weapon glb cc0`, `drone glb` | Downloaded 2 CC0 rigged FPS arm `.glb` rigs (`zees-games/zee-gs-weapons` + `wwwriks/wrad-arms`); audited `zees-games/fc-weapons` for optional high-detail CC-BY 4.0 upgrades |
| **OpenGameArt** (`opengameart.org`) | `cc0 laser`, `sci-fi sfx`, `gun reload`, `hyper ultra fanfare`, `fps arms rigged` | Downloaded CC0 reload clips (`BMacZero`), victory fanfare (`Zane Little Music`), and sci-fi SFX (`rubberduck`) |
| **Poly Pizza** (`poly.pizza`) | `Sci-Fi Modular Gun Pack`, `Drone`, `Blaster` | Verified browser-accessible CC0/CC-BY supplemental catalog (listed in Section 6) |
| **Procedural WebAudio SFX** | `zzfx`, `jsfxr` | Verified `KilledByAPixel/ZzFX` (MIT, <1 KB) and `chr15m/jsfxr` (Unlicense) for zero-latency procedural SFX & iOS fallback (Section 5) |

---

## 2. 3D Models Inventory & Game Slot Mapping

### 2.1 Primary Weapon Loadout (Quaternius Sci-Fi Modular Gun Pack — Self-Contained CC0 `.glb`)

Recommended **primary weapon viewmodels** for our Three.js WebAR FPS: clean tactical sci-fi silhouettes, 100% self-contained `.glb` (`extURIs=[]`), and tiny ~80–190 KB footprint for instant mobile loading.

| Game Weapon Slot | Recommended Primary `.glb` | Alt Variant `.glb` | Size | Notes for Three.js Integration |
|---|---|---|---|---|
| **GEPARD** *(Assault Rifle)* | `assets/models/weapons/quaternius-scifi/AR_4.glb` | `assets/models/weapons/quaternius-scifi/AR_1.glb` (96.2 KB)<br>`assets/models/weapons/quaternius-scifi/AR_6.glb` (103.0 KB) | 190.7 KB | Balanced tactical sci-fi carbine/AR silhouette; swap `AR_1` or `AR_6` for unlockable skins |
| **VORTEX** *(Tactical SMG)* | `assets/models/weapons/quaternius-scifi/SMG_1.glb` | `assets/models/weapons/quaternius-scifi/SMG_2.glb` (89.0 KB) | 82.0 KB | Compact close-quarters sci-fi SMG; ideal for rapid-fire hip recoil & sway |
| **RAIL-X** *(Railgun / Sniper)* | `assets/models/weapons/quaternius-scifi/Sniper_3.glb` | `assets/models/weapons/quaternius-scifi/Sniper_1.glb` (122.2 KB) | 139.7 KB | Long precision barrel + sci-fi frame; pairs cleanly with rail-charge emissive beam |
| *Bonus Sidearm* | `assets/models/weapons/quaternius-scifi/Pistol_1.glb` | — | 69.8 KB | Optional secondary laser pistol / lobby prop |

### 2.2 Stylized Alternate Weapons & Modular Attachments (Kenney Blaster Kit v2.1 — CC0 `.glb`)

Ultra-lightweight (~35–79 KB) bright arcade laser-tag aesthetic — great as an alternate "Neon Arcade" weapon theme or modular attachment kit.

> **Important Three.js Loading Note:** Kenney Blaster Kit `.glb` files reference an external relative texture URI: `Textures/colormap.png`. Both `assets/models/weapons/kenney-blaster-kit/Textures/colormap.png` (10.0 KB) and `assets/models/targets/Textures/colormap.png` (10.0 KB) are already placed in the exact expected relative folder so `GLTFLoader` resolves them automatically. An alternate color palette (`Textures/variation-a.png`, 9.8 KB) is also included for easy team-color texture swaps!

| Game Role | Local Relative Path | Size | Approx. Length (Z) |
|---|---|---|---|
| **GEPARD (Stylized Alt AR)** | `assets/models/weapons/kenney-blaster-kit/blaster-d.glb` | 44.0 KB | 0.91 m |
| **GEPARD (Heavy Alt AR)** | `assets/models/weapons/kenney-blaster-kit/blaster-p.glb` | 78.6 KB | 0.86 m |
| **GEPARD (Compact Alt AR)** | `assets/models/weapons/kenney-blaster-kit/blaster-a.glb`, `blaster-g.glb`, `blaster-q.glb` | 43.9–54.9 KB | 0.71–0.80 m |
| **VORTEX (Stylized Alt SMG)** | `assets/models/weapons/kenney-blaster-kit/blaster-r.glb` | 47.8 KB | 0.68 m |
| **VORTEX (Compact Alt SMG)** | `assets/models/weapons/kenney-blaster-kit/blaster-c.glb`, `blaster-j.glb`, `blaster-l.glb`, `blaster-m.glb` | 35.4–49.4 KB | 0.48–0.62 m |
| **RAIL-X (Stylized Alt Railgun)** | `assets/models/weapons/kenney-blaster-kit/blaster-e.glb` | 73.7 KB | 1.39 m |
| **RAIL-X (Purple Alt Sniper)** | `assets/models/weapons/kenney-blaster-kit/blaster-f.glb` | 70.8 KB | 1.31 m |
| **Modular Attachments & Props** | `assets/models/weapons/kenney-blaster-kit/scope-large-a.glb` (19.0 KB), `scope-small.glb` (19.0 KB), `silencer-small.glb` (8.8 KB), `clip-large.glb` (7.6 KB), `clip-small.glb` (7.6 KB), `grenade-a.glb` (18.8 KB) | 7.6–19.0 KB | Modular reload/scope props |

### 2.3 Rigged First-Person Gloved Hands / Arms (CC0 `.glb`)

| Role | Local Relative Path | Size | Rig / Material Details |
|---|---|---|---|
| **Gloved Sci-Fi FPS Arm (Primary)** | `assets/models/arms/fps-arm-gloved.glb` | 122.3 KB | 1 skin, 22 clean deform bones, 0.52 m reach from shoulder origin. Mesh split into `Glove` and `Sleeve` materials — tint `Sleeve` to Team Cyan / Team Magenta in Three.js! Mirror X (`scale.x = -1`) for left hand. |
| **Dual IK-Rigged FPS Arms (Alt)** | `assets/models/arms/fps-arms-ik.glb` | 445.6 KB | Full left+right IK-rigged retro FPS arms (`wwwriks/wrad-arms`, ~1,200 tris, embedded 512×512 texture). |

### 2.4 Solo AR Test Mode — Drones, Targets & Pickups (CC0 `.glb`)

| Game Role | Local Relative Path | Size | Built-in Animations / Notes |
|---|---|---|---|
| **Solo AR Target Drone (Primary)** | `assets/models/targets/drone-hover.glb` | 291.3 KB | Self-contained rigged hover drone (`skins=2`) with **6 built-in Three.js `AnimationClip`s**: `CharacterArmature\|Idle`, `Walk`, `Run`, `Attack`, `Shoot`, `Dead` |
| **Solo AR Combat Drone (Armed Boss/Hard)** | `assets/models/targets/drone-combat.glb` | 316.6 KB | Armed hover drone variant (`skins=2`) with the same 6 built-in skeletal animations |
| **AR Shield / Health Pickup** | `assets/models/targets/pickup-health.glb` | 36.3 KB | Self-contained floating health/shield pickup prop |
| **Static/Pop-Up Range Targets** | `assets/models/targets/target-detail.glb` (14.8 KB), `target-large.glb` (7.4 KB), `target-small.glb` (7.4 KB) | 7.4–14.8 KB | Bullseye AR calibration / shooting-gallery targets (uses `assets/models/targets/Textures/colormap.png`) |
| **Target Shatter Fragments** | `assets/models/targets/target-fragment-large.glb` (4.5 KB), `target-fragment-small.glb` (2.9 KB) | 2.9–4.5 KB | Spawn on target/drone destruction burst |

---

## 3. Audio SFX Inventory & Slot Mapping (`assets/audio/`)

### 3.1 Weapon Audio (`assets/audio/weapons/`)

| SFX Slot | Local Relative Path | Size | Format | Suggested Playback |
|---|---|---|---|---|
| **GEPARD Fire (Primary + Var)** | `assets/audio/weapons/gepard-fire-01.ogg`<br>`assets/audio/weapons/gepard-fire-02.ogg`<br>`assets/audio/weapons/gepard-fire-03.ogg` | 7.1 KB<br>7.3 KB<br>12.9 KB | OGG | Alternate `01`/`02` with ±4% pitch jitter per shot; `03` for punchier synth option |
| **VORTEX Fire (Primary + Var)** | `assets/audio/weapons/vortex-fire-01.ogg`<br>`assets/audio/weapons/vortex-fire-02.ogg`<br>`assets/audio/weapons/vortex-fire-03.ogg` | 9.1 KB<br>9.0 KB<br>21.1 KB | OGG | Crisp rapid-fire laser pulses suited to 800+ RPM SMG cadence |
| **RAIL-X Charge & Fire** | `assets/audio/weapons/railx-charge.ogg`<br>`assets/audio/weapons/railx-fire-01.ogg`<br>`assets/audio/weapons/railx-fire-02.ogg`<br>`assets/audio/weapons/railx-fire-alt.ogg` | 6.2 KB<br>25.0 KB<br>26.8 KB<br>11.8 KB | OGG | Play `railx-charge` on trigger hold / ADS charge, then heavy `railx-fire-01` discharge |
| **Reload Sequence** | `assets/audio/weapons/reload-mag-out.wav`<br>`assets/audio/weapons/reload-mag-in.wav`<br>`assets/audio/weapons/reload-chamber.wav`<br>`assets/audio/weapons/reload-scifi-cycle.ogg` | 22.0 KB<br>18.0 KB<br>26.0 KB<br>21.1 KB | WAV / OGG | Layer tactile mag-out → mag-in (+ optional `reload-scifi-cycle` servo hum) |
| **Dry Fire / Empty Mag** | `assets/audio/weapons/dry-fire.ogg` | 4.3 KB | OGG | Instant metallic click when firing at 0 ammo |
| **Weapon Switch** | `assets/audio/weapons/weapon-switch.ogg` | 7.1 KB | OGG | Plays when swapping between GEPARD / VORTEX / RAIL-X |

### 3.2 Combat Feedback Audio (`assets/audio/feedback/`)

| SFX Slot | Local Relative Path | Size | Format | Suggested Playback |
|---|---|---|---|---|
| **Hitmarker (Body Hit)** | `assets/audio/feedback/hitmarker-01.ogg`<br>`assets/audio/feedback/hitmarker-02.ogg` | 4.4 KB<br>4.4 KB | OGG | Crisp FPS tick on server-confirmed body hit |
| **Crit / Headshot Confirm** | `assets/audio/feedback/crit-headshot-01.ogg`<br>`assets/audio/feedback/crit-headshot-02.ogg`<br>`assets/audio/feedback/crit-headshot-alt.ogg` | 6.0 KB<br>6.0 KB<br>5.7 KB | OGG | Layer `crit-headshot-01` (rising ping) + `crit-headshot-02` (glass chime) for unmistakable headshot feedback |
| **Damage Taken (Player Hit)** | `assets/audio/feedback/damage-taken-01.ogg`<br>`assets/audio/feedback/damage-taken-02.ogg` | 11.3 KB<br>15.1 KB | OGG | Low-end impact thud paired with red HUD vignette + `navigator.vibrate(40)` |
| **Shield Hit / Shield Break** | `assets/audio/feedback/shield-hit.ogg`<br>`assets/audio/feedback/shield-break.ogg` | 25.1 KB<br>8.7 KB | OGG | Energy shield ripple (`shield-hit`) and shatter crack (`shield-break`) when shield hits 0 |
| **Elimination Confirm** | `assets/audio/feedback/elimination-confirm.ogg` | 7.2 KB | OGG | Distinct two-tone kill confirmation stinger |
| **Solo Drone Destroyed** | `assets/audio/feedback/drone-explode.ogg` | 27.6 KB | OGG | Plays on Solo AR drone kill alongside fragment burst |
| **Respawn Shield Activate** | `assets/audio/feedback/respawn-shield.ogg` | 6.7 KB | OGG | Sci-fi phase-in chime on player respawn invulnerability |

### 3.3 UI & Match Audio (`assets/audio/ui/`)

| SFX Slot | Local Relative Path | Size | Format | Suggested Playback |
|---|---|---|---|---|
| **UI Click / Hover / Toggle** | `assets/audio/ui/ui-click.ogg` (4.8 KB)<br>`assets/audio/ui/ui-hover.ogg` (5.3 KB)<br>`assets/audio/ui/ui-toggle.ogg` (7.2 KB) | 4.8–7.2 KB | OGG | Loadout selector, HUD buttons, settings switches |
| **UI Confirm / Back / Error** | `assets/audio/ui/ui-confirm.ogg` (8.8 KB)<br>`assets/audio/ui/ui-back.ogg` (6.8 KB)<br>`assets/audio/ui/ui-error.ogg` (7.2 KB) | 6.8–8.8 KB | OGG | Ready-up, leave room, invalid QR/room code |
| **Lobby Player Joined** | `assets/audio/ui/lobby-join.ogg` | 7.2 KB | OGG | Plays when a teammate scans QR and enters lobby |
| **Match Countdown (3-2-1-GO)** | `assets/audio/ui/countdown-tick.ogg` (9.5 KB)<br>`assets/audio/ui/countdown-go.ogg` (13.1 KB) | 9.5–13.1 KB | OGG | Pre-match countdown timer |
| **Victory Fanfare** | `assets/audio/ui/victory-fanfare.mp3` (240.9 KB)<br>`assets/audio/ui/victory-stinger-alt.ogg` (7.1 KB) | 240.9 KB<br>7.1 KB | MP3 / OGG | Full upbeat victory fanfare (`victory-fanfare.mp3`) for post-match podium; tiny `.ogg` alt for round-win sting |

> **Mobile iOS Safari Audio Compatibility Note:**
> All `.mp3` and `.wav` files play universally across Android Chrome, Desktop, and iOS Safari. Ogg Vorbis (`.ogg`) works natively in Chrome/Android/Firefox and modern WebKit, but older iOS Safari versions do not decode `.ogg` natively in `AudioContext.decodeAudioData`. During the Vite build step (or if targeting older iOS Safari), either:
> 1. Batch-transcode `assets/audio/**/*.ogg` to `.mp3`/`.m4a` with `ffmpeg` (`-c:a libmp3lame -q:a 5`), **or**
> 2. Use the lightweight WebAudio fallback in **Section 5 (`ZzFX`)** whenever `decodeAudioData` rejects `.ogg`!

---

## 4. HUD Crosshairs & Hitmarkers Inventory (`assets/ui/crosshairs/`)

Every reticle below is provided in **three ready-to-use variants**:
- `svg/<name>.svg` — Vector SVG (best for CSS `fill`/`filter` dynamic color states: cyan normal, red on target lock, gold on crit!)
- `png-glow/<name>.png` — Neon glow sprite (pops against dim indoor rooms)
- `png-outline/<name>.png` — White core with crisp dark outline (stays legible over sunlit/bright outdoor AR camera feeds!)

| HUD Slot | Base Name (`svg/`, `png-glow/`, `png-outline/`) | Visual Style (Visually Verified) |
|---|---|---|
| **GEPARD Primary Reticle** | `gepard-reticle` | 4-prong tactical crosshair with center dot (`crosshair-023`) |
| **GEPARD Hipfire / Moving** | `gepard-hipfire` | Open-center 4-prong tactical crosshair (`crosshair-020`) |
| **VORTEX Primary Reticle** | `vortex-reticle` | Curved left/right spread arcs with center dot (`crosshair-011`) |
| **VORTEX Overdrive / Burst** | `vortex-overdrive` | Bold curved energy brackets with center dot (`crosshair-165`) |
| **RAIL-X Primary Reticle** | `railx-reticle` | Precision circular mildot reticle with vertical range ticks (`crosshair-047`) |
| **RAIL-X ADS Scope** | `railx-scope-ads` | Classic ballistic drop sniper scope reticle (`crosshair-067`) |
| **Sci-Fi Laser Alt** | `scifi-chevron` | Minimalist dual horizontal chevrons + center dot (`crosshair-061`) |
| **Tactical Ring Sight** | `tactical-ring` | 4-notch circular sight (`crosshair-006`) |
| **Body Hitmarker** | `hitmarker-body` | Clean 4-bar diagonal `X` flash (`crosshair-035`) |
| **Crit / Headshot Hitmarker** | `hitmarker-crit` | Double-accented diagonal `X` with inner cross (`crosshair-162`) |
| **Kill / Elimination Confirm** | `hitmarker-kill` | 4 inward chevrons + center `X` (`crosshair-093`) |
| **AR Target / Drone Lock-On** | `target-lockon` | 4-corner square bounding bracket (`crosshair-080`) |

---

## 5. Procedural WebAudio SFX Libraries (Zero-Download / iOS Fallback)

For instant zero-network-latency playback, pitch-varied rapid fire, or guaranteed iOS Safari audio support without codecs, pair our local audio files with either open-source synthesizer:

| Library | GitHub Repo | NPM Package | License | Size | Best Use in `ar-laser-tag` |
|---|---|---|---|---|---|
| **ZzFX** *(Recommended)* | https://github.com/KilledByAPixel/ZzFX | `npm i zzfx` | **MIT** | < 1 KB | Tiny WebAudio synth ideal as instant hitmarker/laser fallback if `.ogg` fails on older iOS Safari, or for dynamic pitch-shifted combo streaks |
| **jsfxr** | https://github.com/chr15m/jsfxr | `npm i jsfxr` | **Unlicense** (Public Domain) | ~8 KB | Preset-based retro arcade SFX (`laserShoot`, `hitHurt`, `powerUp`, `explosion`) with interactive designer at https://sfxr.me/ |

---

## 6. Extra Curated Open-Asset Links (Optional Upgrades / Manual Browser Downloads)

If you want higher-poly PBR weapons, extra environment props, or alternative skins later (note: Sketchfab downloads require a free browser login — listed here as direct curated links):

### Higher-Detail PBR Sci-Fi Weapons (CC-BY 4.0 — Attribution Required)
- **Game-Ready Sci-Fi Energy Rifle** by *Fainclaw* (CC BY 4.0) — Great high-detail `RAIL-X` upgrade (2K PBR maps):
  - Sketchfab: https://sketchfab.com/3d-models/gameready-sci-fi-energy-rifle-b50bbacccf794e7fa0bc9c61c80d0315
  - Pre-scaled GLB mirror (`energy_rifle.glb`, 3.9 MB, origin at grip, `-Z` forward): https://github.com/zees-games/fc-weapons (`addons/fc_weapons/assets/models/energy_rifle.glb`)
- **Plasma Rifle** by *Manny Ruiz* (CC BY 4.0) — Great high-detail `GEPARD` sci-fi upgrade (2K PBR maps):
  - Sketchfab: https://sketchfab.com/3d-models/plasma-rifle-bf439e8a1f8e41888d7e94592c352807
  - Pre-scaled GLB mirror (`plasma_rifle.glb`, 2.4 MB, origin at grip, `-Z` forward): https://github.com/zees-games/fc-weapons (`addons/fc_weapons/assets/models/plasma_rifle.glb`)
- **Sci-Fi Attachments Pack (Holo, Red Dot, Scope 6x, Laser, Suppressor)** by *zees-games* (CC0 1.0):
  - https://github.com/zees-games/fc-weapons (`addons/fc_weapons/assets/attachments/*.glb`)

### Extra Low-Poly CC0 / CC-BY Packs & Hubs
- **Kenney Space Kit (CC0 1.0)** — Sci-fi turrets, satellites, crates & arena cover props if expanding Solo AR mode: https://kenney.nl/assets/space-kit
- **Poly Pizza — Quaternius & Sci-Fi Low-Poly Catalog (CC0 1.0 / CC-BY)** — Browse individual modular gun parts, drones & sci-fi props directly in `.glb`: https://poly.pizza/u/Quaternius and https://poly.pizza/search/sci-fi
- **Quaternius Legacy CC0 Pack Index** — All 32 verified legacy CC0 packs browsable & downloadable per-`.glb`: https://github.com/trebeljahr/quaternius-showcase *(Warning: verify CC0 on upstream pack pages; newer Quaternius packs use the non-redistributable QAL license)*
- **Khronos glTF Sample Assets** — Official WebGL2/Three.js PBR calibration models (e.g., `SciFiHelmet`, CC0/Public Domain): https://github.com/KhronosGroup/glTF-Sample-Assets
- **OpenGameArt FPS Arms & Reload Audio (CC0 1.0)**:
  - Rigged FPS Arms (`para`, CC0): https://opengameart.org/content/fps-arms-rigged-only
  - Gun Reload Sounds (`SpringySpringo`, CC0): https://opengameart.org/content/gun-reload-sounds
  - GDQuest Godot 4 FPS Arms Template (MIT, reference rig/animations): https://github.com/gdquest-demos/godot-4-FPS-arms
