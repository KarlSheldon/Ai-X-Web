<p align="center">
  <img src="assets/branding/ami_x64_logo_tagline_cutout.png" alt="AmI x64 — Ami Compatible OS on X64 PC" width="420" />
</p>

# Ai-X-Web — AmI x64 v0.7 (WebAssembly / JavaScript / HTML5 Fork)

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)

> **Source-Only GitHub Repository:** This repository contains **source code, headers, web portal HTML/JS/CSS, build scripts, tests, and documentation only**. Generated binary assets (`web/assets/*`, including `aixweb.wasm`, `kickstart31*.rom`, `amigasys_web.img`), `Ai-X-Web-deploy.tar.gz`, and `Ai-X-Web-src.tar.gz` are published in the **Ai-X-Web** Google Drive folder.

**Ai-X-Web** is the zero-CDN browser / `localhost` WebAssembly edition of **[KarlSheldon/AI-X](https://github.com/KarlSheldon/AI-X)**, synced with **AmI x64 v0.7** / **AmI x64 Rom v.07** / **AmI x64 Shell** (Kickstart `40.68` / Workbench `40.42` compatibility).

---

## Included Web Portal & OS Components

- **`web/index.html`, `web/aix_web.js`, `web/style.css`, `web/serve.py`:** Zero-dependency landing/boot portal (`1024×768` / `800×600`, CRT scanlines toggle, `?autoboot=1`, local `.img`/`.hdf` override, opaque `ImageData` canvas blits gated on `fb_dirty_seq()`, Amiga rawkey/ASCII keyboard + seamless tablet mouse tracking, serial console drawer, disk snapshot download).
- **Wasm32 Microkernel (`host_ukernel/arch/wasm32/wasm_hal.c`):** Freestanding `wasm32` build with clean-room MC68060 CPU, 80-bit soft FPU, MMU, `PV_HMEM`, `ShadowFB` helpers with opaque RGBX8888 alpha, and WPA2/Bluetooth stubs.
- **Compact PFS3 `AmigaSys` Image (`amigasys_web.img`):** `AmI x64 v0.7`, `AmI x64 Shell`, `/lib/{ld.so.1,libc.so.6}`, `AmI x64 Asm 1.0`, `SysSpeed`, `AmiDock`, `BP7IDE`/`bpc`/`bp`, ARexx scripts, `BoingBall`, `BOBsDemo`, and `PascalSprites`.
- **Full Synced Source Tree:** Includes centered **AmI x64** launch splash & stereo whoosh dissolve, **KarlSheldon Suite** (`AiWriter`, `AiPage`, `AiSheet`, `AmiGimp`, `AmigaBasic`, `ABasiC`), **`Aerion Mail`**, **Enhanced Clipboard v47.2**, **`AmI x64 Opus`**, **`AmI x64 Packer`**, **`AmigaWeb 2.0`**, **Mesa 3D / X11R7 / Wayland**, `cybergraphics.library` v52.0, `ribbon.library` v47.1, **EA IFF 85**, **103** Aminet `.library` files, **68** `.device` drivers, **171** DataTypes (`v47.5`), and 10 regenerated PDF manuals.

---

## Build & Local Run Instructions

```bash
bash scripts/build_aix_web.sh
python3 web/serve.py   # opens http://localhost:8080
```

See [`docs/WEBASSEMBLY_DEPLOY.md`](docs/WEBASSEMBLY_DEPLOY.md) for static hosting deployment details.

---

## License & Acknowledgements

Licensed under the **GNU General Public License v3.0 (GPL-3.0)** — see [`LICENSE`](LICENSE).

All incorporated upstream software, libraries, fonts, and technical standards — including **KarlSheldon** suite apps (MIT), **AmigaWork** (MIT), **MuJS 1.3.12** (ISC), **Aerion** (`hkdb/aerion`), all 13 **AmigaWeb 2.0** C libraries, **GNU Toolchain/Userland**, **Google Web Fonts** (OFL/Apache-2.0), host-installed **Microsoft TrueType Core Fonts** (EULA, not in Git), **AmigaOS NDK 3.2R4**, and **EA IFF 85** — are fully acknowledged in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

## AiProText

Included in `SYS:Apps`: a ProText-style editor (split screen, tab ruler, ribbon + toolbar, inline spell check, syntax highlighting, ARexx, .txt/.asc/.rtf/.doc, print layout). See `apps/suite/AiProText/docs/AiProText.md`. Inspired by Arnor ProText; no code copied.
