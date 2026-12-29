/* Ai-X-Web Browser Runtime — ES Module
 * Loads freestanding aixweb.wasm + Kickstart ROMs + PFS3 AmigaSys disk image.
 * Zero external dependencies / zero CDN.
 */

const SECTOR_SIZE = 512;
const FRAME_BUDGET_MS = 14.0;
const SLICE_INSNS = 25000;
const MAX_TERM_CHARS = 180000;

/* KeyboardEvent.code -> Amiga rawkey table (US/ISO layout) */
const CODE_TO_RAWKEY = {
  Backquote: 0x00, Digit1: 0x01, Digit2: 0x02, Digit3: 0x03, Digit4: 0x04,
  Digit5: 0x05, Digit6: 0x06, Digit7: 0x07, Digit8: 0x08, Digit9: 0x09,
  Digit0: 0x0a, Minus: 0x0b, Equal: 0x0c, Backslash: 0x0d,
  Numpad0: 0x0f,
  KeyQ: 0x10, KeyW: 0x11, KeyE: 0x12, KeyR: 0x13, KeyT: 0x14,
  KeyY: 0x15, KeyU: 0x16, KeyI: 0x17, KeyO: 0x18, KeyP: 0x19,
  BracketLeft: 0x1a, BracketRight: 0x1b,
  Numpad1: 0x1d, Numpad2: 0x1e, Numpad3: 0x1f,
  KeyA: 0x20, KeyS: 0x21, KeyD: 0x22, KeyF: 0x23, KeyG: 0x24,
  KeyH: 0x25, KeyJ: 0x26, KeyK: 0x27, KeyL: 0x28, Semicolon: 0x29,
  Quote: 0x2a,
  Numpad4: 0x2d, Numpad5: 0x2e, Numpad6: 0x2f,
  IntlBackslash: 0x30,
  KeyZ: 0x31, KeyX: 0x32, KeyC: 0x33, KeyV: 0x34, KeyB: 0x35,
  KeyN: 0x36, KeyM: 0x37, Comma: 0x38, Period: 0x39, Slash: 0x3a,
  NumpadDecimal: 0x3c, Numpad7: 0x3d, Numpad8: 0x3e, Numpad9: 0x3f,
  Space: 0x40, Backspace: 0x41, Tab: 0x42, NumpadEnter: 0x43,
  Enter: 0x44, Escape: 0x45, Delete: 0x46,
  NumpadSubtract: 0x4a,
  ArrowUp: 0x4c, ArrowDown: 0x4d, ArrowRight: 0x4e, ArrowLeft: 0x4f,
  F1: 0x50, F2: 0x51, F3: 0x52, F4: 0x53, F5: 0x54,
  F6: 0x55, F7: 0x56, F8: 0x57, F9: 0x58, F10: 0x59,
  NumpadDivide: 0x5c, NumpadMultiply: 0x5d, NumpadAdd: 0x5e,
  Home: 0x5f, End: 0x5f,
  ShiftLeft: 0x60, ShiftRight: 0x61, CapsLock: 0x62,
  ControlLeft: 0x63, ControlRight: 0x63,
  AltLeft: 0x64, AltRight: 0x65,
  MetaLeft: 0x66, MetaRight: 0x67,
};

const SPECIAL_ASCII = {
  Enter: 13, NumpadEnter: 13,
  Backspace: 8, Tab: 9, Escape: 27, Delete: 127,
  Space: 32,
};

/* DOM refs */
const $ = (id) => document.getElementById(id);
const landingEl = $("landing");
const runtimeEl = $("runtime");
const bootBtn = $("bootBtn");
const resSelect = $("resSelect");
const crtToggle = $("crtToggle");
const termAutoToggle = $("termAutoToggle");
const localDiskInput = $("localDiskInput");
const localDiskName = $("localDiskName");
const runtimeDiskInput = $("runtimeDiskInput");
const progressWrap = $("progressWrap");
const progressLabel = $("progressLabel");
const progressPct = $("progressPct");
const progressFill = $("progressFill");
const errorBox = $("errorBox");

const canvas = $("screen");
const canvasFrame = $("canvasFrame");
const ctx = canvas.getContext("2d", { alpha: false });
const statusDot = $("statusDot");
const statFps = $("statFps");
const statMips = $("statMips");
const statPc = $("statPc");
const statMmu = $("statMmu");
const statDisk = $("statDisk");

const btnReboot = $("btnReboot");
const btnScanlines = $("btnScanlines");
const btnSaveDisk = $("btnSaveDisk");
const btnLoadDisk = $("btnLoadDisk");
const btnTermToggle = $("btnTermToggle");
const btnFullscreen = $("btnFullscreen");
const btnClearTerm = $("btnClearTerm");
const terminalDrawer = $("terminalDrawer");
const termLog = $("termLog");
const termForm = $("termForm");
const termInput = $("termInput");

/* Runtime state */
let cachedAssets = {
  wasmBytes: null,
  romBytes: null,
  extBytes: null,
  diskBytes: null,
  diskSourceName: "assets/amigasys_web.img",
};
let pendingLocalDiskFile = null;

let wasmInstance = null;
let wasmMemory = null;
let wasmExports = null;
let rafId = 0;
let running = false;
let fbW = 1024;
let fbH = 768;
let lastDirty = 0xFFFFFFFF;
let mouseButtons = 0;
let serialText = "";
let serialPending = "";
let serialFlushScheduled = false;

let fpsFrames = 0;
let lastStatTime = 0;
let lastInsnsTotal = 0n;
let bootEpochErrorCount = 0;

/* ==================== Helpers ==================== */
function setProgress(label, pct) {
  progressWrap.classList.remove("hidden");
  progressLabel.textContent = label;
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  progressPct.textContent = `${clamped}%`;
  progressFill.style.width = `${clamped}%`;
}

function showError(msg) {
  errorBox.textContent = msg;
  errorBox.classList.remove("hidden");
}

function clearError() {
  errorBox.classList.add("hidden");
  errorBox.textContent = "";
}

function flushSerial() {
  serialFlushScheduled = false;
  if (!serialPending) return;
  serialText += serialPending;
  serialPending = "";
  if (serialText.length > MAX_TERM_CHARS) {
    serialText = serialText.slice(serialText.length - MAX_TERM_CHARS);
  }
  termLog.textContent = serialText;
  termLog.scrollTop = termLog.scrollHeight;
}

function appendSerialChar(code) {
  const ch = code & 0xff;
  if (ch === 13) return; /* CR ignored; LF handles newlines */
  if (ch === 8) {
    if (serialPending.length > 0) serialPending = serialPending.slice(0, -1);
    else if (serialText.length > 0) serialText = serialText.slice(0, -1);
  } else if (ch === 10 || (ch >= 32 && ch <= 126)) {
    serialPending += String.fromCharCode(ch);
  }
  if (!serialFlushScheduled) {
    serialFlushScheduled = true;
    setTimeout(flushSerial, 25);
  }
}

function sendSerialString(str) {
  if (!wasmExports) return;
  for (let i = 0; i < str.length; i++) {
    wasmExports.wasm_push_serial_rx(str.charCodeAt(i) & 0xff);
  }
}

function sendSerialLine(line) {
  sendSerialString(`${line}\r`);
}

async function fetchBytesWithProgress(url, onChunk) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  const total = Number(res.headers.get("content-length") || 0);
  if (!res.body || !res.body.getReader) {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (onChunk) onChunk(buf.length, total || buf.length);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    if (onChunk) onChunk(loaded, total || loaded);
  }
  const out = new Uint8Array(loaded);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

async function loadAssetsIfNeeded() {
  let manifest = null;
  try {
    const mRes = await fetch("assets/manifest.json");
    if (mRes.ok) manifest = await mRes.json();
  } catch (_) { /* optional */ }

  const wasmPath = manifest?.files?.wasm?.path || "assets/aixweb.wasm";
  const romPath = manifest?.files?.rom?.path || "assets/kickstart31.rom";
  const extPath = manifest?.files?.ext?.path || "assets/kickstart31_ext.rom";
  const diskPath = manifest?.files?.disk?.path || "assets/amigasys_web.img";

  const expectedTotal =
    (manifest?.files?.wasm?.bytes || 400000) +
    (manifest?.files?.rom?.bytes || 524288) +
    (manifest?.files?.ext?.bytes || 1572864) +
    (pendingLocalDiskFile ? pendingLocalDiskFile.size : (manifest?.files?.disk?.bytes || 25000000));

  let doneBytes = 0;
  const report = (label, cur, tot) => {
    const overall = ((doneBytes + cur) / Math.max(1, expectedTotal)) * 100;
    setProgress(`${label} (${((doneBytes + cur) / 1048576).toFixed(1)} MiB)`, overall);
  };

  if (!cachedAssets.wasmBytes) {
    cachedAssets.wasmBytes = await fetchBytesWithProgress(wasmPath, (c, t) => report("Loading aixweb.wasm", c, t));
    doneBytes += cachedAssets.wasmBytes.length;
  } else {
    doneBytes += cachedAssets.wasmBytes.length;
  }

  if (!cachedAssets.romBytes) {
    cachedAssets.romBytes = await fetchBytesWithProgress(romPath, (c, t) => report("Loading Kickstart ROM", c, t));
    doneBytes += cachedAssets.romBytes.length;
  } else {
    doneBytes += cachedAssets.romBytes.length;
  }

  if (!cachedAssets.extBytes) {
    cachedAssets.extBytes = await fetchBytesWithProgress(extPath, (c, t) => report("Loading Extended ROM", c, t));
    doneBytes += cachedAssets.extBytes.length;
  } else {
    doneBytes += cachedAssets.extBytes.length;
  }

  if (pendingLocalDiskFile) {
    setProgress(`Reading local disk: ${pendingLocalDiskFile.name}`, 92);
    cachedAssets.diskBytes = new Uint8Array(await pendingLocalDiskFile.arrayBuffer());
    cachedAssets.diskSourceName = pendingLocalDiskFile.name;
    pendingLocalDiskFile = null;
  } else if (!cachedAssets.diskBytes) {
    cachedAssets.diskBytes = await fetchBytesWithProgress(diskPath, (c, t) => report("Loading AmigaSys PFS3 disk", c, t));
    cachedAssets.diskSourceName = diskPath;
  }

  setProgress("Instantiating WebAssembly microkernel…", 100);
}

/* ==================== Wasm Imports & Instantiation ==================== */
function makeImports() {
  return {
    env: {
      js_serial_putc(ch) {
        appendSerialChar(ch);
      },
      js_now_ms() {
        return performance.now();
      },
      js_epoch_sec() {
        return (Date.now() / 1000) >>> 0;
      },
      js_blk_read(lba, count, dstPtr) {
        const disk = cachedAssets.diskBytes;
        if (!disk || !wasmMemory) return -1;
        const offset = (lba >>> 0) * SECTOR_SIZE;
        const len = (count >>> 0) * SECTOR_SIZE;
        if (offset < 0 || offset + len > disk.length) return -1;
        const mem = new Uint8Array(wasmMemory.buffer);
        mem.set(disk.subarray(offset, offset + len), dstPtr >>> 0);
        return 0;
      },
      js_blk_write(lba, count, srcPtr) {
        const disk = cachedAssets.diskBytes;
        if (!disk || !wasmMemory) return -1;
        const offset = (lba >>> 0) * SECTOR_SIZE;
        const len = (count >>> 0) * SECTOR_SIZE;
        if (offset < 0 || offset + len > disk.length) return -1;
        const mem = new Uint8Array(wasmMemory.buffer);
        disk.set(mem.subarray(srcPtr >>> 0, (srcPtr >>> 0) + len), offset);
        return 0;
      },
    },
  };
}

async function instantiateKernel() {
  const imports = makeImports();
  /* Prefer streaming instantiation when possible; gracefully fall back to ArrayBuffer. */
  if (typeof WebAssembly.instantiateStreaming === "function" && !cachedAssets.wasmBytes) {
    const res = await fetch("assets/aixweb.wasm");
    try {
      const { instance } = await WebAssembly.instantiateStreaming(res, imports);
      return instance;
    } catch (_) {
      /* MIME mismatch fallback handled below */
    }
  }
  const { instance } = await WebAssembly.instantiate(cachedAssets.wasmBytes, imports);
  return instance;
}

function stopLoop() {
  running = false;
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
}

function blitFramebuffer() {
  if (!wasmExports || !wasmMemory) return;
  const dirty = wasmExports.wasm_fb_dirty() >>> 0;
  if (dirty === lastDirty) return;
  lastDirty = dirty;

  const w = wasmExports.wasm_fb_width() >>> 0;
  const h = wasmExports.wasm_fb_height() >>> 0;
  const ptr = wasmExports.wasm_fb_ptr() >>> 0;
  if (!w || !h || !ptr) return;

  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    fbW = w;
    fbH = h;
  }

  const byteLen = w * h * 4;
  if (ptr + byteLen > wasmMemory.buffer.byteLength) return;
  const view = new Uint8ClampedArray(wasmMemory.buffer, ptr, byteLen);
  ctx.putImageData(new ImageData(view, w, h), 0, 0);
}

function updateStats(now) {
  if (!wasmExports || !wasmMemory) return;
  const dt = now - lastStatTime;
  if (dt < 500) return;

  const ptr = wasmExports.wasm_get_stats_ptr() >>> 0;
  const st = new Uint32Array(wasmMemory.buffer, ptr, 10);
  const pc = st[0] >>> 0;
  const insns = (BigInt(st[3] >>> 0) << 32n) | BigInt(st[2] >>> 0);
  const mmuOn = (st[4] >>> 0) !== 0;
  const halted = (st[6] >>> 0) !== 0;
  const reads = st[8] >>> 0;
  const writes = st[9] >>> 0;

  const fps = Math.round((fpsFrames * 1000) / dt);
  const deltaInsns = insns >= lastInsnsTotal ? Number(insns - lastInsnsTotal) : 0;
  const mips = (deltaInsns / (dt * 1000)).toFixed(2);

  statFps.textContent = String(fps);
  statMips.textContent = mips;
  statPc.textContent = pc.toString(16).toUpperCase().padStart(8, "0");
  statMmu.textContent = mmuOn ? "ON" : "OFF";
  statDisk.textContent = `${reads}/${writes}`;
  statusDot.classList.toggle("halted", halted);

  fpsFrames = 0;
  lastStatTime = now;
  lastInsnsTotal = insns;
}

function frameTick(now) {
  if (!running) return;
  const t0 = performance.now();
  let halted = false;
  try {
    do {
      const st = wasmExports.wasm_step(SLICE_INSNS);
      if (st !== 0) {
        halted = true;
        break;
      }
    } while (performance.now() - t0 < FRAME_BUDGET_MS);

    blitFramebuffer();
    fpsFrames++;
    updateStats(now);
  } catch (err) {
    bootEpochErrorCount++;
    appendSerialChar(10);
    serialPending += `[HOST ERROR] ${err?.message || err}\n`;
    flushSerial();
    running = false;
    statusDot.classList.add("halted");
    return;
  }

  if (halted) {
    statusDot.classList.add("halted");
    running = false;
    flushSerial();
    return;
  }
  rafId = requestAnimationFrame(frameTick);
}

async function startBoot(preserveDisk = true) {
  if (window.location.protocol === "file:") {
    showError(
      "Cannot boot from file:// — browsers block fetch() and WebAssembly on local files. " +
      "Run `python3 serve.py 8080` inside the web/ folder and open http://localhost:8080/."
    );
    return;
  }
  stopLoop();
  clearError();
  bootBtn.disabled = true;

  try {
    if (!preserveDisk) {
      cachedAssets.diskBytes = null;
    }
    await loadAssetsIfNeeded();

    const [wStr, hStr] = resSelect.value.split("x");
    fbW = Number(wStr) || 1024;
    fbH = Number(hStr) || 768;

    wasmInstance = await instantiateKernel();
    wasmExports = wasmInstance.exports;
    wasmMemory = wasmExports.memory;

    const romPtr = wasmExports.wasm_get_rom_buf() >>> 0;
    const extPtr = wasmExports.wasm_get_ext_buf() >>> 0;
    const mem = new Uint8Array(wasmMemory.buffer);
    mem.set(cachedAssets.romBytes, romPtr);
    mem.set(cachedAssets.extBytes, extPtr);

    const diskSectors = (cachedAssets.diskBytes.length / SECTOR_SIZE) >>> 0;
    serialText = "";
    serialPending = "";
    termLog.textContent = "";
    lastDirty = 0xFFFFFFFF;
    lastInsnsTotal = 0n;
    fpsFrames = 0;
    bootEpochErrorCount = 0;
    mouseButtons = 0;
    lastMouseX = -1;
    lastMouseY = -1;
    lastMouseBtns = -1;

    canvas.width = fbW;
    canvas.height = fbH;

    /* Switch UI to runtime */
    landingEl.classList.add("hidden");
    runtimeEl.classList.remove("hidden");
    document.body.classList.add("running");
    applyCrt(crtToggle.checked);
    setTerminalOpen(termAutoToggle.checked);

    const rc = wasmExports.wasm_boot(
      fbW,
      fbH,
      diskSectors,
      cachedAssets.romBytes.length,
      cachedAssets.extBytes.length
    );
    if (rc !== 0) {
      throw new Error(`wasm_boot() returned error code ${rc}`);
    }

    blitFramebuffer();
    flushSerial();
    lastStatTime = performance.now();
    running = true;
    rafId = requestAnimationFrame(frameTick);
    canvas.focus({ preventScroll: true });
  } catch (err) {
    console.error("Ai-X-Web boot failed:", err);
    runtimeEl.classList.add("hidden");
    landingEl.classList.remove("hidden");
    document.body.classList.remove("running");
    showError(`Boot failed: ${err?.message || err}`);
  } finally {
    bootBtn.disabled = false;
  }
}

/* ==================== UI Controls & Input ==================== */
function applyCrt(enabled) {
  canvasFrame.classList.toggle("crt", enabled);
  btnScanlines.classList.toggle("active", enabled);
}

function setTerminalOpen(open) {
  terminalDrawer.classList.toggle("hidden", !open);
  btnTermToggle.classList.toggle("active", open);
}

function modsFromEvent(ev) {
  let m = 0;
  if (ev.shiftKey) m |= 0x01;
  if (ev.ctrlKey) m |= 0x02;
  if (ev.altKey) m |= 0x04;
  if (ev.metaKey) m |= 0x08;
  return m;
}

function asciiFromEvent(ev) {
  if (ev.code in SPECIAL_ASCII) return SPECIAL_ASCII[ev.code];
  if (ev.key && ev.key.length === 1) {
    const c = ev.key.charCodeAt(0);
    if (c >= 32 && c <= 126) return ev.ctrlKey ? (c & 0x1f) : c;
  }
  return 0;
}

function isTypingInForm(target) {
  if (!target) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

function canvasPoint(ev) {
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
  const fx = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
  const fy = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
  /* Intuition UK_HID_MOUSE_ABS expects USB tablet normalized 0..32767 coordinates */
  return {
    x: Math.round(fx * 32767),
    y: Math.round(fy * 32767),
  };
}

function buttonBit(button) {
  if (button === 0) return 0x01; /* LMB */
  if (button === 2) return 0x02; /* RMB */
  if (button === 1) return 0x04; /* MMB */
  return 0;
}

/* Events */
bootBtn.addEventListener("click", () => startBoot(true));
btnReboot.addEventListener("click", () => startBoot(true));
btnScanlines.addEventListener("click", () => {
  const next = !canvasFrame.classList.contains("crt");
  crtToggle.checked = next;
  applyCrt(next);
});
btnTermToggle.addEventListener("click", () => {
  setTerminalOpen(terminalDrawer.classList.contains("hidden"));
});
btnClearTerm.addEventListener("click", () => {
  serialText = "";
  serialPending = "";
  termLog.textContent = "";
});
btnFullscreen.addEventListener("click", () => {
  if (!document.fullscreenElement) {
    runtimeEl.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.().catch(() => {});
  }
});
btnSaveDisk.addEventListener("click", () => {
  if (!cachedAssets.diskBytes) return;
  const blob = new Blob([cachedAssets.diskBytes], { type: "application/octet-stream" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "amigasys_web_snapshot.img";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
});
btnLoadDisk.addEventListener("click", () => runtimeDiskInput.click());

localDiskInput.addEventListener("change", () => {
  const file = localDiskInput.files?.[0] || null;
  pendingLocalDiskFile = file;
  localDiskName.textContent = file
    ? `Selected: ${file.name} (${(file.size / 1048576).toFixed(1)} MiB)`
    : "Default: assets/amigasys_web.img";
});

runtimeDiskInput.addEventListener("change", async () => {
  const file = runtimeDiskInput.files?.[0] || null;
  if (!file) return;
  pendingLocalDiskFile = file;
  await startBoot(true);
});

termForm.addEventListener("submit", (ev) => {
  ev.preventDefault();
  const cmd = termInput.value;
  termInput.value = "";
  sendSerialLine(cmd);
});

document.querySelectorAll(".btn-chip[data-cmd]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const raw = btn.getAttribute("data-cmd");
    if (!raw) return;
    const cmds = raw.split(";;").map((s) => s.trim()).filter(Boolean);
    cmds.forEach((cmd, idx) => {
      if (idx === 0) sendSerialLine(cmd);
      else setTimeout(() => sendSerialLine(cmd), idx * 450);
    });
  });
});

window.addEventListener("keydown", (ev) => {
  if (runtimeEl.classList.contains("hidden")) {
    if (
      ev.key === "Enter" &&
      !ev.repeat &&
      !bootBtn.disabled &&
      !(ev.target && ["BUTTON", "SELECT", "INPUT", "TEXTAREA", "LABEL", "A"].includes(ev.target.tagName))
    ) {
      ev.preventDefault();
      startBoot(true);
    }
    return;
  }
  if (!wasmExports || isTypingInForm(ev.target)) return;
  const rawkey = CODE_TO_RAWKEY[ev.code];
  if (rawkey === undefined) return;
  if (["Tab", "Backspace", "Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(ev.code)) {
    ev.preventDefault();
  }
  wasmExports.wasm_push_key(rawkey, asciiFromEvent(ev), 1, modsFromEvent(ev));
});

window.addEventListener("keyup", (ev) => {
  if (!wasmExports || runtimeEl.classList.contains("hidden") || isTypingInForm(ev.target)) return;
  const rawkey = CODE_TO_RAWKEY[ev.code];
  if (rawkey === undefined) return;
  wasmExports.wasm_push_key(rawkey, 0, 0, modsFromEvent(ev));
});

let lastMouseX = -1, lastMouseY = -1, lastMouseBtns = -1;

function pushMouse(ev) {
  if (!wasmExports) return;
  const pt = canvasPoint(ev);
  if (pt.x === lastMouseX && pt.y === lastMouseY && mouseButtons === lastMouseBtns) return;
  lastMouseX = pt.x;
  lastMouseY = pt.y;
  lastMouseBtns = mouseButtons;
  wasmExports.wasm_push_mouse_abs(pt.x, pt.y, mouseButtons);
}

canvas.addEventListener("mousemove", (ev) => {
  if (!wasmExports) return;
  mouseButtons = (ev.buttons & 0x07);
  pushMouse(ev);
});

canvas.addEventListener("mousedown", (ev) => {
  if (!wasmExports) return;
  ev.preventDefault();
  canvas.focus({ preventScroll: true });
  mouseButtons = (ev.buttons & 0x07) | buttonBit(ev.button);
  pushMouse(ev);
});

window.addEventListener("mouseup", (ev) => {
  if (!wasmExports || mouseButtons === 0) return;
  mouseButtons &= ~buttonBit(ev.button);
  pushMouse(ev);
});

canvas.addEventListener("contextmenu", (ev) => ev.preventDefault());

/* Read-only diagnostic helper for automated testing */
window.__aixWeb = {
  getState() {
    return {
      running,
      fbW,
      fbH,
      lastDirty,
      errorCount: bootEpochErrorCount,
      diskName: cachedAssets.diskSourceName,
      serialTail: (serialText + serialPending).slice(-4000),
    };
  },
  sendSerial(line) {
    sendSerialLine(line);
  },
  boot() {
    return startBoot(true);
  },
};

/* Optional ?autoboot=1 support */
const params = new URLSearchParams(window.location.search);
if (params.get("autoboot") === "1") {
  startBoot(true);
}
