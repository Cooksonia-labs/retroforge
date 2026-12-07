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

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPT_DIR
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"
readonly REPO_ROOT

# shellcheck source=toolchain/sandbox.sh
. "${REPO_ROOT}/toolchain/sandbox.sh"

die() { echo "check-gba-boot.sh: $*" >&2; exit 1; }

# ---------------------------------------------------------------------------
# --shot-dir IS OPTIONAL AND THE DEFAULT IS THE OLD BEHAVIOUR, deliberately.
#
# scripts/smoke.sh and scripts/verify.sh both already call this with a bare
# path, and Prompt 41's own note in verify.sh is that the new evidence goes in
# "without changing a single caller". So without the flag this script is
# exactly what it was: a liveness gate. With it, it also takes frames off the
# emulator and judges them, and says which of the two it did.
# ---------------------------------------------------------------------------
shot_dir=""
while [[ $# -gt 0 ]]; do
    case "$1" in
        --shot-dir)
            [[ $# -ge 2 ]] || die "--shot-dir needs a directory"
            shot_dir="$2"
            shift 2
            ;;
        --) shift; break ;;
        -*) die "unknown option: $1" ;;
        *)  break ;;
    esac
done

[[ $# -ge 1 ]] || {
    echo "usage: check-gba-boot.sh [--shot-dir <dir>] <file.gba> [...]" >&2
    exit 2
}

if [[ -n "$shot_dir" ]]; then
    mkdir -p "$shot_dir" || die "cannot create $shot_dir"
    # ABSOLUTISED HERE, AT THE BOUNDARY, because `docker -v` resolves a
    # RELATIVE source as a NAMED VOLUME rather than a host directory and says
    # so in a message about invalid characters:
    #
    #     "build/verify/gba/top-down" includes invalid characters for a local
    #     volume name
    #
    # which reads as a bad path rather than as a missing leading slash. Fixed
    # for every caller rather than in the one that was passing a relative
    # path, since any of them could.
    shot_dir="$(cd "$shot_dir" && pwd -P)"
    command -v python3 >/dev/null 2>&1 \
        || die "--shot-dir needs python3 on the host for scripts/check-screenshot.py"
fi

# ---------------------------------------------------------------------------
# THE PICTURE TIER. Prompt 41's three checks, of which the first is already
# answered by the liveness gate below: the emulator ran without crashing.
#
#   (2) the frame is not blank          check-screenshot.py <idle-a>
#   (3) an injected input changes it    check-screenshot.py --differs
#
# THE CONTROL IS AN INVERTED ASSERTION AND THAT IS THE POINT. Between the two
# idle frames the harness injected nothing, so `--differs` is REQUIRED TO FAIL
# there -- its exit 1 is this function's pass. If the two idle frames differ,
# the screen was animating on its own and a later difference cannot be pinned
# on the input, so this WARNs and claims no input evidence rather than passing.
# Prompt 41's own words: skip with a WARN where not supported, never silently
# pass. Measured on templates-gba/top-down: the two idle frames are
# byte-identical five seconds apart, and the frame after one keypress differs
# in 93.06% of its pixels.
#
# EXIT 1 AND EXIT 2 ARE NOT THE SAME ANSWER. 1 means the checker read the
# frames and they do not differ; 2 means it could not read them at all. Only
# the first is a control passing -- treating 2 as "no change" would turn a
# broken capture into a clean control.
#
# THE KEYS, AND WHY THERE ARE SEVERAL. mGBA's SDL frontend binds x to the
# GBA's A button, Return to Start and the arrows to the D-pad. The top-down
# template boots to a TITLE SCREEN, where a direction does nothing at all: a
# harness injecting Right alone measured zero changed pixels and the honest
# reading of that would have been "this game ignores input", which is false.
# So the list leads with the confirm button.
# ---------------------------------------------------------------------------
readonly SHOT_KEYS="${RETROFORGE_SHOT_KEYS:-x,Return,Right}"

picture_check() {
    local rom="$1" rom_name="$2" dest="$3"
    local work rc n changed

    work="$(mktemp -d)"
    # Copied rather than mounted read-only: mGBA writes a save file beside the
    # cartridge, which is the same reason check-nds-boot.sh copies its ROM.
    cp "$rom" "$work/" || { rm -rf "$work"; echo "GBA picture FAILED for $rom: cannot stage it"; return 1; }

    set +e
    docker run --rm \
        "${RETROFORGE_SANDBOX[@]}" \
        "${RETROFORGE_NO_NETWORK[@]}" \
        -v "${REPO_ROOT}/scripts/capture-frames.sh":/capture-frames.sh:ro \
        -v "$work":/work \
        -v "$dest":/out \
        --user "$(id -u):$(id -g)" \
        "$image" sh /capture-frames.sh \
            --window mGBA --screen 480x320 --settle 5 --idle 4 \
            --out /out --keys "$SHOT_KEYS" \
            -- mgba-sdl "/work/$rom_name" >"$dest/capture-driver.log" 2>&1
    rc=$?
    set -e
    rm -rf "$work"

    if [[ "$rc" -ne 0 ]]; then
        echo "GBA picture FAILED for $rom: the capture did not complete (exit $rc)"
        sed 's/^/    /' "$dest/capture-driver.log" | head -20
        return 1
    fi

    # (2) Is there a picture at all?
    if ! python3 "${REPO_ROOT}/scripts/check-screenshot.py" "$dest/idle-a.ppm"; then
        echo "GBA picture FAILED for $rom: the emulator ran and drew nothing"
        return 1
    fi

    # The control, inverted: these two must NOT differ.
    set +e
    python3 "${REPO_ROOT}/scripts/check-screenshot.py" --differs \
        "$dest/idle-a.ppm" "$dest/idle-b.ppm" >/dev/null 2>&1
    rc=$?
    set -e
    if [[ "$rc" -eq 2 ]]; then
        echo "GBA picture FAILED for $rom: the two idle frames could not be compared"
        return 1
    fi
    if [[ "$rc" -eq 0 ]]; then
        echo "GBA picture WARN for $rom: the screen is animating with no input," \
             "so no injected input can be told apart from the animation." \
             "Frame evidence stands; input evidence is NOT claimed."
        return 0
    fi

    # (3) Did any injected input move it?
    changed=""
    for n in 1 2 3 4 5 6 7 8; do
        [[ -f "$dest/after-$n.ppm" ]] || break
        set +e
        python3 "${REPO_ROOT}/scripts/check-screenshot.py" --differs \
            "$dest/idle-a.ppm" "$dest/after-$n.ppm" >/dev/null 2>&1
        rc=$?
        set -e
        [[ "$rc" -eq 2 ]] && {
            echo "GBA picture FAILED for $rom: after-$n.ppm could not be compared"
            return 1
        }
        if [[ "$rc" -eq 0 ]]; then
            changed="$n"
            break
        fi
    done

    if [[ -z "$changed" ]]; then
        echo "GBA picture FAILED for $rom: the screen held still and no injected" \
             "input ($SHOT_KEYS) changed it"
        return 1
    fi

    local key=""
    IFS=',' read -r -a _keys <<<"$SHOT_KEYS"
    key="${_keys[$((changed - 1))]:-?}"
    echo "GBA picture OK: $rom - a frame with content, held still across two" \
         "captures, and changed by an injected '$key'"
    echo "    evidence: $dest"
    return 0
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

        # The picture tier, only when asked for, and only once liveness has
        # passed: a capture off an emulator that did not run is not evidence
        # about anything, and the failure would read as a blank game.
        if [[ -n "$shot_dir" ]]; then
            dest="$shot_dir/$(basename "${rom%.*}")"
            mkdir -p "$dest"
            picture_check "$rom" "$rom_file" "$dest" || failed=1
        fi
    fi
    rm -f "$log" "$clean"
done

# A loop that ran over nothing reports success forever, which is the shape
# every guard in this repo is written to avoid.
[[ "$checked" -gt 0 ]] || die "checked no ROMs; nothing was verified"

[[ "$failed" -eq 0 ]] || exit 1
