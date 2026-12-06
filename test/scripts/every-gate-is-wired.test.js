/*
 * Every scripts/check-* is actually CALLED by something that can block a merge.
 *
 * WHY THIS FILE EXISTS, and it is a measured hole rather than a hypothetical.
 * scripts/check-cdn-pins.sh was written, reviewed, committed and then sat
 * there calling nothing: twenty-one of the twenty-two check scripts were
 * invoked by scripts/smoke.sh and that one was not, so the repository's only
 * supply-chain gate on its CDN assets had never run in CI or locally. It was
 * found by reading, which is the wrong mechanism -- nothing failed, and
 * nothing could have.
 *
 * A gate that is not called is indistinguishable from a gate that passes. The
 * fix for the one script is to wire it; the fix for the CLASS is this test,
 * so the NEXT check script cannot be born dead.
 *
 * THE RULE, NOT THE DEFECT. This does not test that check-cdn-pins.sh
 * specifically is wired -- that would encode the one failure that already
 * happened and catch none of its successors. It enumerates the scripts and
 * requires each to be reachable from a gate.
 *
 * THE FILE LIST COMES FROM GIT. `readdirSync` would also see build leftovers,
 * editor backups and a half-written script that is not committed, so the test
 * would demand wiring for files CI has never heard of -- and miss nothing in
 * exchange. `git ls-files` is the set CI checks out.
 *
 * WHAT COUNTS AS WIRED is deliberately broader than smoke.sh alone. Most of
 * these are called from scripts/smoke.sh; check-n64-boot.sh is called from
 * smoke.sh AND named in ci.yml; a future one might be invoked from the
 * Makefile or by another check script that smoke.sh calls. All of those are
 * genuinely reachable from a merge-blocking gate, so all of them count. What
 * does NOT count is a mention in a .md file, which is how an unwired script
 * looks wired: check-cdn-pins.sh was referenced by name in CLAUDE.md,
 * CHANGELOG.md and an HTML comment the entire time it was dead.
 *
 * AND THE TALLY IS ASSERTED, not printed. A version of this whose glob matched
 * nothing would pass every per-script assertion vacuously and report success
 * -- the exact shape of the bug it is here to prevent. So the count of
 * discovered scripts has a floor.
 *
 * THE BLIND SPOT, NAMED RATHER THAN IMPLIED AWAY. A path-form reference inside
 * a HEREDOC is neither a comment nor a call, so the comment stripper leaves it
 * and `invokes()` counts it. Two exist in the repository today and NEITHER is
 * a false pass, which is why this is a documented limit and not a bug:
 *
 *   - scripts/smoke.sh's python heredoc calls
 *     `spec_from_file_location("chk", "scripts/check-dreamcast.py")`. That is
 *     a GENUINE invocation -- it loads and runs the checker -- so counting it
 *     is correct, and it is the reason `invokes()` must not require a leading
 *     `./` or an interpreter word.
 *   - scripts/check-art-build.sh's heredoc emits a C comment naming
 *     `scripts/check-art-build.sh`. That is a SELF-reference, and the loop
 *     below skips a script's own file (`relative === script`). Verified by
 *     mutation rather than by reading: delete smoke.sh's call to it and this
 *     test still reports it unwired.
 *
 * What WOULD slip through is script A's heredoc emitting a path-form
 * reference to script B -- B would read as wired by A. No such pair exists;
 * if one is ever added, the fix is to track heredoc ranges in
 * `stripComments` the way a shell parser would. Writing the gap down beats
 * pretending to coverage.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/*
 * Files a gate may be invoked FROM. A check script called by another check
 * script counts, so every one of these is also a potential caller -- which is
 * why the caller set is "the gate entry points plus every check script except
 * the one being tested".
 */
const ENTRY_POINTS = [
    'scripts/smoke.sh',
    'scripts/verify.sh',
    '.github/workflows/ci.yml',
    'Makefile',
];

function gitLsFiles(pattern) {
    return execFileSync('git', ['ls-files', pattern], { cwd: repoRoot, encoding: 'utf8' })
        .split('\n')
        .filter(Boolean);
}

function readIfPresent(relative) {
    try {
        return readFileSync(join(repoRoot, relative), 'utf8');
    } catch {
        return '';
    }
}

/*
 * Comments out, because a MENTION IS NOT A CALL and in this repository the
 * difference is almost invisible: the gates are heavily commented and the
 * comments routinely name the scripts they discuss. smoke.sh talks about
 * check-cdn-pins.sh on two lines before invoking it on a third.
 *
 * The first version of this test searched the raw text and therefore PASSED a
 * mutation that deleted the invocation and left the prose -- which is the
 * precise defect the file was written to catch, reproduced inside the catcher.
 * Found by running that mutation rather than by reading this code.
 *
 * `#` only when it starts a line or follows whitespace, so a `"#g-dl"` in a
 * string survives. Erring toward stripping too little would restore the hole;
 * stripping too much makes a wired script look unwired, which fails loudly and
 * sends a human to look. That direction is the safe one.
 */
function stripComments(text) {
    return text
        .split('\n')
        .map((line) => line.replace(/(^|\s)#.*$/, '$1'))
        .join('\n');
}

/*
 * A call, not a name. Every invocation in this repo is path-prefixed --
 * `./scripts/check-x.sh`, `python3 scripts/check-x.py` -- and sits at a
 * command position, while the prose uses the bare basename. Requiring the
 * path is what separates them.
 */
function invokes(text, base) {
    const escaped = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(
        String.raw`(?:^|[\s;&|(=$"'])(?:\./)?scripts/${escaped}(?:[\s;&|)"']|$)`,
        'm',
    ).test(text);
}

const checkScripts = gitLsFiles('scripts/check-*');

test('git ls-files finds the check scripts at all', () => {
    /*
     * The floor, not an exact count: this must not need editing every time a
     * console is added. Twenty-two existed when this was written, so a result
     * in single figures means the enumeration broke rather than that somebody
     * deleted gates.
     */
    assert.ok(
        checkScripts.length >= 15,
        `expected at least 15 scripts/check-* files, found ${checkScripts.length}: `
        + `${checkScripts.join(', ') || '(none)'} -- if this is right, the gates were `
        + 'deleted; if it is not, the enumeration is broken and every assertion below '
        + 'is vacuous',
    );
});

test('every scripts/check-* is invoked by something that can block a merge', () => {
    const sources = new Map();
    for (const relative of [...ENTRY_POINTS, ...checkScripts]) {
        sources.set(relative, stripComments(readIfPresent(relative)));
    }

    const unwired = [];
    const wiring = [];

    for (const script of checkScripts) {
        const base = script.slice('scripts/'.length);
        const callers = [];

        for (const [relative, text] of sources) {
            // A script does not wire itself.
            if (relative === script || !text) continue;
            if (invokes(text, base)) callers.push(relative);
        }

        if (callers.length === 0) unwired.push(base);
        else wiring.push(`${base} <- ${callers.join(', ')}`);
    }

    assert.deepEqual(
        unwired,
        [],
        'these check scripts are not called by any gate, so they cannot fail and '
        + `cannot block a merge: ${unwired.join(', ')}\n`
        + 'Wire each into scripts/smoke.sh (or ci.yml, or another check script that '
        + 'smoke.sh calls). A mention in a .md file does not count -- that is exactly '
        + 'how check-cdn-pins.sh looked wired while it was dead.\n'
        + `For reference, the ones that ARE wired:\n  ${wiring.join('\n  ')}`,
    );
});

test('every test/<dir>/ holding a *.test.js is collected by make test', () => {
    /*
     * THE SAME BUG AS THIS FILE'S SUBJECT, WITH A DIFFERENT NOUN, and it bit
     * one prompt after the file was written.
     *
     * `make test` runs `node --test $(JS_TESTS)`, and JS_TESTS is a hand-kept
     * list of per-directory wildcards -- FORGE_TESTS, SERVER_TESTS and so on.
     * A new directory under test/ is therefore collected by NOTHING until
     * somebody adds a variable for it. Prompt 43 added test/docs/, its test
     * passed locally when run directly, and the full suite reported success
     * having never opened the file: 2377 tests, none of them that one.
     *
     * A test that is not collected is indistinguishable from a test that
     * passes -- the sentence this whole file exists for, applied to itself.
     *
     * Keyed on the DIRECTORY rather than on each file, because that is where
     * the wiring lives: within a listed directory the wildcard picks up new
     * files automatically, so the per-file version would be noise. And the
     * Makefile is read as text rather than by running make, since `make -n`
     * would need the C toolchain targets to resolve.
     *
     * IT SEES ONLY WHAT GIT SEES, which is deliberate and worth knowing
     * before trusting a green run. `git ls-files` lists TRACKED files, so a
     * brand-new test directory is invisible here until it is staged -- and
     * while it is invisible this assertion passes. That is the right boundary
     * (CI checks out tracked files and nothing else, so an unstaged directory
     * cannot break CI either) and it cost real time to notice: a mutation
     * deleting DOCS_TESTS from the JS_TESTS line passed, twice, because the
     * directory it was about had not been `git add`ed yet. The guard was
     * sound; the probe was blind.
     */
    const makefile = readIfPresent('Makefile');
    assert.ok(makefile.length > 0, 'Makefile was not readable');

    const jsTests = /^JS_TESTS\s*:=([\s\S]*?)(?=^\S|\n\n)/m.exec(makefile);
    assert.ok(jsTests, 'could not find the JS_TESTS assignment in the Makefile');
    const collected = jsTests[1];

    const dirs = [...new Set(
        gitLsFiles('test/*/*.test.js').map((p) => p.split('/')[1]),
    )].sort();

    assert.ok(
        dirs.length >= 5,
        `expected several test/<dir>/ directories, found ${dirs.length} -- the`
        + ' enumeration has broken and this assertion proves nothing',
    );

    const uncollected = dirs.filter((dir) => {
        /*
         * A directory counts as collected when some variable on the JS_TESTS
         * line expands from it. The variables are named after the directory
         * but not uniformly -- `scripts/` is SCRIPT_TESTS, singular -- so the
         * match is made against the WILDCARD each variable is defined by,
         * which names the directory exactly.
         */
        const defined = new RegExp(
            String.raw`^(\w+)\s*:=\s*\$\(wildcard \$\(TEST_DIR\)/${dir}/\*\.test\.js\)`,
            'm',
        ).exec(makefile);
        if (!defined) return true;
        return !new RegExp(String.raw`\$\(${defined[1]}\)`).test(collected);
    });

    assert.deepEqual(
        uncollected,
        [],
        `these directories hold *.test.js files that \`make test\` never runs: `
        + `${uncollected.join(', ')}\n`
        + 'Add `NAME_TESTS := $(wildcard $(TEST_DIR)/<dir>/*.test.js)` to the Makefile, '
        + 'put $(NAME_TESTS) on the JS_TESTS line, and give it an empty-glob guard '
        + 'beside the others in the test-js recipe.',
    );
});

test('a MENTION does not count as a call -- the control, on real bytes', () => {
    /*
     * The test this file would be worthless without, and it is not
     * hypothetical: the first version of the check above searched raw text and
     * passed a mutation that deleted smoke.sh's invocation while leaving the
     * two comment lines that discuss it. A detector that cannot tell prose
     * from a command reports every documented gate as wired.
     *
     * So the distinction is asserted on the actual file rather than on a
     * fixture. smoke.sh really does contain both forms for check-cdn-pins.sh:
     * prose naming the bare basename, and one `./scripts/check-cdn-pins.sh`.
     * Remove the command and this must flip to unwired.
     */
    const smoke = readIfPresent('scripts/smoke.sh');
    assert.ok(smoke.length > 0, 'scripts/smoke.sh was not readable');

    const stripped = stripComments(smoke);

    // A real invocation is detected.
    assert.ok(
        invokes(stripped, 'check-cdn-pins.sh'),
        'scripts/smoke.sh should invoke check-cdn-pins.sh -- if that call moved, '
        + 'update this control to a script smoke.sh does call',
    );

    // And with the command removed, the surviving prose must NOT satisfy it.
    const withoutCall = stripComments(smoke.replace(/^\s*\.\/scripts\/check-cdn-pins\.sh.*$/m, ''));
    assert.ok(
        /check-cdn-pins\.sh/.test(smoke.replace(/^\s*\.\/scripts\/check-cdn-pins\.sh.*$/m, '')),
        'this control assumes smoke.sh mentions check-cdn-pins.sh in prose as well as '
        + 'calling it; it no longer does, so pick another script for the control',
    );
    assert.equal(
        invokes(withoutCall, 'check-cdn-pins.sh'),
        false,
        'removing the invocation left the detector satisfied, so a MENTION counts as a '
        + 'call and the wiring check above cannot catch an unwired gate -- which is '
        + 'exactly the bug this whole file exists to prevent',
    );

    // The entry points must be non-empty, or the loop above is vacuous.
    const present = ENTRY_POINTS.filter((relative) => readIfPresent(relative).length > 0);
    assert.ok(
        present.includes('scripts/smoke.sh'),
        `readable entry points: ${present.join(', ') || 'none'}`,
    );
});

/*
 * Shell functions in the gate entry points, and the hole this closes is one
 * level up from the one above.
 *
 * `invokes()` is satisfied by a path-form call ANYWHERE in an entry point --
 * including inside a shell function that nothing ever calls. So a check
 * script can be invoked from a dead function and the wiring test above passes
 * while the gate never runs, which is precisely the failure
 * check-cdn-pins.sh demonstrated, reached by a different route.
 *
 * FOUND BY PROBE, NOT BY READING. Prompt 41 wrapped the frame oracle's
 * controls in a function -- the first function in stage 4, where every other
 * entry is a bare `./scripts/x.sh` line -- and deleting the single line that
 * CALLS it left the wiring test green. Every one of smoke.sh's functions is
 * reachable today, so nothing is broken; this is here so that stays true, and
 * because wiring a gate is the first moment it can fail.
 */
test('every shell function in a gate entry point is actually called', () => {
    const shellEntryPoints = ENTRY_POINTS.filter((p) => p.endsWith('.sh'));
    assert.ok(
        shellEntryPoints.length > 0,
        'no shell entry points were found, so this test checks nothing',
    );

    let examined = 0;
    for (const relative of shellEntryPoints) {
        const text = readIfPresent(relative);
        if (!text) continue;
        const stripped = stripComments(text);

        const defined = [...stripped.matchAll(/^([a-z_][a-z0-9_]*)\(\)\s*\{/gm)]
            .map((m) => m[1]);
        assert.ok(
            defined.length > 0,
            `${relative} defines no functions, which is unexpected enough to be `
            + 'a sign this parse has broken rather than a fact about the file',
        );

        for (const fn of defined) {
            /*
             * A call is the name at a command position and NOT followed by
             * `(`, which is what separates `screenshot_oracle_controls` from
             * `screenshot_oracle_controls() {`.
             */
            const called = new RegExp(
                String.raw`(?:^|[\s;&|(])${fn}(?![\w(])`,
                'm',
            ).test(stripped);
            assert.ok(
                called,
                `${relative} defines ${fn}() and never calls it. Everything `
                + 'inside it is dead, so any check script invoked from there '
                + 'satisfies the wiring test above while never running -- '
                + 'which is indistinguishable from a gate that passes.',
            );
            examined += 1;
        }
    }

    assert.ok(
        examined >= 20,
        `only ${examined} functions were examined across ${shellEntryPoints.length} `
        + 'entry points; smoke.sh alone defines far more than that, so the scan '
        + 'is broken and this test is passing over nothing',
    );
});
