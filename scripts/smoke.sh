#!/usr/bin/env bash
#
# smoke.sh -- the repo's single CI-able check.
#
# One command that runs every gate, so a TypeScript violation cannot merge and
# nobody has to remember a list. CLAUDE.md has promised this since Prompt 3:
# "CI from Prompt 3 onward: .github/workflows/ci.yml runs the build on every
# push (later smoke.sh and `make verify`)", and "tests ride with the code ...
# wired into `make test` / smoke.sh".
#
#   ./scripts/smoke.sh
#
# A THIN ORCHESTRATOR, NOT A REIMPLEMENTATION. Every stage below either is a
# few lines of its own or calls a script that already exists and is already
# proven. Transcribing a working gate beats re-authoring it, and a gate with
# two implementations has two behaviours.
#
# ORDER IS CHEAPEST FIRST, on purpose: the TypeScript ban is the one thing that
# must never merge, so it fails in under a second rather than after a
# twenty-minute Docker build.
#
# Environment:
#     RETROFORGE_IMAGE   passed through to toolchain/build.sh
#     SMOKE_FORGE=real   forge with the REAL agent instead of a stub. Needs
#                        `claude` on PATH. This is the prompt's done-when.
#     SMOKE_FORGE=skip   skip the forge stage entirely (it needs Docker)
#     SMOKE_DOCKER=skip  skip EVERY Docker-dependent stage. By the labels this
#                        script PRINTS when it skips them, that is 5, 6, 7, 9,
#                        10 and 12 -- docker_skip_reason()'s callers are the
#                        authority, not this list, which said "5, 6, 8 and 9"
#                        until they were counted. Stages 8 and 13 also skip by
#                        default, but they are opt-in rather than Docker-gated.
#                        (done_when_ide is inconsistent with itself: it skips
#                        as "stage 12" and announces itself as "stage 11".) --
#                        leaving stages 1-4, which touch Docker nowhere. Not a
#                        convenience: it exists so CI can run those four as
#                        their own job and report in SECONDS. Measured on run
#                        46278988319, stages 1-4 took 42s and waited 113m28
#                        behind the Dreamcast cross-compiler before starting,
#                        so a TypeScript violation cost an hour and a half to
#                        learn about. Distinct from `! command -v docker`
#                        deliberately: the skip reason names the knob, because
#                        "docker is not on PATH" on a runner that has Docker
#                        is the kind of lie that makes a skip unreadable. The
#                        knob cannot make a stage PASS -- it skips through the
#                        same `skip` helper, so the tail still reports
#                        "PASSED, with N stage(s) skipped" and names each one.
#     SMOKE_DEEP=1       also run scripts/forge-smoke.sh, which is macOS-only
#                        (it asserts the Dolphin preview contract)
#     SMOKE_DEPLOY=1     also check the deployment config (stage 9): both
#                        compose files parse, the paths are identical on both
#                        sides of the server's bind mount, and the Caddyfile
#                        is valid against a real Caddy. Off by default because
#                        it pulls caddy:2-alpine.
#     SMOKE_INSTALL=1    also run the installer round trip (stage 13): a FAT32
#                        disk image is attached, a package is installed onto
#                        it, the tree is asserted and the volume is ejected,
#                        and a Dreamcast image is mounted by the OS's own
#                        ISO driver. macOS only -- it needs hdiutil. The COPY
#                        half of stage 13 never skips.
#     SMOKE_DISC=1       also press a collector disc (stage 10). Off by default
#                        because it downloads a disc template on first run,
#                        and nothing else here reaches the network.
#     SMOKE_IMPORT=1     also import a repository CLONED from GitHub (stage 5).
#                        Needs the network and a stored connection.
#     SMOKE_IMPORT_REPO  which repository that is. Defaults to the purpose-built
#                        Linc138/night-courier.
#     SMOKE_GITHUB=1     also run one agent task against a real repository and
#                        open a pull request (stage 5) -- Prompt 32's done-when.
#                        Needs the network, a stored connection, node_modules
#                        for the Agent SDK, and it SPENDS MONEY: unlike the
#                        forge stage there is no stub, because repoTask goes
#                        through the SDK rather than the headless CLI.
#     SMOKE_GITHUB_REPO  which repository that is. NO DEFAULT, because this one
#                        gets pushed to. Must be a throwaway PUBLIC repo you
#                        own -- public so the stage can prove, with an
#                        unauthenticated ls-remote, that the default branch
#                        did not move.
#     FORGE_MAX_USD      spend ceiling, only meaningful with SMOKE_FORGE=real
#
# Needs: git, node 20+, python3, docker, zip, unzip. Stage 9 additionally
# needs curl, bunzip2 and shasum. Stages 5, 6 and 8 need Docker; everything
# before them runs anywhere.
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPT_DIR
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"
readonly REPO_ROOT

cd "$REPO_ROOT"

say()  { echo "smoke.sh: $*"; }
die()  { echo "smoke.sh: $*" >&2; exit 1; }
head1() { echo; echo "=== $* ==="; }

# A skipped stage must be impossible to mistake for a passed one.
skipped=()
skip() {
    skipped+=("$1")
    echo "smoke.sh: SKIPPED -- $1" >&2
    echo "smoke.sh:          $2" >&2
}

# Why a Docker-dependent stage cannot run, or empty if it can.
#
# EVERY STAGE THAT NEEDS DOCKER MUST ASK THIS, rather than testing
# `command -v docker` for itself, and the reason is a bug this function is
# named after. SMOKE_DOCKER=skip was added to the four Docker stages that
# existed when it was written. Stage 7 arrived afterwards and tested only for
# docker's presence -- so on a runner that HAS docker, which every GitHub
# runner does, the fast stages-1-4 job ran it anyway and died trying to
# compile inside a container.
#
# A knob that enumerates the stages present when it was written is a knob
# that misses the next one. One function, asked by all of them, cannot be
# forgotten by a stage that did not exist yet -- the new stage simply has no
# other way to decide.
docker_skip_reason() {
    if [ "${SMOKE_DOCKER:-}" = skip ]; then
        printf 'SMOKE_DOCKER=skip was set'
    elif ! command -v docker >/dev/null 2>&1; then
        printf 'docker is not on PATH'
    fi
}

readonly SMOKE_PROMPT="smoke test one game and a zip"
readonly SMOKE_SLUG="smoke-test-one-game-and-a-zip"

# Script scope, not `local`, and the trap is registered ONCE here.
#
# The first version declared this `local` inside the forge function and
# registered the trap there. Under `set -u` the trap then fired at script exit
# with the variable out of scope, so smoke.sh printed PASSED and exited 1 --
# a gate whose exit code is not the work's, which is the worst kind. CI would
# have gone red on a green repo.
SMOKE_WORK=""

# Removed on every exit path. forge-smoke.sh deliberately leaves its games
# behind and tells the operator to delete them; a gate whose done-when is
# "from a clean clone" must not leave the clone dirty -- games/<slug>/ is
# untracked AND un-ignored. Same shape as check-art-build.sh.
smoke_cleanup() {
    [ -n "$SMOKE_WORK" ] && rm -rf "$SMOKE_WORK"
    rm -rf "$REPO_ROOT/games/$SMOKE_SLUG" \
           "$REPO_ROOT/dist/$SMOKE_SLUG"
    # EVERY package this slug can produce, not just the Wii's. One console per
    # game meant one `-sd.zip`; since Prompt 46 a wii+gc forge writes `-sd.zip`
    # AND `-gc.zip`, and the other seven consoles have suffixes of their own.
    # Removing only the first would leave a zip behind for the next run to
    # find -- which is exactly how stage 5's gc check came to assert against
    # the Wii's leftover.
    rm -f "$REPO_ROOT/dist/$SMOKE_SLUG"-*.zip
    return 0
}
trap smoke_cleanup EXIT

# ---------------------------------------------------------------------------
# 1. THE TYPESCRIPT BAN
#
# CLAUDE.md states it and PLATFORM_PLAN.md already claims it is "CI-enforced".
# Until this script existed that claim was false: the only thing asserting the
# ban was a test that the forge AGENT is told about it, which says nothing
# about the repo.
#
# WHAT SET OF FILES. git's, not the filesystem's -- `git ls-files` plus
# untracked-but-not-ignored. That is exactly the set that can ever reach a
# merge, which is what "can never merge" means, and it avoids two false
# positives that are both real here:
#
#   - games/*/.remember/tmp/last-ndc.ts is a unix TIMESTAMP written by a tool,
#     11 bytes of digits, ignored by its own nested .gitignore. `.ts` does not
#     always mean TypeScript, and a `find`-based ban fails this repo today.
#   - node_modules after `npm install` is thousands of .ts files and a
#     `typescript` package. In this checkout it is a symlink so `find` skips
#     it, which is exactly the kind of luck a gate must not depend on.
# ---------------------------------------------------------------------------

ts_ban() {
    local status=0 scanned=0 path base

    # Tracked, plus untracked-and-not-ignored. -z/NUL so a newline in a path
    # cannot split one name into two.
    while IFS= read -r -d '' path; do
        scanned=$((scanned + 1))
        base="$(basename "$path")"

        case "$path" in
            *.ts|*.tsx|*.mts|*.cts)
                # .cts is not in CLAUDE.md's list, which names .ts/.tsx/.mts.
                # Banned anyway: it is just as much TypeScript, and none
                # exists, so the superset cannot break anything.
                echo "smoke.sh: TYPESCRIPT BAN -- $path is a TypeScript source file" >&2
                status=1
                ;;
        esac

        case "$base" in
            tsconfig.json|tsconfig.*.json)
                echo "smoke.sh: TYPESCRIPT BAN -- $path is a TypeScript config" >&2
                status=1
                ;;
        esac

        if [ "$base" = "package.json" ]; then
            # EXACT KEYS, not a substring grep. A package merely containing
            # "tsx" in its name is fine; `tsx` the package is not. And .tsx
            # the extension is a different rule, handled above.
            if ! python3 - "$path" <<'PY'
import json, sys

path = sys.argv[1]
BANNED = {"typescript", "ts-node", "tsx"}
FIELDS = ("dependencies", "devDependencies",
          "peerDependencies", "optionalDependencies")

try:
    with open(path, encoding="utf-8") as handle:
        manifest = json.load(handle)
except (OSError, ValueError) as cause:
    print(f"smoke.sh: TYPESCRIPT BAN -- {path} will not parse: {cause}",
          file=sys.stderr)
    sys.exit(1)

bad = False
for field in FIELDS:
    block = manifest.get(field)
    if not isinstance(block, dict):
        continue
    for name in sorted(BANNED & set(block)):
        print(f"smoke.sh: TYPESCRIPT BAN -- {path} declares "
              f'"{name}" in {field}', file=sys.stderr)
        bad = True

sys.exit(1 if bad else 0)
PY
            then
                status=1
            fi
        fi
    done < <(
        { git ls-files -z; git ls-files -z --others --exclude-standard; } \
            | sort -z -u
    )

    # A zero here would mean the enumeration broke and the ban was checking
    # air -- indistinguishable from a pass, which is how a gate keeps
    # reporting green long after it stopped covering anything.
    if [ "$scanned" -eq 0 ]; then
        die "the TypeScript ban scanned no files -- the guard is not working"
    fi

    if [ "$status" -ne 0 ]; then
        echo >&2
        echo "smoke.sh: TypeScript is banned in this repo. See CLAUDE.md," >&2
        echo "smoke.sh: 'TypeScript is STRICTLY BANNED'. JSDoc is the supported" >&2
        echo "smoke.sh: way to get editor type checking here." >&2
        exit 1
    fi

    say "TypeScript ban: $scanned files scanned, no violations"
}

head1 "1/13  TypeScript ban"
ts_ban

# ---------------------------------------------------------------------------
# 2. HOST TESTS -- the C and JS suites.
#
# `make test` globs test/{forge,server,public} with one guard per directory,
# so an empty glob fails rather than passing over nothing.
# ---------------------------------------------------------------------------

head1 "2/13  make test"
make test

# ---------------------------------------------------------------------------
# 3. SYNTAX -- JavaScript, shell and Python, over tracked files.
#
# The JS and shell loops are lifted from ci.yml verbatim, counts included: a
# printed zero is the only thing that distinguishes "nothing to check" from
# "the enumeration broke".
#
# Python is new here. Nothing checked it before, and there are tracked .py
# files that CI depends on -- scripts/check-dol.py is invoked by the build
# stage below.
#
# No `-x` assertion for .py on purpose: check-dol.py and three others are
# mode 644 and are correctly invoked as `python3 <path>`.
# ---------------------------------------------------------------------------

syntax_checks() {
    local count failed f

    count=0; failed=0
    while IFS= read -r f; do
        count=$((count + 1))
        node --check "$f" || failed=1
    done < <(git ls-files '*.js' '*.mjs' '*.cjs')
    say "JavaScript files: $count"
    [ "$count" -gt 0 ] || die "no JavaScript was found -- the enumeration is broken"
    [ "$failed" -eq 0 ] || die "JavaScript syntax errors above"

    #
    # The executable bit is checked BOTH ways, decided by the shebang.
    #
    # The rule was "every .sh is executable", which is right for a script and
    # wrong for a sourced library: toolchain/sandbox.sh defines the container
    # flags and is read with `.`, never run. Marking it executable to satisfy
    # the gate would have been encoding the defect instead of the rule, and
    # would advertise a file that does nothing when you run it.
    #
    # So: a file with a #! is meant to be executed and must be executable. A
    # file without one is meant to be sourced and must not be -- which also
    # catches the opposite mistake, a real script that lost its shebang.
    count=0; failed=0
    while IFS= read -r f; do
        count=$((count + 1))
        bash -n "$f" || failed=1
        if grep -q '^#!' < <(head -1 "$f"); then
            [ -x "$f" ] || { echo "  has a shebang but is not executable: $f" >&2; failed=1; }
        else
            [ -x "$f" ] && { echo "  no shebang but is executable: $f" >&2; failed=1; }
        fi
    done < <(git ls-files '*.sh')
    say "shell scripts: $count"
    [ "$count" -gt 0 ] || die "no shell scripts were found -- the enumeration is broken"
    [ "$failed" -eq 0 ] || die "shell syntax errors, or an executable bit is wrong"

    count=0; failed=0
    while IFS= read -r f; do
        count=$((count + 1))
        python3 -m py_compile "$f" || failed=1
    done < <(git ls-files '*.py')
    say "Python files: $count"
    [ "$count" -gt 0 ] || die "no Python was found -- the enumeration is broken"
    [ "$failed" -eq 0 ] || die "Python syntax errors above"
    # py_compile writes __pycache__ next to the source; it is gitignored, but
    # leaving it is still litter in a clean clone.
    find . -name '__pycache__' -type d -prune -exec rm -rf {} + 2>/dev/null || true
}

head1 "3/13  Syntax: JavaScript, shell, Python"
syntax_checks

# ---------------------------------------------------------------------------
# 4. THE DOCUMENTED-INVARIANT CHECKS, all five already proven and all five
#    with their own silent-zero guards.
#
#    That second clause was only true of four of them when check-cdn-pins.sh
#    arrived, and it is the reason this stage gained a gate rather than just a
#    line. Its tally was PRINTED and not ENFORCED -- its own closing comment
#    said as much -- so deleting studio.html's three CodeMirror tags took the
#    count from 8 to 5 and still exited 0 with "all version- and hash-pinned".
#    A bare zero check would not have caught that either; five is not zero.
#    It now carries a per-page FLOOR, the shape check-build-mounts.sh uses.
#
#    check-openapi.sh joined in Prompt 37 and belongs HERE rather than in the
#    JavaScript suite, which is the whole reason it exists as a script: the
#    route tests in test/server/ carry `{skip: !expressAvailable}` and there
#    is no npm install on this gate, so a check that proved the public API's
#    documentation matched its routes would have skipped on every push. It
#    reads server/v1.js's route table and docs/openapi.yaml -- both plain
#    data, neither needing a dependency.
#
#    check-build-mounts.sh joined in Prompt 44 and is here for the same
#    reason plus one of its own: it needs no image and no compile. It puts a
#    fake `docker` on PATH that prints its own argv, so build.sh's mount
#    decision is asserted in a second rather than in the minutes a real build
#    costs -- and that decision is the one thing in build.sh whose failure
#    LOOKS like a broken game, because a mount one level too deep surfaces as
#    the Makefile's own "Cannot find templates/common".
# ---------------------------------------------------------------------------

# templates/SUPPORT.md is derived from the template TREES, needs no build,
# and the picker reads it to grey a combination before somebody waits twenty
# minutes. check-doc-references.sh verifies CITATIONS and never CLAIMS, which
# is why it is a separate line: a SUPPORT.md asserting that `platformer`
# builds for the Dreamcast passes that gate with a clean bill.
#
# FIVE GATES NOW, arrived from five branches, all kept: each proves a
# different thing, none needs Docker, and this is the stage that never skips.
#
# check-cdn-pins.sh is the fifth and was the odd one: it had existed since
# Prompt 47, CLAUDE.md and two HTML pages all called it "the gate", and
# nothing ever invoked it. Eight SRI-pinned CDN tags were enforced by
# literally nothing.
# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# THE FRAME ORACLE'S OWN CONTROLS, and they are HERE rather than in stage 5
# with the byte oracles' because they need no Docker and no emulator.
#
# check-screenshot.py is what Prompt 41's "the screenshot is not blank" check
# reduces to, so every picture-tier pass in VERIFY.md rests on it. The byte
# oracles prove themselves by mutating a real artifact (stage 5); this one
# synthesises its frames, because a blank frame is trivial to construct
# exactly and a real capture has no independent answer to compare against.
#
# BOTH HALVES RUN, which the byte-oracle controls get for free and this does
# not. They sit immediately after a real artifact passed, so "the checker
# rejects a mutant" is already paired with "the checker accepts the real
# thing". Run on its own, a negative control alone is satisfied by a checker
# that refuses EVERYTHING -- so the positive frame is asserted first, and the
# failure message says which half went wrong.
# ---------------------------------------------------------------------------
screenshot_oracle_controls() {
    local work rc
    work="$(mktemp -d)"

    python3 - "$work" <<'FRAMES'
import sys, pathlib
out = pathlib.Path(sys.argv[1])

def ppm(name, pixels, w, h):
    body = bytearray()
    for p in pixels:
        body += bytes(p)
    (out / name).write_bytes(b"P6\n%d %d\n255\n" % (w, h) + bytes(body))

W = H = 64
BLACK, WHITE = (0, 0, 0), (255, 255, 255)

# A quarter of the frame lit: two colours, 25% coverage.
ppm("content.ppm", [WHITE if i < W * H // 4 else BLACK for i in range(W * H)], W, H)
# Nothing drawn at all.
ppm("flat.ppm", [BLACK] * (W * H), W, H)
# Content, moved -- what an injected input should look like.
ppm("moved.ppm", [WHITE if i < W * H // 2 else BLACK for i in range(W * H)], W, H)
FRAMES

    rc=0
    python3 scripts/check-screenshot.py "$work/content.ppm" >/dev/null || rc=$?
    [ "$rc" -eq 0 ] || {
        rm -rf "$work"
        echo "check-screenshot.py REFUSED a frame with a quarter of its pixels" >&2
        echo "lit. It rejects everything, so the negative control below would" >&2
        echo "pass for the wrong reason and no console can ever reach the" >&2
        echo "picture tier. Fix the checker." >&2
        exit 1
    }

    rc=0
    python3 scripts/check-screenshot.py "$work/flat.ppm" >/dev/null 2>&1 || rc=$?
    [ "$rc" -eq 1 ] || {
        rm -rf "$work"
        echo "check-screenshot.py returned $rc for a single-colour frame," >&2
        echo "where 1 means blank. Every picture-tier pass in VERIFY.md" >&2
        echo "therefore proves nothing: an emulator that drew nothing reads" >&2
        echo "the same as one running a game. Fix the checker." >&2
        exit 1
    }

    # The third check is the one that keeps the INPUT evidence honest: a frame
    # compared against itself must not count as a change, or "the injected
    # button did something" is true of every run including the ones where
    # nothing was injected.
    rc=0
    python3 scripts/check-screenshot.py --differs \
        "$work/content.ppm" "$work/moved.ppm" >/dev/null || rc=$?
    [ "$rc" -eq 0 ] || {
        rm -rf "$work"
        echo "check-screenshot.py --differs cannot see a quarter of the frame" >&2
        echo "changing, so no injected input will ever register." >&2
        exit 1
    }

    rc=0
    python3 scripts/check-screenshot.py --differs \
        "$work/content.ppm" "$work/content.ppm" >/dev/null 2>&1 || rc=$?
    rm -rf "$work"
    [ "$rc" -eq 1 ] || {
        echo "check-screenshot.py --differs returned $rc comparing a frame" >&2
        echo "with ITSELF. It cannot distinguish an injected input from" >&2
        echo "nothing at all, so check (3) is vacuous. Fix the checker." >&2
        exit 1
    }

    say "frame oracle proved to bite: content accepted, flat frame refused, a frame against itself is not a change"
}

head1 "4/13  Config constants, doc references, the API spec, build mounts, CDN pins, the support matrix and the frame oracle"
./scripts/check-config-constants.sh
./scripts/check-doc-references.sh
./scripts/check-openapi.sh
./scripts/check-build-mounts.sh
./scripts/check-cdn-pins.sh
# Prompt 55 finding 2. build-godot.sh runs this before every export, but that
# is inside the Docker box -- so on a run with SMOKE_DOCKER=skip, or any push
# that builds no game, nothing would check what a shipped game's code can do.
# It is pure Python over the source, so it belongs in the fast stage where it
# gates every push. test/scripts/every-gate-is-wired.test.js is what noticed:
# a check script called only from a build script is called by no gate.
for godot_tree in templates-godot/*/ games/slack-water; do
    [ -f "$godot_tree/project.godot" ] || continue
    python3 scripts/check-godot-safety.py "$godot_tree"
done
python3 scripts/gen-support.py --check
# The ROWS of VERIFY.md against the live matrix, which needs no Docker and no
# emulator. The RESULTS are a record of a real `make verify` and are not
# derivable here, so this checks coverage rather than content: a tenth console,
# or a genre template ported into a new tree, goes red in this 45-second stage
# instead of being quietly absent from the evidence table.
./scripts/verify-all.sh --check
screenshot_oracle_controls

# ---------------------------------------------------------------------------
# 5. THE SANDBOX, THEN THE TOOLCHAIN BUILD -- wii-starter and all three
#    templates.
#
# Moved here from ci.yml so CI carries no logic of its own. Unchanged in
# substance, including the independent zip-layout assertion: package-sd.sh
# self-checks, but a guard only the guarded thing runs is not a guard.
#
# The sandbox check runs FIRST, and in the same stage rather than its own,
# because the two are one claim: these builds are confined AND they still
# work. A green build under a sandbox nobody checked proves only the second
# half, and check-sandbox.sh alone proves only the first.
# ---------------------------------------------------------------------------

# One game, one console: build it, header-check the DOL, package it, and
# assert the archive's exact contents. Called once per target per game.
#
# THE ASSERTION HAPPENS HERE, IMMEDIATELY, and not in a pass at the end.
#
# The original reason was that both targets wrote the same
# dist/<name>-sd.zip, so checking later would only ever see whichever console
# was packaged last. Prompt 46 ended that -- the GameCube has its own
# `-gc.zip` now, and each of the other consoles its own suffix -- so the two
# no longer collide.
#
# It still happens here, for a reason that outlived the first: a per-target
# assertion deferred to the end has to RECONSTRUCT which file belongs to which
# console, and that reconstruction is a fourth copy of the console-to-suffix
# mapping. Asserting in the loop, against the path the packager just printed,
# needs no mapping at all.
build_and_package() {
    local dir="$1" title="$2" target="$3"
    local name actual expected boot_rel
    name="$(basename "$dir")"

    if [ "$target" = wii ]; then
        boot_rel="dist/$name/boot.dol"
    else
        boot_rel="dist/$name/$target/boot.dol"
    fi

    say "building $name for $target"
    ./toolchain/build.sh --target "$target" "$dir"
    ls -l "$dir/$name.dol" "$dir/$name.elf" "$boot_rel"

    # `make` exits 0 just as happily having written nothing, so the DOL header
    # is parsed rather than trusted. The format is shared between the two
    # consoles, so one checker serves both.
    python3 scripts/check-dol.py "$dir/$name.dol" "$boot_rel"

    if [ "$target" = wii ]; then
        ./scripts/make-icon.sh "$dir" "$title"
        pkg_out="$(./scripts/package-sd.sh --target wii "$dir")"
        expected="$(printf '%s\n' \
            "apps/$name/boot.dol" \
            "apps/$name/icon.png" \
            "apps/$name/meta.xml" | sort)"
    else
        # No icon and no meta.xml: both are Homebrew Channel artefacts and a
        # GameCube has no Homebrew Channel. An EXACT set, so one leaking in is
        # a failure rather than a harmless extra.
        pkg_out="$(./scripts/package-sd.sh --target "$target" "$dir")"
        expected="$(printf '%s\n' \
            "$name/boot.dol" \
            "$name/README.txt" | sort)"
    fi
    printf '%s\n' "$pkg_out"

    #
    # THE ZIP'S NAME COMES FROM THE PACKAGER, NOT FROM A SUFFIX GUESSED HERE.
    #
    # This read `dist/$name-sd.zip` for every target. That was true while a
    # game had exactly one console and every package was `-sd.zip` -- and
    # Prompt 46 ended it: the GameCube gets its own `dist/<name>-gc.zip`, so a
    # wii+gc game has two packages and two names.
    #
    # The failure that caused is the one worth guarding against, because it
    # was not a missing file. The gc pass unzipped the WII's leftover
    # `-sd.zip` from the previous iteration of this very loop and compared the
    # Homebrew Channel's `apps/` layout against the GameCube's expectation. A
    # stale artefact answering for a fresh one, with both consoles' real
    # output on disk and correct.
    #
    # So the path is parsed out of package-sd.sh's own final line -- the same
    # seam forge/exec.js reads it from -- rather than reconstructed. There are
    # already three copies of the console-to-suffix mapping in this repo; a
    # fourth living in the gate that is supposed to catch them drifting would
    # be the worst place for it.
    zip_path="$(printf '%s\n' "$pkg_out" \
        | sed -n 's/^package-sd\.sh: \(dist\/[^ ]*\.zip\) for .*/\1/p' | tail -1)"
    [ -n "$zip_path" ] \
        || die "package-sd.sh named no zip for $name ($target) -- its final line changed shape"
    [ -f "$zip_path" ] \
        || die "package-sd.sh named $zip_path for $name ($target) and it does not exist"

    actual="$(unzip -Z1 "$zip_path" | grep -v '/$' | sort)"
    if [ "$actual" != "$expected" ]; then
        echo "SD zip layout is wrong for $name ($target)." >&2
        diff <(echo "$expected") <(echo "$actual") >&2 || true
        exit 1
    fi
    say "$name ($target): SD zip layout verified"
}

# ---------------------------------------------------------------------------
# The PlayStation's own shape of this check.
#
# A separate function rather than a fourth branch in build_and_package,
# because almost nothing it asserts is the same: there is no .dol to parse, no
# icon, no meta.xml, the archive holds a PAIR of files, and the two assertions
# that matter most here -- that the GTE library is not linked, and that the
# config guard survived the link -- have no counterpart on the other consoles.
# ---------------------------------------------------------------------------
#
# PROMPT 33 -- the import path, with no --target and no configuration.
#
# Half of that prompt's done-when, and the half that needs no network: a
# toolchain detected from the repository, mapped to a build box, and the
# repo's OWN make run. wii-starter is the right subject because it is a
# genuine foreign-shaped project -- its Makefile includes wii_rules
# unconditionally and has no RETROFORGE_TARGET line, so it exercises the same
# code path a stranger's homebrew does. Every template declares a target and
# would prove less.
#
# IT IS IMPORTED BY PATH, NOT CLONED, and that is not a shortcut. wii-starter's
# Makefile says `SOURCES := source ../templates/common` and its main.c includes
# game_state.h, sound.h and text.h from there, so as a standalone clone it does
# not compile at all. build.sh's in-repo mount is what makes those resolve.
#
# --target is deliberately absent. Passing it would make this prove nothing:
# the whole claim is that the console is inferred.
#
#
# The other half of Prompt 33's done-when: a repository CLONED from GitHub.
#
# OPT-IN, because unlike the wii-starter import this one needs the network and
# a stored connection -- the same reasoning as SMOKE_DEEP and SMOKE_DISC. It
# adds what the path import cannot prove: that a clone of a project this
# machine has never seen is detected and built, and that the console comes out
# DIFFERENT from the other half's. Two imports that both answered `wii` would
# look like a working mapping and be a constant.
#
# --no-plan on purpose. The PLAN.md proposal is a real agent session costing
# real money, and a gate that spends dollars per run is a gate people turn off.
# The proposal has its own coverage in test/forge/import.test.js and was done
# live once, with the pull request to show for it.
#
import_night_courier() {
    local log rc repo
    repo="${SMOKE_IMPORT_REPO:-Linc138/night-courier}"

    if [ "${SMOKE_IMPORT:-0}" != "1" ]; then
        skip "the clone import (stage 5)" \
             "set SMOKE_IMPORT=1 to run it -- it needs the network and a stored
          GitHub connection (RETROFORGE_TOKEN_KEY)"
        return 0
    fi

    log="$(mktemp -t retroforge-import-nc.XXXXXX)"
    say "importing $repo from GitHub with no --target"
    rc=0
    node forge/cli.js import "$repo" --no-plan >"$log" 2>&1 || rc=$?
    if [ "$rc" -ne 0 ]; then
        echo "import of $repo failed (exit $rc):" >&2
        sed 's/^/    /' "$log" >&2
        rm -f "$log"
        exit 1
    fi

    # A DIFFERENT console from wii-starter's, which is the point of having two.
    grep -q 'detected gba from Makefile' "$log" || {
        echo "import did not report detecting gba from $repo:" >&2
        sed 's/^/    /' "$log" >&2
        rm -f "$log"
        exit 1
    }
    grep -q 'GBA check OK' "$log" || {
        echo "import did not run the GBA oracle over $repo's build:" >&2
        sed 's/^/    /' "$log" >&2
        rm -f "$log"
        exit 1
    }

    rm -f "$log"
    say "$repo: cloned, detected gba, built and checked -- no --target"
}

#
# PROMPT 32's done-when, which until the Prompt 32-33 audit had no stage at
# all. Prompts 28, 33, the disc and the deploy config each got one; connecting
# a repository, running a task and opening a pull request was verified once by
# hand and recorded in prose, so a regression in that path was caught only by
# unit tests against injected fakes -- never against GitHub.
#
# OPT-IN, and the most expensive stage in this file. Unlike the forge stage
# there is no stub to fall back on: repoTask runs through the Agent SDK
# (forge/repo-task.js -> runClaudeViaSdk), so it needs `npm install` AND a real
# model call. This one really does spend money, and it really does write a
# branch and a pull request to a repository somebody owns.
#
# SMOKE_GITHUB_REPO HAS NO DEFAULT, deliberately. Every other opt-in stage can
# name one because its subject is ours; this one would be naming a repository
# it is about to push to.
#
# The repository must be PUBLIC, because the strongest assertion here reads the
# remote's default branch with an unauthenticated `git ls-remote` before and
# after. That is the actual spec obligation -- "it never commits to the default
# branch" -- and it is worth more than anything the exit code says.
#
github_task() {
    local repo url before after log rc branches

    if [ "${SMOKE_GITHUB:-0}" != "1" ]; then
        skip "the GitHub repository task (stage 5)" \
             "set SMOKE_GITHUB=1 and SMOKE_GITHUB_REPO=<owner/repo> to run it --
          it needs the network, a stored GitHub connection
          (RETROFORGE_TOKEN_KEY), node_modules for the Agent SDK, and it
          SPENDS MONEY on a real agent session"
        return 0
    fi

    repo="${SMOKE_GITHUB_REPO:-}"
    [ -n "$repo" ] || die "SMOKE_GITHUB=1 needs SMOKE_GITHUB_REPO=<owner/repo> --
          a throwaway PUBLIC repository you own. There is no default, because
          the default would be a repository this stage pushes to."

    url="https://github.com/$repo.git"

    # TWO GUARDS ON EVERY ls-remote HERE, both found by running the failure.
    #
    # GIT_TERMINAL_PROMPT=0, or a private or misspelled repository does not
    # fail -- it asks for a username and waits, which in a gate is a hang
    # rather than an error.
    #
    # AND `|| true` INSIDE THE SUBSTITUTION, because this file runs under
    # `set -euo pipefail`: without it a failing ls-remote aborts the script at
    # the ASSIGNMENT and the `|| die` below never runs, so a misspelled repo
    # exited 128 with git's bare error instead of the sentence that says what
    # to do. The check has to be on the VALUE, not on the pipeline.
    before="$(GIT_TERMINAL_PROMPT=0 git ls-remote "$url" HEAD 2>/dev/null \
        | awk '{print $1}' || true)"
    [ -n "$before" ] || die "cannot read $url -- it must exist and be public, so
          this stage can prove the default branch was left alone"

    log="$(mktemp -t retroforge-ghtask.XXXXXX)"
    say "running one agent task against $repo -- THIS SPENDS MONEY"
    rc=0
    node forge/cli.js task "$repo" \
        'Add a file called SMOKE.md saying this branch was opened by smoke.sh.' \
        >"$log" 2>&1 || rc=$?

    # 1 is "nothing changed", which is a real answer and not what we asked for.
    if [ "$rc" -ne 0 ]; then
        echo "forge task against $repo failed (exit $rc):" >&2
        sed 's/^/    /' "$log" >&2
        rm -f "$log"
        exit 1
    fi

    # The CLI's own contract: the last line is the pull request URL and nothing
    # else. Asserted rather than assumed, because `| tail -1` is the documented
    # way to consume it.
    grep -qE "^https://github\.com/$repo/pull/[0-9]+$" < <(tail -1 "$log") || {
        echo "the last line of forge task was not a pull request URL:" >&2
        sed 's/^/    /' "$log" >&2
        rm -f "$log"
        exit 1
    }

    # THE ASSERTION THIS STAGE EXISTS FOR. Five layers in forge/git.js are meant
    # to make this impossible; this is the one check that would notice if all
    # five were removed.
    after="$(GIT_TERMINAL_PROMPT=0 git ls-remote "$url" HEAD 2>/dev/null \
        | awk '{print $1}' || true)"
    [ -n "$after" ] || die "cannot re-read $url to check the default branch --
          refusing to report this stage as passed without that assertion"
    [ "$before" = "$after" ] || {
        echo "THE DEFAULT BRANCH OF $repo MOVED: $before -> $after." >&2
        echo "The agent must never commit there. See forge/git.js commitAll." >&2
        rm -f "$log"
        exit 1
    }

    # And the work has to be somewhere -- a run that pushed nothing would also
    # leave the default branch untouched.
    branches="$(GIT_TERMINAL_PROMPT=0 git ls-remote --heads "$url" 'refs/heads/agent/*' \
        2>/dev/null | wc -l | tr -d ' ' || true)"
    [ "${branches:-0}" -ge 1 ] || {
        echo "no agent/* branch on $repo, so nothing was pushed." >&2
        rm -f "$log"
        exit 1
    }

    rm -f "$log"
    say "$repo: pull request opened from an agent/* branch, default branch still $after"
}

import_wii_starter() {
    local log rc
    log="$(mktemp -t retroforge-import.XXXXXX)"

    say "importing wii-starter with no --target"
    rc=0
    node forge/cli.js import ./wii-starter >"$log" 2>&1 || rc=$?
    if [ "$rc" -ne 0 ]; then
        echo "import of ./wii-starter failed (exit $rc):" >&2
        sed 's/^/    /' "$log" >&2
        rm -f "$log"
        exit 1
    fi

    # It has to have DETECTED wii, not merely succeeded. An import that fell
    # back to a default would also exit 0 here, and would be wrong for four of
    # the five consoles.
    grep -q 'detected wii from Makefile' "$log" || {
        echo "import did not report detecting wii from wii-starter's Makefile:" >&2
        sed 's/^/    /' "$log" >&2
        rm -f "$log"
        exit 1
    }

    # And the artefact has to have passed its own oracle, which the import runs
    # itself -- `make` exiting 0 is not proof a console could load the result.
    grep -q 'DOL check OK' "$log" || {
        echo "import did not run the DOL oracle over wii-starter's build:" >&2
        sed 's/^/    /' "$log" >&2
        rm -f "$log"
        exit 1
    }

    rm -f "$log"

    # THE NEGATIVE CONTROL, inline. A detector that answered a console for
    # anything would sail through everything above, so an undetectable project
    # has to be refused -- and refused with exit 2, which is "we cannot build
    # this" as distinct from exit 1's "it did not compile".
    rc=0
    node forge/cli.js import test/fixtures/toolchains/bare-makefile >/dev/null 2>&1 || rc=$?
    [ "$rc" -eq 2 ] || {
        echo "an undetectable project should exit 2, got $rc." >&2
        echo "Either detection accepted it, or the exit code was flattened." >&2
        exit 1
    }

    say "wii-starter: detected and built from the repo's own Makefile, no --target"
}

build_and_package_ps1() {
    local dir="$1"
    local name actual expected cue_rel elf

    name="$(basename "$dir")"
    cue_rel="dist/$name/ps1/$name.cue"
    elf="$dir/build/$name.elf"

    say "building $name for ps1"
    ./toolchain/build.sh --target ps1 "$dir"

    # CMake exits 0 just as happily having produced a cue that names a disc
    # image which is not there. check-psx.py parses the thing: the cue names a
    # bin beside it, sector 16 holds an ISO 9660 descriptor, SYSTEM.CNF is in
    # the root and its BOOT= names a file the disc carries, and that file has
    # the PS-EXE magic with an entry point inside the console's RAM.
    python3 scripts/check-psx.py "$cue_rel"

    # ---------------------------------------------------------------------
    # THE LEGAL ASSERTION, ON THE ARTIFACT.
    #
    # PSn00bSDK's maintainer states the project "cannot really be considered
    # clean room ... with the exception of the GTE library which still has
    # some Sony code", and CLAUDE.md's ban on vendor SDK code is a legal
    # boundary rather than a preference. CMakeLists.txt therefore links
    # neither psxgte nor smd -- but an intention in a build file is not
    # evidence, so this reads the binary.
    #
    # BOTH checks are needed and neither is sufficient. A symbol scan catches
    # a linked GTE call; it cannot see inline_c.h, which emits COP2 opcodes
    # INLINE and leaves no symbol at all. The opcode scan catches that.
    #
    # AND BOTH PATTERNS WERE PROVEN TO DETECT, because a grep that matches
    # nothing looks exactly like a clean binary. Run against PSn00bSDK's own
    # libpsxgte_exe_gprel.a -- known GTE code -- they report:
    #
    #     GTE symbols matched:  5     (InitGeom, isin, icos, SquareRoot0, ...)
    #     COP2 opcodes matched: 152
    #
    # So the 0 and 0 below are a real absence rather than a broken pattern.
    # If you change either regex, re-run it against that archive.
    # ---------------------------------------------------------------------
    [ -f "$elf" ] || { echo "no ELF at $elf to scan for GTE" >&2; exit 1; }

    docker run --rm --platform=linux/amd64 --network=none \
        -v "$PWD":/work -w /work "${RETROFORGE_IMAGE_PS1:-retroforge/toolchain-ps1:dev}" \
        bash -c '
        set -eu
        elf="$1"
        syms=$(mipsel-none-elf-nm "$elf" \
            | grep -cwE "InitGeom|isin|icos|RotTransPers|SquareRoot0|gte_ldv0" || true)
        cop2=$(mipsel-none-elf-objdump -d "$elf" \
            | grep -cE "\s(mtc2|mfc2|ctc2|cfc2|cop2|rtps|rtpt|nclip|avsz3)\b" || true)
        anchor=$(mipsel-none-elf-nm "$elf" | grep -c rf_ps1_config_checked || true)

        [ "$syms" -eq 0 ] || { echo "GTE SYMBOLS PRESENT ($syms) in $elf" >&2; exit 1; }
        [ "$cop2" -eq 0 ] || { echo "COP2 (GTE) OPCODES PRESENT ($cop2) in $elf" >&2; exit 1; }
        # If config_check.c were dropped from the build, its static asserts
        # would stop running and the PS1 arena could silently become the
        # Wii-sized one. The anchor is what proves the TU is still linked.
        [ "$anchor" -eq 1 ] || { echo "config_check.c is NOT linked into $elf" >&2; exit 1; }
        echo "ps1: 0 GTE symbols, 0 COP2 opcodes, config guard linked"
    ' _ "$elf"

    ./scripts/package-sd.sh --target ps1 "$dir"

    # An EXACT set. A cue without its bin is a text file naming an image that
    # is not in the archive; a boot.dol leaking in would be a PowerPC binary
    # shipped to somebody with a PlayStation.
    expected="$(printf '%s\n' \
        "$name/$name.bin" \
        "$name/$name.cue" \
        "$name/README.txt" | sort)"
    actual="$(unzip -Z1 "dist/$name-ps1.zip" | grep -v '/$' | sort)"
    if [ "$actual" != "$expected" ]; then
        echo "PS1 zip layout is wrong for $name." >&2
        diff <(echo "$expected") <(echo "$actual") >&2 || true
        exit 1
    fi

    # The one sentence that travels with the file. A package whose README lost
    # it is a disc somebody burns and then wonders about.
    grep -q 'STOCK PLAYSTATION CANNOT BOOT' \
        <(unzip -p "dist/$name-ps1.zip" "$name/README.txt") \
        || { echo "$name: the PS1 README no longer states the stock-console limit" >&2; exit 1; }

    say "$name (ps1): disc image parsed, GTE-free, zip layout verified"
}

# ---------------------------------------------------------------------------
# The two handhelds. One function each rather than a fifth and sixth branch in
# build_and_package, on the reasoning build_and_package_ps1 states: almost
# nothing they assert is the same. There is no .dol to parse, no icon, no
# meta.xml, and each has a different container, a different oracle and -- for
# the first time in this repo -- an emulator that can be driven.
#
# WHAT IS NEW HERE AND NOT IN THE PS1 FUNCTION: a NEGATIVE CONTROL on each
# oracle, run inline. check-psx.py has none, and the comment above it has to
# argue from a pattern that was proved by hand once. These prove it on every
# run: mutate one byte of the real artifact, assert the checker rejects it, and
# the green result above means something. A checker that silently stopped
# parsing looks exactly like a clean build.
# ---------------------------------------------------------------------------
build_and_package_gba() {
    local dir="$1"
    local name rom_rel elf actual expected mutant rc

    name="$(basename "$dir")"
    rom_rel="dist/$name/gba/$name.gba"
    elf="$dir/$name.elf"

    say "building $name for gba"
    ./toolchain/build.sh --target gba "$dir"

    # make exits 0 just as happily having produced an ELF and skipped the
    # objcopy-and-gbafix step. check-gba.py parses the cartridge header: the
    # entry point is an ARM branch, 0xB2 is 0x96, the title is printable, and
    # the complement at 0xBD recomputes -- which is the one part of the header
    # gbafix contributes and the one the BIOS refuses a cartridge over.
    python3 scripts/check-gba.py "$rom_rel"

    # The negative control, on a copy. The complement is the byte that proves
    # gbafix ran, so flipping it is the mutation that matters.
    mutant="$(mktemp -t retroforge-gba.XXXXXX)"
    cp "$rom_rel" "$mutant"
    python3 - "$mutant" <<'MUT'
import sys
p = sys.argv[1]
d = bytearray(open(p, "rb").read())
d[0xBD] ^= 0xFF
open(p, "wb").write(d)
MUT
    rc=0
    python3 scripts/check-gba.py "$mutant" >/dev/null 2>&1 || rc=$?
    rm -f "$mutant"
    [ "$rc" -ne 0 ] || {
        echo "check-gba.py ACCEPTED a ROM with a wrong header complement." >&2
        echo "The pass above therefore proves nothing. Fix the checker." >&2
        exit 1
    }

    # The staging proof, at link time. config_check.c's assertions are all
    # compile-time, so they vanish if the file leaves the build; main.c
    # references this symbol, so its absence here means the guard is gone.
    [ -f "$elf" ] || { echo "no ELF at $elf to scan" >&2; exit 1; }
    docker run --rm --network=none -v "$PWD":/work:ro -w /work \
        "${RETROFORGE_IMAGE_GBA:-retroforge/toolchain-gba:dev}" \
        sh -c 'arm-none-eabi-nm "$1" | grep -q rf_gba_config_checked \
               || { echo "config_check.c is NOT linked into $1" >&2; exit 1; }' _ "$elf"

    ./scripts/package-sd.sh --target gba "$dir"

    expected="$(printf '%s\n' \
        "$name/$name.gba" \
        "$name/README.txt" | sort)"
    actual="$(unzip -Z1 "dist/$name-gba.zip" | grep -v '/$' | sort)"
    if [ "$actual" != "$expected" ]; then
        echo "GBA zip layout is wrong for $name." >&2
        diff <(echo "$expected") <(echo "$actual") >&2 || true
        exit 1
    fi

    # The sentence that travels with the file. A GBA cannot be softmodded, so
    # somebody without a flashcart has bought nothing -- and this README is the
    # only place that reaches them if they downloaded it and closed the page.
    grep -q 'CANNOT BE SOFTMODDED' \
        <(unzip -p "dist/$name-gba.zip" "$name/README.txt") \
        || { echo "$name: the GBA README no longer states the flashcart requirement" >&2; exit 1; }

    say "$name (gba): header parsed, checker proved to bite, config guard linked, zip verified"
}

build_and_package_genesis() {
    local dir="$1"
    local name rom_rel elf actual expected mutant rc

    name="$(basename "$dir")"
    rom_rel="dist/$name/genesis/$name.gen"
    # SGDK links to out/rom.out and objcopies that to the raw ROM, so the ELF
    # keeps a fixed name in a fixed place rather than taking the game's.
    elf="$dir/out/rom.out"

    say "building $name for genesis"
    ./toolchain/build.sh --target genesis "$dir"

    # make exits 0 just as happily having produced an ELF and skipped the
    # objcopy-and-sizebnd step. check-genesis.py parses the vector table and
    # the cartridge header: the stack pointer and reset vector are plausible,
    # "SEGA" is at 0x100, the titles are printable, the ROM is padded, and the
    # checksum at 0x18E recomputes -- which is the part sizebnd contributes
    # and the only evidence a release build finished.
    python3 scripts/check-genesis.py "$rom_rel"

    # The negative control, on a copy. The checksum is the field that proves
    # sizebnd ran, so flipping it is the mutation that matters -- the direct
    # analogue of the GBA's complement byte above.
    #
    # Worth knowing: a byte flipped anywhere ELSE fails this too, including
    # inside the vector table, because SGDK's checksum is an XOR over the
    # whole file rather than Sega's sum from 0x200. check-genesis.py's
    # docstring has that measurement; this control picks the field the tool
    # writes, because that is the one whose absence is silent.
    mutant="$(mktemp -t retroforge-genesis.XXXXXX)"
    cp "$rom_rel" "$mutant"
    python3 - "$mutant" <<'MUT'
import sys
p = sys.argv[1]
d = bytearray(open(p, "rb").read())
d[0x18E] ^= 0xFF
open(p, "wb").write(d)
MUT
    rc=0
    python3 scripts/check-genesis.py "$mutant" >/dev/null 2>&1 || rc=$?
    rm -f "$mutant"
    [ "$rc" -ne 0 ] || {
        echo "check-genesis.py ACCEPTED a ROM with a wrong checksum." >&2
        echo "The pass above therefore proves nothing. Fix the checker." >&2
        exit 1
    }

    # The staging proof, at link time. config_check.c's assertions are all
    # compile-time, so they vanish if the file leaves the build; main.c
    # references this symbol, so its absence here means the guard is gone.
    [ -f "$elf" ] || { echo "no ELF at $elf to scan" >&2; exit 1; }
    docker run --rm --network=none -v "$PWD":/work:ro -w /work \
        "${RETROFORGE_IMAGE_GENESIS:-retroforge/toolchain-genesis:dev}" \
        sh -c 'm68k-elf-nm "$1" | grep -q rf_genesis_config_checked \
               || { echo "config_check.c is NOT linked into $1" >&2; exit 1; }' _ "$elf"

    ./scripts/package-sd.sh --target genesis "$dir"

    expected="$(printf '%s\n' \
        "$name/$name.gen" \
        "$name/README.txt" | sort)"
    actual="$(unzip -Z1 "dist/$name-genesis.zip" | grep -v '/$' | sort)"
    if [ "$actual" != "$expected" ]; then
        echo "Genesis zip layout is wrong for $name." >&2
        diff <(echo "$expected") <(echo "$actual") >&2 || true
        exit 1
    fi

    # The sentence that travels with the file. A cartridge console has no
    # softmod and no loader, so somebody without a flashcart has bought
    # nothing -- and this README is the only place that reaches them if they
    # downloaded it and closed the page.
    grep -q 'NEEDS A FLASHCART' \
        <(unzip -p "dist/$name-genesis.zip" "$name/README.txt") \
        || { echo "$name: the Genesis README no longer states the flashcart requirement" >&2; exit 1; }

    say "$name (genesis): header parsed, checker proved to bite, config guard linked, zip verified"
}

build_and_package_n64() {
    local dir="$1"
    local name rom_rel elf actual expected mutant rc

    name="$(basename "$dir")"
    rom_rel="dist/$name/n64/$name.z64"
    # libdragon's n64.mk links into $(BUILD_DIR)/$(TARGET).elf, and the
    # template sets BUILD_DIR := build -- so unlike SGDK's fixed out/rom.out
    # this one takes the game's own name.
    elf="$dir/build/$name.elf"

    say "building $name for n64"
    ./toolchain/build.sh --target n64 "$dir"

    # make exits 0 just as happily having linked an ELF and skipped both
    # n64elfcompress and n64tool. check-n64.py parses the cartridge: the .z64
    # magic, a boot address inside RDRAM, a printable title, the EverDrive
    # configuration block, 4 KiB of boot code -- and the entrypoint agreement
    # between the header at 0x08 and the embedded ELF's e_entry, which is this
    # console's substitute for a checksum. See that file's docstring for why
    # there is no checksum to recompute: libdragon's own open-source IPL3 does
    # not verify CRC1/CRC2, so n64tool leaves both words zero.
    python3 scripts/check-n64.py "$rom_rel"

    # The negative control, on a copy, against the load-bearing check. The
    # boot address at 0x08 is written by n64tool from the link; changing it
    # breaks its agreement with the ELF embedded a few hundred bytes later,
    # and nothing else in a build would notice. Four bytes, chosen because
    # 0x80000500 is still a perfectly legal RDRAM address -- a mutation to
    # something obviously wrong would be caught by the range check instead and
    # would prove the wrong thing.
    mutant="$(mktemp -t retroforge-n64.XXXXXX)"
    cp "$rom_rel" "$mutant"
    python3 - "$mutant" <<'MUT'
import sys
p = sys.argv[1]
d = bytearray(open(p, "rb").read())
d[0x08:0x0C] = b"\x80\x00\x05\x00"
open(p, "wb").write(d)
MUT
    rc=0
    python3 scripts/check-n64.py "$mutant" >/dev/null 2>&1 || rc=$?
    rm -f "$mutant"
    [ "$rc" -ne 0 ] || {
        echo "check-n64.py ACCEPTED a ROM whose header and ELF disagree about" >&2
        echo "the entrypoint. The pass above therefore proves nothing." >&2
        exit 1
    }

    # The staging proof, at link time. config_check.c's assertions are all
    # compile-time, so they vanish if the file leaves the build; main.c
    # references this symbol, so its absence here means the guard is gone.
    [ -f "$elf" ] || { echo "no ELF at $elf to scan" >&2; exit 1; }
    docker run --rm --network=none -v "$PWD":/work:ro -w /work \
        --entrypoint sh \
        "${RETROFORGE_IMAGE_N64:-retroforge/toolchain-n64:dev}" \
        -c 'mips64-elf-nm "$1" | grep -q rf_n64_config_checked \
               || { echo "config_check.c is NOT linked into $1" >&2; exit 1; }' _ "$elf"

    ./scripts/package-sd.sh --target n64 "$dir"

    expected="$(printf '%s\n' \
        "$name/$name.z64" \
        "$name/README.txt" | sort)"
    actual="$(unzip -Z1 "dist/$name-n64.zip" | grep -v '/$' | sort)"
    if [ "$actual" != "$expected" ]; then
        echo "N64 zip layout is wrong for $name." >&2
        diff <(echo "$expected") <(echo "$actual") >&2 || true
        exit 1
    fi

    # The sentence that travels with the file, twice over. A cartridge console
    # has no softmod and no loader, so somebody without a flashcart has bought
    # nothing -- and this README is the only thing that reaches them if they
    # downloaded it and closed the page.
    grep -q 'NEEDS A FLASHCART' \
        <(unzip -p "dist/$name-n64.zip" "$name/README.txt") \
        || { echo "$name: the N64 README no longer states the flashcart requirement" >&2; exit 1; }

    # And the emulator warning, which is this console's alone. mupen64plus is
    # the one most people have and it cannot run this ROM; a README that said
    # only "open it in an emulator" would send them to a black screen. See
    # scripts/check-n64-boot.sh for the cause in both source trees.
    grep -q 'mupen64plus' \
        <(unzip -p "dist/$name-n64.zip" "$name/README.txt") \
        || { echo "$name: the N64 README no longer warns about mupen64plus" >&2; exit 1; }

    say "$name (n64): cartridge parsed, checker proved to bite, config guard linked, zip verified"
}

build_and_package_dreamcast() {
    local dir="$1"
    local name elf_rel bin_rel elf actual expected mutant rc

    name="$(basename "$dir")"
    elf_rel="dist/$name/dreamcast/$name.elf"
    bin_rel="dist/$name/dreamcast/1ST_READ.BIN"
    elf="$dir/$name.elf"

    say "building $name for dreamcast"
    ./toolchain/build.sh --target dreamcast "$dir"

    # make exits 0 just as happily having linked an ELF and skipped either
    # objcopy or scramble. check-dreamcast.py DESCRAMBLES the binary in Python
    # -- the algorithm transcribed from KallistiOS's own scramble.c -- and
    # compares it to the ELF's loadable image. That is the only check that can
    # tell the three silent failures apart: scramble skipped, objcopy skipped,
    # or a stale binary beside a rebuilt ELF.
    python3 scripts/check-dreamcast.py "$elf_rel" "$bin_rel"

    # THE NEGATIVE CONTROL IS THE UNSCRAMBLED FILE, which is the failure this
    # console actually has. Feeding the checker the ELF's own flattened image
    # in place of the scrambled one is exactly what a build with `scramble`
    # missing produces -- and it is a file of the right size, with no header
    # to give it away.
    mutant="$(mktemp -t retroforge-dc.XXXXXX)"
    python3 - "$elf_rel" "$mutant" <<'MUT'
import importlib.util, sys
spec = importlib.util.spec_from_file_location("chk", "scripts/check-dreamcast.py")
chk = importlib.util.module_from_spec(spec)
spec.loader.exec_module(chk)
elf = open(sys.argv[1], "rb").read()
_entry, _low, image = chk.elf_load_image(elf)
# The same bytes `objcopy -O binary` would write, and NOT scrambled.
open(sys.argv[2], "wb").write(image)
MUT
    rc=0
    python3 scripts/check-dreamcast.py "$elf_rel" "$mutant" >"$mutant.out" 2>&1 || rc=$?
    if [ "$rc" -eq 0 ]; then
        echo "check-dreamcast.py ACCEPTED an UNSCRAMBLED binary, which is what a" >&2
        echo "build with scramble missing produces. The pass above proves nothing." >&2
        rm -f "$mutant" "$mutant.out"
        exit 1
    fi
    # And that it said WHY, rather than failing for some incidental reason --
    # the message is the only thing that will save the next person ten minutes.
    grep -q 'WITHOUT descrambling' "$mutant.out" || {
        echo "check-dreamcast.py rejected the unscrambled binary but did not" >&2
        echo "identify it as unscrambled. Its diagnosis is what makes it useful:" >&2
        sed 's/^/    /' "$mutant.out" >&2
        rm -f "$mutant" "$mutant.out"
        exit 1
    }
    rm -f "$mutant" "$mutant.out"

    # The staging proof, at link time. config_check.c's assertions are all
    # compile-time, so they vanish if the file leaves the build; main.c
    # references this symbol, so its absence here means the guard is gone.
    #
    # It matters MORE on this console than on any other: the staging proof
    # here is a #error on a marker macro rather than a value assertion, for
    # the reason config_check.c sets out at length, so this grep is the only
    # thing that notices the whole guard going missing.
    [ -f "$elf" ] || { echo "no ELF at $elf to scan" >&2; exit 1; }
    docker run --rm --network=none -v "$PWD":/work:ro -w /work \
        "${RETROFORGE_IMAGE_DREAMCAST:-retroforge/toolchain-dreamcast:dev}" \
        sh -c '. "$KOS_BASE/environ.sh" >/dev/null 2>&1; \
               sh-elf-nm "$1" | grep -q rf_dreamcast_config_checked \
               || { echo "config_check.c is NOT linked into $1" >&2; exit 1; }' _ "$elf"

    ./scripts/package-sd.sh --target dreamcast "$dir"

    expected="$(printf '%s\n' \
        "$name/1ST_READ.BIN" \
        "$name/$name.elf" \
        "$name/README.txt" | sort)"
    actual="$(unzip -Z1 "dist/$name-dreamcast.zip" | grep -v '/$' | sort)"
    if [ "$actual" != "$expected" ]; then
        echo "Dreamcast zip layout is wrong for $name." >&2
        diff <(echo "$expected") <(echo "$actual") >&2 || true
        exit 1
    fi

    # The two sentences that travel with the file, and they pull in opposite
    # directions -- which is why both are checked rather than one.
    #
    # The GOOD news is this console's alone: a stock machine boots a burned
    # CD-R, so the README must not read like the other cartridge targets'
    # dead ends.
    grep -q 'NEEDS NOTHING' \
        <(unzip -p "dist/$name-dreamcast.zip" "$name/README.txt") \
        || { echo "$name: the Dreamcast README no longer says a stock console boots it" >&2; exit 1; }

    # And the LIMIT, which is the part a cheerful copy edit would drop: this
    # zip is a disc KIT and not a bootable image, because IP.BIN carries
    # Sega's licence text and is deliberately not generated here.
    grep -q 'NOT INCLUDED: IP.BIN' \
        <(unzip -p "dist/$name-dreamcast.zip" "$name/README.txt") \
        || { echo "$name: the Dreamcast README no longer says IP.BIN is not included" >&2; exit 1; }

    say "$name (dreamcast): ELF parsed, binary descrambled and matched, checker proved to bite, config guard linked, zip verified"
}

build_and_package_nds() {
    local dir="$1"
    local name rom_rel elf actual expected mutant rc

    name="$(basename "$dir")"
    rom_rel="dist/$name/nds/$name.nds"
    # ds_rules links $(OUTPUT).elf beside the Makefile, not under build/,
    # which is where the GBA's lands too -- both come from devkitPro's
    # two-pass template and differ from libdragon's build/<name>.elf.
    elf="$dir/$name.elf"

    say "building $name for nds"
    ./toolchain/build.sh --target nds "$dir"

    # make exits 0 just as happily having linked an ELF and skipped ndstool.
    # check-nds.py parses the container: the header CRC, the LOGO CRC, the
    # banner CRC, and that the ARM9 and ARM7 binaries the header points at are
    # actually inside the file. THREE recomputed checksums, which is more than
    # any other target here has.
    python3 scripts/check-nds.py "$rom_rel"

    # The negative control, on a copy, against the load-bearing check. One
    # byte of the ROM VERSION field at 0x1E -- a field nothing reads, chosen
    # deliberately: it is inside the range the header CRC at 0x15E covers and
    # outside every other assertion, so only the checksum can catch it. A
    # mutation to a field with its own check would prove the wrong thing.
    mutant="$(mktemp -t retroforge-nds.XXXXXX)"
    cp "$rom_rel" "$mutant"
    python3 - "$mutant" <<'MUT'
import sys
p = sys.argv[1]
d = bytearray(open(p, "rb").read())
d[0x1E] ^= 0xFF
open(p, "wb").write(d)
MUT
    rc=0
    python3 scripts/check-nds.py "$mutant" >/dev/null 2>&1 || rc=$?
    rm -f "$mutant"
    [ "$rc" -ne 0 ] || {
        echo "check-nds.py ACCEPTED a ROM with a wrong header checksum." >&2
        echo "The pass above therefore proves nothing. Fix the checker." >&2
        exit 1
    }

    # The staging proof, at link time. config_check.c's assertions are all
    # compile-time, so they vanish if the file leaves the build; main.c
    # references this symbol, so its absence here means the guard is gone.
    [ -f "$elf" ] || { echo "no ELF at $elf to scan" >&2; exit 1; }
    docker run --rm --network=none -v "$PWD":/work:ro -w /work \
        "${RETROFORGE_IMAGE_GBA:-retroforge/toolchain-gba:dev}" \
        sh -c 'arm-none-eabi-nm "$1" | grep -q rf_nds_config_checked \
               || { echo "config_check.c is NOT linked into $1" >&2; exit 1; }' _ "$elf"

    ./scripts/package-sd.sh --target nds "$dir"

    expected="$(printf '%s\n' \
        "$name/$name.nds" \
        "$name/README.txt" | sort)"
    actual="$(unzip -Z1 "dist/$name-nds.zip" | grep -v '/$' | sort)"
    if [ "$actual" != "$expected" ]; then
        echo "NDS zip layout is wrong for $name." >&2
        diff <(echo "$expected") <(echo "$actual") >&2 || true
        exit 1
    fi

    # The sentence that travels with the file. A DS needs a flashcard, and
    # this README is the only thing that reaches somebody who downloaded the
    # zip and closed the page.
    grep -q 'NEEDS A FLASHCARD' \
        <(unzip -p "dist/$name-nds.zip" "$name/README.txt") \
        || { echo "$name: the NDS README no longer states the flashcard requirement" >&2; exit 1; }

    # And the GOOD news, which is this console's alone among the cartridge
    # targets and is the thing a copy edit would trim first. Every other
    # cartridge machine here ends on a dead end; a DS flashcard is cheaper
    # than the console. test/public/install.test.js asserts the same claim in
    # the web copy.
    grep -q 'EASIEST CONSOLE' \
        <(unzip -p "dist/$name-nds.zip" "$name/README.txt") \
        || { echo "$name: the NDS README no longer says its hardware is the easy case" >&2; exit 1; }

    say "$name (nds): container parsed, three CRCs recomputed, checker proved to bite, config guard linked, zip verified"
}

build_and_package_psp() {
    local dir="$1"
    local name pbp_rel elf actual expected mutant rc

    name="$(basename "$dir")"
    pbp_rel="dist/$name/psp/EBOOT.PBP"
    elf="$dir/$name.elf"

    say "building $name for psp"
    ./toolchain/build.sh --target psp "$dir"

    # build.mak only assembles an EBOOT if the Makefile asked via
    # EXTRA_TARGETS, and exits 0 either way. check-pbp.py parses the container:
    # the magic, a monotonic section table inside the file, a real PARAM.SFO
    # and a non-empty executable section.
    python3 scripts/check-pbp.py "$pbp_rel"

    # The negative control. Clobbering the magic is what a bare ELF copied
    # into place would look like, which is the failure the oracle exists for.
    mutant="$(mktemp -t retroforge-psp.XXXXXX)"
    cp "$pbp_rel" "$mutant"
    python3 - "$mutant" <<'MUT'
import sys
p = sys.argv[1]
d = bytearray(open(p, "rb").read())
d[0:4] = b"\x7fELF"
open(p, "wb").write(d)
MUT
    rc=0
    python3 scripts/check-pbp.py "$mutant" >/dev/null 2>&1 || rc=$?
    rm -f "$mutant"
    [ "$rc" -ne 0 ] || {
        echo "check-pbp.py ACCEPTED a file whose PBP magic was replaced." >&2
        echo "The pass above therefore proves nothing. Fix the checker." >&2
        exit 1
    }

    # The staging proof, as on the other two ports.
    [ -f "$elf" ] || { echo "no ELF at $elf to scan" >&2; exit 1; }
    docker run --rm --network=none -v "$PWD":/work:ro -w /work \
        "${RETROFORGE_IMAGE_PSP:-retroforge/toolchain-psp:dev}" \
        sh -c 'psp-nm "$1" | grep -q rf_psp_config_checked \
               || { echo "config_check.c is NOT linked into $1" >&2; exit 1; }' _ "$elf"

    ./scripts/package-sd.sh --target psp "$dir"

    # The FIRMWARE's path, asserted exactly. A PBP one directory too high is a
    # game the PSP's menu does not list, and the symptom -- a folder that
    # copied fine and shows nothing -- points at the console rather than here.
    expected="$(printf '%s\n' \
        "PSP/GAME/$name/EBOOT.PBP" \
        "PSP/GAME/$name/README.txt" | sort)"
    actual="$(unzip -Z1 "dist/$name-psp.zip" | grep -v '/$' | sort)"
    if [ "$actual" != "$expected" ]; then
        echo "PSP zip layout is wrong for $name." >&2
        diff <(echo "$expected") <(echo "$actual") >&2 || true
        exit 1
    fi

    grep -q 'NEEDS CUSTOM FIRMWARE' \
        <(unzip -p "dist/$name-psp.zip" "PSP/GAME/$name/README.txt") \
        || { echo "$name: the PSP README no longer states the firmware requirement" >&2; exit 1; }

    say "$name (psp): container parsed, checker proved to bite, config guard linked, zip verified"
}

# ---------------------------------------------------------------------------
# RUN WHAT CAN BE RUN, AND SAY WHICH KIND OF RUN IT WAS.
#
# This repo could not run a single thing it built until Prompt 31. Dolphin
# cannot be driven here at all -- CLAUDE.md lists six ruled-out avenues -- and
# DuckStation refuses to start against an OpenBIOS it has not allowlisted, so
# wii, gc and ps1 stop at parsing bytes.
#
# mGBA, PPSSPP and BlastEm boot their artifacts, so those three are checked by
# running them.
#
# THE NINTENDO 64 AND THE NINTENDO DS ARE TWO MORE KINDS, and the script
# calls each what it is rather than lumping them in with the three above.
#
# The DS's is a RUN gate: DeSmuME accepts the cartridge, reads our header out
# of it and executes it for ten seconds without faulting, which is more than
# the N64's load gate manages -- and it cannot say anything appeared, because
# Debian's DeSmuME is 0.9.11 and renders devkitPro's OWN example blank too.
# scripts/check-nds-boot.sh has that measurement with its control.
#
# THE NINTENDO 64 IS A FOURTH KIND and the script calls it what it is. Its
# check is a LOAD gate, not a boot gate: no headless N64 emulator here can run
# a libdragon ROM to completion, ares is ruled out because it embeds
# Nintendo's PIF ROM, and mupen64plus mis-detects libdragon's open-source boot
# code and corrupts RDRAM for the whole run. check-n64-boot.sh carries the
# citations into both source trees. It still asserts the emulator ingested our
# exact bytes and started the CPU on them, which is more than an exit code.
#
# SKIPPED LOUDLY rather than silently when an emulator image is absent: the
# images are built on demand and a developer may not have them, but a gate that
# quietly does nothing is the one failure mode worth more than the check.
# ---------------------------------------------------------------------------
# ---------------------------------------------------------------------------
# A BOOT CHECK THAT CANNOT FAIL, PROVEN AGAINST AN EMPTY FILE.
#
# Every BYTE oracle in this file already gets a mutant and a "checker proved to
# bite" line. The five EMULATOR gates got nothing -- and that is exactly how
# check-psp-boot.sh spent seven prompts unable to fail: it tested
# ppsspp-headless's exit status and nothing else, under a comment asserting
# that PPSSPP "exits non-zero when it cannot boot the file at all". Measured in
# Prompt 42, it does not: 150 KB of /dev/urandom, a zero-byte file and a
# truncated EBOOT all exit 0 and print nothing, so all three passed as booting
# PSP games.
#
# AN EMPTY FILE IS THE CONTROL BECAUSE IT NEEDS NO PER-CONSOLE KNOWLEDGE. The
# alternative is five bespoke mutations, each requiring somebody to know what
# that emulator finds unacceptable -- which is the knowledge that was missing
# in the first place. "Nothing is a ROM on any console" is a rule, and this
# encodes the rule rather than the one defect that was found.
#
# The file is named with the right extension because some of these dispatch on
# it, and it goes in a scratch directory because the gates mount the artifact's
# own directory into a container.
# ---------------------------------------------------------------------------
boot_check_bites() {
    local label="$1" script="$2" name="$3"
    local dir rc

    dir="$(mktemp -d "${TMPDIR:-/tmp}/retroforge-bite.XXXXXX")"
    : > "$dir/$name"

    rc=0
    "$script" "$dir/$name" >/dev/null 2>&1 || rc=$?
    rm -rf "$dir"

    [ "$rc" -ne 0 ] || die "$label accepted an EMPTY $name and exited 0, so it cannot
    fail. A gate that is not able to reject nothing is not able to reject
    anything -- see the note above boot_check_bites()."
    say "$label: proved to bite (an empty $name is refused)"
}

boot_checks() {
    local img

    img="${RETROFORGE_IMAGE_MGBA:-retroforge/mgba:dev}"
    if docker image inspect "$img" >/dev/null 2>&1; then
        ./scripts/check-gba-boot.sh "dist/top-down/gba/top-down.gba"
        boot_check_bites "the GBA boot check" "./scripts/check-gba-boot.sh" "empty.gba"
    else
        skip "the GBA boot check" "$img is not built (docker build -f toolchain/Dockerfile.mgba -t $img toolchain)"
    fi

    img="${RETROFORGE_IMAGE_PPSSPP:-retroforge/ppsspp:dev}"
    if docker image inspect "$img" >/dev/null 2>&1; then
        ./scripts/check-psp-boot.sh "dist/top-down/psp/EBOOT.PBP"
        boot_check_bites "the PSP boot check" "./scripts/check-psp-boot.sh" "EBOOT.PBP"
    else
        skip "the PSP boot check" "$img is not built (docker build -f toolchain/Dockerfile.ppsspp -t $img toolchain)"
    fi

    img="${RETROFORGE_IMAGE_BLASTEM:-retroforge/blastem:dev}"
    if docker image inspect "$img" >/dev/null 2>&1; then
        ./scripts/check-genesis-boot.sh "dist/top-down/genesis/top-down.gen"
        boot_check_bites "the Genesis boot check" "./scripts/check-genesis-boot.sh" "empty.gen"
    else
        skip "the Genesis boot check" "$img is not built (docker build -f toolchain/Dockerfile.blastem -t $img toolchain)"
    fi

    img="${RETROFORGE_IMAGE_MUPEN64PLUS:-retroforge/mupen64plus:dev}"
    if docker image inspect "$img" >/dev/null 2>&1; then
        ./scripts/check-n64-boot.sh "dist/top-down/n64/top-down.z64"
        boot_check_bites "the N64 load check" "./scripts/check-n64-boot.sh" "empty.z64"
    else
        skip "the N64 load check" "$img is not built (docker build -f toolchain/Dockerfile.mupen64plus -t $img toolchain)"
    fi

    img="${RETROFORGE_IMAGE_DESMUME:-retroforge/desmume:dev}"
    if docker image inspect "$img" >/dev/null 2>&1; then
        ./scripts/check-nds-boot.sh "dist/top-down/nds/top-down.nds"
        boot_check_bites "the NDS run check" "./scripts/check-nds-boot.sh" "empty.nds"
    else
        skip "the NDS run check" "$img is not built (docker build -f toolchain/Dockerfile.desmume -t $img toolchain)"
    fi

    #
    # THE DREAMCAST HAS NO EMULATOR GATE, AND THAT IS SAID HERE RATHER THAN
    # LEFT AS A GAP IN THE LIST.
    #
    # It is the third console in that position, after the Wii/GameCube and the
    # PlayStation, and unlike those two the reason is budget rather than a
    # blocker: Flycast is a large SDL/OpenGL build and lxdream -- which does
    # have `-H` for headless and `-t` for a run time -- was last released in
    # 2011. Neither has been attempted here, so nothing is claimed about
    # either. CLAUDE.md's table says `none` for this target for the same
    # reason it does for the Wii.
    #
    # What the console DOES have is the strongest byte oracle in the repo:
    # scripts/check-dreamcast.py descrambles the binary and compares it to the
    # ELF, so the two artifacts are proven to be the same program.
    #
    skip "the Dreamcast boot check" "no headless Dreamcast emulator is wired up yet -- see the note in boot_checks()"
}

toolchain_build() {
    local entry dir title name wii_sum gc_sum

    # wii-starter is Wii-only ON PURPOSE. It is not a forge template -- it is
    # the hardware reference for the Wii dev loop, with wiiload, the IR cursor
    # and the five-point on-console checklist in its README. Making it
    # dual-target would mean porting a file whose whole job is to document one
    # console's specifics.
    build_and_package "wii-starter" "Wii Starter" wii

    # THE STUDIO STARTER IS BUILT HERE WITH THE REST, and that is the point of
    # putting it in this loop rather than in a stage of its own. It is not a
    # forge template -- forge/catalog.js's STUDIO_STARTERS excludes it, so no
    # prompt can ever be matched to it -- but it IS a real console project that
    # has to keep compiling for both devkitPPC targets, and the wii-vs-gc hash
    # assertion below is exactly as load-bearing for it as for the other three.
    #
    # Omitting it would have been SILENT: nothing else in this repository
    # compiles it, so it would simply have stopped building with every host test
    # still green.
    for entry in "templates/pointer-shooter|Star Sweeper" \
                 "templates/platformer|Cavern Run" \
                 "templates/top-down|Scrap Runner" \
                 "templates/stealth-3d|Lamplight"; do
        dir="${entry%%|*}"
        title="${entry##*|}"
        name="$(basename "$dir")"

        build_and_package "$dir" "$title" wii
        wii_sum="$(shasum -a 256 <"dist/$name/boot.dol" | cut -d' ' -f1)"

        build_and_package "$dir" "$title" gc
        gc_sum="$(shasum -a 256 <"dist/$name/gc/boot.dol" | cut -d' ' -f1)"

        # THE DONE-WHEN, AND A GUARD AGAINST A SILENT FAILURE THAT REALLY
        # HAPPENS. Two targets must produce two DIFFERENT binaries. Switching
        # target in a directory that has already been built once used to relink
        # the previous console's objects and report success -- make sees
        # unchanged sources and decides there is nothing to do, so a Wii binary
        # lands in the GameCube's output path with exit 0 and no warning.
        # build.sh stamps build/ with its target to prevent it; this is what
        # would notice if that stamp ever stopped working.
        if [ "$wii_sum" = "$gc_sum" ]; then
            echo "$name: the wii and gc binaries are IDENTICAL ($wii_sum)." >&2
            echo "One console's objects were relinked for the other -- check" >&2
            echo "build.sh's build/.retroforge-target stamp." >&2
            exit 1
        fi
        say "$name: wii and gc are different binaries, as they must be"
    done

    # ---------------------------------------------------------------------
    # THE MESH CHAIN, which only the starter has and which nothing else can
    # check.
    #
    # bin2s puts each baked mesh in its own section and the linker discards
    # sections nothing references -- so a model loader that is compiled but
    # never CALLED from main() produces a .dol of the same size with the meshes
    # absent, a green build, no warning, and a game that draws no figures.
    # docs/ART.md records the same failure for textures, found the hard way.
    #
    # check-model-build.sh also re-bakes every .obj and compares bytes, because
    # the .bin is a committed build INPUT here (base_rules collects $(DATA) on
    # its first pass, so a .bin produced during the build is invisible to it)
    # and a stale one would compile perfectly as the OLD mesh.
    #
    # It builds the starter a second time, which is a minute. Worth it: it is
    # one of only two checks in the repository that prove an asset reached a
    # binary -- the other is check-art-build.sh, immediately below, and this
    # comment claimed to be the only one for as long as that one was dead.
    # ---------------------------------------------------------------------
    ./scripts/check-model-build.sh

    # ---------------------------------------------------------------------
    # THE SAME PROOF FOR A TEXTURE, AND IT HAD NEVER RUN ANYWHERE.
    #
    # check-art-build.sh existed, was documented in docs/ART.md, was discussed
    # by name in a comment in THIS FILE at line 134 -- and was called by
    # nothing. A gate that is not invoked is indistinguishable from a gate
    # that passes, so the seam it covers was uncovered for its whole life:
    #
    #     gen-art.py -> data/player.png -> bin2s -> player_png[]
    #         -> art_load_png() -> GRRLIB_LoadTexturePNG -> a .dol
    #
    # Either side of that seam is covered on the host (gen-art.py by
    # test/forge/gen-art.test.js, the power-of-two predicate by
    # test/common/test_art.c). Nothing on the host can see whether `bin2s` ran,
    # whether the generated header is named what art.h claims, or whether
    # GRRLIB_LoadTexturePNG resolves at link time -- and the alternative to
    # catching those at build time is a game that boots to a blank screen.
    #
    # It compiles a Wii game twice and costs a couple of minutes, which is the
    # same trade as the line above and the same answer.
    #
    # Found by test/scripts/every-gate-is-wired.test.js, added in the same
    # branch so that the next one cannot happen quietly.
    # ---------------------------------------------------------------------
    ./scripts/check-art-build.sh

    # ---------------------------------------------------------------------
    # THE GOLDEN GAMES -- Prompt 42's first gate.
    #
    # Eleven games' source, PINNED AT A COMMIT, rebuilt against today's
    # shared layer and toolchain and then verify.sh'd. A change under
    # toolchain/, templates/ or templates/common/ that breaks OLD game code
    # cannot land silently.
    #
    # Here rather than earlier because the images are warm by now: a golden
    # build is 2-5 seconds against a built toolchain and most of an hour
    # against a cold one. It is the same reason check-model-build.sh and
    # check-art-build.sh sit in this stage.
    #
    # NOT a copy of the templates. The gate materialises each entry with
    # `git archive <ref>`, which is why ci.yml sets fetch-depth: 0 -- a
    # shallow checkout cannot see an old commit and the script refuses rather
    # than skipping. tests/golden/manifest.json has the whole argument.
    # ---------------------------------------------------------------------
    ./scripts/check-golden.sh

    # The three non-devkitPPC consoles, each from its own tree. Only top-down
    # is ported to any of them; the other two templates need an aiming device
    # these pads do not have, or simply have not been ported yet.
    build_and_package_ps1 "templates-ps1/top-down"
    build_and_package_gba "templates-gba/top-down"
    build_and_package_psp "templates-psp/top-down"
    import_wii_starter
    import_night_courier
    github_task

    build_and_package_genesis "templates-genesis/top-down"
    build_and_package_n64 "templates-n64/top-down"
    build_and_package_nds "templates-nds/top-down"
    build_and_package_dreamcast "templates-dreamcast/top-down"

    # ---------------------------------------------------------------------
    # NINE TARGETS, NINE DIFFERENT ARTIFACTS -- the done-when, generalised.
    #
    # The wii/gc comparison above is pairwise and inside the template loop,
    # which is right for the failure it guards: those two share a build
    # directory, so a target switch can relink one console's objects for the
    # other. The other three build in their own containers from their own
    # trees, so that particular accident cannot happen to them.
    #
    # What CAN happen with nine is subtler and worth one cheap assertion: any
    # two of them coming out identical means something upstream collapsed two
    # builds into one. Counting the hashes is also what stops this being
    # vacuous -- an all-distinct test over an empty or one-element list passes,
    # so the count is asserted first.
    #
    # THE COUNT IS DERIVED FROM THE LIST rather than written twice. It was two
    # hard-coded 5s and three messages naming five, which is four places to
    # remember on a sixth console and exactly the sort of list that goes stale
    # by one. `wc -l` over the paths is the same assertion with nothing to
    # forget.
    # ---------------------------------------------------------------------
    local artifacts hashes want count distinct
    artifacts="$(printf '%s\n' \
        "dist/top-down/boot.dol" \
        "dist/top-down/gc/boot.dol" \
        "dist/top-down/ps1/top-down.bin" \
        "dist/top-down/gba/top-down.gba" \
        "dist/top-down/psp/EBOOT.PBP" \
        "dist/top-down/genesis/top-down.gen" \
        "dist/top-down/n64/top-down.z64" \
        "dist/top-down/nds/top-down.nds" \
        "dist/top-down/dreamcast/top-down.elf")"
    want="$(printf '%s\n' "$artifacts" | wc -l | tr -d ' ')"
    hashes="$(
        printf '%s\n' "$artifacts" | while read -r f; do
            [ -f "$f" ] || { echo "MISSING $f" >&2; exit 1; }
            shasum -a 256 <"$f" | cut -d' ' -f1
        done
    )" || exit 1
    count="$(printf '%s\n' "$hashes" | wc -l | tr -d ' ')"
    distinct="$(printf '%s\n' "$hashes" | sort -u | wc -l | tr -d ' ')"
    [ "$count" -eq "$want" ] \
        || { echo "hashed $count artifacts, expected $want" >&2; exit 1; }
    [ "$distinct" -eq "$want" ] || {
        echo "only $distinct of $want target artifacts are distinct -- two builds collapsed" >&2
        exit 1
    }
    say "$want targets, $want distinct artifacts"

    boot_checks
}

head1 "5/13  Sandbox, then build, package and boot: wii-starter, four templates (wii + gc), the mesh chain, top-down (ps1, gba, psp, genesis, n64, nds, dreamcast)"
if [ -n "$(docker_skip_reason)" ]; then
    skip "the sandbox check and toolchain build (stage 5)" "$(docker_skip_reason)"
else
    # FIRST IN THE DOCKER HALF, because it is the cheapest thing in it by
    # three orders of magnitude: `docker build --check` resolves fourteen
    # Dockerfiles' FROM metadata without building a layer -- 6s on the amd64
    # CI runner, ~40s on an arm64 laptop -- where building the images it is
    # linting is most of two hours. A guard belongs beside the thing it
    # asserts about and upstream of the thing it protects.
    #
    # ci.yml ALSO runs this, as its own step before the first image build,
    # and that duplication is deliberate rather than an oversight: in CI the
    # images are built by the workflow long before smoke.sh starts, so a call
    # from here could never be the fast signal. Six seconds twice is the
    # price of the gate existing in both places, and the alternative -- a
    # skip-if-already-run env var -- is a knob nobody would remember to set.
    ./scripts/check-dockerfiles.sh
    ./scripts/check-sandbox.sh
    toolchain_build
fi

# ---------------------------------------------------------------------------
# 6. FORGE ONE GAME AND ASSERT THE ZIP.
#
# The prompt's part (a). The agent binary is a VARIABLE, which is what makes
# one script work in both worlds -- forge/exec.js:151 is
# `env.FORGE_CLAUDE_CMD || 'claude'`:
#
#   default        a stub agent. Docker only, no credential, no spend. The
#                  forge -> build -> icon -> package chain is real; only the
#                  thinking is faked.
#   SMOKE_FORGE=real   the real agent. `claude` must be on PATH. This is the
#                  done-when, and it costs money.
#
# WHY NOT JUST CALL scripts/forge-smoke.sh, which already does this. Because
# it CANNOT PASS ON A LINUX RUNNER: at forge-smoke.sh:492 it asserts
# scripts/preview.sh exits 0 or 3, and with no /Applications/Dolphin.app
# preview.sh exits 1, which it treats as a failure. It is also ~5-8 minutes
# (eight container compiles, five Dolphin launches) and assumes BSD mktemp and
# shasum. So the two keep different jobs: forge-smoke.sh is the deep, local,
# macOS seam test; this is the portable gate. SMOKE_DEEP=1 chains into it.
# ---------------------------------------------------------------------------

forge_one_game() {
    local agent

    # Clear any leftover from a previous run BEFORE making this run's tempdir,
    # since smoke_cleanup removes SMOKE_WORK too.
    smoke_cleanup
    SMOKE_WORK="$(mktemp -d "${TMPDIR:-/tmp}/retroforge-smoke.XXXXXX")"

    if [ "${SMOKE_FORGE:-stub}" = "real" ]; then
        command -v claude >/dev/null 2>&1 \
            || die "SMOKE_FORGE=real needs \`claude\` on PATH (see forge/cli.js)"
        say "forging for REAL -- this spends money (FORGE_MAX_USD=${FORGE_MAX_USD:-5})"
        agent=""
    else
        # The stub is handed the same argv the real agent gets and runs in the
        # game directory, so forge/exec.js is exercised for real.
        agent="$SMOKE_WORK/claude"
        cat >"$agent" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail

# One edit, so the game differs from the template -- forge refuses to package
# a byte-identical copy.
printf '\n/* smoke.sh was here */\n' >>source/main.c

# forge requires a player-facing paragraph and will fail the run without one.
cat >description.md <<'DESC'
Two sharks guard a narrow pool and the ball between them never slows down.
Keep the rally alive, slip the ball past the far shark, and hold your nerve as
the water speeds up stage after stage.
DESC

# The shape `claude -p --output-format json` emits. Only the fields forge
# reads are here.
printf '{"type":"result","subtype":"success","is_error":false,'
printf '"result":"made the smoke edit","total_cost_usd":0,"num_turns":1,'
printf '"session_id":"smoke","permission_denials":[]}\n'
STUB
        chmod +x "$agent"
        say "forging with a stub agent -- no credential, no spend"
    fi

    # --force so a leftover directory cannot fail the run; --headless because
    # the SDK path additionally needs `npm install`, which CI does not do.
    #
    # THE TARGET IS AN ARGUMENT, AND THAT IS THE POINT OF THIS STAGE NOW.
    #
    # Until Prompt 30 this stage always forged at the DEFAULT target, and the
    # second console's forge->package seam was therefore untested by anything:
    # stage 5 calls package-sd.sh directly with --target, and every unit test's
    # runPackage is a stub that ignores its arguments. The gap was real --
    # forge/cli.js's runPackage dropped the target, so package-sd.sh looked for
    # dist/<slug>/boot.dol while the build had written dist/<slug>/gc/boot.dol,
    # and every non-default forge died at packaging.
    local target="$1" expect_root="$2"

    local forge_out
    if [ -n "$agent" ]; then
        forge_out="$(FORGE_CLAUDE_CMD="$agent" \
            node forge/cli.js "$SMOKE_PROMPT" --target "$target" --force --headless)"
    else
        forge_out="$(node forge/cli.js "$SMOKE_PROMPT" --target "$target" --force --headless)"
    fi
    printf '%s\n' "$forge_out"

    #
    # THE ZIP COMES FROM FORGE, NOT FROM A SUFFIX ASSUMED HERE -- the same
    # correction stage 5 needed, in the stage that was missed when stage 5 got
    # it. Worth recording as a pair, because fixing one and not the other is
    # the actual mistake.
    #
    # This asserted `dist/$SMOKE_SLUG-sd.zip` for every target. Prompt 46 gave
    # the GameCube its own `-gc.zip`, so the gc arm died with
    #
    #     no dist/smoke-test-one-game-and-a-zip-sd.zip
    #         -- the forge produced no package for gc
    #
    # while forge had just printed `dist/smoke-test-one-game-and-a-zip-gc.zip`
    # on the line above. The package existed and was correct; only the name
    # this gate expected was stale.
    #
    # forge's last line is the absolute path of what it packaged, so that is
    # what gets asserted. There are three copies of the console-to-suffix
    # mapping in this repo already and a gate must not become the fourth --
    # least of all a gate whose job includes catching those three drifting.
    local zip
    zip="$(printf '%s\n' "$forge_out" \
        | sed -n 's#^.*/\(dist/[^/]*\.zip\)$#\1#p' | tail -1)"
    [ -n "$zip" ] \
        || die "forge named no zip for $target -- its final line changed shape"
    [ -f "$zip" ] || die "no $zip -- the forge produced no package for $target"

    # Where the build puts the binary differs per console; see toolchain/build.sh.
    local boot_rel="dist/$SMOKE_SLUG/boot.dol"
    [ "$target" = wii ] || boot_rel="dist/$SMOKE_SLUG/$target/boot.dol"

    python3 scripts/check-dol.py \
        "games/$SMOKE_SLUG/$SMOKE_SLUG.dol" "$boot_rel"

    # And so does what belongs in the package: meta.xml and the icon are
    # Homebrew Channel artefacts, so only the Wii carries them.
    local actual expected
    actual="$(unzip -Z1 "$zip" | grep -v '/$' | sort)"
    if [ "$target" = wii ]; then
        expected="$(printf '%s\n' \
            "apps/$SMOKE_SLUG/boot.dol" \
            "apps/$SMOKE_SLUG/icon.png" \
            "apps/$SMOKE_SLUG/meta.xml" | sort)"
    else
        expected="$(printf '%s\n' \
            "$expect_root/boot.dol" \
            "$expect_root/README.txt" | sort)"
    fi
    [ "$actual" = "$expected" ] || {
        echo "package layout is wrong for the forged game ($target)." >&2
        diff <(echo "$expected") <(echo "$actual") >&2 || true
        exit 1
    }

    say "forged $SMOKE_SLUG for $target and verified $(wc -c <"$zip" | tr -d ' ') bytes"
}

head1 "6/13  Forge a game for the two devkitPPC consoles and assert its package"
if [ "${SMOKE_FORGE:-stub}" = "skip" ]; then
    skip "the forge stage (stage 6)" "SMOKE_FORGE=skip was set"
elif [ -n "$(docker_skip_reason)" ]; then
    skip "the forge stage (stage 6)" "$(docker_skip_reason)"
else
    # Both, and the second is the one that was broken: a default-target forge
    # exercises none of the per-console packaging. The runs are sequential and
    # share a slug, so each is asserted before the next overwrites the zip.
    # TWO CONSOLES, NOT NINE, AND THE BANNER NOW SAYS SO. It read "Forge a
    # game for each console" while forging these two, which is the over-claim
    # Prompt 46 found the expensive version of: six of nine consoles could not
    # be forged at all and nothing noticed, because every gate that touched
    # them built a TEMPLATE. A banner claiming nine while exercising two is how
    # that goes unnoticed for another forty prompts.
    forge_one_game wii "apps/$SMOKE_SLUG"
    forge_one_game gc "$SMOKE_SLUG"
fi

# ---------------------------------------------------------------------------
# 7. THE LOCAL SCAFFOLD -- the half of `forge new --local` that needs no agent.
#
#    Prompt 44's third compute mode runs the AI on the USER'S machine, so the
#    end-to-end path cannot be a gate: it needs a signed-in Claude Code or
#    Codex CLI, and it spends somebody's subscription. What CAN be gated is
#    everything on this side of that: the server assembles a scaffold, the
#    client writes it out, and the result compiles.
#
#    THAT IS THE PART THAT BREAKS QUIETLY. The game only compiles beside the
#    shared engine, and the engine is a SIBLING of the game -- so a scaffold
#    missing it, or a layout one directory out, fails as the Makefile's own
#    "Cannot find templates/common", which reads as a broken GAME. This stage
#    builds the untouched scaffold and asserts an artefact came out.
#
#    No agent, no key, no network: scaffoldForLocal is called directly and
#    `forge import` compiles the result.
# ---------------------------------------------------------------------------

head1 "7/13  The --local scaffold compiles untouched"
if [ "${SMOKE_LOCAL:-1}" = "0" ]; then
    skip "the local-scaffold stage (stage 7)" "SMOKE_LOCAL=0 was set"
elif [ -n "$(docker_skip_reason)" ]; then
    skip "the local-scaffold stage (stage 7)" "$(docker_skip_reason)"
else
    local_dir="$(mktemp -d)"
    node --input-type=module <<NODE
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { scaffoldForLocal } from './server/local.js';
import { prepareFromTemplate } from './forge/prepare.js';

const out = scaffoldForLocal({
    prompt: 'a smoke test diver',
    repoRoot: process.cwd(),
    target: 'wii',
    prepare: prepareFromTemplate,
    deps: {
        readFile: (at) => readFileSync(at, 'utf8'),
        gitStatusPaths: () => [],
        now: () => new Date(),
    },
});

/* Exactly what cli/local.js does with the payload. */
for (const file of out.files) {
    const at = join('$local_dir', ...file.path.split('/'));
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, Buffer.from(file.base64, 'base64'));
}
writeFileSync(join('$local_dir', 'PROJECT'), out.project);
console.log(\`scaffold: \${out.files.length} files, project \${out.project}\`);
NODE
    local_project="$(cat "$local_dir/PROJECT")"
    rm -f "$local_dir/PROJECT"
    say "the server produced a scaffold for $local_project"

    # The engine must be a SIBLING of the game, which is what makes the upload
    # buildable at all. Asserted before the build, so a missing one is named
    # rather than arriving as a compiler error.
    [ -d "$local_dir/common" ] \
        || die "the scaffold has no common/ beside the game -- it cannot compile"
    [ -f "$local_dir/$local_project/Makefile" ] \
        || die "the scaffold has no Makefile"
    say "the shared engine is beside the game, where the Makefile looks"

    node forge/cli.js import "$local_dir/$local_project" --target wii \
        || die "the untouched --local scaffold did not compile"
    say "the untouched scaffold compiles through forge import"
    rm -rf "$local_dir"
fi

# ---------------------------------------------------------------------------
# 8. THE DEEP SEAM TEST, opt-in and macOS-only. See the note on stage 6.
# ---------------------------------------------------------------------------

head1 "8/13  Deep seam test (opt-in)"
if [ "${SMOKE_DEEP:-0}" = "1" ]; then
    ./scripts/forge-smoke.sh
else
    skip "scripts/forge-smoke.sh (stage 8)" \
         "set SMOKE_DEEP=1 to run it -- macOS only, it asserts the Dolphin preview contract"
fi

# ---------------------------------------------------------------------------
# 8. THE COLLECTOR DISC, opt-in.
#
# Opt-in because it is the one stage that reaches the network for something
# other than a Docker layer: make-disc.sh fetches HackMii's open-source
# apploader template on first run. CI stays hermetic unless asked.
#
# This stage carries its own negative control, because the thing it checks is
# a gate that has already been wrong once. check-iso.py originally PASSED an
# image that `wit copy --trunc` had cut 448 KB short mid-partition -- a
# flawless header over unreadable data -- and only caught it after the
# partition-data-end check was added. So the stage proves the check still
# bites before believing that it passed.
# ---------------------------------------------------------------------------
# 9. THE DEPLOYMENT, opt-in.
#
# WHY THIS CANNOT JUST RUN. Prompt 28's done-when is "docker compose up on a
# fresh VM serves the site over HTTPS", and three things about that are not
# available to a laptop or a CI runner:
#
#   - the compose file bind-mounts /srv/retroforge on BOTH sides, because a
#     forge run asks the daemon to mount a path this container computed. On
#     macOS Docker Desktop does not share /srv with its VM at all.
#   - a real certificate needs a real domain with a real A record, and Let's
#     Encrypt rate-limits anybody who pretends otherwise.
#   - it builds a ~1.1 GB image and pulls Caddy.
#
# So what runs here is everything that CAN be checked without a VM: both
# files parse, and the Caddyfile parses against a real Caddy rather than only
# looking plausible. `caddy validate` is not a formality -- a config can
# validate and still drop query strings, which is why DEPLOY.md records the
# proxy behaviour that was measured end to end rather than inferred.
deploy_config() {
    docker compose config >/dev/null 2>&1 && die "compose config should need .env values"

    RETROFORGE_DOMAIN=smoke.invalid \
    GITHUB_CLIENT_ID=smoke GITHUB_CLIENT_SECRET=smoke \
    SESSION_SECRET=0000000000000000000000000000000000000000 \
    RETROFORGE_ADMINS=github:0 \
        docker compose config >"$SMOKE_WORK/compose.out" 2>&1 \
        || { cat "$SMOKE_WORK/compose.out" >&2; die "docker compose config failed"; }

    # Path identity is the whole design, so it is asserted rather than
    # assumed: the same string on both sides of the server's bind mount.
    grep -q "source: /srv/retroforge$" "$SMOKE_WORK/compose.out" \
        || die "compose lost the /srv/retroforge host path"
    grep -q "target: /srv/retroforge$" "$SMOKE_WORK/compose.out" \
        || die "compose lost the /srv/retroforge container path"
    # And the anonymous volume that keeps that mount from shadowing the
    # image's node_modules -- without it the server dies at startup with
    # "Cannot find package 'express'".
    grep -q "/srv/retroforge/node_modules" "$SMOKE_WORK/compose.out" \
        || die "compose lost the node_modules volume; the bind mount will shadow it"
    say "docker-compose.yml parses, and the paths are identical on both sides"

    docker run --rm -e RETROFORGE_DOMAIN=smoke.invalid \
        -v "$REPO_ROOT/Caddyfile":/etc/caddy/Caddyfile:ro \
        caddy:2-alpine caddy validate --config /etc/caddy/Caddyfile \
        >"$SMOKE_WORK/caddy.out" 2>&1 \
        || { tail -5 "$SMOKE_WORK/caddy.out" >&2; die "Caddyfile is not valid"; }
    say "Caddyfile is valid against a real Caddy"

    say "PASS -- the deployment config parses. The done-when needs a real VM."
}

head1 "9/13  Deployment config (opt-in)"
if [ "${SMOKE_DEPLOY:-0}" != "1" ]; then
    skip "the deployment config check (stage 9)" \
         "set SMOKE_DEPLOY=1 to run it -- it needs docker and pulls caddy:2-alpine"
elif [ -n "$(docker_skip_reason)" ]; then
    skip "the deployment config check (stage 9)" "$(docker_skip_reason)"
else
    deploy_config
fi

# ---------------------------------------------------------------------------

disc_build() {
    local bad cut out
    say "pressing a disc for wii-starter"
    ./scripts/make-disc.sh wii-starter
    python3 scripts/check-iso.py dist/wii-starter-disc.iso

    # The cut is COMPUTED from the image, not chosen. The window in which the
    # data-end check is the thing that fires is only about 2 MB wide on a
    # 320 MiB image -- above it the image is simply valid, and far below it the
    # partition START is already past EOF and a different check answers. Three
    # plausible fixed sizes were tried first: 4 MiB fired the wrong check, and
    # 80%, 90% and 95% all PASSED, because the real data ends barely a
    # megabyte past where the partition begins. So read the declared end of
    # data and cut one byte short of it.
    bad="build/disc/wii-starter-truncated.iso"
    mkdir -p build/disc
    cut="$(python3 - dist/wii-starter-disc.iso <<'PY'
import struct, sys
d = open(sys.argv[1], "rb").read()
u32 = lambda o: struct.unpack_from(">I", d, o)[0]
part = u32((u32(0x40004) << 2)) << 2
print(part + (u32(part + 0x2B8) << 2) + (u32(part + 0x2BC) << 2) - 1)
PY
)"
    head -c "$cut" dist/wii-starter-disc.iso >"$bad"

    # The MESSAGE is asserted, not just the exit status: "it failed" would be
    # satisfied by failing for any of the eight other reasons this checker has.
    out="$(python3 scripts/check-iso.py "$bad" 2>&1 || true)"
    rm -f "$bad"
    case "$out" in
        *"the image is truncated"*)
            say "check-iso.py rejects a truncated image for the right reason" ;;
        *)
            echo "$out" >&2
            die "check-iso.py did not catch a truncated image -- the disc gate cannot fail" ;;
    esac
}

head1 "10/13  Collector disc (opt-in)"
if [ "${SMOKE_DISC:-0}" != "1" ]; then
    skip "the disc build (stage 10)" \
         "set SMOKE_DISC=1 to run it -- it downloads a disc template on first run"
elif [ -n "$(docker_skip_reason)" ]; then
    skip "the disc build (stage 10)" "$(docker_skip_reason)"
else
    disc_build
fi

# ---------------------------------------------------------------------------
# Stage 10: the Studio workspace answers from the clone already on disk.
#
# NEEDS NO CREDENTIAL, NO DOCKER AND NO NETWORK, which is the point: every
# other Studio gate is either express-gated (and so skipped in CI, which has no
# `npm install`) or blocked on the GitHub connection in
# docs/followups/001. This one exercises the parsing the page depends on
# against the REAL templates/stealth-3d/PLAN.md -- the plan `forge studio`
# actually resumes -- so a change that breaks the milestone panel fails here
# rather than on somebody's screen.
# ---------------------------------------------------------------------------

studio_workspace() {
    say "stage 11: the Studio workspace reads the real plan"

    # The parse the page renders, through the module the page imports. Two
    # numbers rather than one: a parser returning nothing would satisfy "no
    # milestone is wrongly done".
    node -e '
      Promise.all([
        import("./forge/plan.js"),
        import("./public/studio-plan.js"),
        import("./public/studio-matrix.js"),
        import("./public/install.js"),
        import("./forge/toolchain-detect.js"),
        import("node:fs"),
      ]).then(([plan, view, matrix, install, detect, fs]) => {
        const parsed = plan.parsePlan(
          fs.readFileSync("templates/stealth-3d/PLAN.md", "utf8"));
        const v = view.planView(parsed, { warnings: plan.planWarnings(parsed) });

        if (v.rows.length < 3) {
          throw new Error(`expected milestones, got ${v.rows.length}`);
        }
        if (v.progress.total !== v.rows.length) {
          throw new Error("the progress total disagrees with the rows");
        }
        if (v.rows.filter((r) => r.expanded).length !== 1) {
          throw new Error("exactly one milestone must open");
        }
        // The acceptance must not appear twice -- forge/plan.js`s body
        // includes it, and rendering both duplicated it on screen.
        for (const row of v.rows) {
          if (row.acceptance && row.prose.includes(row.acceptance.slice(0, 40))) {
            throw new Error(`${row.id}: the acceptance is repeated in the prose`);
          }
        }

        // Nine rows, and a console nobody built must not read as failed.
        const rows = matrix.matrixRows([], { targets: install.TARGETS });
        if (rows.length !== install.TARGETS.length) {
          throw new Error("the matrix lost a console");
        }
        if (rows.some((r) => r.chip.includes("failed"))) {
          throw new Error("an unbuilt console is painted as failed");
        }

        // The two TARGETS lists are spelled independently; this is the only
        // thing holding them together.
        const a = JSON.stringify([...install.TARGETS]);
        const b = JSON.stringify([...detect.TARGETS]);
        if (a !== b) {
          throw new Error(`TARGETS disagree:\n  install: ${a}\n  detect:  ${b}`);
        }

        process.stdout.write(
          `plan ok: ${v.progress.label}; matrix ${rows.length} consoles\n`);
      }).catch((error) => {
        process.stderr.write(`${error.message}\n`);
        process.exit(1);
      });
    ' || die "stage 11: the Studio workspace could not read the real plan"

    say "stage 11 ok"
}

head1 "11/13  The Studio workspace reads the real plan"
studio_workspace

# ---------------------------------------------------------------------------
# Stage 11: Prompt 47's done-when, through the real toolchain.
#
# The sequence test/server/done-when-ide.test.js runs with the spawn injected,
# run here for real: pull the source the way the website and `forge open` both
# emit it, compile it OUTSIDE the repository, break it the way a person would,
# compile again, parse what the compiler actually said with the module the
# Problems panel uses, fix it, and compile once more.
#
# WHAT ONLY THIS STAGE CAN PROVE is that the EXPORTED LAYOUT COMPILES. Every
# other gate sees the tree in its checkout, where `../../templates/common`
# resolves; this one extracts it to a scratch directory where it does not, and
# where `toolchain/build.sh` takes its single-mount `/game` path. That is the
# arrangement a download and a `forge open` really produce, and the one a
# sibling-`common/` layout fails -- silently, because it works in a checkout.
#
# It also exercises the `/game/` prefix in the parser against output nobody
# wrote by hand. The unit test has a transcript; this produces one.
#
# Needs docker. Skipped without it, loudly.
# ---------------------------------------------------------------------------

done_when_ide() {
    docker_why="$(docker_skip_reason)"
    if [ -n "$docker_why" ]; then
        skip "the IDE done-when (stage 12)" "$docker_why"
        return
    fi

    say "stage 11: the exported source compiles, breaks and recovers"

    # A C game to export. This used to be the committed
    # games/pong-but-the-paddles-are-sharks, and the stage SKIPPED when it was
    # absent -- which on the required gate is a silent pass. That game left the
    # repository, so the stage now makes its own: a forged game is a copy of
    # templates/top-down, so a copy of templates/top-down is the same tree.
    # It is removed again on return, whatever happens.
    local slug="smoke-ide-done-when-$$"
    local game="games/$slug"
    rm -rf "$game"
    cp -R templates/top-down "$game"
    rm -rf "$game/build" "$game/icon.png" "$game"/*.dol "$game"/*.elf

    local out
    out="$(mktemp -d "${TMPDIR:-/tmp}/retroforge-donewhen.XXXXXX")"
    # shellcheck disable=SC2064
    trap "rm -rf '$out' '$game'" RETURN

    # 1. The export, through the SAME function the route and the CLI use.
    node -e '
      Promise.all([import("./server/source.js"), import("node:fs"), import("node:path")])
        .then(([src, fs, path]) => {
          const files = src.collectSource({
            repoRoot: process.cwd(),
            slug: process.argv[2],
          });
          if (files.length < 20) {
            throw new Error(`expected a whole tree, got ${files.length} files`);
          }
          if (!files.some((f) => f.shared)) {
            throw new Error("the export carries no shared engine");
          }
          for (const file of files) {
            const at = path.join(process.argv[1], file.path);
            fs.mkdirSync(path.dirname(at), { recursive: true });
            fs.copyFileSync(file.at, at);
          }
          process.stdout.write(`${files.length}\n`);
        }).catch((e) => { console.error(e.message); process.exit(1); });
    ' "$out" "$slug" > "$out/.count" \
        || die "stage 11: the source export failed"
    say "stage 11: exported $(cat "$out/.count") files to a scratch directory"

    # 2. It compiles out there, with nothing around it.
    ./toolchain/build.sh "$out" > "$out/.build1.log" 2>&1 \
        || { tail -30 "$out/.build1.log"; die "stage 11: the exported tree does not compile"; }
    say "stage 11: the exported tree compiles outside the repository"

    # 3. Break it the way a person would, and compile again.
    node -e '
      Promise.all([import("node:fs")]).then(([fs]) => {
        const at = `${process.argv[1]}/source/main.c`;
        const text = fs.readFileSync(at, "utf8");
        const lines = text.split("\n");
        const i = lines.findIndex((l) => /^static .*;$/.test(l.trim()));
        if (i === -1) { throw new Error("no declaration to break"); }
        lines[i] = lines[i].replace(/;$/, "");
        fs.writeFileSync(at, lines.join("\n"));
        process.stdout.write(`${i + 1}\n`);
      }).catch((e) => { console.error(e.message); process.exit(1); });
    ' "$out" > "$out/.broke" \
        || die "stage 11: could not introduce the syntax error"
    say "stage 11: removed a semicolon at line $(cat "$out/.broke")"

    ./toolchain/build.sh "$out" > "$out/.build2.log" 2>&1 && {
        die "stage 11: the broken tree compiled, so the error was not real"
    }

    # 4. The Problems panel's own parser, over the output just produced.
    node -e '
      Promise.all([import("./public/problems.js"), import("./server/source.js"),
                   import("node:fs")])
        .then(([pb, src, fs]) => {
          const log = fs.readFileSync(`${process.argv[1]}/.build2.log`, "utf8");
          const { problems, errors, first } = pb.parseProblems(log);
          if (errors === 0) {
            throw new Error("the compiler failed and the parser found no errors");
          }
          if (!first) { throw new Error("no first error to start at"); }
          // THE /game/ PREFIX IS GONE: an out-of-repo build is the single-mount
          // case, and a path nothing in the tree matches is a dead row.
          if (first.file.startsWith("/")) {
            throw new Error(`the container prefix survived: ${first.file}`);
          }
          // AND IT RESOLVES BACK ONTO THE REAL LISTING, which is what makes the
          // row clickable rather than decorative.
          const paths = src.collectSource({
            repoRoot: process.cwd(),
            slug: process.argv[2],
          }).map((f) => f.path);
          const at = pb.locate(first.file, paths);
          if (at === null) {
            throw new Error(`${first.file} resolves to nothing in the tree`);
          }
          process.stdout.write(`${errors} error(s); start at ${at}:${first.line}\n`);
        }).catch((e) => { console.error(e.message); process.exit(1); });
    ' "$out" "$slug" \
        || die "stage 11: the Problems parser did not read the real build output"

    # 5. Fix it, and compile once more.
    node -e '
      import("node:fs").then((fs) => {
        const at = `${process.argv[1]}/source/main.c`;
        const line = Number(fs.readFileSync(`${process.argv[1]}/.broke`, "utf8").trim());
        const lines = fs.readFileSync(at, "utf8").split("\n");
        lines[line - 1] = `${lines[line - 1]};`;
        fs.writeFileSync(at, lines.join("\n"));
      }).catch((e) => { console.error(e.message); process.exit(1); });
    ' "$out" || die "stage 11: could not repair the syntax error"

    ./toolchain/build.sh "$out" > "$out/.build3.log" 2>&1 \
        || { tail -30 "$out/.build3.log"; die "stage 11: the repaired tree does not compile"; }

    say "stage 12 ok -- exported, compiled, broke, parsed, fixed, compiled"
}

head1 "12/13  The IDE done-when: export, compile, break, recover"
done_when_ide

# ---------------------------------------------------------------------------

# THE INSTALLERS (Prompt 45). Two halves, and the split is deliberate.
#
# The copy checks NEVER SKIP. They need no media, no Docker and no network,
# and they are the ones that would otherwise have no gate at all: a sentence
# on screen about where files land has a completely separate source from the
# code that puts them there, so typecheck, lint and every unit test stay green
# while the page names a folder the archive does not contain.
#
# The round trip is opt-in, because it attaches a disk image and is macOS-only.
installer_evidence() {
    local note_js="public/install.js"
    local n

    # Every console must carry the three install-to-card fields. Counted
    # rather than sampled: nine targets, nine of each.
    for field in toCard medium cardLayout; do
        n="$(grep -c "^        ${field}:" "$note_js" || true)"
        [ "$n" -eq 9 ] \
            || die "install.js has ${n} ${field} entries, expected 9 (one per console)"
    done
    say "install copy: nine consoles carry toCard, medium and cardLayout"

    # The two disc targets must NOT offer a card install, and the sentence
    # that says why has to be there -- the button simply being absent is
    # otherwise indistinguishable from a bug.
    n="$(grep -c 'not files for a card' "$note_js" || true)"
    [ "$n" -eq 2 ] \
        || die "install.js has ${n} 'not files for a card' notes, expected 2 (ps1, dreamcast)"
    say "install copy: the two disc targets say why there is no card step"

    # The one sentence, byte-identical in both copies. public/ and cli/ cannot
    # import each other, so this is the only thing keeping them one sentence.
    local web cli
    web="$(grep -o "'insert it and turn the console on\.'" public/last-word.js || true)"
    cli="$(grep -o "'insert it and turn the console on\.'" cli/last-word.js || true)"
    [ -n "$web" ] || die "public/last-word.js does not hold the install sentence"
    [ "$web" = "$cli" ] \
        || die "the install sentence differs between public/ and cli/last-word.js"
    say "install copy: the last sentence is identical in both copies"

    # And the Dreamcast image builder REFUSES a game it cannot boot. A
    # behavioural check, and cheap: no Docker, no toolchain, no network.
    local probe
    probe="$(mktemp -d -t retroforge-dcprobe.XXXXXX)"
    mkdir -p "$probe/game"
    echo "not a binary" > "$probe/game/README.txt"
    if python3 scripts/make-dreamcast-iso.py "$probe/game" \
        -o "$probe/out.iso" >/dev/null 2>&1; then
        rm -rf "$probe"
        die "make-dreamcast-iso.py built an image for a game with no 1ST_READ.BIN"
    fi
    [ ! -f "$probe/out.iso" ] \
        || { rm -rf "$probe"; die "make-dreamcast-iso.py wrote an image while refusing"; }
    rm -rf "$probe"
    say "disc image: a game with no 1ST_READ.BIN is refused, and nothing is written"
}

# The real round trip: a FAT32 volume, a real install, a real eject, and a
# Dreamcast image the OPERATING SYSTEM mounts. Everything here needs macOS's
# hdiutil, which is why it is opt-in rather than conditional -- a stage that
# silently does nothing on Linux is a stage nobody notices has stopped.
installer_round_trip() {
    # A temp file, not $BUILD_DIR: THAT VARIABLE DOES NOT EXIST IN THIS
    # SCRIPT. The first version of this function used it, and under the
    # `set -euo pipefail` at the top that is an unbound variable -- in the
    # OPT-IN path, so it would have sat here broken until whoever first ran
    # SMOKE_INSTALL=1 hit it.
    local log
    log="$(mktemp -t retroforge-installers.XXXXXX)"

    say "running the installer round trip through node --test"
    # NOT PIPED, and not `&&`-chained onto a grep over the output: the exit
    # code that matters is node's, and a pipeline reports the LAST command's.
    if ! node --test test/cli/install-fat32.test.js \
            test/scripts/dreamcast-iso.test.js > "$log" 2>&1; then
        sed -n '1,80p' "$log" >&2
        rm -f "$log"
        die "the installer round trip failed -- see the output above"
    fi

    # AND READ THE SKIPPED COUNT. Both of those files skip themselves off
    # macOS, and a stage reporting PASSED over a skipped done-when is a
    # failure this project has already been bitten by. The stage has already
    # established it is on macOS, so here a skip means something is wrong.
    if grep -q 'SKIP' "$log"; then
        grep 'SKIP' "$log" >&2
        rm -f "$log"
        die "the installer round trip SKIPPED a test, on a machine that can run it"
    fi
    grep -E '^. (tests|pass|fail|skipped)' "$log" | sed 's/^/  /'
    rm -f "$log"
    say "installer round trip: a FAT32 card written and ejected, a disc image mounted"
}

head1 "13/13  Installers: copy always, round trip (opt-in)"
installer_evidence
if [ "${SMOKE_INSTALL:-0}" != "1" ]; then
    skip "the installer round trip (stage 13)" \
         "set SMOKE_INSTALL=1 to run it -- it attaches a FAT32 disk image, macOS only"
elif [ "$(uname -s)" != "Darwin" ]; then
    skip "the installer round trip (stage 13)" \
         "it needs macOS hdiutil to attach a disk image; this is $(uname -s)"
else
    installer_round_trip
fi

# ---------------------------------------------------------------------------

echo
if [ "${#skipped[@]}" -gt 0 ]; then
    say "PASSED, with ${#skipped[@]} stage(s) skipped:"
    for entry in "${skipped[@]}"; do echo "  - $entry"; done
    say "every gate that can block a merge ran. Stages 1-4 never skip."
else
    say "PASSED -- every stage ran"
fi

# Explicit, so the script's status is never whatever the last statement or the
# EXIT trap happened to leave behind.
exit 0
