#!/usr/bin/env bash
#
# art-retrofit.sh <in-image> <out.png> <width> <height> [colours]
#
# Forces an image from an AI art provider into something a Wii can draw and a
# 32x32 sprite can be. This is the step people skip, and skipping it is why
# "I connected an image generator to my retro game" usually produces mush.
#
# A modern generator returns a 1024x1024 photographic render. Scaled down the
# ordinary way it becomes a grey smear, because a smooth filter averages
# neighbouring pixels and at this size every pixel is an edge. Four things fix
# that, in this order:
#
#   -filter point   nearest-neighbour. Hard pixel edges instead of blur; this
#                   is the single biggest difference between pixel art and a
#                   thumbnail.
#   -resize WxH!    exact power-of-two, ignoring aspect ratio. The ! matters:
#                   without it ImageMagick preserves aspect and you get 64x41,
#                   which GRRLIB may draw as nothing at all.
#   -colors N       quantise to a small palette, which is what makes it read
#                   as a sprite rather than a photo of one.
#   -dither None    no dithering. Dither scatters lone pixels to fake colours
#                   it does not have; at 32x32 that reads as dirt.
#
# Also -depth 8, because the container's ImageMagick is a Q16 build and would
# otherwise write 16 bits per channel -- twice the bytes, for a palette of
# sixteen colours, in a file that ends up inside the .dol.
#
# Runs ImageMagick INSIDE the toolchain container, exactly as make-icon.sh
# does, so nothing extra has to be installed on the host. There is no
# ImageMagick on this machine and there does not need to be.
#
#   ./scripts/art-retrofit.sh /tmp/from-provider.png games/x/data/player.png 32 32
set -euo pipefail

readonly DEFAULT_IMAGE="retroforge/toolchain:dev"
readonly DEFAULT_COLOURS=16

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPT_DIR
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"
readonly REPO_ROOT
readonly IMAGE="${RETROFORGE_IMAGE:-$DEFAULT_IMAGE}"

# RETROFORGE_SANDBOX / RETROFORGE_NO_NETWORK -- the container restrictions,
# kept in one file so five scripts cannot drift apart. See toolchain/sandbox.sh.
# shellcheck source=toolchain/sandbox.sh
. "${REPO_ROOT}/toolchain/sandbox.sh"

die() { echo "art-retrofit.sh: $*" >&2; exit 1; }

usage() {
    echo "usage: art-retrofit.sh <in-image> <out.png> <width> <height> [colours]" >&2
    exit 2
}

[[ $# -ge 4 && $# -le 5 ]] || usage

in_arg="$1"
out_arg="$2"
width="$3"
height="$4"
colours="${5:-$DEFAULT_COLOURS}"

[[ -f "$in_arg" ]] || die "no such file: $in_arg"
command -v docker >/dev/null 2>&1 || die "docker is not installed or not on PATH"

# Refused here as well as checked afterwards. A caller asking for 48x48 has
# made a mistake worth naming rather than a file worth writing.
python3 - "$width" "$height" <<'PY' || exit 1
import sys
for label, raw in (("width", sys.argv[1]), ("height", sys.argv[2])):
    try:
        value = int(raw)
    except ValueError:
        print(f"art-retrofit.sh: {label} {raw!r} is not a number", file=sys.stderr)
        raise SystemExit(1)
    if value <= 0 or (value & (value - 1)) != 0:
        print(f"art-retrofit.sh: {label} {value} is not a power of two",
              file=sys.stderr)
        raise SystemExit(1)
PY

if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
    echo "art-retrofit.sh: image $IMAGE not found, building it from toolchain/"
    docker build -t "$IMAGE" "$REPO_ROOT/toolchain"
fi

in_path="$(cd "$(dirname "$in_arg")" && pwd -P)/$(basename "$in_arg")"
out_dir="$(cd "$(dirname "$out_arg")" 2>/dev/null && pwd -P)" \
    || die "no such directory for the output: $(dirname "$out_arg")"
out_name="$(basename "$out_arg")"

echo "art-retrofit.sh: ${width}x${height}, ${colours} colours, nearest-neighbour"

docker run --rm \
    "${RETROFORGE_SANDBOX[@]}" \
    "${RETROFORGE_NO_NETWORK[@]}" \
    -v "$in_path":/in/source:ro \
    -v "$out_dir":/out \
    -e WIDTH="$width" \
    -e HEIGHT="$height" \
    -e COLOURS="$colours" \
    -e OUT_NAME="$out_name" \
    -e HOME=/tmp \
    -e XDG_CACHE_HOME=/tmp \
    "$IMAGE" bash -euo pipefail -c '
        im="$(command -v magick || command -v convert)"

        # +set date:* / -strip / exclude-chunk: ImageMagick otherwise stamps
        # date:create and date:modify into tEXt chunks, which would make the
        # same input produce a different file every run. Everything generated
        # here is byte-reproducible from its inputs, and art is no exception.
        "$im" /in/source \
            -alpha on \
            -filter point \
            -resize "${WIDTH}x${HEIGHT}!" \
            -colors "$COLOURS" \
            -dither None \
            -depth 8 \
            +set date:create +set date:modify -strip \
            -define png:exclude-chunk=date,time,tIME \
            "png32:/out/${OUT_NAME}"
    '

out="$out_dir/$out_name"
[[ -f "$out" ]] || die "ImageMagick reported success but produced no $out_name"

# Verify what actually landed rather than trusting the tool that wrote it --
# the same habit as make-icon.sh, and gen-art.py's --check is already the
# checker, so use it rather than writing a second one that could disagree.
python3 "$SCRIPT_DIR/gen-art.py" --check "$out" \
    || die "the retrofitted image is not a texture this console can draw"

echo "art-retrofit.sh: $out_arg ($(wc -c <"$out" | tr -d ' ') bytes)"
