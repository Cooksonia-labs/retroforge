#!/usr/bin/env bash
#
# verify.sh <game-dir> <target>
#
# Verifies the artifact a build produced for ONE console, and says which kind
# of evidence it got.
#
#     ./scripts/verify.sh games/a-game-about-sharks gba
#     ./scripts/verify.sh templates-psp/top-down psp
#
# ---------------------------------------------------------------------------
# WHY THIS FILE EXISTS, AND WHAT IT DELIBERATELY IS NOT
#
# Prompt 46 forges one game for several consoles, so "did it work" has to be
# answerable per target. Prompt 41 specified the interface -- `verify.sh
# <game-dir> <target>` -- along with screenshots, a pixel-variance test and an
# injected input event. check-gba-boot.sh and check-psp-boot.sh each name that
# file in their own headers as the thing that would absorb them.
#
# IT WAS THE DISPATCHER HALF ONLY UNTIL PROMPT 41, and this paragraph used to
# say there was no screenshot here "because NO gate in this repo sees the
# picture on any console". That is now true of eight consoles and false of the
# ninth. `--picture` on a `gba` run drives mGBA's SDL frontend under Xvfb,
# takes its window with xwd and hands the frames to
# scripts/check-screenshot.py -- not blank, and changed by an injected input.
#
# The other eight still cannot, each for its own measured reason: Dolphin's
# emulated machine never starts, DuckStation refuses a BIOS it has not
# allowlisted, no Dreamcast emulator is wired up, the N64 cannot be run at
# all, BlastEm dies in its own UI font rasteriser when run windowed, PPSSPP
# never reaches the comparison its screenshot flag sets up, and DeSmuME
# renders a modern libnds ROM blank -- as it does devkitPro's own example.
# CLAUDE.md has the detail for each.
#
# It still adds that evidence INSIDE the arms below without changing a single
# caller: the frame is opt-in.
#
# IT TRANSCRIBES, IT DOES NOT RE-AUTHOR. Every check here is a script that
# already exists and is already proven in smoke.sh. A gate with two
# implementations has two behaviours, and these particular checkers carry
# findings that cost real time -- the Mega Drive's event-bytes-per-frame
# floor, the N64's four-facts-from-the-file-on-disk, the DS's required exit
# code 124. None of that is restated here.
#
# AND IT SAYS WHICH KIND OF RUN IT WAS. Prompt 41's own rule is "skip with a
# WARN where not supported, never silently pass", and that applies to every
# console today rather than a few. Three tiers, printed on every pass:
#
#   picture an emulator ran it AND a frame was read off it: not blank, and
#           changed by an injected input. gba only, and only with --picture
#   boot    an emulator ran it. gba, psp, genesis, nds. Liveness, not output
#   load    an emulator parsed and accepted it but cannot run it. n64 only
#   bytes   no emulator available; the artifact is parsed or cross-checked
#
# A `wii` pass must be unreadable as "it booted". That is the whole reason the
# tier is printed rather than just an exit code.
#
# AND SINCE PROMPT 42 A CALLER CAN DEMAND A FLOOR: `RETROFORGE_REQUIRE_TIER`.
#
# The tier is not only reported, it DEGRADES -- the emulator block below drops
# to `bytes` when docker is missing or the image is unbuilt, and then exits 0.
# That is the right default for a developer running this by hand, and it is
# wrong for every automated caller: a gate reading the exit code alone stops
# asking its question the moment an image build fails upstream, and reports
# success for the rest of its life. This repository has gone quiet that way
# before.
#
#     RETROFORGE_REQUIRE_TIER=boot ./scripts/verify.sh games/a-game gba
#
# refuses a run that reached only `bytes`. It is a FLOOR and not an equality:
# `bytes` is satisfied by a boot, because the claim "at least this much
# evidence" is what a caller actually needs. An exact match would also fail the
# day a console gains an emulator, turning good news into a red gate.
#
# Unset means the historical behaviour, unchanged, because the honest default
# for a human at a keyboard is to say what it got rather than to refuse.
#
# WHAT IS NOT HERE, ON PURPOSE: the negative controls. smoke.sh mutates a copy
# of each artifact and requires the checker to reject it -- "checker proved to
# bite". That is a property of the CHECKER, not of the game, so it belongs in
# the pass that runs once over the repo's own builds rather than in the pass
# that runs per forged game. Re-proving the checker on every game would be
# answering a question nobody asked at the cost of everyone's build.
# ---------------------------------------------------------------------------
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPT_DIR
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"
readonly REPO_ROOT

cd "$REPO_ROOT"

say() { echo "verify.sh: $*"; }
die() { echo "verify.sh: $*" >&2; exit 1; }
usage() { echo "usage: verify.sh [--picture] <game-dir> <target>" >&2; exit 2; }

# ---------------------------------------------------------------------------
# --picture IS OPT-IN, AND THE DEFAULT IS EXACTLY WHAT IT WAS.
#
# Taking a frame costs an emulator run under a virtual X server, and this
# script has several callers who do not want one: scripts/check-golden.sh
# rebuilds ELEVEN pinned games through it, forge/run.js reaches it for every
# forge, and forge/import.js shares its oracle table. Making all of them pay
# for a capture would add minutes to a CI budget measured in dollars.
#
# So `make verify` asks for pictures and nobody else has to. The FLOOR above
# still applies to every caller, because an emulator gate that quietly stops
# seeing anything is worth catching whether or not a frame was wanted.
# ---------------------------------------------------------------------------
want_picture=0
while [[ $# -gt 0 ]]; do
    case "$1" in
        --picture) want_picture=1; shift ;;
        --)        shift; break ;;
        -*)        usage ;;
        *)         break ;;
    esac
done

[[ $# -eq 2 ]] || usage

game_arg="$1"
target="$2"

[[ -d "$game_arg" ]] || die "no such game directory: $game_arg"

# ---------------------------------------------------------------------------
# THE TIER FLOOR, and it is validated HERE rather than where it is used.
#
# A misspelled floor must fail the run, not be ignored by it. Checked against
# the same three names the `case` at the bottom prints, so a value this script
# cannot possibly reach -- `RETROFORGE_REQUIRE_TIER=screenshot`, which is what
# somebody will try once Prompt 41 lands -- is refused at the top with the
# legal set named, instead of comparing unequal forever and failing every
# golden game with a message about the game.
# ---------------------------------------------------------------------------
require_tier="${RETROFORGE_REQUIRE_TIER:-}"

# Ordered weakest to strongest; `tier_rank` is the comparison and the list is
# the documentation. bytes < load < boot < picture: load means an emulator
# accepted the artifact, boot means one executed it, and picture means a frame
# came off it that was not blank and that an injected input changed.
#
# `picture` IS PROMPT 41's AND IT IS THE RANK THIS FUNCTION EXISTED FOR. The
# comment above the validation below predicted it -- "a value this script
# cannot possibly reach, `RETROFORGE_REQUIRE_TIER=screenshot`, which is what
# somebody will try once Prompt 41 lands". It is spelled `picture` rather than
# `screenshot` because a screenshot is the artifact and the picture is the
# claim: the tier means somebody can SEE the game, not that a file was written.
tier_rank() {
    case "$1" in
        bytes)   printf '1' ;;
        load)    printf '2' ;;
        boot)    printf '3' ;;
        picture) printf '4' ;;
        *)       printf '0' ;;
    esac
}

if [[ -n "$require_tier" ]] && [[ "$require_tier" != auto ]] \
    && [[ "$(tier_rank "$require_tier")" == 0 ]]; then
    die "RETROFORGE_REQUIRE_TIER must be auto, bytes, load, boot or picture, got \"$require_tier\""
fi

# pwd -P and basename, exactly as toolchain/build.sh derives them, so the
# artifact paths below are the ones the build really wrote rather than a
# second guess at the convention.
game_dir="$(cd "$game_arg" && pwd -P)"
game_name="$(basename "$game_dir")"
[[ -n "$game_name" ]] || die "could not derive a game name from: $game_arg"

# ---------------------------------------------------------------------------
# WHERE THE ARTIFACT IS, and the asymmetry is build.sh's rather than ours.
#
# The Wii keeps dist/<game>/ and every other console gets a subdirectory --
# "the default target's path is the one that does not move". Mirrored, not
# re-derived: if these disagree with build.sh this script reports a missing
# file for a build that succeeded, which is the most confusing failure
# available.
# ---------------------------------------------------------------------------
if [[ "$target" == wii ]]; then
    out_rel="dist/$game_name"
else
    out_rel="dist/$game_name/$target"
fi

# The byte oracle for each console, and the file it takes. forge/import.js's
# ORACLES map holds the same pairing for imported projects, for the reason it
# states: "these are the same checkers smoke.sh runs over the repo's own
# builds, so an imported project is held to the standard a forged one is."
case "$target" in
    wii|gc)    oracle="scripts/check-dol.py";        artifact="$out_rel/boot.dol" ;;
    ps1)       oracle="scripts/check-psx.py";        artifact="$out_rel/$game_name.cue" ;;
    gba)       oracle="scripts/check-gba.py";        artifact="$out_rel/$game_name.gba" ;;
    psp)       oracle="scripts/check-pbp.py";        artifact="$out_rel/EBOOT.PBP" ;;
    genesis)   oracle="scripts/check-genesis.py";    artifact="$out_rel/$game_name.gen" ;;
    n64)       oracle="scripts/check-n64.py";        artifact="$out_rel/$game_name.z64" ;;
    nds)       oracle="scripts/check-nds.py";        artifact="$out_rel/$game_name.nds" ;;
    dreamcast) oracle="scripts/check-dreamcast.py";  artifact="$out_rel/$game_name.elf" ;;
    *)
        die "target must be one of wii, gc, ps1, gba, psp, genesis, n64, nds, dreamcast, got \"$target\""
        ;;
esac

[[ -f "$artifact" ]] || die "nothing to verify: $artifact does not exist. Build it first with
    ./toolchain/build.sh --target $target $game_arg"

# Counted so a run that checked nothing cannot report success -- the silent-
# zero floor every guard in this repo carries.
checks=0
tier="bytes"

# ---------------------------------------------------------------------------
# 1. THE BYTE ORACLE. Every console has one, so this never skips.
# ---------------------------------------------------------------------------
say "$game_name ($target): parsing $artifact"
if [[ "$target" == dreamcast ]]; then
    # The one that takes a PAIR. Its single-argument mode validates the ELF
    # and says in its own output that the descramble cross-check was skipped,
    # which is weaker than smoke.sh gets and honest about being weaker --
    # forge/import.js makes the same trade for the same reason. Given both
    # files, it does the full cross-check.
    scrambled="$out_rel/1ST_READ.BIN"
    if [[ -f "$scrambled" ]]; then
        python3 "$oracle" "$artifact" "$scrambled"
    else
        say "no 1ST_READ.BIN beside the ELF -- the descramble cross-check is skipped"
        python3 "$oracle" "$artifact"
    fi
else
    python3 "$oracle" "$artifact"
fi
checks=$((checks + 1))

# ---------------------------------------------------------------------------
# 2. THE EMULATOR GATE, for the five consoles that have one.
#
# Skipped LOUDLY when the image is absent, which is the arrangement
# smoke.sh's boot_checks() already uses: the images are built on demand and a
# developer may not have them, but a gate that quietly does nothing is worth
# less than no gate at all. The `docker image inspect` guard and the exact
# `docker build` line in the skip message are both transcribed from there.
# ---------------------------------------------------------------------------
boot_check=""
boot_image=""
boot_dockerfile=""
# Set only for a console whose boot check takes --shot-dir AND only when a
# picture was asked for. Empty means the cheap path, which is every caller but
# `make verify`.
boot_shots=""
# What this console could reach if the capture runs, which is NOT what it has
# reached. Read into best_tier below so `auto` demands it; the REPORTED tier
# opens at `boot` and is promoted only once a frame has been judged.
can_reach="$tier"
case "$target" in
    gba)
        boot_check="scripts/check-gba-boot.sh"
        boot_image="${RETROFORGE_IMAGE_MGBA:-retroforge/mgba:dev}"
        boot_dockerfile="toolchain/Dockerfile.mgba"
        tier="boot"
        can_reach="boot"
        if [[ "$want_picture" -eq 1 ]]; then
            boot_shots="build/verify/$target"
            can_reach="picture"
        fi
        ;;
    psp)
        boot_check="scripts/check-psp-boot.sh"
        boot_image="${RETROFORGE_IMAGE_PPSSPP:-retroforge/ppsspp:dev}"
        boot_dockerfile="toolchain/Dockerfile.ppsspp"
        tier="boot"
        ;;
    genesis)
        boot_check="scripts/check-genesis-boot.sh"
        boot_image="${RETROFORGE_IMAGE_BLASTEM:-retroforge/blastem:dev}"
        boot_dockerfile="toolchain/Dockerfile.blastem"
        tier="boot"
        ;;
    nds)
        boot_check="scripts/check-nds-boot.sh"
        boot_image="${RETROFORGE_IMAGE_DESMUME:-retroforge/desmume:dev}"
        boot_dockerfile="toolchain/Dockerfile.desmume"
        tier="boot"
        ;;
    n64)
        # A LOAD gate, and check-n64-boot.sh says so in its own output. The
        # emulator parses and accepts the cartridge and cannot run it: ares is
        # ruled out on licensing, and mupen64plus's RDRAM-corruption hack
        # fights libdragon's init order. Named as `load` rather than folded in
        # with the four above.
        boot_check="scripts/check-n64-boot.sh"
        boot_image="${RETROFORGE_IMAGE_MUPEN64PLUS:-retroforge/mupen64plus:dev}"
        boot_dockerfile="toolchain/Dockerfile.mupen64plus"
        tier="load"
        ;;
    wii|gc|ps1|dreamcast)
        # NOT A GAP IN THE LIST -- said here rather than left to be noticed.
        # Dolphin cannot be driven from a shell on this machine (CLAUDE.md
        # lists six ruled-out avenues; the emulated machine never starts).
        # DuckStation refuses an OpenBIOS it has not allowlisted, proven not
        # to be our artifact's fault by a run with no disc at all. No headless
        # Dreamcast emulator is wired up: Flycast is a large SDL/OpenGL build
        # and lxdream was last released in 2011, and neither has been
        # attempted, so nothing is claimed about either.
        say "$target has no emulator gate -- evidence stops at the bytes"
        ;;
esac

# ---------------------------------------------------------------------------
# THE BEST THIS CONSOLE CAN DO, captured before anything can lower it.
#
# `auto` is what almost every automated caller wants and it exists so that none
# of them has to carry a copy of the nine-console tier table. The table is
# already HERE -- the `case` above assigned `boot`, `load` or left `bytes` --
# and a caller spelling it out again would be the fifth copy of a
# per-console list in this repository, in the one place whose job is to be the
# authority on it.
#
# Read at this exact point for the same reason the floor is checked at the very
# end: one line further down, the skip branches rewrite `tier`, and `auto`
# would then require only what the run happened to achieve, which is no floor
# at all.
# ---------------------------------------------------------------------------
# `can_reach` rather than `tier`, because --picture raises what is available
# without raising what has been earned yet. Under `auto` that makes a capture
# that silently did not run a FAILURE instead of a quieter success line, which
# is the whole point of asking for one.
best_tier="$can_reach"

if [[ "$require_tier" == auto ]]; then
    require_tier="$best_tier"
fi

if [[ -n "$boot_check" ]]; then
    if ! command -v docker >/dev/null 2>&1; then
        say "SKIPPED the $target ${tier} check -- docker is not on PATH"
        tier="bytes"
    elif docker image inspect "$boot_image" >/dev/null 2>&1; then
        if [[ -n "$boot_shots" ]]; then
            # The frames and their logs are KEPT rather than cleaned up: they
            # are the evidence VERIFY.md points at, and a table citing files
            # nobody can open is a table nobody can check. build/ is
            # gitignored, so none of it is ever committed.
            mkdir -p "$boot_shots"
            "./$boot_check" --shot-dir "$boot_shots" "$artifact"
            # Reached only if that exited 0, under `set -e`. The boot check
            # runs the frame and input checks itself and fails on either, so
            # arriving here is the picture tier having been EARNED. Set after
            # the call and never in the arm above: the first version claimed
            # it up front, which meant clearing boot_shots left this line
            # reporting a frame nobody had taken.
            tier="picture"
        else
            "./$boot_check" "$artifact"
        fi
        checks=$((checks + 1))
    else
        say "SKIPPED the $target ${tier} check -- $boot_image is not built"
        say "        (docker build -f $boot_dockerfile -t $boot_image toolchain)"
        tier="bytes"
    fi
fi

# ---------------------------------------------------------------------------
# A run that checked nothing reports success forever, which is the shape every
# guard in this repo is written to avoid.
# ---------------------------------------------------------------------------
[[ "$checks" -gt 0 ]] || die "verified nothing for $game_name ($target)"

# ---------------------------------------------------------------------------
# THE FLOOR, checked after every skip above has had its chance to lower the
# tier -- which is the only place it can be checked, since a downgrade is
# decided by what was on the machine rather than by anything on the command
# line.
#
# The message names the DOWNGRADE rather than the artifact, because that is
# what went wrong: the game is very likely fine and the emulator image is
# missing, and a caller told "the game failed" would go and read the game.
# ---------------------------------------------------------------------------
if [[ -n "$require_tier" ]] \
    && [[ "$(tier_rank "$tier")" -lt "$(tier_rank "$require_tier")" ]]; then
    die "$game_name ($target): asked for at least [$require_tier] evidence and
    only reached [$tier]. The artifact passed every check that RAN -- what
    failed is the amount of checking available, so look above for the SKIPPED
    line naming the emulator image that is missing rather than at the game."
fi

# The tier is the point of the last line. "verified" over a byte check and
# "verified" over a headless boot are different claims, and a caller that
# records one as the other is the failure this wording exists to prevent.
case "$tier" in
    picture) evidence="an emulator ran it AND a frame was read off it: not blank, and changed by an injected input" ;;
    boot)  evidence="an emulator ran it for its boot window (liveness, not output)" ;;
    load)  evidence="an emulator parsed and accepted it; it cannot be run here" ;;
    bytes) evidence="the artifact was parsed; no emulator saw it" ;;
esac

say "$game_name ($target): VERIFIED [$tier] -- $evidence"
exit 0
