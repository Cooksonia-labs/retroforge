/*
 * The studio worker: that it RUNS, and that its tool set is the one difference.
 *
 * Driven through runClaudeViaSdk's real process boundary with the fake SDK on
 * disk, so it needs no package and no credential and still exercises the spawn,
 * the request file, tool execution in the child, the reply file and the real
 * jail.
 *
 * THE FIRST TEST IS WHY THIS FILE EXISTS, and the failure it guards is quieter
 * than Prompt 32's. `workerPath` is an option, and an option accepted and never
 * forwarded is a silent failure: the call succeeds, the DEFAULT worker runs,
 * nothing says so. For a repo task the consequence was loud enough to trip over
 * -- a stranger's project handed to a tool set that tries to cross-compile it
 * for a Wii. Here it is worse: the default worker has no record_note, so a
 * studio session would run, finish, open a pull request, and record NOTHING for
 * the session after it. A project that silently stops accumulating is exactly
 * the failure this prompt exists to fix, and it looks like success.
 *
 * So every claim here is checked by BEHAVIOUR -- a tool call that only one
 * worker can serve -- and each has a negative control proving the default
 * worker does not behave that way.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runClaudeViaSdk } from '../../forge/agent-sdk.js';
import { SYSTEM_PROMPT_PATH } from '../../forge/exec.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FAKE_SDK_PATH = join(HERE, 'fake-sdk.mjs');
const FAKE_ZOD_PATH = join(HERE, 'fake-zod.mjs');
const STUDIO_WORKER = join(HERE, '..', '..', 'forge', 'studio-worker.js');

/** A paragraph long enough to satisfy DESCRIBE_MILESTONE's word count. */
const PARAGRAPH = 'Added the watchman, its patrol waypoints and the vision cone, and '
    + 'tuned the cone to half a radian after the crate stopped hiding the courier at '
    + 'the wider setting.';

/** A checkout-shaped directory with a plan in it: a studio project. */
function scratchProject() {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'retroforge-studio-')));
    test.after(() => rmSync(root, { recursive: true, force: true }));
    const clone = join(root, 'workspace', 'github-1', 'octocat', 'depot');
    mkdirSync(join(clone, 'source'), { recursive: true });
    writeFileSync(join(clone, 'PLAN.md'), '# Depot\n\n## Milestones\n\n### M1 - One\n\nB.\n');
    writeFileSync(join(clone, 'source', 'main.c'), 'int main(void){return 0;}\n');
    return { root, clone };
}

/*
 * `defaultWorker: true` OMITS workerPath rather than passing undefined.
 * Passing it explicitly as undefined hits runClaudeViaSdk's own destructuring
 * default -- so the negative control below silently ran the studio worker it
 * was written to exclude, and passed while proving nothing.
 */
const run = ({ root, clone, script, defaultWorker = false, playtestBudget = 0 }) => runClaudeViaSdk({
    cwd: clone,
    instructions: 'work on M1',
    repoRoot: root,
    readRoots: [],
    buildBudget: 4,
    playtestBudget,
    systemPromptPath: SYSTEM_PROMPT_PATH,
    ...(defaultWorker ? {} : { workerPath: STUDIO_WORKER }),
    env: {
        ...process.env,
        FORGE_SDK_MODULE: FAKE_SDK_PATH,
        FORGE_ZOD_MODULE: FAKE_ZOD_PATH,
        FORGE_FAKE_SCRIPT: JSON.stringify(script),
    },
});

/* ---- the worker that actually ran ---- */

test('workerPath is forwarded: the studio worker really is the process that ran', () => {
    const { root, clone } = scratchProject();
    const result = run({
        root,
        clone,
        script: [
            { tool: 'record_note', args: { kind: 'decision', text: 'Kept the frame boundary.' } },
            { tool: 'done', args: { description: PARAGRAPH, acceptance_met: true } },
        ],
    });

    assert.equal(result.pipeline, 'studio', 'the studio worker must be the process that ran');
    assert.equal(result.exitCode, 0, result.stderr);
});

test('the negative control: the GAME worker cannot even be ASKED to record a note', () => {
    /*
     * Without this, `pipeline === 'studio'` above proves nothing -- a field
     * always set to the same string is not evidence.
     *
     * And the proof is stronger than "the note was not recorded": the fake SDK
     * refuses to drive a tool forge never registered, so asking the default
     * worker for record_note fails at the server rather than returning a
     * refusal. That is the behavioural fingerprint of the two tool sets, and it
     * is what makes `handlers.record_note === undefined` in tools.test.js a
     * property of the real session and not just of a constructor call.
     */
    const { root, clone } = scratchProject();
    assert.throws(() => run({
        root,
        clone,
        defaultWorker: true,
        script: [
            { tool: 'record_note', args: { kind: 'decision', text: 'Should not work.' } },
        ],
    }), (error) => {
        assert.match(error.message, /record_note/);
        assert.match(error.message, /did not register/);
        return true;
    });
});

test('the negative control, second half: the default worker does not claim the studio pipeline', () => {
    /*
     * The same control for the field rather than the tool, on a script the
     * game worker can actually serve. `pipeline` has to distinguish the two
     * workers, and a constant would distinguish nothing.
     */
    const { root, clone } = scratchProject();
    const result = run({
        root,
        clone,
        defaultWorker: true,
        script: [{ tool: 'done', args: { description: PARAGRAPH } }],
    });

    assert.notEqual(
        result.pipeline, 'studio',
        'the default worker must not report itself as the studio pipeline',
    );
    /* And its allowlist does not name the seventh tool. */
    assert.ok(!result.argv.join(' ').includes('record_note'));
});

/* ---- the notes leave the process as data ---- */

test('recorded notes come back in the reply, in order, with their kinds', () => {
    /*
     * The whole channel between one session and the next, and it crosses a
     * process boundary and a JSON file to get here. A note that the child
     * accepted and the parent never saw would leave the memory file empty with
     * the session reporting success.
     */
    const { root, clone } = scratchProject();
    const result = run({
        root,
        clone,
        script: [
            { tool: 'record_note', args: { kind: 'decision', text: 'GRRLIB_Render stays the boundary.' } },
            { tool: 'record_note', args: { kind: 'constant', text: 'CAMERA_LAG 0.18.' } },
            { tool: 'record_note', args: { kind: 'hardware', text: 'Not run on a console yet.' } },
            { tool: 'done', args: { description: PARAGRAPH, acceptance_met: true } },
        ],
    });

    assert.deepEqual(result.notes, [
        { kind: 'decision', text: 'GRRLIB_Render stays the boundary.' },
        { kind: 'constant', text: 'CAMERA_LAG 0.18.' },
        { kind: 'hardware', text: 'Not run on a console yet.' },
    ]);
});

test('a session that recorded nothing comes back with an empty list, not a missing one', () => {
    /*
     * The distinction the parent needs: "this session recorded nothing" is
     * worth telling the operator about, and "this pipeline cannot record" is
     * not the same statement. An absent field collapses them.
     */
    const { root, clone } = scratchProject();
    const result = run({
        root,
        clone,
        script: [{ tool: 'done', args: { description: PARAGRAPH, acceptance_met: true } }],
    });

    assert.deepEqual(result.notes, []);
});

test('a refused note does not reach the reply', () => {
    const { root, clone } = scratchProject();
    const result = run({
        root,
        clone,
        script: [
            { tool: 'record_note', args: { kind: 'opinion', text: 'I like it.' } },
            { tool: 'record_note', args: { kind: 'decision', text: 'A real one.' } },
            { tool: 'done', args: { description: PARAGRAPH, acceptance_met: true } },
        ],
    });

    assert.deepEqual(result.notes, [{ kind: 'decision', text: 'A real one.' }]);
    /* And the refusal is still visible in the call log, so an operator can see
     * the agent tried. */
    assert.ok(result.toolCalls.some((c) => c.tool === 'record_note' && c.ok === false));
});

/* ---- the acceptance verdict crosses the boundary ---- */

test('the acceptance verdict reaches the parent, true and false alike', () => {
    /*
     * forge writes this into PLAN.md. A verdict lost in transit would have to
     * be guessed, and guessing it either way is the bug the required field
     * exists to prevent -- so both values are checked, not just the happy one.
     */
    for (const verdict of [true, false]) {
        const { root, clone } = scratchProject();
        const result = run({
            root,
            clone,
            script: [{ tool: 'done', args: { description: PARAGRAPH, acceptance_met: verdict } }],
        });
        assert.equal(result.acceptanceMet, verdict, `verdict ${verdict} did not survive`);
    }
});

test('done without a verdict leaves the session unfinished rather than finished', () => {
    const { root, clone } = scratchProject();
    const result = run({
        root,
        clone,
        script: [{ tool: 'done', args: { description: PARAGRAPH } }],
    });

    assert.notEqual(result.acceptanceMet, true);
    assert.notEqual(result.acceptanceMet, false);
    assert.ok(result.toolCalls.some((c) => c.tool === 'done' && c.ok === false));
});

/* ---- everything else about the pipeline is unchanged ---- */

test('a successful done() writes NOTHING into the checkout', () => {
    /*
     * The description.md lesson, which cost a live run to find. The agent's
     * write root here is a CLONE, and forge commits with `git add --all`.
     */
    const { root, clone } = scratchProject();
    const result = run({
        root,
        clone,
        script: [{ tool: 'done', args: { description: PARAGRAPH, acceptance_met: true } }],
    });

    assert.equal(result.exitCode, 0, result.stderr);
    assert.ok(!existsSync(join(clone, 'description.md')));
});

test('the jail still holds: a write outside the checkout is refused', () => {
    const { root, clone } = scratchProject();
    const outside = join(root, 'escaped.c');
    const result = run({
        root,
        clone,
        script: [
            { tool: 'write_file', args: { path: '../../../../escaped.c', content: 'OWNED\n' } },
            { tool: 'done', args: { description: PARAGRAPH, acceptance_met: true } },
        ],
    });

    assert.ok(!existsSync(outside), 'a file was written outside the checkout');
    assert.ok(result.toolCalls.some((c) => c.tool === 'write_file' && c.ok === false));
});

test('there is no art engine on this path', () => {
    /* Present-and-refusing, which is createTools' documented shape for
     * `art: null` -- unlike record_note, which is absent on the paths that
     * cannot keep its promise. */
    const { root, clone } = scratchProject();
    const result = run({
        root,
        clone,
        script: [
            {
                tool: 'request_art',
                args: { name: 'guard', description: 'a watchman', kind: 'creature', width: 32, height: 32 },
            },
            { tool: 'done', args: { description: PARAGRAPH, acceptance_met: true } },
        ],
    });

    assert.ok(result.toolCalls.some((c) => c.tool === 'request_art' && c.ok === false));
    assert.ok(!existsSync(join(clone, 'data')));
});

test('the agent is given no way to reach git', () => {
    /*
     * "The agent only ever works on agent/<task> branches" is not a rule it is
     * asked to follow -- it is a thing it has no means to break.
     */
    const { root, clone } = scratchProject();
    const result = run({
        root,
        clone,
        script: [{ tool: 'done', args: { description: PARAGRAPH, acceptance_met: true } }],
    });

    const names = result.argv.join(' ');
    assert.ok(!/\bgit\b/.test(names), `a git-shaped tool was offered: ${names}`);
    assert.match(names, /record_note/, 'the studio allowlist should name record_note');
});

/* ---- Prompt 57: the play-test loop, through the real process ---- */

/*
 * A stand-in for toolchain/playtest-godot.sh inside the scratch repo root.
 * runPlaytest runs the script from repoRoot, so this is the real seam: the
 * worker spawns, the tool finds the game in the CHECKOUT, runs the script from
 * QUOVEL's root, parses what it printed, and the reply carries the result.
 * The stub leaves a marker, so a test can also prove it was NOT run.
 */
function stubPlaytest(root, { output, exitCode = 0 }) {
    mkdirSync(join(root, 'toolchain'), { recursive: true });
    const marker = join(root, 'playtest-ran');
    const script = join(root, 'toolchain', 'playtest-godot.sh');
    writeFileSync(script, `#!/bin/sh\ntouch '${marker}'\ncat <<'OUT'\n${output}\nOUT\nexit ${exitCode}\n`);
    chmodSync(script, 0o755);
    return marker;
}

function godotCheckout(clone) {
    mkdirSync(join(clone, 'tests'), { recursive: true });
    writeFileSync(join(clone, 'project.godot'), 'config_version=5\n');
    writeFileSync(join(clone, 'tests', 'selftest.gd'), 'extends SceneTree\n');
}

test('run_playtest plays the game in the checkout and the reply carries the result', () => {
    const { root, clone } = scratchProject();
    godotCheckout(clone);
    const marker = stubPlaytest(root, { output: 'quovel selftest: PASS (3 missions)' });
    const result = run({
        root,
        clone,
        playtestBudget: 4,
        script: [
            { tool: 'run_playtest', args: {} },
            { tool: 'done', args: { description: PARAGRAPH, acceptance_met: true } },
        ],
    });

    assert.equal(result.exitCode, 0, result.stderr);
    assert.ok(existsSync(marker), 'the play-test script never ran');
    assert.deepEqual(result.playtests, [{ passed: true, missions: 3, failures: 0, rel: '.' }]);
    const call = result.toolCalls.find((c) => c.tool === 'run_playtest');
    assert.equal(call.ok, true);
    assert.match(call.detail, /play-test 1: PASSED/);
});

test('a failed play-test comes back as a failure with its count', () => {
    const { root, clone } = scratchProject();
    godotCheckout(clone);
    stubPlaytest(root, {
        output: 'quovel selftest: FAIL -- m02: guard Ines route point [9, 9] is on the same map as the player',
        exitCode: 1,
    });
    const result = run({
        root,
        clone,
        playtestBudget: 4,
        script: [
            { tool: 'run_playtest', args: {} },
            { tool: 'done', args: { description: PARAGRAPH, acceptance_met: false } },
        ],
    });

    assert.deepEqual(result.playtests, [{ passed: false, missions: null, failures: 1, rel: '.' }]);
    assert.equal(result.acceptanceMet, false);
});

test('on a console checkout run_playtest refuses and the script is never started', () => {
    /* scratchProject is a C project: no project.godot anywhere. */
    const { root, clone } = scratchProject();
    const marker = stubPlaytest(root, { output: 'quovel selftest: PASS (1 missions)' });
    const result = run({
        root,
        clone,
        playtestBudget: 4,
        script: [
            { tool: 'run_playtest', args: {} },
            { tool: 'done', args: { description: PARAGRAPH, acceptance_met: true } },
        ],
    });

    assert.equal(existsSync(marker), false, 'nothing should have been played');
    assert.deepEqual(result.playtests, []);
    assert.equal(result.toolCalls.find((c) => c.tool === 'run_playtest').ok, false);
});

test('the negative control: the GAME worker cannot even be ASKED to play-test', () => {
    /* The same fingerprint as record_note's control above: the fake SDK
     * refuses a tool forge never registered, so the request fails at the
     * server -- and the stub proves nothing was played on the way. */
    const { root, clone } = scratchProject();
    godotCheckout(clone);
    const marker = stubPlaytest(root, { output: 'quovel selftest: PASS (1 missions)' });
    assert.throws(() => run({
        root,
        clone,
        defaultWorker: true,
        playtestBudget: 4,
        script: [{ tool: 'run_playtest', args: {} }],
    }), (error) => {
        assert.match(error.message, /run_playtest/);
        assert.match(error.message, /did not register/);
        return true;
    });
    assert.equal(existsSync(marker), false);
});
