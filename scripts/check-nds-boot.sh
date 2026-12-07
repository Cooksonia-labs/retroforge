#!/usr/bin/env bash
#
# check-nds-boot.sh <file.nds> [...]
#
# Boots a Nintendo DS ROM in DeSmuME under a virtual X server and fails unless
# the emulator accepts the cartridge, reads OUR header out of it, and then runs
# for the whole window without faulting.
#
#     ./scripts/check-nds-boot.sh dist/top-down/nds/top-down.nds
#
# ---------------------------------------------------------------------------
# WHAT THIS PROVES, AND THE ONE THING IT DOES NOT.
#
# It proves the ROM is accepted by a real DS emulator, that the header fields
# DeSmuME prints are the ones in the file on disk, and that the emulator ran it
# for RETROFORGE_BOOT_SECONDS of wall clock without exiting -- so no fault, no
# invalid instruction, no refusal. A file DeSmuME cannot read exits 255 with
# `The ROM header is invalid.`, which scripts/smoke.sh runs as a negative
# control.
#
# IT DOES NOT PROVE ANYTHING APPEARED ON SCREEN, and the reason is not this
# gate's fault or the ROM's. DEBIAN'S DeSmuME IS 0.9.11, FROM 2015, AND IT
# CANNOT RENDER A MODERN libnds ROM.
#
# That was measured rather than assumed, with upstream's own binary as the
# control -- which is a stronger proof than the N64's equivalent finding got.
# Both ROMs were run under Xvfb and the root window captured with `xwd`:
#
#   this template's top-down.nds        256x384, ONE distinct colour (white)
#   devkitPro's OWN ansi_console
#   example, built in our build box     256x384, ONE distinct colour (white)
#   xclock, as a capture control        512x768, 218 distinct colours
#
# The capture works. devkitPro's own text demo, which exists to print
# characters, prints nothing either. So the blank screen is DeSmuME being
# eleven years older than the libnds that built the ROM: current libnds is
# built on calico, a 2023 rewrite of its ARM7 core and IRQ machinery, and this
# emulator predates all of it.
#
# WHY NOT melonDS, WHICH WOULD WORK. It is current, actively maintained, and
# runs calico ROMs -- and Debian does not package it: `apt-cache policy
# melonds` returns nothing in bookworm or trixie. Building it from source
# means Qt6 and CMake inside an emulator box, which is a larger dependency
# than every other judge in this repo put together. It is the right upgrade
# and it is a prompt of its own.
#
# THE LICENSING SIDE IS CLEAN HERE, UNLIKE THE N64'S. DeSmuME emulates the
# DS's BIOS and firmware instead of requiring a dump -- `--bios-arm9` and
# `--bios-arm7` are optional flags, not prerequisites -- so nothing
# copyrighted is needed and nothing had to be ruled out. ares had to be ruled
# out on the N64 for exactly that reason; see scripts/check-n64-boot.sh.
#
# So the honest summary: a LOAD-AND-RUN gate, stronger than the N64's load
# gate because the emulator really does execute the ROM for ten seconds
# without faulting, and weaker than the Mega Drive's because it cannot say the
# game drew anything. Every message it prints says "ran", never "booted".
# ---------------------------------------------------------------------------
set -euo pipefail

# Ten seconds of wall clock. DeSmuME has no frame budget and no exit-after-N
# flag of any kind -- its `--help` lists neither -- so the window is wall
# clock and `timeout` is what ends it. The same ten seconds
# check-psp-boot.sh uses, for the same reason: long enough that a fault on the
# first frame has happened, short enough to sit in CI.
readonly DEFAULT_SECONDS=10

# `timeout` exits with this when it had to kill the process, which here means
# the emulator was still running -- the outcome this gate WANTS. Any other
# status is the emulator deciding to stop, and the only reasons it does that
# are a refusal or a fault.
readonly EXIT_TIMED_OUT=124

readonly DEFAULT_IMAGE_DESMUME="retroforge/desmume:dev"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPT_DIR
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"
readonly REPO_ROOT

# shellcheck source=toolchain/sandbox.sh
. "${REPO_ROOT}/toolchain/sandbox.sh"

die() { echo "check-nds-boot.sh: $*" >&2; exit 1; }

[[ $# -ge 1 ]] || {
    echo "usage: check-nds-boot.sh <file.nds> [...]" >&2
    exit 2
}

seconds="${RETROFORGE_BOOT_SECONDS:-$DEFAULT_SECONDS}"
[[ "$seconds" =~ ^[0-9]+$ ]] && [[ "$seconds" -gt 0 ]] \
    || die "RETROFORGE_BOOT_SECONDS must be a positive integer, got '$seconds'"

image="${RETROFORGE_IMAGE_DESMUME:-$DEFAULT_IMAGE_DESMUME}"

command -v docker >/dev/null 2>&1 || die "docker is not installed or not on PATH"
command -v python3 >/dev/null 2>&1 || die "python3 is not installed or not on PATH"

docker image inspect "$image" >/dev/null 2>&1 || die \
    "no such image: $image -- build it with
    docker build -f toolchain/Dockerfile.desmume -t $image toolchain"

failed=0
checked=0

for rom in "$@"; do
    [[ -f "$rom" ]] || {
        echo "NDS run FAILED: no such file: $rom"
        failed=1
        continue
    }

    # The two header fields the emulator will be held to, read out of the file
    # BEFORE it runs. Neither is unique to this ROM -- both are ndstool
    # defaults -- but both come from THESE BYTES, so a gate that saw them
    # cannot have been handed a different file. That is weaker than the MD5
    # check-n64-boot.sh can make, and it is what this emulator's output
    # offers; python3 rather than dd because every check-*.py here needs it
    # anyway.
    want_name="$(python3 -c '
import sys
d = open(sys.argv[1], "rb").read(0x10)
print(d[0x00:0x0C].rstrip(b"\x00").decode("ascii", "replace"))' "$rom")"
    want_code="$(python3 -c '
import sys
d = open(sys.argv[1], "rb").read(0x10)
print(d[0x0C:0x10].decode("ascii", "replace"))' "$rom")"

    rom_dir="$(cd "$(dirname "$rom")" && pwd -P)"
    rom_file="$(basename "$rom")"

    work_dir="$(mktemp -d)"
    log="$(mktemp)"

    # The ROM goes in read-only and the emulator's own scratch goes elsewhere
    # -- Prompt 27's sandbox arrays, for the reason check-genesis-boot.sh
    # gives: an emulator should not be able to write to the tree it is
    # judging. DeSmuME also wants to write a .dsv save file beside the ROM,
    # which is the other half of why the ROM is COPIED into the work
    # directory rather than run from the mount.
    set +e
    docker run --rm \
        "${RETROFORGE_SANDBOX[@]}" \
        "${RETROFORGE_NO_NETWORK[@]}" \
        -v "$rom_dir":/rom:ro \
        -v "$work_dir":/work \
        -w /work \
        --user "$(id -u):$(id -g)" \
        "$image" sh -c '
            set -e
            cp "/rom/$1" /work/
            export DISPLAY=:99
            # A virtual X server, because DeSmuME CLI is an SDL application
            # with no headless mode: it opens a window or it does nothing.
            # 256x384 is its own window size at 1x, two screens stacked.
            Xvfb :99 -screen 0 256x384x24 >/dev/null 2>&1 &
            sleep 2
            # --3d-engine=1 is the software rasteriser, so no GPU is wanted;
            # --disable-sound because there is no card and its absence is
            # eight lines of ALSA noise the caller filters out.
            timeout "$2" desmume-cli --3d-engine=1 --disable-sound "$1"
        ' _ "$rom_file" "$seconds" >"$log" 2>&1
    status=$?
    set -e

    checked=$((checked + 1))

    got_name="$(sed -n 's/^ROM internal name: *//p' "$log" | head -1 | tr -d '\r')"
    got_code="$(sed -n 's/^ROM game code: *//p' "$log" | head -1 | tr -d '\r')"

    if grep -qiE 'not a valid rom|ROM header is invalid|error while loading' "$log"; then
        echo "NDS run FAILED for $rom: DeSmuME refused the file (exit $status)"
        grep -avE 'ALSA|Microphone|snd_|Failed to open device' "$log" \
            | sed 's/^/    /'
        failed=1
    elif [[ "$got_name" != "$want_name" ]]; then
        echo "NDS run FAILED for $rom: the emulator read the internal name" \
             "'${got_name:-<none>}', but offset 0x00 of the file says '$want_name'"
        failed=1
    elif [[ "$got_code" != "$want_code" ]]; then
        echo "NDS run FAILED for $rom: the emulator read the game code" \
             "'${got_code:-<none>}', but offset 0x0C of the file says '$want_code'"
        failed=1
    elif ! grep -q 'Slot1 auto-selected device type' "$log"; then
        echo "NDS run FAILED for $rom: the cartridge was never mounted in" \
             "slot 1, so nothing was executed"
        grep -avE 'ALSA|Microphone|snd_|Failed to open device' "$log" \
            | sed 's/^/    /'
        failed=1
    elif [[ "$status" -ne "$EXIT_TIMED_OUT" ]]; then
        #
        # THE ASSERTION THAT MAKES THIS MORE THAN A LOAD CHECK, and it reads
        # backwards until you know what it is for: the emulator is REQUIRED to
        # have been killed by the timeout. DeSmuME has no exit-after-N-frames
        # flag, so the only ways it can stop by itself are refusing the file
        # (handled above) or faulting. Still running after ten seconds is the
        # only outcome that means the ROM executed without dying.
        #
        echo "NDS run FAILED for $rom: DeSmuME exited $status before the" \
             "${seconds}s window was up, so it stopped on its own -- a fault," \
             "not a refusal, because the checks above passed."
        grep -avE 'ALSA|Microphone|snd_|Failed to open device' "$log" \
            | sed 's/^/    /'
        failed=1
    else
        echo "NDS run OK: $rom - DeSmuME mounted the cartridge, read the name" \
             "'$want_name' and code '$want_code' from its header, and ran it" \
             "for ${seconds}s without faulting."
        echo "    This is a RUN, not a verified picture: Debian's DeSmuME is" \
             "0.9.11 and cannot render a modern libnds ROM. See this script's" \
             "header -- devkitPro's own example is blank in it too."
    fi

    rm -rf "$work_dir"
    rm -f "$log"
done

# A loop that ran over nothing reports success forever, which is the shape
# every guard in this repo is written to avoid.
[[ "$checked" -gt 0 ]] || die "checked no ROMs; nothing was verified"

[[ "$failed" -eq 0 ]] || exit 1
