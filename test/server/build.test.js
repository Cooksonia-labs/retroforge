/*
 * POST /api/build and friends -- compiling an uploaded source tree.
 *
 * SKIPPED WHERE EXPRESS IS ABSENT, like every file in this directory. The
 * parts that must hold on a bare-Node CI run are pinned without express in
 * test/server/manifest.test.js (every path refusal, every ceiling, the gzip
 * bomb) and in test/server/queue.test.js's half. This file is the wiring and
 * the authorisation.
 *
 * `spawnBuild` IS A STUB, so none of this needs Docker or a toolchain image.
 * It writes the log the real one writes and exits with whatever code the test
 * asks for -- the three codes `forge import` actually produces (0 built, 1
 * failed, 2 unknown toolchain) are the three things a caller wants told
 * apart, so each gets a case.
 *
 * OWNER ISOLATION GETS A TEST PER SURFACE, the discipline
 * test/server/quotas.test.js arrived at for a private game and for its
 * reason: "These were one test with nine assertions, and the negative control
 * is what showed up the problem: assert stops at the first failure, so
 * against an unguarded build the single test proved only that the LISTING
 * leaked." A build log carries somebody's own source code, so the same rule
 * applies -- and unlike a game there is no public level, which makes the rule
 * simpler and the leak worse.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import {
    appendFileSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

import { createApp, loadExpress } from '../../server/app.js';
import { SESSION_COOKIE, createSessions } from '../../server/auth.js';
import { createPatStore } from '../../server/pat.js';
import { createQueue } from '../../server/queue.js';
import {
    outputDir, repoBuildArgv, sourceDir, stageProjectAs,
} from '../../server/build-jobs.js';
import { MANIFEST_CONTENT_TYPE } from '../../server/manifest.js';
import { API_CODES } from '../../server/codes.js';

let expressAvailable = true;
try {
    await loadExpress();
} catch {
    expressAvailable = false;
}

const ALICE = 'test:alice';
const BOB = 'test:bob';
const SECRET = 'a-test-session-secret-at-least-32-chars';

const stubProvider = {
    name: 'test',
    authorizeUrl: () => 'https://example.test/authorize',
    exchange: async () => ALICE,
};

const file = (path, text) => ({ path, base64: Buffer.from(text).toString('base64') });

const ORDINARY = {
    files: [
        file('Makefile', 'all:\n\t$(CC) -o game source/main.c\n'),
        file('source/main.c', 'int main(void) { return 0; }\n'),
    ],
};

const gz = (document) => gzipSync(Buffer.from(JSON.stringify(document)));

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-build-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const name of ['games', 'dist', 'public', join('server')]) {
        mkdirSync(join(dir, name), { recursive: true });
    }
    /* The real limits file, for the reason quotas.test.js copies it: these
     * routes read it from the repoRoot they are given, and a fixture would
     * mean the suite never exercises what ships. */
    writeFileSync(join(dir, 'server', 'limits.json'), JSON.stringify({
        version: 1,
        forgeRunsPerUserPerDay: 5,
        maxStoredGamesPerUser: 20,
        maxQueued: 20,
        maxBuildMinutesPerRun: 60,
        monthlySpendCapUsdCents: 5000,
    }));
    return dir;
}

/**
 * A spawnBuild that behaves like the real one without a compiler.
 *
 * Writes the same log shape, produces artefacts where build.sh would, and
 * exits with the code the test chose. Returns a fake child because the queue
 * only ever reads `stdout`, `stderr`, `kill` and the two events.
 */
function stubSpawn({ exitCode = 0, artifacts = {}, lines = ['cc main.c'] } = {}) {
    const spawned = [];
    const impl = ({ repoRoot, dir, target, log, project = null }) => {
        /* `project` is recorded because the ROUTE forwarding it is a separate
         * fact from the manifest parsing it: a route that dropped the field
         * would stage the right tree and build the wrong directory, and the
         * error would be "no Makefile" about a Makefile that is right there. */
        spawned.push({ dir, target, log, project });
        mkdirSync(dirname(log), { recursive: true, mode: 0o700 });
        writeFileSync(log, '# Build log\n\n', { mode: 0o600 });

        const child = new EventEmitter();
        child.stdout = null;
        child.stderr = null;
        child.kill = () => {};

        /* Asynchronously, so the 201 is sent before the build "finishes" --
         * which is the ordering a real build has and the one a stream has to
         * cope with. */
        const timer = setTimeout(() => {
            /*
             * WRAPPED, because a test that does not wait for its build --
             * the refusal cases, which never meant to start one -- has its
             * tempdir removed by test.after before this fires, and the
             * ENOENT lands as an uncaughtException that fails the whole FILE
             * while every individual test passes. The real
             * defaultSpawnBuild guards its appends for the adjacent reason:
             * a log that cannot be written must not kill the build it
             * describes.
             */
            try {
                for (const line of lines) {
                    appendFileSync(log, `${line}\n`);
                }
                const id = dir.split(/[\\/]/).pop();
                for (const [path, text] of Object.entries(artifacts)) {
                    const at = join(outputDir(repoRoot, id), path);
                    mkdirSync(dirname(at), { recursive: true });
                    writeFileSync(at, text);
                }
                appendFileSync(log, `\n## Result: ${exitCode === 0 ? 'BUILT' : 'FAILED'}\n`);
            } catch {
                /* The scratch directory is gone; there is nothing to report
                 * to and the queue still wants its exit. */
            }
            child.emit('exit', exitCode, null);
        }, 5);
        /* Never hold the runner open for a build nobody is waiting on. */
        timer.unref?.();

        return child;
    };
    return { impl, spawned };
}

async function serve({
    spawn: spawnBuild, spawnRepo: spawnRepoBuild, github, queueOptions = {},
} = {}) {
    const repoRoot = scratch();
    const tokens = createPatStore({ dir: join(repoRoot, 'state', 'tokens') });
    const sessions = createSessions({ secret: SECRET });
    const queue = createQueue({ repoRoot, maxQueued: 20, ...queueOptions });

    const app = await createApp({
        repoRoot,
        queue,
        auth: { tokens, sessions, provider: stubProvider },
        buildOptions: {
            ...(spawnBuild ? { spawnBuild } : {}),
            ...(spawnRepoBuild ? { spawnRepoBuild } : {}),
        },
        /* The connection store, or nothing -- which is the state a clean
         * checkout is in and the one the 501 is for. */
        ...(github ? { github } : {}),
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    const { port } = server.address();
    const at = (path) => `http://127.0.0.1:${port}${path}`;

    const cookie = (who) => ({
        cookie: `${SESSION_COOKIE}=${encodeURIComponent(sessions.issue(who))}`,
    });

    return {
        repoRoot,
        tokens,
        queue,
        at,
        /** Upload as a signed-in person. */
        upload: (document, who = ALICE, type = MANIFEST_CONTENT_TYPE) => fetch(at('/api/build'), {
            method: 'POST',
            headers: { 'content-type': type, ...cookie(who) },
            body: gz(document),
        }),
        uploadRaw: (body, who = ALICE, type = MANIFEST_CONTENT_TYPE) => fetch(at('/api/build'), {
            method: 'POST',
            headers: { 'content-type': type, ...cookie(who) },
            body,
        }),
        get: (path, who = ALICE) => fetch(at(path), {
            headers: who ? cookie(who) : {},
        }),
        /** A JSON request, as a signed-in person. */
        send: (method, path, body, who = ALICE) => fetch(at(path), {
            method,
            headers: { 'content-type': 'application/json', ...(who ? cookie(who) : {}) },
            body: body === undefined ? undefined : JSON.stringify(body),
        }),
        bearer: (path, token) => fetch(at(path), {
            headers: { authorization: `Bearer ${token}` },
        }),
        postBearer: (path, token, body) => fetch(at(path), {
            method: 'POST',
            headers: {
                'content-type': MANIFEST_CONTENT_TYPE,
                authorization: `Bearer ${token}`,
            },
            body: gz(body),
        }),
    };
}

/** Polls a build until it settles, without sleeping on a fixed guess. */
async function settled(http, id, { tries = 200 } = {}) {
    for (let n = 0; n < tries; n += 1) {
        const body = await (await http.get(`/api/build/${id}`)).json();
        if (body.state === 'done' || body.state === 'failed') {
            return body;
        }
        await new Promise((resolve) => { setTimeout(resolve, 10); });
    }
    throw new Error(`build ${id} never settled`);
}

/* ---------------------------------------------------------- the whole walk */

test('upload -> build -> artefacts -> download one of them',
    { skip: !expressAvailable }, async () => {
        const { impl, spawned } = stubSpawn({
            artifacts: { 'boot.dol': 'the built binary', 'gc/boot.dol': 'the gc one' },
        });
        const http = await serve({ spawn: impl });

        const created = await http.upload(ORDINARY);
        assert.equal(created.status, 201);
        const start = await created.json();
        assert.match(start.id, /^build_[0-9a-f]{16}$/);
        assert.equal(start.files, 2);
        assert.equal(start.stream, `/api/build/${start.id}/stream`);

        /* The source tree really is on disk, under workspace/. */
        const dir = sourceDir(http.repoRoot, ALICE, start.id);
        assert.ok(existsSync(join(dir, 'Makefile')));
        assert.ok(existsSync(join(dir, 'source', 'main.c')));
        /* And the child was pointed at it, with no --target because the
         * manifest asked for none -- so toolchain-detect does its job. */
        assert.deepEqual(spawned.map((s) => s.target), [null]);
        assert.equal(spawned[0].dir, dir);

        const done = await settled(http, start.id);
        assert.equal(done.state, 'done');
        assert.deepEqual(done.artifacts.map((a) => a.path), ['boot.dol', 'gc/boot.dol']);
        assert.equal(done.artifacts[0].bytes, 'the built binary'.length);

        const got = await http.get(`/api/build/${start.id}/artifact/gc/boot.dol`);
        assert.equal(got.status, 200);
        assert.equal(await got.text(), 'the gc one');
    });

test('the log streams and ends with a done event carrying the artefacts',
    { skip: !expressAvailable }, async () => {
        const { impl } = stubSpawn({
            lines: ['cc main.c', 'elf2dol game.elf'],
            artifacts: { 'boot.dol': 'x' },
        });
        const http = await serve({ spawn: impl });
        const start = await (await http.upload(ORDINARY)).json();

        const res = await http.get(`/api/build/${start.id}/stream`);
        assert.equal(res.status, 200);
        assert.match(res.headers.get('content-type'), /text\/event-stream/);
        assert.equal(res.headers.get('x-content-type-options'), 'nosniff');

        const text = await res.text();
        assert.match(text, /event: log\ndata: cc main\.c/);
        assert.match(text, /event: log\ndata: elf2dol game\.elf/);
        assert.match(text, /event: done/);
        const last = /event: done\ndata: (.*)\n/.exec(text);
        assert.ok(last, text.slice(-400));
        const payload = JSON.parse(last[1]);
        assert.equal(payload.state, 'done');
        assert.deepEqual(payload.artifacts.map((a) => a.path), ['boot.dol']);
    });

test('a chosen --target is passed through, and recorded', { skip: !expressAvailable },
    async () => {
        const { impl, spawned } = stubSpawn({});
        const http = await serve({ spawn: impl });
        const start = await (await http.upload({ ...ORDINARY, target: 'nds' })).json();

        assert.equal(start.target, 'nds');
        assert.deepEqual(spawned.map((s) => s.target), ['nds']);
        assert.equal((await settled(http, start.id)).target, 'nds');
    });

/* -------------------------------------------------------- the three verdicts */

test('exit 2 says the toolchain could not be identified, and what to do',
    { skip: !expressAvailable }, async () => {
        /* `forge import`'s own exit code for an unknown toolchain -- a
         * different fact from a failed compile, and the one where the person
         * has something to fix. */
        const { impl } = stubSpawn({ exitCode: 2 });
        const http = await serve({ spawn: impl });
        const start = await (await http.upload(ORDINARY)).json();

        const done = await settled(http, start.id);
        assert.equal(done.state, 'failed');
        assert.match(done.error, /toolchain could not be identified/);
        assert.match(done.error, /--target/);
    });

test('exit 1 says the build failed and points at the log',
    { skip: !expressAvailable }, async () => {
        const { impl } = stubSpawn({ exitCode: 1 });
        const http = await serve({ spawn: impl });
        const start = await (await http.upload(ORDINARY)).json();

        const done = await settled(http, start.id);
        assert.equal(done.state, 'failed');
        assert.match(done.error, /the build failed/);
        assert.match(done.error, /compiler output/);
    });

test('a build that produced nothing reports no artefacts, which is not an error',
    { skip: !expressAvailable }, async () => {
        const { impl } = stubSpawn({ exitCode: 2, artifacts: {} });
        const http = await serve({ spawn: impl });
        const start = await (await http.upload(ORDINARY)).json();
        assert.deepEqual((await settled(http, start.id)).artifacts, []);
    });

/* --------------------------------------------------------------- the scope */

test('building needs a token with the BUILD scope', { skip: !expressAvailable },
    async () => {
        const http = await serve({ spawn: stubSpawn({}).impl });
        const forgeOnly = http.tokens.mint(ALICE, { scopes: ['forge'] });
        const canBuild = http.tokens.mint(ALICE, { scopes: ['build'] });

        const refused = await http.postBearer('/api/build', forgeOnly.token, ORDINARY);
        assert.equal(refused.status, 403);
        const body = await refused.json();
        assert.equal(body.code, 'scope_required');
        assert.equal(body.scope, 'build');

        /* The control: the same upload with the scope works, so this is not
         * green because building is broken for everybody. */
        assert.equal(
            (await http.postBearer('/api/build', canBuild.token, ORDINARY)).status, 201);
    });

test('a stranger cannot build at all', { skip: !expressAvailable }, async () => {
    const http = await serve({ spawn: stubSpawn({}).impl });
    const res = await fetch(http.at('/api/build'), {
        method: 'POST',
        headers: { 'content-type': MANIFEST_CONTENT_TYPE },
        body: gz(ORDINARY),
    });
    assert.equal(res.status, 401);
});

/* ------------------------------------------------------- owner isolation */

test('surface 1/3: a stranger cannot read somebody else\'s build',
    { skip: !expressAvailable }, async () => {
        const http = await serve({ spawn: stubSpawn({ artifacts: { 'boot.dol': 'x' } }).impl });
        const start = await (await http.upload(ORDINARY, ALICE)).json();
        await settled(http, start.id);

        for (const [who, label] of [[BOB, 'another user'], [null, 'a stranger']]) {
            const res = await http.get(`/api/build/${start.id}`, who);
            assert.ok([401, 404].includes(res.status), `${label}: ${res.status}`);
            if (res.status === 404) {
                assert.deepEqual(await res.json(),
                    { error: 'no such build', code: API_CODES.NOT_FOUND },
                    `${label}: the same answer a nonexistent id gets`);
            }
        }
        /* The control. */
        assert.equal((await http.get(`/api/build/${start.id}`, ALICE)).status, 200);
    });

test('surface 2/3: a stranger cannot read the LOG, which holds their source',
    { skip: !expressAvailable }, async () => {
        const http = await serve({ spawn: stubSpawn({}).impl });
        const start = await (await http.upload(ORDINARY, ALICE)).json();

        for (const who of [BOB, null]) {
            const res = await http.get(`/api/build/${start.id}/stream`, who);
            assert.ok([401, 404].includes(res.status), String(res.status));
            assert.equal((res.headers.get('content-type') ?? '').includes('event-stream'),
                false, 'a refusal must not open a stream');
        }
        assert.equal((await http.get(`/api/build/${start.id}/stream`, ALICE)).status, 200);
    });

test('surface 3/3: a stranger cannot download the ARTEFACTS',
    { skip: !expressAvailable }, async () => {
        const http = await serve({ spawn: stubSpawn({ artifacts: { 'boot.dol': 'secret' } }).impl });
        const start = await (await http.upload(ORDINARY, ALICE)).json();
        await settled(http, start.id);

        for (const who of [BOB, null]) {
            const res = await http.get(`/api/build/${start.id}/artifact/boot.dol`, who);
            assert.ok([401, 404].includes(res.status), String(res.status));
        }
        const mine = await http.get(`/api/build/${start.id}/artifact/boot.dol`, ALICE);
        assert.equal(await mine.text(), 'secret');
    });

test('an id that was never issued gets the SAME answer as somebody else\'s',
    { skip: !expressAvailable }, async () => {
        /* A distinguishable refusal would answer "is this id real" for every
         * id somebody cares to try -- auth.js's reasoning for /admin. */
        const http = await serve({ spawn: stubSpawn({}).impl });
        const mine = await (await http.upload(ORDINARY, ALICE)).json();

        const theirs = await http.get(`/api/build/${mine.id}`, BOB);
        const nobodys = await http.get('/api/build/build_0000000000000000', BOB);
        assert.equal(theirs.status, nobodys.status);
        assert.deepEqual(await theirs.json(), await nobodys.json());
    });

test('an id that is not even id-shaped is a 404, not a path',
    { skip: !expressAvailable }, async () => {
        const http = await serve({ spawn: stubSpawn({}).impl });
        for (const id of ['..', 'nope', 'build_xyz', 'build_00', '%2e%2e',
            'build-0000000000000000']) {
            const res = await http.get(`/api/build/${id}`);
            assert.equal(res.status, 404, id);
        }
    });

/* ----------------------------------------------------------- the artefacts */

test('an artefact path is validated and rebuilt, so a traversal gets nothing',
    { skip: !expressAvailable }, async () => {
        const http = await serve({ spawn: stubSpawn({ artifacts: { 'boot.dol': 'x' } }).impl });
        const start = await (await http.upload(ORDINARY)).json();
        await settled(http, start.id);
        /* Something worth stealing, one level above the output directory. */
        writeFileSync(join(http.repoRoot, 'dist', 'SECRET'), 'not yours');

        for (const asked of [
            '../SECRET', '..%2fSECRET', 'a/../../SECRET', '/etc/passwd', '.git/config',
        ]) {
            const res = await http.get(
                `/api/build/${start.id}/artifact/${asked}`);
            assert.ok([404, 400].includes(res.status), `${asked}: ${res.status}`);
            if (res.status === 404) {
                assert.equal((await res.text()).includes('not yours'), false, asked);
            }
        }
        /* The control. */
        assert.equal(
            await (await http.get(`/api/build/${start.id}/artifact/boot.dol`)).text(), 'x');
    });

/* ------------------------------------------------------------- the refusals */

test('a body that is not application/gzip is refused with a 415 and a sentence',
    { skip: !expressAvailable }, async () => {
        const http = await serve({ spawn: stubSpawn({}).impl });
        /*
         * `application/json` is the case that made app.js mount these routes
         * BEFORE express.json. Behind the body parser this came back as its
         * 400 -- "the request body must be JSON of the form {"prompt":
         * "..."}" -- which is a confusing thing to be told about an upload of
         * somebody's game, and it made this route's own 415 unreachable for
         * the likeliest mistake. The test asked for 415 and got 400, which is
         * how the ordering got decided.
         */
        for (const type of ['application/json', 'text/plain', 'application/octet-stream', '']) {
            const res = await http.upload(ORDINARY, ALICE, type);
            /* Read ONCE: a fetch Response body cannot be consumed twice, and
             * reading it for an assertion message is still reading it. */
            const body = await res.json();
            assert.equal(res.status, 415, `${type || '(none)'}: ${JSON.stringify(body)}`);
            assert.match(body.error, /uploaded as application\/gzip/, type);
        }
        /* The control. */
        assert.equal((await http.upload(ORDINARY)).status, 201);
    });

/*
 * THE REASON THE UPLOAD IS application/gzip AT ALL.
 */
test('a gzip body is not eaten by the global 32 KB express.json limit',
    { skip: !expressAvailable }, async () => {
        /*
         * app.js mounts express.json({limit: 32 * 1024}) over everything, and
         * its matcher only parses application/json -- so this 100 KB upload
         * reaches the route unread. Sent as application/json it would be
         * refused by the body parser with "the request body must be JSON of
         * the form {"prompt": "..."}", which is the wrong sentence for
         * somebody's game.
         */
        const http = await serve({ spawn: stubSpawn({}).impl });
        const big = {
            files: Array.from({ length: 60 }, (unused, n) => file(
                `source/f${n}.c`, 'x'.repeat(2000),
            )),
        };
        /*
         * The claim is about the UNCOMPRESSED document: express.json's limit
         * is 32 KB and this is well past it. The first version of this
         * assertion measured the GZIPPED size and failed -- 60 files of
         * identical bytes compress to almost nothing, which proves nothing
         * about the limit being dodged.
         */
        assert.ok(JSON.stringify(big).length > 32 * 1024,
            `the document must exceed the 32 KB parser limit: ${JSON.stringify(big).length}`);

        const res = await http.upload(big);
        const body = await res.json();
        assert.equal(res.status, 201, JSON.stringify(body));
        assert.equal(body.files, 60);
    });

test('a manifest refusal comes back as the manifest\'s own sentence',
    { skip: !expressAvailable }, async () => {
        const http = await serve({ spawn: stubSpawn({}).impl });

        const traversal = await http.upload({ files: [file('../../etc/passwd', 'x')] });
        assert.equal(traversal.status, 400);
        assert.match((await traversal.json()).error, /not a path this server will write/);

        const empty = await http.upload({ files: [] });
        assert.equal(empty.status, 400);
        assert.match((await empty.json()).error, /is it the right one\?/);

        const notGzip = await http.uploadRaw(Buffer.from('{"files":[]}'));
        assert.equal(notGzip.status, 400);
        assert.match((await notGzip.json()).error, /could not be decompressed/);
    });

test('a refused upload leaves nothing in workspace/', { skip: !expressAvailable },
    async () => {
        const http = await serve({ spawn: stubSpawn({}).impl });
        await http.upload({ files: [file('../../etc/passwd', 'x')] });
        assert.equal(existsSync(join(http.repoRoot, 'workspace', 'builds')), false);
    });

/* -------------------------------------------------------- the queue sharing */

test('a build counts against maxQueued and NOT against the daily forge limit',
    { skip: !expressAvailable }, async () => {
        /*
         * BOTH HALVES. Those three per-user limits are about agent spend --
         * forgeRunsPerUserPerDay, maxStoredGamesPerUser, the monthly cap --
         * and a build runs no agent and spends nothing. Counting one against
         * a daily FORGE allowance would make compiling your own code cost
         * the thing you were saving it for. maxQueued is the one that does
         * apply, because that is about this machine's compute.
         */
        const never = () => {
            const child = new EventEmitter();
            child.stdout = null;
            child.stderr = null;
            child.kill = () => {};
            return child;
        };
        const http = await serve({
            spawn: ({ log }) => {
                mkdirSync(dirname(log), { recursive: true });
                writeFileSync(log, '');
                return never();
            },
            queueOptions: { maxQueued: 3, runsPerDay: 1, storedPerUser: 1 },
        });

        /* One runs, three wait, the fifth is refused: maxQueued applies to a
         * build exactly as it does to a forge. */
        for (let n = 0; n < 4; n += 1) {
            assert.equal((await http.upload(ORDINARY)).status, 201, `#${n}`);
        }
        const full = await http.upload(ORDINARY);
        assert.equal(full.status, 503);
        assert.match((await full.json()).error, /queue is full/);

        /*
         * And the other half, on a queue with room left so a full queue
         * cannot mask it: with runsPerDay AND storedPerUser both at 1, the
         * builds above have consumed neither -- a FORGE still gets its 201.
         * A build that counted would make this a 429 or a 403, which is
         * exactly what the first run of this test reported.
         */
        const roomy = await serve({
            spawn: ({ log }) => {
                mkdirSync(dirname(log), { recursive: true });
                writeFileSync(log, '');
                return never();
            },
            queueOptions: { maxQueued: 20, runsPerDay: 1, storedPerUser: 1 },
        });
        for (let n = 0; n < 3; n += 1) {
            assert.equal((await roomy.upload(ORDINARY)).status, 201, `roomy #${n}`);
        }
        const forged = await fetch(roomy.at('/api/forge'), {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                cookie: `${SESSION_COOKIE}=${encodeURIComponent(
                    createSessions({ secret: SECRET }).issue(ALICE))}`,
            },
            body: JSON.stringify({ prompt: 'a game about sharks' }),
        });
        assert.equal(forged.status, 201, await forged.text());
    });

/*
 * A BUILD MUST BE INVISIBLE TO EVERY GAME SURFACE.
 */
test('a running build does NOT appear in the gallery listing',
    { skip: !expressAvailable }, async () => {
        /*
         * server/games.js's listGameSummaries builds a gallery row per entry
         * in queue.activeJobs(), so a build job reaching that list would show
         * up as a pending game with no title and no prompt -- on a PUBLIC
         * listing. The boundary is in queue.js (KIND_BUILD) rather than in
         * each of its four callers.
         */
        const http = await serve({
            spawn: ({ log }) => {
                mkdirSync(dirname(log), { recursive: true });
                writeFileSync(log, '');
                const child = new EventEmitter();
                child.stdout = null;
                child.stderr = null;
                child.kill = () => {};
                return child;
            },
        });
        const start = await (await http.upload(ORDINARY)).json();

        const listing = await (await http.get('/api/games')).json();
        assert.deepEqual(listing.games, []);

        /* And it is not reachable as a game by its id either. */
        assert.equal((await http.get(`/api/games/${start.id}`)).status, 404);
        assert.equal((await http.get(`/api/forge/${start.id}/stream`)).status, 404);

        /* The control: it IS reachable as a build, so the test is not green
         * because nothing was enqueued. */
        assert.equal((await http.get(`/api/build/${start.id}`)).status, 200);
    });

test('the source tree and the output are reclaimed once enough builds pile up',
    { skip: !expressAvailable }, async () => {
        /* Bounded because this server is meant to stay up -- queue.js bounds
         * its `finished` map for the same reason. A source tree is somebody's
         * code and there is no reason to keep it once they have their
         * artefacts. */
        const http = await serve({ spawn: stubSpawn({ artifacts: { 'boot.dol': 'x' } }).impl });
        const ids = [];
        for (let n = 0; n < 22; n += 1) {
                const start = await (await http.upload(ORDINARY)).json();
            ids.push(start.id);
            await settled(http, start.id);
            }

        assert.equal(existsSync(sourceDir(http.repoRoot, ALICE, ids[0])), false,
            'the oldest source tree went');
        assert.equal(existsSync(outputDir(http.repoRoot, ids[0])), false,
            'and so did its output');
        assert.equal(existsSync(sourceDir(http.repoRoot, ALICE, ids.at(-1))), true,
            'the newest is still there');
    });

/* ------------------------------------------------- the connected-repo leg */

/*
 * NOT VERIFIED AGAINST A LIVE GITHUB, and that is stated here rather than
 * left for somebody to infer from a green suite. This machine has no OAuth
 * app and no RETROFORGE_TOKEN_KEY, so no clone has ever happened. What these
 * tests DO prove is the route, the refusals, the argv the child would be
 * given, and that it rides the same queue -- with the spawn injected.
 */

test('repo: the argv is `forge import <repo> --owner --no-plan`',
    { skip: !expressAvailable }, async () => {
        const spawned = [];
        const http = await serve({
            spawnRepo: (input) => {
                spawned.push(input);
                mkdirSync(dirname(input.log), { recursive: true });
                writeFileSync(input.log, '');
                const child = new EventEmitter();
                child.stdout = null;
                child.stderr = null;
                child.kill = () => {};
                setTimeout(() => child.emit('exit', 0, null), 5).unref?.();
                return child;
            },
            github: { tokens: { connection: () => ({ connected: true }) } },
        });

        const res = await http.send('POST', '/api/build/repo',
            { repo: 'octocat/hello-world' }, ALICE);
        /* Read ONCE: a fetch Response body cannot be consumed twice, and
         * reading it for an assertion message is still reading it. */
        const body = await res.json();
        assert.equal(res.status, 201, JSON.stringify(body));
        assert.match(body.id, /^build_[0-9a-f]{16}$/);
        assert.equal(body.repo, 'octocat/hello-world');

        assert.equal(spawned.length, 1);
        assert.deepEqual(
            repoBuildArgv({ repo: spawned[0].repo, owner: spawned[0].owner }),
            ['forge/cli.js', 'import', 'octocat/hello-world', '--owner', ALICE, '--no-plan'],
        );
        /* Its output goes to dist/<build id>, not dist/hello-world: a repo
         * name is not unique across users (December 2026 security review). */
        assert.equal(spawned[0].outName, body.id);
    });

test('repo builds name their output directory after the build, through the environment', async () => {
    const { outEnv } = await import('../../server/build-jobs.js');
    const env = { PATH: '/bin' };
    assert.equal(outEnv(env, null), env, 'no name, no change');
    assert.deepEqual(outEnv(env, 'build_0123456789abcdef'),
        { PATH: '/bin', RETROFORGE_OUT_NAME: 'build_0123456789abcdef' });
    assert.equal(env.RETROFORGE_OUT_NAME, undefined, 'the caller\'s object is not mutated');
    /* And build.sh reads exactly that variable for exactly that directory. */
    const sh = readFileSync(new URL('../../toolchain/build.sh', import.meta.url), 'utf8');
    assert.match(sh, /out_rel="dist\/\$out_name"/);
    assert.match(sh, /out_name="\$RETROFORGE_OUT_NAME"/);
});

test('repo: --no-plan is in the argv, so a build does not open a pull request', () => {
    /*
     * `forge import` PROPOSES a PLAN.md as a pull request by default, which
     * is right for somebody adopting a project and wrong for somebody who
     * typed `forge build`: they asked for a compile, and opening a pull
     * request on their repository because of it is a side effect nobody
     * asked for.
     */
    assert.ok(repoBuildArgv({ repo: 'a/b', owner: 'x' }).includes('--no-plan'));
    /* And --owner, which is how the child finds the right stored connection:
     * forge/cli.js's connectionFor() defaults to LOCAL_OWNER. */
    assert.deepEqual(repoBuildArgv({ repo: 'a/b', owner: 'github:1', target: 'nds' }),
        ['forge/cli.js', 'import', 'a/b', '--owner', 'github:1', '--no-plan',
            '--target', 'nds']);
});

test('repo: a name that is not one is refused before anything spawns',
    { skip: !expressAvailable }, async () => {
        const spawned = [];
        const http = await serve({
            spawnRepo: (input) => { spawned.push(input); throw new Error('unreachable'); },
            github: { tokens: { connection: () => ({ connected: true }) } },
        });

        for (const repo of [
            undefined, '', 'no-slash', 'a/b/c', '../../etc/passwd', 'a/..',
            '$(whoami)/x', 'a b/c',
        ]) {
            const res = await http.send('POST', '/api/build/repo', { repo }, ALICE);
            assert.equal(res.status, 400, `${JSON.stringify(repo)}: ${res.status}`);
        }
        assert.deepEqual(spawned, [], 'nothing was spawned at all');
    });

test('repo: an account with no connection is told to connect one',
    { skip: !expressAvailable }, async () => {
        const http = await serve({
            github: { tokens: { connection: () => ({ connected: false }) } },
        });
        const res = await http.send('POST', '/api/build/repo',
            { repo: 'octocat/hello-world' }, ALICE);
        assert.equal(res.status, 400);
        assert.match((await res.json()).error, /\/github\/connect/);
    });

test('repo: a server with no GitHub configured refuses by NAME, not with a 404',
    { skip: !expressAvailable }, async () => {
        /* server/github.js's shape for the same situation: "there is nothing
         * configured here" and "that URL is wrong" are different things to be
         * told, and only the first tells an operator what to do. */
        const http = await serve({});
        const res = await http.send('POST', '/api/build/repo',
            { repo: 'octocat/hello-world' }, ALICE);
        assert.equal(res.status, 501);
        const body = await res.json();
        assert.match(body.error, /no GitHub connection configured/);
        assert.match(body.error, /Upload the folder instead/);
    });

test('repo: it needs the build scope, like an upload does',
    { skip: !expressAvailable }, async () => {
        const http = await serve({
            github: { tokens: { connection: () => ({ connected: true }) } },
        });
        const forgeOnly = http.tokens.mint(ALICE, { scopes: ['forge'] });

        const res = await fetch(http.at('/api/build/repo'), {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                authorization: `Bearer ${forgeOnly.token}`,
            },
            body: JSON.stringify({ repo: 'octocat/hello-world' }),
        });
        assert.equal(res.status, 403);
        assert.equal((await res.json()).code, 'scope_required');
    });

test('THE ROUTE FORWARDS THE PROJECT DIRECTORY TO THE BUILD',
    { skip: !expressAvailable }, async () => {
        /*
         * A forged game only compiles beside the shared engine -- every
         * template's Makefile finds it as a SIBLING -- so a self-contained
         * upload has two directories in it and the project is the inner one.
         * server/manifest.js explains why that cannot be expressed any other
         * way; this asserts the route actually passes it on.
         *
         * A mutation dropping `project` from this call survived the manifest
         * tests entirely, which is why this test exists: parsing the field and
         * acting on it are two facts, and only one of them was covered.
         */
        const forge = stubSpawn();
        const http = await serve({ spawn: forge.impl });

        const created = await http.upload({
            project: 'sunken-city',
            target: 'wii',
            files: [
                file('common/sprite.h', '#pragma once\n'),
                file('sunken-city/Makefile', 'all:\n\t@true\n'),
                file('sunken-city/source/main.c', 'int main(void) { return 0; }\n'),
            ],
        });
        assert.equal(created.status, 201);
        const body = await created.json();
        assert.equal(body.files, 3, 'the engine was not staged with the game');

        /*
         * The build was told which SUBDIRECTORY to compile -- and it is the
         * build id rather than the uploaded name, because `stageProjectAs`
         * renames it. See the test further down for why: artefacts land in
         * `dist/<basename of the game dir>` and the route reads `dist/<id>`.
         */
        assert.equal(forge.spawned.length, 1);
        assert.equal(forge.spawned[0].project, body.id);
        assert.notEqual(forge.spawned[0].project, null, 'the project was dropped');
        assert.equal(forge.spawned[0].target, 'wii');

        /* And both directories really exist on disk, so `../common` resolves
         * from the project -- asserted on the filesystem, because that is
         * what the Makefile reads rather than what the route returned. */
        const staged = forge.spawned[0].dir;
        assert.ok(existsSync(join(staged, body.id, 'Makefile')));
        assert.ok(existsSync(join(staged, 'common', 'sprite.h')));
    });

test('an ordinary flat upload forwards NO project', { skip: !expressAvailable }, async () => {
    /* The control. `project: undefined` rather than a stray '' or '.', either
     * of which buildArgv would join onto the directory. */
    const forge = stubSpawn();
    const http = await serve({ spawn: forge.impl });
    assert.equal((await http.upload(ORDINARY)).status, 201);
    assert.equal(forge.spawned[0].project, null);
});

test('THE COMPILED DIRECTORY IS NAMED THE BUILD ID, so artefacts land where the route looks',
    { skip: !expressAvailable }, async () => {
        /*
         * The invariant a named project broke, found by a real `forge new
         * --local` run and by nothing in this file: build.sh writes artefacts
         * to `dist/<basename of the game dir>` and the artifact route
         * enumerates `dist/<id>`. Until a manifest could name a project those
         * were the same string by construction, because the directory being
         * compiled WAS `<builds>/<hash>/<id>`.
         *
         * With a project, the game moved to `.../<id>/<slug>` -- so artefacts
         * went to `dist/<slug>`, the route found none, and the build reported
         * BUILT with nothing to download. Every test here stubs the spawn and
         * no stub writes to dist/, so the whole suite was green.
         *
         * `stageProjectAs` renames the staged project to the id, restoring the
         * invariant rather than teaching the route a second place to look --
         * which would have been a smaller diff and a cross-user leak, since
         * two accounts building the same slug would share `dist/<slug>`.
         */
        const forge = stubSpawn();
        const http = await serve({ spawn: forge.impl });

        const created = await http.upload({
            project: 'sunken-city',
            target: 'wii',
            files: [
                file('common/sprite.h', '#pragma once\n'),
                file('sunken-city/Makefile', 'all:\n\t@true\n'),
            ],
        });
        assert.equal(created.status, 201);
        const { id } = await created.json();

        /* The build was pointed at a directory named the BUILD ID. */
        assert.equal(forge.spawned[0].project, id);
        const compiled = join(forge.spawned[0].dir, forge.spawned[0].project);
        assert.ok(existsSync(join(compiled, 'Makefile')), 'the game is not in the renamed dir');
        assert.equal(basename(compiled), id,
            'the compiled directory is not named the build id');

        /* `../common` still resolves from it -- the rename must not have
         * moved the game away from its engine. */
        assert.ok(existsSync(join(compiled, '..', 'common', 'sprite.h')));
        /* And the old name is gone, so nothing compiles it twice. */
        assert.equal(existsSync(join(forge.spawned[0].dir, 'sunken-city')), false);
    });

test('an upload naming a path shaped like a build id is refused',
    { skip: !expressAvailable }, async () => {
        /*
         * `stageProjectAs` renames the project onto the build id, so an upload
         * that already contains a directory with that name would be clobbered
         * -- or would clobber. Ids are random, so this is attacker-adjacent
         * rather than reachable by accident, and refusing is still the right
         * answer: the alternative compiles a directory whose contents the
         * uploader chose under a name the server chose.
         *
         * Driven through stageProjectAs directly, because the id is generated
         * inside the route and cannot be predicted from outside it.
         */
        const dir = join(scratch(), 'upload');
        const id = 'build_0123456789abcdef';
        mkdirSync(join(dir, 'sunken-city'), { recursive: true });
        mkdirSync(join(dir, id), { recursive: true });
        writeFileSync(join(dir, 'sunken-city', 'Makefile'), 'all:\n');

        assert.throws(() => stageProjectAs({ dir, project: 'sunken-city', id }),
            /contains a path called "build_0123456789abcdef"/);

        /* A project that was never written is named, rather than renaming
         * nothing and compiling an empty directory. */
        assert.throws(() => stageProjectAs({ dir, project: 'not-written', id: 'build_x' }),
            /is named as the project directory and was not written/);
    });
