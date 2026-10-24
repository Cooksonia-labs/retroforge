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
#     SMOKE_DEEP=1       also run scripts/forge-smoke.sh, which is macOS-only
#                        (it asserts the Dolphin preview contract)
#     FORGE_MAX_USD      spend ceiling, only meaningful with SMOKE_FORGE=real
#
# Needs: git, node 20+, python3, docker, zip, unzip. The forge stage is the
# only one that needs Docker; everything before it runs anywhere.
#
set -euo pipefail

readonly SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"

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

head1 "1/7  TypeScript ban"
ts_ban
