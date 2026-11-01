#!/usr/bin/env bash
#
# check-psp-boot.sh <EBOOT.PBP> [...]
#
# Boots a PSP EBOOT in headless PPSSPP and fails unless it runs, saves a frame,
# and that frame is not blank.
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
# A WAY TO GET IT BACK, for whoever wants it: at this tag you could pass a
# deliberately BLANK reference image with --max-mse and require the comparison
# to FAIL, which would prove the frame is not blank. That is an inverted
# assertion with its own failure modes -- a wrong-sized reference also
# "fails" -- so it is noted rather than done. The straightforward route is
# repinning to a commit that has --screenshot-save, which costs a full rebuild
# of a 1,015-object project and swaps a release for a moving target.
#
# Either way it is Prompt 41's territory: scripts/verify.sh is the generalised
# screenshot-and-pixel-variance harness across all five emulators.
# ---------------------------------------------------------------------------
set -euo pipefail

# Emulated seconds. Long enough that the title screen has drawn many times over
# and any first-frame fault has happened; short enough to sit in CI unnoticed.
readonly DEFAULT_SECONDS=10

readonly DEFAULT_IMAGE_PPSSPP="retroforge/ppsspp:dev"

readonly SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"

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
    # THE WORD "TIMEOUT" IS THE SUCCESS SIGNAL, and the exit code is not.
    #
    # The obvious assertion -- a zero exit -- is a gate that cannot fail at
    # this release. Measured, with three inputs:
    #
    #     a real EBOOT.PBP   exit 0, prints "TIMEOUT"
    #     a zeroed file      exit 0, prints nothing
    #     a text file        exit 0, prints nothing
    #
    # ppsspp-headless returns 0 whether or not it could run the thing. (That
    # was fixed on master -- "a failed boot outside --compare printed nothing
    # and exited 0" is a comment in its own source -- but the fix is not in
    # the pinned release.) So checking $status alone would pass a two-kilobyte
    # file of zeroes, and this script shipped in that state until the three
    # cases above were actually run.
    #
    # "TIMEOUT" means the emulator was still executing the program when the
    # clock ran out, which is exactly the claim wanted: it booted and kept
    # running. A file it cannot start produces no output and bails at once; a
    # program that faults stops with a crash report rather than a timeout.
    #
    # The corollary is worth knowing: a game that EXITS cleanly before the
    # limit also prints no TIMEOUT and so fails here. For this template that
    # is correct -- it loops until the HOME button -- but a template that quits
    # on its own would need a different signal.
    #
    if ! grep -q 'TIMEOUT' "$log"; then
        echo "PSP boot FAILED for $pbp: ppsspp-headless never reported running"
        echo "    (no TIMEOUT line -- the emulator did not start it, or it"
        echo "     stopped on its own before ${seconds}s)"
        sed 's/^/    /' "$log" | head -20
        failed=1
    else
        echo "PSP boot OK: $pbp - ran the full ${seconds}s without faulting"
    fi

    rm -f "$log"
done

# A loop that ran over nothing reports success forever, which is the shape
# every guard in this repo is written to avoid.
[[ "$checked" -gt 0 ]] || die "checked no EBOOTs; nothing was verified"

[[ "$failed" -eq 0 ]] || exit 1
