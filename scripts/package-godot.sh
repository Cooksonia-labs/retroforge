#!/usr/bin/env bash
#
# package-godot.sh -- zip a Godot web export so it can be downloaded and
# hosted anywhere (itch.io, a static site, a USB stick and a local server).
#
#     ./scripts/package-godot.sh templates-godot/top-down
#
# Reads dist/<game>/godot/ (toolchain/build-godot.sh writes it) and writes
# dist/<game>-godot.zip holding <game>/index.html and its files plus a
# README.txt. Checks the export first with scripts/check-godot.py, so a
# broken export is never packaged.
#
# When `build-godot.sh --desktop` has also written dist/<game>/desktop/, each
# platform there becomes its own download -- dist/<game>-linux.zip,
# -windows.zip and -macos.zip -- each with a README that says plainly what the
# first launch looks like, because none of these builds is signed by a
# registered developer and every OS says so the first time.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd -P)"
die() { echo "package-godot.sh: $*" >&2; exit 1; }

[[ $# -eq 1 ]] || die "usage: scripts/package-godot.sh <game-dir>"
[[ -d "$1" ]] || die "no such directory: $1"
game_name="$(basename "$(cd "$1" && pwd -P)")"
export_dir="$REPO_ROOT/dist/$game_name/godot"
desktop_dir="$REPO_ROOT/dist/$game_name/desktop"
# A desktop-only game (the cinematic template) has no web export at all, so
# the web zip is made when there is one, and the run fails only when there is
# nothing to package of either kind.
[[ -f "$export_dir/index.html" || -d "$desktop_dir" ]] \
    || die "no export at dist/$game_name/godot or dist/$game_name/desktop -- run ./toolchain/build-godot.sh [--desktop] $1 first"
command -v zip >/dev/null 2>&1 || die "zip is not installed or not on PATH"

stage="$(mktemp -d -t quovel-godot-pkg.XXXXXX)"
trap 'rm -rf "$stage"' EXIT

if [[ -f "$export_dir/index.html" ]]; then
    python3 "$SCRIPT_DIR/check-godot.py" "$export_dir"

    mkdir -p "$stage/$game_name"
    cp -f "$export_dir"/* "$stage/$game_name/"
    cat >"$stage/$game_name/README.txt" <<TXT
$game_name -- a game made with Quovel, built with the Godot engine (MIT).

Play it in a browser. Browsers will not run it from a double-clicked file,
so serve this folder over http, for example:

    python3 -m http.server --directory $game_name 8000

then open http://localhost:8000. Or upload the folder to any static host
(itch.io: zip this folder and upload it as an HTML game).

High scores are saved in the browser.
TXT

    zip_path="$REPO_ROOT/dist/$game_name-godot.zip"
    rm -f "$zip_path"
    ( cd "$stage" && zip -q -r "$zip_path" "$game_name" )
    echo "package-godot.sh: $game_name -> dist/$game_name-godot.zip"
fi

if [[ -d "$desktop_dir" ]]; then
    python3 "$SCRIPT_DIR/check-godot-desktop.py" "$desktop_dir"
    for platform in linux windows macos; do
        [[ -d "$desktop_dir/$platform" ]] || continue
        pstage="$stage/desktop-$platform/$game_name"
        mkdir -p "$pstage"
        case "$platform" in
            linux)
                cp -f "$desktop_dir/linux/"*.x86_64 "$pstage/"
                cat >"$pstage/README.txt" <<TXT
$game_name for Linux (x86-64) -- made with Quovel, built with Godot (MIT).

    chmod +x $game_name.x86_64
    ./$game_name.x86_64

Needs a graphics card with Vulkan drivers for the full lighting; on older
hardware run it with --rendering-driver opengl3. Progress is saved in
~/.local/share/godot/app_userdata/.
TXT
                ;;
            windows)
                cp -f "$desktop_dir/windows/"*.exe "$pstage/"
                cat >"$pstage/README.txt" <<TXT
$game_name for Windows (64-bit) -- made with Quovel, built with Godot (MIT).

Double-click $game_name.exe. The first time, Windows SmartScreen may say it
"protected your PC", because this build is not signed by a registered
publisher: choose "More info", then "Run anyway". Progress is saved in
%APPDATA%\\Godot\\app_userdata\\.
TXT
                ;;
            macos)
                ( cd "$pstage" && unzip -q "$desktop_dir/macos/"*.zip )
                cat >"$pstage/README.txt" <<TXT
$game_name for macOS (Apple Silicon and Intel) -- made with Quovel, built
with Godot (MIT).

Drag the app to Applications. The first time, macOS will not open it from a
double-click, because it is not signed by a registered Apple developer:
right-click (or Control-click) the app, choose Open, then Open again. After
that it opens normally.
TXT
                ;;
        esac
        pzip="$REPO_ROOT/dist/$game_name-$platform.zip"
        rm -f "$pzip"
        ( cd "$stage/desktop-$platform" && zip -q -r -y "$pzip" "$game_name" )
        echo "package-godot.sh: $game_name -> dist/$game_name-$platform.zip ($(du -k "$pzip" | cut -f1) KB)"
    done
fi
