/*
 * The routes, over a real socket.
 *
 * These are deliberately the THIN tests. Everything with judgement in it --
 * what status a folder is in, whether a slug is safe, who runs next -- is
 * tested in games.test.js, tail.test.js and queue.test.js without an HTTP
 * server in the way. What is left here is the mapping: does a QueueError's
 * status reach the response, does a traversal attempt get refused, do the
 * bytes of a zip come back unharmed.
 *
 * SKIPPED WHOLESALE WHERE EXPRESS IS ABSENT, because CI runs `make test`
 * with no install step and the rest of this suite must still run there. The
 * skip is real: it is checked by actually trying the import, not by reading
 * an env var, so it cannot silently hide a broken route on a machine that
 * does have the package.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createApp, loadExpress } from '../../server/app.js';
import { QueueError } from '../../server/queue.js';

let expressAvailable = true;
try {
    await loadExpress();
} catch {
    expressAvailable = false;
}

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-app-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(join(dir, 'games'), { recursive: true });
    mkdirSync(join(dir, 'dist'), { recursive: true });
    mkdirSync(join(dir, 'public'), { recursive: true });
    return dir;
}

/* A queue that records what it was asked and answers however the test wants.
 * The real one is exercised in queue.test.js. */
function fakeQueue(overrides = {}) {
    return {
        calls: [],
        enqueue(input) {
            this.calls.push(input);
            return { slug: 'a-forged-game', position: 0 };
        },
        job: () => null,
        activeJobs: () => [],
        position: () => null,
        ...overrides,
    };
}

async function serve(repoRoot, queue) {
    const app = await createApp({ repoRoot, queue });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    const { port } = server.address();
    return {
        url: (path) => `http://127.0.0.1:${port}${path}`,
        get: (path, init) => fetch(`http://127.0.0.1:${port}${path}`, init),
        post: (path, body) => fetch(`http://127.0.0.1:${port}${path}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: typeof body === 'string' ? body : JSON.stringify(body),
        }),
    };
}

function writeGame(repoRoot, slug, { status = 'ok', zip = null } = {}) {
    const dir = join(repoRoot, 'games', slug);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'game.json'), `${JSON.stringify({
        slug, title: slug.toUpperCase(), prompt: slug, template: 'top-down',
        parent: null, createdAt: '2026-10-18T00:00:00.000Z', status,
    }, null, 2)}\n`);
    writeFileSync(join(dir, 'forge-log.md'), '# Forge log\n\n## Result: FORGED\n');
    if (zip !== null) {
        writeFileSync(join(repoRoot, 'dist', `${slug}-sd.zip`), zip);
    }
}

test('POST /api/forge accepts a prompt and hands back the slug', { skip: !expressAvailable }, async () => {
    const repoRoot = scratch();
    const queue = fakeQueue();
    const http = await serve(repoRoot, queue);

    const response = await http.post('/api/forge', { prompt: 'pong but the paddles are sharks' });

    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), {
        slug: 'a-forged-game',
        position: 0,
        stream: '/api/forge/a-forged-game/stream',
        game: '/api/games/a-forged-game',
    });
    assert.deepEqual(queue.calls, [{ prompt: 'pong but the paddles are sharks', template: null }]);
});

test('a refusal keeps the status the queue chose', { skip: !expressAvailable }, async () => {
    /* 400, 409 and 503 mean different things to a client, and the queue is
     * the only thing that knows which one this is. */
    const repoRoot = scratch();
    for (const [status, message] of [[400, 'no letters'], [409, 'already here'], [503, 'full up']]) {
        const http = await serve(repoRoot, fakeQueue({
            enqueue() {
                throw new QueueError(message, { status, slug: 'some-slug' });
            },
        }));
        const response = await http.post('/api/forge', { prompt: 'whatever' });
        assert.equal(response.status, status);
        assert.deepEqual(await response.json(), { error: message, slug: 'some-slug' });
    }
});

test('a body that is not JSON is a 400, not a stack trace', { skip: !expressAvailable }, async () => {
    const http = await serve(scratch(), fakeQueue());
    const response = await http.post('/api/forge', '{not json at all');

    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /must be JSON/);
});

test('GET /api/games lists what is on disk, newest first', { skip: !expressAvailable }, async () => {
    const repoRoot = scratch();
    writeGame(repoRoot, 'older-game', { zip: 'zip bytes' });
    writeGame(repoRoot, 'newer-game');
    /* Same createdAt in the fixture, so assert on membership not order here;
     * ordering is listGames' job and is tested in game-json.test.js. */
    const http = await serve(repoRoot, fakeQueue());

    const { games } = await (await http.get('/api/games')).json();
    assert.deepEqual(games.map((g) => g.slug).sort(), ['newer-game', 'older-game']);
    const older = games.find((g) => g.slug === 'older-game');
    assert.equal(older.status, 'ok');
    assert.equal(older.download, '/downloads/older-game-sd.zip');
});

test('GET /api/games/:slug returns one game, and 404s for anything else', { skip: !expressAvailable }, async () => {
    const repoRoot = scratch();
    writeGame(repoRoot, 'real-game', { zip: 'zip bytes' });
    const http = await serve(repoRoot, fakeQueue());

    const found = await http.get('/api/games/real-game');
    assert.equal(found.status, 200);
    assert.equal((await found.json()).title, 'REAL-GAME');

    const missing = await http.get('/api/games/never-forged');
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).error, 'no such game');
});

test('a slug that could never be a game is a 404, not a 400', { skip: !expressAvailable }, async () => {
    /* Same answer as a well-formed name that was never forged. Replying
     * "bad slug" would confirm the shape of the names that do exist. */
    const http = await serve(scratch(), fakeQueue());

    for (const slug of ['Real-Game', 'real_game', 'a'.repeat(41), 'games%2f..%2fdist']) {
        const response = await http.get(`/api/games/${slug}`);
        assert.equal(response.status, 404, `${slug} should 404`);
        assert.equal((await response.json()).error, 'no such game');
    }

    /* "..", on the other hand, never reaches the handler at all: the URL
     * layer resolves /api/games/.. to /api/ before routing, so it lands on
     * the catch-all. A different sentence, the same refusal -- asserted
     * separately rather than papered over, because the two paths are
     * genuinely different and a test that blurred them would stop noticing
     * if the handler started answering. */
    const traversal = await http.get('/api/games/..');
    assert.equal(traversal.status, 404);
    assert.match((await traversal.json()).error, /no such endpoint/);
});

test('a package downloads byte for byte', { skip: !expressAvailable }, async () => {
    const repoRoot = scratch();
    /* Bytes that are not valid UTF-8, so a text round trip would corrupt
     * them -- a real zip is full of these. */
    const bytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff, 0xfe, 0x01, 0x80]);
    writeGame(repoRoot, 'packaged-game', { zip: bytes });
    const http = await serve(repoRoot, fakeQueue());

    const response = await http.get('/downloads/packaged-game-sd.zip');
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
});

test('a download path cannot escape dist/', { skip: !expressAvailable }, async () => {
    const repoRoot = scratch();
    writeFileSync(join(repoRoot, 'secret.txt'), 'not yours');
    writeGame(repoRoot, 'packaged-game', { zip: 'zip bytes' });
    const http = await serve(repoRoot, fakeQueue());

    for (const attempt of [
        '/downloads/..%2f..%2fsecret.txt',
        '/downloads/..%2Fsecret.txt-sd.zip',
        '/downloads/%2e%2e%2fpackaged-game-sd.zip',
        '/downloads/packaged-game-sd.zip%00.txt',
        '/downloads/secret.txt',
        '/downloads/packaged-game.zip',
        '/downloads/.hidden-sd.zip',
    ]) {
        const response = await http.get(attempt);
        assert.equal(response.status, 404, `${attempt} returned ${response.status}`);
        const body = await response.text();
        assert.ok(!body.includes('not yours'), `${attempt} served the secret`);
    }
});

test('a game with no package says so, and says what state it is in', { skip: !expressAvailable }, async () => {
    /* A failed game still has a .dol, so "no file here" would be a confusing
     * answer to a download link the UI only shows when there is one. */
    const repoRoot = scratch();
    writeGame(repoRoot, 'failed-game', { status: 'failed' });
    const http = await serve(repoRoot, fakeQueue());

    const response = await http.get('/downloads/failed-game-sd.zip');
    assert.equal(response.status, 404);
    const body = await response.json();
    assert.match(body.error, /has no SD package/);
    assert.match(body.error, /"failed"/);
    assert.equal(body.slug, 'failed-game');
});

test('public/ is served, and an unknown page is a plain 404', { skip: !expressAvailable }, async () => {
    const repoRoot = scratch();
    writeFileSync(join(repoRoot, 'public', 'index.html'), '<h1>Retro Forge</h1>\n');
    const http = await serve(repoRoot, fakeQueue());

    const home = await http.get('/');
    assert.equal(home.status, 200);
    assert.match(await home.text(), /Retro Forge/);

    const missing = await http.get('/nowhere');
    assert.equal(missing.status, 404);
    assert.equal(await missing.text(), 'not found\n');

    /* An unknown API path still answers in JSON, so a client parsing the
     * body does not choke on HTML. */
    const api = await http.get('/api/nowhere');
    assert.equal(api.status, 404);
    assert.match((await api.json()).error, /no such endpoint/);
});
