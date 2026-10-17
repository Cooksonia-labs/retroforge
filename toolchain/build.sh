#!/usr/bin/env bash
#
# build.sh <game-dir>
#
# Compiles a game in the Retro Forge toolchain container and copies the result
# to dist/<game-name>/boot.dol -- the filename the Homebrew Channel expects.
#
# Nothing needs to be installed but Docker.
#
#   ./toolchain/build.sh wii-starter
#   RETROFORGE_IMAGE=retroforge/wii-toolchain:ci ./toolchain/build.sh games/foo
#
set -euo pipefail

# How much of the compiler log to show when a build fails. 80 lines is right
# for a person reading a terminal.
#
# Overridable because the tail is also the ONLY thing a caller gets: the full
# log lives in a tempfile that is deleted on exit. That matters for
# forge/cli.js, which feeds this output straight back to the agent that has to
# fix the build -- and `tail` keeps the LAST n lines, so a long error cascade
# pushes the FIRST error, the one that actually caused it, off the top.
readonly LOG_TAIL_LINES="${LOG_TAIL_LINES:-80}"
readonly DEFAULT_IMAGE="retroforge/wii-toolchain:dev"

readonly SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"
readonly IMAGE="${RETROFORGE_IMAGE:-$DEFAULT_IMAGE}"

die() { echo "build.sh: $*" >&2; exit 1; }

usage() {
    echo "usage: build.sh <game-dir>" >&2
    echo "  compiles <game-dir> and writes dist/<game-name>/boot.dol" >&2
    exit 2
}

[[ $# -eq 1 ]] || usage
[[ -n "${1:-}" ]] || usage

game_arg="$1"
[[ -d "$game_arg" ]] || die "no such directory: $game_arg"

# pwd -P rather than realpath: realpath is not guaranteed on macOS, and this
# also strips any trailing slash so the game name cannot come out empty.
game_dir="$(cd "$game_arg" && pwd -P)"
game_name="$(basename "$game_dir")"
[[ -n "$game_name" ]] || die "could not derive a game name from: $game_arg"
[[ -f "$game_dir/Makefile" ]] || die "$game_arg has no Makefile -- is it a game directory?"

command -v docker >/dev/null 2>&1 || die "docker is not installed or not on PATH"

# Reuse the image if it is already present. CI pre-builds it with a layer
# cache and passes the tag in, so this must not rebuild underneath it.
if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
    echo "build.sh: image $IMAGE not found, building it from toolchain/"
    docker build -t "$IMAGE" "$REPO_ROOT/toolchain"
fi

log="$(mktemp -t retroforge-build.XXXXXX)"
trap 'rm -f "$log"' EXIT

# A game that shares code from templates/common needs to reach outside its
# own directory, so mounting only the game dir is not enough. When the game
# lives inside the repo, mount the repo root and work from the game's path
# within it: then "../templates/common" resolves in the container exactly as
# it does for someone building with a local devkitPro install.
#
# A game outside the repo keeps the old single-directory mount -- it cannot
# be sharing repo templates anyway.
case "$game_dir" in
    "$REPO_ROOT"/*)
        mount_src="$REPO_ROOT"
        mount_dst=/work
        workdir="/work/${game_dir#"$REPO_ROOT"/}"
        ;;
    *)
        mount_src="$game_dir"
        mount_dst=/game
        workdir=/game
        ;;
esac

echo "build.sh: compiling $game_name in $IMAGE"

# The compiler output goes to a file, NOT through a pipe. Piping here would
# make $? the exit status of tail/tee rather than of make, which is precisely
# how a broken build gets reported as a success.
set +e
docker run --rm \
    -v "$mount_src":"$mount_dst" \
    -w "$workdir" \
    --user "$(id -u):$(id -g)" \
    "$IMAGE" make >"$log" 2>&1
make_status=$?
set -e

if [[ $make_status -ne 0 ]]; then
    {
        echo
        echo "build.sh: BUILD FAILED for $game_name (make exited $make_status)"
        echo "build.sh: last $LOG_TAIL_LINES lines of compiler output:"
        echo "---------------------------------------------------------------"
        tail -n "$LOG_TAIL_LINES" "$log"
        echo "---------------------------------------------------------------"
    } >&2
    exit "$make_status"
fi

cat "$log"

# Prefer <game-name>.dol; otherwise accept a single .dol. Never guess between
# several -- picking the wrong one would ship the wrong game.
dol="$game_dir/$game_name.dol"
if [[ ! -f "$dol" ]]; then
    shopt -s nullglob
    candidates=("$game_dir"/*.dol)
    shopt -u nullglob
    case ${#candidates[@]} in
        0) die "build succeeded but produced no .dol in $game_arg" ;;
        1) dol="${candidates[0]}" ;;
        *) die "build produced ${#candidates[@]} .dol files in $game_arg; expected $game_name.dol" ;;
    esac
fi

out_dir="$REPO_ROOT/dist/$game_name"
mkdir -p "$out_dir"
cp -f "$dol" "$out_dir/boot.dol"

echo "build.sh: $(basename "$dol") -> dist/$game_name/boot.dol ($(wc -c <"$out_dir/boot.dol" | tr -d ' ') bytes)"
