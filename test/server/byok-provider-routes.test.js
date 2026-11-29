/*
 * byok-provider-routes.test.js -- the key routes, per vendor.
 *
 * test/server/byok-routes.test.js holds everything Prompt 37 established about
 * these routes -- 501 with no RETROFORGE_TOKEN_KEY, 403 for a token, 404 for
 * absent, and that no response ever carries a key. Those still hold and are
 * not repeated here. This file is about the provider segment.
 *
 * THE THING WORTH GUARDING IS THE PUBLISHED PATH. `/api/v1/me/key` is in
 * v1.js's route table, in docs/openapi.yaml and in docs/API.md, so Prompt 44
 * must not change what it means. A client that reads `byok` and `keyHint`
 * cannot be able to tell this prompt happened -- which is why the provider is
 * an OPTIONAL segment and `providers` is an ADDED field rather than a
 * replacement.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

import { createApp, loadExpress } from '../../server/app.js';
import { KEY_PROVIDERS, createByokStore } from '../../server/byok.js';
import { createPatStore } from '../../server/pat.js';
import { createSessions } from '../../server/auth.js';
import { V1_ROUTES } from '../../server/v1.js';

const expressAvailable = await loadExpress().then(() => true, () => false);

const ALICE = 'github:583231';
const SECRET = 'a-test-session-secret-at-least-32-chars';
const A_KEY = 'sk-ant-api03-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaAB12';
const O_KEY = 'sk-proj-oooooooooooooooooooooooooooooooooooooooCD34';
const SESSION_COOKIE = 'rf_session';

const stubProvider = {
    name: 'github',
    authorizeUrl: () => 'https://example.invalid/authorize',
    exchange: async () => ({ owner: ALICE }),
};

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-byokprov-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const sub of ['games', 'dist', 'public', 'state']) {
        mkdirSync(join(dir, sub), { recursive: true });
    }
    return dir;
}

const fakeQueue = () => ({
    job: () => null, jobs: () => [], activeJobs: () => [], buildJob: () => null,
    usageFor: ({ keySource }) => ({
        keySource,
        runsToday: keySource === 'byok' ? null : 0,
        runsPerDay: 5,
        freeTierExhausted: false,
        freeTierPaused: false,
    }),
});

/** A server whose verifier agrees, and records which vendor it was asked. */
async function serve({ verify } = {}) {
    const repoRoot = scratch();
    const asked = [];
    const tokens = createPatStore({ dir: join(repoRoot, 'state', 'tokens') });
    const sessions = createSessions({ secret: SECRET });
    const store = createByokStore({
        dir: join(repoRoot, 'state', 'keys'),
        key: randomBytes(32),
        verify: verify ?? (async (apiKey, options) => {
            asked.push({ apiKey, provider: options?.provider });
            return { ok: true };
        }),
    });

    const app = await createApp({
        repoRoot,
        queue: fakeQueue(),
        auth: { tokens, sessions, provider: stubProvider },
        byok: store,
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    const { port } = server.address();

    const cookie = `${SESSION_COOKIE}=${encodeURIComponent(sessions.issue(ALICE))}`;
    const asSession = { cookie };

    const send = (method, path, headers = {}, body) => fetch(
        `http://127.0.0.1:${port}${path}`,
        {
            method,
            headers: body === undefined
                ? headers
                : { ...headers, 'content-type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
        },
    );

    return { send, asSession, asked, store };
}

/* ------------------------------------------------ both keys, one account */

test('a session can hold a key for EACH vendor at once',
    { skip: !expressAvailable }, async () => {
        const http = await serve();

        const a = await http.send('PUT', '/api/me/key/anthropic', http.asSession,
            { apiKey: A_KEY });
        assert.equal(a.status, 201);
        assert.equal((await a.json()).provider, 'anthropic');

        const o = await http.send('PUT', '/api/me/key/openai', http.asSession,
            { apiKey: O_KEY });
        assert.equal(o.status, 201);
        const stored = await o.json();
        assert.equal(stored.provider, 'openai');
        assert.equal(stored.keyHint, 'CD34');

        /* EACH KEY WENT TO ITS OWN VENDOR TO BE CHECKED. Without this the
         * route could store both and have checked one of them twice against
         * the wrong API. */
        assert.deepEqual(http.asked, [
            { apiKey: A_KEY, provider: 'anthropic' },
            { apiKey: O_KEY, provider: 'openai' },
        ]);

        /* And both are on file, each with its own hint. */
        const all = await (await http.send('GET', '/api/me/key', http.asSession)).json();
        assert.equal(all.providers.anthropic.keyHint, 'AB12');
        assert.equal(all.providers.openai.keyHint, 'CD34');
    });

test('REMOVING ONE KEY LEAVES THE OTHER', { skip: !expressAvailable }, async () => {
    /*
     * Through the ROUTE, not just the store. byok-providers.test.js proves the
     * store keeps the other key; this proves the route asks it to -- a
     * DELETE that ignored its provider segment would take both, and the next
     * forge would go out on the house key with nothing said.
     */
    const http = await serve();
    await http.send('PUT', '/api/me/key/anthropic', http.asSession, { apiKey: A_KEY });
    await http.send('PUT', '/api/me/key/openai', http.asSession, { apiKey: O_KEY });

    const gone = await http.send('DELETE', '/api/me/key/anthropic', http.asSession);
    assert.equal(gone.status, 200);
    assert.deepEqual(await gone.json(),
        { byok: false, provider: 'anthropic', removed: true });

    const left = await (await http.send('GET', '/api/me/key', http.asSession)).json();
    assert.equal(left.providers.anthropic.byok, false);
    assert.equal(left.providers.openai.byok, true, 'removing one key removed both');
    assert.equal(left.providers.openai.keyHint, 'CD34');
});

test('a 404 for a vendor with no key names THAT vendor',
    { skip: !expressAvailable }, async () => {
        /* "There is no API key on this account" would be false while the user
         * is looking at their other one on the same page. */
        const http = await serve();
        await http.send('PUT', '/api/me/key/anthropic', http.asSession, { apiKey: A_KEY });

        const res = await http.send('DELETE', '/api/me/key/openai', http.asSession);
        assert.equal(res.status, 404);
        const body = await res.json();
        assert.match(body.error, /no openai API key/);
        assert.equal(body.code, 'byok_absent');
    });

/* --------------------------------------------- the bare path, unchanged */

test('THE BARE PATH STILL MEANS THE ANTHROPIC KEY',
    { skip: !expressAvailable }, async () => {
        /*
         * The v1 contract. A key PUT to `/api/me/key` lands in the Anthropic
         * slot and is readable at `/api/me/key/anthropic`, because that is
         * what the published route has always meant and a published route
         * does not change meaning for the convenience of a later prompt.
         */
        const http = await serve();
        await http.send('PUT', '/api/me/key', http.asSession, { apiKey: A_KEY });

        assert.deepEqual(http.asked, [{ apiKey: A_KEY, provider: 'anthropic' }]);

        const named = await (await http.send(
            'GET', '/api/me/key/anthropic', http.asSession,
        )).json();
        assert.equal(named.byok, true);
        assert.equal(named.keyHint, 'AB12');

        /* And the OpenAI slot is untouched by a bare PUT. */
        const other = await (await http.send(
            'GET', '/api/me/key/openai', http.asSession,
        )).json();
        assert.equal(other.byok, false);
    });

test('`providers` is on the bare GET and NOT on the per-vendor one',
    { skip: !expressAvailable }, async () => {
        /*
         * The page reads the bare path once and gets both vendors. The
         * per-vendor path answers about one vendor, so returning the whole map
         * there would make `GET /api/me/key/openai` a strange way to ask about
         * Anthropic.
         */
        const http = await serve();
        const bare = await (await http.send('GET', '/api/me/key', http.asSession)).json();
        assert.deepEqual(Object.keys(bare.providers).sort(), [...KEY_PROVIDERS].sort());
        assert.equal(bare.provider, 'anthropic');

        const one = await (await http.send(
            'GET', '/api/me/key/openai', http.asSession,
        )).json();
        assert.equal(Object.hasOwn(one, 'providers'), false);
        assert.equal(one.provider, 'openai');
    });

/* ------------------------------------------------- an unknown vendor */

test('AN UNKNOWN VENDOR IS REFUSED, not rounded to the default',
    { skip: !expressAvailable }, async () => {
        /*
         * The failure this guards is a typo that SUCCEEDS. `PUT
         * /api/me/key/anthropi` falling back to the default would store an
         * OpenAI key in the Anthropic slot and answer 201 -- and the user
         * would be told their key was saved and checked, which it was, against
         * the wrong vendor.
         *
         * Nothing reaches the store: asserted, because a route that refused
         * AFTER saving would be a worse version of the same bug.
         */
        const http = await serve();
        for (const bad of ['anthropi', 'gemini', 'ANTHROPIC']) {
            const res = await http.send('PUT', `/api/me/key/${bad}`, http.asSession,
                { apiKey: O_KEY });
            assert.equal(res.status, 400, bad);
            const body = await res.json();
            assert.match(body.error, /is not a provider this server stores keys for/);
            /* It names the set, so the caller is not left guessing. */
            assert.match(body.error, /anthropic, openai/);
        }
        assert.deepEqual(http.asked, [], 'a bad provider still reached the verifier');

        const after = await (await http.send('GET', '/api/me/key', http.asSession)).json();
        assert.ok(KEY_PROVIDERS.every((name) => after.providers[name].byok === false),
            'a refused request stored a key anyway');
    });

test('GET and DELETE refuse an unknown vendor too',
    { skip: !expressAvailable }, async () => {
        /* All three verbs go through one guard; this is the test that the
         * guard is actually on all three rather than on the one that was
         * easiest to reach. */
        const http = await serve();
        for (const method of ['GET', 'DELETE']) {
            const res = await http.send(method, '/api/me/key/gemini', http.asSession);
            assert.equal(res.status, 400, method);
            assert.match((await res.json()).error, /not a provider/);
        }
    });

/* ------------------------------------------------- the per-vendor help */

test('an empty body is refused with THAT vendor\'s instructions',
    { skip: !expressAvailable }, async () => {
        /* Telling an OpenAI user to paste an `sk-ant-` key from Anthropic's
         * console is a dead end that looks like a validation error. */
        const http = await serve();

        const a = await http.send('PUT', '/api/me/key/anthropic', http.asSession, {});
        assert.match((await a.json()).error, /console\.anthropic\.com/);

        const o = await http.send('PUT', '/api/me/key/openai', http.asSession, {});
        const message = (await o.json()).error;
        assert.match(message, /platform\.openai\.com\/api-keys/);
        assert.equal(/anthropic/.test(message), false,
            'an OpenAI user was sent to Anthropic');
    });

/* ------------------------------------------------- what the meter reads */

test('usage names WHICH key pays, for an OpenAI-only account',
    { skip: !expressAvailable }, async () => {
        /*
         * The bug Prompt 44 fixed, seen from the meter. `GET /api/me/usage`
         * asked about Anthropic alone, so an OpenAI-only account read
         * `byok: false` -- and the page would have said the free tier was
         * paying for runs the user's own key was paying for, with a free-tier
         * count beside it that those runs never touched.
         */
        const http = await serve();
        await http.send('PUT', '/api/me/key/openai', http.asSession, { apiKey: O_KEY });

        const res = await http.send('GET', '/api/me/usage', http.asSession);
        const text = await res.text();
        const usage = JSON.parse(text);

        assert.equal(usage.byok, true, 'an OpenAI-only account read as the house tier');
        assert.equal(usage.byokProvider, 'openai');
        assert.equal(usage.byokBroken, false);
        assert.equal(usage.keySource, 'byok');

        /* And the key management surface still does not leak into a
         * token-readable route. */
        assert.equal(Object.hasOwn(usage, 'keyHint'), false);
        assert.equal(text.includes('CD34'), false);
        assert.equal(text.includes('sk-proj'), false);
    });

test('with two keys, usage names the one the QUEUE would spend',
    { skip: !expressAvailable }, async () => {
        /*
         * One number, one answer. The meter saying "your Anthropic key" while
         * server/queue.js:keyFor spends the OpenAI one is the two-counters
         * disagreement server/admin.js:107 already refuses for the spend cap,
         * and it is worse here because the disagreement is about whose bill it
         * is. Both read KEY_PROVIDERS in order; this asserts the agreement
         * against that list rather than against today's first entry.
         */
        const http = await serve();
        await http.send('PUT', '/api/me/key/openai', http.asSession, { apiKey: O_KEY });
        await http.send('PUT', '/api/me/key/anthropic', http.asSession, { apiKey: A_KEY });

        const usage = await (await http.send('GET', '/api/me/usage', http.asSession)).json();
        assert.equal(usage.byokProvider, KEY_PROVIDERS[0]);
    });

/* ------------------------------------------------- the route table */

test('every new route is DECLARED in the v1 table', () => {
    /*
     * v1.js's table is what mounts the `/api/v1` mirror and what the spec is
     * checked against. A route registered in byok-routes.js but missing there
     * exists at `/api/me/...` and 404s at `/api/v1/me/...` -- working through
     * the undocumented path and absent from the published one, which is the
     * failure a page built against v1 would hit and a developer reading the
     * source would not.
     */
    const declared = new Set(V1_ROUTES.map((r) => `${r.method} ${r.path}`));
    for (const method of ['GET', 'PUT', 'DELETE']) {
        assert.ok(declared.has(`${method} /api/v1/me/key`), `${method} bare`);
        assert.ok(declared.has(`${method} /api/v1/me/key/:provider`),
            `${method} /api/v1/me/key/:provider is not in the v1 table`);
    }
    /* Session-only, like the bare ones: a token left on a laptop must not be
     * able to change who pays for a forge. */
    for (const route of V1_ROUTES.filter((r) => r.path.startsWith('/api/v1/me/key'))) {
        assert.equal(route.auth, 'session', `${route.method} ${route.path}`);
        assert.equal(route.scope, null);
    }
});
