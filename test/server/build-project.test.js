/*
 * build-project.test.js -- compiling a directory that is already here.
 *
 * THE ASSERTION THIS FILE EXISTS FOR IS WHICH DIRECTORY GETS COMPILED, and it
 * is checked by capturing the spawn rather than by reading the response. A
 * route that answered `201 {slug}` and pointed the build at the wrong tree
 * would pass every status-code test in this file and fail the only one that
 * matters -- which is precisely the failure the route was written to avoid.
 * `/api/build/repo` would have reset the clone and compiled the default
 * branch while reporting success, so "it returned 201" is not evidence.
 *
 * No Docker and no toolchain: `spawnBuild` is injected, exactly as the upload
 * and repo legs already allow, and the test asserts the argv it would have
 * run. server/build-jobs.js separates `buildArgv` from the spawn for this
 * reason.
 *
 * Needs express; skips without it.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createApp, loadExpress } from '../../server/app.js';
import { buildArgv } from '../../server/build-jobs.js';

let expressAvailable = true;
try {
    await loadExpress();
} catch {
    expressAvailable = false;
}

const LOCAL_OWNER = 'local:operator';
const OWNER_DIR = LOCAL_OWNER.replace(/[^A-Za-z0-9._-]+/g, '-');
const REPO = 'Linc138/demo-project';

/**
 * A repo root with a game and a clone.
 *
 * `owner` on the game's record is what decides every ownership answer here;
 * `null` means a record with no owner, which is what the one game committed
 * to this repository really is.
 */
function scratch({ owner = LOCAL_OWNER, visibility = 'public', withRecord = true,
    withClone = true } = {}) {
    const root = mkdtempSync(join(tmpdir(), 'retroforge-buildproj-'));
    test.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'public'), { recursive: true });
    mkdirSync(join(root, 'dist'), { recursive: true });

    const game = join(root, 'games', 'a-game', 'source');
    mkdirSync(game, { recursive: true });
    writeFileSync(join(root, 'games', 'a-game', 'Makefile'), 'all:\n');
    writeFileSync(join(game, 'config.h'), '#define LIVES 3\n');
    if (withRecord) {
        writeFileSync(join(root, 'games', 'a-game', 'game.json'), JSON.stringify({
            slug: 'a-game', title: 'A Game', target: 'wii', status: 'done',
            visibility, ...(owner === null ? {} : { owner }),
        }));
    }

    if (withClone) {
        const clone = join(root, 'workspace', OWNER_DIR, 'Linc138', 'demo-project');
        mkdirSync(join(clone, '.git'), { recursive: true });
        writeFileSync(join(clone, 'Makefile'), 'RETROFORGE_TARGET ?= gba\n');
    }
    return root;
}

/** The queue, recording what it was asked to build. */
function recordingQueue(seen) {
    return {
        job: () => null,
        activeJobs: () => [],
        position: () => null,
        enqueue: () => {
            throw new Error('not used here');
        },
        enqueueBuild: (job) => {
            seen.push(job);
            return { position: 0 };
        },
    };
}

async function serve(repoRoot, seen, spawned) {
    const app = await createApp({
        repoRoot,
        queue: recordingQueue(seen),
        /*
         * Captured rather than run; the argv is the thing being asserted.
         *
         * Under `buildOptions`, not as a top-level parameter -- createApp
         * forwards that object into registerBuildRoutes whole. Passing
         * `spawnBuild` at the top level is silently ignored, which looks
         * exactly like a route that never spawned.
         */
        buildOptions: {
            spawnBuild: ({ dir, target, outName = null }) => {
                spawned.push({ dir, target, outName, argv: buildArgv({ dir, target }) });
                return { on: () => {}, kill: () => {} };
            },
        },
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    return `http://127.0.0.1:${server.address().port}`;
}

async function build(base, body) {
    const response = await fetch(`${base}/api/v1/build/project`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
}

/* ------------------------------------------------------- the right tree */

test('a game build compiles the GAME DIRECTORY, in place', { skip: !expressAvailable },
    async () => {
        /*
         * THE WHOLE POINT. Not a clone of it, not a copy, not a reset
         * checkout -- the directory on disk, so a hand edit made a moment ago
         * is what gets compiled.
         */
        const seen = [];
        const spawned = [];
        const root = scratch();
        const base = await serve(root, seen, spawned);

        const { status, body } = await build(base, { slug: 'a-game' });
        assert.equal(status, 201);
        assert.equal(body.slug, 'a-game');
        assert.equal(body.repo, null);

        assert.equal(seen.length, 1, 'one job was queued');
        seen[0].spawn();
        assert.equal(spawned.length, 1);
        assert.equal(spawned[0].dir, join(root, 'games', 'a-game'));
        assert.deepEqual(spawned[0].argv,
            ['forge/cli.js', 'import', join(root, 'games', 'a-game')],
            'the import <dir> leg, which neither clones nor resets');
    });

test('a repo build compiles the CLONE as it sits', { skip: !expressAvailable }, async () => {
    const seen = [];
    const spawned = [];
    const root = scratch();
    const base = await serve(root, seen, spawned);

    const { status, body } = await build(base, { repo: REPO });
    assert.equal(status, 201);
    assert.equal(body.repo, REPO);
    assert.equal(body.slug, null);

    seen[0].spawn();
    /*
     * realpathSync, because the clone lookup goes through the jail and the
     * jail CANONICALISES -- which is the property that stops a symlink
     * escaping it. On macOS /var is itself a symlink to /private/var, so the
     * raw tmpdir path and the resolved one differ by that prefix and the
     * first version of this assertion failed on a correct answer.
     */
    const clone = realpathSync(join(root, 'workspace', OWNER_DIR, 'Linc138', 'demo-project'));
    assert.equal(spawned[0].dir, clone);
    assert.deepEqual(spawned[0].argv, ['forge/cli.js', 'import', clone]);
});

test('the argv names NO ref, branch or reset -- that is the whole difference',
    { skip: !expressAvailable }, async () => {
        /*
         * Written as the rule rather than as `deepEqual` alone, because the
         * failure being guarded against is a future edit that adds a ref or
         * a `--from-repo` here "for consistency" with the other leg. Either
         * would reintroduce the reset, and a deepEqual updated alongside the
         * change would not complain.
         */
        const seen = [];
        const spawned = [];
        const base = await serve(scratch(), seen, spawned);
        await build(base, { repo: REPO });
        seen[0].spawn();

        const argv = spawned[0].argv.join(' ');
        for (const word of ['--from-repo', '--ref', '--branch', '--owner', 'clone']) {
            assert.equal(argv.includes(word), false, `argv names ${word}: ${argv}`);
        }
        assert.equal(spawned[0].argv[1], 'import');
    });

test('a forged game lands under its slug; a clone under its build id, never its repo name',
    { skip: !expressAvailable }, async () => {
        /*
         * build.sh derives the output directory from the compiled directory's
         * basename, so `artifactsAt` must agree or the done event and the
         * artefact route both look in an empty folder.
         *
         * A slug is unique, so a forged game keeps dist/<slug>. A clone's
         * basename is the REPOSITORY's name, which is not: before the December
         * 2026 security review two users with a repo called demo-project
         * shared dist/demo-project/, and one's build page served the other's
         * binary. So a clone build passes its id down (RETROFORGE_OUT_NAME)
         * and reads its artefacts from dist/<id>.
         */
        const seen = [];
        const spawned = [];
        const root = scratch();
        const base = await serve(root, seen, spawned);

        await build(base, { slug: 'a-game' });
        assert.equal(seen[0].artifactsAt, join(root, 'dist', 'a-game'));
        seen[0].spawn();
        assert.equal(spawned[0].outName, null);

        await build(base, { repo: REPO });
        assert.equal(seen[1].artifactsAt, join(root, 'dist', seen[1].id));
        assert.notEqual(seen[1].artifactsAt, join(root, 'dist', 'demo-project'));
        seen[1].spawn();
        assert.equal(spawned[1].outName, seen[1].id);
    });

test('it rides the same queue, with the same verdict', { skip: !expressAvailable },
    async () => {
        /* One build mechanism, not two. The job carries an owner, a target
         * and a decide function like every other build. */
        const seen = [];
        const base = await serve(scratch(), seen, []);
        await build(base, { slug: 'a-game', target: 'gc' });
        assert.equal(seen[0].owner, LOCAL_OWNER);
        assert.equal(seen[0].target, 'gc');
        assert.equal(typeof seen[0].decide, 'function');
        assert.equal(typeof seen[0].id, 'string');
    });

/* ---------------------------------------------- reclamation cannot reach it */

test('reclaiming old builds never deletes a game or a clone',
    { skip: !expressAvailable }, async () => {
        /*
         * THE CATASTROPHIC CASE, asserted rather than reasoned about in a
         * comment. `remember` deletes by BUILD ID -- workspace/builds/<owner>/
         * <id>, its log, and dist/<id>. A project build passes it an id whose
         * directories are not the project's, so churn cannot reach the user's
         * source. Enough builds to push well past the kept-builds ceiling.
         */
        const seen = [];
        const root = scratch();
        const base = await serve(root, seen, []);
        for (let i = 0; i < 25; i += 1) {
            const { status } = await build(base, { slug: 'a-game' });
            assert.equal(status, 201, `build ${i}`);
        }
        assert.equal(
            readFileSync(join(root, 'games', 'a-game', 'source', 'config.h'), 'utf8'),
            '#define LIVES 3\n', 'the game source survived reclamation');
        assert.ok(existsSync(join(root, 'workspace', OWNER_DIR, 'Linc138', 'demo-project')),
            'the clone survived reclamation');
    });

/* ------------------------------------------------------------- refusals */

test('exactly one project must be named', { skip: !expressAvailable }, async () => {
    const seen = [];
    const base = await serve(scratch(), seen, []);
    for (const body of [{}, { slug: 'a-game', repo: REPO }]) {
        const { status, body: answer } = await build(base, body);
        assert.equal(status, 400, JSON.stringify(body));
        assert.equal(answer.code, 'bad_request');
        assert.match(answer.error, /exactly one/);
    }
    assert.equal(seen.length, 0, 'nothing was queued');
});

test("a game that is not yours is refused, and nothing is queued",
    { skip: !expressAvailable }, async () => {
        /*
         * 403 rather than 404 because a public game's existence is not a
         * secret from someone who can see it in the gallery. The Source tab
         * still reads it -- view and remix is the licence -- and building is
         * where the line is, because build.sh overwrites dist/<slug>/, which
         * is the owner's download.
         */
        const seen = [];
        const base = await serve(scratch({ owner: 'github:999' }), seen, []);
        const { status, body } = await build(base, { slug: 'a-game' });
        assert.equal(status, 403);
        assert.equal(body.code, 'not_yours');
        assert.equal(seen.length, 0);
    });

test('a PRIVATE game of somebody else\'s is a 404, not a 403',
    { skip: !expressAvailable }, async () => {
        /* The existence of a private game IS a secret, so the refusal must be
         * the same one a nonexistent slug gets. */
        const seen = [];
        const base = await serve(
            scratch({ owner: 'github:999', visibility: 'private' }), seen, []);
        const { status, body } = await build(base, { slug: 'a-game' });
        assert.equal(status, 404);
        assert.equal(body.code, 'not_found');
        assert.equal(seen.length, 0);
    });

test('an OWNERLESS game is refused, and says nobody owns it', { skip: !expressAvailable },
    async () => {
        /*
         * The game committed to this repository is exactly this: forged
         * before games recorded an owner. "That is not your game" would be
         * misleading, because the truth is that it is nobody's and no
         * reconcile will change that.
         */
        const seen = [];
        const base = await serve(scratch({ owner: null }), seen, []);
        const { status, body } = await build(base, { slug: 'a-game' });
        assert.equal(status, 403);
        assert.equal(body.code, 'not_yours');
        assert.match(body.error, /no owner/);
        assert.equal(seen.length, 0);
    });

test('a game that does not exist is a 404', { skip: !expressAvailable }, async () => {
    const base = await serve(scratch(), [], []);
    for (const slug of ['no-such-game', '../../etc', 'Not A Slug']) {
        const { status } = await build(base, { slug });
        assert.equal(status, 404, slug);
    }
});

test('a repository with no clone yet says to start a session, not "no such repo"',
    { skip: !expressAvailable }, async () => {
        /*
         * The repository may well exist on GitHub; this instance simply has
         * no copy. "No such repository" would send somebody to look in the
         * wrong place.
         */
        const base = await serve(scratch({ withClone: false }), [], []);
        const { status, body } = await build(base, { repo: REPO });
        assert.equal(status, 400);
        assert.match(body.error, /no clone of/);
        assert.match(body.error, /Studio session/);
    });

test('a repository name that is not owner/name is refused', { skip: !expressAvailable },
    async () => {
        const root = scratch();
        const base = await serve(root, [], []);
        for (const repo of ['not-a-name', '../../etc/passwd', 'a/b/c']) {
            const { status, body } = await build(base, { repo });
            assert.equal(status, 400, repo);
            assert.equal(body.error.includes(root), false,
                `the refusal for ${repo} leaks a server path`);
        }
    });

test('an unknown target is refused before anything is queued',
    { skip: !expressAvailable }, async () => {
        const seen = [];
        const base = await serve(scratch(), seen, []);
        const { status, body } = await build(base, { slug: 'a-game', target: 'dreamcast64' });
        assert.equal(status, 400);
        assert.match(body.error, /target must be one of/);
        assert.equal(seen.length, 0);
    });
