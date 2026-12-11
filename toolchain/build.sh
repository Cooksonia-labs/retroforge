#!/usr/bin/env bash
#
# build.sh [--target wii|gc|ps1|gba|psp|genesis|n64|nds|dreamcast] <game-dir>
#
# Compiles a game in the Quovel toolchain container and copies the result
# where the console's loader expects it:
#
#     wii   dist/<game-name>/boot.dol        the Homebrew Channel's filename
#     gc    dist/<game-name>/gc/boot.dol     loaded by Swiss from an SD Gecko
#     ps1   dist/<game-name>/ps1/<name>.cue  + .bin; an emulator or an ODE
#     gba   dist/<game-name>/gba/<name>.gba  a flashcart or an emulator
#     nds   dist/<game-name>/nds/<name>.nds  a flashcard or an emulator
#     dreamcast  .elf + 1ST_READ.BIN         a burned CD-R or an emulator
#     psp   dist/<game-name>/psp/EBOOT.PBP   a CFW PSP's memory stick, or PPSSPP
#     genesis dist/<game-name>/genesis/<name>.gen  a flashcart or an emulator
#     n64   dist/<game-name>/n64/<name>.z64      a flashcart or an emulator
#
# Nothing needs to be installed but Docker.
#
#   ./toolchain/build.sh wii-starter
#   ./toolchain/build.sh --target gc templates/platformer
#   ./toolchain/build.sh --target ps1 templates-ps1/top-down
#   ./toolchain/build.sh --target gba templates-gba/top-down
#   ./toolchain/build.sh --target psp templates-psp/top-down
#   ./toolchain/build.sh --target genesis templates-genesis/top-down
#   ./toolchain/build.sh --target n64 templates-n64/top-down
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

# ONE BUILD BOX PER TOOLCHAIN, NOT PER CONSOLE.
#
# The Wii and the GameCube share devkitPPC, libogc, the GX core and the .dol
# container, so one image serves both and the console is a make variable. The
# PlayStation 1 shares none of that -- MIPS, PSn00bSDK, CMake, a .bin/.cue --
# so it is a different image and a different build command.
#
# RETROFORGE_IMAGE overrides the PPC one only; CI passes it a prebuilt tag.
# RETROFORGE_IMAGE_PS1 and RETROFORGE_IMAGE_GBA do the same for the PS1 and
# GBA boxes, so neither CI nor a developer has to rebuild an image this
# script could have been handed.
readonly DEFAULT_IMAGE="retroforge/toolchain:dev"
readonly DEFAULT_IMAGE_PS1="retroforge/toolchain-ps1:dev"
readonly DEFAULT_IMAGE_GBA="retroforge/toolchain-gba:dev"
readonly DEFAULT_IMAGE_DREAMCAST="retroforge/toolchain-dreamcast:dev"
readonly DEFAULT_IMAGE_PSP="retroforge/toolchain-psp:dev"
readonly DEFAULT_IMAGE_GENESIS="retroforge/toolchain-genesis:dev"
readonly DEFAULT_IMAGE_N64="retroforge/toolchain-n64:dev"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPT_DIR
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"
readonly REPO_ROOT
# Set once the target is known and validated -- see the per-toolchain note
# above. Not `readonly` at declaration because $target is parsed below it.
IMAGE=""

# RETROFORGE_SANDBOX / RETROFORGE_NO_NETWORK -- the container restrictions,
# kept in one file so five scripts cannot drift apart. See toolchain/sandbox.sh.
# shellcheck source=toolchain/sandbox.sh
. "${SCRIPT_DIR}/sandbox.sh"

die() { echo "build.sh: $*" >&2; exit 1; }

usage() {
    echo "usage: build.sh [--target wii|gc|ps1|gba|psp|genesis|n64|nds|dreamcast] <game-dir>" >&2
    echo "  wii  -> dist/<game-name>/boot.dol" >&2
    echo "  gc   -> dist/<game-name>/gc/boot.dol" >&2
    echo "  ps1  -> dist/<game-name>/ps1/<game-name>.cue + .bin" >&2
    echo "  gba  -> dist/<game-name>/gba/<game-name>.gba" >&2
    echo "  nds  -> dist/<game-name>/nds/<game-name>.nds" >&2
    echo "  dreamcast -> dist/<game-name>/dreamcast/{<game-name>.elf,1ST_READ.BIN}" >&2
    echo "  psp  -> dist/<game-name>/psp/EBOOT.PBP" >&2
    echo "  genesis -> dist/<game-name>/genesis/<game-name>.gen" >&2
    echo "  n64  -> dist/<game-name>/n64/<game-name>.z64" >&2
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
            [[ $# -ge 2 ]] || die "--target needs wii, gc, ps1, gba, psp, genesis, n64, nds or dreamcast"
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
    wii|gc|ps1|gba|psp|genesis|n64|nds|dreamcast) ;;
    *) die "--target must be wii, gc, ps1, gba, psp, genesis, n64, nds or dreamcast, got '$target'" ;;
esac

[[ -d "$game_arg" ]] || die "no such directory: $game_arg"

# pwd -P rather than realpath: realpath is not guaranteed on macOS, and this
# also strips any trailing slash so the game name cannot come out empty.
game_dir="$(cd "$game_arg" && pwd -P)"
game_name="$(basename "$game_dir")"

# AND SINCE PROMPT 46 THE LAST COMPONENT MAY BE THE TREE, NOT THE GAME.
#
# A multi-target game is laid out one directory per tree -- games/<slug>/ppc,
# games/<slug>/gba -- so `basename` gives `gba` where it used to give the slug.
# Every use of $game_name downstream is the GAME's name: the Makefile's TARGET,
# the artifact, dist/<slug>/ and the zip. Left uncorrected, three games forged
# for three consoles would all have produced dist/gba/gba.gba and overwritten
# each other, which is the kind of wrong that looks like it worked.
#
# RECOGNISED BY THE PARENT BEING `games`, the same test the tree Makefiles use
# for the same question, rather than by matching the last component against a
# list of console names. A game whose slug happens to BE a console name --
# `forge "a game about the dreamcast"` slugifies to something containing it --
# must not be reinterpreted as a tree, and a list would eventually do that.
if [[ "$(basename "$(dirname "$(dirname "$game_dir")")")" == games ]]; then
    game_name="$(basename "$(dirname "$game_dir")")"
fi
[[ -n "$game_name" ]] || die "could not derive a game name from: $game_arg"

# RETROFORGE_OUT_NAME: the dist/ directory, when it must not be the game's name.
#
# dist/<game_name>/ is right for a forged game, whose slug is unique. It is
# WRONG for a build of somebody's own repository, whose directory name is the
# repository's name: two users with a repo called `my-game` wrote to the same
# dist/my-game/, so one user's build page could hand over the other user's
# binary as their own (found in the December 2026 security review). The server
# therefore sets this to the build's own id for every repository build. It
# renames the OUTPUT directory only -- the Makefile's TARGET and the artifact's
# file name stay the game's name, because the project's own Makefile chose them.
out_name="$game_name"
if [[ -n "${RETROFORGE_OUT_NAME:-}" ]]; then
    [[ "$RETROFORGE_OUT_NAME" =~ ^[A-Za-z0-9._-]+$ \
        && "$RETROFORGE_OUT_NAME" != . && "$RETROFORGE_OUT_NAME" != .. ]] \
        || die "RETROFORGE_OUT_NAME must be a plain directory name, got '$RETROFORGE_OUT_NAME'"
    out_name="$RETROFORGE_OUT_NAME"
fi
# WHAT MAKES A DIRECTORY A GAME DEPENDS ON THE CONSOLE. devkitPPC builds are
# a Makefile; PSn00bSDK builds are CMake. Checking the right one means a
# missing file is reported as a missing file rather than as a build failure
# forty lines into a container log.
#
# `dockerfile` is relative to toolchain/, which is the build context below.
case "$target" in
    ps1)
        IMAGE="${RETROFORGE_IMAGE_PS1:-$DEFAULT_IMAGE_PS1}"
        dockerfile="Dockerfile.ps1"
        # The published PSn00bSDK Linux assets are x86_64 only; see
        # toolchain/Dockerfile.ps1. Without this the image builds and then
        # every compile dies with an exec format error on an arm64 host.
        platform_args=(--platform=linux/amd64)
        [[ -f "$game_dir/CMakeLists.txt" ]] \
            || die "$game_arg has no CMakeLists.txt -- a ps1 game is a CMake project"
        ;;
    psp)
        IMAGE="${RETROFORGE_IMAGE_PSP:-$DEFAULT_IMAGE_PSP}"
        dockerfile="Dockerfile.psp"
        #
        # EMPTY, even though this target IS amd64-only. The pin lives in
        # toolchain/Dockerfile.psp's FROM line instead, which is the durable
        # place for it -- a Dockerfile that names its own platform is correct
        # however it is invoked.
        #
        # It is not merely redundant here, it is broken. On Docker 29 an image
        # whose base is pinned BY DIGEST cannot be looked up with an explicit
        # --platform on `docker run`: the daemon stops finding the local image
        # and tries to pull it, which fails as
        #
        #     pull access denied for retroforge/toolchain-psp
        #
        # Isolated rather than guessed: a two-line image built from a
        # digest-pinned debian base reproduces it, and the PS1 box does not
        # hit it only because its FROM uses a TAG. So if Dockerfile.ps1 is
        # ever tightened to a digest -- which it should be -- its
        # platform_args has to come out at the same time.
        #
        # Correctness does not rest on this either way: the image asserts
        # `uname -m` is x86_64 at build time.
        platform_args=()
        [[ -f "$game_dir/Makefile" ]] \
            || die "$game_arg has no Makefile -- a psp game is a PSPSDK make project"
        ;;
    n64)
        IMAGE="${RETROFORGE_IMAGE_N64:-$DEFAULT_IMAGE_N64}"
        dockerfile="Dockerfile.n64"
        # No --platform: libdragon publishes an arm64 toolchain .deb alongside
        # the x86_64 one, so this box is native on both. See the note at the
        # top of toolchain/Dockerfile.n64.
        platform_args=()
        [[ -f "$game_dir/Makefile" ]] \
            || die "$game_arg has no Makefile -- an n64 game is a libdragon make project"
        ;;
    genesis)
        IMAGE="${RETROFORGE_IMAGE_GENESIS:-$DEFAULT_IMAGE_GENESIS}"
        dockerfile="Dockerfile.genesis"
        #
        # EMPTY, for the reason spelled out in the psp arm above, and this
        # target is the one that arm was warning about: its FROM is pinned by
        # DIGEST, so an explicit --platform on `docker run` would send Docker
        # looking for a registry copy of a locally built image and fail with
        # `pull access denied`. The platform pin lives in the Dockerfile's own
        # FROM line, where it belongs, and the image asserts `uname -m` is
        # x86_64 at build time.
        platform_args=()
        [[ -f "$game_dir/Makefile" ]] \
            || die "$game_arg has no Makefile -- a genesis game is an SGDK make project"
        ;;
    dreamcast)
        IMAGE="${RETROFORGE_IMAGE_DREAMCAST:-$DEFAULT_IMAGE_DREAMCAST}"
        dockerfile="Dockerfile.dreamcast"
        # No --platform: this box is FROM alpine and builds both of its cross
        # compilers from source, so it is native on arm64 and on amd64 CI
        # alike -- the same property GBDK and libdragon get for free from
        # publishing arm64 assets, arrived at the expensive way.
        platform_args=()
        [[ -f "$game_dir/Makefile" ]] \
            || die "$game_arg has no Makefile -- a dreamcast game is a KallistiOS make project"
        ;;
    gba|nds)
        #
        # TWO CONSOLES, ONE IMAGE, AND THE IMAGE'S NAME IS NOW WRONG.
        #
        # Dockerfile.ps1's rule is one image per TOOLCHAIN, however many
        # consoles it serves -- and devkitARM serves the Game Boy Advance and
        # the Nintendo DS out of the same devkitPro base. Measured inside the
        # existing image rather than assumed: libnds, ds_rules, ndstool and
        # calico's prebuilt ARM7 core are all already in it, so the DS cost
        # zero Dockerfiles.
        #
        # What it does cost is a name. `retroforge/toolchain-gba` is named for
        # ONE of the two consoles it builds, which is exactly what that rule
        # exists to prevent, and RETROFORGE_IMAGE_GBA inherits the problem.
        # Renaming both to `-devkitarm` is the correct fix and is deliberately
        # NOT done here: it would touch build.sh, smoke.sh, ci.yml and every
        # doc in one change that has nothing to do with adding a console, and
        # a parallel session holding the old name would break. It is written
        # down instead -- here, in templates-nds/top-down/Makefile and in
        # CLAUDE.md -- so the next person to touch the image knows the name
        # lies rather than discovering it.
        IMAGE="${RETROFORGE_IMAGE_GBA:-$DEFAULT_IMAGE_GBA}"
        dockerfile="Dockerfile.gba"
        # No --platform, unlike ps1: devkitPro's devkitarm image is an OCI
        # index covering linux/amd64 and linux/arm64, so this box builds
        # natively on this Apple Silicon machine and on amd64 CI alike. See
        # the note at the top of toolchain/Dockerfile.gba.
        platform_args=()
        [[ -f "$game_dir/Makefile" ]] \
            || die "$game_arg has no Makefile -- is it a game directory?"
        ;;
    *)
        IMAGE="${RETROFORGE_IMAGE:-$DEFAULT_IMAGE}"
        dockerfile="Dockerfile"
        # devkitPPC publishes a native arm64 image, so no --platform is wanted
        # here. See the note on expanding this array below: an EMPTY bash array
        # is not a free thing to expand.
        platform_args=()
        [[ -f "$game_dir/Makefile" ]] \
            || die "$game_arg has no Makefile -- is it a game directory?"
        ;;
esac
readonly IMAGE dockerfile

command -v docker >/dev/null 2>&1 || die "docker is not installed or not on PATH"

# Reuse the image if it is already present. CI pre-builds it with a layer
# cache and passes the tag in, so this must not rebuild underneath it.
if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
    echo "build.sh: image $IMAGE not found, building it from toolchain/$dockerfile"
    # ${arr[@]+"${arr[@]}"} and not "${arr[@]}" -- see the comment at the
    # docker run below. This script runs on macOS's bash 3.2.
    docker build ${platform_args[@]+"${platform_args[@]}"} \
        -f "$REPO_ROOT/toolchain/$dockerfile" \
        -t "$IMAGE" "$REPO_ROOT/toolchain"
fi

log="$(mktemp -t retroforge-build.XXXXXX)"
trap 'rm -f "$log"' EXIT

# A game that shares code from templates/common needs to reach outside its
# own directory, so mounting only the game dir is not enough. When the game
# lives inside the repo, mount the repo root and work from the game's path
# within it: then "../templates/common" resolves in the container exactly as
# it does for someone building with a local devkitPro install.
#
# A game outside the repo keeps the old single-directory mount UNLESS it ships
# the shared layer as a sibling of itself.
#
# That exception is Prompt 44's, and the sentence it replaced -- "it cannot be
# sharing repo templates anyway" -- was true until `forge new --local` existed.
# A local run writes the game on the user's own machine and uploads it, so the
# tree the server builds is self-contained and has this shape:
#
#     <upload>/common/            the shared engine, read by the game
#     <upload>/<slug>/            the game, which is what gets built
#
# Mounting only <slug> puts `../common` at the container's root, where it is
# not mounted at all -- and the failure is the Makefile's own guard, "Cannot
# find templates/common from /game", which reads as a broken game rather than
# as a mount that is one level too deep. Measured, not predicted: that is
# exactly what a real build of a staged upload said.
#
# The sibling must EXIST for this to happen, so an ordinary `forge import` of
# somebody's project keeps the single mount it has always had. And the shape
# is the in-repo one rather than a wider single mount: the parent read-only,
# the game directory writable on top. Siblings become readable, which is the
# same exposure the in-repo case already accepts for the whole repository, and
# nothing outside the game can be written.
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
        # IN-REPO: AN ALLOW-LIST OF WHAT A BUILD READS, NEVER THE WHOLE CHECKOUT.
        #
        # This mounted "$REPO_ROOT":/work:ro until the December 2026 security
        # review -- and on a server the checkout IS the deployment directory,
        # so /work held .env (the session secret, the token key, the house
        # API key), state/ (every user's encrypted GitHub token and stored
        # key) and workspace/ (every user's clones). The Makefile that runs
        # here is the user's own for a repository build, and is written from
        # a stranger's prompt for a forged game; with no network it still
        # had the build LOG, which its owner reads. `cat /work/.env` in a
        # Makefile, or `#include "/work/.env"` in a C file the compiler then
        # quotes, was every secret on the server.
        #
        # So only what a build is measured to reach is mounted, each at the
        # path it has always had under /work, so every relative path in every
        # Makefile still resolves:
        #   templates/, templates-*/   read-only: the shared engine and the
        #                              shared game logic (../../templates,
        #                              ../../../templates, RF_REPO)
        #   the game's own root        read-only, for a per-console tree
        #                              games/<slug>/<tree> (../source)
        #   an upload's own directory  read-only, when it carries the
        #                              common/ or templates/ sibling a staged
        #                              upload has (the out-of-repo rule below)
        #   the game directory         writable, on top
        # A path that needs anything else now fails to compile -- loudly, as a
        # missing file -- rather than reading what it should not.
        workdir="/work/${game_dir#"$REPO_ROOT"/}"
        mount_args=()
        ro_mounted=()
        mount_ro() {
            local dir="$1" seen
            for seen in "${ro_mounted[@]+"${ro_mounted[@]}"}"; do
                [[ "$dir" == "$seen" || "$dir" == "$seen"/* ]] && return 0
            done
            ro_mounted+=("$dir")
            mount_args+=(-v "$dir":"/work/${dir#"$REPO_ROOT"/}":ro)
        }
        for shared in "$REPO_ROOT"/templates "$REPO_ROOT"/templates-*; do
            [[ -d "$shared" ]] && mount_ro "$shared"
        done
        game_parent="$(dirname "$game_dir")"
        if [[ "$(basename "$(dirname "$game_parent")")" == games ]]; then
            mount_ro "$game_parent"
        elif [[ "$game_parent" != "$REPO_ROOT" \
                && ( -d "$game_parent/common" || -d "$game_parent/templates" ) ]]; then
            mount_ro "$game_parent"
        fi
        mount_args+=(-v "$game_dir":"$workdir")
        ;;
    *)
        # `../common` is the devkitPPC trees' shared layer; `../templates` is
        # every other console's. Both spellings come from the Makefiles
        # themselves -- $(wildcard ../common ../../templates/common) and
        # $(wildcard ../../templates ../templates) -- so this tests for what
        # the build will actually look for rather than for a convention.
        game_parent="$(dirname "$game_dir")"
        if [[ -d "$game_parent/common" || -d "$game_parent/templates" ]]; then
            workdir="/game/$game_name"
            mount_args=(-v "$game_parent":/game:ro -v "$game_dir":"$workdir")
        else
            workdir=/game
            mount_args=(-v "$game_dir":/game)
        fi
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
#
# THE BUILD COMMAND IS PER TOOLCHAIN, and the two have nothing in common
# beyond running in a container over the same mounts.
#
#   wii / gc : `make RETROFORGE_TARGET=<t>`. A command-line variable is the
#              only form that works -- the game's Makefile picks its rules
#              file with `include`, which runs at parse time -- and it reaches
#              the recursive `-C build` pass on its own through MAKEFLAGS.
#   ps1      : CMake configure + build. CMAKE_BUILD_TYPE=Release matters more
#              than it looks: PSn00bSDK's flags.cmake gives Debug -Og and
#              keeps asserts, Release -O2 -DNDEBUG. On a 33 MHz CPU with no
#              FPU that is not a detail.
#
# Both write only inside the game directory, which is the one mount that is
# read-write. CMake's build/ sits there too, so the sandbox is unchanged.
build_argv=()
case "$target" in
    ps1)
        build_argv=(sh -c 'set -e
            cmake -S . -B build -G Ninja \
                -DCMAKE_TOOLCHAIN_FILE="$PSN00BSDK_LIBS/cmake/sdk.cmake" \
                -DCMAKE_BUILD_TYPE=Release
            cmake --build build')
        ;;
    dreamcast)
        #
        # THE ONLY TARGET THAT CANNOT BE BUILT BY A BARE `make`.
        #
        # KallistiOS keeps its compiler wrappers in
        # $KOS_BASE/utils/build_wrappers and puts them on PATH from
        # environ.sh, and it COMPUTES KOS_CFLAGS in that script rather than
        # writing it down anywhere a Makefile could read. So `kos-cc` does
        # not exist until environ.sh has been sourced, and the template's
        # Makefile says so in its header because `kos-cc: not found` is the
        # error somebody will otherwise try to debug.
        #
        # Sourced here rather than baked into the image's ENV deliberately:
        # those variables are computed from each other -- environ_base.sh
        # builds KOS_CFLAGS out of KOS_INC_PATHS and KOS_LDFLAGS out of
        # KOS_CFLAGS -- so a copy in the Dockerfile would be a second source
        # of truth that drifts on the first KallistiOS bump.
        #
        # `sh -c` and not `bash -lc`: --user below is a uid with no passwd
        # entry, so there is no login shell and no profile to read. The
        # explicit `.` is what makes it work regardless.
        #
        build_argv=(sh -c '. "$KOS_BASE/environ.sh" && exec make RETROFORGE_TARGET=dreamcast')
        ;;
    *)
        build_argv=(make "RETROFORGE_TARGET=$target")
        ;;
esac

set +e
#
# ${platform_args[@]+"${platform_args[@]}"} RATHER THAN "${platform_args[@]}",
# and this is not style -- the plain form BREAKS THE WII AND GAMECUBE BUILD.
#
# This script sets `set -u`, and macOS ships bash 3.2, where expanding an
# EMPTY array counts as referencing an unbound variable:
#
#     ./toolchain/build.sh: line 251: platform_args[@]: unbound variable
#
# platform_args is empty for every target except ps1, which is the only one
# that needs --platform, so the DEFAULT target was the broken one and the new
# target was fine. The failure is also immediate and total rather than subtle:
# exit 1 before docker is reached, with no build log to look at.
#
# bash 4.4 and later expand an empty array to nothing here, so this would have
# worked on CI's Linux runner and failed only on a developer's Mac -- which is
# the worst shape of bug to leave in a build script. The ${x+...} form is
# correct on both.
#
# The three arrays after it are declared with contents (toolchain/sandbox.sh,
# and mount_args above), so they cannot hit this and are left plain.
#
docker run --rm \
    ${platform_args[@]+"${platform_args[@]}"} \
    "${RETROFORGE_SANDBOX[@]}" \
    "${RETROFORGE_NO_NETWORK[@]}" \
    "${mount_args[@]}" \
    -w "$workdir" \
    --user "$(id -u):$(id -g)" \
    "$IMAGE" "${build_argv[@]}" >"$log" 2>&1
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
#
# mkdir FIRST, because build/ is the PROJECT's directory and not ours. Every
# template here happens to make one, so this line was not needed until
# repositories arrived; a project that compiles straight to object files beside
# its sources COMPILED FINE and then died on this redirection with a bare
# "No such file or directory" -- our bookkeeping failing after their build
# succeeded, which is the same shape as the missing .gen above. The read side
# has always been guarded (`-d "$game_dir/build"`); only the write was not.
mkdir -p "$(dirname "$stamp")"
echo "$target" >"$stamp"

# The Wii keeps dist/<game>/boot.dol -- see the note at the top of this file
# for why the default target's path is the one that does not move.
if [[ "$target" == wii ]]; then
    out_rel="dist/$out_name"
else
    out_rel="dist/$out_name/$target"
fi
out_dir="$REPO_ROOT/$out_rel"
mkdir -p "$out_dir"

if [[ "$target" == ps1 ]]; then
    #
    # A DISC IMAGE IS TWO FILES, which is the one place this script's original
    # shape genuinely does not stretch. The .cue is the thing an emulator or a
    # burner is pointed at and the .bin is the data it names, so BOTH are
    # required and the .cue is the primary -- it is what the `-> ` line below
    # advertises and what forge/exec.js records as the artifact.
    #
    # The .cue names the .bin by bare filename, so the pair must stay in one
    # directory and keep their names. Copied rather than moved so a rebuild
    # does not have to re-image.
    #
    # CMake puts both in build/, and psn00bsdk_add_cd_image names them after
    # the image argument rather than the executable -- so glob instead of
    # assuming, and refuse anything other than exactly one pair.
    shopt -s nullglob
    cues=("$game_dir/build"/*.cue)
    shopt -u nullglob
    case ${#cues[@]} in
        0) die "build succeeded but produced no .cue in $game_arg/build -- is psn00bsdk_add_cd_image missing?" ;;
        1) ;;
        *) die "build produced ${#cues[@]} .cue files in $game_arg/build; expected exactly one" ;;
    esac
    cue="${cues[0]}"
    bin="${cue%.cue}.bin"
    [[ -f "$bin" ]] || die "found $(basename "$cue") but no matching $(basename "$bin")"

    cp -f "$cue" "$out_dir/$game_name.cue"
    cp -f "$bin" "$out_dir/$game_name.bin"

    # The .cue refers to the .bin by name, so renaming the pair means
    # rewriting the reference. One line, and leaving it stale would produce a
    # .cue that every emulator rejects for a reason that looks like corruption.
    sed -i.bak "s|FILE \"[^\"]*\"|FILE \"$game_name.bin\"|" "$out_dir/$game_name.cue"
    rm -f "$out_dir/$game_name.cue.bak"

    echo "build.sh: $(basename "$cue") -> $out_rel/$game_name.cue" \
         "+ $game_name.bin ($(wc -c <"$out_dir/$game_name.bin" | tr -d ' ') bytes)"
elif [[ "$target" == psp ]]; then
    #
    # ONE FILE, AND ITS NAME IS NOT NEGOTIABLE.
    #
    # The opposite of the .gba below. A flashcart lists ROMs by filename, so a
    # GBA artifact keeps the game's own name -- but custom firmware looks for
    # the literal path PSP/GAME/<folder>/EBOOT.PBP, and the folder is what
    # carries the game's identity. Renaming the PBP to <game-name>.pbp would
    # produce a file the XMB simply does not list, which looks like a game
    # that failed to copy.
    #
    # So this is the Wii's shape rather than the GBA's: a fixed filename in a
    # per-game directory. build.mak names it EBOOT.PBP in the project root and
    # scripts/package-sd.sh is what builds the PSP/GAME/ tree around it.
    pbp="$game_dir/EBOOT.PBP"
    [[ -f "$pbp" ]] \
        || die "build succeeded but produced no EBOOT.PBP in $game_arg -- does its Makefile set EXTRA_TARGETS = EBOOT.PBP?"

    cp -f "$pbp" "$out_dir/EBOOT.PBP"
    echo "build.sh: EBOOT.PBP -> $out_rel/EBOOT.PBP" \
         "($(wc -c <"$out_dir/EBOOT.PBP" | tr -d ' ') bytes)"
elif [[ "$target" == gba ]]; then
    #
    # ONE FILE, AND IT KEEPS ITS OWN NAME.
    #
    # There is no boot.gba convention to rename to. A Wii reads
    # apps/<game>/boot.dol because the Homebrew Channel looks for that exact
    # filename and a GameCube's Swiss does the same; a flashcart presents a
    # directory of ROMs and the player picks one by name, so <game-name>.gba
    # is the useful name rather than an arbitrary one.
    #
    # gba_rules names the ROM after $(TARGET), which is the template's own
    # name -- so prefer <game-name>.gba and otherwise accept a single .gba,
    # the same rule the .dol branch below uses and for the same reason: never
    # guess between several, because picking the wrong one would ship the
    # wrong game.
    gba="$game_dir/$game_name.gba"
    if [[ ! -f "$gba" ]]; then
        shopt -s nullglob
        roms=("$game_dir"/*.gba)
        shopt -u nullglob
        case ${#roms[@]} in
            0) die "build succeeded but produced no .gba in $game_arg" ;;
            1) gba="${roms[0]}" ;;
            *) die "build produced ${#roms[@]} .gba files in $game_arg; expected $game_name.gba" ;;
        esac
    fi

    cp -f "$gba" "$out_dir/$game_name.gba"
    echo "build.sh: $(basename "$gba") -> $out_rel/$game_name.gba" \
         "($(wc -c <"$out_dir/$game_name.gba" | tr -d ' ') bytes)"
elif [[ "$target" == dreamcast ]]; then
    #
    # TWO FILES, AND BOTH ARE THE DELIVERABLE -- the ps1 branch's shape, for a
    # different reason.
    #
    # The PlayStation ships a .bin and a .cue because a disc image is a pair.
    # This console ships an ELF and a scrambled binary because the two
    # DESTINATIONS want different things: every Dreamcast emulator loads the
    # .elf directly, and a real console executes 1ST_READ.BIN from the root of
    # a disc. Shipping one would make the other impossible.
    #
    elf="$game_dir/$game_name.elf"
    bin="$game_dir/1ST_READ.BIN"

    [[ -f "$elf" ]] || die "build succeeded but produced no $game_name.elf in $game_arg"
    [[ -f "$bin" ]] || die "build succeeded but produced no 1ST_READ.BIN in $game_arg -- \
objcopy or scramble did not run"

    cp -f "$elf" "$out_dir/$game_name.elf"
    cp -f "$bin" "$out_dir/1ST_READ.BIN"
    echo "build.sh: $game_name.elf -> $out_rel/$game_name.elf" \
         "($(wc -c <"$out_dir/$game_name.elf" | tr -d ' ') bytes)"
    echo "build.sh: 1ST_READ.BIN -> $out_rel/1ST_READ.BIN" \
         "($(wc -c <"$out_dir/1ST_READ.BIN" | tr -d ' ') bytes)"
elif [[ "$target" == nds ]]; then
    #
    # THE GBA'S SHAPE AGAIN, for the third time: a flashcard lists ROMs by
    # filename, so the artifact keeps the game's own name.
    #
    # A .nds is a CONTAINER rather than a raw image -- ndstool packs an ARM9
    # binary, calico's prebuilt ARM7 core and a banner into it -- so unlike
    # the .gba and .z64 branches there is no byte-order or padding question
    # here. What there IS is the banner, which is what a DS's own menu
    # displays, and scripts/check-nds.py reads it back out.
    nds="$game_dir/$game_name.nds"
    if [[ ! -f "$nds" ]]; then
        shopt -s nullglob
        roms=("$game_dir"/*.nds)
        shopt -u nullglob
        case ${#roms[@]} in
            0) die "build succeeded but produced no .nds in $game_arg" ;;
            1) nds="${roms[0]}" ;;
            *) die "build produced ${#roms[@]} .nds files in $game_arg; expected $game_name.nds" ;;
        esac
    fi

    cp -f "$nds" "$out_dir/$game_name.nds"
    echo "build.sh: $(basename "$nds") -> $out_rel/$game_name.nds" \
         "($(wc -c <"$out_dir/$game_name.nds" | tr -d ' ') bytes)"
elif [[ "$target" == n64 ]]; then
    #
    # THE GBA'S SHAPE AGAIN: a flashcart lists ROMs by filename, so the
    # artifact keeps the game's own name.
    #
    # .z64 and not .n64 or .v64, which are the same data in different byte
    # orders. n64.mk writes big-endian, which is what the console reads and
    # what every flashcart menu expects; the other two exist because some PC
    # tools byte-swapped them decades ago, and shipping one would be an image
    # that looks fine and boots to a black screen.
    z64="$game_dir/$game_name.z64"
    if [[ ! -f "$z64" ]]; then
        shopt -s nullglob
        roms=("$game_dir"/*.z64)
        shopt -u nullglob
        case ${#roms[@]} in
            0) die "build succeeded but produced no .z64 in $game_arg" ;;
            1) z64="${roms[0]}" ;;
            *) die "build produced ${#roms[@]} .z64 files in $game_arg; expected $game_name.z64" ;;
        esac
    fi

    cp -f "$z64" "$out_dir/$game_name.z64"
    echo "build.sh: $(basename "$z64") -> $out_rel/$game_name.z64" \
         "($(wc -c <"$out_dir/$game_name.z64" | tr -d ' ') bytes)"
elif [[ "$target" == genesis ]]; then
    #
    # THE GBA'S SHAPE, for the GBA's reason: a flashcart presents a directory
    # of ROMs and the player picks one by name, so the artifact keeps the
    # game's own name rather than taking a loader's fixed one.
    #
    # .gen rather than .bin or .md, and the choice is not cosmetic. The PS1
    # target already ships a .bin -- its disc image -- so a Genesis .bin would
    # make forge/exec.js's artifact regex ambiguous between two consoles and
    # would put two files called <name>.bin in scripts/smoke.sh's
    # distinctness check. .md reads as Markdown in a repository this full of
    # it, and .smd is the interleaved format plus a name CLAUDE.md's legal
    # boundary already uses for something else. BlastEm and every
    # EverDrive-class flashcart accept .gen, and the boot gate passes -m gen
    # anyway, so nothing depends on the extension.
    #
    # templates-genesis/top-down/Makefile copies SGDK's out/rom.bin to
    # $(TARGET).gen for this -- so prefer <game-name>.gen and otherwise accept
    # a single .gen, never guessing between several.
    #
    # AND THEN out/rom.bin, WHICH IS WHAT AN IMPORTED REPOSITORY PRODUCES.
    # That copy step is OUR template's, not SGDK's: makefile.gen writes
    # out/rom.bin and stops. So before the Prompt 32-33 audit a foreign SGDK
    # checkout died here with "produced no .gen" having compiled perfectly --
    # detection returning the right target is not the same as a green build,
    # and Prompt 33's done-when is a green build.
    #
    # Last in the order on purpose: the template still writes .gen and is
    # still preferred, so nothing about the nine-console smoke stage changes.
    # An ambiguous .gen is still a refusal rather than falling through to
    # rom.bin -- "several .gen files" means something went wrong, and guessing
    # past it would ship one of them.
    gen="$game_dir/$game_name.gen"
    if [[ ! -f "$gen" ]]; then
        shopt -s nullglob
        roms=("$game_dir"/*.gen)
        shopt -u nullglob
        case ${#roms[@]} in
            0)
                if [[ -f "$game_dir/out/rom.bin" ]]; then
                    gen="$game_dir/out/rom.bin"
                else
                    die "build succeeded but produced no .gen and no out/rom.bin in $game_arg"
                fi
                ;;
            1) gen="${roms[0]}" ;;
            *) die "build produced ${#roms[@]} .gen files in $game_arg; expected $game_name.gen" ;;
        esac
    fi

    cp -f "$gen" "$out_dir/$game_name.gen"
    echo "build.sh: $(basename "$gen") -> $out_rel/$game_name.gen" \
         "($(wc -c <"$out_dir/$game_name.gen" | tr -d ' ') bytes)"
else
    # Prefer <game-name>.dol; otherwise accept a single .dol. Never guess
    # between several -- picking the wrong one would ship the wrong game.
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

    cp -f "$dol" "$out_dir/boot.dol"
    echo "build.sh: $(basename "$dol") -> $out_rel/boot.dol ($(wc -c <"$out_dir/boot.dol" | tr -d ' ') bytes)"
fi
