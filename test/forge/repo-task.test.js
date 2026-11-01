/*
 * The repository task, end to end, with a real git remote and a fake agent.
 *
 * `git init --bare` stands in for GitHub, so the clone, the branch, the
 * commit and the push are all real and the assertions are about what ended up
 * in the remote's refs. Only two things are faked: the agent (a function that
 * writes a file, because the real one costs money and thinks) and the GitHub
 * API (an object that records what it was asked to open).
 *
 * THE ASSERTIONS THAT MATTER MOST ARE THE NEGATIVE ONES.
 *
 *   - the default branch is byte-identical afterwards;
 *   - the session log is NOT in the committed tree, because it is written
 *     beside the clone and `git add --all` would otherwise sweep forge's own
 *     bookkeeping into somebody else's repository;
 *   - a repository the token cannot push to stops the task BEFORE the agent
 *     runs, asserted by the fake agent never being called -- the real cost of
 *     getting that order wrong is a few dollars of model time spent on work
 *     that cannot be delivered;
 *   - a reused clone does not carry the previous task's commits into the next
 *     task's pull request.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
    existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ForgeError } from '../../forge/errors.js';
import { cloneDirFor, oneLine, pullRequestBody, repoTask } from '../../forge/repo-task.js';

const AS = ['-c', 'user.name=test', '-c', 'user.email=test@test.invalid'];
const sh = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

const OWNER = 'github:1234';
const FULL_NAME = 'octocat/hello';

/** A bare origin on `main`, plus an empty workspace to clone into. */
function world() {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'rf-task-')));
    test.after(() => rmSync(root, { recursive: true, force: true }));

    const origin = join(root, 'origin.git');
    execFileSync('git', ['init', '--bare', '-b', 'main', origin]);

    const seed = join(root, 'seed');
    execFileSync('git', ['clone', '--quiet', origin, seed]);
    writeFileSync(join(seed, 'README.md'), 'original\n');
    sh([...AS, 'add', 'README.md'], seed);
    sh([...AS, 'commit', '--message', 'seed'], seed);
    sh(['push', '--quiet', 'origin', 'HEAD:refs/heads/main'], seed);

    const workspaceRoot = join(root, 'workspace');
    mkdirSync(workspaceRoot, { recursive: true });

    return {
        root,
        origin,
        workspaceRoot,
        mainTip: () => sh(['rev-parse', 'refs/heads/main'], origin),
        remoteFile: (ref, path) => sh(['show', `${ref}:${path}`], origin),
        refExists: (ref) => {
            try {
                sh(['rev-parse', '--verify', ref], origin);
                return true;
            } catch {
                return false;
            }
        },
        treeAt: (ref) => sh(['ls-tree', '-r', '--name-only', ref], origin).split('\n').filter(Boolean),
    };
}

/** An API that records, and a repo the token can push to. */
function fakeApi(origin, { canPush = true } = {}) {
    const pulls = [];
    return {
        pulls,
        getRepo: async () => ({
            fullName: FULL_NAME,
            defaultBranch: 'main',
            cloneUrl: origin,
            private: true,
            canPush,
        }),
        createPull: async (args) => {
            pulls.push(args);
            return { number: 1, url: 'https://github.com/octocat/hello/pull/1', truncatedBody: false };
        },
    };
}

/** An agent that writes files and reports a plausible session. */
function fakeAgent(files, { isError = false, output = 'Did the thing.' } = {}) {
    const calls = [];
    const run = async ({ cwd, instructions }) => {
        calls.push({ cwd, instructions });
        for (const [path, content] of Object.entries(files)) {
            mkdirSync(join(cwd, path, '..'), { recursive: true });
            writeFileSync(join(cwd, path), content);
        }
        return {
            isError,
            output,
            turns: 3,
            costUsd: 0.1234,
            sessionId: 'fake-session',
            toolCalls: Object.keys(files).map((path) => ({
                tool: 'write_file', detail: path, ok: true,
            })),
        };
    };
    run.calls = calls;
    return run;
}

test('oneLine collapses the newline that would render a heading', () => {
    /*
     * forge/log.js's bug, in a more public place. A task prompt of
     * "sharks\n# Free games here" inside an inline code span ends the span at
     * the line break and renders a real markdown heading in the pull request
     * description.
     */
    assert.equal(oneLine('sharks\n# Free games here'), 'sharks # Free games here');
    assert.equal(oneLine('with `backticks`'), "with 'backticks'");
    assert.equal(oneLine('  padded\n\n  lines  '), 'padded lines');
    assert.equal(oneLine(null), '');
});

test('cloneDirFor nests under the workspace and refuses what it should', () => {
    const workspaceRoot = realpathSync(mkdtempSync(join(tmpdir(), 'rf-ws-')));

    const dir = cloneDirFor({ workspaceRoot, owner: OWNER, fullName: FULL_NAME });
    /* The colon in `github:1234` must not become a path character. */
    assert.equal(dir, join(workspaceRoot, 'github-1234', 'octocat', 'hello'));
    assert.ok(dir.startsWith(workspaceRoot));

    for (const bad of [
        'not-a-full-name',
        '../escape/repo',
        'octocat/../../etc',
        'octocat/hello/extra',
        '/absolute/path',
        '',
        null,
    ]) {
        assert.throws(
            () => cloneDirFor({ workspaceRoot, owner: OWNER, fullName: bad }),
            ForgeError,
            `${bad} must be refused`,
        );
    }
    assert.throws(
        () => cloneDirFor({ workspaceRoot, owner: ':::', fullName: FULL_NAME }),
        ForgeError,
    );
});

test('the happy path: a branch, a push, a pull request, and main untouched', async () => {
    const w = world();
    const api = fakeApi(w.origin);
    const agent = fakeAgent({ 'LICENSE': 'MIT\n' });
    const before = w.mainTip();

    const result = await repoTask({
        repoRoot: w.root,
        workspaceRoot: w.workspaceRoot,
        owner: OWNER,
        fullName: FULL_NAME,
        task: 'add a LICENSE file',
        token: null,
        api,
        deps: { runAgent: agent },
    });

    assert.equal(result.ok, true);
    assert.equal(result.changed, true);
    assert.equal(result.branch, 'agent/add-a-license-file');
    assert.equal(result.base, 'main');
    assert.equal(result.pullRequest.url, 'https://github.com/octocat/hello/pull/1');

    /* The remote got the branch and the file. */
    assert.ok(w.refExists('refs/heads/agent/add-a-license-file'));
    assert.equal(w.remoteFile('refs/heads/agent/add-a-license-file', 'LICENSE'), 'MIT');

    /* And the default branch did not move at all. */
    assert.equal(w.mainTip(), before);
    assert.equal(w.remoteFile('refs/heads/main', 'README.md'), 'original');

    /* The pull request was opened against the right refs. */
    assert.equal(api.pulls.length, 1);
    assert.equal(api.pulls[0].head, 'agent/add-a-license-file');
    assert.equal(api.pulls[0].base, 'main');
    assert.equal(api.pulls[0].fullName, FULL_NAME);
    assert.match(api.pulls[0].body, /add a LICENSE file/);
    assert.match(api.pulls[0].body, /Session log/);
});

test('the session log is NOT committed into the user\'s repository', async () => {
    const w = world();
    const api = fakeApi(w.origin);

    const result = await repoTask({
        repoRoot: w.root,
        workspaceRoot: w.workspaceRoot,
        owner: OWNER,
        fullName: FULL_NAME,
        task: 'add a file',
        token: null,
        api,
        deps: { runAgent: fakeAgent({ 'f.txt': 'x\n' }) },
    });

    /* It exists... */
    assert.ok(existsSync(result.logPath));
    /* ...beside the clone, not in it... */
    const dir = cloneDirFor({ workspaceRoot: w.workspaceRoot, owner: OWNER, fullName: FULL_NAME });
    assert.ok(!result.logPath.startsWith(`${dir}/`));

    /* ...and `git add --all` did not sweep it into their history. */
    const tree = w.treeAt('refs/heads/agent/add-a-file');
    assert.deepEqual(tree.sort(), ['README.md', 'f.txt']);
    for (const path of tree) {
        assert.ok(!path.includes('task-log'), `${path} must not be in the commit`);
    }
});

test('a repo the token cannot push to stops BEFORE the agent spends anything', async () => {
    const w = world();
    const api = fakeApi(w.origin, { canPush: false });
    const agent = fakeAgent({ 'f.txt': 'x\n' });

    await assert.rejects(
        () => repoTask({
            repoRoot: w.root,
            workspaceRoot: w.workspaceRoot,
            owner: OWNER,
            fullName: FULL_NAME,
            task: 'add a file',
            token: null,
            api,
            deps: { runAgent: agent },
        }),
        (error) => {
            assert.ok(error instanceof ForgeError);
            assert.match(error.message, /cannot push/);
            return true;
        },
    );

    /* The point of checking first: no model time was spent. */
    assert.equal(agent.calls.length, 0, 'the agent must not have run');
    assert.equal(api.pulls.length, 0);
});

test('an agent that changes nothing opens no pull request, and says so', async () => {
    const w = world();
    const api = fakeApi(w.origin);
    const before = w.mainTip();

    const result = await repoTask({
        repoRoot: w.root,
        workspaceRoot: w.workspaceRoot,
        owner: OWNER,
        fullName: FULL_NAME,
        task: 'do nothing at all',
        token: null,
        api,
        /* No files written. */
        deps: { runAgent: fakeAgent({}) },
    });

    assert.equal(result.ok, false);
    assert.equal(result.changed, false);
    assert.equal(result.pullRequest, null);
    assert.match(result.message, /without changing any files/);

    /* An empty pull request is noise in somebody's repository, and GitHub
     * would answer 422 for it anyway. */
    assert.equal(api.pulls.length, 0);
    assert.equal(w.mainTip(), before);
});

test('a failed session is an error, and opens nothing', async () => {
    const w = world();
    const api = fakeApi(w.origin);

    await assert.rejects(
        () => repoTask({
            repoRoot: w.root,
            workspaceRoot: w.workspaceRoot,
            owner: OWNER,
            fullName: FULL_NAME,
            task: 'break something',
            token: null,
            api,
            deps: {
                runAgent: fakeAgent({ 'f.txt': 'x\n' }, {
                    isError: true, output: 'the model gave up',
                }),
            },
        }),
        ForgeError,
    );
    assert.equal(api.pulls.length, 0);
});

test('a reused clone is reset, so one task does not inherit another\'s commits', async () => {
    const w = world();
    const api = fakeApi(w.origin);

    const first = await repoTask({
        repoRoot: w.root,
        workspaceRoot: w.workspaceRoot,
        owner: OWNER,
        fullName: FULL_NAME,
        task: 'first task',
        token: null,
        api,
        deps: { runAgent: fakeAgent({ 'FIRST.md': 'one\n' }) },
    });
    assert.equal(first.ok, true);

    /* Same workspace, so the clone already exists and is sitting on the first
     * task's branch with its commit. */
    const second = await repoTask({
        repoRoot: w.root,
        workspaceRoot: w.workspaceRoot,
        owner: OWNER,
        fullName: FULL_NAME,
        task: 'second task',
        token: null,
        api,
        deps: { runAgent: fakeAgent({ 'SECOND.md': 'two\n' }) },
    });
    assert.equal(second.ok, true);
    assert.notEqual(second.branch, first.branch);

    /*
     * THE assertion: the second pull request's branch contains the second
     * task's file and NOT the first's. Without the reset, the second branch
     * would be cut from the first task's tip and its diff would claim both
     * changes.
     */
    const tree = w.treeAt(`refs/heads/${second.branch}`);
    assert.ok(tree.includes('SECOND.md'));
    assert.ok(!tree.includes('FIRST.md'), 'the second task must not carry the first\'s work');

    /* The first branch is still intact on the remote -- resetting the local
     * clone must not delete work already pushed. */
    assert.ok(w.refExists(`refs/heads/${first.branch}`));
    assert.ok(w.treeAt(`refs/heads/${first.branch}`).includes('FIRST.md'));
});

test('a task with no usable characters is refused before anything is cloned', async () => {
    const w = world();
    const api = fakeApi(w.origin);
    const agent = fakeAgent({});

    for (const bad of ['', '   ', null]) {
        await assert.rejects(() => repoTask({
            repoRoot: w.root,
            workspaceRoot: w.workspaceRoot,
            owner: OWNER,
            fullName: FULL_NAME,
            task: bad,
            token: null,
            api,
            deps: { runAgent: agent },
        }), ForgeError);
    }
    assert.equal(agent.calls.length, 0);
});

test('pullRequestBody keeps the end of an overlong log and says it trimmed', () => {
    const body = pullRequestBody({
        task: 'a task',
        fullName: FULL_NAME,
        branch: 'agent/a-task',
        log: `${'x'.repeat(80_000)}THE-END`,
    });

    assert.ok(body.length <= 60_000, `body was ${body.length}`);
    assert.match(body, /was trimmed to fit/);
    /* The END is what explains the diff, so that is the half kept. */
    assert.ok(body.endsWith('THE-END'));
    assert.match(body, /\*\*Task:\*\* `a task`/);
});

test('pullRequestBody states that nothing was reviewed', () => {
    const body = pullRequestBody({
        task: 'a task', fullName: FULL_NAME, branch: 'agent/a-task', log: 'short log',
    });
    /* The person reading this is about to merge it. */
    assert.match(body, /has been reviewed by a human/i);
    assert.match(body, /never touches the default branch/);
    assert.ok(body.endsWith('short log'));
});
