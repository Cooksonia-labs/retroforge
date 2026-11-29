/*
 * source.test.js -- `forge open <slug>` pulls a game's source.
 *
 * THE ASSERTION THAT MATTERS IS THE LAYOUT, not the download. A pull that
 * fetched every file and wrote them in the wrong shape would pass a
 * file-count test and leave somebody a tree that does not compile -- which is
 * exactly the trap the sibling-`common/` layout sets, because it works in a
 * checkout and dies on upload. So the shape is asserted by name: the engine
 * is INSIDE source/, and there is no sibling directory above the game.
 *
 * THE SERVER IS A STUB AND THAT IS DELIBERATE, beyond speed. `forge` talks to
 * whatever --server says, which may not be an instance anybody here runs, so
 * a hostile listing is a real case rather than a hypothetical: one of the
 * tests below has the "server" offer `../../escape.c` and asserts nothing is
 * written anywhere. A test against the real server could not express that,
 * because the real server would never say it.
 *
 * Pure Node, no express: cli/ is published on its own and its tests run where
 * nothing is installed.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { pullSource, safeEntry } from '../../cli/source.js';
import { CliError } from '../../cli/errors.js';

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'forge-pull-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

/** The self-contained layout the server really produces, in miniature. */
const TREE = {
    Makefile: 'TARGET := game\ninclude rules\n',
    'meta.xml': '<app><name>A Game</name></app>\n',
    'source/config.h': '#define LIVES 3\n',
    'source/main.c': '#include "game_state.h"\nint main(void){return 0;}\n',
    'source/game_state.h': '#define OK 1\n',
    'source/sprite.c': 'int sprite;\n',
};
const SHARED = new Set(['source/game_state.h', 'source/sprite.c']);

/**
 * A client that answers from a table.
 *
 * `files` overrides the listing so a test can offer a path the real server
 * never would.
 */
function stubClient({ files = null, tree = TREE, asked = [] } = {}) {
    const listing = files ?? Object.keys(tree).map((path) => ({
        path,
        shared: SHARED.has(path),
        bytes: Buffer.byteLength(tree[path] ?? ''),
    }));

    return {
        base: 'https://forge.invalid',
        asked,
        async get(path) {
            asked.push(path);
            if (path.endsWith('/source')) {
                return { slug: 'a-game', files: listing, engine: 'templates/common' };
            }
            throw new CliError(`unexpected GET ${path}`);
        },
        async raw(path) {
            asked.push(path);
            const wanted = decodeURIComponent(path.split('/source/')[1] ?? '');
            if (!Object.hasOwn(tree, wanted)) {
                throw new CliError(`no such file ${wanted}`);
            }
            const bytes = Buffer.from(tree[wanted], 'utf8');
            return { arrayBuffer: async () => bytes };
        },
    };
}

const quiet = () => {
    const lines = [];
    return { out: (line) => lines.push(line), lines };
};

/* ------------------------------------------------------------- the pull */

test('it writes every file the listing named', async () => {
    const dir = scratch();
    const say = quiet();
    const result = await pullSource({
        client: stubClient(), slug: 'a-game', dir: join(dir, 'out'), out: say.out,
    });

    assert.equal(result.files, Object.keys(TREE).length);
    for (const [path, body] of Object.entries(TREE)) {
        assert.equal(readFileSync(join(dir, 'out', path), 'utf8'), body, path);
    }
});

test('the engine is INSIDE source/, with no sibling directory', async () => {
    /*
     * THE LAYOUT ASSERTION. The obvious arrangement ships the engine as a
     * sibling `common/`, which resolves in a checkout and does not survive
     * `forge build` -- that uploads the game directory itself, so nothing
     * above it exists on the far side. A pull that produced it would leave
     * somebody a tree that compiles until they try to build it on the server.
     */
    const dir = scratch();
    const out = join(dir, 'out');
    await pullSource({ client: stubClient(), slug: 'a-game', dir: out, out: quiet().out });

    assert.ok(existsSync(join(out, 'source', 'game_state.h')), 'engine inside source/');
    assert.equal(existsSync(join(out, 'common')), false, 'no sibling common/');
    assert.deepEqual(readdirSync(out).sort(), ['Makefile', 'meta.xml', 'source']);
});

test('the default folder is the slug', async () => {
    /* `forge open a-game` with no directory leaves ./a-game, which is what
     * the printed `forge build <dir>` line then names. */
    const dir = scratch();
    const previous = process.cwd();
    process.chdir(dir);
    test.after(() => process.chdir(previous));

    const result = await pullSource({ client: stubClient(), slug: 'a-game', out: quiet().out });
    /* realpathSync because macOS resolves /var through a symlink and the CLI's
     * resolve() returns the real path -- the same trap build-project.test.js
     * hit. */
    assert.equal(result.dir, join(realpathSync(dir), 'a-game'));
    assert.ok(existsSync(join(dir, 'a-game', 'Makefile')));
});

test('it says which half is the shared engine', async () => {
    /*
     * Most of the tree is the same in every game. Somebody looking for what
     * makes THIS one different needs to know that before they open sprite.c,
     * and a bare file count does not tell them.
     */
    const say = quiet();
    await pullSource({
        client: stubClient(), slug: 'a-game', dir: join(scratch(), 'out'), out: say.out,
    });
    const text = say.lines.join('\n');
    assert.match(text, /4 written for this game/);
    assert.match(text, /2 from the shared engine/);
    assert.match(text, /forge build /, 'it says what to do next');
});

test('--json prints a machine-readable summary and nothing else', async () => {
    const say = quiet();
    await pullSource({
        client: stubClient(), slug: 'a-game', dir: join(scratch(), 'o'),
        out: say.out, json: true,
    });
    assert.equal(say.lines.length, 1);
    const parsed = JSON.parse(say.lines[0]);
    assert.equal(parsed.slug, 'a-game');
    assert.equal(parsed.files, 6);
    assert.ok(parsed.bytes > 0);
});

/* ------------------------------------------- a server that is not trusted */

test('a listing path that escapes is refused, and NOTHING is written', async () => {
    /*
     * THE TEST THIS FILE EXISTS FOR. `forge` talks to whatever --server says.
     * A listing holding `../../escape.c` would otherwise be written exactly
     * there, and the server's own jail protects the SERVER, not this client.
     *
     * "Nothing is written" is the second half and the one worth asserting
     * separately: refusing the bad entry while having already written the
     * three before it would still leave a mess on somebody's disk.
     */
    const dir = scratch();
    const out = join(dir, 'out');
    const hostile = [
        { path: '../../escape.c', shared: false, bytes: 1 },
    ];
    await assert.rejects(
        () => pullSource({ client: stubClient({ files: hostile }), slug: 'a-game', dir: out, out: quiet().out }),
        /not a path this will write/,
    );
    assert.equal(existsSync(join(dir, 'escape.c')), false);
    assert.equal(existsSync(out), false, 'nothing was created at all');
});

test('every shape of a bad path is refused', () => {
    for (const bad of [
        '../x.c', 'a/../../x.c', '/etc/passwd', 'a\\b.c', '', null, undefined,
        './x.c', 'a//b.c', `${'x'.repeat(101)}/a.c`, 'a/b;rm -rf.c', 'a/$(x).c',
    ]) {
        assert.equal(safeEntry(bad), null, JSON.stringify(bad));
    }
});

test('the ordinary paths a game really contains are accepted', () => {
    /* The control: a rule that refused everything would pass the test above
     * and make the command useless. */
    for (const good of ['Makefile', 'meta.xml', 'source/main.c', 'source/config.h',
        'source/collide3.h', 'assets/ship.obj', 'README.md', 'CMakePresets.json']) {
        assert.equal(safeEntry(good), good, good);
    }
});

test('a game with no source is a refusal, not an empty folder', async () => {
    const dir = scratch();
    await assert.rejects(
        () => pullSource({
            client: stubClient({ files: [] }), slug: 'a-game',
            dir: join(dir, 'out'), out: quiet().out,
        }),
        /has no source to pull/,
    );
    assert.equal(existsSync(join(dir, 'out')), false);
});

test('the listing is read BEFORE anything is written', async () => {
    /*
     * A 404 for a game that does not exist -- or one this caller may not see,
     * which the server answers identically on purpose -- must not leave a
     * half-made directory behind.
     */
    const dir = scratch();
    const client = {
        base: 'x',
        async get() {
            throw new CliError('no such game');
        },
        async raw() {
            throw new Error('raw must not be reached');
        },
    };
    await assert.rejects(
        () => pullSource({ client, slug: 'nope', dir: join(dir, 'out'), out: quiet().out }),
        /no such game/,
    );
    assert.equal(existsSync(join(dir, 'out')), false);
});

test('it asks the versioned API', async () => {
    /* The CLI is a client of /api/v1; dropping to the legacy base would make
     * it the one caller that is not versioned. */
    const asked = [];
    await pullSource({
        client: stubClient({ asked }), slug: 'a-game',
        dir: join(scratch(), 'o'), out: quiet().out,
    });
    assert.ok(asked.length > 1);
    for (const path of asked) {
        assert.ok(path.startsWith('/api/v1/'), path);
    }
});
