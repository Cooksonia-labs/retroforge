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

readonly SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"

cd "$REPO_ROOT"

status=0
checked=0

for config in templates/*/source/config.h; do
    [ -f "$config" ] || continue
    template="$(basename "$(dirname "$(dirname "$config")")")"

    # Where a reference may legitimately live: the template's own sources,
    # and its own test group.
    search_dirs="templates/$template/source test/$template"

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
