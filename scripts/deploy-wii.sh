#!/usr/bin/env bash
#
# deploy-wii.sh <game-dir> [wii-ip]
#
# Pushes dist/<game-name>/boot.dol straight to a Wii running the Homebrew
# Channel, over your network, using devkitPro's wiiload. The game launches on
# the console within a couple of seconds -- this is the loop to live in once
# real hardware is in play.
#
#   export WIILOAD=tcp:192.168.1.50
#   ./scripts/deploy-wii.sh wii-starter
#
#   # or pass the address directly, which wins over WIILOAD:
#   ./scripts/deploy-wii.sh wii-starter 192.168.1.50
#
# Find the IP by pressing HOME at the Homebrew Channel's main screen.
#
set -euo pipefail

# wiiload listens on 4299 (LD_TCP_PORT in devkitPro/wiiload source/main.c).
readonly WII_PORT=4299
# How long to wait for the console to answer before giving up. Short on
# purpose: a mistyped address should fail in seconds, not hang.
readonly PREFLIGHT_TIMEOUT=5
readonly DEFAULT_IMAGE="retroforge/toolchain:dev"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPT_DIR
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"
readonly REPO_ROOT
readonly IMAGE="${RETROFORGE_IMAGE:-$DEFAULT_IMAGE}"

# RETROFORGE_SANDBOX only -- NOT RETROFORGE_NO_NETWORK. This is the one script
# whose containers are supposed to reach the network: the preflight opens a TCP
# connection to the console and wiiload pushes the .dol over it. Adding
# --network none here would break the only thing this script does, and it would
# break it as a confusing timeout rather than an obvious error. Everything else
# in the sandbox set still applies -- the container is read-only, capability-less
# and memory-capped while it talks to the Wii.
# shellcheck source=toolchain/sandbox.sh
. "${REPO_ROOT}/toolchain/sandbox.sh"

die() { echo "deploy-wii.sh: $*" >&2; exit 1; }

usage() {
    cat >&2 <<'USAGE'
usage: deploy-wii.sh <game-dir> [wii-ip]

  Sends dist/<game-name>/boot.dol to a Wii running the Homebrew Channel.

  The destination comes from $WIILOAD, or from the optional second argument:

      export WIILOAD=tcp:192.168.1.50
      ./scripts/deploy-wii.sh wii-starter

      ./scripts/deploy-wii.sh wii-starter 192.168.1.50

  Find the Wii's IP by pressing HOME at the Homebrew Channel's main screen.
USAGE
    exit 2
}

[[ $# -ge 1 && $# -le 2 ]] || usage
[[ -n "${1:-}" ]] || usage

game_arg="$1"
[[ -d "$game_arg" ]] || die "no such directory: $game_arg"

game_dir="$(cd "$game_arg" && pwd -P)"
game_name="$(basename "$game_dir")"
[[ -n "$game_name" ]] || die "could not derive a game name from: $game_arg"

boot_dol="$REPO_ROOT/dist/$game_name/boot.dol"
[[ -f "$boot_dol" ]] || die "missing dist/$game_name/boot.dol -- run: ./toolchain/build.sh $game_arg"

# An explicit argument beats the environment: if someone typed an address on
# the command line, a stale exported WIILOAD must not silently win.
if [[ $# -eq 2 ]]; then
    [[ -n "$2" ]] || usage
    wiiload_dest="tcp:$2"
else
    [[ -n "${WIILOAD:-}" ]] || die \
"WIILOAD is not set and no address was given. Either:
    export WIILOAD=tcp:<your-wii-ip>
  or:
    ./scripts/deploy-wii.sh $game_arg <your-wii-ip>
  Find the IP by pressing HOME at the Homebrew Channel's main screen."
    wiiload_dest="$WIILOAD"
fi

# Validate before handing it to wiiload, so a malformed value is a clear
# error here rather than a confusing one three layers down.
case "$wiiload_dest" in
    tcp:?*)  wii_host="${wiiload_dest#tcp:}" ;;
    /dev/?*) wii_host="" ;;  # USB Gecko; nothing to preflight
    *)       die "WIILOAD must be tcp:<ip-or-hostname> or a /dev/... USB Gecko path, got: $wiiload_dest" ;;
esac

# wiiload accepts tcp:host:port; only preflight the host part.
wii_host="${wii_host%%:*}"

command -v docker >/dev/null 2>&1 || die "docker is not installed or not on PATH"
if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
    echo "deploy-wii.sh: image $IMAGE not found, building it from toolchain/"
    docker build -t "$IMAGE" "$REPO_ROOT/toolchain"
fi

# Preflight. Without this, an unreachable console produces a bare wiiload
# failure and you are left guessing between a wrong IP, a sleeping Wii and
# the Homebrew Channel not being open.
if [[ -n "$wii_host" ]]; then
    echo "deploy-wii.sh: checking $wii_host:$WII_PORT is listening..."
    if ! docker run --rm "${RETROFORGE_SANDBOX[@]}" "$IMAGE" bash -c \
        "timeout $PREFLIGHT_TIMEOUT bash -c 'exec 3<>/dev/tcp/$wii_host/$WII_PORT'" 2>/dev/null
    then
        die "could not reach $wii_host:$WII_PORT within ${PREFLIGHT_TIMEOUT}s.

  Check, in this order:
    1. The Homebrew Channel is open, sitting on its main screen.
       Its bottom-right network icon should be lit.
    2. The IP is right -- press HOME at that screen to see it.
    3. The Wii and this machine are on the same network.
       (A phone hotspot or guest WiFi will usually block this.)
    4. The Wii has not gone to sleep.

  No network? Use the SD-card route instead:
    ./scripts/package-sd.sh $game_arg
  then unzip dist/$game_name-sd.zip to the root of the SD card."
    fi
    echo "deploy-wii.sh: $wii_host responded."
fi

echo "deploy-wii.sh: sending $(wc -c <"$boot_dol" | tr -d ' ') bytes to $wiiload_dest"

log="$(mktemp -t retroforge-deploy.XXXXXX)"
trap 'rm -f "$log"' EXIT

# Output to a file rather than through a pipe, so the status below is
# wiiload's and not tee's.
set +e
docker run --rm \
    "${RETROFORGE_SANDBOX[@]}" \
    -v "$REPO_ROOT/dist/$game_name":/payload:ro \
    -e WIILOAD="$wiiload_dest" \
    "$IMAGE" wiiload /payload/boot.dol >"$log" 2>&1
status=$?
set -e

cat "$log"

if [[ $status -ne 0 ]]; then
    die "wiiload failed (exit $status). The console was reachable, so the
  transfer itself broke -- check the Homebrew Channel is on its main screen
  rather than already running something."
fi

echo "deploy-wii.sh: sent. The game should be starting on the console now."
