#!/usr/bin/env bash
#
# check-golden.sh [name ...] -- rebuild pinned game source against today's
# shared layer and toolchain, and verify every artifact.
#
# Prompt 42's first gate: a change under toolchain/, templates/ or
# templates/common/ that breaks OLD game code can never land silently.
#
# WHAT IS PINNED AND WHAT IS LIVE. Each entry in tests/golden/manifest.json
# names a path and a commit. This materialises that path AS OF that commit,
# stages it into games/<name>/, and builds it -- where the tree's own Makefile
# resolves the shared layer through `../../templates`, from the WORKING TREE.
# So the game's glue is frozen and templates/common is current, which is the
# only arrangement in which a shared-layer regression has anywhere to show up.
#
# A REF RATHER THAN A COMMITTED COPY, for the reasons the manifest's own header
# gives at length -- chiefly that a byte-copy of today's template catches
# nothing until it drifts, while a ref is old code the moment it is written
# down.
#
# IT MUST BE STAGED INTO games/, not built where it lands. A template Makefile
# looks for the shared tree at `../templates` or `../../templates` and nowhere
# else:
#
#     Makefile:236: *** Cannot find the shared template tree from /game --
#     looked for ../../templates and ../templates.
#
# measured rather than assumed, by trying it. scripts/check-art-build.sh
# records the same constraint for its own scratch game.
#
# AND IT NEEDS FULL HISTORY. `git archive <old-ref>` on a shallow clone exits
# 128 with "fatal: not a valid object name" -- proven against a `git clone
# --depth 1`, not reasoned about. actions/checkout defaults to depth 1, so
# ci.yml sets `fetch-depth: 0` on the smoke job. If a ref is unreachable this
# script FAILS and says that, rather than skipping: a golden gate that quietly
# checks nothing is the thing it exists to prevent.
#
# Arguments: zero or more golden names to run. With none it runs them all.
# The named form is for a local loop -- `./scripts/check-golden.sh
# golden-gba-top-down` is seconds, where all eleven is minutes.

set -uo pipefail

cd "$(dirname "$0")/.." || exit 1
REPO_ROOT="$(pwd -P)"
MANIFEST="tests/golden/manifest.json"

say() { echo "check-golden.sh: $*"; }
die() { echo "check-golden.sh: $*" >&2; exit 1; }

[ -f "$MANIFEST" ] || die "no $MANIFEST"

# The same CI-means-required rule as check-dockerfiles.sh: skipping is right on
# a laptop with no Docker and a lie on a runner where Docker is guaranteed.
require="${CHECK_GOLDEN_REQUIRE:-}"
if [ -z "$require" ]; then
    case "${CI:-}" in true | 1 | TRUE | True) require=1 ;; *) require=0 ;; esac
fi

if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then
    if [ "$require" = "1" ]; then
        die "docker is unreachable, and this is CI (CI=${CI:-unset}) where it is
       guaranteed -- so a skip here would report success for a gate that
       rebuilt nothing. Set CHECK_GOLDEN_REQUIRE=0 if that is expected."
    fi
    say "SKIPPED -- docker is unreachable, and every golden needs a compiler"
    exit 0
fi

# Which goldens to run: the arguments, or all of them.
wanted=("$@")

# The manifest is read by python because it is JSON and this repo has no jq
# dependency. One line per entry, tab separated, so bash can read it.
entries=$(python3 - "$MANIFEST" "${wanted[@]+"${wanted[@]}"}" <<'PY'
import json, sys
manifest = json.load(open(sys.argv[1]))
wanted = set(sys.argv[2:])
golden = manifest["golden"]
if wanted:
    names = {g["name"] for g in golden}
    unknown = sorted(wanted - names)
    if unknown:
        sys.stderr.write(
            f"check-golden.sh: no such golden: {', '.join(unknown)}\n"
            f"       known: {', '.join(sorted(names))}\n")
        raise SystemExit(1)
    golden = [g for g in golden if g["name"] in wanted]
for g in golden:
    print("\t".join([g["name"], g["target"], g["path"], g["ref"]]))
PY
) || exit 1

[ -n "$entries" ] || die "the manifest selected NO goldens -- a run that rebuilt
       nothing cannot report success"

total=0
failed=()
scratch="$REPO_ROOT/.golden-work"
rm -rf "$scratch"

cleanup() {
    rm -rf "$scratch"
    # Every staged game and its output. Named, never a wildcard over games/.
    while IFS=$'\t' read -r name _ _ _; do
        [ -n "$name" ] || continue
        rm -rf "$REPO_ROOT/games/$name" "$REPO_ROOT/dist/$name"
        rm -f "$REPO_ROOT/dist/$name"-*.zip
    done <<< "$entries"
}
trap cleanup EXIT

while IFS=$'\t' read -r name target path ref; do
    [ -n "$name" ] || continue
    total=$((total + 1))
    say "--- $name  ($target, $path @ ${ref})"

    # 1. MATERIALISE the pinned source.
    rm -rf "$scratch"; mkdir -p "$scratch"
    if ! git archive "$ref" "$path" 2>/dev/null | tar -x -C "$scratch"; then
        die "cannot read $path at $ref.

       If this is CI, the checkout is probably SHALLOW: actions/checkout
       defaults to fetch-depth 1 and \`git archive\` on an older commit then
       exits 128 with 'not a valid object name'. ci.yml sets fetch-depth: 0 on
       the smoke job for exactly this.

       If this is a laptop, the ref may have been rewritten. Re-pin it in
       $MANIFEST against a commit that still exists."
    fi

    src="$scratch/$path"
    [ -d "$src/source" ] || die "$path@$ref has no source/ directory"

    # 2. STAGE into games/, the only place a template Makefile resolves the
    #    shared tree from. See the header.
    game="$REPO_ROOT/games/$name"
    rm -rf "$game" "$REPO_ROOT/dist/$name"
    mkdir -p "$game"
    cp -R "$src/." "$game/"
    rm -rf "$game/build"

    # The build looks for <game_name>.<ext>, so TARGET has to follow the
    # directory -- the same rename check-art-build.sh does.
    if [ -f "$game/Makefile" ]; then
        sed -i.bak "s/^TARGET  *:= .*/TARGET      := $name/" "$game/Makefile"
        rm -f "$game/Makefile.bak"
    fi
    # NOTHING IS RENAMED IN THE PS1 TREE, and the first version of this script
    # renamed the wrong thing in the wrong way. It ran
    # `sed 's/^project(.*/project($name)/'` over CMakeLists.txt, which is
    # broken twice over: `project(` there is a MULTI-LINE call, so that
    # substitution replaced the opening line and left its arguments dangling
    # as invalid CMake -- and the executable's name comes from
    # `psn00bsdk_add_executable(...)`, not from `project()`, so even a correct
    # edit would have renamed nothing that matters.
    #
    # It is also unnecessary. build.sh GLOBS whatever .cue CMake produced,
    # refuses anything other than exactly one pair, copies it to
    # `$game_name.cue` and rewrites the FILE reference inside it. The name
    # verify.sh looks for is produced by the build, not by the source.
    #
    # It presented as a caught regression -- "golden-ps1-top-down FAILED to
    # build" -- which is exactly what this gate is supposed to say when old
    # code stops compiling. A gate's own bug wearing the costume of the thing
    # it detects is the most expensive kind, so: the PS1 golden was checked
    # against the pinned CMakeLists before concluding anything.

    # 3. BUILD against the live toolchain and shared layer.
    if ! "$REPO_ROOT/toolchain/build.sh" --target "$target" "$game" \
            > "$scratch/build.log" 2>&1; then
        say "FAILED to build $name -- the last 12 lines:"
        tail -12 "$scratch/build.log" | sed 's/^/    /'
        failed+=("$name (build)")
        continue
    fi

    # 4. VERIFY the artifact with the same script a forged game gets.
    #
    # RETROFORGE_REQUIRE_TIER=auto, AND WITHOUT IT THIS STEP STOPS ASKING ITS
    # QUESTION THE FIRST TIME A CI IMAGE BUILD FAILS.
    #
    # verify.sh reports three tiers of evidence and DEGRADES silently: when
    # docker is absent or an emulator image is not built, it says SKIPPED, drops
    # the tier to `bytes` and exits 0. So the exit code alone cannot tell "mGBA
    # ran this ROM for 600 frames" from "nobody ran it" -- and this gate would
    # pass eleven goldens on header parses alone while printing
    # `VERIFIED [bytes]` eleven times into a 116-minute log, where nobody is
    # reading.
    #
    # `auto` means "the best tier this console can reach", which verify.sh
    # already knows: its own `case` assigns boot/load/bytes before any skip can
    # lower it. Deliberately not a per-entry `tier` field in the manifest, and
    # deliberately not a table here -- the tier a console can reach is a fact
    # about the console, and this repository has paid repeatedly for
    # per-console lists kept in more than one place.
    #
    # It costs nothing on the four consoles with no emulator: `auto` resolves
    # to `bytes` for wii, gc, ps1 and dreamcast, which is what they already
    # got. Measured on all three tiers rather than reasoned about.
    if ! RETROFORGE_REQUIRE_TIER=auto "$REPO_ROOT/scripts/verify.sh" "$game" "$target" \
            > "$scratch/verify.log" 2>&1; then
        say "FAILED to verify $name -- the last 12 lines:"
        tail -12 "$scratch/verify.log" | sed 's/^/    /'
        failed+=("$name (verify)")
        continue
    fi

    grep -oE 'VERIFIED \[[a-z]+\].*' "$scratch/verify.log" | head -1 | sed 's/^/    /'
done <<< "$entries"

if [ "${#failed[@]}" -gt 0 ]; then
    echo "check-golden.sh: ${#failed[@]} of $total golden game(s) FAILED:" >&2
    for f in "${failed[@]}"; do echo "       - $f" >&2; done
    echo "
       These are games that USED TO BUILD AND VERIFY. Something in
       toolchain/, templates/common/ or a template tree has broken code
       pinned at an older commit. That is the regression this gate exists to
       catch -- fix the change, or if the break is deliberate, re-pin the
       affected entries in $MANIFEST and say why in the commit." >&2
    exit 1
fi

# The tally, printed for the reason every enumerating gate here prints one: a
# version of this whose manifest read empty would otherwise exit 0 and look
# like eleven passing games.
say "$total golden game(s) rebuilt from pinned source and verified"
