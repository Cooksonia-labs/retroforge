#!/usr/bin/env bash
#
# build.sh [--target wii|gc] <game-dir>
#
# Compiles a game in the Retro Forge toolchain container and copies the result
# where the console's loader expects it:
#
#     wii   dist/<game-name>/boot.dol        the Homebrew Channel's filename
#     gc    dist/<game-name>/gc/boot.dol     loaded by Swiss from an SD Gecko
#
# Nothing needs to be installed but Docker.
#
#   ./toolchain/build.sh wii-starter
#   ./toolchain/build.sh --target gc templates/platformer
#   RETROFORGE_IMAGE=retroforge/toolchain:ci ./toolchain/build.sh games/foo
#
# WHY THE WII PATH IS THE BARE ONE AND THE GAMECUBE GETS A SUBDIRECTORY. It is
# not symmetry and it is not an accident: dist/<game>/boot.dol is read by
# scripts/package-sd.sh, scripts/make-disc.sh, scripts/deploy-wii.sh,
# scripts/check-art-build.sh and server/games.js's download route, and the Wii
# is the default target. Leaving its path exactly where it has always been
# means a second console costs those five callers nothing. forge/exec.js
# recovers the path by matching `-> dist/.../boot.dol` on this script's own
# output, which spans the extra directory on its own.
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
readonly DEFAULT_IMAGE="retroforge/toolchain:dev"

readonly SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"
readonly IMAGE="${RETROFORGE_IMAGE:-$DEFAULT_IMAGE}"

# RETROFORGE_SANDBOX / RETROFORGE_NO_NETWORK -- the container restrictions,
# kept in one file so five scripts cannot drift apart. See toolchain/sandbox.sh.
# shellcheck source=toolchain/sandbox.sh
. "${SCRIPT_DIR}/sandbox.sh"

die() { echo "build.sh: $*" >&2; exit 1; }

usage() {
    echo "usage: build.sh [--target wii|gc] <game-dir>" >&2
    echo "  compiles <game-dir> and writes dist/<game-name>[/gc]/boot.dol" >&2
    echo "  --target defaults to wii" >&2
    exit 2
}

# Default wii, so every existing caller -- forge/exec.js, scripts/smoke.sh,
# scripts/check-art-build.sh -- keeps working untouched.
target=wii
game_arg=""

while [[ $# -gt 0 ]]; do
    case "$1" in
        --target)
            # Refuse a missing value rather than eating the next argument: a
            # bare `--target games/foo` would otherwise read the game as the
            # target and then complain there is no game.
            [[ $# -ge 2 ]] || die "--target needs wii or gc"
            target="$2"
            shift 2
            ;;
        -h|--help) usage ;;
        -*) die "unknown option $1" ;;
        *)
            [[ -z "$game_arg" ]] || die "expected one game directory, got '$game_arg' and '$1'"
            game_arg="$1"
            shift
            ;;
    esac
done

[[ -n "$game_arg" ]] || usage

# Checked here as well as in the Makefile. The Makefile's $(error) is the real
# gate -- it is what a bare `make` hits too -- but failing at the argument
# rather than inside a container gives the typo back in one line instead of
# buried in a build log.
case "$target" in
    wii|gc) ;;
    *) die "--target must be wii or gc, got '$target'" ;;
esac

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
#
# The two cases need DIFFERENT mount shapes, which is why the flags are built
# here rather than inlined below. In-repo: the repo read-only plus the game
# directory read-write on top of it. Out-of-repo: one mount, and it has to be
# writable, because that single directory is the only thing the build has --
# there is nothing to protect it from. Emitting both a :ro and a rw mount for
# the same path in that case would be two mounts of one target, which is a
# different bug for every Docker version.
case "$game_dir" in
    "$REPO_ROOT"/*)
        workdir="/work/${game_dir#"$REPO_ROOT"/}"
        mount_args=(-v "$REPO_ROOT":/work:ro -v "$game_dir":"$workdir")
        ;;
    *)
        workdir=/game
        mount_args=(-v "$game_dir":/game)
        ;;
esac

echo "build.sh: compiling $game_name for $target in $IMAGE"

# SWITCHING TARGET IN A DIRECTORY THAT HAS ALREADY BEEN BUILT MUST START CLEAN.
# The objects in build/ are for whichever console was asked for last, and make
# cannot tell: the sources have not changed and neither have their timestamps,
# so it would relink -mrvl objects into a GameCube binary and succeed. The .d
# files also bake absolute paths (see toolchain/NOTES.md), so there is nothing
# in the tree that records which target produced them.
#
# A stamp file rather than always cleaning, so repeat builds of the SAME target
# stay incremental -- which is what makes forge's build-repair loop quick.
stamp="$game_dir/build/.retroforge-target"
if [[ -d "$game_dir/build" && "$(cat "$stamp" 2>/dev/null || true)" != "$target" ]]; then
    echo "build.sh: build/ was made for a different target, cleaning it first"
    rm -rf "$game_dir/build"
fi

# The mount is split in two, and the pair is the whole point: the repo goes in
# READ-ONLY so a build cannot reach back and edit templates/, toolchain/ or
# another game, and the one directory a build is entitled to write is mounted
# over the top of it read-write. Docker applies the more specific mount, so
# ../templates/common still resolves for reading exactly as before.
#
# `make` writes four things and all of them are inside the game directory:
# build/*.{o,d,h}, build/<target>.elf.map, <target>.elf and <target>.dol.
# Nothing it runs writes to /opt/devkitpro or $HOME. dist/<game>/boot.dol is
# copied below by THIS script, on the host, after the container has exited.
#
# The paths are deliberately unchanged -- still /work, still the same workdir.
# toolchain/NOTES.md explains why that matters: the .d files devkitPPC leaves
# in build/ bake absolute paths, so moving the mount point silently invalidates
# every cached object without telling anyone.
#
# RETROFORGE_TARGET is passed as a make COMMAND-LINE variable, which is the
# only form that works: the game's Makefile chooses its rules file with
# `include`, and that runs at parse time. A command-line override also reaches
# the Makefile's recursive `-C build` pass on its own, through MAKEFLAGS.
set +e
docker run --rm \
    "${RETROFORGE_SANDBOX[@]}" \
    "${RETROFORGE_NO_NETWORK[@]}" \
    "${mount_args[@]}" \
    -w "$workdir" \
    --user "$(id -u):$(id -g)" \
    "$IMAGE" make "RETROFORGE_TARGET=$target" >"$log" 2>&1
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

# Record which console these objects are for, so the next run can tell. Written
# only on success: a stamp left by a failed build would let a later run of the
# other target reuse half-built objects from this one.
echo "$target" >"$stamp"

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

# The Wii keeps dist/<game>/boot.dol -- see the note at the top of this file
# for why the default target's path is the one that does not move.
if [[ "$target" == wii ]]; then
    out_rel="dist/$game_name"
else
    out_rel="dist/$game_name/$target"
fi

out_dir="$REPO_ROOT/$out_rel"
mkdir -p "$out_dir"
cp -f "$dol" "$out_dir/boot.dol"

echo "build.sh: $(basename "$dol") -> $out_rel/boot.dol ($(wc -c <"$out_dir/boot.dol" | tr -d ' ') bytes)"
