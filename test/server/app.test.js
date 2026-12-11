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
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createApp, loadExpress } from '../../server/app.js';
import { QueueError } from '../../server/queue.js';
/* The suffix constants, so the 404-wording assertion below is about the set of
 * artifacts the route serves rather than about one era's phrasing. */
import {
    DISC_SUFFIX,
    DOWNLOAD_SUFFIX,
    GBA_SUFFIX,
    GENESIS_SUFFIX,
    N64_SUFFIX,
    NDS_SUFFIX,
    DREAMCAST_SUFFIX,
    PS1_SUFFIX,
    PSP_SUFFIX,
} from '../../server/games.js';
import { API_CODES } from '../../server/codes.js';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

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

function writeGame(repoRoot, slug, {
    status = 'ok', zip = null, disc = null, parent = null, template = 'top-down', record = true,
} = {}) {
    const dir = join(repoRoot, 'games', slug);
    mkdirSync(dir, { recursive: true });
    if (record) {
        writeFileSync(join(dir, 'game.json'), `${JSON.stringify({
            slug, title: slug.toUpperCase(), prompt: slug, template,
            parent, createdAt: '2026-10-18T00:00:00.000Z', status,
        }, null, 2)}\n`);
    }
    writeFileSync(join(dir, 'forge-log.md'), '# Forge log\n\n## Result: FORGED\n');
    if (zip !== null) {
        writeFileSync(join(repoRoot, 'dist', `${slug}-sd.zip`), zip);
    }
    if (disc !== null) {
        writeFileSync(join(repoRoot, 'dist', `${slug}-disc.iso`), disc);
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
        /* Echoed back so the page can say what it just made without a second
         * request, and so a caller cannot be wrong about what it chose. */
        visibility: 'private',
        /* Echoed for the same reason, and the page uses it: the install note
         * on the success card is chosen from this, and a GameCube game told to
         * open the Homebrew Channel would be instructions to nowhere. */
        targets: ['wii'],
        /*
         * AND THE PRIMARY, STILL, which is not redundancy. Prompt 46 made a
         * game multi-console and `targets` the answer -- but the published
         * cli/ package reads `target`, and a stranger who npm-installed it
         * will not upgrade because the server did. Dropping this key would
         * break those clients for no gain; asserting BOTH here is what stops
         * somebody tidying it away later.
         */
        target: 'wii',
        stream: '/api/forge/a-forged-game/stream',
        game: '/api/games/a-forged-game',
    });
    /*
     * PRIVATE BY DEFAULT, and owned, with the caller having asked for
     * neither. This assertion is the done-when's first half: the queue is
     * what passes both to forge, so what it was handed is what will land in
     * game.json twenty minutes later.
     *
     * `local:operator` because this app was built with no identity provider,
     * which is single-operator mode -- see server/auth.js. A server with a
     * provider puts a "github:<id>" here instead, and nothing else differs.
     */
    assert.deepEqual(queue.calls, [{
        prompt: 'pong but the paddles are sharks',
        template: null,
        /* Resolved at the request, not left for the queue or forge to default.
         * 'wii' here is not a policy the way 'private' above is -- it is what
         * every game forged before there was a second console actually is.
         *
         * BOTH KEYS, and the LIST is the one the forge child acts on. The
         * primary is passed as well because server/queue.js's publicJob shape
         * and every consumer written before Prompt 46 read `target` -- so this
         * pins that the route resolves the list AND keeps the single-console
         * answer consistent with it, rather than one or the other. */
        targets: ['wii'],
        target: 'wii',
        owner: 'local:operator',
        visibility: 'private',
        /*
         * Prompt 37: who pays. Resolved by the route from the stored BYOK
         * record and the admin allowlist, NEVER from the body -- a request
         * that could name its own keySource could opt out of the free tier's
         * counter by typing one word. `isOwner` is true here because an
         * unconfigured server's single operator IS the default allowlist.
         */
        keySource: 'house',
        isOwner: true,
    }]);
});

test('a refusal keeps the status the queue chose', { skip: !expressAvailable }, async () => {
    /* 400, 409 and 503 mean different things to a client, and the queue is
     * the only thing that knows which one this is. */
    const repoRoot = scratch();
    /* Prompt 37: the CODE rides along with the status, and a client branches
     * on it rather than on the sentence. Asserted here as a whole body, so a
     * key appearing or vanishing fails rather than passing unnoticed. */
    const refusals = [
        [400, 'no letters', API_CODES.BAD_REQUEST],
        [409, 'already here', API_CODES.SLUG_TAKEN],
        [503, 'full up', API_CODES.QUEUE_FULL],
    ];
    for (const [status, message, code] of refusals) {
        const http = await serve(repoRoot, fakeQueue({
            enqueue() {
                throw new QueueError(message, { status, slug: 'some-slug', code });
            },
        }));
        const response = await http.post('/api/forge', { prompt: 'whatever' });
        assert.equal(response.status, status);
        assert.deepEqual(await response.json(), { error: message, slug: 'some-slug', code });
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

test('a disc image downloads byte for byte', { skip: !expressAvailable }, async () => {
    const repoRoot = scratch();
    /* An ISO begins with a disc header full of bytes that are not valid
     * UTF-8, so a text round trip would corrupt it. */
    const bytes = Buffer.from([0x52, 0x46, 0x00, 0xff, 0x5d, 0x1c, 0x9e, 0xa3, 0x80]);
    writeGame(repoRoot, 'pressed-game', { zip: 'zip bytes', disc: bytes });
    const http = await serve(repoRoot, fakeQueue());

    const response = await http.get('/downloads/pressed-game-disc.iso');
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
});

test('a disc path cannot escape dist/ either', { skip: !expressAvailable }, async () => {
    /* The disc suffix went through the same resolver as the zip, so this is
     * asserted rather than assumed: a second artifact is exactly where a
     * validate-then-rebuild rule gets half-applied. */
    const repoRoot = scratch();
    writeFileSync(join(repoRoot, 'secret.txt'), 'not yours');
    writeGame(repoRoot, 'pressed-game', { disc: 'iso bytes' });
    const http = await serve(repoRoot, fakeQueue());

    for (const attempt of [
        '/downloads/..%2f..%2fsecret.txt',
        '/downloads/..%2Fsecret.txt-disc.iso',
        '/downloads/%2e%2e%2fpressed-game-disc.iso',
        '/downloads/pressed-game-disc.iso%00.txt',
        '/downloads/pressed-game.iso',
        '/downloads/.hidden-disc.iso',
    ]) {
        const response = await http.get(attempt);
        assert.equal(response.status, 404, `${attempt} returned ${response.status}`);
        const body = await response.text();
        assert.ok(!body.includes('not yours'), `${attempt} served the secret`);
    }
});

test('a game with no disc is told how to press one', { skip: !expressAvailable }, async () => {
    /*
     * Having no disc is the ordinary case -- almost no game is ever pressed --
     * so the 404 must not read like a fault. It names the script instead,
     * which is the same "say the fixing command" discipline the scripts use.
     */
    const repoRoot = scratch();
    writeGame(repoRoot, 'unpressed-game', { zip: 'zip bytes' });
    const http = await serve(repoRoot, fakeQueue());

    const response = await http.get('/downloads/unpressed-game-disc.iso');
    assert.equal(response.status, 404);
    const body = await response.json();
    assert.match(body.error, /has no disc image/);
    assert.match(body.error, /make-disc\.sh games\/unpressed-game/);
    assert.equal(body.slug, 'unpressed-game');

    /*
     * A name that is no artifact at all still says what the artifacts ARE --
     * and the assertion is built from the SUFFIX CONSTANTS rather than from a
     * literal, which is the difference between a test of the message and a
     * test of the message's spelling.
     *
     * It used to read /-sd\.zip or <game>-disc\.iso/. That pinned the wording
     * of a two-artifact era and failed the moment a third was added, which is
     * exactly backwards: the thing worth asserting is that EVERY suffix the
     * route accepts is named, so a sixth package type cannot be served by
     * /downloads and left out of the 404 that lists them.
     */
    const neither = await http.get('/downloads/unpressed-game.tar');
    assert.equal(neither.status, 404);
    const message = (await neither.json()).error;
    for (const suffix of [
        DOWNLOAD_SUFFIX, DISC_SUFFIX, PS1_SUFFIX, GBA_SUFFIX, PSP_SUFFIX,
        GENESIS_SUFFIX, N64_SUFFIX, NDS_SUFFIX, DREAMCAST_SUFFIX,
    ]) {
        assert.ok(message.includes(suffix), `${suffix} is missing from: ${message}`);
    }
});

test('public/ is served, and an unknown page is a plain 404', { skip: !expressAvailable }, async () => {
    const repoRoot = scratch();
    writeFileSync(join(repoRoot, 'public', 'index.html'), '<h1>Quovel</h1>\n');
    const http = await serve(repoRoot, fakeQueue());

    const home = await http.get('/');
    assert.equal(home.status, 200);
    assert.match(await home.text(), /Quovel/);

    const missing = await http.get('/nowhere');
    assert.equal(missing.status, 404);
    assert.equal(await missing.text(), 'not found\n');

    /* An unknown API path still answers in JSON, so a client parsing the
     * body does not choke on HTML. */
    const api = await http.get('/api/nowhere');
    assert.equal(api.status, 404);
    assert.match((await api.json()).error, /no such endpoint/);
});

/* ----------------------------------------------------------- remix */

test('POST /api/games/:slug/remix enqueues against the parent', { skip: !expressAvailable }, async () => {
    const repoRoot = scratch();
    writeGame(repoRoot, 'shark-pong', { zip: 'z' });
    const queue = fakeQueue();
    const http = await serve(repoRoot, queue);

    const response = await http.post('/api/games/shark-pong/remix',
        { prompt: 'twice as fast' });

    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.parent, 'shark-pong');
    assert.equal(body.slug, 'a-forged-game');
    assert.equal(body.stream, '/api/forge/a-forged-game/stream');

    /* The parent has to reach the queue, or the child is a fresh forge that
     * merely looks like a remix. The owner and visibility are the REMIXER'S,
     * never the parent's -- "a remix of someone's public game is the
     * remixer's own and starts private too". */
    assert.deepEqual(queue.calls, [{
        prompt: 'twice as fast',
        parent: 'shark-pong',
        owner: 'local:operator',
        visibility: 'private',
        keySource: 'house',
        isOwner: true,
    }]);
});

test('a parent with no record is refused, in words somebody can act on', { skip: !expressAvailable }, async () => {
    /*
     * games/pong-but-the-paddles-are-sharks was exactly this (removed from the
     * repository in December 2026): forged before
     * Prompt 18 invented game.json. forge refuses it too, but only from
     * inside the child twenty minutes later, where it becomes a run with no
     * record -- reported as `interrupted`, which says nothing useful.
     */
    const repoRoot = scratch();
    writeGame(repoRoot, 'old-game', { record: false });
    const queue = fakeQueue();
    const http = await serve(repoRoot, queue);

    const response = await http.post('/api/games/old-game/remix', { prompt: 'faster' });

    assert.equal(response.status, 409);
    const body = await response.json();
    assert.match(body.error, /forged before games kept a record/);
    assert.match(body.error, /Forge it again/);
    assert.equal(body.slug, 'old-game');
    assert.deepEqual(queue.calls, [], 'it queued the remix anyway');
});

test('a FAILED parent is remixable, because forge allows it', { skip: !expressAvailable }, async () => {
    /*
     * The one that would be wrong to "tidy up". A failed parent has a
     * perfectly good record naming a template, and one was really remixed:
     * give-the-smoke-test-two-extra-lanes descends from the deliberate-
     * failure game. Requiring success here would refuse something forge
     * does happily.
     */
    const repoRoot = scratch();
    writeGame(repoRoot, 'broken-game', { status: 'failed' });
    const http = await serve(repoRoot, fakeQueue());

    const response = await http.post('/api/games/broken-game/remix', { prompt: 'fix it up' });
    assert.equal(response.status, 201);
});

test('remixing something that does not exist is a 404', { skip: !expressAvailable }, async () => {
    const http = await serve(scratch(), fakeQueue());
    for (const path of ['/api/games/never-forged/remix', '/api/games/Not-A-Slug/remix']) {
        const response = await http.post(path, { prompt: 'faster' });
        assert.equal(response.status, 404, path);
        assert.equal((await response.json()).error, 'no such game');
    }
});

test('a remix refusal keeps the status the queue chose', { skip: !expressAvailable }, async () => {
    const repoRoot = scratch();
    writeGame(repoRoot, 'shark-pong');
    const http = await serve(repoRoot, fakeQueue({
        enqueue() {
            throw new QueueError('"twice-as-fast" is already being forged',
                { status: 409, slug: 'twice-as-fast' });
        },
    }));

    const response = await http.post('/api/games/shark-pong/remix', { prompt: 'twice as fast' });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).slug, 'twice-as-fast');
});

/* ------------------------------------------------- screenshots + detail */

test('a screenshot is served, and the path cannot escape the game', { skip: !expressAvailable }, async () => {
    const repoRoot = scratch();
    writeGame(repoRoot, 'shot-game');
    const previews = join(repoRoot, 'games', 'shot-game', 'preview');
    mkdirSync(previews, { recursive: true });
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
    writeFileSync(join(previews, 'frame-1.png'), bytes);
    writeFileSync(join(repoRoot, 'secret.txt'), 'not yours');
    const http = await serve(repoRoot, fakeQueue());

    const ok = await http.get('/api/games/shot-game/preview/frame-1.png');
    assert.equal(ok.status, 200);
    assert.deepEqual(Buffer.from(await ok.arrayBuffer()), bytes);

    for (const attempt of [
        '/api/games/shot-game/preview/..%2f..%2fsecret.txt',
        '/api/games/shot-game/preview/frame-1.png%00.txt',
        '/api/games/shot-game/preview/secret.txt',
        '/api/games/shot-game/preview/.hidden.png',
        '/api/games/Shot-Game/preview/frame-1.png',
    ]) {
        const response = await http.get(attempt);
        assert.equal(response.status, 404, `${attempt} returned ${response.status}`);
        assert.ok(!(await response.text()).includes('not yours'), `${attempt} served the secret`);
    }
});

test('the detail carries controls, screenshots and a remix count', { skip: !expressAvailable }, async () => {
    const repoRoot = scratch();
    /* The real catalog, so the controls string is the real one rather than a
     * fixture that could drift from templates/README.md. */
    mkdirSync(join(repoRoot, 'templates'), { recursive: true });
    writeFileSync(join(repoRoot, 'templates', 'README.md'),
        readFileSync(join(REPO_ROOT, 'templates', 'README.md'), 'utf8'));

    writeGame(repoRoot, 'parent-game', { template: 'platformer' });
    writeGame(repoRoot, 'child-one', { parent: 'parent-game' });
    writeGame(repoRoot, 'child-two', { parent: 'parent-game' });
    const http = await serve(repoRoot, fakeQueue());

    const detail = await (await http.get('/api/games/parent-game')).json();
    assert.equal(detail.remixCount, 2);
    assert.deepEqual(detail.screenshots, [], 'no screenshot exists for any game yet');
    assert.match(detail.controls, /D-pad runs/, 'the platformer controls row');
    assert.ok(!detail.controls.includes('**'), 'markup should already be stripped');

    /* And the listing carries the same count. */
    const { games } = await (await http.get('/api/games')).json();
    assert.equal(games.find((g) => g.slug === 'parent-game').remixCount, 2);
    assert.equal(games.find((g) => g.slug === 'child-one').remixCount, 0);
});

test('a game with no template does not 500 the page', { skip: !expressAvailable }, async () => {
    /* templateByName THROWS on a name it does not know, and `template` is
     * null for a recordless game. Either would be a 500 if called blind. */
    const repoRoot = scratch();
    writeGame(repoRoot, 'odd-game', { template: 'no-such-template' });
    writeGame(repoRoot, 'bare-game', { record: false });
    const http = await serve(repoRoot, fakeQueue());

    for (const slug of ['odd-game', 'bare-game']) {
        const response = await http.get(`/api/games/${slug}`);
        assert.equal(response.status, 200, slug);
        assert.equal((await response.json()).controls, null, slug);
    }
});
