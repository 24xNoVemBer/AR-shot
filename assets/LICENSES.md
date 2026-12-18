# Asset Licenses & Attribution Registry

Every asset stored inside `E:\Project\ar-laser-tag\assets\` (114 files, 3.52 MB total) is verified **CC0 1.0 Universal (Public Domain Dedication)** (`https://creativecommons.org/publicdomain/zero/1.0/`).

Although CC0 does not legally require attribution, this registry documents the exact upstream pack, author, license, source URL, and original filename for every local file to ensure clean provenance and auditability.

---

## 1. Upstream Asset Pack Summary

| Pack / Asset Name | Author | License | Official Source URL | Direct Download / Verified Mirror |
|---|---|---|---|---|
| **Sci-Fi Modular Gun Pack** | Quaternius | CC0 1.0 | https://quaternius.com/packs/scifimodularguns.html | https://github.com/trebeljahr/quaternius-showcase (`public/glb/modular_sci_fi_guns_pack/`) |
| **Cyberpunk Game Kit** | Quaternius | CC0 1.0 | https://quaternius.com/packs/cyberpunkgamekit.html | https://github.com/trebeljahr/quaternius-showcase (`public/glb/cyberpunk_pack/`) |
| **Blaster Kit (v2.1)** | Kenney | CC0 1.0 | https://kenney.nl/assets/blaster-kit | Official Kenney ZIP (`kenney.nl/assets/blaster-kit`) |
| **fps arms (rigged only)** *(processed as `arms-rigged.glb`)* | para *(base)*; zees-games *(GLB rig/glove split)* | CC0 1.0 | https://opengameart.org/content/fps-arms-rigged-only | https://github.com/zees-games/zee-gs-weapons (`assets/arms/arms-rigged.glb`) |
| **WRAD ARMS** | wriks *(dark skin texture: Royalty3D)* | CC0 1.0 | https://github.com/wwwriks/wrad-arms | https://github.com/wwwriks/wrad-arms (`arms.glb`) |
| **Sci-Fi Sounds (v1.0)** | Kenney | CC0 1.0 | https://kenney.nl/assets/sci-fi-sounds | Official Kenney ZIP (`kenney.nl/assets/sci-fi-sounds`) |
| **Digital Audio** | Kenney Vleugels (Kenney.nl) | CC0 1.0 | https://kenney.nl/assets/digital-audio | Official Kenney ZIP (`kenney.nl/assets/digital-audio`) |
| **Interface Sounds (v1.0)** | Kenney | CC0 1.0 | https://kenney.nl/assets/interface-sounds | Official Kenney ZIP (`kenney.nl/assets/interface-sounds`) |
| **Impact Sounds (v1.0)** | Kenney | CC0 1.0 | https://kenney.nl/assets/impact-sounds | Official Kenney ZIP (`kenney.nl/assets/impact-sounds`) |
| **50 CC0 Sci-Fi SFX** | rubberduck | CC0 1.0 | https://opengameart.org/content/50-cc0-sci-fi-sfx | https://opengameart.org/sites/default/files/sci-fi-sfx.zip |
| **Gun Reload Sound Effects** | BMacZero (Brian MacIntosh) | CC0 1.0 | https://opengameart.org/content/gun-reload-sound-effects | https://opengameart.org/sites/default/files/ (`clipload1.wav`, `clipload2.wav`, `singlebullet1.wav`) |
| **Hyper Ultra Fanfare** | Zane Little Music | CC0 1.0 | https://opengameart.org/content/hyper-ultra-fanfare | https://opengameart.org/sites/default/files/sboe.mp3 |
| **Crosshair Pack (v1.1)** | Kenney | CC0 1.0 | https://kenney.nl/assets/crosshair-pack | Official Kenney ZIP (`kenney.nl/assets/crosshair-pack`) |

> **Note on Quaternius licensing:** Newer Quaternius packs released under the Quaternius Asset License (QAL) restrict redistribution of raw asset files. Both packs stored here (**Sci-Fi Modular Gun Pack** and **Cyberpunk Game Kit**) are legacy **CC0 1.0** releases verified against their upstream `quaternius.com` source pages and `trebeljahr/quaternius-showcase/LICENSES.md`.

---

## 2. File-by-File Provenance

### 2.1 3D Models — Weapons (`assets/models/weapons/`)

#### Quaternius Sci-Fi Modular Gun Pack (`assets/models/weapons/quaternius-scifi/`)
- **Author:** Quaternius | **License:** CC0 1.0 | **Source:** https://quaternius.com/packs/scifimodularguns.html
- **Files (8):**
  - `AR_1.glb` (from `modular_sci_fi_guns_pack/AR_1.glb`)
  - `AR_4.glb` (from `modular_sci_fi_guns_pack/AR_4.glb`)
  - `AR_6.glb` (from `modular_sci_fi_guns_pack/AR_6.glb`)
  - `Pistol_1.glb` (from `modular_sci_fi_guns_pack/Pistol_1.glb`)
  - `SMG_1.glb` (from `modular_sci_fi_guns_pack/SMG_1.glb`)
  - `SMG_2.glb` (from `modular_sci_fi_guns_pack/SMG_2.glb`)
  - `Sniper_1.glb` (from `modular_sci_fi_guns_pack/Sniper_1.glb`)
  - `Sniper_3.glb` (from `modular_sci_fi_guns_pack/Sniper_3.glb`)

#### Kenney Blaster Kit v2.1 (`assets/models/weapons/kenney-blaster-kit/`)
- **Author:** Kenney | **License:** CC0 1.0 | **Source:** https://kenney.nl/assets/blaster-kit
- **Files (20):**
  - `blaster-a.glb`, `blaster-c.glb`, `blaster-d.glb`, `blaster-e.glb`, `blaster-f.glb`, `blaster-g.glb`, `blaster-j.glb`, `blaster-l.glb`, `blaster-m.glb`, `blaster-p.glb`, `blaster-q.glb`, `blaster-r.glb`
  - `clip-large.glb`, `clip-small.glb`, `grenade-a.glb`, `scope-large-a.glb`, `scope-small.glb`, `silencer-small.glb`
  - `Textures/colormap.png` *(required external baseColorTexture referenced by Kenney Blaster Kit GLBs)*
  - `Textures/variation-a.png` *(optional alternate palette swap texture from `Models/Textures/variation-a.png`)*

---

### 2.2 3D Models — FPS Arms (`assets/models/arms/`)

| Local File | Pack / Asset | Author | License | Original File / Source URL |
|---|---|---|---|---|
| `fps-arm-gloved.glb` | fps arms (rigged only) + zees-games clean rig/glove split | para (base, MakeHuman); zees-games (GLB prep) | CC0 1.0 | `assets/arms/arms-rigged.glb` from https://github.com/zees-games/zee-gs-weapons (base: https://opengameart.org/content/fps-arms-rigged-only) |
| `fps-arms-ik.glb` | WRAD ARMS | wriks | CC0 1.0 | `arms.glb` from https://github.com/wwwriks/wrad-arms |

---

### 2.3 3D Models — Targets, Drones & Pickups (`assets/models/targets/`)

| Local File | Pack / Asset | Author | License | Original File / Source URL |
|---|---|---|---|---|
| `drone-hover.glb` | Cyberpunk Game Kit | Quaternius | CC0 1.0 | `Enemy_Flying.glb` — https://quaternius.com/packs/cyberpunkgamekit.html |
| `drone-combat.glb` | Cyberpunk Game Kit | Quaternius | CC0 1.0 | `Enemy_Flying_Gun.glb` — https://quaternius.com/packs/cyberpunkgamekit.html |
| `pickup-health.glb` | Cyberpunk Game Kit | Quaternius | CC0 1.0 | `Pickup_Health.glb` — https://quaternius.com/packs/cyberpunkgamekit.html |
| `target-detail.glb` | Blaster Kit (v2.1) | Kenney | CC0 1.0 | `Models/GLB format/target-detail.glb` — https://kenney.nl/assets/blaster-kit |
| `target-large.glb` | Blaster Kit (v2.1) | Kenney | CC0 1.0 | `Models/GLB format/target-large.glb` — https://kenney.nl/assets/blaster-kit |
| `target-small.glb` | Blaster Kit (v2.1) | Kenney | CC0 1.0 | `Models/GLB format/target-small.glb` — https://kenney.nl/assets/blaster-kit |
| `target-fragment-large.glb` | Blaster Kit (v2.1) | Kenney | CC0 1.0 | `Models/GLB format/target-fragment-large.glb` — https://kenney.nl/assets/blaster-kit |
| `target-fragment-small.glb` | Blaster Kit (v2.1) | Kenney | CC0 1.0 | `Models/GLB format/target-fragment-small.glb` — https://kenney.nl/assets/blaster-kit |
| `Textures/colormap.png` | Blaster Kit (v2.1) | Kenney | CC0 1.0 | `Models/GLB format/Textures/colormap.png` — https://kenney.nl/assets/blaster-kit |

---

### 2.4 Audio SFX (`assets/audio/`)

#### Weapon SFX (`assets/audio/weapons/`)

| Local File | Pack | Author | License | Original Upstream File | Source URL |
|---|---|---|---|---|---|
| `gepard-fire-01.ogg` | Sci-Fi Sounds (1.0) | Kenney | CC0 1.0 | `Audio/laserSmall_000.ogg` | https://kenney.nl/assets/sci-fi-sounds |
| `gepard-fire-02.ogg` | Sci-Fi Sounds (1.0) | Kenney | CC0 1.0 | `Audio/laserSmall_001.ogg` | https://kenney.nl/assets/sci-fi-sounds |
| `gepard-fire-03.ogg` | 50 CC0 Sci-Fi SFX | rubberduck | CC0 1.0 | `shoot_01.ogg` | https://opengameart.org/content/50-cc0-sci-fi-sfx |
| `vortex-fire-01.ogg` | Digital Audio | Kenney | CC0 1.0 | `Audio/laser1.ogg` | https://kenney.nl/assets/digital-audio |
| `vortex-fire-02.ogg` | Digital Audio | Kenney | CC0 1.0 | `Audio/laser4.ogg` | https://kenney.nl/assets/digital-audio |
| `vortex-fire-03.ogg` | 50 CC0 Sci-Fi SFX | rubberduck | CC0 1.0 | `retro_laser_01.ogg` | https://opengameart.org/content/50-cc0-sci-fi-sfx |
| `railx-charge.ogg` | Digital Audio | Kenney | CC0 1.0 | `Audio/phaserUp4.ogg` | https://kenney.nl/assets/digital-audio |
| `railx-fire-01.ogg` | Sci-Fi Sounds (1.0) | Kenney | CC0 1.0 | `Audio/laserLarge_000.ogg` | https://kenney.nl/assets/sci-fi-sounds |
| `railx-fire-02.ogg` | Sci-Fi Sounds (1.0) | Kenney | CC0 1.0 | `Audio/laserLarge_002.ogg` | https://kenney.nl/assets/sci-fi-sounds |
| `railx-fire-alt.ogg` | 50 CC0 Sci-Fi SFX | rubberduck | CC0 1.0 | `shoot_02.ogg` | https://opengameart.org/content/50-cc0-sci-fi-sfx |
| `reload-mag-out.wav` | Gun Reload Sound Effects | BMacZero | CC0 1.0 | `clipload1.wav` | https://opengameart.org/content/gun-reload-sound-effects |
| `reload-mag-in.wav` | Gun Reload Sound Effects | BMacZero | CC0 1.0 | `clipload2.wav` | https://opengameart.org/content/gun-reload-sound-effects |
| `reload-chamber.wav` | Gun Reload Sound Effects | BMacZero | CC0 1.0 | `singlebullet1.wav` | https://opengameart.org/content/gun-reload-sound-effects |
| `reload-scifi-cycle.ogg` | Sci-Fi Sounds (1.0) | Kenney | CC0 1.0 | `Audio/doorClose_001.ogg` | https://kenney.nl/assets/sci-fi-sounds |
| `dry-fire.ogg` | Interface Sounds (1.0) | Kenney | CC0 1.0 | `Audio/click_003.ogg` | https://kenney.nl/assets/interface-sounds |
| `weapon-switch.ogg` | Interface Sounds (1.0) | Kenney | CC0 1.0 | `Audio/switch_004.ogg` | https://kenney.nl/assets/interface-sounds |

#### Combat Feedback SFX (`assets/audio/feedback/`)

| Local File | Pack | Author | License | Original Upstream File | Source URL |
|---|---|---|---|---|---|
| `hitmarker-01.ogg` | Interface Sounds (1.0) | Kenney | CC0 1.0 | `Audio/tick_001.ogg` | https://kenney.nl/assets/interface-sounds |
| `hitmarker-02.ogg` | Interface Sounds (1.0) | Kenney | CC0 1.0 | `Audio/tick_002.ogg` | https://kenney.nl/assets/interface-sounds |
| `crit-headshot-01.ogg` | Digital Audio | Kenney | CC0 1.0 | `Audio/highUp.ogg` | https://kenney.nl/assets/digital-audio |
| `crit-headshot-02.ogg` | Interface Sounds (1.0) | Kenney | CC0 1.0 | `Audio/glass_001.ogg` | https://kenney.nl/assets/interface-sounds |
| `crit-headshot-alt.ogg` | Digital Audio | Kenney | CC0 1.0 | `Audio/powerUp7.ogg` | https://kenney.nl/assets/digital-audio |
| `damage-taken-01.ogg` | Impact Sounds (1.0) | Kenney | CC0 1.0 | `Audio/impactPunch_heavy_000.ogg` | https://kenney.nl/assets/impact-sounds |
| `damage-taken-02.ogg` | Sci-Fi Sounds (1.0) | Kenney | CC0 1.0 | `Audio/impactMetal_000.ogg` | https://kenney.nl/assets/sci-fi-sounds |
| `shield-hit.ogg` | Sci-Fi Sounds (1.0) | Kenney | CC0 1.0 | `Audio/forceField_000.ogg` | https://kenney.nl/assets/sci-fi-sounds |
| `shield-break.ogg` | Impact Sounds (1.0) | Kenney | CC0 1.0 | `Audio/impactGlass_heavy_001.ogg` | https://kenney.nl/assets/impact-sounds |
| `elimination-confirm.ogg` | Digital Audio | Kenney | CC0 1.0 | `Audio/twoTone2.ogg` | https://kenney.nl/assets/digital-audio |
| `drone-explode.ogg` | Sci-Fi Sounds (1.0) | Kenney | CC0 1.0 | `Audio/explosionCrunch_000.ogg` | https://kenney.nl/assets/sci-fi-sounds |
| `respawn-shield.ogg` | Digital Audio | Kenney | CC0 1.0 | `Audio/phaseJump3.ogg` | https://kenney.nl/assets/digital-audio |

#### UI & Match SFX (`assets/audio/ui/`)

| Local File | Pack | Author | License | Original Upstream File | Source URL |
|---|---|---|---|---|---|
| `ui-click.ogg` | Interface Sounds (1.0) | Kenney | CC0 1.0 | `Audio/click_001.ogg` | https://kenney.nl/assets/interface-sounds |
| `ui-hover.ogg` | Interface Sounds (1.0) | Kenney | CC0 1.0 | `Audio/select_002.ogg` | https://kenney.nl/assets/interface-sounds |
| `ui-confirm.ogg` | Interface Sounds (1.0) | Kenney | CC0 1.0 | `Audio/confirmation_001.ogg` | https://kenney.nl/assets/interface-sounds |
| `ui-back.ogg` | Interface Sounds (1.0) | Kenney | CC0 1.0 | `Audio/back_001.ogg` | https://kenney.nl/assets/interface-sounds |
| `ui-error.ogg` | Interface Sounds (1.0) | Kenney | CC0 1.0 | `Audio/error_002.ogg` | https://kenney.nl/assets/interface-sounds |
| `ui-toggle.ogg` | Interface Sounds (1.0) | Kenney | CC0 1.0 | `Audio/toggle_001.ogg` | https://kenney.nl/assets/interface-sounds |
| `lobby-join.ogg` | Digital Audio | Kenney | CC0 1.0 | `Audio/threeTone1.ogg` | https://kenney.nl/assets/digital-audio |
| `countdown-tick.ogg` | 50 CC0 Sci-Fi SFX | rubberduck | CC0 1.0 | `beep_01.ogg` | https://opengameart.org/content/50-cc0-sci-fi-sfx |
| `countdown-go.ogg` | 50 CC0 Sci-Fi SFX | rubberduck | CC0 1.0 | `beep_03.ogg` | https://opengameart.org/content/50-cc0-sci-fi-sfx |
| `victory-fanfare.mp3` | Hyper Ultra Fanfare | Zane Little Music | CC0 1.0 | `sboe.mp3` | https://opengameart.org/content/hyper-ultra-fanfare |
| `victory-stinger-alt.ogg` | Digital Audio | Kenney | CC0 1.0 | `Audio/powerUp12.ogg` | https://kenney.nl/assets/digital-audio |

---

### 2.5 HUD Crosshairs & Hitmarkers (`assets/ui/crosshairs/`)

- **Pack:** Crosshair Pack (v1.1) | **Author:** Kenney | **License:** CC0 1.0 | **Source:** https://kenney.nl/assets/crosshair-pack
- Every slug below is stored in **3 formats**:
  - `assets/ui/crosshairs/svg/<slug>.svg` (from `Vector/Light/crosshair-<id>.svg`)
  - `assets/ui/crosshairs/png-glow/<slug>.png` (from `PNG/Glow/crosshair-<id>.png`)
  - `assets/ui/crosshairs/png-outline/<slug>.png` (from `PNG/Outline/crosshair-<id>.png`)

| Local Slug (36 files total = 12 × 3 formats) | Original Kenney ID |
|---|---|
| `gepard-reticle` | `crosshair-023` |
| `gepard-hipfire` | `crosshair-020` |
| `vortex-reticle` | `crosshair-011` |
| `vortex-overdrive` | `crosshair-165` |
| `railx-reticle` | `crosshair-047` |
| `railx-scope-ads` | `crosshair-067` |
| `scifi-chevron` | `crosshair-061` |
| `tactical-ring` | `crosshair-006` |
| `hitmarker-body` | `crosshair-035` |
| `hitmarker-crit` | `crosshair-162` |
| `hitmarker-kill` | `crosshair-093` |
| `target-lockon` | `crosshair-080` |
