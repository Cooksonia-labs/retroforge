#!/usr/bin/env bash
#
# build-godot.sh -- export a Godot game to the web, in the Godot build box.
#
#     ./toolchain/build-godot.sh templates-godot/top-down
#     ./toolchain/build-godot.sh games/<slug>
#     ./toolchain/build-godot.sh --desktop templates-godot/stealth
#
# --desktop ALSO exports every desktop preset the game declares ("Linux",
# "Windows Desktop", "macOS") to dist/<game>/desktop/<platform>/ and checks
# them with scripts/check-godot-desktop.py. The web build always happens: it is
# the one a game page plays.
#
# Writes dist/<game>/godot/index.html plus its .js, .wasm and .pck, which the
# server serves at /play/<game>/ and the game page embeds. Prints one
# "-> dist/.../index.html" line, the same shape toolchain/build.sh prints for
# the consoles, so the forge pipeline reads the artifact path the same way.
#
# Before exporting, a game that ships tests/selftest.gd is PLAYED headless by
# it (every wave, the boss, both endings, the save) and is not exported if it
# fails. The template ships one; the export leaves tests/ out of the build.
#
# The container runs under toolchain/sandbox.sh's flags and with NO network,
# exactly like every console build: a game is untrusted code.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd -P)"
readonly DEFAULT_IMAGE_GODOT="retroforge/toolchain-godot:dev"
readonly LOG_TAIL_LINES=60

# shellcheck source=toolchain/sandbox.sh
source "$SCRIPT_DIR/sandbox.sh"

die() { echo "build-godot.sh: $*" >&2; exit 1; }

desktop=0
if [[ "${1:-}" == "--desktop" ]]; then
    desktop=1
    shift
fi
[[ $# -eq 1 ]] || die "usage: toolchain/build-godot.sh [--desktop] <game-dir>"
[[ -d "$1" ]] || die "no such directory: $1"
game_dir="$(cd "$1" && pwd -P)"
game_name="$(basename "$game_dir")"
[[ -f "$game_dir/project.godot" ]] || die "$1 has no project.godot -- is it a Godot game?"
[[ -f "$game_dir/export_presets.cfg" ]] || die "$1 has no export_presets.cfg -- the Web preset lives there"
grep -q '^platform="Web"' "$game_dir/export_presets.cfg" \
    || die "$1/export_presets.cfg has no Web preset"

command -v docker >/dev/null 2>&1 || die "docker is not installed or not on PATH"
IMAGE="${RETROFORGE_IMAGE_GODOT:-$DEFAULT_IMAGE_GODOT}"
if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
    echo "build-godot.sh: image $IMAGE not found, building it from toolchain/Dockerfile.godot"
    docker build -f "$SCRIPT_DIR/Dockerfile.godot" -t "$IMAGE" "$SCRIPT_DIR"
fi

log="$(mktemp -t quovel-godot.XXXXXX)"
trap 'rm -f "$log"' EXIT

echo "build-godot.sh: exporting $game_name for the web in $IMAGE"
set +e
# HOME on the tmpfs, because the image is read-only and Godot keeps its
# editor data under $HOME. The templates are linked in from the image.
docker run --rm \
    "${RETROFORGE_SANDBOX[@]}" \
    "${RETROFORGE_NO_NETWORK[@]}" \
    -v "$game_dir":/game \
    -w /game \
    -e HOME=/tmp/home \
    -e QUOVEL_DESKTOP="$desktop" \
    -e QUOVEL_GAME="$game_name" \
    --user "$(id -u):$(id -g)" \
    "$IMAGE" sh -c 'set -e
        rm -rf build
        mkdir -p "$HOME/.local/share/godot" build
        ln -sfn "$GODOT_TEMPLATES_DIR" "$HOME/.local/share/godot/export_templates"
        godot --headless --path . --import
        if [ -f tests/selftest.gd ]; then
            godot --headless --path . --script res://tests/selftest.gd
        fi
        godot --headless --path . --export-release Web build/index.html
        if [ "$QUOVEL_DESKTOP" = 1 ]; then
            if grep -q "^name=\"Linux\"" export_presets.cfg; then
                mkdir -p build/desktop/linux
                godot --headless --path . --export-release Linux "build/desktop/linux/$QUOVEL_GAME.x86_64"
            fi
            if grep -q "^name=\"Windows Desktop\"" export_presets.cfg; then
                mkdir -p build/desktop/windows
                godot --headless --path . --export-release "Windows Desktop" "build/desktop/windows/$QUOVEL_GAME.exe"
            fi
            if grep -q "^name=\"macOS\"" export_presets.cfg; then
                mkdir -p build/desktop/macos
                godot --headless --path . --export-release macOS "build/desktop/macos/$QUOVEL_GAME.zip"
            fi
        fi' >"$log" 2>&1
status=$?
set -e

if [[ $status -ne 0 || ! -f "$game_dir/build/index.html" ]]; then
    {
        echo
        echo "build-godot.sh: EXPORT FAILED for $game_name (exit $status)"
        echo "build-godot.sh: last $LOG_TAIL_LINES lines of Godot output:"
        echo "---------------------------------------------------------------"
        tail -n "$LOG_TAIL_LINES" "$log"
        echo "---------------------------------------------------------------"
    } >&2
    exit $(( status == 0 ? 1 : status ))
fi
cat "$log"

out_rel="dist/$game_name/godot"
out_dir="$REPO_ROOT/$out_rel"
rm -rf "$out_dir"
mkdir -p "$out_dir"
cp -f "$game_dir"/build/index.* "$out_dir"/
echo "build-godot.sh: index.html -> $out_rel/index.html" \
     "($(du -sk "$out_dir" | cut -f1) KB in $(ls "$out_dir" | wc -l | tr -d ' ') files)"

if [[ $desktop -eq 1 ]]; then
    [[ -d "$game_dir/build/desktop" ]] || die "--desktop: $game_name declares no Linux, Windows Desktop or macOS preset"
    desk_rel="dist/$game_name/desktop"
    rm -rf "${REPO_ROOT:?}/$desk_rel"
    mkdir -p "$REPO_ROOT/$desk_rel"
    cp -R "$game_dir/build/desktop/." "$REPO_ROOT/$desk_rel/"
    python3 "$REPO_ROOT/scripts/check-godot-desktop.py" "$REPO_ROOT/$desk_rel"
    for platform_dir in "$REPO_ROOT/$desk_rel"/*/; do
        echo "build-godot.sh: $(basename "$platform_dir") -> $desk_rel/$(basename "$platform_dir")/" \
             "($(du -sk "$platform_dir" | cut -f1) KB)"
    done
fi
