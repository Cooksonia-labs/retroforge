#!/usr/bin/env bash
#
# check-doc-references.sh
#
# Every file, line and function the template docs name must actually exist.
#
# templates/README.md and templates/CUSTOMIZING.md are read by Prompt 17's
# forge agent to pick a template and reskin it, so a stale path or a renamed
# function there becomes a wrong generated game later. Documentation rots
# silently -- nothing else in this repo would notice.
#
# Checks three kinds of claim:
#
#   templates/foo/source/bar.c      the path exists
#   test/foo/test_bar.c:123         the file exists AND has at least 123 lines
#   some_function()                 appears as a definition in templates/ or test/
#
#   ./scripts/check-doc-references.sh
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPT_DIR
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"
readonly REPO_ROOT

cd "$REPO_ROOT"

# Every template tree's pair, not just the devkitPPC one.
#
# This was `templates/README.md templates/CUSTOMIZING.md`, so the sibling
# trees' documents -- which are the ones most likely to drift, because each was
# written once for a console nobody revisits weekly -- had no path or symbol
# verification at all. A catalog that cites a file which has moved is worse
# than no catalog: forge/prepare.js feeds CUSTOMIZING.md to the agent, so a
# wrong path there is a wrong instruction given to something that will act on
# it.
#
# WIDENED AGAIN IN PROMPT 34, to a template's OWN README. templates/stealth-3d
# carries one -- the starter needs a page of its own, because it is not in the
# catalog and so has nowhere else to be described -- and it cites a dozen paths
# and several function names. Under the old glob none of them were checked.
#
# Only that one file matches the new pattern today. The point of adding it now
# rather than when a second appears is that the next person to write a
# per-template README gets the verification for free instead of discovering it
# was never there.
#
# AND docs/followups/, which is the folder CLAUDE.md now routes every
# blocked-on-Linden item into. Those docs tell a person exactly what to run --
# a build command, a capture path, a `forge` invocation -- so a path that has
# moved is not a stale document, it is an instruction that fails in somebody's
# hands while he is holding a console. Scoped to that folder rather than all of
# docs/: the older documents there have never been gated and widening to them
# is its own piece of work, not a side effect of this one.
#
# AND docs/COMPUTE.md, added by Prompt 44 -- named explicitly rather than by
# widening to docs/*.md, which would pull in the ungated older files and make
# that prompt's change look like their bug.
#
# WHAT THAT ACTUALLY BUYS, STATED HONESTLY, because the count below did not
# move when it was added and the reason is worth knowing. The extractor further
# down matches four prefixes -- templates*, test, scripts, docs -- and
# COMPUTE.md cites `forge/`, `server/`, `games/` and `state/` paths, none of
# which it sees. So the file is in the list, its `foo()` and `file.c:NNN`
# references ARE checked, and its MODULE paths are not. It is here so that the
# day it cites one of the four, the check is already on.
#
# WIDENING THE PREFIXES IS ITS OWN PIECE OF WORK, and it was measured before
# being left alone: adding forge|server|cli|public|toolchain|games|state takes
# the tally from 90 paths to 115 and reports SIX dead, of which at least four
# are false:
#
#   retroforge/toolchain-gba   a DOCKER IMAGE NAME -- the pattern matches
#                              `forge/toolchain-gba` out of the middle of it
#   state/sessions/            a runtime directory, gitignored, correctly cited
#   state/connections/         the same
#
# So the widening needs an exclusion for image names and a notion of
# runtime-only paths before it would be an improvement rather than four new
# false alarms. Recorded here so the next person does not re-derive it.
#
# AND A NOTE ON READING THIS GATE'S OUTPUT: the counts did not move when
# COMPUTE.md was first added, which is how the gap above was found at all. A
# tally that stays the same is how you learn a new file is not being scanned --
# the pass said nothing about it either way.
DOCS="$(ls templates*/README.md templates*/CUSTOMIZING.md \
            templates*/*/README.md \
            docs/COMPUTE.md \
            docs/followups/*.md 2>/dev/null | tr '\n' ' ')"
readonly DOCS

status=0
paths=0
lines=0
funcs=0

for doc in $DOCS; do
    if [ ! -f "$doc" ]; then
        echo "missing document: $doc" >&2
        exit 1
    fi
done

# --- 1. file:line references -------------------------------------------------
#
# Both forms are accepted. The docs mostly cite a bare "test_target.c:330",
# which is unambiguous inside a per-template section and far easier to read in
# a table than the full path -- so a bare name is resolved by searching, and
# an AMBIGUOUS one is an error, because three templates now have test
# directories and "test_run.c" alone would no longer identify a file.
while read -r ref; do
    [ -n "$ref" ] || continue
    name="${ref%%:*}"
    line="${ref##*:}"
    lines=$((lines + 1))

    if [ -f "$name" ]; then
        file="$name"
    else
        matches=$(find templates* test scripts -name "$(basename "$name")" \
                  -type f 2>/dev/null)
        count=$(printf '%s\n' "$matches" | grep -c . || true)

        if [ "$count" -eq 0 ]; then
            echo "DEAD REFERENCE: $ref names no file in the repo" >&2
            status=1
            continue
        fi
        if [ "$count" -gt 1 ]; then
            # Same line number in two files cannot both be meant.
            distinct=$(printf '%s\n' "$matches" | while read -r m; do
                           wc -l < "$m" | tr -d ' '
                       done | sort -u | grep -c . || true)
            if [ "$distinct" -gt 1 ]; then
                echo "AMBIGUOUS REFERENCE: $ref matches $count files:" >&2
                printf '%s\n' "$matches" | sed 's/^/    /' >&2
                status=1
                continue
            fi
        fi
        file=$(printf '%s\n' "$matches" | head -1)
    fi

    total=$(wc -l < "$file" | tr -d ' ')
    if [ "$line" -gt "$total" ]; then
        echo "LINE PAST EOF: $ref -- $file has $total lines" >&2
        status=1
    fi
done < <(grep -ohE '[A-Za-z0-9._/-]+\.[ch]:[0-9]+' $DOCS | sort -u)

# --- 2. bare file and directory paths ---------------------------------------
while read -r path; do
    [ -n "$path" ] || continue
    paths=$((paths + 1))
    if [ ! -e "$path" ]; then
        echo "DEAD PATH: $path" >&2
        status=1
    fi
#
# templates[a-z0-9-]* and not templates, because `templates-psp/...` does not
# start with `templates/` and so was not EXTRACTED at all. Widening the DOCS
# list and the function search was not enough on its own: a sibling tree's
# document could cite any path inside its own tree and this loop would never
# see it. Verified by adding one and watching it go unreported.
#
# THE DIGIT WAS MISSING FROM THAT CLASS UNTIL PROMPT 40, and it was the fix
# above that hid it. `templates[a-z-]*` matches every all-letters sibling --
# templates-gba, templates-psp, templates-genesis -- and cannot match
# `templates-ps1`, so the one tree with a number in its name went on being
# invisible to this guard while the guard reported a widening that worked.
# Measured: the extractor found 22 templates/ paths, 1 templates-gba, 1
# templates-psp and ZERO templates-ps1, in docs that cite several.
#
# Caught while adding a sixth console rather than by a failure, because the
# failure mode is a guard reporting success -- and the next tree to be bitten
# would have been templates-n64.
#
done < <(grep -ohE '(templates[a-z0-9-]*|test|scripts|docs)/[A-Za-z0-9._/-]+' $DOCS \
         | sed 's/:[0-9]*$//' | sed 's/[.,)]*$//' | sort -u)

# --- 3. function names ------------------------------------------------------
# A definition, not merely a mention: the name must appear at the start of a
# line followed by '(' somewhere under templates/ or test/.
while read -r fn; do
    [ -n "$fn" ] || continue
    funcs=$((funcs + 1))
    # templates* and not templates: a function cited by templates-psp's
    # CUSTOMIZING.md is defined in templates-psp, and searching only the
    # devkitPPC tree reported every one of them -- and templates-ps1's
    # draw_rgb(), which has existed since Prompt 30 -- as missing.
    if ! grep -rqE "^[A-Za-z_][A-Za-z0-9_ *]*\\b${fn}\\(" templates* test; then
        echo "NO SUCH FUNCTION: ${fn}()" >&2
        status=1
    fi
done < <(grep -ohE '`[a-z_][a-z0-9_]*\(\)`' $DOCS | tr -d '`()' | sort -u)

# A zero in any bucket means the extraction stopped matching and the guard was
# checking air -- which looks exactly like a pass.
if [ "$paths" -eq 0 ] || [ "$lines" -eq 0 ] || [ "$funcs" -eq 0 ]; then
    echo "extracted $paths paths, $lines line refs, $funcs functions -- a zero means the patterns stopped matching, so this run proves nothing" >&2
    exit 1
fi

if [ "$status" -ne 0 ]; then
    echo "check-doc-references.sh: the docs name things that do not exist" >&2
    exit 1
fi

echo "check-doc-references.sh: $paths paths, $lines line refs, $funcs functions -- all resolve"
