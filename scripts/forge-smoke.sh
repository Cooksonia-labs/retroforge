#!/usr/bin/env bash
#
# forge-smoke.sh
#
# Proves forge's build-repair loop works against the REAL toolchain, without
# calling the API or spending anything.
#
# `make test` covers the loop's control flow against fakes, which is where the
# four-failures and killed-invocation cases live. What fakes cannot cover is the
# seam: that forge/exec.js spawns things correctly, that toolchain/build.sh's
# failure output actually reaches the next invocation, and that a game which
# failed to compile once can be fixed and then packaged. A repair loop that has
# never repaired anything is untested code.
#
# So: a stub `claude` breaks the game on its first call and fixes it on its
# second. The run must take two builds, the first failing and the second
# passing, and still produce a valid SD zip.
#
#   ./scripts/forge-smoke.sh
#
# Needs docker and zip, like any build here. Takes a few minutes: it compiles
# a 1.5 MB Wii game twice on purpose.
#
set -euo pipefail

readonly PROMPT="forge smoke test deliberate failure"
readonly SLUG="forge-smoke-test-deliberate-failure"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPT_DIR
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"
readonly REPO_ROOT

die() { echo "forge-smoke.sh: $*" >&2; exit 1; }
say() { echo "forge-smoke.sh: $*"; }

command -v docker >/dev/null 2>&1 || die "docker is not installed or not on PATH"
command -v node   >/dev/null 2>&1 || die "node is not installed or not on PATH"

work="$(mktemp -d -t retroforge-smoke.XXXXXX)"
trap 'rm -rf "$work"' EXIT

# The stub. It is handed the same argv the real claude would get and runs in the
# same working directory (the game), so it exercises forge/exec.js for real --
# only the thinking is faked.
#
# Call 1 inserts an #error, which no compiler can get past. Call 2 removes it.
# The counter lives in a file because each call is a fresh process.
#
# THE CONTENT GATE SHARES THIS SEAM AND MUST NOT CONSUME A TURN. Prompt 27
# added forge/gate.js, which runs one tool-less `claude -p` BEFORE anything
# touches disk -- and gate.js:28 says it "lands on FORGE_CLAUDE_CMD, the stub
# seam every existing test uses". True, and the stub COUNTS its calls, so the
# gate silently became call 1: the agent then got call 2, took the repair
# branch, removed a marker that was never inserted, and forge correctly
# reported that the agent wrote nothing. The stage went red at
# "forge exited 1; expected it to recover and succeed" with no hint as to why.
#
# It stayed broken from Prompt 27 to Prompt 29 because this whole stage is
# opt-in (SMOKE_DEEP=1) and nobody ran it -- the same way the game.json key
# list below went stale. A pin nobody runs is not a pin.
#
# So the gate is answered by its CONTENT, before the counter is touched. Keyed
# on the gate prompt's own first heading, and if that heading ever changes this
# branch stops matching and the stage goes red again rather than passing
# wrongly.
cat >"$work/claude" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail

state="${FORGE_SMOKE_STATE:?FORGE_SMOKE_STATE is not set}"

# The instructions arrive as the argument after -p.
asked=""
prev=""
for arg in "$@"; do
    if [ "$prev" = "-p" ]; then
        asked="$arg"
        break
    fi
    prev="$arg"
done

# The content gate, answered without spending a turn. Its contract is one
# VERDICT: line, last match wins -- see parseGateVerdict() in forge/gate.js.
case "$asked" in
    "# Is this request something we can build?"*)
        echo "VERDICT: allow"
        echo "REASON: a smoke test prompt, allowed by the stub"
        exit 0
        ;;
esac

count=$(( $(cat "$state" 2>/dev/null || echo 0) + 1 ))
echo "$count" >"$state"

marker='#error forge-smoke.sh broke this on purpose'

# Saved so the test can check that the repair call was actually told what the
# compiler said. Numbered by AGENT call, which is what the assertions mean --
# the gate exited above without incrementing anything.
printf '%s' "$asked" >"${state}.instructions.${count}"

if [ "$count" -eq 1 ]; then
    # Break it. Prepending puts the #error before any include, so the failure is
    # immediate and unmistakable in the log.
    printf '%s\n%s\n' "$marker" "$(cat source/main.c)" >source/main.c.new
    mv source/main.c.new source/main.c
    result="broke source/main.c on purpose (call $count)"
else
    # Fix it.
    grep -v -F "$marker" source/main.c >source/main.c.new || true
    mv source/main.c.new source/main.c
    result="removed the deliberate error (call $count)"
fi

# The player-facing paragraph forge now requires. Skipped when the caller is
# testing that a missing one fails the run.
if [ -z "${FORGE_SMOKE_NO_DESCRIPTION:-}" ]; then
    cat >description.md <<'DESC'
Two hungry sharks patrol a narrow pool and the ball between them never slows
down. Move your shark to keep the rally alive, slip the ball past the one on
the far side, and hold your nerve as the water speeds up stage after stage.
DESC
fi

# The same shape the real claude emits with --output-format json. Only the
# fields forge reads are here; it tolerates the rest being absent.
printf '{"type":"result","subtype":"success","is_error":false,'
printf '"result":"%s","total_cost_usd":0,"num_turns":1,' "$result"
printf '"session_id":"forge-smoke-%s","permission_denials":[]}\n' "$count"
STUB
chmod +x "$work/claude"

say "forging \"$PROMPT\" with a stub agent that fails once"
say "(this compiles a Wii game twice; give it a few minutes)"

set +e
FORGE_CLAUDE_CMD="$work/claude" \
FORGE_SMOKE_STATE="$work/count" \
    node "$REPO_ROOT/forge/cli.js" "$PROMPT" --force --headless >"$work/stdout" 2>"$work/stderr"
forge_status=$?
set -e

cat "$work/stdout"
[[ -s "$work/stderr" ]] && cat "$work/stderr" >&2

[[ $forge_status -eq 0 ]] || die "forge exited $forge_status; expected it to recover and succeed"

log="$REPO_ROOT/games/$SLUG/forge-log.md"
[[ -f "$log" ]] || die "no forge-log.md at $log"

# Everything below is checked independently of forge's own success message.
claude_calls=$(grep -c '^## [0-9]*\. claude -p' "$log" || true)
build_runs=$(grep -c '^## [0-9]*\. toolchain/build.sh' "$log" || true)
failed_builds=$(grep -c '^- \*\*Result:\*\* FAILED' "$log" || true)
built_builds=$(grep -c '^- \*\*Result:\*\* BUILT' "$log" || true)

say "log says: $claude_calls claude calls, $build_runs builds ($failed_builds failed, $built_builds built)"

[[ "$claude_calls" -eq 2 ]] || die "expected 2 claude calls, log shows $claude_calls"
[[ "$build_runs"   -eq 2 ]] || die "expected 2 builds, log shows $build_runs"
[[ "$failed_builds" -eq 1 ]] || die "expected exactly 1 failed build, log shows $failed_builds"
[[ "$built_builds"  -eq 1 ]] || die "expected exactly 1 successful build, log shows $built_builds"

# The point of the loop: the second invocation has to have been told what the
# compiler said. Without this the two calls could be identical and the recovery
# a coincidence.
repair_instructions="$work/count.instructions.2"
[[ -f "$repair_instructions" ]] || die "the stub recorded no instructions for call 2"
grep -q 'This game does not compile' "$repair_instructions" \
    || die "call 2 was not a repair invocation"
grep -q 'broke this on purpose' "$repair_instructions" \
    || die "call 2 was not given the compiler output naming the error"
say "call 2 carried the compiler's own error text"

# And the first invocation must NOT have been a repair, or the loop started in
# the wrong state.
grep -q 'This game does not compile' "$work/count.instructions.1" \
    && die "call 1 was a repair invocation; the loop started in the wrong state"
say "call 1 was the creative invocation"

zip_path="$REPO_ROOT/dist/$SLUG-sd.zip"
[[ -f "$zip_path" ]] || die "no SD zip at $zip_path"

# The last line of stdout is contracted to be the zip path.
last_line="$(tail -n 1 "$work/stdout")"
[[ "$last_line" = "$zip_path" ]] \
    || die "last stdout line was \"$last_line\", expected \"$zip_path\""

python3 "$REPO_ROOT/scripts/check-dol.py" \
    "$REPO_ROOT/games/$SLUG/$SLUG.dol" "$REPO_ROOT/dist/$SLUG/boot.dol"

actual="$(unzip -Z1 "$zip_path" | grep -v '/$' | sort)"
expected="$(printf '%s\n' \
    "apps/$SLUG/boot.dol" \
    "apps/$SLUG/icon.png" \
    "apps/$SLUG/meta.xml" | sort)"
[[ "$actual" = "$expected" ]] || {
    echo "SD zip layout is wrong:" >&2
    diff <(echo "$expected") <(echo "$actual") >&2 || true
    die "bad archive"
}
say "SD zip verified: apps/$SLUG/{boot.dol,icon.png,meta.xml}"

# The marker must be gone from the shipped source, not merely compiled around.
grep -q 'broke this on purpose' "$REPO_ROOT/games/$SLUG/source/main.c" \
    && die "the deliberate error is still in the source"

# --- Prompt 17: the system prompt went in, and the description came out -------

grep -q '^- \*\*System prompt:\*\* `forge/system-prompt.md`' "$log" \
    || die "the log does not record that the system prompt went in"
logged_hash="$(grep -oE 'sha256 [0-9a-f]+' "$log" | head -1 | cut -d' ' -f2)"
actual_hash="$(shasum -a 256 "$REPO_ROOT/forge/system-prompt.md" | cut -c1-16)"
[[ "$logged_hash" = "$actual_hash" ]] \
    || die "logged system-prompt hash $logged_hash != actual $actual_hash"
say "log records the system prompt, hash $logged_hash matches the file"

# And it was really passed to the agent, not merely written in the log.
grep -q -- '--append-system-prompt-file' "$work/count.instructions.1" 2>/dev/null \
    && die "instructions should not contain the flag; that is argv, not the prompt"
grep -q -- '--append-system-prompt-file' "$log" \
    || die "the logged command line does not show --append-system-prompt-file"

[[ -s "$REPO_ROOT/games/$SLUG/description.md" ]] \
    || die "no description.md was produced"
say "description.md: $(wc -w <"$REPO_ROOT/games/$SLUG/description.md" | tr -d ' ') words"

say "PASS -- forge recovered from a failed build and packaged the game"

# --- Prompt 18: game.json, forge remix, forge list ---------------------------

game_json="$REPO_ROOT/games/$SLUG/game.json"
[[ -f "$game_json" ]] || die "no game.json after a successful run"

read_field() { python3 -c "import json,sys;print(json.load(open(sys.argv[1]))[sys.argv[2]])" "$1" "$2"; }

[[ "$(read_field "$game_json" status)" = "ok" ]] \
    || die "status is $(read_field "$game_json" status), expected ok"
[[ "$(read_field "$game_json" slug)" = "$SLUG" ]] || die "slug is wrong"
[[ "$(read_field "$game_json" prompt)" = "$PROMPT" ]] || die "prompt is wrong"
[[ "$(read_field "$game_json" parent)" = "None" ]] || die "parent should be null for a forge"
# Exactly the specified keys, in order.
#
# This list has gone stale once already: it still said seven after Prompt 23
# added remixCount, and nothing noticed because this whole stage is opt-in
# (SMOKE_DEEP=1) and had not run since Prompt 20. A pin nobody runs is not a
# pin. It is written out by hand on purpose -- reading GAME_JSON_KEYS would
# make it agree with whatever anybody changed it to -- so the price is this
# comment, addressed to whoever adds the fourteenth key.
#
# IT WENT STALE ANYWAY, AND THE COMMENT ABOVE PREDICTED EXACTLY HOW. Prompt 29
# updated this list to eleven keys. `costUsd` and `tokens` were added to the
# record afterwards, this stage is opt-in, and it had not been run since -- so
# the first run of it in Prompt 30 failed with "expected 11, got 13". "A pin
# nobody runs is not a pin" was already written three lines up.
#
# AND A THIRD TIME, which is where Prompt 42 stops patching the number and
# fixes the mechanism. Prompt 46 replaced `target` with `targets` and Prompt 44
# added `keySource`, so this list was wrong in a name as well as a count --
# invisibly, because nothing had run it since.
#
# A FOURTH TIME, FOUND IN SECONDS BY THE CROSS-CHECK DESCRIBED BELOW, which is
# the whole argument for it. Prompt 43 added `hardwareTested` to
# GAME_JSON_KEYS and did not touch this file -- fifteen keys against fourteen
# names -- and `make test` went red the moment the two were held against each
# other. Under the old arrangement that would have waited for the next person
# to set SMOKE_DEEP=1 on a Mac.
#
# THE HAND-WRITTEN LIST STAYS. The argument above is right: a pin that reads
# GAME_JSON_KEYS agrees with whatever anybody changed it to, which is not a
# pin. What was wrong was that its staleness could only be discovered by
# somebody opting in to this stage. So the list is now held against
# forge/game-json.js by test/forge/game-json.test.js -- a test that runs in CI
# on every push -- which parses these names straight out of this file. The
# independent copy keeps doing its job and its drift is visible within a
# minute instead of three prompts later.
#
# Transcribed from GAME_JSON_KEYS in forge/game-json.js by reading that array,
# not by copying names out of a failure message -- a corrected count that was
# never recounted is the same bug with a different number.
python3 - "$game_json" <<'PY'
import json, sys
want = ["slug", "title", "prompt", "template", "targets", "parent", "createdAt",
        "status", "remixCount", "owner", "visibility", "costUsd", "tokens",
        "keySource", "hardwareTested"]
got = list(json.load(open(sys.argv[1])).keys())
if got != want:
    sys.exit(f"game.json keys are {got}, expected {want}")
print(f"game.json: {len(got)} keys in order, status ok")
PY

# Forged from the CLI with no flags, so it is unowned and its visibility is
# unset -- which readers take as public, exactly as they do for every record
# written before Prompt 26. The server is the thing that has an identity to
# pass; a terminal does not.
[[ "$(read_field "$game_json" owner)" = "None" ]] \
    || die "owner is $(read_field "$game_json" owner), expected null for a CLI forge"
[[ "$(read_field "$game_json" visibility)" = "None" ]] \
    || die "visibility is $(read_field "$game_json" visibility), expected null"

# THE DEFAULT TARGET, ASSERTED HERE AND NOT IN test/forge/cli-args.test.js.
#
# That file tests the flag's REFUSALS, which are cheap because parseArgs
# throws before anything is scaffolded. A case asserting --target ACCEPTS a
# console was briefly added there with --dry-run, on the assumption that a dry
# run stops before anything expensive. It does not: run.js calls gateOrThrow()
# BEFORE the dryRun short-circuit, so each case made a real content-gate model
# call -- 58 seconds, real money, and a guaranteed failure in CI, which has no
# credential. This stage already drives the whole pipeline through a stub, so
# it is where a positive case belongs. The same bargain the owner and
# visibility defaults above already strike.
[[ "$(read_field "$game_json" target)" = "wii" ]] \
    || die "target is $(read_field "$game_json" target), expected wii by default"
say "game.json: target defaults to wii"

# A remix of it, through the same stub.
readonly REMIX_PROMPT="give the smoke test two extra lanes"
readonly REMIX_SLUG="give-the-smoke-test-two-extra-lanes"
say "remixing $SLUG"
rm -f "$work/count"
set +e
FORGE_CLAUDE_CMD="$work/claude" FORGE_SMOKE_STATE="$work/count" \
    node "$REPO_ROOT/forge/cli.js" remix "$SLUG" "$REMIX_PROMPT" --force --headless \
    >"$work/remix.out" 2>"$work/remix.err"
remix_status=$?
set -e
[[ $remix_status -eq 0 ]] || { cat "$work/remix.err" >&2; die "remix exited $remix_status"; }

remix_json="$REPO_ROOT/games/$REMIX_SLUG/game.json"
[[ -f "$remix_json" ]] || die "the remix wrote no game.json"
[[ "$(read_field "$remix_json" parent)" = "$SLUG" ]] \
    || die "remix parent is $(read_field "$remix_json" parent), expected $SLUG"
[[ "$(read_field "$remix_json" template)" = "$(read_field "$game_json" template)" ]] \
    || die "the remix did not inherit the parent's template"
[[ "$(read_field "$remix_json" prompt)" = "$REMIX_PROMPT" ]] \
    || die "the remix recorded the wrong prompt"

# The three run artefacts must be the child's own, not the parent's.
grep -q "^# Forge log: $REMIX_SLUG\$" "$REPO_ROOT/games/$REMIX_SLUG/forge-log.md" \
    || die "the remix's log is not about the remix"
[[ "$(grep -c '^# Forge log:' "$REPO_ROOT/games/$REMIX_SLUG/forge-log.md")" -eq 1 ]] \
    || die "the remix inherited the parent's log"
say "remix: parent=$SLUG, template inherited, own log and record"

# And it is a real game, built from the parent's code.
[[ -f "$REPO_ROOT/dist/$REMIX_SLUG-sd.zip" ]] || die "the remix produced no zip"
python3 "$REPO_ROOT/scripts/check-dol.py" "$REPO_ROOT/dist/$REMIX_SLUG/boot.dol"

say "forge list:"
node "$REPO_ROOT/forge/cli.js" list | sed 's/^/    /'
listing="$(node "$REPO_ROOT/forge/cli.js" list)"
grep -q "$SLUG" <<<"$listing"       || die "list does not mention the parent"
grep -q "$REMIX_SLUG" <<<"$listing" || die "list does not mention the remix"
grep -q "$SLUG" <<< "$(grep "$REMIX_SLUG" <<<"$listing")" \
    || die "the remix's row does not show its parent"

say "PASS -- game.json, remix and list all agree"

# --- and the negative half: no description.md must FAIL the run ---------------
#
# A required output nobody has watched fail is not required. This reuses the
# same stub with the description suppressed, so the ONLY difference from the
# passing run above is the missing paragraph.

say "now checking that a missing description.md fails the run"
rm -rf "$REPO_ROOT/games/$SLUG" "$REPO_ROOT/dist/$SLUG" "$REPO_ROOT/dist/$SLUG-sd.zip"
rm -f "$work/count"

set +e
FORGE_CLAUDE_CMD="$work/claude" \
FORGE_SMOKE_STATE="$work/count" \
FORGE_SMOKE_NO_DESCRIPTION=1 \
    node "$REPO_ROOT/forge/cli.js" "$PROMPT" --force --headless >"$work/stdout2" 2>"$work/stderr2"
nodesc_status=$?
set -e

[[ $nodesc_status -ne 0 ]] \
    || die "forge SUCCEEDED with no description.md; the requirement is not enforced"
grep -q 'description.md is missing' "$work/stderr2" \
    || { cat "$work/stderr2" >&2; die "forge failed, but not because of description.md"; }
[[ ! -f "$REPO_ROOT/dist/$SLUG-sd.zip" ]] \
    || die "forge packaged a zip despite having no description"
say "correctly refused: exit $nodesc_status, and nothing was packaged"

# "Failed runs keep their folder + log but are marked."
failed_json="$REPO_ROOT/games/$SLUG/game.json"
[[ -f "$failed_json" ]] || die "a failed run left no game.json"
[[ "$(read_field "$failed_json" status)" = "failed" ]] \
    || die "a failed run recorded status $(read_field "$failed_json" status)"
[[ -d "$REPO_ROOT/games/$SLUG" ]] || die "a failed run removed its folder"
[[ -s "$REPO_ROOT/games/$SLUG/forge-log.md" ]] || die "a failed run removed its log"
# Still accurate, not merely marked.
[[ "$(read_field "$failed_json" prompt)" = "$PROMPT" ]] \
    || die "a failed run recorded the wrong prompt"
say "failed run: status failed, folder and log kept, record still accurate"

say "forge list, with one failed game:"
node "$REPO_ROOT/forge/cli.js" list | sed 's/^/    /'
grep -q 'failed' < <(node "$REPO_ROOT/forge/cli.js" list) \
    || die "list does not show the failed game as failed"

say "PASS -- description.md is required in both directions"

# --- Prompt 19: both paths produce the same game -----------------------------
#
# Everything above drives the agent with `claude -p`. The default is now the
# Agent SDK, so this forges the SAME prompt down BOTH paths against the real
# toolchain and diffs the results.
#
# Identical generated C from two LIVE runs of a non-deterministic model is not
# achievable, and with two different tool surfaces it is not the right target
# either. So the model is taken out: each path gets a stub that makes the same
# fixed edit, and then the two games must be byte-identical. That is a stronger
# claim than the live one -- any difference in scaffolding, renaming,
# describing, building, packaging or bookkeeping shows up as a diff.
#
# It is testable at all because exactly ONE dependency differs between the two
# wirings. Everything after the agent returns is literally the same code.
#
# The SDK stub is test/forge/fake-sdk.mjs, loaded by path, so this needs neither
# the installed package nor a credential -- but it does drive forge's REAL
# tools, so the jail, the writes and description.md are the real ones.

readonly PARITY_PROMPT="forge parity check one game two paths"
readonly PARITY_SLUG="forge-parity-check-one-game-two-paths"
readonly PARITY_FILE="source/parity.c"
readonly PARITY_BODY='/* written by the parity stub */
int parity_marker(void) { return 19; }
'
readonly PARITY_DESC='Two hungry sharks patrol a narrow pool and the ball between them never slows down. Slide your shark to keep the rally alive, and slip the ball past the far side to score.'

# The headless half: the same stub shape as above, but one fixed edit and no
# deliberate failure -- the loop's repair path is already covered.
#
# IT NEEDS THE GATE BRANCH TOO, and this was the SECOND copy of that bug. The
# stub above counts turns, so the gate eating one made the run fail loudly.
# This one does not count anything -- it just writes -- so the gate calling it
# wrote `description.md` and `source/parity.c` into the REPOSITORY ROOT, where
# the gate runs because no game directory exists yet. Untracked, silent, and
# against CLAUDE.md's rule about writing to the repo root. Found by `git
# status` after the stage finally went green, which is why it is worth saying
# out loud: fixing the first copy of a shared-seam bug is not fixing the bug.
cat >"$work/claude-parity" <<STUB
#!/usr/bin/env bash
set -euo pipefail

# Answer the content gate without writing anything. See the long note on the
# stub above for why this is here and what it costs to leave out.
asked=""
prev=""
for arg in "\$@"; do
    if [ "\$prev" = "-p" ]; then
        asked="\$arg"
        break
    fi
    prev="\$arg"
done
case "\$asked" in
    "# Is this request something we can build?"*)
        echo "VERDICT: allow"
        echo "REASON: a parity check prompt, allowed by the stub"
        exit 0
        ;;
esac

mkdir -p "\$(dirname "$PARITY_FILE")"
printf '%s' '$PARITY_BODY' >"$PARITY_FILE"
printf '%s\n' '$PARITY_DESC' >description.md
printf '{"type":"result","subtype":"success","is_error":false,'
printf '"result":"made the parity edit","total_cost_usd":0,"num_turns":1,'
printf '"session_id":"forge-parity","permission_denials":[]}\n'
STUB
chmod +x "$work/claude-parity"

# The SDK half: the same edit, expressed as calls to forge's own tools.
parity_script="$(python3 - <<PY
import json
print(json.dumps([
    {"tool": "list_files", "args": {}},
    {"tool": "write_file", "args": {"path": "$PARITY_FILE", "content": """$PARITY_BODY"""}},
    {"tool": "done", "args": {"description": "$PARITY_DESC"}},
]))
PY
)"

templates_before="$(git -C "$REPO_ROOT" status --porcelain --untracked-files=all -- templates/ 2>/dev/null || echo UNAVAILABLE)"

say "forging \"$PARITY_PROMPT\" twice: once --headless, once via the Agent SDK"

set +e
FORGE_CLAUDE_CMD="$work/claude-parity" \
    node "$REPO_ROOT/forge/cli.js" "$PARITY_PROMPT" --force --headless \
    >"$work/parity-headless.out" 2>"$work/parity-headless.err"
headless_status=$?
set -e
[[ $headless_status -eq 0 ]] \
    || { cat "$work/parity-headless.err" >&2; die "the --headless parity run exited $headless_status"; }

# Copied aside: both runs use the same prompt and therefore the same slug, so
# the second --force would otherwise replace the first.
cp -R "$REPO_ROOT/games/$PARITY_SLUG" "$work/game-headless"

set +e
FORGE_SDK_MODULE="$REPO_ROOT/test/forge/fake-sdk.mjs" \
FORGE_ZOD_MODULE="$REPO_ROOT/test/forge/fake-zod.mjs" \
FORGE_FAKE_SCRIPT="$parity_script" \
    node "$REPO_ROOT/forge/cli.js" "$PARITY_PROMPT" --force \
    >"$work/parity-sdk.out" 2>"$work/parity-sdk.err"
sdk_status=$?
set -e
[[ $sdk_status -eq 0 ]] \
    || { cat "$work/parity-sdk.err" >&2; die "the Agent SDK parity run exited $sdk_status"; }
cp -R "$REPO_ROOT/games/$PARITY_SLUG" "$work/game-sdk"

# THE DONE-WHEN. forge-log.md and game.json are excluded because they are
# forge's own record of the run rather than the game: the log is SUPPOSED to
# differ (it names the path and lists the tool calls) and game.json carries a
# createdAt. Everything else -- every source file, the Makefile, the icon, the
# description, the rest of meta.xml -- must match byte for byte.
#
# meta.xml's <release_date> is a build timestamp that scaffold.js stamps from
# the clock, so it differs between ANY two runs and says nothing about the path.
# It is normalised rather than the file excluded, because the rest of meta.xml
# -- the name, the coder, both descriptions -- is exactly the kind of thing that
# must match and the kind of thing an excluded file would hide. The first run of
# this check found this and nothing else, which is the answer it was built to
# give.
normalise_stamp() {
    sed -i.bak -E 's#<release_date>[0-9]+</release_date>#<release_date>STAMP</release_date>#' \
        "$1/meta.xml"
    rm -f "$1/meta.xml.bak"
}
normalise_stamp "$work/game-headless"
normalise_stamp "$work/game-sdk"

if ! diff -r -x forge-log.md -x game.json "$work/game-headless" "$work/game-sdk" >"$work/parity.diff" 2>&1; then
    cat "$work/parity.diff" >&2
    die "the two paths produced different games"
fi
say "the two game directories are identical, byte for byte"

# The stamp really was the only thing normalised: both files must still carry a
# real one, or the sed above could be hiding an empty meta.xml.
for tree in "$work/game-headless" "$work/game-sdk"; do
    grep -q '<release_date>STAMP</release_date>' "$tree/meta.xml" \
        || die "$tree/meta.xml has no <release_date> to normalise"
    grep -q '<coder>' "$tree/meta.xml" || die "$tree/meta.xml looks empty"
done

# And the diff can actually fail, or the comparison above proves nothing.
printf '/* a difference */\n' >>"$work/game-sdk/$PARITY_FILE"
if diff -r -x forge-log.md -x game.json "$work/game-headless" "$work/game-sdk" >/dev/null 2>&1; then
    die "diff cannot tell two different games apart; the comparison above is vacuous"
fi
say "negative control: diff does notice a one-line difference"

# game.json must agree on everything except what cannot be the same.
#
# THREE EXCLUSIONS, NOT ONE, AND THE TWO NEW ONES ARE NOT A WEAKENING.
#
# This started as "everything except createdAt". Then `costUsd` and `tokens`
# were added to the record, and they measure THE INVOCATION rather than the
# game -- which is precisely what this stage makes different on purpose: the
# headless path is driven by a stub that costs nothing, and the SDK path makes
# a real model call. So the comparison could only ever fail, and the first run
# of this opt-in stage since those fields landed duly reported
# `costUsd: headless=0 sdk=0.42`.
#
# Excluding a field is how a parity check goes vacuous, so each excluded key
# must still be PRESENT in both records. Dropping `tokens` from the writer
# entirely would otherwise sail through here.
python3 - "$work/game-headless/game.json" "$work/game-sdk/game.json" <<'PY'
import json, sys
a, b = (json.load(open(p)) for p in sys.argv[1:3])
if list(a) != list(b):
    sys.exit(f"game.json key order differs: {list(a)} vs {list(b)}")

# What the run cost is not what the run MADE.
EXCLUDED = {"createdAt", "costUsd", "tokens"}

for key in EXCLUDED:
    for name, rec in (("headless", a), ("sdk", b)):
        if key not in rec:
            sys.exit(f"game.json {key} is missing from the {name} record; "
                     f"it is excluded from the parity comparison, so its "
                     f"absence would otherwise go unnoticed")

for key in a:
    if key in EXCLUDED:
        continue
    if a[key] != b[key]:
        sys.exit(f"game.json {key}: headless={a[key]!r} sdk={b[key]!r}")
if a["status"] != "ok":
    sys.exit(f"status is {a['status']}, expected ok")
print(f"game.json agrees on all {len(a) - 1} fields but createdAt")
PY

# The logs are the one place the two are SUPPOSED to differ -- and the SDK log
# carries evidence the headless path cannot produce: the individual tool calls.
sdk_log="$work/game-sdk/forge-log.md"
grep -q '^## 1\. agent-sdk -- initial' "$sdk_log" \
    || die "the SDK run's log does not say which path drove it"
grep -q '^## 1\. claude -p -- initial' "$work/game-headless/forge-log.md" \
    || die "the headless run's log does not say which path drove it"
grep -q '\*\*Tool calls (3):\*\*' "$sdk_log" \
    || die "the SDK log records no tool calls"
grep -q 'called `done`' "$sdk_log" \
    || die "the SDK log does not show the agent calling done"
say "each log names its own path; the SDK log lists 3 tool calls"

# The jail held: the agent could READ templates/common, and nothing there moved.
#
# Compared against a BASELINE rather than against clean, because several
# sessions work in this checkout at once and a tree already dirty in templates/
# would otherwise read as the agent having edited the shared engine.
templates_after="$(git -C "$REPO_ROOT" status --porcelain --untracked-files=all -- templates/ 2>/dev/null || echo UNAVAILABLE)"
if [[ "$templates_before" = "UNAVAILABLE" ]]; then
    say "NOTE: not a git checkout, so the templates/ guard is off for this run"
elif [[ "$templates_after" != "$templates_before" ]]; then
    diff <(echo "$templates_before") <(echo "$templates_after") >&2 || true
    die "templates/ changed during the SDK run"
else
    say "templates/ is unchanged -- read-only by construction on this path"
fi

say "PASS -- both paths produce the same game from the same prompt"
say "the games are at games/$SLUG/ and games/$PARITY_SLUG/ -- delete them when done"

# --- Prompt 20: the self-review -------------------------------------------
#
# Two halves, and only one of them can run unattended on this machine.
#
# scripts/preview.sh is checked for its CONTRACT rather than for screenshots:
# on macOS it exits 3 because Dolphin reads the DOL and never starts the
# emulated machine (its header lists the six things that were tried). Exit 3 is
# the documented answer, so that is what this asserts -- and if capture ever
# starts working, this section notices, because exit 0 is handled too.
#
# The review itself needs the model, so it is NOT run here: smoke.sh is meant
# to cost nothing. `forge review <slug> <png>` is exercised by hand; the loop
# around it -- verdict parsing, one revise pass, the log entry -- is covered by
# test/forge/review.test.js against fakes.

say "checking scripts/preview.sh against the real Dolphin"

parity_dol="$REPO_ROOT/games/$PARITY_SLUG/$PARITY_SLUG.dol"
[[ -f "$parity_dol" ]] || die "no DOL at $parity_dol to preview"

set +e
PREVIEW_SECONDS=4 "$REPO_ROOT/scripts/preview.sh" "$parity_dol" \
    >"$work/preview.out" 2>"$work/preview.err"
preview_status=$?
set -e

case "$preview_status" in
    0)
        # Capture started working. Say so loudly -- it would mean the standing
        # note in CLAUDE.md is out of date and the fallback is no longer the
        # only route.
        shots=$(grep -c '\.png$' "$work/preview.out" || true)
        [[ "$shots" -ge 1 ]] || die "preview.sh exited 0 but printed no screenshots"
        say "CAPTURE NOW WORKS -- $shots screenshot(s). Update CLAUDE.md and preview.sh's header."
        for shot in $(cat "$work/preview.out"); do
            [[ -f "$shot" ]] || die "preview.sh printed $shot, which does not exist"
        done
        say "every printed path exists"
        ;;
    3)
        # Exit 3 now has TWO documented shapes, and this accepts either --
        # but never a bare "it didn't work", which is what this whole script
        # exists to replace.
        #
        #   DECLINED  preview.sh did not launch Dolphin at all. Added by
        #             `fix(preview): stop launching an emulator that cannot
        #             succeed and will not exit`, because the process it leaves
        #             behind never exits and `make test` once left fifty of
        #             them. It must still say so, and say how to override.
        #   TRIED     it launched Dolphin and got no frames. Then the
        #             emulator's own log has to be on the record, or the
        #             failure is undiagnosable.
        #
        # This assertion asked only for TRIED and so went red for two prompts
        # after the decline landed -- found in Prompt 29, which is the first
        # time this opt-in stage was run since. The same reason the game.json
        # key list above went stale: a pin nobody runs is not a pin.
        if grep -q 'FORGE_PREVIEW=1' "$work/preview.err"; then
            grep -q 'not attempting a capture' "$work/preview.err" \
                || die "exit 3 declined without saying it declined"
            say "exit 3 as documented: preview.sh declined to launch Dolphin, and said why"
        else
            grep -q "the emulator's own log" "$work/preview.err" \
                || die "exit 3 without the emulator's log; the failure is undiagnosable"
            grep -q 'review <slug>' "$work/preview.err" \
                || die "exit 3 without naming the fallback"
            say "exit 3 as documented, with the emulator's log and the fallback named"
        fi
        ;;
    *)
        cat "$work/preview.err" >&2
        die "preview.sh exited $preview_status, which is neither 0 nor the documented 3"
        ;;
esac

# Whatever happened, it must not have touched the real Dolphin's settings --
# -u gives it a private user folder, and this is the check on that.
real_dolphin_config="$HOME/Library/Application Support/Dolphin/Config/Dolphin.ini"
if [[ -f "$real_dolphin_config" ]]; then
    grep -q 'DumpFrames' "$real_dolphin_config" \
        && die "preview.sh wrote frame-dump settings into your real Dolphin config"
    say "your own Dolphin config is untouched"
fi

# And `forge review` must refuse the things it should refuse, which costs
# nothing because none of these reach the model.
set +e
node "$REPO_ROOT/forge/cli.js" review >"$work/rev1.out" 2>&1; r1=$?
node "$REPO_ROOT/forge/cli.js" review "$PARITY_SLUG" notes.txt >"$work/rev2.out" 2>&1; r2=$?
node "$REPO_ROOT/forge/cli.js" review no-such-game-at-all >"$work/rev3.out" 2>&1; r3=$?
set -e
[[ $r1 -ne 0 ]] || die "forge review with no game should fail"
[[ $r2 -ne 0 ]] || die "forge review should refuse a non-PNG"
[[ $r3 -ne 0 ]] || die "forge review should refuse a game with no record"
grep -q 'PNG screenshots' "$work/rev2.out" || die "the non-PNG refusal does not say why"
grep -q 'no game.json' "$work/rev3.out" || die "the missing-record refusal does not say why"
say "forge review refuses no game, a non-PNG, and a game with no record"

say "PASS -- preview contract and review argument handling"

# ===========================================================================
# A FORGE RUN AT --target ps1, WHICH IS PROMPT 30'S DONE-WHEN.
#
# "A forge run with target=ps1 produces a .cue that boots in DuckStation."
# This stage is the first half of that sentence, end to end: the real CLI, the
# real preparer, the real CMake build in the real container, the real
# packaging. Only the agent is a stub.
#
# It belongs here rather than in test/forge/cli-args.test.js for the reason
# the --target block above spells out at length: a --dry-run acceptance case
# is NOT free, because run.js calls the content gate before the dry-run
# short-circuit. That mistake was made twice -- once when the flag was added,
# and again in Prompt 30, which is why that note is now this long.
#
# The same stub drives it. It breaks source/main.c with an #error and then
# removes it, and a PS1 game has a source/main.c like any other, so the repair
# loop is exercised on CMake output exactly as it is on make output. That is
# worth having: the compiler log a PS1 failure produces is ninja's and
# mipsel-none-elf-gcc's, not make's and powerpc-eabi's, and nothing else here
# proves forge can read it.
# ===========================================================================
readonly PS1_PROMPT="forge smoke test a playstation arena"
readonly PS1_SLUG="forge-smoke-test-a-playstation-arena"

say "forging \"$PS1_PROMPT\" --target ps1 (two PS1 builds; give it a few minutes)"
rm -f "$work/count"

set +e
FORGE_CLAUDE_CMD="$work/claude" \
FORGE_SMOKE_STATE="$work/count" \
    node "$REPO_ROOT/forge/cli.js" "$PS1_PROMPT" --target ps1 --force --headless \
    >"$work/ps1.out" 2>"$work/ps1.err"
ps1_status=$?
set -e

cat "$work/ps1.out"
[[ -s "$work/ps1.err" ]] && cat "$work/ps1.err" >&2

[[ $ps1_status -eq 0 ]] || die "a ps1 forge exited $ps1_status; expected it to recover and succeed"

# The record says which console, so a later remix inherits it.
ps1_json="$REPO_ROOT/games/$PS1_SLUG/game.json"
[[ -f "$ps1_json" ]] || die "no game.json at $ps1_json"
[[ "$(read_field "$ps1_json" target)" = "ps1" ]] \
    || die "target is $(read_field "$ps1_json" target), expected ps1"
say "game.json: target is ps1"

# IT CAME FROM THE PS1 TREE, not from templates/. A CMakeLists.txt is the
# cheapest proof: templates/top-down has a Makefile and no CMakeLists, so this
# file cannot be here unless templateRootFor() sent the copy to the right tree.
[[ -f "$REPO_ROOT/games/$PS1_SLUG/CMakeLists.txt" ]] \
    || die "games/$PS1_SLUG has no CMakeLists.txt -- it was copied from the wrong template tree"
[[ ! -f "$REPO_ROOT/games/$PS1_SLUG/Makefile" ]] \
    || die "games/$PS1_SLUG has a Makefile -- it was copied from the Wii template tree"
say "the game was scaffolded from templates-ps1/"

# THE ARTIFACT, PARSED. A run that exits 0 having produced a cue which names a
# disc image that is not there is exactly the failure check-psx.py exists for.
ps1_cue="$REPO_ROOT/dist/$PS1_SLUG/ps1/$PS1_SLUG.cue"
[[ -f "$ps1_cue" ]] || die "no .cue at $ps1_cue"
python3 "$REPO_ROOT/scripts/check-psx.py" "$ps1_cue" \
    || die "the forged .cue did not pass check-psx.py"

# And the package forge printed, which is what a player downloads.
ps1_zip="$REPO_ROOT/dist/$PS1_SLUG-ps1.zip"
[[ -f "$ps1_zip" ]] || die "no $ps1_zip -- did runPackage drop the target again?"
grep -q 'STOCK PLAYSTATION CANNOT BOOT' \
    <(unzip -p "$ps1_zip" "$PS1_SLUG/README.txt") \
    || die "the packaged README does not state the stock-console limit"
say "dist/$PS1_SLUG-ps1.zip: disc image parsed, README states the limit"

# The repair loop really did run on a CMake failure, rather than the stub
# happening to succeed first time.
ps1_log="$REPO_ROOT/games/$PS1_SLUG/forge-log.md"
[[ -f "$ps1_log" ]] || die "no forge-log.md for the ps1 run"
grep -q 'forge-smoke.sh broke this on purpose' "$ps1_log" \
    || die "the ps1 forge-log does not show the deliberate CMake failure -- the repair loop was never exercised"
say "the repair loop read a mipsel-none-elf compiler log and fixed it"

say "PASS -- a forge run at --target ps1 produces a verified .cue"
