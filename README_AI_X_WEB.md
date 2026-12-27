# Ai-X-Web (WebAssembly / JavaScript / HTML Fork)

**Ai-X-Web** is the 3rd fork of the Ai X project: a self-contained, zero-CDN browser edition of **Ai XBench 64 v0.7** / **Ai X Rom v.07** / **Ai X Shell** (compatible with Workbench 40.42 / Kickstart 40.68 / AmigaDOS 3.1 & 3.2) ready to run on `localhost` or deploy to any static web host.

## What Is Included

- `web/index.html` — Landing & boot portal with resolution picker (`1024×768` / `800×600`), CRT scanlines toggle, optional local `.img`/`.hdf` disk override, `?autoboot=1`, live `<canvas>` display, and collapsible **Ai X Shell** serial console drawer.
- `web/aix_web.js` — Zero-dependency ES module runtime using `WebAssembly.instantiateStreaming` (with `ArrayBuffer` fallback), cooperative `requestAnimationFrame` execution loop, zero-copy `ImageData` canvas blits gated on `wasm_fb_dirty()`, Amiga rawkey/ASCII keyboard + mouse mapping, serial RX input, and disk snapshot download.
- `web/style.css` — Self-contained dark-glass styling (zero external CDNs or web fonts).
- `web/serve.py` — Zero-dependency Python 3 server (`application/wasm` MIME type configured).
- `web/assets/` — Built artifacts:
  - `aixweb.wasm` — Freestanding `wasm32` microkernel + full clean-room MC68060 CPU, 80-bit FPU, MMU & `PV_HMEM`
  - `kickstart31.rom` & `kickstart31_ext.rom` — **Ai X Rom v.07** ROM images
  - `amigasys_web.img` — Compact MBR + PFS3 `AmigaSys` disk image with **Ai XBench 64 v0.7**, **Ai X Shell**, `/lib/{ld.so.1,libc.so.6}`, **AiXAsm 1.0**, **SysSpeed**, **AmiDock**, **Borland Pascal IDE**, 98 `.i` includes, and 6 `.asm` examples
  - `manifest.json` & `SHA256SUMS`

## Quick Start on Localhost

```bash
cd web
python3 serve.py 8080
```

Then open `http://localhost:8080/` in a modern browser (Chrome, Edge, Firefox, or Safari) and click **Enter & Boot Ai XBench 64 v0.7**.

Use `http://localhost:8080/?autoboot=1` to skip the landing page and boot immediately.

## Building from Source

Requires `clang` (with `--target=wasm32`), `wasm-ld`, `python3`, `parted`, and the host `fs_host_tool` from `AmigaDev`.

```bash
bash scripts/build_aix_web.sh
node scripts/test_aix_web_node.mjs
```

## Static Web Hosting

See [docs/WEBASSEMBLY_DEPLOY.md](docs/WEBASSEMBLY_DEPLOY.md) for deployment instructions covering GitHub Pages, Cloudflare Pages, Netlify, Nginx, and Apache.
