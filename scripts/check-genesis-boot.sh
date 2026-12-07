#!/usr/bin/env bash
#
# check-genesis-boot.sh <file.gen> [...]
#
# Boots a Sega Mega Drive ROM in headless BlastEm and fails unless it runs for
# RETROFORGE_BOOT_FRAMES frames AND keeps writing to the video hardware while
# it does.
#
#     ./scripts/check-genesis-boot.sh dist/top-down/genesis/top-down.gen
#
# ---------------------------------------------------------------------------
# THE SECOND EMULATOR GATE IN THIS REPO, AND THE FIRST THAT ASKS ABOUT OUTPUT
#
# scripts/check-genesis.py parses the cartridge header. That is a real gate --
# a ROM whose checksum is wrong was not finished by the build -- but it is a
# gate on BYTES. It passes a ROM whose main() faults on the first frame.
#
# scripts/check-gba-boot.sh was the first to go further, and it says plainly
# what it cannot do: "mgba-perf renders to a null video driver and has no frame
# dump, so a game that boots and draws nothing passes this." The PSP gate has
# the same limit for a different reason, recorded in CLAUDE.md.
#
# THIS ONE CAN ASK A BETTER QUESTION, because of what BlastEm's -e flag emits.
# It is a log of HARDWARE EVENTS -- vdp.c:5858 and its neighbours write VDP
# register and VRAM writes into it, along with PSG and YM activity -- so its
# size is a measure of how much the game did to the video hardware, not of
# whether the emulator survived.
#
# NOT -l, WHICH LOOKED LIKE THE RIGHT ANSWER. BlastEm documents -l as "Log 68K
# code addresses", which would say exactly where the CPU went; m68k_core.c
# writes one address per translated block. But Makefile:266 compiles that
# recompiler only under NEW_CORE, which is x86-only, so on an arm64 host the
# interpreter runs and the log is empty. An oracle that is empty on the dev
# machine and full in CI is worse than no oracle. toolchain/Dockerfile.blastem
# records the whole detour.
#
# WHAT THIS PROVES, AND WHAT IT STILL DOES NOT. It proves the ROM boots, that
# the 68000 executes it for ten seconds of emulated time, that the emulator
# neither crashes nor hangs, and that the game was still driving the VDP
# throughout rather than having stopped after one frame. It does NOT prove what
# was on screen: BlastEm's headless mode rasterises into a malloc'd buffer
# (vdp.c:524) with no way to get the picture out, so a game that writes
# plausible-looking nonsense to the VDP passes. Checking the PICTURE is Prompt
# 41's job.
#
# AND IT IS NOT A BLANKNESS CHECK, WHICH IS WORTH STATING IN NUMBERS BECAUSE
# THE OPPOSITE IS EASY TO ASSUME. Prompt 42 needed "a game that compiles and
# boots blank must fail" and reached for this gate as the one proxy in the
# repository that might deliver it. It does not. Measured against a real forged
# nine-console game, 600 frames each:
#
#   the game as forged                            107,001 bytes   178/frame
#   with draw_rect() made a no-op                 106,142 bytes   177/frame
#   with ALL SIX draw entry points no-ops          84,328 bytes   140/frame
#   --- the floor this script enforces             24,000 bytes    40/frame
#   a ROM that only branches to itself              4,836 bytes     8/frame
#
# The third row is a GENUINELY BLANK SCREEN -- draw_clear, draw_rect,
# draw_frame, draw_disc, draw_veil and draw_glyph_cell all returning
# immediately, with draw_init and draw_flush left intact so the VDP is still
# configured and the frame still presented. It passes this gate with 3.5x the
# required headroom, because what the event log mostly contains is SGDK's own
# per-frame bookkeeping, the sprite table and the scroll writes that
# draw_flush performs whether or not anything was put in the buffer.
#
# So the 20x gap this floor sits in is between RUNNING and STOPPED, not between
# DRAWING and NOT DRAWING. That is still the strongest signal any console here
# gives -- it is the only one that can fail a ROM which boots and then does
# nothing -- and it must not be read as more. A frame dump is the only thing
# that answers the blankness question, and nothing in this repository has one.
# ---------------------------------------------------------------------------
set -euo pipefail

# Ten seconds of emulated time at the Mega Drive's 59.92 Hz. Long enough that
# the title screen has drawn many times over and any first-frame fault has
# happened; short enough to sit in CI without being noticed. The same figure
# check-gba-boot.sh uses, for the same reasons.
readonly DEFAULT_FRAMES=600

# ---------------------------------------------------------------------------
# THE FLOOR, WHICH IS A MEASUREMENT AND NOT A GUESS.
#
# Two ROMs, both run for 600 frames in this image:
#
#   templates-genesis/top-down   99,647 bytes of event log   ~166 bytes/frame
#   a hand-made ROM that only
#   branches to itself            4,836 bytes                  ~8 bytes/frame
#
# The ~8 bytes a frame a do-nothing ROM still produces is the VDP's own
# per-frame bookkeeping, which happens whether the game participates or not.
# So the question "did the game keep drawing" has a 20x gap to sit in, and 40
# bytes per frame sits in the middle of it: five times what an inert ROM
# produces, four times less than what this template produces.
#
# Per FRAME rather than a flat total, so that lowering RETROFORGE_BOOT_FRAMES
# for a quick local run does not quietly turn the check off.
# ---------------------------------------------------------------------------
readonly EVENT_BYTES_PER_FRAME=40

# event_log.c:74 writes this before anything else, then a deflate stream.
readonly EVENT_IDENT="BLSTEL"

readonly DEFAULT_IMAGE_BLASTEM="retroforge/blastem:dev"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPT_DIR
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"
readonly REPO_ROOT

# shellcheck source=toolchain/sandbox.sh
. "${REPO_ROOT}/toolchain/sandbox.sh"

die() { echo "check-genesis-boot.sh: $*" >&2; exit 1; }

[[ $# -ge 1 ]] || {
    echo "usage: check-genesis-boot.sh <file.gen> [...]" >&2
    exit 2
}

frames="${RETROFORGE_BOOT_FRAMES:-$DEFAULT_FRAMES}"
[[ "$frames" =~ ^[0-9]+$ ]] && [[ "$frames" -gt 0 ]] \
    || die "RETROFORGE_BOOT_FRAMES must be a positive integer, got '$frames'"

image="${RETROFORGE_IMAGE_BLASTEM:-$DEFAULT_IMAGE_BLASTEM}"

command -v docker >/dev/null 2>&1 || die "docker is not installed or not on PATH"

docker image inspect "$image" >/dev/null 2>&1 || die \
    "no such image: $image -- build it with
    docker build -f toolchain/Dockerfile.blastem -t $image toolchain"

floor=$((frames * EVENT_BYTES_PER_FRAME))

failed=0
checked=0

for rom in "$@"; do
    [[ -f "$rom" ]] || {
        echo "Genesis boot FAILED: no such file: $rom"
        failed=1
        continue
    }

    rom_dir="$(cd "$(dirname "$rom")" && pwd -P)"
    rom_file="$(basename "$rom")"

    # The ROM goes in read-only and the event log comes out somewhere else.
    #
    # Prompt 27's sandbox arrays are the repo's answer to running a freshly
    # generated binary, and an emulator is exactly the kind of thing that
    # should not be able to write to the tree it is judging. But -e DOES have
    # to write, so it gets its own directory -- the same shape
    # check-psp-boot.sh uses for its screenshot.
    events_dir="$(mktemp -d)"
    log="$(mktemp)"
    set +e
    docker run --rm \
        "${RETROFORGE_SANDBOX[@]}" \
        "${RETROFORGE_NO_NETWORK[@]}" \
        -v "$rom_dir":/rom:ro \
        -v "$events_dir":/events \
        -w /events \
        --user "$(id -u):$(id -g)" \
        "$image" blastem -m gen -b "$frames" -e /events/events.bin \
        "/rom/$rom_file" >"$log" 2>&1
    status=$?
    set -e

    checked=$((checked + 1))

    #
    # THREE CHECKS, because each one passes something the others catch.
    #
    #   1. the exit code         blastem's genesis.c:613 exits(0) when the
    #                            frame budget runs out, and util.c:474 makes
    #                            every fatal_error exit(1). A non-zero status
    #                            is a crash or a file it would not load.
    #   2. the event log exists
    #      and names BLSTEL      proves -e was honoured at all, rather than
    #                            this gate measuring an absent file as zero.
    #   3. the log is big enough the game kept driving the VDP for the whole
    #                            run, rather than stopping after one frame.
    #
    # Check 1 alone would pass a ROM that booted and hung -- the frame counter
    # advances on the VDP's clock, not on the game's progress, so a 68000
    # spinning in an exception handler still reaches 600 frames and still exits
    # 0. That is the same hole check-gba-boot.sh names in mgba-perf, and check
    # 3 is what closes it here.
    #
    event_file="$events_dir/events.bin"
    event_bytes=0
    [[ -f "$event_file" ]] && event_bytes="$(wc -c <"$event_file" | tr -d ' ')"

    if [[ "$status" -ne 0 ]]; then
        echo "Genesis boot FAILED for $rom: blastem exited $status"
        sed 's/^/    /' "$log"
        failed=1
    elif [[ ! -f "$event_file" ]]; then
        echo "Genesis boot FAILED for $rom: -e wrote no event log, so there is" \
             "nothing to judge"
        sed 's/^/    /' "$log"
        failed=1
    elif ! grep -q "$EVENT_IDENT" < <(head -c "${#EVENT_IDENT}" "$event_file"); then
        echo "Genesis boot FAILED for $rom: the event log does not start with" \
             "$EVENT_IDENT, so it is not one"
        failed=1
    elif [[ "$event_bytes" -lt "$floor" ]]; then
        echo "Genesis boot FAILED for $rom: $event_bytes bytes of hardware events" \
             "over $frames frames, below the $floor this gate requires."
        echo "    The ROM ran and exited cleanly, so it booted -- but it stopped" \
             "talking to the VDP."
        echo "    A ROM that only branches to itself produces about" \
             "$((frames * 8)) bytes; see the floor note in this script."
        failed=1
    else
        echo "Genesis boot OK: $rom - $frames frames headless," \
             "$event_bytes bytes of hardware events (floor $floor)"
    fi

    rm -rf "$events_dir"
    rm -f "$log"
done

# A loop that ran over nothing reports success forever, which is the shape
# every guard in this repo is written to avoid.
[[ "$checked" -gt 0 ]] || die "checked no ROMs; nothing was verified"

[[ "$failed" -eq 0 ]] || exit 1
