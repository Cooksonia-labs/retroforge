#!/usr/bin/env bash
# prebuild-images.sh -- build every Docker image a forge can need, up front.
#
#     ./scripts/prebuild-images.sh              the toolchains (and Godot)
#     ./scripts/prebuild-images.sh --emulators  also the boot-check emulators
#     ./scripts/prebuild-images.sh --force      rebuild images that exist
#     ./scripts/prebuild-images.sh --list       print the table and stop
#
# WHY THIS EXISTS. toolchain/build.sh builds a console's image the first time
# a game for that console is built -- inside that build's own timeout, while a
# stranger watches the log. On a fresh server that is every console at once,
# and the Dreamcast image alone compiles two GCC toolchains from source (51
# minutes on a CI runner, December 2026). Run this once, after cloning and
# before opening the site, and the first forge for each console starts
# compiling at once. docs/DEPLOY.md says when.
#
# THE TAGS MUST BE THE ONES THE BUILD SCRIPTS LOOK FOR, or this builds images
# nothing uses and the first forge builds them again. They are copied from
# the DEFAULT_IMAGE* lines in toolchain/build.sh and toolchain/build-godot.sh
# and the boot_image defaults in scripts/verify.sh, and
# test/scripts/prebuild-images.test.js compares them on every push.
#
# An image that already exists is skipped, exactly as build.sh skips it, so
# a re-run after a failure picks up where it stopped. --force rebuilds.
#
# It is long. Run it inside tmux (or screen) on a server, so a dropped SSH
# connection does not stop it.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
readonly REPO_ROOT

# tag | Dockerfile in toolchain/ | extra `docker build` flags
#
# PS1 carries --platform=linux/amd64 because build.sh's ps1 arm does: the
# PSn00bSDK release is x86_64 only. On an amd64 server it changes nothing;
# on an Apple Silicon Mac it is what makes the image usable at all.
readonly TOOLCHAINS=(
    "retroforge/toolchain:dev|Dockerfile|"
    "retroforge/toolchain-ps1:dev|Dockerfile.ps1|--platform=linux/amd64"
    "retroforge/toolchain-gba:dev|Dockerfile.gba|"
    "retroforge/toolchain-psp:dev|Dockerfile.psp|"
    "retroforge/toolchain-genesis:dev|Dockerfile.genesis|"
    "retroforge/toolchain-n64:dev|Dockerfile.n64|"
    "retroforge/toolchain-dreamcast:dev|Dockerfile.dreamcast|"
    "retroforge/toolchain-godot:dev|Dockerfile.godot|"
)

# The boot checks scripts/verify.sh runs after a build. Each one SKIPS, and
# says so, when its image is missing -- so these are optional, and a server
# that builds them gets the stronger gate on every forge.
readonly EMULATORS=(
    "retroforge/mgba:dev|Dockerfile.mgba|"
    "retroforge/ppsspp:dev|Dockerfile.ppsspp|"
    "retroforge/blastem:dev|Dockerfile.blastem|"
    "retroforge/desmume:dev|Dockerfile.desmume|"
    "retroforge/mupen64plus:dev|Dockerfile.mupen64plus|"
)

die() { echo "prebuild-images.sh: $*" >&2; exit 1; }
say() { echo "prebuild-images.sh: $*"; }

emulators=0
force=0
list=0
for arg in "$@"; do
    case "$arg" in
        --emulators) emulators=1 ;;
        --force) force=1 ;;
        --list) list=1 ;;
        -h|--help) sed -n '2,7p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) die "unknown argument: $arg (try --help)" ;;
    esac
done

entries=("${TOOLCHAINS[@]}")
if [[ "$emulators" -eq 1 ]]; then
    entries+=("${EMULATORS[@]}")
fi

if [[ "$list" -eq 1 ]]; then
    # One line per image: tag, Dockerfile, flags. Read by the test.
    for entry in "${TOOLCHAINS[@]}" "${EMULATORS[@]}"; do
        IFS='|' read -r tag dockerfile flags <<<"$entry"
        printf '%s %s %s\n' "$tag" "$dockerfile" "$flags"
    done
    exit 0
fi

command -v docker >/dev/null 2>&1 || die "docker is not installed or not on PATH"
docker info >/dev/null 2>&1 || die "the docker daemon is not reachable -- is it running, and is this user in the docker group?"

built=0
skipped=0
started=$SECONDS
for entry in "${entries[@]}"; do
    IFS='|' read -r tag dockerfile flags <<<"$entry"
    [[ -f "$REPO_ROOT/toolchain/$dockerfile" ]] \
        || die "toolchain/$dockerfile is missing -- is this the repository root?"
    if [[ "$force" -eq 0 ]] && docker image inspect "$tag" >/dev/null 2>&1; then
        say "$tag already exists, skipping"
        skipped=$((skipped + 1))
        continue
    fi
    say "building $tag from toolchain/$dockerfile"
    t0=$SECONDS
    # $flags is a single optional word; left unquoted so an empty one is no
    # argument at all rather than an empty string docker would reject.
    # shellcheck disable=SC2086
    docker build $flags -f "$REPO_ROOT/toolchain/$dockerfile" -t "$tag" "$REPO_ROOT/toolchain"
    say "$tag built in $(( (SECONDS - t0) / 60 )) min"
    built=$((built + 1))
done

say "done: $built built, $skipped already present, $(( (SECONDS - started) / 60 )) min in all"
