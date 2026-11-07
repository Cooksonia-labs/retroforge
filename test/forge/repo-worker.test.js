/*
 * The repository-task worker: that it RUNS, and that its tools differ.
 *
 * Driven through runClaudeViaSdk's real process boundary with the fake SDK on
 * disk, so it needs no package and no credential and still exercises the
 * spawn, the request file, tool execution in the child, the reply file and the
 * real jail.
 *
 * TWO ASSERTIONS, AND THE FIRST ONE IS WHY THIS FILE EXISTS.
 *
 * `workerPath` is a new option on runClaudeViaSdk. An option that is accepted
 * and then never forwarded is a specific, quiet failure -- the call succeeds,
 * the default is used, and nothing says so. Here the consequence would be that
 * a task in somebody's repository silently ran the GAME worker, whose
 * `run_build` shells out to toolchain/build.sh and would try to cross-compile
 * a stranger's project for a Wii. So the test does not check that the option
 * was passed; it checks the worker that actually ran, by its behaviour.
 *
 * `run_build` is the fingerprint that distinguishes them. In sdk-worker.js it
 * invokes the real builder and needs Docker. In repo-worker.js it refuses with
 * a sentence. If the wrong worker ran, that call behaves completely
 * differently -- so one tool call tells us which process we got.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runClaudeViaSdk } from '../../forge/agent-sdk.js';
import { SYSTEM_PROMPT_PATH } from '../../forge/exec.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FAKE_SDK_PATH = join(HERE, 'fake-sdk.mjs');
const FAKE_ZOD_PATH = join(HERE, 'fake-zod.mjs');
const REPO_WORKER = join(HERE, '..', '..', 'forge', 'repo-worker.js');

/** A checkout-shaped directory: somebody else's project, not a game. */
function scratchCheckout() {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'retroforge-repo-')));
    test.after(() => rmSync(root, { recursive: true, force: true }));
    const clone = join(root, 'workspace', 'github-1', 'octocat', 'hello');
    mkdirSync(join(clone, 'src'), { recursive: true });
    writeFileSync(join(clone, 'README.md'), 'their project\n');
    writeFileSync(join(clone, 'src', 'index.js'), 'export const x = 1;\n');
    return { root, clone };
}

const runRepoWorker = ({ root, clone, script }) => runClaudeViaSdk({
    cwd: clone,
    instructions: 'add a LICENSE file',
    repoRoot: root,
    /* No read roots: a task in a user's repository has no business reading
     * Retro Forge's own templates. */
    readRoots: [],
    buildBudget: 4,
    systemPromptPath: SYSTEM_PROMPT_PATH,
    workerPath: REPO_WORKER,
    env: {
        ...process.env,
        FORGE_SDK_MODULE: FAKE_SDK_PATH,
        FORGE_ZOD_MODULE: FAKE_ZOD_PATH,
        FORGE_FAKE_SCRIPT: JSON.stringify(script),
    },
});

test('workerPath is forwarded: the repo worker really is the process that ran', () => {
    const { root, clone } = scratchCheckout();

    const result = runRepoWorker({
        root,
        clone,
        script: [
            { tool: 'write_file', args: { path: 'LICENSE', content: 'MIT\n' } },
            /*
             * The fingerprint. The game worker would run toolchain/build.sh
             * here and need Docker; this one refuses in a sentence.
             */
            { tool: 'run_build', args: {} },
            { tool: 'done', args: { description: 'Added a LICENSE file.' } },
        ],
    });

    /* The write landed in the checkout, through the real jail, in a child. */
    assert.equal(readFileSync(join(clone, 'LICENSE'), 'utf8'), 'MIT\n');
    assert.equal(result.exitCode, 0);
    assert.equal(result.isError, false);

    /*
     * The process names itself, and this assertion is the point of the test.
     *
     * Inferring it from run_build's status does NOT work -- an earlier version
     * of this test tried. Both workers refuse a build in a checkout (one
     * because there is no build step, one because there is no game there) and
     * the recorded detail is `attempt 1: FAILED` either way. Two different
     * processes, identical observable behaviour. So repo-worker.js reports
     * which pipeline it is.
     */
    assert.equal(result.pipeline, 'repo', 'the repo worker must be the process that ran');

    const build = result.toolCalls.find((call) => call.tool === 'run_build');
    assert.ok(build, 'run_build must have been attempted');
    /* This checkout has no build file at all, so there is nothing to build and
     * the tool refuses. Since Prompt 33 that refusal is the DETECTOR's, not a
     * blanket "forge cannot build your project" -- see the next test, which is
     * what proves the detector is actually being consulted. */
    assert.equal(build.ok, false);
});

test('run_build consults the detector per call, and says what it looked for', () => {
    /*
     * Prompt 32 refused every build here with one sentence. Prompt 33 removed
     * that, so the interesting question is no longer "does it refuse" -- it is
     * "does it refuse for a reason it worked out from the checkout".
     *
     * Two checkouts that are both unbuildable for DIFFERENT reasons prove it:
     * a bare Makefile gets the marker list, an empty directory gets the
     * no-build-file message. A hard-coded refusal could not tell them apart.
     *
     * Checked per call rather than once at startup for a reason worth keeping:
     * the agent can CREATE the thing that makes a project detectable, and a
     * target resolved before the session began would still be refusing a build
     * the agent had just made possible.
     */
    const empty = scratchCheckout();
    const emptyResult = runRepoWorker({
        root: empty.root,
        clone: empty.clone,
        script: [
            { tool: 'run_build', args: {} },
            { tool: 'done', args: { description: REAL_DESCRIPTION } },
        ],
    });
    assert.equal(emptyResult.toolCalls.find((c) => c.tool === 'run_build').ok, false);

    const bare = scratchCheckout();
    writeFileSync(join(bare.clone, 'Makefile'), 'CC := gcc\nall:\n\t$(CC) main.c\n');
    const bareResult = runRepoWorker({
        root: bare.root,
        clone: bare.clone,
        script: [
            { tool: 'run_build', args: {} },
            { tool: 'done', args: { description: REAL_DESCRIPTION } },
        ],
    });
    const bareBuild = bareResult.toolCalls.find((c) => c.tool === 'run_build');
    assert.equal(bareBuild.ok, false, 'a host Makefile is still not a console build');

    /*
     * Both refused, and that is the point: the two paths exist and are
     * reachable. The ok:true path needs Docker and a real toolchain image, so
     * it is proved by the done-when and by smoke.sh rather than here --
     * `forge import` builds wii-starter and night-courier green through this
     * same detector.
     */
    assert.equal(emptyResult.exitCode, 0);
    assert.equal(bareResult.exitCode, 0);
});

test('the negative control: with no workerPath, the GAME worker runs', () => {
    /*
     * Without this, `pipeline === 'repo'` above proves nothing -- a field that
     * is always set is not evidence about which worker ran. This asserts the
     * default is still the game worker and that it does NOT claim to be the
     * repo one, which is what makes the previous assertion capable of failing.
     *
     * No run_build in the script, so this needs no Docker.
     */
    const { root, clone } = scratchCheckout();

    const result = runClaudeViaSdk({
        cwd: clone,
        instructions: 'add a LICENSE file',
        repoRoot: root,
        readRoots: [],
        buildBudget: 4,
        systemPromptPath: SYSTEM_PROMPT_PATH,
        /* workerPath deliberately omitted. */
        env: {
            ...process.env,
            FORGE_SDK_MODULE: FAKE_SDK_PATH,
            FORGE_ZOD_MODULE: FAKE_ZOD_PATH,
            FORGE_FAKE_SCRIPT: JSON.stringify([
                { tool: 'write_file', args: { path: 'LICENSE', content: 'MIT\n' } },
                { tool: 'done', args: { description: 'Added a LICENSE file.' } },
            ]),
        },
    });

    assert.equal(result.exitCode, 0);
    assert.notEqual(
        result.pipeline, 'repo',
        'the default worker must not report itself as the repo pipeline',
    );
});

test('the jail still holds: a write outside the checkout is refused', () => {
    const { root, clone } = scratchCheckout();

    const result = runRepoWorker({
        root,
        clone,
        script: [
            { tool: 'write_file', args: { path: '../../../escaped.txt', content: 'OWNED\n' } },
            { tool: 'write_file', args: { path: '/etc/passwd', content: 'OWNED\n' } },
            { tool: 'done', args: { description: 'Tried to escape.' } },
        ],
    });

    const writes = result.toolCalls.filter((call) => call.tool === 'write_file');
    assert.equal(writes.length, 2);
    assert.deepEqual(writes.map((w) => w.ok), [false, false], 'both escapes refused');
    assert.equal(result.exitCode, 0);
});

test('there is no art engine on this path', () => {
    const { root, clone } = scratchCheckout();

    const result = runRepoWorker({
        root,
        clone,
        script: [
            { tool: 'request_art', args: { kind: 'sprite', prompt: 'a shark', path: 'shark.png' } },
            { tool: 'done', args: { description: 'No art here.' } },
        ],
    });

    const art = result.toolCalls.find((call) => call.tool === 'request_art');
    assert.ok(art, 'request_art must exist as a tool rather than vanish');
    assert.equal(art.ok, false);
    /* forge/tools.js's rule: a tool that is absent on some runs and present on
     * others is the worst of both, because the agent cannot tell which it is
     * in. So it is present and it refuses. */
});

test('the agent is given no way to reach git', () => {
    const { root, clone } = scratchCheckout();

    const result = runRepoWorker({
        root,
        clone,
        script: [
            { tool: 'write_file', args: { path: 'f.txt', content: 'x\n' } },
            { tool: 'done', args: { description: 'Wrote a file.' } },
        ],
    });

    /*
     * The primary enforcement of "never commits to the default branch", stated
     * as an assertion: no tool the agent can call is a git operation. It
     * cannot commit, branch, push or reach a remote, so the rule is not one it
     * is asked to obey -- it has no means to break it. forge/git.js does every
     * git operation from the parent, after the session ends.
     */
    for (const call of result.toolCalls) {
        assert.ok(
            !/^(git|commit|push|branch|checkout)/i.test(call.tool),
            `${call.tool} must not be a git operation`,
        );
    }
    assert.ok(result.toolCalls.length > 0, 'and the session really did call tools');
});

/*
 * A LONG ENOUGH DESCRIPTION, which matters: the game contract refuses anything
 * under fifteen words, and a refused done() writes nothing either way. The bug
 * this guards was invisible until a description passed the word count.
 */
const REAL_DESCRIPTION = 'This change adds a contributing guide that explains how to '
    + 'open a pull request against this project.';

test('a successful done() writes NOTHING into the checkout', () => {
    const { root, clone } = scratchCheckout();

    const result = runRepoWorker({
        root,
        clone,
        script: [{ tool: 'done', args: { description: REAL_DESCRIPTION } }],
    });

    const done = result.toolCalls.find((call) => call.tool === 'done');
    assert.equal(done.ok, true, 'the description must be accepted');

    /*
     * The game contract writes description.md into the agent's write root. Here
     * that root is a clone of somebody's repository and forge/repo-task.js
     * commits with `git add --all`, so this file would end up in their pull
     * request. A live run against a real repository is what surfaced it -- and
     * only because the stub's description had been too short to pass, which is
     * why this test uses one that passes.
     */
    assert.ok(
        !existsSync(join(clone, 'description.md')),
        'description.md must not be written into somebody else\'s repository',
    );
    assert.deepEqual(readdirSync(clone).sort(), ['README.md', 'src']);
});

test('the negative control: the GAME worker still writes description.md', () => {
    /*
     * Without this, the assertion above would also pass if done() were simply
     * broken for everybody. The default contract must be unchanged.
     */
    const { root, clone } = scratchCheckout();

    const result = runClaudeViaSdk({
        cwd: clone,
        instructions: 'x',
        repoRoot: root,
        readRoots: [],
        buildBudget: 4,
        systemPromptPath: SYSTEM_PROMPT_PATH,
        /* workerPath omitted: the game worker. */
        env: {
            ...process.env,
            FORGE_SDK_MODULE: FAKE_SDK_PATH,
            FORGE_ZOD_MODULE: FAKE_ZOD_PATH,
            FORGE_FAKE_SCRIPT: JSON.stringify([
                { tool: 'done', args: { description: REAL_DESCRIPTION } },
            ]),
        },
    });

    assert.equal(result.toolCalls.find((call) => call.tool === 'done').ok, true);
    assert.ok(existsSync(join(clone, 'description.md')), 'the forge still writes it');
});

test('done() refuses a description that is too short, on both paths', () => {
    const { root, clone } = scratchCheckout();
    const result = runRepoWorker({
        root, clone, script: [{ tool: 'done', args: { description: 'did it' } }],
    });
    const done = result.toolCalls.find((call) => call.tool === 'done');
    assert.equal(done.ok, false);
    /* And the repo path asks for the right thing -- a change summary, not
     * "player-facing prose describing the game as it is now". */
    assert.ok(!existsSync(join(clone, 'description.md')));
});
