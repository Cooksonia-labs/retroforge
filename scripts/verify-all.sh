#!/usr/bin/env bash
#
# verify-all.sh [--check]
#
# Every template x every active console through scripts/verify.sh, with the
# results written to VERIFY.md. `make verify` is this file.
#
# ---------------------------------------------------------------------------
# WHY IT EXISTS: CLAUDE.md HAS PROMISED `make verify` SINCE PROMPT 3.
#
# The discipline block transcribed at CLAUDE.md:673 says CI "runs the build on
# every push (later smoke.sh and `make verify`)". smoke.sh arrived in Prompt 24
# and says so in its own header. `make verify` did not, and the string appeared
# in no Makefile, no workflow and no document -- thirty-odd prompts of a
# promise nothing kept. This is the other half.
#
# ---------------------------------------------------------------------------
# THE MATRIX COMES FROM templates/SUPPORT.md, WHICH IS NOT A STALE TABLE.
#
# Enumerating template directories by hand is how three tests in this
# repository came to be named "every ..." while covering 5, 7 and 4 of 9
# consoles. SUPPORT.md is different in the one way that matters: it is
# GENERATED from the trees by scripts/gen-support.py and REGENERATED AND
# DIFFED by `gen-support.py --check` in smoke.sh stage 4 on every push. A
# SUPPORT.md that disagrees with the repository is already a failing gate, so
# reading it is reading the trees with one fewer parser in the world.
# public/install.js and mcp/catalog.js both made the same call and say so.
#
# The cell count is floored below, because a parse that found nothing would
# otherwise verify nothing and report success -- which is the shape this whole
# prompt exists to catch.
#
# ---------------------------------------------------------------------------
# WHAT A ROW CAN SAY, and "green" is narrower than it looks.
#
# scripts/verify.sh earns one of four tiers and each console declares which it
# OWES. A row is green when the tier earned equals the tier owed -- so a `wii`
# row reading "ok" means its bytes were parsed and NOTHING ELSE, and the tier
# column is printed beside it so that can never be read as "it ran". The four
# consoles with no emulator are not failures; they are honestly cheap.
#
# `not built` IS NOT A PASS. A cell whose artifact is absent is red, with that
# word in the table, because a matrix that silently omitted the consoles
# nobody compiled would read as a clean sweep of the ones that were.
#
# ---------------------------------------------------------------------------
# --check NEEDS NO DOCKER AND NO EMULATORS, and that is the whole point of
# having it. It asserts the ROWS of the committed VERIFY.md are exactly the
# live matrix -- so a tenth console, or a genre template ported to a new tree,
# fails in smoke.sh's 45-second stage rather than being quietly missing from
# the evidence. It deliberately does NOT re-derive the RESULTS: those need the
# emulator images and about an hour, and a gate that cannot run is worse than
# one that checks less. gen-support.py's --check is the shape; the difference
# is that its output is fully derivable and this one's is a record.
# ---------------------------------------------------------------------------
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPT_DIR
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"
readonly REPO_ROOT

cd "$REPO_ROOT"

readonly SUPPORT="templates/SUPPORT.md"
readonly OUT="VERIFY.md"

# Three templates x nine consoles is 27 slots of which 13 are live; the floor
# is deliberately below that and above zero, so a broken parse fails and a
# ported template does not.
readonly MIN_CELLS=10

say()  { echo "verify-all.sh: $*"; }
die()  { echo "verify-all.sh: $*" >&2; exit 1; }

check_only=0
check_file=""
case "${1:-}" in
    --check)
        check_only=1
        # AN OPTIONAL PATH, SO THE GATE ITSELF IS TESTABLE.
        #
        # The control that matters for a --check is "does it REFUSE an
        # incomplete file", and the only way to ask that of a hard-coded
        # VERIFY.md is to damage the one in the tree and restore it. A test
        # that edits a tracked file leaves it broken if it is interrupted, in
        # a suite of several thousand. So the path is an argument and the test
        # points it at a doctored copy in a temp directory.
        check_file="${2:-}"
        ;;
    "")      ;;
    *)       die "usage: verify-all.sh [--check [file]]" ;;
esac

# ---------------------------------------------------------------------------
# Parse SUPPORT.md into "template target" lines.
#
# The header row names the consoles in order; each body row is a template and
# its cells. Both are read rather than assumed, so a console inserted in the
# middle of the table cannot shift every result one column to the left.
# ---------------------------------------------------------------------------
[[ -f "$SUPPORT" ]] || die "$SUPPORT is missing; run python3 scripts/gen-support.py"

cells="$(
    awk -F'|' '
        /^\| *Template *\|/ {
            for (i = 3; i <= NF - 1; i++) {
                gsub(/[ `]/, "", $i)
                col[i] = $i
            }
            cols = NF - 1
            next
        }
        /^\| *`/ {
            name = $2
            gsub(/[ `]/, "", name)
            for (i = 3; i <= cols; i++) {
                value = $i
                gsub(/[ \t]/, "", value)
                if (value == "yes") print name, col[i]
            }
        }
    ' "$SUPPORT"
)"

cell_count="$(printf '%s\n' "$cells" | grep -c . || true)"
[[ "$cell_count" -ge "$MIN_CELLS" ]] || die \
    "parsed only $cell_count live cell(s) out of $SUPPORT, below the floor of
    $MIN_CELLS. That looks exactly like a repository with no templates, so it
    is refused rather than reported as a clean sweep of nothing."

# The template tree for a console: the devkitPPC pair share one, every other
# console has its own. Mirrored from forge/game-json.js's TEMPLATE_ROOTS.
tree_for() {
    case "$1" in
        wii|gc) echo "templates" ;;
        *)      echo "templates-$1" ;;
    esac
}

# ---------------------------------------------------------------------------
# WHICH IMAGE A CONSOLE'S BUILD NEEDS, READ OUT OF build.sh RATHER THAN
# RESTATED -- and the reason this function exists at all is a measured
# surprise.
#
# `toolchain/build.sh` BUILDS an image it cannot find, which is right for a
# build and wrong for a verification pass: the first `make verify` on this
# machine reached the Dreamcast cell and silently began compiling two cross
# compilers from source, which is about an hour, with no indication that it
# was doing anything other than verifying. A tool that reports on the state
# of the repository must not quietly change it.
#
# So the image is checked FIRST and a missing one is a red row naming the
# build command -- the loud-skip arrangement smoke.sh already uses, where "a
# gate that quietly does nothing is worth less than no gate at all".
#
# The names are extracted from build.sh's own `readonly DEFAULT_IMAGE_*`
# lines, with the same `RETROFORGE_IMAGE_*` overrides it honours, because a
# second copy of seven image names would drift. scripts/gen-support.py reads
# forge/game-json.js the same way and for the same reason.
# ---------------------------------------------------------------------------
image_for() {
    local target="$1" suffix var default
    case "$target" in
        wii|gc)  suffix="" ;;
        # The DS builds in the GBA's image. build.sh's own `gba|nds)` arm has
        # the note about why that name is wrong and was left alone.
        gba|nds) suffix="_GBA" ;;
        *)       suffix="_$(printf '%s' "$target" | tr '[:lower:]' '[:upper:]')" ;;
    esac

    default="$(sed -n "s/^readonly DEFAULT_IMAGE${suffix}=\"\\([^\"]*\\)\".*/\\1/p" \
        toolchain/build.sh | head -1)"
    [[ -n "$default" ]] || die \
        "could not find DEFAULT_IMAGE${suffix} in toolchain/build.sh -- the
        extraction above has broken, which would otherwise report every
        console's image as missing"

    var="RETROFORGE_IMAGE${suffix}"
    echo "${!var:-$default}"
}

# ---------------------------------------------------------------------------
# --check: the committed rows against the live matrix, and nothing else.
# ---------------------------------------------------------------------------
if [[ "$check_only" -eq 1 ]]; then
    target_file="${check_file:-$OUT}"
    [[ -f "$target_file" ]] || die \
        "$target_file does not exist -- run \`make verify\` and commit it"

    # $3 is the TEMPLATE column and $2 the CONSOLE one, which is the order the
    # table prints and the reverse of how the cells are listed internally.
    # NF >= 7 IS LOAD-BEARING: a five-column row splits into seven fields,
    # and this file also contains a TWO-column tier legend whose rows begin
    # with a backticked cell just like a result row does. Without the width
    # test the legend was read as four extra "results" and --check reported
    # the committed file as not covering the matrix -- a gate failing on a
    # perfectly good file, which is the kind of false red that gets a gate
    # switched off.
    committed="$(
        awk -F'|' 'NF >= 7 && /^\| *`/ {
            t = $3; c = $2
            gsub(/[ `]/, "", t); gsub(/[ `]/, "", c)
            print t, c
        }' "$target_file" | sort
    )"
    expected="$(printf '%s\n' "$cells" | awk '{print $1, $2}' | sort)"

    if [[ "$committed" != "$expected" ]]; then
        echo "verify-all.sh: $target_file does not cover the live matrix." >&2
        echo "The template trees and the committed results disagree. Run:" >&2
        echo "    make verify" >&2
        echo "and commit the result. Differences (< committed, > expected):" >&2
        diff <(printf '%s\n' "$committed") <(printf '%s\n' "$expected") >&2 || true
        exit 1
    fi
    say "$target_file covers all $cell_count live cell(s) of the $SUPPORT matrix"
    exit 0
fi

# ---------------------------------------------------------------------------
# The real pass.
# ---------------------------------------------------------------------------
command -v docker >/dev/null 2>&1 || say \
    "docker is not on PATH -- every console will report the tier it reached
    without one, which is weaker than this table is for"

build="${VERIFY_BUILD:-1}"
evidence_root="build/verify"
mkdir -p "$evidence_root"

rows=""
red=0
green=0

while read -r template target; do
    [[ -n "$template" ]] || continue
    tree="$(tree_for "$target")"
    dir="$tree/$template"

    if [[ ! -d "$dir" ]]; then
        # SUPPORT.md said this cell is live and the directory is not there.
        # That is a disagreement between a gated file and the disk, so it is
        # reported rather than skipped.
        rows+="| \`$template\` | \`$target\` | -- | **no tree** | \`$dir\` is missing |"$'\n'
        red=$((red + 1))
        continue
    fi

    log="$(mktemp)"

    if [[ "$build" != "0" ]]; then
        image="$(image_for "$target")"
        if ! docker image inspect "$image" >/dev/null 2>&1; then
            rows+="| \`$template\` | \`$target\` | -- | **no image** | \`$image\` is not built; \`make verify\` will not build it |"$'\n'
            red=$((red + 1))
            rm -f "$log"
            continue
        fi
        say "building $template for $target"
        if ! ./toolchain/build.sh --target "$target" "$dir" >"$log" 2>&1; then
            rows+="| \`$template\` | \`$target\` | -- | **build failed** | \`$(tail -1 "$log" | cut -c1-80)\` |"$'\n'
            red=$((red + 1))
            rm -f "$log"
            continue
        fi
    fi

    say "verifying $template for $target"
    status=0
    # --picture: this is THE caller that wants frames. Every other caller of
    # verify.sh gets the cheap path, which is why the flag exists.
    #
    # RETROFORGE_REQUIRE_TIER=auto IS WHAT MAKES A ROW MEAN ANYTHING. Without
    # it verify.sh exits 0 after silently degrading its own evidence -- a
    # missing emulator image prints SKIPPED, drops the tier to `bytes` and
    # succeeds -- so a whole column of this table would read `ok` the first
    # time an image build failed upstream. `auto` means "do not accept less
    # than this script already knows it can get", which with --picture
    # includes the frame. Prompt 42's mechanism; an earlier draft of this
    # prompt carried a per-console table of its own and that was the fifth
    # copy of a list this repository has paid repeatedly for keeping in step.
    RETROFORGE_REQUIRE_TIER=auto \
        ./scripts/verify.sh --picture "$dir" "$target" >"$log" 2>&1 || status=$?

    tier="$(sed -n 's/.*VERIFIED \[\([a-z]*\)\].*/\1/p' "$log" | tail -1)"
    # The measured numbers, inline, so the table stands as evidence after
    # build/ has been swept: a row citing a path nobody can open any more
    # would otherwise be a claim with nothing behind it.
    shape="$(sed -n 's/.*Screenshot check OK: [^ ]* - \(.*\)/\1/p' "$log" | head -1)"
    changed="$(sed -n 's/.*the frame changed - \([0-9]*\/[0-9]*\) pixels changed (\([0-9.]*%\)).*/\2/p' "$log" | head -1)"

    if [[ "$status" -eq 0 ]]; then
        note="$tier"
        [[ -n "$shape" ]] && note="$shape"
        [[ -n "$changed" ]] && note="$note; input moved $changed"
        [[ -z "$shape" ]] && note="$(sed -n 's/.* check OK: [^ ]* - \(.*\)/\1/p' "$log" | head -1)"
        [[ -n "$note" ]] || note="verified"
        rows+="| \`$template\` | \`$target\` | \`$tier\` | ok | $note |"$'\n'
        green=$((green + 1))
    else
        reason="$(grep -m1 -E 'FAILED|owes|nothing to verify' "$log" | cut -c1-110 || true)"
        [[ -n "$reason" ]] || reason="verify.sh exited $status"
        case "$reason" in
            *"nothing to verify"*) reason="not built -- $reason" ;;
        esac
        rows+="| \`$template\` | \`$target\` | \`${tier:---}\` | **FAILED** | $reason |"$'\n'
        red=$((red + 1))
    fi
    rm -f "$log"
done <<<"$cells"

commit="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"

{
    cat <<HEADER
# What has actually been verified, console by console

**Generated by \`scripts/verify-all.sh\` -- do not edit by hand.**
\`make verify\` writes this file; \`scripts/smoke.sh\` stage 4 runs
\`verify-all.sh --check\`, which asserts the rows below are exactly the live
template x console matrix. The RESULTS are a record of a real run and are not
derivable without the emulator images, so an edit here is a lie that --check
cannot catch and \`make verify\` will overwrite.

Produced at commit \`$commit\`.

## What a row means, because "ok" is narrower than it looks

Each console earns one of four evidence tiers and declares which it OWES;
\`ok\` means it earned exactly that. **The tier column is the claim, not the
result column.**

| tier | what it means |
|---|---|
| \`picture\` | an emulator ran it AND a frame was read off it: not blank, and changed by an injected input |
| \`boot\` | an emulator ran it for a boot window. Liveness, not output |
| \`load\` | an emulator parsed and accepted it; it cannot be run here |
| \`bytes\` | no emulator available; the artifact was parsed or cross-checked |

So a \`bytes\` row that says \`ok\` means **nobody has seen this run**. Four
consoles can only reach it -- Dolphin cannot be driven here, DuckStation
refuses a BIOS it has not allowlisted, and no Dreamcast emulator is wired up.
That is honest cheapness rather than failure, and the reasons are in
CLAUDE.md. A row is red when the tier earned is BELOW the tier owed, which is
what stops a gate quietly losing its sight.

| Console | Template | Tier | Result | Evidence |
|---|---|---|---|---|
HEADER
    # Console before Template, which is the order the header promises, and
    # each field trimmed: the fields already carry their own padding, so a
    # printf with spaces in the format doubles every one of them.
    printf '%s' "$rows" | awk -F'|' '{
        for (i = 2; i <= 6; i++) { gsub(/^[ \t]+|[ \t]+$/, "", $i) }
        printf "| %s | %s | %s | %s | %s |\n", $3, $2, $4, $5, $6
    }'
    cat <<FOOTER

$green of $((green + red)) cell(s) reached the tier their console owes.
Frames and logs are left under \`$evidence_root/\`, which is gitignored --
nothing generated is ever committed, so the measurements are quoted above
rather than only cited.
FOOTER
} >"$OUT"

say "wrote $OUT -- $green green, $red red, out of $((green + red)) cell(s)"

[[ "$red" -eq 0 ]] || die "$red cell(s) did not reach the tier their console owes"
