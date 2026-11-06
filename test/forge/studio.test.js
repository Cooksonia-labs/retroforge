/*
 * A studio session, end to end, with a real git remote and a fake agent.
 *
 * `git init --bare` stands in for GitHub, exactly as repo-task.test.js does, so
 * the clone, the branch, the commit and the push are real and the assertions
 * are about what ended up in the remote's refs. Only the agent and the GitHub
 * API are faked.
 *
 * THE DONE-WHEN OF THIS WHOLE PROMPT IS ONE TEST HERE: `a second session is
 * told what the first one decided`. Two consecutive sessions producing two
 * pull requests is easy and proves nothing -- two pull requests is what Prompt
 * 32 already did twice. What makes it long-project mode is that session 2's
 * prompt contains session 1's notes, and that is asserted against the
 * instructions the second agent was actually handed.
 *
 * THE OTHER ASSERTIONS THAT MATTER ARE THE ONES ABOUT FAILURE.
 *
 *   - a session that THREW still appends a memory entry, because it recorded
 *     notes and spent money and "we tried M3 and it failed" is what the next
 *     session needs to know. repoTask throws on a failed session, so a
 *     capture taken from its return value would lose all of it;
 *   - a session whose agent said the acceptance was NOT met marks PLAN.md `in
 *     progress`, never `done` and never nothing -- an absent status reads as
 *     work nobody started;
 *   - the status change is INSIDE the commit, so the next session's view of
 *     the plan arrives in the same pull request as the work it describes.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
    existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { readMemory } from '../../forge/memory.js';
import { parsePlan } from '../../forge/plan.js';
import {
    DEFAULT_STUDIO_BUILDS,
    DEFAULT_STUDIO_MAX_USD,
    StudioError,
    resolveMilestone,
    studioSession,
    taskNameFor,
} from '../../forge/studio.js';
import { milestonePullBody } from '../../forge/studio-report.js';

const AS = [
    '-c', 'user.name=Retro Forge Test',
    '-c', 'user.email=test@retroforge.invalid',
];
const sh = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

const OWNER = 'github:1234';
const FULL_NAME = 'octocat/depot';
const EM = '—';

const PLAN = `# Lamplight

## Goal

A courier crosses a lamplit depot without being seen.

## Milestones

### M1 ${EM} The depot stands up

LEVEL-LOADS-AND-DRAWS

**Acceptance:** the DOL boots and the room is on screen.

### M2 ${EM} The courier moves

STICK-MOVES-THE-COURIER

**Acceptance:** the stick moves the courier and walls stop it.

### M3 ${EM} One watchman

PATROL-PATH-AND-VISION-CONE

**Acceptance:** walking into the cone is detected; walking behind a crate is not.

## Constraints

640x480, one framebuffer, 60 Hz.

## Open questions

Whether the meter should decay while crouched.
`;

const CONDUCT = {
    lead: 'CONDUCT-LEAD',
    sections: [{ heading: 'Hard rules', body: 'CONDUCT-HARD-RULES' }],
};

/** A bare origin on `main` holding a PLAN.md, plus an empty workspace. */
function world({ plan = PLAN, planPath = 'PLAN.md' } = {}) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'rf-studio-')));
    test.after(() => rmSync(root, { recursive: true, force: true }));

    const origin = join(root, 'origin.git');
    execFileSync('git', ['init', '--bare', '-b', 'main', origin]);

    const seed = join(root, 'seed');
    execFileSync('git', ['clone', '--quiet', origin, seed]);
    mkdirSync(join(seed, planPath, '..'), { recursive: true });
    writeFileSync(join(seed, planPath), plan);
    writeFileSync(join(seed, 'README.md'), 'a depot\n');
    sh([...AS, 'add', '--all'], seed);
    sh([...AS, 'commit', '--message', 'seed'], seed);
    sh(['push', '--quiet', 'origin', 'HEAD:refs/heads/main'], seed);

    const workspaceRoot = join(root, 'workspace');
    mkdirSync(workspaceRoot, { recursive: true });

    return {
        root,
        origin,
        workspaceRoot,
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
        mainTip: () => sh(['rev-parse', 'refs/heads/main'], origin),
    };
}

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
            return { number: pulls.length, url: `https://example.invalid/pull/${pulls.length}`, truncatedBody: false };
        },
    };
}

/**
 * An agent that writes files, records notes and answers the verdict.
 *
 * Its `instructions` are kept, which is how the second-session test reads what
 * the agent was actually told rather than what this file hoped it was told.
 */
function fakeAgent({
    files = { 'source/watchman.c': '/* a watchman */\n' },
    notes = [],
    acceptanceMet = true,
    description = 'Added the watchman, its patrol waypoints and the vision cone, and tuned '
        + 'the cone after the crate stopped hiding the courier.',
    isError = false,
    output = 'done',
} = {}) {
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
            description,
            notes,
            acceptanceMet,
            turns: 11,
            costUsd: 2.5,
            sessionId: 'fake-studio-session',
            toolCalls: Object.keys(files).map((path) => ({
                tool: 'write_file', detail: path, ok: true,
            })),
        };
    };
    run.calls = calls;
    return run;
}

const sessionOn = ({ w, api, runAgent, ...rest }) => studioSession({
    repoRoot: w.root,
    workspaceRoot: w.workspaceRoot,
    owner: OWNER,
    source: FULL_NAME,
    token: null,
    api,
    conduct: CONDUCT,
    deps: { runAgent },
    ...rest,
});

/* ------------------------------------------------- picking the milestone */

test('with no --milestone, the first one not marked done is chosen', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'rf-pick-')));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, 'PLAN.md'), PLAN);

    assert.equal(resolveMilestone({ dir }).milestone.id, 'M1');
    assert.equal(resolveMilestone({ dir, milestone: 'M3' }).milestone.id, 'M3');
});

test('a repository with no PLAN.md says so, and says where one comes from', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'rf-noplan-')));
    test.after(() => rmSync(dir, { recursive: true, force: true }));

    assert.throws(() => resolveMilestone({ dir }), (error) => {
        assert.ok(error instanceof StudioError);
        assert.match(error.message, /PLAN\.md is not in this repository/);
        assert.match(error.message, /forge import/);
        return true;
    });
});

test('a plan with every milestone done is a refusal, not a guess', () => {
    /* Picking one to redo would be this program deciding the project is not
     * finished when its own plan says it is. */
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'rf-alldone-')));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, 'PLAN.md'), PLAN.replace(
        /\*\*Acceptance:\*\* (.*)/g,
        '**Acceptance:** $1\n\n**Status:** done',
    ));

    assert.throws(() => resolveMilestone({ dir }), (error) => {
        assert.match(error.message, /every milestone .* is marked done/);
        assert.match(error.message, /M1, M2, M3/);
        assert.match(error.message, /--milestone/);
        return true;
    });
});

test('the branch is named for the milestone and is the same on a re-run', () => {
    /* A fixed branch is what lets a second attempt recognise its own previous
     * one -- the reasoning import.js gives for pinning `propose plan`. */
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'rf-branch-')));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, 'PLAN.md'), PLAN);

    const first = taskNameFor(resolveMilestone({ dir, milestone: 'M3' }).milestone);
    const second = taskNameFor(resolveMilestone({ dir, milestone: 'M3' }).milestone);
    assert.equal(first, second);
    assert.match(first, /^M3 One watchman$/);
});

/* -------------------------------------------------------------- refusals */

test('a local directory is refused, because a session ends in a pull request', async () => {
    const w = world();
    await assert.rejects(
        () => sessionOn({
            w,
            api: fakeApi(w.origin),
            runAgent: fakeAgent(),
            source: w.root,
        }),
        (error) => {
            assert.ok(error instanceof StudioError);
            assert.match(error.message, /ends in a pull request/);
            assert.match(error.message, /GitHub remote/);
            assert.match(error.message, /forge import/);
            return true;
        },
    );
});

test('no connected account is refused before anything is cloned', async () => {
    const w = world();
    const agent = fakeAgent();
    await assert.rejects(
        () => sessionOn({ w, api: null, runAgent: agent }),
        (error) => {
            assert.match(error.message, /needs a connected GitHub account/);
            return true;
        },
    );
    assert.equal(agent.calls.length, 0, 'the agent must not have run');
});

/* --------------------------------------------------- one successful session */

test('a session commits, pushes, opens a pull request and records a memory entry', async () => {
    const w = world();
    const api = fakeApi(w.origin);
    const agent = fakeAgent({
        notes: [
            { kind: 'decision', text: 'GRRLIB_Render stays the frame boundary.' },
            { kind: 'constant', text: 'VISION_HALF_ANGLE 0.52 rad.' },
        ],
    });

    const result = await sessionOn({ w, api, runAgent: agent, milestone: 'M3' });

    assert.equal(result.ok, true);
    assert.equal(result.milestone, 'M3');
    assert.equal(result.sessionNumber, 1);
    assert.match(result.branch, /^agent\/m3-one-watchman$/);
    assert.ok(w.refExists(`refs/heads/${result.branch}`), 'the branch was not pushed');
    assert.equal(api.pulls.length, 1);

    /* The default branch is untouched. */
    assert.equal(w.remoteFile('refs/heads/main', 'PLAN.md'), PLAN.trimEnd());

    const memory = readMemory(result.memoryPath);
    assert.equal(memory.entries.length, 1);
    const [entry] = memory.entries;
    assert.equal(entry.kind, 'session');
    assert.match(entry.ref, /^1 — M3$/);
    assert.match(entry.summary, /Added the watchman/);
    assert.deepEqual(entry.notes.map((n) => n.kind), ['decision', 'constant']);
    assert.match(readFileSync(result.memoryPath, 'utf8'), /example\.invalid\/pull\/1/);
    assert.match(readFileSync(result.memoryPath, 'utf8'), /\$2\.50 over 11 turns/);
});

test('the project memory is NOT in the committed tree', async () => {
    /*
     * The `git add --all` rule. The memory lives beside the clone precisely so
     * that forge's own bookkeeping cannot be swept into somebody's pull
     * request -- the description.md bug, one file over.
     */
    const w = world();
    const result = await sessionOn({
        w, api: fakeApi(w.origin), runAgent: fakeAgent(), milestone: 'M3',
    });

    const tree = w.treeAt(`refs/heads/${result.branch}`);
    assert.ok(!tree.some((p) => p.includes('memory.md')), tree.join(' '));
    assert.ok(!tree.some((p) => p.includes('task-log')), tree.join(' '));
    assert.ok(tree.includes('source/watchman.c'), 'the agent\'s own file should be there');
    assert.ok(!existsSync(join(result.memoryPath, '..', 'depot', 'FORGE-MEMORY.md')));
});

/* ----------------------------------------- the verdict reaches PLAN.md */

test('a met acceptance marks the milestone done, inside the commit', async () => {
    const w = world();
    const result = await sessionOn({
        w,
        api: fakeApi(w.origin),
        runAgent: fakeAgent({ acceptanceMet: true }),
        milestone: 'M3',
    });

    /* Read out of the REMOTE's committed tree, not the working copy: the point
     * is that the next session, which clones from the remote, sees it. */
    const committed = w.remoteFile(`refs/heads/${result.branch}`, 'PLAN.md');
    const plan = parsePlan(committed);
    assert.equal(plan.milestones[2].done, true, 'M3 should be done');
    assert.equal(plan.milestones[0].done, false, 'M1 must not have been touched');
    assert.equal(plan.milestones[1].done, false, 'M2 must not have been touched');
});

test('an unmet acceptance marks it IN PROGRESS, never done and never nothing', async () => {
    /*
     * The honest middle, and the whole reason done() requires a verdict.
     * `done` from a session that did three quarters of the work would hand the
     * next session a plan claiming work that is not there; an ABSENT status
     * would read as a milestone nobody had started, after a session that cost
     * real money.
     */
    const w = world();
    const result = await sessionOn({
        w,
        api: fakeApi(w.origin),
        runAgent: fakeAgent({ acceptanceMet: false }),
        milestone: 'M3',
    });

    const plan = parsePlan(w.remoteFile(`refs/heads/${result.branch}`, 'PLAN.md'));
    assert.equal(plan.milestones[2].done, false);
    assert.equal(plan.milestones[2].status, 'in progress');
    assert.equal(result.acceptanceMet, false);
});

test('the pull request body states the verdict, both ways', async () => {
    for (const met of [true, false]) {
        const w = world();
        const api = fakeApi(w.origin);
        await sessionOn({
            w, api, runAgent: fakeAgent({ acceptanceMet: met }), milestone: 'M3',
        });
        const { body, title } = api.pulls[0];
        assert.match(title, /^M3 — One watchman$/);
        if (met) {
            assert.match(body, /reports this acceptance is met/);
            assert.match(body, /marked `done`/);
        } else {
            assert.match(body, /reports this acceptance is NOT yet met/);
            assert.match(body, /marked\s+`in progress`/);
        }
    }
});

/* ------------------------------------------------ the second session */

test('a second session is told what the first one decided', async () => {
    /*
     * THE DONE-WHEN. Two pull requests is what Prompt 32 already did; what
     * makes this long-project mode is that session 2's prompt carries session
     * 1's notes, asserted against the instructions the second agent was
     * actually handed.
     */
    const w = world();
    const api = fakeApi(w.origin);

    const first = await sessionOn({
        w,
        api,
        milestone: 'M1',
        runAgent: fakeAgent({
            files: { 'source/level.c': '/* the depot */\n' },
            notes: [
                { kind: 'decision', text: 'SESSION-ONE-DECISION: GRRLIB owns the flip.' },
                { kind: 'hardware', text: 'SESSION-ONE-HARDWARE: never run on a console.' },
            ],
        }),
    });
    assert.equal(first.sessionNumber, 1);

    const secondAgent = fakeAgent({ files: { 'source/player.c': '/* courier */\n' } });
    const second = await sessionOn({
        w, api, runAgent: secondAgent, milestone: 'M2',
    });

    assert.equal(second.sessionNumber, 2);
    assert.equal(api.pulls.length, 2, 'two consecutive sessions, two pull requests');

    const told = secondAgent.calls[0].instructions;
    assert.match(told, /SESSION-ONE-DECISION/);
    assert.match(told, /SESSION-ONE-HARDWARE/);
    assert.match(told, /session 2/);
    assert.match(told, /Treat them as settled/);
    assert.doesNotMatch(told, /Nothing yet/);

    /* And it is working on M2, not re-reading M1's body. */
    assert.match(told, /STICK-MOVES-THE-COURIER/);
    assert.doesNotMatch(told, /LEVEL-LOADS-AND-DRAWS/);

    /* Both entries in one file, oldest first. */
    const memory = readMemory(second.memoryPath);
    assert.equal(memory.entries.length, 2);
    assert.deepEqual(memory.entries.map((e) => e.ref), ['1 — M1', '2 — M2']);
});

test("a second session's hardware findings reach its pull request", async () => {
    /*
     * The loop Prompt 34 closes: a measurement recorded once is quoted in
     * every pull request after it, so a reviewer does not have to go and look.
     */
    const w = world();
    const api = fakeApi(w.origin);
    await sessionOn({
        w,
        api,
        milestone: 'M1',
        runAgent: fakeAgent({
            notes: [{ kind: 'hardware', text: '3412 frames, 99.7% at one retrace.' }],
        }),
    });
    await sessionOn({ w, api, runAgent: fakeAgent(), milestone: 'M2' });

    assert.match(api.pulls[1].body, /3412 frames, 99\.7% at one retrace/);
    assert.doesNotMatch(api.pulls[1].body, /not hardware-verified/);
});

/* --------------------------------------------------- when it goes wrong */

test('a FAILED session still appends a memory entry', async () => {
    /*
     * The design property that is easiest to lose. repoTask throws on a failed
     * session, so a capture taken from its return value would lose the notes,
     * the cost and the fact that it was attempted at all -- and the next
     * session would start over with no idea M3 had been tried.
     */
    const w = world();
    const api = fakeApi(w.origin);
    const agent = fakeAgent({
        isError: true,
        output: 'the compiler never finished',
        notes: [{ kind: 'decision', text: 'TRIED-AND-FAILED: the obj loader needs a flush.' }],
    });

    await assert.rejects(() => sessionOn({ w, api, runAgent: agent, milestone: 'M3' }));

    /* The memory still has the entry, with the note the session managed to
     * record before it died. */
    const memoryPath = join(w.workspaceRoot, 'github-1234', 'octocat', 'depot.memory.md');
    assert.ok(existsSync(memoryPath), 'no memory entry was written for a failed session');
    const memory = readMemory(memoryPath);
    assert.equal(memory.entries.length, 1);
    assert.match(memory.entries[0].summary, /failed/);
    assert.deepEqual(
        memory.entries[0].notes.map((n) => n.text),
        ['TRIED-AND-FAILED: the obj loader needs a flush.'],
    );
    assert.equal(api.pulls.length, 0, 'a failed session must not open a pull request');
});

test('a session that changed nothing records that, and opens no pull request', async () => {
    const w = world();
    const api = fakeApi(w.origin);
    const result = await sessionOn({
        w, api, runAgent: fakeAgent({ files: {} }), milestone: 'M3',
    });

    assert.equal(result.ok, false);
    assert.equal(result.changed, false);
    assert.equal(api.pulls.length, 0);

    const memory = readMemory(result.memoryPath);
    assert.equal(memory.entries.length, 1);
    assert.match(memory.entries[0].summary, /without changing any files/);
});

/* ------------------------------------------------------------ the budgets */

test('the studio budgets are separate from the forge ones, and overridable', async () => {
    const w = world();
    const defaults = await sessionOn({
        w, api: fakeApi(w.origin), runAgent: fakeAgent(), milestone: 'M3',
    });
    assert.equal(defaults.maxUsd, DEFAULT_STUDIO_MAX_USD);
    assert.equal(defaults.buildBudget, DEFAULT_STUDIO_BUILDS);
    assert.ok(DEFAULT_STUDIO_MAX_USD > 5, 'the forge cap of $5 is known to be too low');
    assert.ok(DEFAULT_STUDIO_BUILDS > 0, 'a repo task gets 0 builds; a milestone cannot');

    const w2 = world();
    const raised = await sessionOn({
        w: w2,
        api: fakeApi(w2.origin),
        runAgent: fakeAgent(),
        milestone: 'M3',
        env: { FORGE_STUDIO_MAX_USD: '40', FORGE_STUDIO_BUILDS: '9' },
    });
    assert.equal(raised.maxUsd, 40);
    assert.equal(raised.buildBudget, 9);
});

/* ------------------------------------------------- a plan deeper in the tree */

test('a plan in a subdirectory gets its own memory and its own milestones', async () => {
    const w = world({ planPath: 'templates/stealth-3d/PLAN.md' });
    const api = fakeApi(w.origin);
    const agent = fakeAgent();

    const result = await sessionOn({
        w, api, runAgent: agent, planPath: 'templates/stealth-3d/PLAN.md', milestone: 'M3',
    });

    assert.match(result.memoryPath, /depot\.templates-stealth-3d\.memory\.md$/);
    assert.match(agent.calls[0].instructions, /templates\/stealth-3d\/PLAN\.md/);

    /* And the status landed in the nested file, not a new one at the root. */
    const tree = w.treeAt(`refs/heads/${result.branch}`);
    assert.ok(tree.includes('templates/stealth-3d/PLAN.md'));
    assert.ok(!tree.includes('PLAN.md'), tree.join(' '));
});

/* ---------------------------------------------- the hardware section's words */

test('with no measurement, the body says NOT hardware-verified in those words', () => {
    /*
     * A body that omitted the subject would read as a pull request with
     * nothing to say about hardware, which on a screen is indistinguishable
     * from one that passed.
     */
    const plan = parsePlan(PLAN);
    const body = milestonePullBody({
        plan,
        milestone: plan.milestones[2],
        fullName: FULL_NAME,
        branch: 'agent/m3-one-watchman',
        base: 'main',
        log: 'a log',
        session: { description: 'Did the watchman.' },
        acceptanceMet: true,
        hardware: [],
    });

    assert.match(body, /### Hardware/);
    assert.match(body, /not hardware-verified/);
    assert.match(body, /forge perf/);
});

test('an over-long log is trimmed from the FRONT, keeping what went wrong', () => {
    const plan = parsePlan(PLAN);
    const body = milestonePullBody({
        plan,
        milestone: plan.milestones[0],
        fullName: FULL_NAME,
        branch: 'agent/m1',
        base: 'main',
        log: `${'x'.repeat(80_000)}THE-LAST-THING-THAT-HAPPENED`,
        session: { description: 'Did it.' },
        acceptanceMet: true,
    });

    assert.ok(body.length < 62_000, `the body is ${body.length} characters`);
    assert.match(body, /THE-LAST-THING-THAT-HAPPENED/);
    assert.match(body, /earlier characters of the log/);
});
