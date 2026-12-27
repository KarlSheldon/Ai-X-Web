#!/usr/bin/env node
/**
 * Automated Node.js verification harness for Ai-X-Web (aixweb.wasm + Kickstart ROMs + PFS3 disk).
 * Boots 1024x768, verifies Ai XBench 64 v0.7 + Ai X Shell prompt + framebuffer,
 * runs AmigaDOS commands + AiXAsm 1.0 assemble & execute, asserts 0 MMU faults.
 */
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const assetsDir = path.join(rootDir, "web", "assets");
const SECTOR_SIZE = 512;

function loadAsset(name) {
  const p = path.join(assetsDir, name);
  if (!fs.existsSync(p)) throw new Error(`Missing asset: ${p}`);
  return new Uint8Array(fs.readFileSync(p));
}

const wasmBytes = loadAsset("aixweb.wasm");
const romBytes = loadAsset("kickstart31.rom");
const extBytes = loadAsset("kickstart31_ext.rom");
const diskBytes = loadAsset("amigasys_web.img");

let serial = "";
let wasmMemory = null;
let blkReads = 0;
let blkWrites = 0;

const imports = {
  env: {
    js_serial_putc(ch) {
      const c = ch & 0xff;
      if (c === 13) return;
      serial += String.fromCharCode(c);
    },
    js_now_ms() {
      return performance.now();
    },
    js_epoch_sec() {
      return (Date.now() / 1000) >>> 0;
    },
    js_blk_read(lba, count, dstPtr) {
      const off = (lba >>> 0) * SECTOR_SIZE;
      const len = (count >>> 0) * SECTOR_SIZE;
      if (off < 0 || off + len > diskBytes.length) return -1;
      new Uint8Array(wasmMemory.buffer).set(diskBytes.subarray(off, off + len), dstPtr >>> 0);
      blkReads++;
      return 0;
    },
    js_blk_write(lba, count, srcPtr) {
      const off = (lba >>> 0) * SECTOR_SIZE;
      const len = (count >>> 0) * SECTOR_SIZE;
      if (off < 0 || off + len > diskBytes.length) return -1;
      diskBytes.set(new Uint8Array(wasmMemory.buffer).subarray(srcPtr >>> 0, (srcPtr >>> 0) + len), off);
      blkWrites++;
      return 0;
    },
  },
};

const { instance } = await WebAssembly.instantiate(wasmBytes, imports);
const ex = instance.exports;
wasmMemory = ex.memory;

const mem = new Uint8Array(wasmMemory.buffer);
mem.set(romBytes, ex.wasm_get_rom_buf() >>> 0);
mem.set(extBytes, ex.wasm_get_ext_buf() >>> 0);

const diskSectors = (diskBytes.length / SECTOR_SIZE) >>> 0;
const tStart = performance.now();
const bootRc = ex.wasm_boot(1024, 768, diskSectors, romBytes.length, extBytes.length);
if (bootRc !== 0) {
  throw new Error(`wasm_boot failed: rc=${bootRc}`);
}

function sendLine(line) {
  const s = `${line}\r`;
  for (let i = 0; i < s.length; i++) {
    ex.wasm_push_serial_rx(s.charCodeAt(i) & 0xff);
  }
}

function stepUntil(predicate, maxMs, label) {
  const deadline = performance.now() + maxMs;
  while (performance.now() < deadline) {
    for (let i = 0; i < 4; i++) {
      const st = ex.wasm_step(50000);
      if (st !== 0) throw new Error(`CPU halted while waiting for: ${label} (st=${st})`);
    }
    if (predicate()) return true;
  }
  return false;
}

const okBoot = stepUntil(
  () => serial.includes("Ai XBench 64 v0.7 active!") && serial.includes("1.SYS:>"),
  90000,
  "Ai XBench 64 v0.7 boot & Shell prompt"
);
const bootMs = performance.now() - tStart;
if (!okBoot) {
  console.error("--- SERIAL TAIL ON BOOT TIMEOUT ---\n" + serial.slice(-2500));
  process.exit(1);
}

console.log(`[PASS] Booted to Ai XBench 64 v0.7 + 1.SYS:> in ${(bootMs / 1000).toFixed(2)}s`);

/* Inspect framebuffer */
const fbW = ex.wasm_fb_width() >>> 0;
const fbH = ex.wasm_fb_height() >>> 0;
const fbPtr = ex.wasm_fb_ptr() >>> 0;
const fbView = new Uint32Array(wasmMemory.buffer, fbPtr, fbW * fbH);
const colorSet = new Set();
let nonZero = 0;
for (let i = 0; i < fbView.length; i += 17) {
  const px = fbView[i] >>> 0;
  if (px !== 0) nonZero++;
  if (colorSet.size < 64) colorSet.add(px);
}
console.log(`[FB] ${fbW}x${fbH} dirty=${ex.wasm_fb_dirty()} sampledNonZero=${nonZero} uniqueColors>=${colorSet.size}`);
if (fbW !== 1024 || fbH !== 768 || colorSet.size < 4) {
  throw new Error(`Framebuffer looks blank/unexpected (${fbW}x${fbH}, colors=${colorSet.size})`);
}

/* Run shell commands & AiXAsm 1.0 smoke test */
function runCmd(cmd, expectText, timeoutMs = 45000) {
  const mark = serial.length;
  sendLine(cmd);
  const ok = stepUntil(() => {
    const chunk = serial.slice(mark);
    if (expectText && !chunk.includes(expectText)) return false;
    return chunk.includes("1.SYS:>") || chunk.lastIndexOf(":>") > 0;
  }, timeoutMs, `command: ${cmd}`);
  const out = serial.slice(mark).trim();
  if (!ok) {
    console.error(`[FAIL] Command timed out: ${cmd}\nOutput:\n${out.slice(-1500)}`);
    process.exit(1);
  }
  console.log(`[CMD OK] ${cmd}`);
  return out;
}

const vOut = runCmd("Version", "Kickstart");
const aOut = runCmd("Avail", "Available");
const dOut = runCmd("Dir SYS:Examples/Asm", "hello_dos.asm");
runCmd("/usr/bin/aixasm --assemble /sys/Examples/Asm/hello_dos.asm -o /tmp/web_hello", "");
const hOut = runCmd("/tmp/web_hello", "Hello from AiXAsm 1.0 MC68060 Assembler!");

const mmuFaults = (serial.match(/\[68060 MMU FAULT\]/g) || []).length;
const stPtr = ex.wasm_get_stats_ptr() >>> 0;
const st = new Uint32Array(wasmMemory.buffer, stPtr, 10);
const totalInsns = (BigInt(st[3] >>> 0) << 32n) | BigInt(st[2] >>> 0);
const elapsedMs = performance.now() - tStart;
const mips = Number(totalInsns) / (elapsedMs * 1000);

console.log("\n=== Ai-X-Web Node.js Verification Summary ===");
console.log(`Version   : ${vOut.split("\n").find((l) => l.includes("Kickstart")) || vOut.slice(0, 120)}`);
console.log(`Avail     : ${(aOut.split("\n").find((l) => l.includes("Total")) || "").trim()}`);
console.log(`Examples  : ${dOut.includes("hello_dos.asm") ? "hello_dos.asm present" : "MISSING"}`);
console.log(`AiXAsm    : ${hOut.includes("Hello from AiXAsm 1.0 MC68060 Assembler!") ? "PASS" : "FAIL"}`);
console.log(`Stats     : insns=${totalInsns} elapsed=${(elapsedMs / 1000).toFixed(2)}s avgMIPS=${mips.toFixed(2)} MMU=${st[4] ? "ON" : "OFF"}`);
console.log(`Disk I/O  : reads=${blkReads} writes=${blkWrites} (kernel=${st[8]}/${st[9]})`);
console.log(`MMU_FAULTS=${mmuFaults}`);

if (mmuFaults !== 0) {
  console.error("ERROR: Detected 68060 MMU faults!");
  process.exit(1);
}
console.log("ALL_NODE_CHECKS_PASSED");
