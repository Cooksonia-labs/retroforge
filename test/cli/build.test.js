/*
 * cli/build.js -- reading a folder, sending it, writing the artefacts back.
 *
 * TWO CLAIMS CARRY THIS FILE.
 *
 * The first is that the client's path rule AGREES with the server's. cli/ may
 * import nothing outside itself, so server/manifest.js's rule is copied into
 * cli/build.js -- and a copied rule in this repo has gone stale before. A
 * test is not published, so it can import both sides and compare them over a
 * corpus, which turns the copy from a risk into a pinned duplicate.
 *
 * The second is that a file which cannot be uploaded is REPORTED BY NAME.
 * Silently leaving one out means compiling a tree that is not the one on
 * disk, and then reading a compile error about a missing file that is sitting
 * right there.
 *
 * No network and no express: the transport is injected and the tree is a
 * tempdir, so this runs unskipped on bare Node.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import {
    chmodSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createClient } from '../../cli/api.js';
import { EXIT_BUILD_FAILED } from '../../cli/errors.js';
import {
    CONTENT_TYPE,
    MAX_FILES,
    SKIP_DIRS,
    buildHere,
    buildRepo,
    collect,
    packManifest,
    toManifestPath,
    uploadablePath,
} from '../../cli/build.js';
import { REFUSED_DIRS, parseManifest, safePath } from '../../server/manifest.js';
import { API } from '../../cli/args.js';

const SERVER = 'http://127.0.0.1:3000';

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-clibuild-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

/** Writes a little tree and returns its root. */
function tree(files) {
    const root = join(scratch(), 'project');
    for (const [path, text] of Object.entries(files)) {
        const at = join(root, ...path.split('/'));
        mkdirSync(dirname(at), { recursive: true });
        writeFileSync(at, text);
    }
    return root;
}

const ORDINARY = {
    Makefile: 'all:\n\t$(CC) -o game source/main.c\n',
    'source/main.c': 'int main(void) { return 0; }\n',
};

function recorder() {
    const lines = [];
    return { out: (line) => lines.push(line), text: () => lines.join('\n') };
}

/** A fetch that answers a whole build and records the upload. */
function buildServer({
    created = {},
    records = [],
    artifacts = {},
    doneState = 'done',
    doneError = null,
} = {}) {
    const calls = [];
    let uploaded = null;

    const impl = async (url, options = {}) => {
        const path = new URL(String(url)).pathname;
        calls.push({ path, method: options.method ?? 'GET', type: options.headers?.['content-type'] });

        if (path === `${API}/build`) {
            uploaded = options.body;
            return {
                ok: true,
                status: 201,
                json: async () => ({
                    id: 'build_0123456789abcdef',
                    position: 0,
                    files: 2,
                    target: null,
                    stream: `${API}/build/build_0123456789abcdef/stream`,
                    ...created,
                }),
            };
        }
        if (path.endsWith('/stream')) {
            const text = [
                ...records.map(([event, data]) => `event: ${event}\ndata: ${data}\n\n`),
                `event: done\ndata: ${JSON.stringify({
                    id: 'build_0123456789abcdef',
                    state: doneState,
                    error: doneError,
                    artifacts: Object.keys(artifacts).map((p) => ({
                        path: p, bytes: artifacts[p].length,
                    })),
                })}\n\n`,
            ].join('');
            const bytes = new TextEncoder().encode(text);
            return {
                ok: true,
                status: 200,
                body: new ReadableStream({
                    start(controller) { controller.enqueue(bytes); controller.close(); },
                }),
            };
        }
        if (path.includes('/artifact/')) {
            const name = path.split('/artifact/')[1];
            const text = artifacts[name];
            if (text === undefined) {
                return { ok: false, status: 404, json: async () => ({ error: 'no such artefact' }) };
            }
            const bytes = new TextEncoder().encode(text);
            return {
                ok: true,
                status: 200,
                body: new ReadableStream({
                    start(controller) { controller.enqueue(bytes); controller.close(); },
                }),
            };
        }
        throw new Error(`unexpected ${path}`);
    };

    return {
        calls,
        manifest: () => JSON.parse(gunzipSync(uploaded).toString('utf8')),
        uploadedBytes: () => uploaded,
        client: createClient({ base: SERVER, token: 'rf_pat_x', fetchImpl: impl }),
    };
}

/* ------------------------------------------- the copy agrees with the server */

test('the skip list matches the server\'s, directory for directory', () => {
    assert.deepEqual([...SKIP_DIRS], [...REFUSED_DIRS]);
});

/*
 * THE FIRST CARRYING CLAIM.
 */
test('the path rule agrees with the server\'s over a corpus of real cases', () => {
    /*
     * Not "they look the same" -- the same inputs through both, compared.
     * cli/ cannot import server/manifest.js, so the rule is written twice;
     * this is what stops the two drifting, which is exactly what happened to
     * forge-smoke.sh's hand-copied game.json key list, twice.
     */
    const corpus = [
        'Makefile', 'GNUmakefile', 'CMakeLists.txt', 'source/main.c',
        '.clang-format', 'EBOOT.PBP', 'a/b/c/d/e/f.h', 'libc++.a',
        'name_with_underscores.c', 'v1.2.3.txt', 'assets/sprite_01.png',
        '..', '.', '../etc/passwd', 'a/../../b', '/etc/passwd', 'C:/Windows',
        '.git/config', 'node_modules/x', 'dist/boot.dol', 'build/x.o',
        'a b.c', 'a;rm -rf /', '$(whoami)', 'café.c', 'a:b', 'a|b',
        `${'a/'.repeat(12)}b.c`, `${'a/'.repeat(11)}b.c`, `${'a'.repeat(101)}.c`,
        '', 'a//b', 'a/b/',
    ];

    for (const path of corpus) {
        /*
         * BOTH SIDES GET THE SAME STRING. The first version of this loop
         * converted the input to the host separator before handing it to the
         * client, which HID the asymmetry a security review later named: the
         * two rules agreed on POSIX and diverged on Windows, because one
         * split on `sep` and the other on `/`. Both take a `/`-separated path
         * now, so this compares logic rather than platform.
         */
        const client = uploadablePath(path);
        const server = safePath(path);
        assert.equal(
            client === null, server === null,
            `disagreement on ${JSON.stringify(path)}: client ${JSON.stringify(client)}, `
            + `server ${JSON.stringify(server)}`,
        );
        if (client !== null) {
            /* The client keeps `/` -- it is a manifest field, not a path --
             * and the server rebuilds with the host separator. */
            assert.deepEqual(client.split('/'), server.split(sep), path);
        }
    }

    /*
     * AND THE CASES THAT ONLY DIVERGED ON WINDOWS, asserted on every
     * platform. Without these the corpus above proves agreement only where
     * `sep === '/'`, which is every machine this was written on and not every
     * machine it runs on.
     */
    for (const path of ['a\\b', 'a\\..\\b', 'C:\\Windows', 'a\\\\b', 'a\0b']) {
        assert.equal(uploadablePath(path), null, JSON.stringify(path));
        assert.equal(safePath(path), null, JSON.stringify(path));
    }

    /* The zero guard: a corpus that accepted nothing would agree perfectly. */
    assert.ok(corpus.filter((p) => uploadablePath(p) !== null).length >= 10);
});

/*
 * THE PROOF A SINGLE-PLATFORM TEST RUN CAN ACTUALLY GIVE.
 *
 * The asymmetry a security review found was PLATFORM-CONDITIONAL: the client
 * split on `path.sep` and the server on `/`, so the two rules agreed wherever
 * `sep === '/'` and diverged on Windows. Every machine this repo has ever run
 * on is the first kind, which means no behavioural assertion here can see it
 * -- measured rather than assumed:
 *
 *     'a\\b' split on '/'  -> one segment, refused by the segment pattern
 *     'a\\b' split on '\\' -> two segments, ACCEPTED
 *
 * A server-supplied artefact name went through that function, so the same
 * `done` event would have been refused on one operating system and written to
 * disk on another. Not a traversal -- `..` is caught either way -- but two
 * sibling validators whose agreement was a property of the platform.
 *
 * So this is a SOURCE scan, in the shape of test/cli/imports.test.js's. It
 * asserts the platform cannot get into the decision at all, which is the
 * thing that is true on every machine rather than on this one.
 */
test('the path rule does not branch on the host separator', () => {
    const source = readFileSync(
        fileURLToPath(new URL('../../cli/build.js', import.meta.url)), 'utf8',
    );
    const start = source.indexOf('export function uploadablePath');
    assert.notEqual(start, -1, 'uploadablePath is no longer declared that way');
    const end = source.indexOf('\n}', start);
    const body = source.slice(start, end);

    assert.equal(/\bsep\b/.test(body), false,
        'uploadablePath must not reference path.sep: that is what made it agree '
        + 'with server/manifest.js on POSIX and disagree on Windows');
    assert.ok(body.includes("split('/')"),
        'it splits on the manifest separator, which is what the server does');

    /* And the control: the module DOES still use `sep`, in the one place a
     * host path legitimately appears -- so this test is not green because the
     * import vanished. */
    assert.ok(/\bsep\b/.test(source), 'the module should still import sep for toManifestPath');
});

test('a host path reaches the rule only through toManifestPath', () => {
    /* The composition collect() uses. On POSIX this is the identity; the
     * point is that the conversion happens in ONE named place rather than
     * inside the validator. */
    assert.equal(toManifestPath(join('source', 'main.c')), 'source/main.c');
    assert.equal(uploadablePath(toManifestPath(join('a', 'b', 'c.h'))), 'a/b/c.h');
});

/* ---------------------------------------------------------------- collect */

test('an ordinary tree is collected, sorted, with `/` separators', () => {
    const { files, skipped } = collect(tree(ORDINARY));
    assert.deepEqual(files.map((f) => f.path), ['Makefile', 'source/main.c']);
    assert.deepEqual(skipped, []);
    assert.equal(files[1].bytes.toString(), 'int main(void) { return 0; }\n');
});

test('the skipped directories are skipped, and NOT reported as problems', () => {
    /* Skipped on purpose, so saying so on every build would be noise about a
     * decision nobody is surprised by. */
    const root = tree({
        ...ORDINARY,
        '.git/config': '[remote "origin"]\n\turl = https://x:TOKEN@github.com/a/b\n',
        'node_modules/dep/index.js': 'module.exports = 1;\n',
        'dist/boot.dol': 'binary',
        'build/main.o': 'object',
    });
    const { files, skipped } = collect(root);

    assert.deepEqual(files.map((f) => f.path), ['Makefile', 'source/main.c']);
    assert.deepEqual(skipped, []);
    /* The one that matters: nothing from .git, so a token in a cloned
     * repository's config never leaves the machine. */
    assert.equal(JSON.stringify(files).includes('TOKEN'), false);
});

/*
 * THE SECOND CARRYING CLAIM.
 */
test('a file that cannot be uploaded is reported BY NAME, not dropped', () => {
    const root = tree({
        ...ORDINARY,
        'has space.c': 'x',
        'café.c': 'x',
        'a/b/c/d/e/f/g/h/i/j/k/l/m.c': 'too deep',
    });
    const { files, skipped } = collect(root);

    assert.deepEqual(files.map((f) => f.path), ['Makefile', 'source/main.c']);
    const names = skipped.map((s) => s.path).sort();
    assert.deepEqual(names, [
        join('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm.c'),
        'café.c',
        'has space.c',
    ]);
    for (const item of skipped) {
        assert.match(item.why, /not uploadable/);
    }
});

test('a symlink is neither followed nor sent', () => {
    /*
     * A symlink is a loop, a duplicate, or a pointer at something outside the
     * tree -- and the third is somebody's ~/.ssh. Reported, because a build
     * that silently lost one would fail confusingly.
     */
    const root = tree(ORDINARY);
    const outside = join(root, '..', 'SECRET');
    writeFileSync(outside, 'not yours');
    symlinkSync(outside, join(root, 'link-to-secret'));
    symlinkSync(join(root, 'source'), join(root, 'link-to-dir'));

    const { files, skipped } = collect(root);

    assert.deepEqual(files.map((f) => f.path), ['Makefile', 'source/main.c']);
    assert.deepEqual(skipped.map((s) => s.path).sort(), ['link-to-dir', 'link-to-secret']);
    for (const item of skipped) {
        assert.equal(item.why, 'a symbolic link');
    }
    assert.equal(JSON.stringify(files).includes('not yours'), false);
});

test('a file over the per-file ceiling is reported with its size', () => {
    const root = tree({ ...ORDINARY, 'huge.c': 'x'.repeat(2 * 1024 * 1024 + 1) });
    const { files, skipped } = collect(root);
    assert.deepEqual(files.map((f) => f.path), ['Makefile', 'source/main.c']);
    assert.equal(skipped.length, 1);
    assert.match(skipped[0].why, /over the \d+-byte limit/);
});

test('an empty directory collects nothing rather than crashing', () => {
    const root = join(scratch(), 'nothing');
    mkdirSync(root, { recursive: true });
    assert.deepEqual(collect(root), { files: [], skipped: [], bytes: 0 });
});

/* ------------------------------------------------------------ packManifest */

test('a packed manifest is gzip the SERVER can read back', () => {
    /*
     * The round trip, through the real server-side parser rather than a
     * reimplementation of it. This is the assertion that would catch a
     * mode, a field name or an encoding going wrong between the two.
     */
    const { files, bytes } = collect(tree(ORDINARY));
    const packed = packManifest({ files, target: 'nds', bytes });
    const parsed = parseManifest(gunzipSync(packed).toString('utf8'),
        { targets: ['nds'] });

    assert.equal(parsed.target, 'nds');
    assert.deepEqual(parsed.files.map((f) => f.path),
        ['Makefile', join('source', 'main.c')]);
    assert.equal(parsed.files[1].bytes.toString(), 'int main(void) { return 0; }\n');
});

test('the executable bit survives the round trip and nothing else does', (t) => {
    if (process.platform === 'win32') {
        t.skip('no mode bits on this platform');
        return;
    }
    const root = tree({ ...ORDINARY, 'configure': '#!/bin/sh\n' });
    chmodSync(join(root, 'configure'), 0o777);
    chmodSync(join(root, 'Makefile'), 0o666);

    const { files, bytes } = collect(root);
    const parsed = parseManifest(
        gunzipSync(packManifest({ files, bytes })).toString('utf8'));
    const modes = Object.fromEntries(parsed.files.map((f) => [f.path, f.mode]));

    assert.equal(modes.configure, 0o700, 'executable, owner only');
    assert.equal(modes.Makefile, 0o600, 'a 0666 source file does not stay 0666');
});

test('an empty tree asks whether this is the right directory', () => {
    assert.throws(() => packManifest({ files: [] }), /is it the right one\?/);
});

test('the file-count and total-size ceilings are refused before the upload', () => {
    /* Knowing an upload is too big BEFORE waiting for it to transfer is the
     * difference between a sentence and a timeout. */
    const many = Array.from({ length: MAX_FILES + 1 }, (unused, n) => ({
        path: `f${n}.c`, mode: 0o644, bytes: Buffer.from('x'),
    }));
    assert.throws(() => packManifest({ files: many }),
        new RegExp(`${MAX_FILES}-file limit`));

    const big = [{ path: 'a.c', mode: 0o644, bytes: Buffer.alloc(1) }];
    assert.throws(() => packManifest({ files: big, bytes: 9 * 1024 * 1024 }),
        /bytes of source, over the/);
});

/* --------------------------------------------------------------- the walk */

test('upload -> stream -> artefacts, written under ./dist/<build id>/', async () => {
    const cwd = scratch();
    const screen = recorder();
    const server = buildServer({
        records: [['log', 'cc main.c'], ['status', '{"state":"building"}']],
        artifacts: { 'boot.dol': 'the binary', 'gc/boot.dol': 'the gc one' },
    });

    const result = await buildHere({
        client: server.client, dir: tree(ORDINARY), out: screen.out, cwd,
    });

    assert.equal(result.state, 'done');
    assert.equal(server.calls[0].type, CONTENT_TYPE, 'sent as gzip');
    assert.deepEqual(server.manifest().files.map((f) => f.path),
        ['Makefile', 'source/main.c']);

    /*
     * Under the build id, not loose in ./dist. A build of an arbitrary
     * project produces files called `boot.dol`, and dropping those straight
     * into ./dist would collide with whatever `forge new` put there -- and
     * with the next build.
     */
    const out = join(cwd, 'dist', 'build_0123456789abcdef');
    assert.deepEqual(readdirSync(out).sort(), ['boot.dol', 'gc']);
    assert.equal(readFileSync(join(out, 'boot.dol'), 'utf8'), 'the binary');
    assert.equal(readFileSync(join(out, 'gc', 'boot.dol'), 'utf8'), 'the gc one');
    assert.match(screen.text(), /cc main\.c/);
});

test('the skipped list is printed BEFORE the upload starts', async () => {
    const screen = recorder();
    const server = buildServer({ artifacts: {} });
    await buildHere({
        client: server.client,
        dir: tree({ ...ORDINARY, 'has space.c': 'x' }),
        out: screen.out,
        cwd: scratch(),
    });
    const text = screen.text();
    assert.match(text, /could NOT be uploaded/);
    assert.match(text, /has space\.c -- the name or depth is not uploadable/);
    /* Measured against the line the server's 201 produces, which is the first
     * thing printed after the upload. A list printed after the log would be
     * read after the failure it explains. */
    assert.ok(text.indexOf('has space.c') < text.indexOf('building build_'),
        `ordering: ${JSON.stringify(text)}`);
});

test('--target is sent, and omitted when nothing asked for one', async () => {
    const withTarget = buildServer({});
    await buildHere({
        client: withTarget.client, dir: tree(ORDINARY), target: 'nds',
        out: () => {}, cwd: scratch(),
    });
    assert.equal(withTarget.manifest().target, 'nds');

    const without = buildServer({});
    await buildHere({
        client: without.client, dir: tree(ORDINARY), out: () => {}, cwd: scratch(),
    });
    assert.equal(Object.hasOwn(without.manifest(), 'target'), false,
        'omitted so toolchain-detect does its job');
});

test('--no-download streams and leaves the artefacts on the server', async () => {
    const cwd = scratch();
    const server = buildServer({ artifacts: { 'boot.dol': 'x' } });
    await buildHere({
        client: server.client, dir: tree(ORDINARY), out: () => {}, cwd, download: false,
    });
    assert.equal(server.calls.some((c) => c.path.includes('/artifact/')), false);
    assert.deepEqual(readdirSync(cwd).filter((n) => n === 'dist'), []);
});

test('--json prints one object, with the skipped files in it', async () => {
    const screen = recorder();
    const server = buildServer({
        records: [['log', 'cc main.c']],
        artifacts: { 'boot.dol': 'x' },
    });
    await buildHere({
        client: server.client,
        dir: tree({ ...ORDINARY, 'has space.c': 'x' }),
        out: screen.out,
        cwd: scratch(),
        json: true,
    });

    const parsed = JSON.parse(screen.text());
    assert.equal(parsed.state, 'done');
    assert.deepEqual(parsed.skipped.map((s) => s.path), ['has space.c']);
    assert.equal(parsed.files.length, 1);
    assert.equal(screen.text().includes('cc main.c'), false,
        'a log line would make the output unparseable');
});

/* ------------------------------------------------------------ the failures */

test('a failed build exits 3 and carries the SERVER\'s sentence', async () => {
    const server = buildServer({
        doneState: 'failed',
        doneError: 'the toolchain could not be identified. Pass --target, or add '
            + 'a Makefile or CMakeLists.txt the detector recognises.',
    });
    await assert.rejects(() => buildHere({
        client: server.client, dir: tree(ORDINARY), out: () => {}, cwd: scratch(),
    }), (error) => {
        assert.equal(error.exitCode, EXIT_BUILD_FAILED);
        /* Its words, not a paraphrase: the server knows which of the three
         * things went wrong and the sentence says what to do. */
        assert.match(error.message, /toolchain could not be identified/);
        assert.match(error.message, /--target/);
        return true;
    });
});

test('a failed build downloads nothing', async () => {
    const cwd = scratch();
    const server = buildServer({ doneState: 'failed', artifacts: { 'boot.dol': 'x' } });
    await buildHere({
        client: server.client, dir: tree(ORDINARY), out: () => {}, cwd,
    }).catch(() => {});
    assert.equal(server.calls.some((c) => c.path.includes('/artifact/')), false);
});

test('a directory that is not one is refused before anything is read', async () => {
    const server = buildServer({});
    await assert.rejects(() => buildHere({
        client: server.client, dir: join(scratch(), 'nope'), out: () => {}, cwd: scratch(),
    }), /is not a directory/);
    assert.deepEqual(server.calls, []);
});

test('an artefact path the server offers is validated before it is written', async () => {
    /*
     * The server is not an attacker and this is still the repo's idiom for
     * anything that becomes a path. It costs one check and removes the whole
     * class: a `done` event offering `../../../etc/passwd` writes nothing.
     */
    const cwd = scratch();
    const server = buildServer({ artifacts: { '../../escaped': 'got out' } });

    await assert.rejects(() => buildHere({
        client: server.client, dir: tree(ORDINARY), out: () => {}, cwd,
    }), /not a name this can safely write/);
    assert.equal(readdirSync(cwd).includes('escaped'), false);
});

/* -------------------------------------------------------------- --from-repo */

test('--from-repo posts the name and uploads NOTHING', async () => {
    /*
     * The point of the leg: a large project costs one small request instead
     * of eight megabytes, and a private repository's source does not pass
     * through this machine twice. The server clones what somebody connected
     * in a browser.
     */
    const cwd = scratch();
    const screen = recorder();
    const sent = [];
    const impl = async (url, options = {}) => {
        const path = new URL(String(url)).pathname;
        if (path === `${API}/build/repo`) {
            sent.push(JSON.parse(options.body));
            return {
                ok: true,
                status: 201,
                json: async () => ({
                    id: 'build_0123456789abcdef',
                    repo: 'octocat/hello-world',
                    target: null,
                    stream: `${API}/build/build_0123456789abcdef/stream`,
                }),
            };
        }
        if (path.endsWith('/stream')) {
            const text = 'event: log\ndata: cc main.c\n\n'
                + `event: done\ndata: ${JSON.stringify({
                    id: 'build_0123456789abcdef',
                    state: 'done',
                    artifacts: [{ path: 'boot.dol', bytes: 3 }],
                })}\n\n`;
            const bytes = new TextEncoder().encode(text);
            return {
                ok: true,
                status: 200,
                body: new ReadableStream({
                    start(c) { c.enqueue(bytes); c.close(); },
                }),
            };
        }
        if (path.includes('/artifact/')) {
            const bytes = new TextEncoder().encode('dol');
            return {
                ok: true,
                status: 200,
                body: new ReadableStream({
                    start(c) { c.enqueue(bytes); c.close(); },
                }),
            };
        }
        throw new Error(`unexpected ${path}`);
    };
    const client = createClient({ base: SERVER, token: 'rf_pat_x', fetchImpl: impl });

    const result = await buildRepo({
        client, repo: 'octocat/hello-world', out: screen.out, cwd,
    });

    assert.equal(result.state, 'done');
    assert.deepEqual(sent, [{ repo: 'octocat/hello-world' }]);
    /* The artefacts still come back, under the build id, exactly as for an
     * upload -- the two legs share everything after the first request. */
    assert.equal(
        readFileSync(join(cwd, 'dist', 'build_0123456789abcdef', 'boot.dol'), 'utf8'),
        'dol');
    assert.match(screen.text(), /cc main\.c/);
});

test('--from-repo refuses a name that is not owner/repo, before any request', async () => {
    const calls = [];
    const client = createClient({
        base: SERVER,
        token: 'rf_pat_x',
        fetchImpl: async (url) => { calls.push(String(url)); throw new Error('unreachable'); },
    });

    for (const repo of [undefined, '', 'no-slash', 42]) {
        await assert.rejects(() => buildRepo({
            client, repo, out: () => {}, cwd: scratch(),
        }), /which repository\?/, JSON.stringify(repo));
    }
    assert.deepEqual(calls, []);
});

test('--from-repo sends a target only when one was asked for', async () => {
    const sent = [];
    const client = createClient({
        base: SERVER,
        token: 'rf_pat_x',
        fetchImpl: async (url, options = {}) => {
            const path = new URL(String(url)).pathname;
            if (path === `${API}/build/repo`) {
                sent.push(JSON.parse(options.body));
                return {
                    ok: true,
                    status: 201,
                    json: async () => ({ id: 'build_0123456789abcdef', stream: '/s' }),
                };
            }
            const bytes = new TextEncoder().encode(
                `event: done\ndata: ${JSON.stringify({ state: 'done', artifacts: [] })}\n\n`,
            );
            return {
                ok: true,
                status: 200,
                body: new ReadableStream({ start(c) { c.enqueue(bytes); c.close(); } }),
            };
        },
    });

    await buildRepo({ client, repo: 'a/b', out: () => {}, cwd: scratch() });
    assert.deepEqual(sent[0], { repo: 'a/b' });

    await buildRepo({ client, repo: 'a/b', target: 'nds', out: () => {}, cwd: scratch() });
    assert.deepEqual(sent[1], { repo: 'a/b', target: 'nds' });
});

test('THE MANIFEST CARRIES THE PROJECT DIRECTORY WHEN THERE IS ONE', () => {
    /*
     * `forge new --local` uploads a tree holding the game AND the shared
     * engine beside it, because every template's Makefile finds that engine as
     * a SIBLING -- so the manifest has to say which subdirectory is the
     * project. A mutation dropping the field survived every other test here:
     * the flow passed `project` all the way down and the manifest quietly
     * forgot it, which would build the upload root and report "no Makefile".
     */
    const files = [
        { path: 'sunken-city/Makefile', mode: 0o644, bytes: Buffer.from('all:\n') },
        { path: 'common/sprite.h', mode: 0o644, bytes: Buffer.from('#pragma once\n') },
    ];

    const withProject = JSON.parse(gunzipSync(
        packManifest({ files, target: 'wii', project: 'sunken-city' }),
    ).toString());
    assert.equal(withProject.project, 'sunken-city');
    assert.equal(withProject.target, 'wii');
    assert.equal(withProject.files.length, 2);

    /* OMITTED, not null, when there is none -- every `forge build` of a
     * repository, and the shape the server has always received. */
    const flat = JSON.parse(gunzipSync(packManifest({ files })).toString());
    assert.equal(Object.hasOwn(flat, 'project'), false);
});
