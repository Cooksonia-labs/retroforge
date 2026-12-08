# Third-party notices

Quovel's own code is MIT (see `LICENSE`). These parts are other people's work, under their own
licences.

## Included in this repository

| What | Where | Licence |
|---|---|---|
| Inter (font) | `public/fonts/inter-*.woff2` | SIL Open Font License 1.1: `public/fonts/LICENSE-Inter.txt` |
| JetBrains Mono (font) | `public/fonts/jetbrains-mono-*.woff2` | SIL Open Font License 1.1: `public/fonts/LICENSE-JetBrainsMono.txt` |

## Downloaded when used, not stored here

| What | How it arrives | Licence |
|---|---|---|
| Microsoft Rocketbox avatars and animations | `templates-godot/cinematic-stealth/tools/fetch_assets.py` | MIT; the licence is saved beside the files as `LICENSE-rocketbox.txt` |
| Godot Engine and its export templates | the Godot build box (`toolchain/Dockerfile.godot`) | MIT |
| devkitPro (devkitPPC, devkitARM, libogc, libnds, libtonc and others), PSn00bSDK, pspdev, SGDK, libdragon, KallistiOS, GBDK-2020 | the console build boxes (`toolchain/Dockerfile*`) | each project's own licence; see the image or the project |
| CodeMirror, highlight.js | `cdnjs.cloudflare.com`, pinned by version and SHA-512 | MIT; BSD-3-Clause |
| npm dependencies (`express` and others) | `npm ci`, from `package-lock.json` | see each package; `npm ls` lists them |

## Games built with Quovel

A game built with these toolchains links their runtime libraries. Check each SDK's licence
before you distribute one. The PlayStation 1 build deliberately links nothing from PSn00bSDK
that its maintainer says still contains Sony code (`CLAUDE.md`).
