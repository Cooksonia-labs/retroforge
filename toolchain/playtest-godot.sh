#!/usr/bin/env bash
#
# playtest-godot.sh -- PLAY a Godot game headless, in the Godot build box, and
# export nothing.
#
#     ./toolchain/playtest-godot.sh templates-godot/stealth
#     ./toolchain/playtest-godot.sh games/<slug>
#     ./toolchain/playtest-godot.sh --demo games/slack-water
#
# Prompt 57. This is the half of build-godot.sh that a studio agent needs in
# the middle of a session: import the project, then run tests/selftest.gd,
# which drives the game through every rule and every mission and prints
#
#     quovel selftest: PASS (N missions)
#
# or one "quovel selftest: FAIL -- <what>" line per failure, plus any engine
# error, and exits 1. Nothing is exported and nothing is written to dist/, so
# a play-test is seconds, not the minutes a desktop export takes -- which is
# what makes it cheap enough to run after every change, and what lets
# forge/playtest.js hand the agent a loop: change, play, read, fix, play.
#
# It does NOT replace build-godot.sh. An export can still fail on its own
# (a preset, a missing file in the pack), and build-godot.sh plays the same
# self-test again before it exports, so the gate a release passes through is
# unchanged.
#
# --demo also plays the demo cut (the "demo" block in missions/campaign.json),
# exactly as build-godot.sh --desktop --demo does before its export.
#
# The same sandbox as every build: toolchain/sandbox.sh's flags and NO
# network, because a game is untrusted code -- and the same safety check
# first, because a self-test RUNS the game's scripts.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd -P)"
readonly DEFAULT_IMAGE_GODOT="retroforge/toolchain-godot:dev"
LOG_TAIL_LINES="${LOG_TAIL_LINES:-120}"

# shellcheck source=toolchain/sandbox.sh
source "$SCRIPT_DIR/sandbox.sh"

die() { echo "playtest-godot.sh: $*" >&2; exit 2; }

demo=0
while [[ "${1:-}" == --* ]]; do
    case "$1" in
        --demo) demo=1 ;;
        *) die "unknown option $1 (usage: toolchain/playtest-godot.sh [--demo] <game-dir>)" ;;
    esac
    shift
done
[[ $# -eq 1 ]] || die "usage: toolchain/playtest-godot.sh [--demo] <game-dir>"
[[ -d "$1" ]] || die "no such directory: $1"
game_dir="$(cd "$1" && pwd -P)"
game_name="$(basename "$game_dir")"
[[ -f "$game_dir/project.godot" ]] || die "$1 has no project.godot -- is it a Godot game?"
# Exit 2, not 1: "there is nothing here to play" is a different answer from
# "the game was played and failed", and forge/playtest.js tells them apart.
[[ -f "$game_dir/tests/selftest.gd" ]] \
    || die "$1 has no tests/selftest.gd, so there is nothing to play it with"
if [[ $demo -eq 1 ]]; then
    grep -q '"demo"' "$game_dir/missions/campaign.json" 2>/dev/null \
        || die "--demo: $1 has no \"demo\" block in missions/campaign.json"
fi

# A cinematic game with its cast missing still PASSES its self-test: every
# person is a grey stand-in. Said out loud rather than refused, because a
# play-test of the rules is still worth having -- but the reader must not take
# a PASS here as proof that the people load.
if [[ -f "$game_dir/tools/fetch_assets.py" ]] && ! python3 "$game_dir/tools/fetch_assets.py" --check >/dev/null 2>&1; then
    echo "playtest-godot.sh: note -- the downloaded cast is not present, so people are grey stand-ins; this play-test does not prove the cast loads"
fi

python3 "$REPO_ROOT/scripts/check-godot-safety.py" "$game_dir" \
    || die "$1 uses an API a Quovel game may not (network, programs, native code or runtime code) -- see above"

command -v docker >/dev/null 2>&1 || die "docker is not installed or not on PATH"
IMAGE="${RETROFORGE_IMAGE_GODOT:-$DEFAULT_IMAGE_GODOT}"
if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
    echo "playtest-godot.sh: image $IMAGE not found, building it from toolchain/Dockerfile.godot"
    docker build -f "$SCRIPT_DIR/Dockerfile.godot" -t "$IMAGE" "$SCRIPT_DIR"
fi

log="$(mktemp -t quovel-playtest.XXXXXX)"
trap 'rm -f "$log"' EXIT

echo "playtest-godot.sh: playing $game_name$([[ $demo -eq 1 ]] && echo ' (and its demo cut)') in $IMAGE"
set +e
# HOME on the tmpfs, as in build-godot.sh: the image is read-only and Godot
# keeps its editor data under $HOME. The import writes .godot/ into the game,
# which every Godot project already ignores.
docker run --rm \
    "${RETROFORGE_SANDBOX[@]}" \
    "${RETROFORGE_NO_NETWORK[@]}" \
    -v "$game_dir":/game \
    -w /game \
    -e HOME=/tmp/home \
    -e QUOVEL_DEMO="$demo" \
    --user "$(id -u):$(id -g)" \
    "$IMAGE" sh -c 'set -e
        mkdir -p "$HOME/.local/share/godot"
        # The import prints a progress line per asset -- about 150 for the
        # stealth template -- and every one of them would land in the agent'"'"'s
        # context and push the FAIL lines off the tail. So it is kept aside
        # and shown only when the import itself fails.
        if ! godot --headless --path . --import >/tmp/import.log 2>&1; then
            echo "playtest-godot.sh: the project did not IMPORT, so it was not played:"
            tail -n 40 /tmp/import.log
            exit 1
        fi
        godot --headless --path . --script res://tests/selftest.gd
        if [ "$QUOVEL_DEMO" = 1 ]; then
            godot --headless --path . --script res://tests/selftest.gd -- --demo
        fi' >"$log" 2>&1
status=$?
set -e

# The whole tail either way. A PASS is one line, so this costs nothing then;
# a FAIL needs the engine errors AND the FAIL lines, which arrive in that
# order, so the tail is wide enough to keep both.
tail -n "$LOG_TAIL_LINES" "$log"
if [[ $status -ne 0 ]]; then
    echo "playtest-godot.sh: PLAYTEST FAILED for $game_name (exit $status)" >&2
    exit 1
fi
echo "playtest-godot.sh: PLAYTEST PASSED for $game_name"
