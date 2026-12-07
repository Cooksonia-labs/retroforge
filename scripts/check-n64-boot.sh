#!/usr/bin/env bash
#
# check-n64-boot.sh <file.z64> [...]
#
# Hands a Nintendo 64 cartridge to headless mupen64plus and fails unless the
# emulator ingests OUR EXACT BYTES, parses our header, and starts the R4300 on
# them.
#
#     ./scripts/check-n64-boot.sh dist/top-down/n64/top-down.z64
#
# ---------------------------------------------------------------------------
# THIS IS A LOAD GATE, NOT A BOOT GATE, AND THE FILENAME OVERSTATES IT.
#
# The name matches check-gba-boot.sh, check-psp-boot.sh, check-genesis-boot.sh
# and check-gb-boot.sh so that smoke.sh's boot_checks() finds it where it
# expects to; what it PROVES is weaker than any of those, and every message it
# prints says "load" rather than "boot" so a passing run cannot be misread.
#
# NO HEADLESS EMULATOR AVAILABLE HERE CAN RUN A libdragon ROM TO COMPLETION.
# That is three separate findings, each measured rather than assumed:
#
# 1. ares -- the emulator Prompt 40 named, and the one libdragon's own
#    community points at -- IS RULED OUT ON LICENSING, not on capability. It
#    compiles Nintendo's boot and security ROMs straight into the binary:
#    mia/resource/resource.bml names `Firmware/Nintendo 64/pif.ntsc.rom`,
#    `pif.pal.rom` and `cic.6102.rom` as embedded binaries, and
#    mia/system/nintendo-64.cpp appends them to every N64 pak it opens.
#    CLAUDE.md's original-content-only rule is a legal boundary, and building
#    ares would carry those bytes into this repository's images through a side
#    door. cen64 was ruled out earlier for the same reason, stated openly:
#    it asks the user for the PIF ROM instead of shipping it.
#
#    ares has no headless mode either, so even setting the licence aside it
#    would need Xvfb and a screen scrape. The licence is the blocker.
#
# 2. mupen64plus HLE-boots with no BIOS at all, which is why this gate uses
#    it -- and IT CANNOT RUN THIS ROM. Measured across all three CPU cores:
#
#      --emumode 2 (dynarec)            exit 1, `Compile at bogus memory
#                                       address: 80800000`
#      --emumode 1 (cached interpreter) runs forever executing garbage
#      --emumode 0 (pure interpreter)   runs forever executing garbage
#
#    THE CAUSE IS IN BOTH SOURCE TREES AND IS NOT OUR ROM'S FAULT.
#    mupen64plus emulates the fact that RDRAM holds garbage during the boot
#    ROM's memory calibration, and it detects that window by pattern-matching
#    Nintendo's IPL3 -- src/device/rdram/rdram.c, under a comment that calls
#    itself a HACK: a BROADCAST write to the RDRAM delay register turns
#    corruption on, and a BROADCAST write to the mode register turns it off.
#
#    libdragon's IPL3 does those two writes in the opposite order. Its
#    boot/rdram.c broadcasts the MODE register early, in rdram_init, and
#    broadcasts the DELAY register later during calibration -- and afterwards
#    only ever writes MODE per-chip, never broadcast. So mupen64plus switches
#    corruption ON and never switches it off, the program is loaded into RDRAM
#    it is actively corrupting, and the CPU runs off the end of memory. The
#    emulator's own warning gives it away: `IPL3 detected 64 MB of RDRAM != 8
#    MB` is that same hack reading a register it believes Nintendo's IPL3 left
#    a memory size in.
#
#    mupen64plus 2.5.9 has the identical hack, so pinning an older release
#    does not help -- checked before writing this.
#
# 3. The fix would be to patch the emulator, AND THAT IS DELIBERATELY NOT
#    DONE. A judge modified until the thing it judges passes has stopped being
#    a judge. The repo already takes this posture twice: CLAUDE.md records that
#    no PS1 game here has been run because DuckStation will not accept
#    OpenBIOS, and that Dolphin never starts the emulated machine at all.
#    The N64 is the third, and the only one whose cause is understood all the
#    way down.
#
# ---------------------------------------------------------------------------
# SO WHAT IS LEFT IS STILL WORTH GATING, AND IT IS STRONGER THAN AN EXIT CODE.
#
# check-gba-boot.sh records that mgba-perf "exits 0 after being handed a file
# it could not run as a GBA ROM at all" -- a gate on the exit code alone can be
# satisfied by a file the emulator never looked inside.
#
# This one cannot be satisfied that way, because every assertion is DERIVED
# FROM THE FILE ON DISK rather than from a constant:
#
#   - the MD5 mupen64plus reports must equal the MD5 this script computes,
#     which is what proves the emulator read these bytes and not a cached or
#     substituted ROM
#   - the internal name it reports must equal the 20 bytes at offset 0x20
#   - the ROM size it reports must equal the file's length
#   - it must reach `Starting R4300 emulator`, so the cartridge was accepted,
#     its CIC resolved and the CPU handed our entrypoint
#
# A ROM the emulator rejects produces `open_rom(): not a valid ROM image` and
# exit 10, and none of the four facts appear. scripts/smoke.sh runs exactly
# that as a negative control.
#
# WHAT THIS DOES NOT PROVE: that a single instruction of the GAME ran. The
# byte oracle is scripts/check-n64.py; the real verdict on an N64 build is a
# human with a flashcart, which is what public/install.js tells the user.
# ---------------------------------------------------------------------------
set -euo pipefail

# mupen64plus is given a frame budget so a run cannot hang CI. It is NOT a
# liveness measure -- see the header -- so unlike the Mega Drive's 600 frames
# this number only has to be large enough that the emulator gets past loading.
readonly DEFAULT_FRAMES=120

# The wall-clock ceiling. The interpreters never terminate on a libdragon ROM,
# so this is load-bearing rather than defensive: without it the gate hangs.
readonly DEFAULT_TIMEOUT=120

readonly DEFAULT_IMAGE_MUPEN64PLUS="retroforge/mupen64plus:dev"

# Exit 10 is open_rom() refusing the file. Named because it is the ONE exit
# code this gate treats as fatal on its own: every other non-zero status means
# the emulator accepted the cartridge and then stopped, which is the documented
# libdragon outcome above.
readonly EXIT_BAD_ROM=10

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPT_DIR
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"
readonly REPO_ROOT

# shellcheck source=toolchain/sandbox.sh
. "${REPO_ROOT}/toolchain/sandbox.sh"

die() { echo "check-n64-boot.sh: $*" >&2; exit 1; }

[[ $# -ge 1 ]] || {
    echo "usage: check-n64-boot.sh <file.z64> [...]" >&2
    exit 2
}

frames="${RETROFORGE_BOOT_FRAMES:-$DEFAULT_FRAMES}"
[[ "$frames" =~ ^[0-9]+$ ]] && [[ "$frames" -gt 0 ]] \
    || die "RETROFORGE_BOOT_FRAMES must be a positive integer, got '$frames'"

image="${RETROFORGE_IMAGE_MUPEN64PLUS:-$DEFAULT_IMAGE_MUPEN64PLUS}"

command -v docker >/dev/null 2>&1 || die "docker is not installed or not on PATH"
command -v python3 >/dev/null 2>&1 || die "python3 is not installed or not on PATH"

docker image inspect "$image" >/dev/null 2>&1 || die \
    "no such image: $image -- build it with
    docker build -f toolchain/Dockerfile.mupen64plus -t $image toolchain"

failed=0
checked=0

for rom in "$@"; do
    [[ -f "$rom" ]] || {
        echo "N64 load FAILED: no such file: $rom"
        failed=1
        continue
    }

    # The three facts the emulator will be held to, read out of the file
    # BEFORE it runs. python3 rather than md5/md5sum because this repo's gates
    # run on macOS and in a Linux CI container and those two spell the command
    # differently; python3 is already required by every check-*.py here.
    want_md5="$(python3 -c '
import hashlib, sys
print(hashlib.md5(open(sys.argv[1], "rb").read()).hexdigest().upper())' "$rom")"
    want_name="$(python3 -c '
import sys
d = open(sys.argv[1], "rb").read(0x34)
print(d[0x20:0x34].rstrip(b"\x00 ").decode("ascii", "replace"))' "$rom")"
    want_size="$(wc -c <"$rom" | tr -d ' ')"

    rom_dir="$(cd "$(dirname "$rom")" && pwd -P)"
    rom_file="$(basename "$rom")"

    # The ROM goes in read-only, the emulator's config and save directory go
    # somewhere else, and the network is off -- Prompt 27's sandbox arrays,
    # for the reason check-genesis-boot.sh gives: an emulator should not be
    # able to write to the tree it is judging.
    work_dir="$(mktemp -d)"
    log="$(mktemp)"
    set +e
    docker run --rm \
        "${RETROFORGE_SANDBOX[@]}" \
        "${RETROFORGE_NO_NETWORK[@]}" \
        -v "$rom_dir":/rom:ro \
        -v "$work_dir":/work \
        -w /work \
        --user "$(id -u):$(id -g)" \
        "$image" \
        timeout "$DEFAULT_TIMEOUT" stdbuf -oL -eL \
        mupen64plus --verbose --nospeedlimit \
            --gfx dummy --audio dummy --input dummy \
            --rsp mupen64plus-rsp-hle \
            --configdir /work --testshots "$frames" \
            "/rom/$rom_file" >"$log" 2>&1
    status=$?
    set -e

    checked=$((checked + 1))

    # stdbuf -oL is not a tidiness measure. The frame budget above cannot stop
    # an interpreter that never reaches it, so this script's own `timeout`
    # SIGTERMs the emulator -- and with the default block buffering that threw
    # away every line it had printed. A 100-second run produced a ZERO-LINE
    # log, which read exactly like "the emulator printed nothing" rather than
    # like "the output was in a buffer nobody flushed".
    got_md5="$(sed -n 's/^Core: MD5: *//p' "$log" | head -1 | tr -d '\r')"
    got_name="$(sed -n 's/^Core: Name: *//p' "$log" | head -1 | tr -d '\r')"
    got_size="$(sed -n 's/^Core: Rom size: *\([0-9]*\) bytes.*/\1/p' "$log" | head -1)"

    if [[ "$status" -eq "$EXIT_BAD_ROM" ]] \
       || grep -q 'not a valid ROM image' "$log"; then
        echo "N64 load FAILED for $rom: mupen64plus refused the file" \
             "(exit $status)"
        sed 's/^/    /' "$log"
        failed=1
    elif [[ "$got_md5" != "$want_md5" ]]; then
        echo "N64 load FAILED for $rom: the emulator read MD5 '${got_md5:-<none>}'" \
             "but the file on disk is $want_md5."
        echo "    Either nothing was loaded or it was not this ROM."
        sed 's/^/    /' "$log"
        failed=1
    elif [[ "$got_name" != "$want_name" ]]; then
        echo "N64 load FAILED for $rom: the emulator read the internal name" \
             "'${got_name:-<none>}', but offset 0x20 of the file says '$want_name'"
        failed=1
    elif [[ "$got_size" != "$want_size" ]]; then
        echo "N64 load FAILED for $rom: the emulator read a ${got_size:-<none>}-byte" \
             "cartridge; the file is $want_size bytes"
        failed=1
    elif ! grep -q 'Starting R4300 emulator' "$log"; then
        echo "N64 load FAILED for $rom: the cartridge was parsed but the CPU was" \
             "never started, so the CIC or the entrypoint was rejected"
        sed 's/^/    /' "$log"
        failed=1
    else
        core="$(sed -n 's/^Core: Starting R4300 emulator: *//p' "$log" | head -1)"
        echo "N64 load OK: $rom - mupen64plus ingested $want_size bytes" \
             "(MD5 $want_md5), read the name '$want_name' from the header, and" \
             "started the $core."
        echo "    This is a LOAD, not a boot: see this script's header for why no" \
             "headless N64 emulator here can run a libdragon ROM to completion."
    fi

    rm -rf "$work_dir"
    rm -f "$log"
done

# A loop that ran over nothing reports success forever, which is the shape
# every guard in this repo is written to avoid.
[[ "$checked" -gt 0 ]] || die "checked no ROMs; nothing was verified"

[[ "$failed" -eq 0 ]] || exit 1
