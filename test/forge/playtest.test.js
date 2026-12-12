/*
 * Prompt 57: the play-test loop -- find the game, play it, tell the agent what
 * broke, count the plays, and tell the reviewer how the last one ended.
 *
 * The two fixtures are REAL output, not invented: toolchain/playtest-godot.sh
 * run over templates-godot/stealth with the official Godot 4.7.2 binary, once
 * as shipped (PASS) and once with missions/campaign.json cut off mid-array
 * (FAIL). A parser tested only against output somebody typed is tested
 * against what they remembered Godot printing.
 *
 * `run` is injected everywhere, so none of this needs Docker or Godot. The
 * script itself is covered in test/scripts/playtest-godot.test.js.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    findPlaytestable, parsePlaytest, playtestReport, runPlaytest,
} from '../../forge/playtest.js';
import { createTools } from '../../forge/tools.js';
import { milestonePullBody, playtestSection } from '../../forge/studio-report.js';

const PASS_OUTPUT = readFileSync('test/fixtures/playtest-pass.txt', 'utf8');
const FAIL_OUTPUT = readFileSync('test/fixtures/playtest-fail.txt', 'utf8');

function scratch() {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'quovel-playtest-')));
    test.after(() => rmSync(root, { recursive: true, force: true }));
    return root;
}

/** A Godot game at `dir`, with or without a self-test. */
function godotGame(dir, { selftest = true } = {}) {
    mkdirSync(join(dir, 'tests'), { recursive: true });
    writeFileSync(join(dir, 'project.godot'), 'config_version=5\n');
    if (selftest) writeFileSync(join(dir, 'tests', 'selftest.gd'), 'extends SceneTree\n');
}

/* -------------------------------------------------------------- finding it */

test('a game at the root of the checkout is found there', () => {
    const root = scratch();
    godotGame(root);
    assert.deepEqual(findPlaytestable(root), { ok: true, dir: root, rel: '.' });
});

test('a game in a folder is found, a few levels down', () => {
    const root = scratch();
    godotGame(join(root, 'games', 'slack-water'));
    const found = findPlaytestable(root);
    assert.equal(found.ok, true);
    assert.equal(found.rel, join('games', 'slack-water'));
});

test('no game is refused with a sentence that points at run_build', () => {
    const root = scratch();
    mkdirSync(join(root, 'source'));
    const found = findPlaytestable(root);
    assert.equal(found.ok, false);
    assert.match(found.reason, /no project\.godot/);
    assert.match(found.reason, /run_build/);
});

test('two games are refused by name rather than one being guessed', () => {
    /* The toolchain detector's rule: a guess would play the wrong game and
     * report its result as this one's. */
    const root = scratch();
    godotGame(join(root, 'games', 'alpha'));
    godotGame(join(root, 'games', 'beta'));
    const found = findPlaytestable(root);
    assert.equal(found.ok, false);
    assert.match(found.reason, /2 Godot games/);
    assert.match(found.reason, /games\/alpha/);
    assert.match(found.reason, /games\/beta/);
});

test('a game with no self-test is refused, because nothing can play it', () => {
    const root = scratch();
    godotGame(root, { selftest: false });
    const found = findPlaytestable(root);
    assert.equal(found.ok, false);
    assert.match(found.reason, /no tests\/selftest\.gd/);
});

test('build output, dependencies and dot-folders are not searched', () => {
    /* An exported or vendored copy of the game must not make a checkout look
     * like it holds two. */
    const root = scratch();
    godotGame(root);
    godotGame(join(root, 'build', 'copy'));
    godotGame(join(root, 'node_modules', 'copy'));
    godotGame(join(root, '.godot', 'copy'));
    assert.equal(findPlaytestable(root).ok, true);
});

/* ----------------------------------------------------- reading the output */

test('the real PASS output parses as a pass with its mission count', () => {
    const parsed = parsePlaytest(PASS_OUTPUT);
    assert.equal(parsed.passed, true);
    assert.equal(parsed.missions, 2);
    assert.deepEqual(parsed.failures, []);
});

test('the real FAIL output yields every FAIL line, rules and engine errors alike', () => {
    const parsed = parsePlaytest(FAIL_OUTPUT);
    assert.equal(parsed.passed, false);
    assert.equal(parsed.failures.length, 8);
    assert.ok(parsed.failures.includes('the campaign lists at least one mission'));
    assert.equal(parsed.failures.filter((f) => f.startsWith('engine error:')).length, 5);
});

test('a PASS line beside a FAIL line is not a pass', () => {
    const parsed = parsePlaytest('quovel selftest: PASS (1 missions)\nquovel selftest: FAIL -- x\n');
    assert.equal(parsed.passed, false);
});

test('colour codes are stripped before anything is read', () => {
    const parsed = parsePlaytest('\x1b[92mquovel selftest: PASS (3 missions)\x1b[39m\n');
    assert.equal(parsed.passed, true);
    assert.equal(parsed.missions, 3);
    assert.ok(!parsed.text.includes('\x1b'));
});

/* ---------------------------------------------------------- the report */

test('a failure report leads with the verdict, then rules, then engine errors', () => {
    const parsed = parsePlaytest(FAIL_OUTPUT);
    const report = playtestReport({ ok: false, parsed, rel: '.', attempt: 2, budget: 8 });
    const lines = report.split('\n');
    assert.equal(lines[0], 'PLAYTEST FAILED (play-test 2 of 8) -- .');
    const rules = report.indexOf('3 check(s) failed');
    const engine = report.indexOf('5 engine error(s)');
    const raw = report.indexOf('--- output ---');
    assert.ok(rules > 0 && engine > rules && raw > engine,
        'the failures must come before the raw output, rules before engine errors');
    /* The broken JSON is the root cause here and it is an ENGINE error; the
     * three failed checks are its consequences. */
    assert.match(report, /Start with the FIRST engine error/);
    const rulesOnly = playtestReport({
        ok: false, parsed: parsePlaytest('quovel selftest: FAIL -- a guard is stuck\n'), rel: '.',
    });
    assert.match(rulesOnly, /Fix the FIRST failed check/);
});

test('a pass report says what a pass does NOT prove', () => {
    const report = playtestReport({
        ok: true, parsed: parsePlaytest(PASS_OUTPUT), rel: 'games/x', attempt: 1, budget: 8,
    });
    assert.match(report, /^PLAYTEST PASSED \(play-test 1 of 8\) -- games\/x, 2 mission\(s\) played/);
    assert.match(report, /not how the game looks or feels/);
});

test('a missing cast is said out loud, pass or fail', () => {
    const parsed = parsePlaytest(
        'playtest-godot.sh: note -- the downloaded cast is not present, so people are grey '
        + 'stand-ins\nquovel selftest: PASS (21 missions)\n');
    assert.equal(parsed.castMissing, true);
    assert.match(playtestReport({ ok: true, parsed, rel: '.' }), /does not prove the cast loads/);
});

test('a self-test that died before printing a FAIL line is still a failure, and says so', () => {
    const parsed = parsePlaytest('SCRIPT ERROR: something\n');
    const report = playtestReport({ ok: false, parsed, rel: '.' });
    assert.match(report, /No FAIL line was printed/);
});

/* ------------------------------------------------------------- running it */

function fakeRun(exitCode, output) {
    const calls = [];
    const run = (args) => {
        calls.push(args);
        return { ok: exitCode === 0, exitCode, output };
    };
    return { run, calls };
}

test('runPlaytest runs the one script, from Quovel\'s root, on the game it found', () => {
    const root = scratch();
    godotGame(join(root, 'game'));
    const { run, calls } = fakeRun(0, PASS_OUTPUT);
    const result = runPlaytest({ root, repoRoot: '/quovel', run });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].command, './toolchain/playtest-godot.sh');
    assert.deepEqual(calls[0].args, [join(root, 'game')]);
    assert.equal(calls[0].cwd, '/quovel');
    assert.equal(result.ran, true);
    assert.equal(result.passed, true);
    assert.equal(result.missions, 2);
});

test('the EXIT CODE decides: a zero exit with no PASS line is not a pass', () => {
    /* That would mean the script changed shape; trusting the exit alone would
     * report a pass for a game nothing played. */
    const root = scratch();
    godotGame(root);
    const result = runPlaytest({ root, repoRoot: '/q', run: fakeRun(0, 'nothing useful\n').run });
    assert.equal(result.ran, true);
    assert.equal(result.passed, false);
});

test('a failed play carries its failures and its report', () => {
    const root = scratch();
    godotGame(root);
    const result = runPlaytest({ root, repoRoot: '/q', run: fakeRun(1, FAIL_OUTPUT).run });
    assert.equal(result.ran, true);
    assert.equal(result.passed, false);
    assert.equal(result.failures.length, 8);
    assert.match(result.output, /^PLAYTEST FAILED/);
});

test('exit 2 from the script means nothing was played, not that the game failed', () => {
    const root = scratch();
    godotGame(root);
    const result = runPlaytest({
        root, repoRoot: '/q', run: fakeRun(2, 'playtest-godot.sh: docker is not installed').run,
    });
    assert.equal(result.ran, false);
    assert.match(result.output, /could not start/);
    assert.match(result.output, /docker is not installed/);
});

test('no game means the script is never started', () => {
    const root = scratch();
    const { run, calls } = fakeRun(0, PASS_OUTPUT);
    const result = runPlaytest({ root, repoRoot: '/q', run });
    assert.equal(calls.length, 0);
    assert.equal(result.ran, false);
});

/* --------------------------------------------------------------- the tool */

function tools({ results, budget = 3 }) {
    const queue = [...results];
    const asked = [];
    const { handlers, state } = createTools({
        gameDir: scratch(),
        runBuild: () => ({ ok: true, output: '' }),
        buildBudget: 1,
        runPlaytest: (args) => { asked.push(args); return queue.shift(); },
        playtestBudget: budget,
    });
    return { handlers, state, asked };
}

const text = (r) => r.content.map((c) => c.text).join('');
const played = (passed, failures = []) => ({
    ran: true, ok: passed, passed, missions: 2, failures, rel: '.',
    output: passed ? 'PLAYTEST PASSED' : 'PLAYTEST FAILED',
});

test('run_playtest is absent unless something can run it', () => {
    /* The notes rule: a tool offered where nothing could serve it is a promise
     * nothing keeps. */
    const { handlers } = createTools({
        gameDir: scratch(), runBuild: () => ({ ok: true, output: '' }), buildBudget: 1,
    });
    assert.equal(handlers.run_playtest, undefined);
});

test('the loop: a failed play, then a fix, then a pass -- each counted and kept', async () => {
    const { handlers, state, asked } = tools({
        results: [played(false, ['a guard route is unreachable']), played(true)],
    });
    assert.match(text(await handlers.run_playtest({})), /PLAYTEST FAILED/);
    assert.match(text(await handlers.run_playtest({})), /PLAYTEST PASSED/);
    assert.deepEqual(asked, [{ attempt: 1, budget: 3 }, { attempt: 2, budget: 3 }]);
    assert.deepEqual(state.playtests.map((p) => [p.passed, p.failures]), [[false, 1], [true, 0]]);
});

test('a refusal (nothing to play) is an error the agent reads, and costs nothing', async () => {
    const refused = { ran: false, ok: false, passed: false, failures: [], output: 'no project.godot' };
    const { handlers, state } = tools({ results: [refused, played(true)], budget: 1 });
    const first = await handlers.run_playtest({});
    assert.equal(first.isError, true);
    assert.match(text(first), /no project\.godot/);
    assert.equal(state.playtests.length, 0);
    /* The budget of one is still there to spend. */
    assert.match(text(await handlers.run_playtest({})), /PLAYTEST PASSED/);
});

test('past its budget the tool refuses and says what to do instead', async () => {
    const { handlers, asked } = tools({ results: [played(false, ['x'])], budget: 1 });
    await handlers.run_playtest({});
    const over = await handlers.run_playtest({});
    assert.equal(over.isError, true);
    assert.match(text(over), /used all 1 play-tests/);
    assert.match(text(over), /not met/);
    assert.equal(asked.length, 1, 'the refused call must not reach the runner');
});

/* -------------------------------------------------------- the pull request */

test('no play-tests means no section: most studio projects have nothing to play', () => {
    assert.deepEqual(playtestSection([], true), []);
    assert.deepEqual(playtestSection(undefined, true), []);
});

test('the LAST play-test leads the section, with how many failed before it', () => {
    const section = playtestSection([
        { passed: false, missions: 2, failures: 3, rel: '.' },
        { passed: true, missions: 2, failures: 0, rel: '.' },
    ], true).join('\n');
    assert.match(section, /### Play-test/);
    assert.match(section, /\*\*The last play-test PASSED\*\*/);
    assert.match(section, /after 2 run\(s\) this session, 1 of them failing first/);
    assert.match(section, /Nobody has played this branch/);
});

test('a "met" verdict that the last play-test contradicts is called out in bold', () => {
    const section = playtestSection([{ passed: false, missions: null, failures: 2, rel: '.' }], true)
        .join('\n');
    assert.match(section, /\*\*The last play-test FAILED\*\* with 2 failure\(s\)/);
    assert.match(section, /reports the acceptance met, but its own last play-test failed/);
    /* And not when the agent was honest about it. */
    const honest = playtestSection([{ passed: false, missions: null, failures: 2, rel: '.' }], false)
        .join('\n');
    assert.doesNotMatch(honest, /but its own last play-test failed/);
});

test('the section reaches the pull request body, above the hardware section', () => {
    const body = milestonePullBody({
        plan: { title: 'Quiet Hours' },
        milestone: { id: 'M2', title: 'Glasshouse', acceptance: 'the self-test passes' },
        fullName: 'octocat/quiet-hours',
        branch: 'agent/m2',
        base: 'main',
        log: 'a log',
        session: {
            description: 'Built the glasshouse mission.',
            playtests: [{ passed: true, missions: 2, failures: 0, rel: '.' }],
        },
        acceptanceMet: true,
    });
    const playtest = body.indexOf('### Play-test');
    assert.ok(playtest > 0, 'no play-test section');
    assert.ok(playtest < body.indexOf('### Hardware'));
});
