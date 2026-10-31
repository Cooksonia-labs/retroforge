#!/usr/bin/env bash
#
# check-gba-boot.sh <file.gba> [...]
#
# Boots a Game Boy Advance ROM in headless mGBA and fails unless it runs for
# RETROFORGE_BOOT_FRAMES frames without the emulator falling over.
#
#     ./scripts/check-gba-boot.sh dist/top-down/gba/top-down.gba
#
# ---------------------------------------------------------------------------
# WHY THIS EXISTS, AND WHY IT IS THE FIRST OF ITS KIND HERE
#
# scripts/check-gba.py parses the cartridge header. That is a real gate -- a
# ROM whose complement check is wrong does not boot on hardware -- but it is a
# gate on BYTES. It passes a ROM whose main() dereferences a null pointer on
# the first frame.
#
# Every other console in this repo stops at the bytes, because its emulator
# cannot be driven from a shell on this machine. CLAUDE.md documents six
# avenues ruled out for Dolphin: the emulated machine never starts, so there is
# nothing to photograph and the playtest is Linden's, every time.
#
# mGBA is the first one that CAN be driven. So the GBA target is the first
# whose "bootable in its emulator" is a command with an exit code rather than a
# claim.
#
# WHAT THIS PROVES, AND WHAT IT DOES NOT. It proves the ROM boots, that the
# core executes it for ten seconds of emulated time, and that it neither
# crashes nor hangs the emulator. It does NOT prove anything appeared on
# screen: mgba-perf renders to a null video driver and has no frame dump, so a
# game that boots and draws nothing passes this. Checking the PICTURE is
# Prompt 41's job -- scripts/verify.sh, screenshot plus a pixel-variance test
# -- and this is deliberately the narrow check that Prompt 31's done-when
# needs, shaped so that one can absorb it.
# ---------------------------------------------------------------------------
set -euo pipefail

# Ten seconds of emulated time at the GBA's 59.73 Hz. Long enough that the
# title screen has drawn many times over and any first-frame fault has
# happened; short enough to sit in CI without being noticed.
readonly DEFAULT_FRAMES=600

readonly DEFAULT_IMAGE_MGBA="retroforge/mgba:dev"

readonly SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"

# shellcheck source=toolchain/sandbox.sh
. "${REPO_ROOT}/toolchain/sandbox.sh"

die() { echo "check-gba-boot.sh: $*" >&2; exit 1; }

[[ $# -ge 1 ]] || {
    echo "usage: check-gba-boot.sh <file.gba> [...]" >&2
    exit 2
}

frames="${RETROFORGE_BOOT_FRAMES:-$DEFAULT_FRAMES}"
[[ "$frames" =~ ^[0-9]+$ ]] && [[ "$frames" -gt 0 ]] \
    || die "RETROFORGE_BOOT_FRAMES must be a positive integer, got '$frames'"

image="${RETROFORGE_IMAGE_MGBA:-$DEFAULT_IMAGE_MGBA}"

command -v docker >/dev/null 2>&1 || die "docker is not installed or not on PATH"

docker image inspect "$image" >/dev/null 2>&1 || die \
    "no such image: $image -- build it with
    docker build -f toolchain/Dockerfile.mgba -t $image toolchain"

failed=0
checked=0

for rom in "$@"; do
    [[ -f "$rom" ]] || { echo "GBA boot FAILED: no such file: $rom"; failed=1; continue; }

    rom_dir="$(cd "$(dirname "$rom")" && pwd -P)"
    rom_file="$(basename "$rom")"

    # Read-only mount and no network: this is running a freshly generated
    # binary, and Prompt 27's sandbox arrays are the repo's answer to that
    # everywhere else. An emulator is exactly the kind of thing that should
    # not be able to write to the tree it is judging.
    log="$(mktemp)"
    set +e
    docker run --rm \
        "${RETROFORGE_SANDBOX[@]}" \
        "${RETROFORGE_NO_NETWORK[@]}" \
        -v "$rom_dir":/rom:ro \
        -w /rom \
        --user "$(id -u):$(id -g)" \
        "$image" mgba-perf -N -F "$frames" "/rom/$rom_file" >"$log" 2>&1
    status=$?
    set -e

    checked=$((checked + 1))

    #
    # BOTH the exit code AND the frame count, because neither is sufficient.
    #
    # mgba-perf exits 0 after being handed a file it could not run as a GBA
    # ROM at all, so a zero status on its own would pass an empty file. And
    # the frame line is what says the core really advanced the requested
    # number of frames rather than stopping early.
    #
    # The grep is on a FILE rather than a pipe from docker, so the status
    # checked above is the emulator's own and not grep's.
    #
    #
    # mgba-perf rewrites a progress line in place, so its summary does not
    # arrive at the start of a line. Measured with od rather than guessed, the
    # bytes are:
    #
    #     033 [ 2 K \r 6 0 0   f r a m e s   i n ...
    #
    # an ANSI erase-line escape AND a carriage return. Either one defeats a
    # `grep "^600 frames"`, and the resulting failure looks exactly like a ROM
    # that did not run -- which is how this was first mis-diagnosed.
    #
    # THE CARRIAGE RETURN BECOMES A NEWLINE RATHER THAN BEING DELETED, and
    # that distinction is the whole of a second bug. Deleting it works only
    # while the run is fast enough to print no progress updates; once mgba-perf
    # emits even one, deletion CONCATENATES them with the summary:
    #
    #     Current FPS: 336 (5.6x)600 frames in 1632079 microseconds: ...
    #
    # and `^600 frames` misses again. A \r rewinds to column zero, so it IS a
    # line break here, and translating it reconstructs the lines the emulator
    # meant to print. Found by running this under a saturated machine, where
    # the progress line appears -- it had passed every fast run before that.
    #
    clean="$(mktemp)"
    sed $'s/\033\\[[0-9;]*[A-Za-z]//g' "$log" | tr '\r' '\n' >"$clean"

    if [[ "$status" -ne 0 ]]; then
        echo "GBA boot FAILED for $rom: mgba-perf exited $status"
        sed 's/^/    /' "$clean"
        failed=1
    elif ! grep -q "^$frames frames" "$clean"; then
        echo "GBA boot FAILED for $rom: mgba-perf did not report running $frames frames"
        sed 's/^/    /' "$clean"
        failed=1
    else
        # The summary line only. Joining the whole file would splice the
        # progress updates onto it, which is what the message used to do and
        # which reads as corrupted output.
        echo "GBA boot OK: $rom - $(grep -m1 "^$frames frames" "$clean")"
    fi
    rm -f "$log" "$clean"
done

# A loop that ran over nothing reports success forever, which is the shape
# every guard in this repo is written to avoid.
[[ "$checked" -gt 0 ]] || die "checked no ROMs; nothing was verified"

[[ "$failed" -eq 0 ]] || exit 1
