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

readonly SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"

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
cat >"$work/claude" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail

state="${FORGE_SMOKE_STATE:?FORGE_SMOKE_STATE is not set}"
count=$(( $(cat "$state" 2>/dev/null || echo 0) + 1 ))
echo "$count" >"$state"

marker='#error forge-smoke.sh broke this on purpose'

# The instructions arrive as the argument after -p. Saved so the test can check
# that the repair call was actually told what the compiler said.
prev=""
for arg in "$@"; do
    if [ "$prev" = "-p" ]; then
        printf '%s' "$arg" >"${state}.instructions.${count}"
        break
    fi
    prev="$arg"
done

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
    node "$REPO_ROOT/forge/cli.js" "$PROMPT" --force >"$work/stdout" 2>"$work/stderr"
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
# Exactly the seven specified keys, in order.
python3 - "$game_json" <<'PY'
import json, sys
want = ["slug", "title", "prompt", "template", "parent", "createdAt", "status"]
got = list(json.load(open(sys.argv[1])).keys())
if got != want:
    sys.exit(f"game.json keys are {got}, expected {want}")
print(f"game.json: {len(got)} keys in order, status ok")
PY

# A remix of it, through the same stub.
readonly REMIX_PROMPT="give the smoke test two extra lanes"
readonly REMIX_SLUG="give-the-smoke-test-two-extra-lanes"
say "remixing $SLUG"
rm -f "$work/count"
set +e
FORGE_CLAUDE_CMD="$work/claude" FORGE_SMOKE_STATE="$work/count" \
    node "$REPO_ROOT/forge/cli.js" remix "$SLUG" "$REMIX_PROMPT" --force \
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
    node "$REPO_ROOT/forge/cli.js" "$PROMPT" --force >"$work/stdout2" 2>"$work/stderr2"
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
node "$REPO_ROOT/forge/cli.js" list | grep -q 'failed' \
    || die "list does not show the failed game as failed"

say "PASS -- description.md is required in both directions"
say "the game is at games/$SLUG/ -- delete it when you are done with it"
