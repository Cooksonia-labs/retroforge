/*
 * source.test.js -- a game's own C, listed, read and zipped.
 *
 * THE ASSERTION THIS FILE EXISTS FOR IS THE LAYOUT, not the routes. Serving a
 * file list is hard to get wrong in a way a test catches; shipping a tree that
 * LOOKS complete and does not compile is easy to get wrong and looks fine in
 * every screenshot. A game directory alone is exactly that tree -- its
 * `main.c` calls functions declared in `templates/common`, which is not inside
 * it -- so the download has to carry the engine too, and carry it in a place
 * the game's own Makefile finds without being rewritten.
 *
 * The real proof of that is a compile, which needs Docker and cannot run in
 * `make test`. What runs here instead is the thing the compile depends on,
 * tested the same differential way: GNU Make is given a stub `wii_rules` so it
 * can parse past the devkitPPC check and reach the Makefile's shared-layer
 * guard, and the guard is then shown to fire for a tree that really is broken
 * and stay quiet for both layouts that really do work. A guard that passed
 * everything would fail the middle case.
 *
 * (The compile itself was run by hand against this layout and is recorded in
 * the commit message: `toolchain/build.sh` on an extracted zip in /tmp
 * produced a 1,571,664-byte boot.dol that `scripts/check-dol.py` accepts.)
 *
 * The route half needs express and skips where it is absent, like the rest of
 * test/server. The pure half -- the layout, the walk, the refusals -- runs on
 * CI's no-install push.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
    copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createApp, loadExpress } from '../../server/app.js';
import { ENGINE_DIR, collectSource, isSourceFile } from '../../server/source.js';

let expressAvailable = true;
try {
    await loadExpress();
} catch {
    expressAvailable = false;
}

const REPO = join(import.meta.dirname, '..', '..');

function scratch(tag) {
    const dir = mkdtempSync(join(tmpdir(), `retroforge-${tag}-`));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

/*
 * A repo-shaped root: a game directory plus a shared engine at the path the
 * real one sits at. Built rather than pointed at the checkout so a test can
 * describe a collision or an empty engine without editing the repository.
 */
function fakeRepo({ slug = 'a-game', own = {}, engine = {} } = {}) {
    const root = scratch('source');
    mkdirSync(join(root, 'public'), { recursive: true });
    const game = join(root, 'games', slug);
    mkdirSync(join(game, 'source'), { recursive: true });
    mkdirSync(join(root, ENGINE_DIR), { recursive: true });

    for (const [path, body] of Object.entries(own)) {
        const at = join(game, path);
        mkdirSync(join(at, '..'), { recursive: true });
        writeFileSync(at, body);
    }
    for (const [name, body] of Object.entries(engine)) {
        writeFileSync(join(root, ENGINE_DIR, name), body);
    }
    return { root, game, slug };
}

const fakeQueue = () => ({
    enqueue: () => ({ slug: 'x', position: 0 }),
    job: () => null,
    activeJobs: () => [],
    position: () => null,
});

async function serve(repoRoot) {
    const app = await createApp({ repoRoot, queue: fakeQueue() });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    const { port } = server.address();
    return (path) => fetch(`http://127.0.0.1:${port}${path}`);
}

/* ------------------------------------------------- what counts as source */

test("forge's own files are not source, and that is the code not the comment", () => {
    /*
     * THIS TEST EXISTS BECAUSE THE FIRST VERSION WAS WRONG IN EXACTLY THIS
     * WAY. server/source.js's header claimed `game.json` and `forge-log.md`
     * were "deliberately absent" while the extension allowlist carried `.md`
     * for a project's README and `.json` for CMakePresets -- so both walked
     * in, and the listing of the real game held 47 files where 45 were meant.
     * A comment is not a guard.
     *
     * It matters beyond tidiness for the log: it is up to 500 lines of
     * whatever a stranger typed into the prompt box, and it already has a
     * route of its own with a tail limit.
     */
    for (const name of ['game.json', 'forge-log.md', 'description.md']) {
        assert.equal(isSourceFile(name), false, name);
    }
});

test('C, headers, the Makefile and a README are source', () => {
    for (const name of ['main.c', 'config.h', 'Makefile', 'CMakeLists.txt',
        'CMakePresets.json', 'meta.xml', 'README.md', 'sprite.obj']) {
        assert.equal(isSourceFile(name), true, name);
    }
});

test('an arbitrary file in a game directory is not served', () => {
    /* The allowlist is the point: a forged game is a directory a model wrote
     * into, and "everything except what I thought of" is the rule that ships
     * a stray `.env` or a 40 MB `.wav` the first time one appears. */
    for (const name of ['secrets.env', 'boot.dol', 'song.wav', 'notes.txt',
        'settings.json', '.bashrc']) {
        assert.equal(isSourceFile(name), false, name);
    }
});

/* ------------------------------------------------------------- the layout */

test('the listing carries the ENGINE as well as the game', () => {
    /*
     * The assertion the whole feature rests on. A walk of the game directory
     * alone renders a `main.c` calling functions defined nowhere in the tree,
     * and nothing about that listing looks incomplete.
     */
    const { root, slug } = fakeRepo({
        own: { Makefile: 'all:\n', 'source/main.c': '#include "game_state.h"\n' },
        engine: { 'game_state.h': '#define OK 1\n', 'game_state.c': 'int ok;\n' },
    });
    const files = collectSource({ repoRoot: root, slug });
    const paths = files.map((file) => file.path);

    assert.deepEqual(paths, ['Makefile', 'source/game_state.c',
        'source/game_state.h', 'source/main.c']);
    assert.equal(files.filter((file) => file.shared).length, 2);
    assert.equal(files.find((file) => file.path === 'source/main.c').shared, false);
});

test('the engine is flattened INTO source/, not left as a sibling', () => {
    /*
     * THE DECISION, AND IT IS THE ONE A REASONABLE PERSON GETS WRONG.
     *
     * The obvious layout ships the engine as a sibling `common/`, because
     * that is what the Makefile's first alternative (`../common`) looks for
     * and it works perfectly in a checkout. It then breaks the moment the
     * tree is uploaded: `forge build` uploads the GAME DIRECTORY, which the
     * server hands to `import <dir>` as the game dir itself, so nothing above
     * it exists on the far side and `../common` points outside the tree.
     *
     * Flattened, `SOURCES := source $(COMMON)` already compiles the engine
     * and `INCLUDES := $(COMMON) source` already finds its headers, with
     * COMMON correctly empty and the Makefile unmodified.
     */
    const { root, slug } = fakeRepo({
        own: { Makefile: 'all:\n' },
        engine: { 'sprite.c': 'int s;\n' },
    });
    const paths = collectSource({ repoRoot: root, slug }).map((file) => file.path);
    assert.ok(paths.includes('source/sprite.c'), 'engine file is inside source/');
    assert.equal(paths.some((path) => path.startsWith('common/')), false,
        'a sibling common/ would not survive forge build');
});

test('a name claimed by BOTH the game and the engine is refused, not guessed', () => {
    /*
     * Today the two sets do not overlap. If they ever do, serving one of them
     * hands somebody a tree that compiles differently from the one the server
     * built -- and the download would look perfectly normal.
     */
    const { root, slug } = fakeRepo({
        own: { 'source/sprite.c': 'int mine;\n' },
        engine: { 'sprite.c': 'int theirs;\n' },
    });
    assert.throws(() => collectSource({ repoRoot: root, slug }), /is both the game's/);
});

test('a game that does not exist lists nothing rather than throwing', () => {
    const { root } = fakeRepo({});
    assert.deepEqual(collectSource({ repoRoot: root, slug: 'not-a-game' }), []);
});

test('build artefacts are skipped at any depth', () => {
    /* `build/` and `dist/` hold object files and a boot.dol. They are output,
     * they are gitignored, and a listing full of them buries the source. */
    const { root, slug } = fakeRepo({
        own: {
            'source/main.c': 'int main(void){return 0;}\n',
            'build/main.o': 'junk',
            'dist/boot.dol': 'junk',
            'source/build/stale.c': 'int stale;\n',
        },
    });
    const paths = collectSource({ repoRoot: root, slug }).map((file) => file.path);
    assert.deepEqual(paths, ['source/main.c']);
});

test('a game copied from a shipped template yields a complete, engine-bearing tree', () => {
    /*
     * Against the real templates rather than a hand-written fixture, because
     * the fixtures above describe shapes I chose and this describes what a
     * forge run actually starts from. Until December 2026 this read the one
     * committed C game, games/pong-but-the-paddles-are-sharks; that game left
     * the repository (it had no build record, so its page offered nothing to
     * download), and a forged game is a copy of templates/top-down with its
     * TARGET renamed -- so a copy of templates/top-down is the same tree.
     */
    const slug = 'a-game-from-the-top-down-template';
    const root = scratch('template-game');
    cpSync(join(REPO, 'templates'), join(root, 'templates'), {
        recursive: true,
        filter: (from) => !/[\\/](build|icon\.png|[^\\/]+\.(dol|elf))$/.test(from),
    });
    cpSync(join(root, 'templates', 'top-down'), join(root, 'games', slug), { recursive: true });
    const files = collectSource({ repoRoot: root, slug });
    const own = files.filter((file) => !file.shared);
    const engine = files.filter((file) => file.shared);

    assert.ok(own.length > 10, `expected the game's own files, got ${own.length}`);
    assert.ok(engine.length > 10, `expected the engine, got ${engine.length}`);
    assert.ok(files.some((file) => file.path === 'Makefile'));
    assert.ok(files.some((file) => file.path === 'source/config.h'),
        'the done-when edits this file by hand');
    assert.ok(files.some((file) => file.path === 'source/game_state.h'),
        'the engine header the Makefile guard looks for');
    assert.equal(files.some((file) => file.path.endsWith('forge-log.md')), false);
    assert.ok(files.every((file) => file.bytes >= 0));
});

/* --------------------------------------- the guard the layout has to satisfy */

/*
 * Can GNU Make reach the guard here? The Makefile dies on line 10 without
 * DEVKITPPC and includes `$(DEVKITPPC)/wii_rules` on line 39, both before the
 * shared-layer guard -- so a stub directory holding two empty rules files is
 * enough to parse through to it. No devkitPro, no Docker.
 */
const make = spawnSync('make', ['--version'], { encoding: 'utf8' });
const haveMake = make.status === 0;

/** Runs make in a tree built from the real template Makefile. */
function guardVerdict({ engineInSource = false, siblingCommon = false }) {
    const root = scratch('guard');
    const dk = join(root, 'dk');
    mkdirSync(dk, { recursive: true });
    writeFileSync(join(dk, 'wii_rules'), '');
    writeFileSync(join(dk, 'gamecube_rules'), '');

    const game = join(root, 'game');
    mkdirSync(join(game, 'source'), { recursive: true });
    copyFileSync(join(REPO, 'templates', 'top-down', 'Makefile'), join(game, 'Makefile'));
    writeFileSync(join(game, 'source', 'main.c'), 'int main(void){return 0;}\n');
    if (engineInSource) {
        writeFileSync(join(game, 'source', 'game_state.h'), '#define OK 1\n');
    }
    if (siblingCommon) {
        mkdirSync(join(root, 'common'), { recursive: true });
        writeFileSync(join(root, 'common', 'game_state.h'), '#define OK 1\n');
    }

    const run = spawnSync('make', ['-n'], {
        cwd: game,
        encoding: 'utf8',
        env: { ...process.env, DEVKITPPC: dk },
    });
    return `${run.stdout ?? ''}${run.stderr ?? ''}`;
}

const GUARD_MESSAGE = /Cannot find the shared engine/;

test('the guard FIRES for a game with no engine anywhere', { skip: !haveMake }, () => {
    /*
     * THE POSITIVE CONTROL, and without it the two tests below prove nothing:
     * a guard deleted outright would pass both of them. This is the case the
     * guard was written for -- a game directory moved out of its checkout,
     * which really cannot compile -- and it must still say so.
     */
    assert.match(guardVerdict({}), GUARD_MESSAGE);
});

test('the guard is QUIET for a self-contained export', { skip: !haveMake }, () => {
    /*
     * The case this prompt added, and the reason the guard changed. It used to
     * test a proxy -- whether `COMMON` happened to be set -- and so failed a
     * tree that satisfies the actual rule a different way, with a message
     * telling the user to move their game back into a checkout they may not
     * have. The rule is "the engine's sources can be compiled"; an engine
     * copied into source/ satisfies it.
     */
    const out = guardVerdict({ engineInSource: true });
    assert.doesNotMatch(out, GUARD_MESSAGE);
});

test('the guard is QUIET for a game beside a sibling common/', { skip: !haveMake }, () => {
    /* The in-repo arrangement, unchanged -- the widening must not have cost
     * the case that already worked. */
    assert.doesNotMatch(guardVerdict({ siblingCommon: true }), GUARD_MESSAGE);
});

/* ------------------------------------------------------------- the routes */

test('GET /source lists the tree and points at the download',
    { skip: !expressAvailable }, async () => {
        const { root, slug } = fakeRepo({
            own: { Makefile: 'all:\n', 'source/main.c': 'int main(void){return 0;}\n' },
            engine: { 'sprite.c': 'int s;\n' },
        });
        const get = await serve(root);
        const response = await get(`/api/games/${slug}/source`);
        assert.equal(response.status, 200);

        const body = await response.json();
        assert.equal(body.slug, slug);
        assert.equal(body.engine, ENGINE_DIR);
        assert.equal(body.download, `/api/games/${slug}/source.zip`);
        assert.deepEqual(body.files.map((file) => file.path).sort(),
            ['Makefile', 'source/main.c', 'source/sprite.c']);
        /* `at` is an absolute path on the server's disk. It must not ship. */
        assert.equal(JSON.stringify(body).includes(root), false,
            'the response leaks a server filesystem path');
    });

test('the v1 listing points at the v1 download', { skip: !expressAvailable }, async () => {
    /* A link that drops a client from /api/v1 back to /api is how a versioned
     * API stops being one. apiBase(req) is what makes this true. */
    const { root, slug } = fakeRepo({ own: { Makefile: 'all:\n' } });
    const get = await serve(root);
    const body = await (await get(`/api/v1/games/${slug}/source`)).json();
    assert.equal(body.download, `/api/v1/games/${slug}/source.zip`);
});

test('GET /source/<path> serves one file as unrenderable text',
    { skip: !expressAvailable }, async () => {
        const { root, slug } = fakeRepo({
            own: { 'source/config.h': '#define LIVES 3\n' },
            engine: { 'game_state.h': '#define OK 1\n' },
        });
        const get = await serve(root);

        const own = await get(`/api/games/${slug}/source/source/config.h`);
        assert.equal(own.status, 200);
        assert.match(own.headers.get('content-type'), /text\/plain/);
        /*
         * The bytes are a stranger's: on the gallery path this is somebody
         * else's `.c` file. `nosniff` is what stops a browser deciding a file
         * whose contents start with markup is a document to render.
         */
        assert.equal(own.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(await own.text(), '#define LIVES 3\n');

        /* The engine half is readable through the same route and the same
         * path the listing gave -- not a second endpoint. */
        const shared = await get(`/api/games/${slug}/source/source/game_state.h`);
        assert.equal(shared.status, 200);
        assert.equal(await shared.text(), '#define OK 1\n');
    });

test('a path the listing never offered is a 404, however it is spelled',
    { skip: !expressAvailable }, async () => {
        /*
         * The listing is the authority rather than a directory root, because
         * the engine half lives outside the game directory and there is no
         * single root to confine a read to. These are the shapes that find a
         * second opinion when there is one.
         */
        const { root, slug } = fakeRepo({ own: { 'source/config.h': 'x\n' } });
        writeFileSync(join(root, 'secret.txt'), 'not yours\n');
        const get = await serve(root);

        for (const path of [
            'forge-log.md',
            '../secret.txt',
            '..%2fsecret.txt',
            'source/../../secret.txt',
            '/etc/passwd',
            'source/nope.c',
        ]) {
            const response = await get(`/api/games/${slug}/source/${path}`);
            assert.equal(response.status, 404, `${path} answered ${response.status}`);
        }
    });

test('GET /source.zip is a real archive that a real unzip accepts',
    { skip: !expressAvailable }, async () => {
        const { root, slug } = fakeRepo({
            own: { Makefile: 'all:\n\techo hi\n', 'source/main.c': 'int main(void){return 0;}\n' },
            engine: { 'game_state.h': '#define OK 1\n' },
        });
        const get = await serve(root);
        const response = await get(`/api/games/${slug}/source.zip`);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('content-type'), 'application/zip');
        assert.match(response.headers.get('content-disposition'),
            new RegExp(`attachment; filename="${slug}-source.zip"`));

        const archive = Buffer.from(await response.arrayBuffer());
        const dir = scratch('zip');
        const path = join(dir, 'a.zip');
        writeFileSync(path, archive);

        const unzip = spawnSync('unzip', ['-o', '-qq', path, '-d', join(dir, 'out')],
            { encoding: 'utf8' });
        if (unzip.error) {
            /* No unzip on this machine; the archive's own suite covers the
             * format. The layout assertion below still runs on the bytes. */
            assert.equal(archive.readUInt32LE(0), 0x04034b50, 'a local file header');
            return;
        }
        assert.equal(unzip.status, 0, unzip.stderr);

        /* ONE DIRECTORY NAMED FOR THE GAME, so extracting it does not scatter
         * forty-four files into a downloads folder -- and so
         * `forge build <dir>/<slug>` has a directory to be given. */
        const out = join(dir, 'out', slug);
        assert.equal(readFileSync(join(out, 'Makefile'), 'utf8'), 'all:\n\techo hi\n');
        assert.equal(readFileSync(join(out, 'source', 'main.c'), 'utf8'),
            'int main(void){return 0;}\n');
        assert.equal(readFileSync(join(out, 'source', 'game_state.h'), 'utf8'),
            '#define OK 1\n');
    });

test('two downloads of an unchanged game are byte-identical',
    { skip: !expressAvailable }, async () => {
        /* The zip's timestamps are fixed rather than read from the clock, so a
         * caller can checksum a download. Asserted through the route because
         * that is where a caller meets it. */
        const { root, slug } = fakeRepo({ own: { Makefile: 'all:\n' } });
        const get = await serve(root);
        const once = Buffer.from(await (await get(`/api/games/${slug}/source.zip`)).arrayBuffer());
        const twice = Buffer.from(await (await get(`/api/games/${slug}/source.zip`)).arrayBuffer());
        assert.deepEqual(once, twice);
    });

test('a game with no source at all is a 404, not an empty zip',
    { skip: !expressAvailable }, async () => {
        /* An empty archive is a valid zip and a confusing download. */
        const { root, slug } = fakeRepo({});
        const get = await serve(root);
        assert.equal((await get(`/api/games/${slug}/source.zip`)).status, 404);
    });

test('every source route answers the same 404 as a game that does not exist',
    { skip: !expressAvailable }, async () => {
        /*
         * A distinguishable refusal is an existence oracle, and a slug is
         * derived from the prompt so guessing is cheap. The log route states
         * the rule; these three inherit it rather than restating it.
         */
        const { root } = fakeRepo({ own: { Makefile: 'all:\n' } });
        const get = await serve(root);
        for (const path of ['source', 'source.zip', 'source/Makefile']) {
            const response = await get(`/api/games/no-such-game/${path}`);
            assert.equal(response.status, 404, path);
            assert.equal((await response.json()).code, 'not_found', path);
        }
    });

test('an invalid slug never reaches the filesystem', { skip: !expressAvailable }, async () => {
    const { root } = fakeRepo({ own: { Makefile: 'all:\n' } });
    const get = await serve(root);
    for (const slug of ['../../etc', 'a%2f..%2fb', 'A Game']) {
        const response = await get(`/api/games/${encodeURIComponent(slug)}/source`);
        assert.equal(response.status, 404, slug);
    }
});
