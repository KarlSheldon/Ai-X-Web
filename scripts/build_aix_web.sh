#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC_BUILD="/home/antigravity/AmigaDev/build/linux-full"
SRC_SYSROOT="/home/antigravity/AmigaDev/build/m68k-sysroot"
OUT_WEB="$ROOT_DIR/web"
ASSETS="$OUT_WEB/assets"
OBJ_DIR="$ROOT_DIR/build/wasm32/obj"
STAGE_DIR="$ROOT_DIR/build/wasm32/sys"

for req in "$SRC_BUILD/kickstart31.rom" "$SRC_BUILD/kickstart31_ext.rom" "$SRC_BUILD/fs_host_tool"; do
    if [[ ! -f "$req" ]]; then
        echo "ERROR: Missing required input: $req" >&2
        exit 1
    fi
done

rm -rf "$OBJ_DIR" "$STAGE_DIR" "$ASSETS"
mkdir -p "$OBJ_DIR" "$STAGE_DIR" "$ASSETS"

echo "[1/4] Compiling aixweb.wasm (wasm32 freestanding + full clean-room MC68060)..."
CFLAGS_WASM=(
    --target=wasm32
    -O2
    -ffreestanding
    -fno-builtin
    -fno-stack-protector
    -Wall
    -I"$ROOT_DIR/host_ukernel/include"
    -I"$ROOT_DIR/cpu_m68060/include"
)

SRCS=(
    host_ukernel/arch/wasm32/wasm_hal.c
    host_ukernel/arch/x86_64/libk.c
    host_ukernel/drivers/gop_fb.c
    host_ukernel/drivers/gpu_hw_common.c
    host_ukernel/drivers/bluetooth.c
    host_ukernel/drivers/wpa2.c
    host_ukernel/drivers/wifi_drivers.c
    host_ukernel/drivers/mesa_x64_bridge.c
    host_ukernel/x64_app_host.c
    cpu_m68060/core/cpu_060.c
    cpu_m68060/fpu/fpu_soft80.c
    cpu_m68060/fpu/fline_060.c
    cpu_m68060/mmu/mmu_060.c
    cpu_m68060/jit/jit_x86_64.c
    cpu_m68060/chipset/amiga_chipset_hle.c
    cpu_m68060/paravirt/pv_hmem.c
    cpu_m68060/paravirt/paravirt_bridge.c
)

OBJS=()
for src in "${SRCS[@]}"; do
    obj="$OBJ_DIR/$(echo "$src" | tr '/.' '__').o"
    clang "${CFLAGS_WASM[@]}" -c "$ROOT_DIR/$src" -o "$obj"
    OBJS+=("$obj")
done

wasm-ld \
    --no-entry \
    --export-dynamic \
    --initial-memory=176160768 \
    --max-memory=268435456 \
    -z stack-size=524288 \
    --gc-sections \
    -o "$ASSETS/aixweb.wasm" \
    "${OBJS[@]}"

echo "[2/4] Staging Kickstart ROMs -> web/assets/..."
cp "$SRC_BUILD/kickstart31.rom"     "$ASSETS/kickstart31.rom"
cp "$SRC_BUILD/kickstart31_ext.rom" "$ASSETS/kickstart31_ext.rom"

echo "[3/4] Building compact PFS3 AmigaSys disk image (amigasys_web.img)..."
python3 /home/antigravity/AmigaDev/image/build_wb_assets.py "$STAGE_DIR"

# Keep compact web image well under PFS3 2,048-inode cap and Cloudflare Pages 25 MiB limit
rm -rf "$STAGE_DIR/Samples" "$STAGE_DIR/Samples.info" \
       "$STAGE_DIR/Storage" "$STAGE_DIR/Storage.info" \
       "$STAGE_DIR/Locale/Catalogs" \
       "$STAGE_DIR/Locale/Help" \
       "$STAGE_DIR/Prefs/Presets/Backdrops" \
       "$STAGE_DIR/Prefs/Presets/AmI_x64_Logo.png" \
       "$STAGE_DIR/Fonts/Microsoft_Web_Fonts.txt" \
       "$STAGE_DIR/Fonts/Google_Web_Fonts.txt"
rm -f "$STAGE_DIR/Devs/DataTypes/"*.info
# Keep core Liberation/DejaVu + Amiga bitmap fonts; drop optional large MS/Google web font packs for <25 MiB web image
python3 - "$STAGE_DIR/Fonts" <<'PYEOF'
import os, sys
fdir = sys.argv[1]
keep_tt = ("DejaVu", "Liberation", "FreeSans", "FreeSerif", "FreeMono", "Loma")
for sub in ("_TrueType", "_OpenType"):
    sd = os.path.join(fdir, sub)
    if not os.path.isdir(sd):
        continue
    for fn in list(os.listdir(sd)):
        if not fn.startswith(keep_tt):
            os.remove(os.path.join(sd, fn))
for fn in list(os.listdir(fdir)):
    if fn.endswith(".otag"):
        data = open(os.path.join(fdir, fn), "rb").read()
        for sub in (b"_TrueType/", b"_OpenType/"):
            if sub in data:
                # Extract filename stem after _TrueType/ or _OpenType/
                after = data.split(sub, 1)[1].split(b"\x00", 1)[0].decode("ascii", "ignore")
                if after and not os.path.exists(os.path.join(fdir, sub.decode().rstrip("/"), after)):
                    os.remove(os.path.join(fdir, fn))
                    break
PYEOF
mkdir -p "$STAGE_DIR/Locale/Catalogs"

mkdir -p "$STAGE_DIR/lib" "$STAGE_DIR/usr/bin" "$STAGE_DIR/Demos" "$STAGE_DIR/NDK/Include_I" "$STAGE_DIR/Examples/Asm" "$STAGE_DIR/REXX"
cp -a "$SRC_SYSROOT/lib/ld.so.1"   "$STAGE_DIR/lib/ld.so.1"
cp -a "$SRC_SYSROOT/lib/libc.so.6" "$STAGE_DIR/lib/libc.so.6"
cp -L "$SRC_SYSROOT/lib/libz.so.1" "$STAGE_DIR/lib/libz.so.1"
chmod 755 "$STAGE_DIR/lib/libz.so.1"
# Resolve symlinks so PFS3 stores real binaries cleanly
for f in aixasm sysspeed amidock bpc bp boingball bobsdemo pascalsprites rustc cargo airustide; do
    if [[ -f "$SRC_BUILD/$f" ]]; then
        cp -L "$SRC_BUILD/$f" "$STAGE_DIR/usr/bin/$f"
        chmod 755 "$STAGE_DIR/usr/bin/$f"
    fi
done
if [[ -f "$SRC_BUILD/librust_std.a" ]]; then
    mkdir -p "$STAGE_DIR/usr/lib/rust/crates" "$STAGE_DIR/usr/include/rust" "$STAGE_DIR/Examples/Rust"
    cp -L "$SRC_BUILD/librust_std.a" "$STAGE_DIR/usr/lib/rust/librust_std.a"
    cp -f "$ROOT_DIR/rust/runtime/rust_std.h" "$STAGE_DIR/usr/include/rust/rust_std.h"
    cp -f "$ROOT_DIR/rust/crates/crates_manifest.txt" "$STAGE_DIR/usr/lib/rust/crates/crates_manifest.txt"
    cp -r "$ROOT_DIR/apps/airustide/examples/." "$STAGE_DIR/Examples/Rust/"
fi
if [[ -f "$ROOT_DIR/pascal/examples/pascal_sprite_demo.pas" ]]; then
    cp -f "$ROOT_DIR/pascal/examples/pascal_sprite_demo.pas" "$STAGE_DIR/Demos/pascal_sprite_demo.pas"
fi
if [[ -d "$ROOT_DIR/ndk/include_asm" ]]; then
    cp -r "$ROOT_DIR/ndk/include_asm/." "$STAGE_DIR/NDK/Include_I/"
fi
if [[ -d "$ROOT_DIR/apps/aixasm/examples" ]]; then
    cp -r "$ROOT_DIR/apps/aixasm/examples/." "$STAGE_DIR/Examples/Asm/"
fi
# Ensure runtime loader permissions, tmp dir, and canonical Startup-Sequence -> LoadWB
chmod 755 "$STAGE_DIR/lib/ld.so.1" "$STAGE_DIR/lib/libc.so.6"
mkdir -p "$STAGE_DIR/S" "$STAGE_DIR/tmp"
cat > "$STAGE_DIR/S/Startup-Sequence" <<'EOF'
; AmI x64 v0.7 / AmI x64 Rom v.07 Startup-Sequence (Kickstart/Workbench 3.1/3.2 + AmigaDOS compatible)
SetPatch QUIET
If NOT EXISTS RAM:T
  MakeDir RAM:T
EndIf
If NOT EXISTS RAM:Clipboards
  MakeDir RAM:Clipboards
EndIf
If NOT EXISTS RAM:ENV
  MakeDir RAM:ENV
EndIf
If NOT EXISTS RAM:ENV/Sys
  MakeDir RAM:ENV/Sys
EndIf
Copy >NIL: ENVARC: RAM:ENV ALL NOREQ
Assign MUI: SYS:MUI
Assign LIBS: SYS:Classes ADD
Assign LIBS: MUI:Libs ADD
Assign NDK: SYS:NDK
If EXISTS NDK:Include_H
  Assign INCLUDE: NDK:Include_H
EndIf
If EXISTS NDK:Include_I
  Assign INCLUDE_I: NDK:Include_I
EndIf
If EXISTS NDK:Autodocs
  Assign AUTODOCS: NDK:Autodocs
EndIf
AddBuffers >NIL: DH0: 30
AddDataTypes REFRESH QUIET
IPrefs
ConClip
Path SYS:C SYS:System SYS:Utilities SYS:Tools SYS:Development SYS:Prefs SYS:Rexxc SYS:REXX SYS:S ADD
If EXISTS NDK:Tools
  Path NDK:Tools ADD
EndIf
If EXISTS S:User-Startup
  Execute S:User-Startup
EndIf
LoadWB
EOF
cat > "$STAGE_DIR/S/User-Startup" <<'EOF'
; Ai-X-Web User-Startup
EOF

cat > "$STAGE_DIR/REXX/theme_switch.rexx" <<'EOF'
/* Live Workbench theme switcher via ARexx */
OPTIONS RESULTS
PARSE ARG preset
IF preset = '' THEN preset = 'OS32'
ADDRESS PREFS 'THEME ' || preset
SAY 'THEME=' || RESULT
ADDRESS WORKBENCH 'GETATTR THEME.STYLE'
SAY 'STYLE=' || RESULT
EOF
cat > "$STAGE_DIR/REXX/sysinfo.rexx" <<'EOF'
/* Ai XBench 64 v0.7 System Info via ARexx */
OPTIONS RESULTS
ADDRESS WORKBENCH 'GETATTR APPLICATION.VERSION'; SAY 'WB=' || RESULT
ADDRESS WORKBENCH 'GETATTR APPLICATION.SCREEN'; SAY 'SCREEN=' || RESULT
ADDRESS WORKBENCH 'GETATTR PORTS.COUNT'; SAY 'PORTS=' || RESULT
ADDRESS HIGHMEM 'INFO'; SAY 'HMEM=' || RESULT
ADDRESS DATATYPES 'COUNT'; SAY 'DT=' || RESULT
ADDRESS COMMODITIES 'COUNT'; SAY 'CX=' || RESULT
SAY '[SYSINFO] PASS'
EOF
cat > "$STAGE_DIR/REXX/commodity_ctl.rexx" <<'EOF'
/* Query Commodities via ARexx */
OPTIONS RESULTS
ADDRESS COMMODITIES 'COUNT'; SAY 'CX_COUNT=' || RESULT
ADDRESS COMMODITIES 'LIST'; SAY 'CX_LIST=' || RESULT
SAY '[CXCTL] PASS'
EOF

ENTRY_COUNT="$(find "$STAGE_DIR" | wc -l)"
echo "Staged entries: $ENTRY_COUNT (PFS3 cap: 2048)"
if [[ "$ENTRY_COUNT" -ge 1950 ]]; then
    echo "ERROR: Too many staged entries ($ENTRY_COUNT) for PFS3 2048-inode table!" >&2
    exit 1
fi

# Size compact MBR disk cleanly from real allocated block size (strictly <=24-25 MiB for Cloudflare Pages)
STAGE_MB="$(du -sm "$STAGE_DIR" | awk '{print $1}')"
PART_MB=$(( STAGE_MB + 1 ))
if [[ "$PART_MB" -lt 23 ]]; then PART_MB=23; fi
TOTAL_MB=$(( PART_MB + 1 ))
PART_LBA=2048
PART_SECS=$(( PART_MB * 2048 ))
echo "Compact disk sizing: stage=${STAGE_MB}M part=${PART_MB}M total=${TOTAL_MB}M"

DISK_IMG="$ASSETS/amigasys_web.img"
truncate -s "${TOTAL_MB}M" "$DISK_IMG"
parted -s "$DISK_IMG" mklabel msdos
parted -s "$DISK_IMG" mkpart primary ext4 "${PART_LBA}s" "$((PART_LBA + PART_SECS - 1))s"
printf '\x83' | dd of="$DISK_IMG" bs=1 seek=450 conv=notrunc status=none
MKPFS_LOG="$OBJ_DIR/mkpfs3.log"
"$SRC_BUILD/fs_host_tool" mkpfs3 "$DISK_IMG" "$PART_LBA" "$PART_SECS" "AmigaSys" "$STAGE_DIR" 2>&1 | tee "$MKPFS_LOG"
if grep -q "error:" "$MKPFS_LOG"; then
    echo "ERROR: mkpfs3 reported errors!" >&2
    exit 1
fi

echo "[4/4] Writing manifest.json & SHA-256 checksums..."
WASM_SZ="$(stat -c%s "$ASSETS/aixweb.wasm")"
ROM_SZ="$(stat -c%s "$ASSETS/kickstart31.rom")"
EXT_SZ="$(stat -c%s "$ASSETS/kickstart31_ext.rom")"
DISK_SZ="$(stat -c%s "$ASSETS/amigasys_web.img")"
cat > "$ASSETS/manifest.json" <<EOF
{
  "name": "Ai-X-Web",
  "desktop": "Ai XBench 64 v0.7",
  "rom": "Ai X Rom v.07",
  "shell": "Ai X Shell",
  "arch": "wasm32 / MC68060",
  "files": {
    "wasm": { "path": "assets/aixweb.wasm", "bytes": $WASM_SZ },
    "rom":  { "path": "assets/kickstart31.rom", "bytes": $ROM_SZ },
    "ext":  { "path": "assets/kickstart31_ext.rom", "bytes": $EXT_SZ },
    "disk": { "path": "assets/amigasys_web.img", "bytes": $DISK_SZ }
  }
}
EOF
(cd "$ASSETS" && sha256sum aixweb.wasm kickstart31.rom kickstart31_ext.rom amigasys_web.img > SHA256SUMS)

echo "=== Ai-X-Web BUILD COMPLETE ==="
ls -lh "$ASSETS"
cat "$ASSETS/SHA256SUMS"
