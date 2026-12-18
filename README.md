# AR Laser Tag — Mobile WebAR Multiplayer FPS

A mobile browser **WebAR Multiplayer Laser Tag FPS** (inspired by *Light Wars AR*) that turns any indoor room or outdoor space into a live sci-fi laser tag arena using real-world rear camera passthrough — no app store install required.

## Core Experience & Features

- **Real-World Camera Passthrough & Cyan AR Edge Shader**: Fullscreen mobile landscape rear-camera feed enhanced with a real-time WebGL2 post-processing shader that highlights real-world furniture, doorways, and wall silhouettes in glowing cyan AR outlines.
- **Three.js 3D Weapon Viewmodels**: Glowing sci-fi 3D weapon models (Assault Rifle, Tactical SMG, Railgun/Sniper) rendered over the live camera feed with gyroscope (`DeviceOrientationEvent`) aiming sway, walking bob, recoil kick, laser beam tracers, and muzzle flash VFX.
- **Computer-Vision Hitboxes & Cover Occlusion**: On-device **MediaPipe PoseLandmarker** body/head landmark tracking maps real players into dynamic head/torso/limb hitboxes, with landmark visibility gating so hiding behind real-world furniture or walls genuinely blocks incoming hits.
- **Multiplayer & Solo Modes**:
  - **Free-For-All (FFA)**: 2–6 players
  - **Team Deathmatch (TDM)**: 2v2 / 3v3
  - **Solo AR Practice**: Local AR target/drone mode for single-device calibration and testing
- **Instant Party Lobby**: Host creates a room and displays a **QR code** so nearby phones join immediately in their mobile browser, backed by an authoritative server managing HP/Shield, hit validation, respawn shields, killfeed, scoreboard, weapon loadout, and victory screen.

## Folder Structure

```text
ar-laser-tag/
├── client/            # Mobile WebAR frontend (Vite + TypeScript + Three.js + MediaPipe + HUD)
├── server/            # Authoritative multiplayer game server (rooms, hit validation, state sync)
├── shared/            # Shared TypeScript protocol types, weapon stats, and game constants
├── assets/            # Verified open-license (CC0 / MIT / CC-BY) game assets
│   ├── models/        # 3D weapon, viewmodel, and solo AR drone models (.glb / .gltf)
│   ├── audio/         # Sci-fi weapon fire, hitmarker, damage, UI, and victory SFX
│   ├── ui/            # HUD crosshairs, reticles, hitmarkers, and icons (SVG / PNG)
│   └── LICENSES.md    # Attribution and license manifest for all bundled assets
├── docs/              # Environment audit, OSS research, asset inventory, and architecture notes
│   ├── env-check.md   # Local Windows dev environment & mobile HTTPS readiness audit
│   ├── oss-webar-cv.md# WebAR camera passthrough, edge shader & MediaPipe CV OSS research
│   ├── oss-net-fps.md # Multiplayer FPS starter, netcode & mobile PWA/QR OSS research
│   └── open-assets.md # Local asset mapping and open-license asset catalog
├── vendor/            # Vendored/forked third-party modules or patched OSS components (if needed)
├── .gitignore
└── README.md
```

## Planned Architecture

```text
[Mobile Browser (Landscape, HTTPS)]
  ├── Camera Layer       : getUserMedia (rear camera) -> VideoTexture
  ├── AR Edge Shader     : WebGL2 edge-detection overlay highlighting room geometry in cyan
  ├── CV Hitbox Pipeline : MediaPipe PoseLandmarker (throttled worker/frame loop)
  │                        -> screen-space torso/head bounding zones + visibility occlusion gate
  ├── 3D Viewmodel Layer : Three.js scene (weapon .glb, gyro sway, recoil, laser beams, sparks)
  ├── HUD & Audio        : Reticle, hitmarkers, HP/Shield, killfeed, touch controls, WebAudio SFX
  └── Net Client         : WebSocket / room client (QR join, shoot/hit claim, state snapshots)
             │
             ▼  (WSS / HTTPS over Local Wi-Fi or Cloudflare Tunnel)
[Authoritative Game Server (`server/`)]
  ├── Room & Lobby Mgr   : 4-char code / QR join, FFA (2-6) & TDM (2v2/3v3) teams, ready states
  ├── Combat Authority   : Rate-of-fire checks, cooldowns, weapon damage, shield/HP & respawns
  └── Match State Loop   : Broadcasts hits, eliminations, killfeed, scores, timer, victory state
```

### Shared Module (`shared/`)
- Single source of truth for message schemas, weapon definitions (fire rate, magazine, reload time, damage, headshot multiplier), match rules, and room state enums shared by `client/` and `server/`.

## Mobile HTTPS & Local Development

Mobile browsers (`iOS Safari` and `Android Chrome`) require a **Secure Context (HTTPS)** for rear-camera access (`navigator.mediaDevices.getUserMedia`) and gyroscope sensors (`DeviceOrientationEvent.requestPermission`).

See `docs/env-check.md` for the verified local machine toolchain versions, LAN IPv4 address, and immediately ready HTTPS options (Cloudflare Tunnel via `cloudflared` and Vite HTTPS).
