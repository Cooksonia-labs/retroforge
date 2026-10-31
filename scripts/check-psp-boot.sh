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
# THIS IS THE FIRST GATE IN THE REPO THAT CAN SEE THE PICTURE
#
# scripts/check-pbp.py parses the container. That is a real gate -- an EBOOT
# with an empty executable section does not boot -- but it is a gate on BYTES,
# and it passes a game whose main() faults on frame one.
#
# scripts/check-gba-boot.sh goes one step further: mgba-perf really runs the
# ROM, so a crash or a hang is caught. But it renders to a NULL video driver
# and has no frame dump, so a game that boots and draws nothing passes it. That
# limitation is written into that script and is the honest end of what mGBA
# offers.
#
# PPSSPP headless takes --screenshot-save. So on this console, and only this
# console, "something was actually drawn" is a fact rather than an assumption.
# The Wii and GameCube cannot be checked at all -- CLAUDE.md documents six
# avenues ruled out for Dolphin -- and the PS1 and GBA stop at liveness.
#
# WHAT THIS STILL DOES NOT PROVE: that the right thing was drawn. A non-blank
# frame is not a correct frame. Comparing against a golden image is Prompt 41's
# job (scripts/verify.sh); this is deliberately the narrow check Prompt 39's
# done-when needs, shaped so that one can absorb it.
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
    shot_dir="$(mktemp -d -t retroforge-psp.XXXXXX)"
    log="$(mktemp)"

    # The ROM read-only and the screenshot directory writable, with no network:
    # this is running a freshly generated binary, and Prompt 27's sandbox
    # arrays are the repo's answer to that everywhere else.
    set +e
    docker run --rm \
        "${RETROFORGE_SANDBOX[@]}" \
        "${RETROFORGE_NO_NETWORK[@]}" \
        -v "$pbp_dir":/rom:ro \
        -v "$shot_dir":/shot \
        -w /rom \
        --user "$(id -u):$(id -g)" \
        "$image" ppsspp-headless \
            --graphics=software \
            --timeout-wall="$seconds" \
            --screenshot-save=/shot/frame.bmp \
            "/rom/$pbp_file" >"$log" 2>&1
    status=$?
    set -e

    checked=$((checked + 1))

    #
    # THREE CHECKS, because none of them is sufficient alone.
    #
    # The exit code catches a crash. PPSSPP headless also exits non-zero when
    # it could not boot the file at all, which is what makes a zeroed EBOOT
    # fail here rather than pass quietly.
    #
    # The screenshot EXISTING catches a run that ended before a frame was
    # presented -- a boot that faulted after the emulator was happy.
    #
    # The screenshot being NON-BLANK is the one the other two cannot do. A
    # game whose main loop runs but draws nothing produces a valid, uniform
    # frame, and that is indistinguishable from success by any check on the
    # process.
    #
    if [[ "$status" -ne 0 ]]; then
        echo "PSP boot FAILED for $pbp: ppsspp-headless exited $status"
        sed 's/^/    /' "$log" | head -20
        failed=1
    elif [[ ! -f "$shot_dir/frame.bmp" ]]; then
        echo "PSP boot FAILED for $pbp: no frame was saved, so nothing was ever presented"
        sed 's/^/    /' "$log" | head -20
        failed=1
    elif ! python3 - "$shot_dir/frame.bmp" <<'PY'
import struct, sys, collections

# A deliberately small BMP reader: stdlib only, like every other checker here.
path = sys.argv[1]
d = open(path, "rb").read()
if len(d) < 54 or d[:2] != b"BM":
    print(f"  - {path} is not a BMP ({d[:2]!r})")
    sys.exit(1)

offset = struct.unpack_from("<I", d, 10)[0]
width = struct.unpack_from("<i", d, 18)[0]
height = struct.unpack_from("<i", d, 22)[0]
bpp = struct.unpack_from("<H", d, 28)[0]

if bpp not in (24, 32):
    print(f"  - {path} is {bpp}bpp; this reader handles 24 and 32")
    sys.exit(1)

step = bpp // 8
stride = ((width * step + 3) // 4) * 4
rows = abs(height)
counts = collections.Counter()

# Every 7th pixel of every 5th row -- enough to see structure without reading
# half a megabyte of samples, and coprime strides so a regular pattern is not
# sampled in phase with itself.
for y in range(0, rows, 5):
    base = offset + y * stride
    for x in range(0, width, 7):
        p = base + x * step
        if p + 3 > len(d):
            continue
        counts[d[p:p + 3]] += 1

total = sum(counts.values())
if total == 0:
    print(f"  - {path} yielded no pixels to sample")
    sys.exit(1)

distinct = len(counts)
dominant = counts.most_common(1)[0][1] / total

# A BLANK FRAME IS ONE COLOUR. A game that drew nothing leaves the clear
# colour everywhere, so `distinct == 1`. The dominant-share bound catches the
# near-miss: a frame that is 99.9% one colour with a few stray pixels is still
# a game that did not draw, and a strict distinct-count test would pass it.
if distinct < 2 or dominant > 0.995:
    print(f"  - {path} is blank: {distinct} distinct colours sampled, "
          f"{dominant:.1%} of pixels are the same one")
    sys.exit(1)

print(f"    {width}x{rows}, {distinct} distinct colours sampled, "
      f"largest share {dominant:.1%}")
PY
    then
        echo "PSP boot FAILED for $pbp: the saved frame is blank -- it booted and drew nothing"
        failed=1
    else
        echo "PSP boot OK: $pbp - ran ${seconds}s and presented a non-blank frame"
    fi

    rm -rf "$shot_dir"
    rm -f "$log"
done

# A loop that ran over nothing reports success forever, which is the shape
# every guard in this repo is written to avoid.
[[ "$checked" -gt 0 ]] || die "checked no EBOOTs; nothing was verified"

[[ "$failed" -eq 0 ]] || exit 1
