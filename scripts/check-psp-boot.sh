#!/usr/bin/env bash
#
# check-psp-boot.sh <EBOOT.PBP> [...]
#
# Boots a PSP EBOOT in headless PPSSPP and fails unless it runs for its whole
# window without the emulator falling over. Liveness, NOT the picture -- the
# correction below says why, and this synopsis used to contradict it by
# claiming the frame was saved and checked for blankness. The body never did
# either. A gate's first two lines are what a reader quotes.
#
#     ./scripts/check-psp-boot.sh dist/top-down/psp/EBOOT.PBP
#
# ---------------------------------------------------------------------------
# LIVENESS, AND NOT THE PICTURE -- WHICH IS A CORRECTION
#
# scripts/check-pbp.py parses the container. That is a real gate -- an EBOOT
# with an empty executable section does not boot -- but it is a gate on BYTES,
# and it passes a game whose main() faults on frame one. This runs the thing.
#
# IT WAS WRITTEN TO CHECK THE FRAME, AND IT CANNOT. PPSSPP's master branch
# takes --screenshot-save, and the maintainers' own examples at the top of
# headless/Headless.cpp use it -- which is where I read it. The image is pinned
# to the latest RELEASE, v1.20.4, and at that tag the option does not exist:
#
#     --screenshot=FILE     compare against a screenshot
#     --max-mse=NUMBER      maximum allowed MSE error for screenshot
#     --timeout=SECONDS     abort test it if takes longer than SECONDS
#
# `--screenshot` sets a COMPARISON reference (SetComparisonScreenshot); there is
# no way to get a frame out. So this gate does what the GBA's does -- it proves
# the game boots and keeps running -- and the claim that the PSP was the one
# console where "something was drawn" is withdrawn from the docs that made it.
#
# A WAY TO GET IT BACK WAS SUGGESTED HERE AND IT DOES NOT WORK. MEASURED IN
# PROMPT 42, so that nobody re-costs it a third time.
#
# The idea was: pass a deliberately BLANK reference with --max-mse and require
# the comparison to FAIL, which would prove the frame is not blank. The
# objection recorded against it was that a wrong-sized reference also "fails",
# which is true and is not the reason it is impossible.
#
# The reason is that the comparison runs when the TEST ENDS, and these tests
# do not end -- an arcade loop never calls sceKernelExitGame, so every run is
# stopped by --timeout. Three runs against this image, all 8s against the real
# top-down EBOOT:
#
#   --screenshot=<a real 480x272 black png> --max-mse=0 -v   exit 0, "TIMEOUT"
#   --screenshot=/rom/absent.png            --max-mse=0 -v   exit 0, "TIMEOUT"
#   (no --screenshot at all)                                 exit 0, "TIMEOUT"
#
# Byte-identical. A reference that does not exist produces no complaint, which
# is how you can tell the flag is never consulted on this path. There is no
# comparison to invert.
#
# So the only route remains repinning to a commit that has --screenshot-save,
# which costs a full rebuild of a 1,015-object project and swaps a release for
# a moving target. Still Prompt 41's call to make.
#
# Either way it is Prompt 41's territory: scripts/verify.sh is the generalised
# screenshot-and-pixel-variance harness across all five emulators.
# ---------------------------------------------------------------------------
set -euo pipefail

# Emulated seconds. Long enough that the title screen has drawn many times over
# and any first-frame fault has happened; short enough to sit in CI unnoticed.
readonly DEFAULT_SECONDS=10

readonly DEFAULT_IMAGE_PPSSPP="retroforge/ppsspp:dev"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPT_DIR
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"
readonly REPO_ROOT

# shellcheck source=toolchain/sandbox.sh
. "${REPO_ROOT}/toolchain/sandbox.sh"

die() { echo "check-psp-boot.sh: $*" >&2; exit 1; }

[[ $# -ge 1 ]] || {
    echo "usage: check-psp-boot.sh <EBOOT.PBP> [...]" >&2
    exit 2
}

seconds="${RETROFORGE_BOOT_SECONDS:-$DEFAULT_SECONDS}"
[[ "$seconds" =~ ^[0-9]+$ ]] && [[ "$seconds" -gt 0 ]] \
    || die "RETROFORGE_BOOT_SECONDS must be a positive integer, got '$seconds'"

image="${RETROFORGE_IMAGE_PPSSPP:-$DEFAULT_IMAGE_PPSSPP}"

command -v docker >/dev/null 2>&1 || die "docker is not installed or not on PATH"

docker image inspect "$image" >/dev/null 2>&1 || die \
    "no such image: $image -- build it with
    docker build -f toolchain/Dockerfile.ppsspp -t $image toolchain"

failed=0
checked=0

for pbp in "$@"; do
    [[ -f "$pbp" ]] || { echo "PSP boot FAILED: no such file: $pbp"; failed=1; continue; }

    pbp_dir="$(cd "$(dirname "$pbp")" && pwd -P)"
    pbp_file="$(basename "$pbp")"
    log="$(mktemp)"

    # The EBOOT read-only and no network: this is running a freshly generated
    # binary, and Prompt 27's sandbox arrays are the repo's answer to that
    # everywhere else.
    set +e
    docker run --rm \
        "${RETROFORGE_SANDBOX[@]}" \
        "${RETROFORGE_NO_NETWORK[@]}" \
        -v "$pbp_dir":/rom:ro \
        -w /rom \
        --user "$(id -u):$(id -g)" \
        "$image" ppsspp-headless \
            --graphics=software \
            --timeout="$seconds" \
            "/rom/$pbp_file" >"$log" 2>&1
    status=$?
    set -e

    checked=$((checked + 1))

    #
    # BOTH THE STATUS AND THE `TIMEOUT` LINE, AND THE STATUS ALONE WAS A GATE
    # THAT COULD NOT FAIL.
    #
    # This block used to test `$status -ne 0` and nothing else, under a comment
    # claiming "PPSSPP headless exits non-zero when it cannot boot the file at
    # all, which is what makes a clobbered EBOOT fail here rather than pass
    # quietly". That claim is false. Measured in this image, four inputs:
    #
    #   the real EBOOT.PBP                exit 0, prints "TIMEOUT"
    #   150 KB of /dev/urandom            exit 0, prints NOTHING
    #   a zero-byte file                  exit 0, prints NOTHING
    #   the real EBOOT cut to 40 KB       exit 0, prints NOTHING
    #
    # So the gate passed all four. An empty file was a booting PSP game as far
    # as this script was concerned, and had been since Prompt 39.
    #
    # `TIMEOUT` IS PPSSPP SAYING THE PROGRAM WAS STILL RUNNING when the window
    # closed, which is the thing worth asserting and is the same assertion
    # check-nds-boot.sh makes by requiring `timeout`'s exit status 124: for an
    # arcade loop that never calls sceKernelExitGame, still-running is the only
    # outcome that means it did not fault. A file the emulator cannot load
    # returns instantly and says nothing, which is now the failure it looks
    # like.
    #
    # AND IT IS WHY THE INVERTED-SCREENSHOT IDEA IN THIS FILE'S HEADER CANNOT
    # WORK, which the same probes settled. The comparison `--screenshot` sets
    # up runs when the test ENDS, and these tests end by timing out -- a run
    # with `--screenshot=/rom/absent.png --max-mse=0` prints exactly
    # "TIMEOUT" and exits 0, byte-identical to a run with a real reference. The
    # flag is never consulted on this path, so there is no comparison to invert.
    # Recorded here rather than left as a suggestion somebody re-costs later.
    #
    # The log is kept for the failure path only. There is no frame to inspect;
    # see the correction at the top of this file.
    #
    if [ "$status" -ne 0 ]; then
        echo "PSP boot FAILED for $pbp: ppsspp-headless exited $status"
        sed 's/^/    /' "$log" | head -20
        failed=1
    elif ! grep -q 'TIMEOUT' "$log"; then
        echo "PSP boot FAILED for $pbp: ppsspp-headless exited 0 without reaching the"
        echo "    ${seconds}s window -- it printed no TIMEOUT, which is what it prints"
        echo "    when a program is still running. An EBOOT it cannot load returns"
        echo "    immediately and silently, and that is indistinguishable from this."
        sed 's/^/    /' "$log" | head -20
        failed=1
    else
        echo "PSP boot OK: $pbp - still running when the ${seconds}s window closed"
    fi

    rm -f "$log"
done

# A loop that ran over nothing reports success forever, which is the shape
# every guard in this repo is written to avoid.
[[ "$checked" -gt 0 ]] || die "checked no EBOOTs; nothing was verified"

[[ "$failed" -eq 0 ]] || exit 1
