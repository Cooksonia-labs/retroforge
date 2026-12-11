#!/usr/bin/env bash
#
# check-build-mounts.sh -- does build.sh mount the directory a game needs?
#
# THREE SHAPES, AND THE THIRD IS NEW. toolchain/build.sh decides what to mount
# into the container from where the game lives, and the decision is the one
# thing in that script a reader cannot check by looking at a build that
# succeeded -- a wrong mount fails as the Makefile's own "Cannot find
# templates/common" guard, which reads as a broken GAME rather than as a mount
# one level too deep. That is not a hypothetical: it is what a real build of a
# staged `forge new --local` upload printed, before Prompt 44 fixed it.
#
#   IN-REPO    games/<slug>/        the repo read-only, the game writable
#   SIBLING    <any>/<slug>/ with a <any>/common or <any>/templates beside it
#                                   the PARENT read-only, the game writable
#   SINGLE     anything else        one writable mount, as it always was
#
# WHY A FAKE DOCKER RATHER THAN A REAL BUILD. The mount flags are the thing
# under test, a real build is minutes and needs an image, and the repo already
# has the idiom: server/queue.js exports forgeArgv and cli/games.js returns
# `['cmd', '/c', 'start', '']` so that argument lists can be asserted without
# starting a process. This puts a `docker` on PATH that prints its own argv and
# exits 0, so build.sh runs to the point of the decision and no further.
#
# It is a script rather than a node test for check-openapi.sh's reason: CI runs
# smoke.sh with no `npm install`, and this needs nothing but bash.
#
#     ./scripts/check-build-mounts.sh

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
cd "$REPO_ROOT"

# RESOLVED, and on macOS that is the difference between passing and failing.
# build.sh does `game_dir="$(cd "$game_arg" && pwd -P)"`, so the paths in the
# docker argv are real -- and `mktemp -d` hands back /var/folders/..., which is
# a symlink to /private/var/folders/.... Comparing the unresolved form finds
# nothing and reads as a wrong mount.
work="$(cd "$(mktemp -d)" && pwd -P)"
trap 'rm -rf "$work"' EXIT

problems=0
checks=0

note() {
    printf '  %s\n' "$1"
}

fail() {
    printf 'check-build-mounts.sh: %s\n' "$1" >&2
    problems=$((problems + 1))
}

# A docker that records what it was asked to do. `build` is answered without
# recording, because build.sh builds the image when it is missing and that is
# not what is under test.
mkdir -p "$work/bin"
cat > "$work/bin/docker" <<'SHIM'
#!/usr/bin/env bash
if [[ "${1:-}" == "run" ]]; then
    printf '%s\n' "$@" > "$DOCKER_ARGV_OUT"
fi
exit 0
SHIM
chmod +x "$work/bin/docker"

# Runs build.sh against one directory and prints the `docker run` argv.
# RETROFORGE_IMAGE is set so the shim is never asked to build an image, and
# the output goes to a file rather than stdout because build.sh redirects the
# container's own output into a log.
capture() {
    local game_dir="$1" out="$work/argv.txt"
    rm -f "$out"
    DOCKER_ARGV_OUT="$out" \
    PATH="$work/bin:$PATH" \
    RETROFORGE_IMAGE="retroforge/toolchain:test" \
        ./toolchain/build.sh "$game_dir" --target wii >/dev/null 2>&1 || true
    if [[ ! -f "$out" ]]; then
        echo "NO-DOCKER-RUN"
        return
    fi
    tr '\n' ' ' < "$out"
}

# A minimal game: a Makefile is all build.sh checks for before it runs.
make_game() {
    local at="$1"
    mkdir -p "$at/source"
    printf 'all:\n\t@true\n' > "$at/Makefile"
    printf 'int main(void){return 0;}\n' > "$at/source/main.c"
}

want() {
    local label="$1" argv="$2" needle="$3"
    checks=$((checks + 1))
    case "$argv" in
        *"$needle"*) note "ok    $label" ;;
        *) fail "$label: expected to find
    $needle
  in the docker argv:
    $argv" ;;
    esac
}

wantnot() {
    local label="$1" argv="$2" needle="$3"
    checks=$((checks + 1))
    case "$argv" in
        *"$needle"*) fail "$label: did NOT expect
    $needle
  in the docker argv:
    $argv" ;;
        *) note "ok    $label" ;;
    esac
}

# ---------------------------------------------------------------- SINGLE

plain="$work/plain"
make_game "$plain/mygame"
argv="$(capture "$plain/mygame")"
want "single: the game directory is mounted writable" "$argv" "-v $plain/mygame:/game"
want "single: the workdir is the mount itself" "$argv" "-w /game"
wantnot "single: the parent is NOT mounted" "$argv" "-v $plain:/game:ro"

# --------------------------------------------------------------- SIBLING

# A self-contained upload: the engine beside the game, which is the shape
# `forge new --local` produces and the shape a flat manifest cannot express.
for shared in common templates; do
    sib="$work/sib-$shared"
    make_game "$sib/sunken-city"
    mkdir -p "$sib/$shared"
    printf '#pragma once\n' > "$sib/$shared/sprite.h"
    argv="$(capture "$sib/sunken-city")"
    want "sibling ($shared): the PARENT is mounted read-only" \
        "$argv" "-v $sib:/game:ro"
    want "sibling ($shared): the game is writable on top" \
        "$argv" "-v $sib/sunken-city:/game/sunken-city"
    want "sibling ($shared): the workdir is the game, not the parent" \
        "$argv" "-w /game/sunken-city"
done

# A sibling that is NOT the shared layer must not trigger it: mounting a
# parent because it happens to have a directory in it would widen every
# ordinary import.
other="$work/other"
make_game "$other/mygame"
mkdir -p "$other/docs"
argv="$(capture "$other/mygame")"
want "an unrelated sibling keeps the single mount" "$argv" "-v $other/mygame:/game"
wantnot "an unrelated sibling does not mount the parent" "$argv" "-v $other:/game:ro"

# ---------------------------------------------------------------- IN-REPO

# The case that existed before any of this, asserted so the new branch cannot
# have captured it. templates/top-down is a real game in this repo.
argv="$(capture "$REPO_ROOT/templates/top-down")"
want "in-repo: templates/ is mounted read-only at its own path" \
    "$argv" "-v $REPO_ROOT/templates:/work/templates:ro"
want "in-repo: the game is writable at its own path" \
    "$argv" "-v $REPO_ROOT/templates/top-down:/work/templates/top-down"
want "in-repo: the workdir is the game's path in the repo" \
    "$argv" "-w /work/templates/top-down"
wantnot "in-repo: /game is not used at all" "$argv" ":/game"

# THE CHECKOUT ITSELF IS NEVER MOUNTED (December 2026 security review). On a
# server the checkout is the deployment directory: .env, state/ and every
# user's clone under workspace/. A build's Makefile is the user's own, and its
# log is theirs to read, so a mount of the root was every secret on the server.
wantnot "in-repo: the repository root is NOT mounted" "$argv" "-v $REPO_ROOT:/work"
wantnot "in-repo: .env is not reachable" "$argv" "/work/.env"
wantnot "in-repo: state/ is not reachable" "$argv" "/work/state"
wantnot "in-repo: workspace/ is not reachable" "$argv" "/work/workspace:"

# A per-console tree of a forged game reads ../source, so its game ROOT is
# mounted read-only -- and nothing else under games/. Made inside the checkout,
# because the in-repo shape is decided by the path; removed again on exit.
probe="$REPO_ROOT/games/zz-check-build-mounts-$$"
cleanup_probe() {
    rm -rf "$probe" "$REPO_ROOT/workspace/builds/zz-check-build-mounts-$$"
    # Only if now empty: on a server these hold real builds and stay.
    rmdir "$REPO_ROOT/workspace/builds" "$REPO_ROOT/workspace" 2>/dev/null || true
}
trap 'cleanup_probe; rm -rf "$work"' EXIT
make_game "$probe/gba"
mkdir -p "$probe/source"
argv="$(capture "$probe/gba")"
want "tree: the game root is mounted read-only" "$argv" "-v $probe:/work/games/${probe##*/}:ro"
want "tree: the tree is writable on top" "$argv" "-v $probe/gba:/work/games/${probe##*/}/gba"
wantnot "tree: the rest of games/ is not mounted" "$argv" "-v $REPO_ROOT/games:/work/games"

# A staged upload lives under workspace/builds/<owner>/<id>/<id> with its
# common/ sibling, so its own directory is mounted read-only -- not workspace/.
upload="$REPO_ROOT/workspace/builds/zz-check-build-mounts-$$/build_0/build_0"
make_game "$upload"
mkdir -p "$(dirname "$upload")/common"
argv="$(capture "$upload")"
want "upload: its own directory is mounted read-only" \
    "$argv" "-v $(dirname "$upload"):/work/workspace/builds/zz-check-build-mounts-$$/build_0:ro"
want "upload: the project is writable on top" \
    "$argv" "-v $upload:/work/workspace/builds/zz-check-build-mounts-$$/build_0/build_0"
wantnot "upload: workspace/ itself is not mounted" "$argv" "-v $REPO_ROOT/workspace:/work/workspace"

if [[ "$checks" -lt 12 ]]; then
    fail "only $checks checks ran; this gate proves nothing"
fi

if [[ "$problems" -gt 0 ]]; then
    printf 'check-build-mounts.sh: %d check(s), %d problem(s)\n' "$checks" "$problems" >&2
    exit 1
fi
printf 'check-build-mounts.sh: %d checks, 5 mount shapes -- all as expected\n' "$checks"
