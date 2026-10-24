/*
 * GET /api/games/:slug/log -- the end of forge-log.md, as JSON.
 *
 * The game page's failure panel reads this. What matters is not that it
 * returns lines but that it is HONEST about which lines: a panel silently
 * showing the last 40 of 900 is lying by omission, and the one thing somebody
 * looking at a failed build needs is the end of the log, not the start.
 *
 * Skipped wholesale where express is absent -- CI runs `make test` with no
 * install step, and the rest of the suite must still run there.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createApp, loadExpress } from '../../server/app.js';

let expressAvailable = true;
try {
    await loadExpress();
} catch {
    expressAvailable = false;
}

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-log-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(join(dir, 'games'), { recursive: true });
    mkdirSync(join(dir, 'public'), { recursive: true });
    return dir;
}

/* A game directory, optionally with a log. `log: null` means the folder
 * exists and the log does not -- a real state: forge creates the directory
 * before it writes anything into it. */
function writeGame(root, slug, { log = '# Forge log\n' } = {}) {
    const dir = join(root, 'games', slug);
    mkdirSync(dir, { recursive: true });
    if (log !== null) {
        writeFileSync(join(dir, 'forge-log.md'), log);
    }
    return dir;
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

/* ---- the happy path ---- */

test('it returns the END of the log, not the start', { skip: !expressAvailable }, async () => {
    /*
     * THE POINT OF THE ENDPOINT. A failure is at the bottom of a log; an
     * implementation that sliced the first N would look perfectly reasonable
     * and be useless, and every other assertion here would still pass.
     */
    const root = scratch();
    const lines = Array.from({ length: 200 }, (unused, i) => `line ${i + 1}`);
    writeGame(root, 'maze', { log: `${lines.join('\n')}\n` });
    const get = await serve(root);

    const body = await (await get('/api/games/maze/log?tail=5')).json();

    assert.deepEqual(body.lines, ['line 196', 'line 197', 'line 198', 'line 199', 'line 200']);
    assert.equal(body.total, 200);
    assert.equal(body.truncated, true);
    assert.equal(body.hasLog, true);
    assert.equal(body.slug, 'maze');
});

test('a log shorter than the window is not reported as truncated', { skip: !expressAvailable }, async () => {
    const root = scratch();
    writeGame(root, 'maze', { log: 'one\ntwo\nthree\n' });
    const get = await serve(root);

    const body = await (await get('/api/games/maze/log?tail=40')).json();
    assert.deepEqual(body.lines, ['one', 'two', 'three']);
    assert.equal(body.total, 3);
    assert.equal(body.truncated, false);
});

test('the real failure log comes back with the compiler error in it', { skip: !expressAvailable }, async () => {
    /* The shape of a genuine forge failure, taken from
     * games/forge-smoke-test-deliberate-failure/forge-log.md. */
    const root = scratch();
    writeGame(root, 'broke', {
        log: [
            '# Forge log: broke',
            '',
            'source/main.c:1:2: error: #error broke this on purpose',
            'make: *** [Makefile:113: build] Error 2',
            '',
            '## Result: FAILED',
            '- **Why it failed:** the game did not compile.',
            '',
        ].join('\n'),
    });
    const get = await serve(root);

    const body = await (await get('/api/games/broke/log')).json();
    assert.ok(body.lines.some((l) => l.includes('error: #error')), 'the compiler error');
    assert.ok(body.lines.some((l) => l.includes('## Result: FAILED')), 'the verdict');
});

/* ---- the window ---- */

test('tail defaults, clamps and ignores nonsense', { skip: !expressAvailable }, async () => {
    const root = scratch();
    const lines = Array.from({ length: 600 }, (unused, i) => `l${i}`);
    writeGame(root, 'maze', { log: `${lines.join('\n')}\n` });
    const get = await serve(root);

    /* Default. */
    assert.equal((await (await get('/api/games/maze/log')).json()).lines.length, 40);
    /* Clamped at the ceiling rather than handing over the whole heap. */
    assert.equal((await (await get('/api/games/maze/log?tail=99999')).json()).lines.length, 500);
    /* Nonsense falls back to the default instead of 400-ing or returning 0. */
    for (const bad of ['tail=abc', 'tail=0', 'tail=-5', 'tail=', 'tail=1.9e9']) {
        const body = await (await get(`/api/games/maze/log?${bad}`)).json();
        assert.ok(body.lines.length > 0, bad);
        assert.ok(body.lines.length <= 500, bad);
    }
    /* A repeated parameter arrives as an array; it must not become NaN. */
    const repeated = await (await get('/api/games/maze/log?tail=3&tail=7')).json();
    assert.ok(repeated.lines.length > 0);
});

test('a fractional window is floored, not rounded up past the ceiling', { skip: !expressAvailable }, async () => {
    const root = scratch();
    writeGame(root, 'maze', { log: `${Array.from({ length: 20 }, (u, i) => `l${i}`).join('\n')}\n` });
    const get = await serve(root);
    assert.equal((await (await get('/api/games/maze/log?tail=5.9')).json()).lines.length, 5);
});

/* ---- the absences ---- */

test('a game with a folder but no log is 200 with nothing in it', { skip: !expressAvailable }, async () => {
    /*
     * Not a 404. The game is real and "this one has no log" is a fact about
     * it, which `hasLog` on the detail endpoint already warned the client
     * about. A 404 here would read as "no such game".
     */
    const root = scratch();
    writeGame(root, 'bare', { log: null });
    const get = await serve(root);

    const response = await get('/api/games/bare/log');
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.lines, []);
    assert.equal(body.hasLog, false);
    assert.equal(body.total, 0);
    assert.equal(body.truncated, false);
});

test('an empty log file is not mistaken for a missing one', { skip: !expressAvailable }, async () => {
    const root = scratch();
    writeGame(root, 'empty', { log: '' });
    const get = await serve(root);

    const body = await (await get('/api/games/empty/log')).json();
    assert.deepEqual(body.lines, []);
    assert.equal(body.hasLog, true, 'the file exists -- that is a different fact');
});

test('a game that does not exist is a 404', { skip: !expressAvailable }, async () => {
    const root = scratch();
    const get = await serve(root);
    const response = await get('/api/games/never-forged/log');
    assert.equal(response.status, 404);
    assert.match((await response.json()).error, /no such game/);
});

test('a half-written last line is held back', { skip: !expressAvailable }, async () => {
    /*
     * createTail does not emit an unterminated line, which matters while a
     * build is running: showing half a compiler message as though it were the
     * whole thing is worse than showing nothing.
     */
    const root = scratch();
    writeGame(root, 'mid', { log: 'done\nhalf-writt' });
    const get = await serve(root);

    const body = await (await get('/api/games/mid/log')).json();
    assert.deepEqual(body.lines, ['done']);
});

/* ---- the slug, which arrives in a URL ---- */

test('a traversal attempt is a 404, not a file read', { skip: !expressAvailable }, async () => {
    const root = scratch();
    writeGame(root, 'maze');
    const get = await serve(root);

    for (const slug of ['..', '%2e%2e', 'a%2Fb', 'MAZE', 'has space', '-leading', 'a--b']) {
        const response = await get(`/api/games/${slug}/log`);
        assert.equal(response.status, 404, slug);
    }
});

test('the endpoint does not leak whether a well-formed slug exists elsewhere', { skip: !expressAvailable }, async () => {
    /* Same answer for "bad shape" and "never forged", which is what
     * app.js already does for the detail endpoint and for the same reason. */
    const root = scratch();
    const get = await serve(root);

    const bad = await get('/api/games/NOT_A_SLUG/log');
    const absent = await get('/api/games/well-formed-but-absent/log');
    assert.equal(bad.status, absent.status);
    assert.deepEqual(await bad.json(), await absent.json());
});
