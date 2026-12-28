# Ai-X-Web — Ai XBench 64 v0.7 (WebAssembly / JavaScript / HTML5 Fork)

> **Source-Only GitHub Repository:** This repository contains **source code, headers, web portal HTML/JS/CSS, build scripts, tests, and documentation only**. Generated binary assets (`web/assets/*`, including `aixweb.wasm`, `kickstart31*.rom`, `amigasys_web.img`), `Ai-X-Web-deploy.tar.gz`, and `Ai-X-Web-src.tar.gz` are published in the **Ai-X-Web** Google Drive folder.

**Ai-X-Web** is the zero-CDN browser / `localhost` WebAssembly edition of **[KarlSheldon/AI-X](https://github.com/KarlSheldon/AI-X)**, synced with the latest **Ai XBench 64 v0.7** / **Ai X Rom v.07** / **Ai X Shell** codebase (Kickstart `40.68` / Workbench `40.42` compatibility).

---

## Included Web Portal & OS Components

- **`web/index.html`, `web/aix_web.js`, `web/style.css`, `web/serve.py`:** Zero-dependency landing/boot portal (`1024×768` / `800×600`, CRT scanlines toggle, `?autoboot=1`, local `.img`/`.hdf` override, opaque `ImageData` canvas blits gated on `fb_dirty_seq()`, Amiga rawkey/ASCII keyboard + seamless tablet mouse tracking, serial console drawer, disk snapshot download).
- **Wasm32 Microkernel (`host_ukernel/arch/wasm32/wasm_hal.c`):** Freestanding `wasm32` build with clean-room MC68060 CPU, 80-bit soft FPU, MMU, `PV_HMEM`, `ShadowFB` helpers with opaque RGBX8888 alpha, and WPA2/Bluetooth stubs.
- **Compact PFS3 `AmigaSys` Image (`amigasys_web.img` < 25 MiB):** `Ai XBench 64 v0.7`, `Ai X Shell`, `/lib/{ld.so.1,libc.so.6}`, **`AiXAsm 1.0`** (+ 98 `.i` includes & 6 `.asm` examples), `SysSpeed`, `AmiDock`, `BP7IDE`/`bpc`/`bp`, ARexx scripts (incl. live `REXX:theme_switch.rexx`), **`BoingBall`**, **`BOBsDemo`**, and **`PascalSprites`**.
- **Full Source Tree (Synced with Main X64):** Includes `AmigaWeb 2.0`, `AmigaPDF 2.0`, `AiXHelp 1.0`, Klatt-80 5-formant `narrator.device`, upgraded Web DataTypes, 25 Aminet `.library` ports, and 10 PDF manuals (buildable for x86_64 via `KarlSheldon/AI-X`).

---

## Building from Source (Ubuntu 24.04 / Linux)

### 1. Install Dependencies
```bash
sudo apt-get update && sudo apt-get install -y \
  clang lld python3 parted nodejs
```
Also requires `kickstart31.rom`, `kickstart31_ext.rom`, `fs_host_tool`, and `m68k-sysroot` built in `/home/antigravity/AmigaDev/build/`.

### 2. Build `aixweb.wasm` & `amigasys_web.img`
```bash
git clone https://github.com/KarlSheldon/Ai-X-Web.git
cd Ai-X-Web
bash scripts/build_aix_web.sh
```
Outputs `web/assets/{aixweb.wasm,kickstart31.rom,kickstart31_ext.rom,amigasys_web.img,manifest.json,SHA256SUMS}` (git-ignored).

### 3. Verify & Run Locally
```bash
# Automated Node.js verification (boot, shell, framebuffer, AiXAsm, 0 MMU faults)
node scripts/test_aix_web_node.mjs

# Launch zero-dependency localhost web server
python3 web/serve.py 8080
```
Open `http://localhost:8080/` (or `http://localhost:8080/?autoboot=1`) in Chrome, Edge, Firefox, or Safari.

See [`docs/WEBASSEMBLY_DEPLOY.md`](docs/WEBASSEMBLY_DEPLOY.md) for GitHub Pages, Cloudflare Pages, Netlify, Nginx, and Apache deployment instructions, and [`README_AI_X_WEB.md`](README_AI_X_WEB.md) for quick reference.
