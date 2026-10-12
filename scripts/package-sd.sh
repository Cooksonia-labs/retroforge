#!/usr/bin/env bash
#
# package-sd.sh <game-dir>
#
# Builds dist/<game-name>-sd.zip, laid out exactly as the Homebrew Channel
# wants it on an SD card:
#
#     apps/<game-name>/boot.dol
#     apps/<game-name>/meta.xml
#     apps/<game-name>/icon.png
#
# Unzip it to the root of a FAT32 SD card and the game appears in HBC.
#
#   ./scripts/package-sd.sh wii-starter
#
set -euo pipefail

readonly SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"

die() { echo "package-sd.sh: $*" >&2; exit 1; }

usage() {
    echo "usage: package-sd.sh <game-dir>" >&2
    echo "  writes dist/<game-name>-sd.zip containing apps/<game-name>/" >&2
    exit 2
}

[[ $# -eq 1 ]] || usage
[[ -n "${1:-}" ]] || usage

game_arg="$1"
[[ -d "$game_arg" ]] || die "no such directory: $game_arg"

game_dir="$(cd "$game_arg" && pwd -P)"
game_name="$(basename "$game_dir")"
[[ -n "$game_name" ]] || die "could not derive a game name from: $game_arg"

command -v zip >/dev/null 2>&1 || die "zip is not installed or not on PATH"

boot_dol="$REPO_ROOT/dist/$game_name/boot.dol"
meta_xml="$game_dir/meta.xml"
icon_png="$game_dir/icon.png"

# Name the fixing command. "No such file" on its own sends people hunting.
[[ -f "$boot_dol" ]] || die "missing dist/$game_name/boot.dol -- run: ./toolchain/build.sh $game_arg"
[[ -f "$meta_xml" ]] || die "missing $game_arg/meta.xml -- every HBC app needs one"
[[ -f "$icon_png" ]] || die "missing $game_arg/icon.png -- run: ./scripts/make-icon.sh $game_arg \"<Title>\""

zip_path="$REPO_ROOT/dist/$game_name-sd.zip"

stage="$(mktemp -d -t retroforge-sd.XXXXXX)"
trap 'rm -rf "$stage"' EXIT

app_dir="$stage/apps/$game_name"
mkdir -p "$app_dir"
cp -f "$boot_dol" "$app_dir/boot.dol"
cp -f "$meta_xml" "$app_dir/meta.xml"
cp -f "$icon_png" "$app_dir/icon.png"

# zip APPENDS to an existing archive. Without this, re-packaging a game would
# quietly accumulate stale entries from previous runs and the zip would still
# look fine at a glance.
rm -f "$zip_path"
mkdir -p "$(dirname "$zip_path")"

# Zipping from inside the staging dir is what keeps the archive paths
# relative -- otherwise the host's directory layout ends up baked in.
( cd "$stage" && zip -q -r "$zip_path" apps )

[[ -f "$zip_path" ]] || die "zip reported success but produced no archive"

# Verify the archive actually contains the three expected entries and nothing
# unexpected, rather than trusting that the staging step did its job.
python3 - "$zip_path" "$game_name" <<'PY'
import sys, zipfile

path, game = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(path) as z:
    names = sorted(n for n in z.namelist() if not n.endswith("/"))

expected = sorted([
    f"apps/{game}/boot.dol",
    f"apps/{game}/meta.xml",
    f"apps/{game}/icon.png",
])

if names != expected:
    print(f"package-sd.sh: unexpected archive contents in {path}", file=sys.stderr)
    for n in sorted(set(names) - set(expected)):
        print(f"  unexpected: {n}", file=sys.stderr)
    for n in sorted(set(expected) - set(names)):
        print(f"  missing:    {n}", file=sys.stderr)
    sys.exit(1)

print(f"package-sd.sh: verified {len(names)} entries in {path}")
PY

echo "package-sd.sh: dist/$game_name-sd.zip ($(wc -c <"$zip_path" | tr -d ' ') bytes)"
