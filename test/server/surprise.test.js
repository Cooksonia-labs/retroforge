/*
 * GET /api/mutations and POST /api/surprise, over a real socket.
 *
 * Thin, like app.test.js: the judgement lives in forge/surprise.test.js
 * without an HTTP server in the way. What is asserted here is the mapping --
 * that a pick reaches queue.enqueue as a remix of the game it chose, that the
 * two no-pick cases are distinguishable 409s, and that a surprise cannot land
 * on a slug the queue already has.
 *
 * Skipped wholesale where express is absent, for the same reason the other
 * route suite is: CI runs `make test` with no install step.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createApp, loadExpress } from '../../server/app.js';
import { QueueError } from '../../server/queue.js';
import { loadMutations } from '../../forge/mutations.js';
import { slugify } from '../../forge/slug.js';
import { surprisePrompt } from '../../forge/surprise.js';
import { API_CODES } from '../../server/codes.js';

const REPO_ROOT = new URL('../../', import.meta.url).pathname;
const MUTATIONS = loadMutations({ repoRoot: REPO_ROOT });

let expressAvailable = true;
try {
    await loadExpress();
} catch {
    expressAvailable = false;
}

/*
 * The scratch root needs forge/mutations.json, because the routes read the
 * list from the repoRoot they were given. Copying the REAL file in rather than
 * writing a two-entry fixture is deliberate: these tests then exercise the
 * twenty sentences that actually ship.
 */
function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-surprise-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(join(dir, 'games'), { recursive: true });
    mkdirSync(join(dir, 'public'), { recursive: true });
    mkdirSync(join(dir, 'forge'), { recursive: true });
    writeFileSync(
        join(dir, 'forge', 'mutations.json'),
        `${JSON.stringify({ version: 1, mutations: MUTATIONS }, null, 2)}\n`,
    );
    return dir;
}

function writeGame(repoRoot, slug, { record = true, template = 'top-down', status = 'ok' } = {}) {
    const dir = join(repoRoot, 'games', slug);
    mkdirSync(dir, { recursive: true });
    if (record) {
        writeFileSync(join(dir, 'game.json'), `${JSON.stringify({
            slug, title: slug.toUpperCase().slice(0, 20), prompt: slug.replace(/-/g, ' '),
            template, parent: null, createdAt: '2026-10-18T00:00:00.000Z', status,
            remixCount: 0,
        }, null, 2)}\n`);
    }
}

function fakeQueue(overrides = {}) {
    return {
        calls: [],
        enqueue(input) {
            this.calls.push(input);
            return { slug: slugify(input.prompt), position: 0 };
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
        get: (path) => fetch(`http://127.0.0.1:${port}${path}`),
        post: (path) => fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST' }),
    };
}

/* ---- GET /api/mutations ---- */

test('the twist list is served, whole', { skip: !expressAvailable }, async () => {
    const api = await serve(scratch(), fakeQueue());
    const res = await api.get('/api/mutations');

    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body.mutations, MUTATIONS);
    assert.ok(body.mutations.length >= 20);
});

test('a malformed twist list is a 500, not a 200 with nothing in it', { skip: !expressAvailable }, async () => {
    /* A broken checkout, not a bad request -- and a page that received
     * {mutations: []} would render a silently empty picker. */
    const root = scratch();
    writeFileSync(join(root, 'forge', 'mutations.json'), '{ "version": 1, "mutations": [] }');
    const api = await serve(root, fakeQueue());

    assert.equal((await api.get('/api/mutations')).status, 500);
});

/* ---- POST /api/surprise ---- */

test('a surprise enqueues a remix of the game it picked', { skip: !expressAvailable }, async () => {
    const root = scratch();
    writeGame(root, 'scrap-runner');
    const queue = fakeQueue();
    const api = await serve(root, queue);

    const res = await api.post('/api/surprise');
    assert.equal(res.status, 201);
    const body = await res.json();

    assert.equal(body.parent, 'scrap-runner');
    assert.equal(body.parentTitle, 'SCRAP-RUNNER');
    assert.ok(MUTATIONS.some((m) => m.id === body.mutation.id), 'the twist is one of the real ones');
    assert.equal(body.prompt, surprisePrompt(
        { slug: 'scrap-runner', record: { title: 'SCRAP-RUNNER' } },
        body.mutation,
    ));
    assert.equal(body.slug, slugify(body.prompt));
    assert.equal(body.stream, `/api/forge/${body.slug}/stream`);
    assert.equal(body.game, `/api/games/${body.slug}`);

    /* The point: it went through the SAME enqueue the remix route uses, and
     * carries the same ownership -- a surprise is a remix somebody did not
     * have to word, not a different kind of thing. */
    assert.deepEqual(queue.calls, [{
        prompt: body.prompt,
        parent: 'scrap-runner',
        owner: 'local:operator',
        visibility: 'private',
        keySource: 'house',
        isOwner: true,
    }]);
});

test('a recordless gallery is a 409 that says to make a game first', { skip: !expressAvailable }, async () => {
    /*
     * This is the state of a fresh checkout: the one committed game has no
     * game.json, so nothing is remixable. A 500 or an enqueue that 409s later
     * would both be wrong answers to "why did nothing happen".
     */
    const root = scratch();
    writeGame(root, 'pong-but-the-paddles-are-sharks', { record: false });
    const queue = fakeQueue();
    const api = await serve(root, queue);

    const res = await api.post('/api/surprise');
    assert.equal(res.status, 409);
    assert.match((await res.json()).error, /before forge kept a record/i);
    assert.deepEqual(queue.calls, [], 'nothing was spawned');
});

test('an empty gallery gets a different sentence from an unremixable one', { skip: !expressAvailable }, async () => {
    const empty = await serve(scratch(), fakeQueue());
    const emptyBody = await (await empty.post('/api/surprise')).json();

    const root = scratch();
    writeGame(root, 'pong', { record: false });
    const unremixable = await serve(root, fakeQueue());
    const unremixableBody = await (await unremixable.post('/api/surprise')).json();

    assert.match(emptyBody.error, /no games yet/i);
    assert.notEqual(emptyBody.error, unremixableBody.error);
});

test('every twist already made is a 409 that points at the remix box', { skip: !expressAvailable }, async () => {
    const root = scratch();
    writeGame(root, 'scrap-runner');
    /* Every pairing for the one eligible parent, already on disk. */
    for (const mutation of MUTATIONS) {
        const slug = slugify(surprisePrompt(
            { slug: 'scrap-runner', record: { title: 'SCRAP-RUNNER' } },
            mutation,
        ));
        writeGame(root, slug, { record: false });
    }
    const api = await serve(root, fakeQueue());

    const res = await api.post('/api/surprise');
    assert.equal(res.status, 409);
    assert.match((await res.json()).error, /already been tried/i);
});

test('a pairing whose build is already queued is not handed out again', { skip: !expressAvailable }, async () => {
    /*
     * A queued job has no directory yet, so the on-disk check cannot see it.
     * Without folding activeJobs() in, pressing the button twice quickly could
     * roll the same pairing and the second would 409 at the queue -- after
     * telling the person it had started.
     */
    const root = scratch();
    writeGame(root, 'scrap-runner');

    const first = await (await (await serve(root, fakeQueue())).post('/api/surprise')).json();

    const queue = fakeQueue({ activeJobs: () => [{ slug: first.slug, parent: 'scrap-runner' }] });
    const api = await serve(root, queue);
    const second = await (await api.post('/api/surprise')).json();

    assert.notEqual(second.slug, first.slug);
    assert.notEqual(second.mutation.id, first.mutation.id);
});

test('a queue refusal reaches the response with its own status', { skip: !expressAvailable }, async () => {
    const root = scratch();
    writeGame(root, 'scrap-runner');
    const api = await serve(root, fakeQueue({
        enqueue() {
            throw new QueueError('the forge is busy; try again shortly',
                { status: 503, code: API_CODES.QUEUE_FULL });
        },
    }));

    const res = await api.post('/api/surprise');
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.match(body.error, /busy/);
    assert.equal(body.code, API_CODES.QUEUE_FULL, 'the code rides along with the status');
});

test('a failed game is still surprise-able', { skip: !expressAvailable }, async () => {
    /* `parent` is what makes something remixable, not success. */
    const root = scratch();
    writeGame(root, 'deliberate-failure', { status: 'failed' });
    const queue = fakeQueue();
    const api = await serve(root, queue);

    assert.equal((await api.post('/api/surprise')).status, 201);
    assert.equal(queue.calls[0].parent, 'deliberate-failure');
});
