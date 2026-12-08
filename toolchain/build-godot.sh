#!/usr/bin/env bash
#
# build-godot.sh -- export a Godot game to the web, in the Godot build box.
#
#     ./toolchain/build-godot.sh templates-godot/top-down
#     ./toolchain/build-godot.sh games/<slug>
#     ./toolchain/build-godot.sh --desktop templates-godot/stealth
#     ./toolchain/build-godot.sh --desktop --demo games/slack-water
#
# --desktop ALSO exports every desktop preset the game declares ("Linux",
# "Windows Desktop", "macOS") to dist/<game>/desktop/<platform>/ and checks
# them with scripts/check-godot-desktop.py. The web build happens whenever the
# game has a Web preset: it is the one a game page plays.
#
# A DESKTOP-ONLY game (the cinematic template: realistic people are too heavy
# for a browser) has no Web preset, needs --desktop, and is never exported to
# dist/<game>/godot/. If it is cast with downloaded people (tools/
# fetch_assets.py), they must be fetched BEFORE this runs: the build box has
# no network, by design.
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
# --demo (with --desktop) exports the "<platform> Demo" twins of the desktop
# presets instead: the same game with the "demo" feature tag, which makes it
# honour the "demo" block in missions/campaign.json -- its first N missions,
# then an end card. The demo lands where the full build would, in
# dist/<game>/desktop/, so scripts/package-godot.sh and the game page's
# downloads need nothing new: whichever build was made last is the download.
# A game with no "demo" block is refused rather than exported as a full game
# with "demo" in its name.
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
demo=0
while [[ "${1:-}" == --* ]]; do
    case "$1" in
        --desktop) desktop=1 ;;
        --demo) demo=1 ;;
        *) die "unknown option $1 (usage: toolchain/build-godot.sh [--desktop [--demo]] <game-dir>)" ;;
    esac
    shift
done
[[ $# -eq 1 ]] || die "usage: toolchain/build-godot.sh [--desktop [--demo]] <game-dir>"
[[ $demo -eq 0 || $desktop -eq 1 ]] || die "--demo is a desktop build: use --desktop --demo"
[[ -d "$1" ]] || die "no such directory: $1"
game_dir="$(cd "$1" && pwd -P)"
game_name="$(basename "$game_dir")"
[[ -f "$game_dir/project.godot" ]] || die "$1 has no project.godot -- is it a Godot game?"
[[ -f "$game_dir/export_presets.cfg" ]] || die "$1 has no export_presets.cfg -- the export presets live there"
web=1
if ! grep -q '^platform="Web"' "$game_dir/export_presets.cfg"; then
    web=0
    [[ $desktop -eq 1 ]] || die "$1 is desktop-only (no Web preset): build it with --desktop"
fi
preset_suffix=""
desk_build="build/desktop"
if [[ $demo -eq 1 ]]; then
    grep -q '"demo"' "$game_dir/missions/campaign.json" 2>/dev/null \
        || die "--demo: $1 has no \"demo\" block in missions/campaign.json, so a demo build would be the full game"
    grep -q '^name="[^"]* Demo"' "$game_dir/export_presets.cfg" \
        || die "--demo: $1 declares no \"... Demo\" export presets (custom_features=\"demo\")"
    if [[ -f "$game_dir/tools/demo_filter.py" ]]; then
        python3 "$game_dir/tools/demo_filter.py" --check \
            || die "--demo: the Demo presets do not match the demo's chapters -- run python3 $1/tools/demo_filter.py"
    fi
    preset_suffix=" Demo"
    desk_build="build/desktop-demo"
    web=0
fi
if [[ -f "$game_dir/tools/fetch_assets.py" ]] && ! python3 "$game_dir/tools/fetch_assets.py" --check >/dev/null; then
    die "$1 is cast with downloaded people that are not there yet: run python3 $1/tools/fetch_assets.py first (the build box has no network)"
fi

# Prompt 55: a game reaches nothing outside itself, or it is not exported.
# Its web build runs in strangers' browsers and its desktop build on their
# computers; see scripts/check-godot-safety.py for what is refused and why.
python3 "$REPO_ROOT/scripts/check-godot-safety.py" "$game_dir" \
    || die "$1 uses an API a Quovel game may not (network, programs, native code or runtime code) -- see above"

command -v docker >/dev/null 2>&1 || die "docker is not installed or not on PATH"
IMAGE="${RETROFORGE_IMAGE_GODOT:-$DEFAULT_IMAGE_GODOT}"
if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
    echo "build-godot.sh: image $IMAGE not found, building it from toolchain/Dockerfile.godot"
    docker build -f "$SCRIPT_DIR/Dockerfile.godot" -t "$IMAGE" "$SCRIPT_DIR"
fi

log="$(mktemp -t quovel-godot.XXXXXX)"
trap 'rm -f "$log"' EXIT

echo "build-godot.sh: exporting $game_name$([[ $demo -eq 1 ]] && echo ' (demo)') in $IMAGE ($([[ $web -eq 1 ]] && echo web)$([[ $web -eq 1 && $desktop -eq 1 ]] && echo ' + ')$([[ $desktop -eq 1 ]] && echo desktop))"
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
    -e QUOVEL_WEB="$web" \
    -e QUOVEL_GAME="$game_name" \
    -e QUOVEL_SUFFIX="$preset_suffix" \
    -e QUOVEL_DESK="$desk_build" \
    -e QUOVEL_DEMO="$demo" \
    --user "$(id -u):$(id -g)" \
    "$IMAGE" sh -c 'set -e
        rm -rf build
        mkdir -p "$HOME/.local/share/godot" build
        ln -sfn "$GODOT_TEMPLATES_DIR" "$HOME/.local/share/godot/export_templates"
        godot --headless --path . --import
        if [ -f tests/selftest.gd ]; then
            godot --headless --path . --script res://tests/selftest.gd
            if [ "$QUOVEL_DEMO" = 1 ]; then
                godot --headless --path . --script res://tests/selftest.gd -- --demo
            fi
        fi
        if [ "$QUOVEL_WEB" = 1 ]; then
            godot --headless --path . --export-release Web build/index.html
        fi
        if [ "$QUOVEL_DESKTOP" = 1 ]; then
            if grep -q "^name=\"Linux$QUOVEL_SUFFIX\"" export_presets.cfg; then
                mkdir -p "$QUOVEL_DESK/linux"
                godot --headless --path . --export-release "Linux$QUOVEL_SUFFIX" "$QUOVEL_DESK/linux/$QUOVEL_GAME.x86_64"
            fi
            if grep -q "^name=\"Windows Desktop$QUOVEL_SUFFIX\"" export_presets.cfg; then
                mkdir -p "$QUOVEL_DESK/windows"
                godot --headless --path . --export-release "Windows Desktop$QUOVEL_SUFFIX" "$QUOVEL_DESK/windows/$QUOVEL_GAME.exe"
            fi
            if grep -q "^name=\"macOS$QUOVEL_SUFFIX\"" export_presets.cfg; then
                mkdir -p "$QUOVEL_DESK/macos"
                godot --headless --path . --export-release "macOS$QUOVEL_SUFFIX" "$QUOVEL_DESK/macos/$QUOVEL_GAME.zip"
            fi
        fi' >"$log" 2>&1
status=$?
set -e

if [[ $status -ne 0 || ( $web -eq 1 && ! -f "$game_dir/build/index.html" ) ]]; then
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

if [[ $web -eq 1 ]]; then
    out_rel="dist/$game_name/godot"
    out_dir="$REPO_ROOT/$out_rel"
    rm -rf "$out_dir"
    mkdir -p "$out_dir"
    cp -f "$game_dir"/build/index.* "$out_dir"/
    echo "build-godot.sh: index.html -> $out_rel/index.html" \
         "($(du -sk "$out_dir" | cut -f1) KB in $(ls "$out_dir" | wc -l | tr -d ' ') files)"
fi

if [[ $desktop -eq 1 ]]; then
    [[ -d "$game_dir/$desk_build" ]] || die "--desktop: $game_name declares no Linux, Windows Desktop or macOS preset"
    desk_rel="dist/$game_name/desktop"
    rm -rf "${REPO_ROOT:?}/$desk_rel"
    mkdir -p "$REPO_ROOT/$desk_rel"
    cp -R "$game_dir/$desk_build/." "$REPO_ROOT/$desk_rel/"
    python3 "$REPO_ROOT/scripts/check-godot-desktop.py" "$REPO_ROOT/$desk_rel"
    for platform_dir in "$REPO_ROOT/$desk_rel"/*/; do
        echo "build-godot.sh: $(basename "$platform_dir") -> $desk_rel/$(basename "$platform_dir")/" \
             "($(du -sk "$platform_dir" | cut -f1) KB)"
    done
fi
