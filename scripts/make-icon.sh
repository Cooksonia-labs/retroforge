#!/usr/bin/env bash
#
# make-icon.sh <game-dir> "<Title>"
#
# Writes <game-dir>/icon.png: a 128x48 PNG with a coloured background and the
# title across it. That is exactly the size the Homebrew Channel expects, and
# the point of this script is that no game ever ships iconless (an app with no
# icon.png shows as a blank tile in HBC).
#
# ImageMagick runs inside the toolchain container, so nothing but Docker has
# to be installed.
#
#   ./scripts/make-icon.sh wii-starter "Wii Starter"
#
set -euo pipefail

readonly ICON_W=128
readonly ICON_H=48
readonly DEFAULT_IMAGE="retroforge/toolchain:dev"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPT_DIR
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"
readonly REPO_ROOT
readonly IMAGE="${RETROFORGE_IMAGE:-$DEFAULT_IMAGE}"

# RETROFORGE_SANDBOX / RETROFORGE_NO_NETWORK -- the container restrictions,
# kept in one file so five scripts cannot drift apart. See toolchain/sandbox.sh.
# shellcheck source=toolchain/sandbox.sh
. "${REPO_ROOT}/toolchain/sandbox.sh"

die() { echo "make-icon.sh: $*" >&2; exit 1; }

usage() {
    echo 'usage: make-icon.sh <game-dir> "<Title>"' >&2
    echo "  writes a ${ICON_W}x${ICON_H} <game-dir>/icon.png" >&2
    exit 2
}

[[ $# -eq 2 ]] || usage
[[ -n "${1:-}" && -n "${2:-}" ]] || usage

game_arg="$1"
title="$2"
[[ -d "$game_arg" ]] || die "no such directory: $game_arg"

game_dir="$(cd "$game_arg" && pwd -P)"
command -v docker >/dev/null 2>&1 || die "docker is not installed or not on PATH"

if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
    echo "make-icon.sh: image $IMAGE not found, building it from toolchain/"
    docker build -t "$IMAGE" "$REPO_ROOT/toolchain"
fi

echo "make-icon.sh: generating ${ICON_W}x${ICON_H} icon for \"$title\""

# The title is passed as an environment variable rather than interpolated into
# the shell command, so a title containing quotes or $(...) is data, not code.
#
# Everything (hashing and drawing) happens in one container invocation: the
# background hue is derived from the title so each game gets a distinct but
# *stable* colour. A build artifact should never depend on randomness.
docker run --rm \
    "${RETROFORGE_SANDBOX[@]}" \
    "${RETROFORGE_NO_NETWORK[@]}" \
    -v "$game_dir":/game \
    -w /game \
    --user "$(id -u):$(id -g)" \
    -e TITLE="$title" \
    -e ICON_W="$ICON_W" \
    -e ICON_H="$ICON_H" \
    -e HOME=/tmp \
    -e XDG_CACHE_HOME=/tmp \
    "$IMAGE" bash -euo pipefail -c '
        im="$(command -v magick || command -v convert)"

        # First byte of the title hash -> hue. Fixed saturation and a dark
        # lightness keep white text readable on every generated colour.
        byte=$(printf "%s" "$TITLE" | sha256sum | cut -c1-2)
        hue=$(( 0x$byte * 360 / 256 ))
        bg="hsl(${hue},55%,30%)"

        # The inner label is given a box 12px narrower and 12px shorter than
        # the icon; ImageMagick picks the largest point size that fits, so a
        # long title shrinks instead of overflowing.
        # +set date:* / -strip / exclude-chunk: ImageMagick otherwise stamps
        # date:create and date:modify into tEXt chunks, which makes the icon
        # a different file on every run even when nothing changed. A build
        # artifact should be byte-reproducible from its inputs.
        "$im" -size "${ICON_W}x${ICON_H}" "xc:${bg}" \
            \( -size "$(( ICON_W - 12 ))x$(( ICON_H - 12 ))" \
               -background none -fill white -font DejaVu-Sans-Bold \
               -gravity center "label:${TITLE}" \) \
            -gravity center -composite \
            +set date:create +set date:modify -strip \
            -define png:exclude-chunk=date,time,tIME \
            "png32:/game/icon.png"
    '

out="$game_dir/icon.png"
[[ -f "$out" ]] || die "ImageMagick reported success but produced no icon.png"

# Verify the dimensions by reading the PNG IHDR directly rather than trusting
# the tool that just wrote the file. HBC rejects anything that is not 128x48,
# and that rejection happens on the console, far from here.
python3 - "$out" "$ICON_W" "$ICON_H" <<'PY'
import struct, sys

path, want_w, want_h = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
data = open(path, "rb").read()

if data[:8] != b"\x89PNG\r\n\x1a\n":
    sys.exit(f"make-icon.sh: {path} is not a PNG")
if data[12:16] != b"IHDR":
    sys.exit(f"make-icon.sh: {path} has no IHDR where one is required")

width, height = struct.unpack_from(">II", data, 16)
if (width, height) != (want_w, want_h):
    sys.exit(f"make-icon.sh: {path} is {width}x{height}, expected {want_w}x{want_h}")

print(f"make-icon.sh: {path} verified {width}x{height} PNG ({len(data)} bytes)")
PY
