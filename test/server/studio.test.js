/*
 * The Studio read endpoints.
 *
 * TWO THINGS THESE ASSERT THAT NOTHING ELSE DOES.
 *
 * First, that the workspace answers WITHOUT A GITHUB CONNECTION. createApp is
 * built here with no `github` object at all -- the state of every instance
 * with no OAuth app configured, which includes the machine this was written on
 * -- and every route still answers. If these endpoints were ever moved behind
 * `requireConnectable` or spread from `github`, this file is what fails.
 *
 * Second, that a jail refusal LEAKS NO PATH. resolveInside names absolute
 * paths in its message, which is right for an agent tool and wrong for a
 * browser response, and a 400 status alone does not prove the body is safe --
 * the first version of these routes returned the full server path with a
 * correct status code. The assertion is on the BODY.
 *
 * Express-gated by real feature detection, like every other HTTP test here, so
 * these skip in CI, which has no `npm install`. The logic they cover that must
 * hold everywhere lives in public/studio-*.js, which is pure and always runs.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createApp, loadExpress } from '../../server/app.js';
import { LOCAL_OWNER } from '../../server/auth.js';

let expressAvailable = true;
try {
    await loadExpress();
} catch {
    expressAvailable = false;
}

const REPO = 'Linc138/demo-project';

/* The owner id becomes a path component with non-word characters collapsed,
 * which is what `local:operator` -> `local-operator` is. Derived rather than
 * written, so a change to that rule does not silently misplace the fixture. */
const OWNER_DIR = LOCAL_OWNER.replace(/[^A-Za-z0-9._-]+/g, '-');

const PLAN = [
    '# Lamplight', '',
    '## Goal', '', 'A short original stealth game.', '',
    '## Milestones', '',
    '### M1 — The depot stands up', '', 'A room in GX.', '',
    '**Acceptance:** it builds.', '', '**Status:** done', '',
    '### M2 — One watchman', '', 'A patrol.', '',
    '**Acceptance:** the cone cannot see behind it.', '', '**Status:** done', '',
    '### M3 — Tune it', '', 'Sweep the constants.', '',
    '**Acceptance:** ranges are produced.', '',
    '## Constraints', '', '- devkitPPC.', '',
].join('\n');

function scratch({ withClone = true, withLedger = false } = {}) {
    const root = mkdtempSync(join(tmpdir(), 'retroforge-studio-'));
    test.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'games'), { recursive: true });
    mkdirSync(join(root, 'dist'), { recursive: true });

    if (withClone) {
        const clone = join(root, 'workspace', OWNER_DIR, 'Linc138', 'demo-project');
        mkdirSync(join(clone, 'source'), { recursive: true });
        mkdirSync(join(clone, '.git'), { recursive: true });
        mkdirSync(join(clone, 'build'), { recursive: true });
        writeFileSync(join(clone, 'PLAN.md'), PLAN);
        writeFileSync(join(clone, 'Makefile'),
            'RETROFORGE_TARGET ?= gba\ninclude $(DEVKITARM)/gba_rules\n');
        writeFileSync(join(clone, 'source', 'main.c'), 'int main(void){return 0;}\n');
        /*
         * Two probes the listing must hide, each catchable by exactly one
         * rule: a .c inside build/ (only the directory rule) and a dotfile
         * with a source extension (only the dotfile rule). A .o here would
         * be hidden by its extension and prove neither.
         */
        writeFileSync(join(clone, 'build', 'leftover.c'), 'stale\n');
        writeFileSync(join(clone, '.secret.c'), 'hidden\n');

        /* A sibling of the clone, which must never be listed as a project. */
        writeFileSync(
            join(root, 'workspace', OWNER_DIR, 'Linc138', 'demo-project.memory.md'),
            '# memory\n',
        );
    }

    if (withLedger) {
        mkdirSync(join(root, 'state', 'sessions'), { recursive: true });
        const lines = [
            { at: '2026-11-02T10:00:00.000Z', kind: 'studio', owner: LOCAL_OWNER, repo: REPO, milestone: 'M1', outcome: 'opened', pullRequest: 'https://github.com/Linc138/demo-project/pull/1', costUsd: 2.5, turns: 11 },
            { at: '2026-11-05T10:00:00.000Z', kind: 'studio', owner: LOCAL_OWNER, repo: REPO, milestone: 'M2', outcome: 'opened', pullRequest: 'https://github.com/Linc138/demo-project/pull/2', costUsd: null, turns: 7 },
            /* Another account's session, same repository name. */
            { at: '2026-11-06T10:00:00.000Z', kind: 'studio', owner: 'github:999', repo: REPO, milestone: 'M3', outcome: 'opened', pullRequest: 'https://example.invalid/leaked', costUsd: 99, turns: 1 },
            /* Another repository, same account. */
            { at: '2026-11-07T10:00:00.000Z', kind: 'studio', owner: LOCAL_OWNER, repo: 'Linc138/other', milestone: 'M1', outcome: 'failed', pullRequest: null, costUsd: 1, turns: 2 },
        ].map((row) => JSON.stringify(row)).join('\n');
        writeFileSync(join(root, 'state', 'sessions', '2026-11.jsonl'), `${lines}\n`);
    }

    return root;
}

/* NO `github` KEY. That is the condition under test, not an omission. */
async function serve(repoRoot) {
    const app = await createApp({ repoRoot, queue: stubQueue() });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    return `http://127.0.0.1:${server.address().port}`;
}

function stubQueue() {
    return {
        job: () => null,
        activeJobs: () => [],
        position: () => null,
        enqueue: () => {
            throw new Error('not used here');
        },
    };
}

const get = async (base, path) => {
    const response = await fetch(`${base}${path}`);
    return { status: response.status, body: await response.json() };
};

/* ------------------------------------------- answering with no GitHub ---- */

test('the workspace answers with no GitHub connection configured', { skip: !expressAvailable }, async () => {
    /*
     * The load-bearing test of this whole file. /api/github reports
     * `available:false` on an instance with no OAuth app, and if the
     * workspace were gated on that -- which the obvious reading of "connected
     * repo + file tree" invites -- every panel would be unreachable on any
     * instance nobody has configured, including the one that has to
     * demonstrate the feature.
     */
    const base = await serve(scratch());

    const github = await get(base, '/api/github');
    assert.equal(github.body.available, false, 'the fixture must have no connection');

    for (const path of [
        '/api/studio/projects',
        `/api/studio/project?repo=${REPO}`,
        `/api/studio/plan?repo=${REPO}`,
        `/api/studio/files?repo=${REPO}`,
        `/api/studio/sessions?repo=${REPO}`,
    ]) {
        const { status } = await get(base, path);
        assert.equal(status, 200, `${path} should answer without a connection`);
    }
});

/* ---------------------------------------------------------- projects ---- */

test('a clone on disk is findable without a token', { skip: !expressAvailable }, async () => {
    const { body } = await get(await serve(scratch()), '/api/studio/projects');

    assert.deepEqual(body.projects.map((p) => p.repo), [REPO]);
    assert.equal(body.projects[0].cloned, true, 'it has a .git, so it is a clone');
});

test('a clone\'s sibling files are not offered as projects', { skip: !expressAvailable }, async () => {
    /*
     * `<repo>.memory.md` and `<repo>.task-log.md` live beside the clone by
     * design -- CLAUDE.md's workspace rule -- so a naive readdir would offer
     * a repository called "demo-project.memory.md".
     */
    const { body } = await get(await serve(scratch()), '/api/studio/projects');

    assert.equal(body.projects.length, 1);
    assert.ok(!body.projects.some((p) => p.repo.includes('.memory')), JSON.stringify(body));
});

test('no workspace at all is an empty list rather than a 500', { skip: !expressAvailable }, async () => {
    const { status, body } = await get(
        await serve(scratch({ withClone: false })), '/api/studio/projects',
    );

    assert.equal(status, 200);
    assert.deepEqual(body.projects, []);
});

/* ----------------------------------------------------------- project ---- */

test('the project\'s console is detected, with the evidence', { skip: !expressAvailable }, async () => {
    const { body } = await get(await serve(scratch()), `/api/studio/project?repo=${REPO}`);

    assert.equal(body.cloned, true);
    assert.equal(body.detected.ok, true);
    assert.equal(body.detected.target, 'gba');
    assert.equal(body.detected.declared, true, 'RETROFORGE_TARGET is read before the markers');
});

test('no clone means detected is null, not a refusal', { skip: !expressAvailable }, async () => {
    /*
     * Two different facts: "nothing to inspect yet" against "inspected, and
     * its toolchain is unrecognised". The panel says different things about
     * them, so the API must not flatten them together.
     */
    const { body } = await get(
        await serve(scratch({ withClone: false })), `/api/studio/project?repo=${REPO}`,
    );

    assert.equal(body.cloned, false);
    assert.equal(body.detected, null);
});

/* -------------------------------------------------------------- plan ---- */

test('the plan is parsed into milestones with their statuses', { skip: !expressAvailable }, async () => {
    const { body } = await get(await serve(scratch()), `/api/studio/plan?repo=${REPO}`);

    assert.equal(body.exists, true);
    assert.equal(body.plan.title, 'Lamplight');
    assert.deepEqual(body.plan.milestones.map((m) => [m.id, m.done]),
        [['M1', true], ['M2', true], ['M3', false]]);
});

test('a missing plan is reported as absent, not as an error', { skip: !expressAvailable }, async () => {
    /* A repository gets a PLAN.md when somebody writes one. */
    const { status, body } = await get(
        await serve(scratch()), `/api/studio/plan?repo=${REPO}&plan=docs/NOPE.md`,
    );

    assert.equal(status, 200);
    assert.equal(body.exists, false);
    assert.equal(body.plan, null);
});

/* ------------------------------------------------------------- files ---- */

test('the tree hides build output and dotfiles, and each rule is load-bearing', { skip: !expressAvailable }, async () => {
    const { body } = await get(await serve(scratch()), `/api/studio/files?repo=${REPO}`);
    const paths = body.entries.map((e) => e.path);

    assert.ok(paths.includes(join('source', 'main.c')), JSON.stringify(paths));
    assert.ok(paths.includes('Makefile'));
    /* Only the directory rule can hide a .c inside build/ ... */
    assert.ok(!paths.some((p) => p.includes('build')), 'build output was listed');
    /* ... and only the dotfile rule can hide a .c called .secret.c. */
    assert.ok(!paths.some((p) => p.includes('secret')), 'a dotfile was listed');
});

/* ---------------------------------------------------------- the jail ---- */

test('a traversal is refused AND the refusal names no server path', { skip: !expressAvailable }, async () => {
    /*
     * THE BODY, NOT JUST THE STATUS. The first version of these routes
     * forwarded resolveInside's message, which is correct for an agent inside
     * the sandbox and a disclosure here: it handed any signed-in user the
     * instance's absolute directory layout, with a perfectly correct 400.
     * Found by reading what a traversal actually returned.
     */
    const root = scratch();
    const base = await serve(root);

    for (const path of [
        `/api/studio/plan?repo=${REPO}&plan=../../../../../../etc/passwd`,
        `/api/studio/files?repo=${REPO}&path=../../..`,
        '/api/studio/project?repo=../../other/thing',
        '/api/studio/project?repo=not-a-repo-name',
    ]) {
        const { status, body } = await get(base, path);
        assert.equal(status, 400, `${path} should be refused`);
        assert.ok(body.error, 'and say something');
        assert.ok(!body.error.includes(root), `${path} leaked the repo root: ${body.error}`);
        assert.ok(!body.error.includes(tmpdir()), `${path} leaked a path: ${body.error}`);
    }
});

test('a missing repo parameter says what to pass', { skip: !expressAvailable }, async () => {
    const { status, body } = await get(await serve(scratch()), '/api/studio/project');

    assert.equal(status, 400);
    assert.match(body.error, /repo=owner\/name/);
});

/* ---------------------------------------------------------- sessions ---- */

test('sessions are filtered by repository AND by account', { skip: !expressAvailable }, async () => {
    /*
     * The ledger is one file per month for the WHOLE INSTANCE, so two
     * operators' sessions share it. Filtering on the repository alone would
     * show one account's pull requests and costs to another -- and the
     * fixture plants exactly that row to prove it does not.
     */
    const { body } = await get(
        await serve(scratch({ withLedger: true })), `/api/studio/sessions?repo=${REPO}`,
    );

    assert.deepEqual(body.sessions.map((s) => s.milestone), ['M2', 'M1'], 'newest first');
    assert.ok(!JSON.stringify(body).includes('leaked'), 'another account\'s row was returned');
    assert.ok(!body.sessions.some((s) => s.repo === 'Linc138/other'), 'another repo leaked in');
});

test('the newest session is the one the project strip reports', { skip: !expressAvailable }, async () => {
    const { body } = await get(
        await serve(scratch({ withLedger: true })), `/api/studio/project?repo=${REPO}`,
    );

    assert.equal(body.lastSession.milestone, 'M2');
    assert.equal(body.lastSession.pullRequest, 'https://github.com/Linc138/demo-project/pull/2');
    assert.equal(body.sessionCount, 2);
});

test('an unmeasured cost stays null rather than becoming zero', { skip: !expressAvailable }, async () => {
    /* forge/ledger.js's invariant: null, never 0, when nothing was measured.
     * Summing an unmeasured session as free is the bug that invariant exists
     * to prevent, and a panel is where it would show. */
    const { body } = await get(
        await serve(scratch({ withLedger: true })), `/api/studio/sessions?repo=${REPO}`,
    );

    assert.equal(body.sessions.find((s) => s.milestone === 'M2').costUsd, null);
    assert.equal(body.sessions.find((s) => s.milestone === 'M1').costUsd, 2.5);
});

test('no ledger yet is an empty history rather than a 500', { skip: !expressAvailable }, async () => {
    const { status, body } = await get(await serve(scratch()), `/api/studio/sessions?repo=${REPO}`);

    assert.equal(status, 200);
    assert.deepEqual(body.sessions, []);
    assert.equal(body.unreadable, 0);
});
