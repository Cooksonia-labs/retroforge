#!/usr/bin/env bash
#
# check-config-constants.sh
#
# Every #define in a template's config.h must be referenced somewhere else.
#
# The templates promise that config.h is the one place you go to change how
# a game feels, and that each constant's comment says what moving it does.
# A constant nothing reads breaks that promise in the worst way: someone
# tunes it, nothing happens, and they stop trusting the file. This caught
# CAMERA_MARGIN in the platformer -- left over from a camera design that
# centres the player instead.
#
#   ./scripts/check-config-constants.sh
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPT_DIR
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"
readonly REPO_ROOT

cd "$REPO_ROOT"

status=0
checked=0

# templates*/ and not templates/, so the sibling trees are covered too.
#
# Before Prompt 39 this glob was `templates/*/source/config.h`, which meant
# templates-ps1's 347-line config.h -- and then the GBA's and the PSP's -- were
# not checked at all. A per-console config.h is exactly where a dead constant
# accumulates: it starts as a copy of the Wii's and the numbers that do not
# apply are the ones nobody notices.
#
# AND theme.h SINCE PROMPT 46, which is the same mistake one file over. That
# prompt moved the 56 console-independent constants -- the title, the counts,
# the ratios, the scores and every colour -- out of config.h and into a
# theme.h the trees share. The glob above did not follow them, so this script
# went from reporting 824 constants to 768 and still said "all referenced".
# A gate that silently checks less is the failure this file's own history
# already records; the only reason it was caught is that somebody knew the
# old number.
for config in templates*/*/source/config.h templates*/*/source/theme.h; do
    [ -f "$config" ] || continue
    tree="${config%%/*}"
    template="$(basename "$(dirname "$(dirname "$config")")")"

    # Where a reference may legitimately live: the template's own sources,
    # and its own test group.
    search_dirs="$tree/$template/source test/$template"

    # AND, for a sibling tree, the shared logic that config.h is compiled
    # against. templates-psp/top-down/source/config.h defines SPAWN_CLEARANCE
    # for the benefit of templates/top-down/source/arena.c, which is staged
    # into its build -- so a reference there is a real reference, and without
    # this line every shared constant would be reported as dead.
    if [ "$tree" != templates ]; then
        search_dirs="$search_dirs templates/$template/source"
    fi

    while read -r name; do
        [ -n "$name" ] || continue
        checked=$((checked + 1))

        # Count references outside the #define line itself.
        uses=$(grep -rhow "$name" $search_dirs 2>/dev/null | wc -l | tr -d ' ')
        defines=$(grep -rhcE "^#define +$name\b" "$config" | tr -d ' ')

        if [ "$uses" -le "$defines" ]; then
            echo "UNUSED: $name in $config" >&2
            status=1
        fi
    done < <(grep -oE '^#define +[A-Z][A-Z0-9_]*' "$config" | awk '{print $2}')
done

# A zero here would mean the globs matched nothing and the guard was
# checking air -- which looks identical to a pass.
if [ "$checked" -eq 0 ]; then
    echo "no config.h constants were checked -- the guard is not working" >&2
    exit 1
fi

if [ "$status" -ne 0 ]; then
    echo "Every config.h constant must be referenced: see the comment at the top of this script." >&2
    exit 1
fi

echo "check-config-constants.sh: $checked constants, all referenced"
