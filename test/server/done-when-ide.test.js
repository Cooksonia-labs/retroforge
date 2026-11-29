/*
 * done-when-ide.test.js -- Prompt 47's done-when, as one sequence.
 *
 * "I can open a forged game's C in the browser, change a config.h constant by
 * hand in Studio, press Build, watch the Problems panel on a deliberate
 * syntax error, fix it, and play the rebuilt game -- no AI involved in the
 * loop unless I ask."
 *
 * WHY THIS FILE EXISTS WHEN EVERY ROUTE IS ALREADY TESTED. The per-route
 * tests each assume the step before them worked. A listing whose paths the
 * file route will not accept, a save whose bytes the build does not see, a
 * build log the parser cannot resolve back into the tree -- every one of
 * those passes both tests either side of it and breaks the thing the prompt
 * asks for. This runs the steps IN ORDER, feeding each one the previous
 * one's actual output.
 *
 * NO DOCKER HERE, AND THE LINE IS DRAWN HONESTLY. The build spawn is
 * injected, so what this proves is the WIRING: the right directory is
 * compiled, with the user's saved bytes in it, and a real compiler
 * transcript resolves back onto the listing. The compile itself is
 * scripts/smoke.sh stage 11, which runs the same sequence through Docker and
 * is skipped where Docker is absent.
 *
 * AND STEP 5 IS NOT HERE AT ALL. Nothing in this repository can run a Wii
 * binary; CLAUDE.md is explicit that the playtest is Linden's every time. The
 * build is proven by the artefact and the gate, and the PLAYING is reported
 * as his to do rather than claimed.
 *
 * NO AI IS INVOLVED, which is asserted rather than assumed: the stub queue
 * fails the test if anything enqueues a forge run.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

import { createApp, loadExpress } from '../../server/app.js';
import { byFile, locate, parseProblems } from '../../public/problems.js';
import { sourceView } from '../../public/source-view.js';

let expressAvailable = true;
try {
    await loadExpress();
} catch {
    expressAvailable = false;
}
const haveGit = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
const ready = expressAvailable && haveGit;

const LOCAL_OWNER = 'local:operator';
const OWNER_DIR = LOCAL_OWNER.replace(/[^A-Za-z0-9._-]+/g, '-');
const REPO = 'Linc138/demo-project';
const SLUG = 'a-forged-game';

const CONFIG_H = [
    '#ifndef CONFIG_H',
    '#define CONFIG_H',
    '',
    '#define LIVES 3',
    '#define STAGE_COUNT 12',
    '',
    '#endif',
    '',
].join('\n');

const MAIN_C = [
    '#include "config.h"',
    '#include "game_state.h"',
    '',
    'static Run run;',
    '',
    'int main(void) {',
    '    return run.lives;',
    '}',
    '',
].join('\n');

function git(dir, args) {
    const run = spawnSync('git', args, {
        cwd: dir,
        encoding: 'utf8',
        env: {
            ...process.env,
            GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.invalid',
            GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.invalid',
            GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null',
        },
    });
    if (run.status !== 0) {
        throw new Error(`git ${args.join(' ')}: ${run.stderr || run.stdout}`);
    }
    return run.stdout.trim();
}

/** A repo root with one forged game AND one connected clone of the same tree. */
function world() {
    const root = mkdtempSync(join(tmpdir(), 'retroforge-donewhen-'));
    test.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'public'), { recursive: true });
    mkdirSync(join(root, 'dist'), { recursive: true });
    mkdirSync(join(root, 'workspace', 'builds'), { recursive: true });

    /* The shared engine, where server/source.js looks for it. */
    const engine = join(root, 'templates', 'common');
    mkdirSync(engine, { recursive: true });
    writeFileSync(join(engine, 'game_state.h'), '#define OK 1\ntypedef struct { int lives; } Run;\n');
    writeFileSync(join(engine, 'sprite.c'), 'int sprite_count;\n');

    /* The forged game. Owned, so the Source tab reads it and a build of it
     * would be permitted. */
    const game = join(root, 'games', SLUG);
    mkdirSync(join(game, 'source'), { recursive: true });
    writeFileSync(join(game, 'Makefile'), 'RETROFORGE_TARGET ?= wii\n');
    writeFileSync(join(game, 'meta.xml'), '<app><name>A Game</name></app>\n');
    writeFileSync(join(game, 'source', 'config.h'), CONFIG_H);
    writeFileSync(join(game, 'source', 'main.c'), MAIN_C);
    writeFileSync(join(game, 'game.json'), JSON.stringify({
        slug: SLUG, title: 'A Forged Game', target: 'wii',
        status: 'done', visibility: 'public', owner: LOCAL_OWNER,
    }));
    /* Build litter, which must never reach a commit. */
    mkdirSync(join(game, 'build'), { recursive: true });
    writeFileSync(join(game, 'build', 'main.o'), 'object\n');

    /* The connected clone Studio edits: the same tree, as a git repository
     * on an agent/* branch. */
    const clone = join(root, 'workspace', OWNER_DIR, 'Linc138', 'demo-project');
    mkdirSync(join(clone, 'source'), { recursive: true });
    writeFileSync(join(clone, 'Makefile'), 'RETROFORGE_TARGET ?= wii\n');
    writeFileSync(join(clone, 'source', 'config.h'), CONFIG_H);
    writeFileSync(join(clone, 'source', 'main.c'), MAIN_C);
    git(clone, ['init', '-q', '-b', 'main']);
    git(clone, ['add', '-A']);
    git(clone, ['commit', '-q', '-m', 'initial']);
    git(clone, ['update-ref', 'refs/remotes/origin/main', git(clone, ['rev-parse', 'HEAD'])]);
    git(clone, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']);
    git(clone, ['checkout', '-q', '-b', 'agent/edit']);

    return { root, game, clone };
}

async function serve(root, spawned) {
    const app = await createApp({
        repoRoot: root,
        queue: {
            job: () => null,
            activeJobs: () => [],
            position: () => null,
            enqueue: () => {
                /* NO AI IN THE LOOP. A forge run is the only thing that
                 * spends tokens, and nothing in this sequence may start one. */
                throw new Error('the no-AI loop enqueued a forge run');
            },
            enqueueBuild: (job) => {
                spawned.push(job);
                return { position: 0 };
            },
        },
        buildOptions: {
            spawnBuild: ({ dir, target }) => {
                spawned.at(-1).compiled = { dir, target };
                return { on: () => {}, kill: () => {} };
            },
        },
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    return {
        base,
        get: async (path) => {
            const response = await fetch(`${base}/api/v1${path}`);
            return { status: response.status, body: await response.json() };
        },
        text: async (path) => {
            const response = await fetch(`${base}/api/v1${path}`);
            return { status: response.status, body: await response.text() };
        },
        send: async (path, method, body) => {
            const response = await fetch(`${base}/api/v1${path}`, {
                method,
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(body),
            });
            return { status: response.status, body: await response.json() };
        },
    };
}

/* ====================================================================== */

test('the done-when, in order', { skip: !ready }, async (t) => {
    const { root, clone } = world();
    const spawned = [];
    const api = await serve(root, spawned);

    /* ---- 1. open a forged game's C in the browser ------------------- */
    let paths = [];
    await t.test('a forged game\'s source is readable, engine and all', async () => {
        const { status, body } = await api.get(`/games/${SLUG}/source`);
        assert.equal(status, 200);

        const view = sourceView(body.files);
        assert.equal(view.first, 'source/config.h',
            'the file the done-when edits opens first');
        assert.ok(view.shared >= 2, 'the shared engine is part of what you get');
        assert.ok(view.own >= 4);
        /* Build litter is not source and must not be listed. */
        assert.equal(body.files.some((f) => f.path.startsWith('build/')), false);

        paths = body.files.map((f) => f.path);

        /* And every listed path really is readable, which is the join the
         * per-route tests each assume. */
        for (const path of paths) {
            const file = await api.text(`/games/${SLUG}/source/${path}`);
            assert.equal(file.status, 200, path);
        }
    });

    /* ---- 2. change a config.h constant BY HAND, and save ------------ */
    await t.test('a constant changed by hand is committed on agent/*', async () => {
        const opened = await api.get(
            `/studio/file?repo=${encodeURIComponent(REPO)}&path=source/config.h`);
        assert.equal(opened.status, 200);
        assert.match(opened.body.content, /#define STAGE_COUNT 12/);

        const edited = opened.body.content.replace('STAGE_COUNT 12', 'STAGE_COUNT 19');
        const saved = await api.send('/studio/file', 'PUT', {
            repo: REPO, path: 'source/config.h', content: edited,
        });
        assert.equal(saved.status, 200);
        assert.equal(saved.body.committed, true);
        assert.equal(saved.body.branch, 'agent/edit');

        /* Against the repository, not the response. */
        assert.match(readFileSync(join(clone, 'source', 'config.h'), 'utf8'),
            /STAGE_COUNT 19/);
        assert.equal(git(clone, ['status', '--porcelain']), '');
        assert.equal(git(clone, ['show', 'main:source/config.h']).includes('STAGE_COUNT 12'),
            true, 'the default branch was modified');
    });

    /* ---- 3. press Build -------------------------------------------- */
    await t.test('Build compiles the clone as it sits, not a reset of it', async () => {
        const started = await api.send('/build/project', 'POST', { repo: REPO });
        assert.equal(started.status, 201);
        assert.equal(spawned.length, 1);

        spawned[0].spawn();
        assert.equal(spawned[0].compiled.dir, realpathSync(clone),
            'the directory holding the edit is what gets compiled');

        /* The saved bytes are what a compiler would see. This is the step
         * /api/build/repo would have failed: it resets the clone first. */
        assert.match(readFileSync(join(spawned[0].compiled.dir, 'source', 'config.h'), 'utf8'),
            /STAGE_COUNT 19/);
    });

    /* ---- 4. a deliberate syntax error, and the Problems panel ------- */
    await t.test('a deliberate syntax error becomes clickable file:line rows', async () => {
        /* Break it the way a person would: drop a semicolon. */
        const main = await api.get(
            `/studio/file?repo=${encodeURIComponent(REPO)}&path=source/main.c`);
        const broken = main.body.content.replace('static Run run;', 'static Run run');
        const saved = await api.send('/studio/file', 'PUT', {
            repo: REPO, path: 'source/main.c', content: broken,
        });
        assert.equal(saved.body.committed, true);

        /*
         * A REAL COMPILER TRANSCRIPT, in the shape toolchain/build.sh really
         * produces for an out-of-repo tree -- the `/game/` mount, which is
         * the prefix this path actually meets. Captured from a live build of
         * exactly this mistake; the whole text lives in the smoke stage that
         * produces it for itself.
         */
        const log = [
            'build.sh: compiling demo-project for wii in retroforge/toolchain:dev',
            'main.c',
            "/game/source/main.c:4:15: error: expected ';' before 'int'",
            "/game/source/main.c:7:12: error: 'run' undeclared (first use in this function); did you mean 'Run'?",
            '/game/source/main.c:7:12: note: each undeclared identifier is reported only once'
                + ' for each function it appears in',
            'make: *** [main.o] Error 1',
        ].join('\n');

        const { problems, errors, warnings, first } = parseProblems(log);
        assert.equal(errors, 2, 'two errors, and the note is not one of them');
        assert.equal(warnings, 0);
        assert.equal(problems.filter((p) => p.severity === 'note').length, 1);

        /* THE FIRST ERROR IS THE ONE TO FIX -- the missing semicolon, not the
         * cascade below it. */
        assert.equal(first.line, 4);
        assert.match(first.message, /expected ';'/);

        /* AND IT RESOLVES BACK ONTO THE LISTING, which is what makes the row
         * clickable. The compiler says `/game/source/main.c`; the tree says
         * `source/main.c`. Resolved against the paths step 1 really returned,
         * not against a list written here. */
        assert.ok(paths.includes('source/main.c'));
        assert.equal(locate(first.file, paths), 'source/main.c');
        const groups = byFile(problems, paths);
        assert.equal(groups.length, 1);
        assert.equal(groups[0].file, 'source/main.c');
        assert.equal(groups[0].inTree, true);
    });

    /* ---- 5. fix it, and build again -------------------------------- */
    await t.test('fixing it and rebuilding leaves a clean tree', async () => {
        const broken = await api.get(
            `/studio/file?repo=${encodeURIComponent(REPO)}&path=source/main.c`);
        const fixed = broken.body.content.replace('static Run run\n', 'static Run run;\n');
        const saved = await api.send('/studio/file', 'PUT', {
            repo: REPO, path: 'source/main.c', content: fixed,
        });
        assert.equal(saved.body.committed, true);

        const started = await api.send('/build/project', 'POST', { repo: REPO });
        assert.equal(started.status, 201);
        spawned.at(-1).spawn();
        assert.match(
            readFileSync(join(spawned.at(-1).compiled.dir, 'source', 'main.c'), 'utf8'),
            /static Run run;/);
    });

    /* ---- what the loop left behind --------------------------------- */
    await t.test('three hand edits, as ordinary commits, and no build output', () => {
        const subjects = git(clone, ['log', '--format=%s', 'main..HEAD']).split('\n');
        assert.equal(subjects.length, 3, `expected three commits, got ${subjects.length}`);
        for (const subject of subjects) {
            assert.match(subject, /in Studio$/);
        }

        /* Every commit holds exactly the file that was edited. The build
         * litter in the game directory is the control: it exists, and it is
         * in none of these. */
        const touched = git(clone, ['log', '--format=', '--name-only', 'main..HEAD'])
            .split('\n').filter(Boolean);
        assert.deepEqual([...new Set(touched)].sort(), ['source/config.h', 'source/main.c']);
    });

    /* The whole sequence, and not one forge run: the stub queue throws if
     * anything calls enqueue. Asserted rather than left implicit, because
     * "no AI involved unless I ask" is the done-when's last clause. */
    assert.equal(spawned.length, 2, 'two builds, no other jobs');
});
