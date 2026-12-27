#!/usr/bin/env python3
"""Headless Chromium E2E verification for Ai-X-Web against web/serve.py."""
import os
import sys
import time
import urllib.request
import subprocess
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ARTIFACTS = "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/d8bd53ff-e5ed-4be8-92d2-afbf225f6b5d"
LANDING_PNG = os.path.join(ARTIFACTS, "aix_web_landing.png")
WORKBENCH_PNG = os.path.join(ARTIFACTS, "aix_web_browser_workbench.png")
URL = os.environ.get("AIX_WEB_URL", "http://127.0.0.1:8088/")


def wait_server(url, timeout=10.0):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            with urllib.request.urlopen(url, timeout=2) as r:
                if r.status == 200:
                    return True
        except Exception:
            time.sleep(0.25)
    return False


def main():
    proc = None
    url = URL
    if not wait_server(url, timeout=1.5):
        port = "8089"
        url = f"http://127.0.0.1:{port}/"
        proc = subprocess.Popen(
            [sys.executable, os.path.join(ROOT, "web", "serve.py"), port],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        if not wait_server(url, timeout=10.0):
            proc.terminate()
            raise RuntimeError(f"Failed to start serve.py on {url}")

    console_errors = []
    page_errors = []
    http_errors = []

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                headless=True,
                executable_path="/usr/bin/google-chrome",
                args=["--no-sandbox", "--disable-dev-shm-usage"],
            )
            context = browser.new_context(viewport={"width": 1280, "height": 1024})
            page = context.new_page()

            page.on(
                "console",
                lambda msg: console_errors.append(msg.text) if msg.type == "error" else None,
            )
            page.on("pageerror", lambda err: page_errors.append(str(err)))
            page.on(
                "response",
                lambda res: http_errors.append(f"{res.status} {res.url}")
                if res.status >= 400
                else None,
            )

            page.goto(url, wait_until="networkidle")
            assert page.locator("h1").inner_text().strip() == "Ai XBench 64 v0.7"
            assert page.locator("#bootBtn").is_visible()
            page.screenshot(path=LANDING_PNG)
            print(f"[PASS] Landing page loaded cleanly -> {LANDING_PNG}")

            # Boot Ai XBench 64 v0.7
            t0 = time.time()
            page.click("#bootBtn")
            page.wait_for_function(
                """() => {
                    const log = document.getElementById('termLog');
                    const txt = log ? log.textContent : '';
                    return txt.includes('Ai XBench 64 v0.7 active!') && txt.includes('1.SYS:>');
                }""",
                timeout=60000,
            )
            boot_s = time.time() - t0
            print(f"[PASS] Booted to Ai XBench 64 v0.7 active! + 1.SYS:> in {boot_s:.2f}s")

            # Click Version chip
            page.click('.btn-chip[data-cmd="Version"]')
            page.wait_for_function(
                """() => {
                    const txt = document.getElementById('termLog').textContent;
                    return txt.includes('Kickstart version 40.68') && txt.includes('Workbench version 40.42');
                }""",
                timeout=20000,
            )
            print("[PASS] Version chip -> Kickstart 40.68 / Workbench 40.42")

            # Click Run AiXAsm Demo chip (sequential ;; commands)
            page.locator('.btn-chip', has_text="Run AiXAsm Demo").click()
            page.wait_for_function(
                """() => {
                    const txt = document.getElementById('termLog').textContent;
                    return txt.includes('Hello from AiXAsm 1.0 MC68060 Assembler!');
                }""",
                timeout=45000,
            )
            print("[PASS] Run AiXAsm Demo chip -> Hello from AiXAsm 1.0 MC68060 Assembler!")

            # Allow one extra second for stats & canvas settle
            page.wait_for_timeout(1000)

            # Inspect canvas framebuffer pixels
            fb = page.evaluate(
                """() => {
                    const c = document.getElementById('screen');
                    const ctx = c.getContext('2d');
                    const d = ctx.getImageData(0, 0, c.width, c.height).data;
                    const colors = new Set();
                    let nonZero = 0;
                    for (let i = 0; i < d.length; i += 4 * 17) {
                        const key = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
                        if (key !== 0) nonZero++;
                        if (colors.size < 64) colors.add(key);
                    }
                    return {
                        w: c.width,
                        h: c.height,
                        nonZero,
                        uniqueColors: colors.size,
                        fps: document.getElementById('statFps').textContent,
                        mips: document.getElementById('statMips').textContent,
                        pc: document.getElementById('statPc').textContent,
                        mmu: document.getElementById('statMmu').textContent,
                        disk: document.getElementById('statDisk').textContent,
                        serial: document.getElementById('termLog').textContent,
                    };
                }"""
            )

            mmu_faults = fb["serial"].count("[68060 MMU FAULT]")
            page.screenshot(path=WORKBENCH_PNG)

            print(
                f"[FB] {fb['w']}x{fb['h']} nonZero={fb['nonZero']} uniqueColors>={fb['uniqueColors']}"
            )
            print(
                f"[STATS] FPS={fb['fps']} MIPS={fb['mips']} PC={fb['pc']} MMU={fb['mmu']} Disk={fb['disk']}"
            )
            print(
                f"[ERRORS] console={len(console_errors)} page={len(page_errors)} http={len(http_errors)} mmu_faults={mmu_faults}"
            )

            if console_errors:
                print("Console errors:", console_errors)
            if page_errors:
                print("Page errors:", page_errors)
            if http_errors:
                print("HTTP errors:", http_errors)

            assert fb["w"] == 1024 and fb["h"] == 768 and fb["uniqueColors"] >= 4
            assert len(console_errors) == 0, f"Console errors: {console_errors}"
            assert len(page_errors) == 0, f"Page errors: {page_errors}"
            assert len(http_errors) == 0, f"HTTP errors: {http_errors}"
            assert mmu_faults == 0, f"MMU faults: {mmu_faults}"

            print(f"[PASS] Workbench screenshot -> {WORKBENCH_PNG}")
            print("ALL_BROWSER_CHECKS_PASSED")
            browser.close()
    finally:
        if proc:
            proc.terminate()
            proc.wait(timeout=5)


if __name__ == "__main__":
    main()
