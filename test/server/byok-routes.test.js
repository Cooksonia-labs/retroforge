/*
 * byok-routes.test.js -- GET/PUT/DELETE /api/me/key over a real server.
 *
 * Express-gated, like every other route test here. The parts that can be
 * proved without it are in byok.test.js beside this.
 *
 * The assertion this file exists for is the BOUNDARY: a personal access
 * token can read how it is being metered and cannot touch the credential
 * that bills somebody. Everything else is the shape of the three routes.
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

let expressAvailable = true;
try {
    await loadExpress();
} catch {
    expressAvailable = false;
}

const ALICE = 'github:583231';
const SECRET = 'a-test-session-secret-at-least-32-chars';
const A_KEY = 'sk-ant-api03-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaAB12';
const SESSION_COOKIE = 'rf_session';

const stubProvider = {
    name: 'github',
    authorizeUrl: () => 'https://example.invalid/authorize',
    exchange: async () => ({ owner: ALICE }),
};

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-byokroutes-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const sub of ['games', 'dist', 'public', 'state']) {
        mkdirSync(join(dir, sub), { recursive: true });
    }
    return dir;
}

const fakeQueue = () => ({
    job: () => null, jobs: () => [], activeJobs: () => [], buildJob: () => null,
    /* The shape server/queue.js:usageFor really returns. Faked rather than
     * driven through a real queue because what is under test here is the
     * ROUTE -- who may read it, and what it refuses to include -- and the
     * counting itself has its own tests in quotas.test.js. */
    usageFor: ({ keySource }) => ({
        keySource,
        runsToday: keySource === 'byok' ? null : 0,
        runsPerDay: 5,
        freeTierExhausted: false,
        freeTierPaused: false,
    }),
});

/**
 * A server with accounts, a token store and (unless told otherwise) a BYOK
 * store whose verifier always agrees.
 */
async function serve({ repoRoot = scratch(), verify = async () => ({ ok: true }), byok } = {}) {
    const tokens = createPatStore({ dir: join(repoRoot, 'state', 'tokens') });
    const sessions = createSessions({ secret: SECRET });
    const store = byok === undefined
        ? createByokStore({ dir: join(repoRoot, 'state', 'keys'), key: randomBytes(32), verify })
        : byok;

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
    const at = (path) => `http://127.0.0.1:${port}${path}`;

    const cookie = `${SESSION_COOKIE}=${encodeURIComponent(sessions.issue(ALICE))}`;
    const asSession = { cookie };
    const { token } = tokens.mint(ALICE, { scopes: ['forge', 'build', 'publish'] });
    const asToken = { authorization: `Bearer ${token}` };

    const send = (method, path, headers = {}, body) => fetch(at(path), {
        method,
        headers: body === undefined ? headers : { ...headers, 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
    });

    return { at, send, asSession, asToken, store, tokens };
}

/* ------------------------------------------------------- the happy path */

test('a browser session can add a key, see it, and remove it',
    { skip: !expressAvailable }, async () => {
        const http = await serve();

        const before = await (await http.send('GET', '/api/me/key', http.asSession)).json();
        assert.equal(before.byok, false);
        assert.equal(before.broken, false);
        /*
         * Prompt 44 added `providers` to this body, additively -- the two
         * assertions above are the v1 contract and are unchanged. Every
         * provider is present and false, which is what lets a page draw a
         * form per vendor without having to know the list itself.
         */
        assert.deepEqual(Object.keys(before.providers).sort(), [...KEY_PROVIDERS].sort());
        assert.ok(KEY_PROVIDERS.every((name) => before.providers[name].byok === false));

        const added = await http.send('PUT', '/api/me/key', http.asSession, { apiKey: A_KEY });
        assert.equal(added.status, 201);
        const body = await added.json();
        assert.equal(body.byok, true);
        assert.equal(body.keyHint, 'AB12');

        const now = await (await http.send('GET', '/api/me/key', http.asSession)).json();
        assert.equal(now.byok, true);
        assert.equal(now.keyHint, 'AB12');

        const removed = await http.send('DELETE', '/api/me/key', http.asSession);
        assert.equal(removed.status, 200);
        assert.deepEqual(await removed.json(),
            /* `provider` is additive too, and it is worth saying which key was
             * removed now that an account can hold two. */
            { byok: false, provider: 'anthropic', removed: true });

        const after = await (await http.send('GET', '/api/me/key', http.asSession)).json();
        assert.equal(after.byok, false);
        assert.equal(after.broken, false);
        assert.equal(after.keyHint, undefined, 'a removed key left its hint behind');
        /* Every vendor back to nothing, not just the one that was removed. */
        assert.ok(KEY_PROVIDERS.every((name) => after.providers[name].byok === false));
    });

test('no response from these routes ever contains the key',
    { skip: !expressAvailable }, async () => {
        /* Asserted over the raw text rather than a field, so a key leaking
         * through a new field or an error message is caught too. */
        const http = await serve();
        await http.send('PUT', '/api/me/key', http.asSession, { apiKey: A_KEY });

        for (const [method, path] of [['PUT', '/api/me/key'], ['GET', '/api/me/key'], ['DELETE', '/api/me/key']]) {
            const text = await (await http.send(
                method, path, http.asSession, method === 'PUT' ? { apiKey: A_KEY } : undefined,
            )).text();
            assert.equal(text.includes(A_KEY), false, `${method} ${path} leaked the key`);
            assert.equal(text.includes('sk-ant'), false, `${method} ${path} leaked the prefix`);
        }
    });

test('PUT twice rotates rather than accumulating',
    { skip: !expressAvailable }, async () => {
        const http = await serve();
        await http.send('PUT', '/api/me/key', http.asSession, { apiKey: A_KEY });
        const second = await http.send('PUT', '/api/me/key', http.asSession, {
            apiKey: 'sk-ant-api03-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbZZ99',
        });

        assert.equal(second.status, 201);
        assert.equal((await second.json()).keyHint, 'ZZ99');
    });

/* ------------------------------------------------------------ the boundary */

test('a personal access token CANNOT manage the key, on any of the three routes',
    { skip: !expressAvailable }, async () => {
        /*
         * The whole reason this file is separate from pat-routes. A token
         * lives in a file on a laptop; the credential that BILLS somebody is
         * not something a laptop file should be able to replace or delete.
         * The same line GET /api/device/pending already draws.
         */
        const http = await serve();

        for (const [method, body] of [['GET'], ['PUT', { apiKey: A_KEY }], ['DELETE']]) {
            const response = await http.send(method, '/api/me/key', http.asToken, body);
            assert.equal(response.status, 403, method);
            const refused = await response.json();
            assert.equal(refused.code, 'not_yours', method);
            assert.match(refused.error, /browser session/, method);
        }
    });

test('the token refusal is about the CREDENTIAL, not about being signed out',
    { skip: !expressAvailable }, async () => {
        /* The control: the very same token is accepted elsewhere, so this
         * cannot be passing against a server that stopped trusting tokens. */
        const http = await serve();
        const me = await http.send('GET', '/api/me', http.asToken);
        assert.equal(me.status, 200);
        assert.equal((await me.json()).via, 'token');
    });

test('a signed-out browser is a 401, not a 403',
    { skip: !expressAvailable }, async () => {
        /* Different problems: one needs signing in, the other needs a
         * different kind of credential. */
        const http = await serve();
        const response = await http.send('GET', '/api/me/key', {});
        assert.equal(response.status, 401);
        assert.equal((await response.json()).code, 'sign_in_required');
    });

/* --------------------------------------------------------- the refusals */

test('a key Anthropic rejects is a 400 naming the code, and nothing is stored',
    { skip: !expressAvailable }, async () => {
        const http = await serve({
            verify: async () => ({
                ok: false, status: 401, message: 'Anthropic rejected that key.',
            }),
        });

        const response = await http.send('PUT', '/api/me/key', http.asSession, { apiKey: A_KEY });
        assert.equal(response.status, 400);
        assert.equal((await response.json()).code, 'byok_key_rejected');

        const after = await (await http.send('GET', '/api/me/key', http.asSession)).json();
        assert.equal(after.byok, false, 'a rejected key must not be on file');
    });

test('a missing or empty apiKey is a 400 that says what to send',
    { skip: !expressAvailable }, async () => {
        const http = await serve();
        for (const body of [{}, { apiKey: '' }, { apiKey: '   ' }, { apiKey: 42 }]) {
            const response = await http.send('PUT', '/api/me/key', http.asSession, body);
            assert.equal(response.status, 400, JSON.stringify(body));
            const refused = await response.json();
            assert.equal(refused.code, 'bad_request');
            assert.match(refused.error, /sk-ant/);
        }
    });

test('removing a key that is not there is a 404, not a cheerful 200',
    { skip: !expressAvailable }, async () => {
        /* "Removed" about something that never existed reads as confirmation
         * that it did. */
        const http = await serve();
        const response = await http.send('DELETE', '/api/me/key', http.asSession);
        assert.equal(response.status, 404);
        assert.equal((await response.json()).code, 'byok_absent');
    });

test('with no RETROFORGE_TOKEN_KEY the routes answer 501 and name the variable',
    { skip: !expressAvailable }, async () => {
        /*
         * A 404 would send an operator looking for a typo in the URL. And
         * there is deliberately no cleartext fallback -- the posture
         * .env.example argues for GitHub tokens, because a store that
         * degraded to cleartext when misconfigured would appear to work.
         */
        const http = await serve({ byok: null });

        for (const [method, body] of [['GET'], ['PUT', { apiKey: A_KEY }], ['DELETE']]) {
            const response = await http.send(method, '/api/me/key', http.asSession, body);
            assert.equal(response.status, 501, method);
            const refused = await response.json();
            assert.equal(refused.code, 'byok_unavailable', method);
            assert.match(refused.error, /RETROFORGE_TOKEN_KEY/, method);
        }
    });

/* ---------------------------------------------------------------- usage */

test('GET /api/me/usage is readable BY A TOKEN, unlike the key routes',
    { skip: !expressAvailable }, async () => {
        /*
         * The asymmetry this whole file exists to draw, stated from the other
         * side: knowing how you are being metered is not the same as being
         * able to change it. A CLI about to be refused for the day should
         * find that out before it spends twenty minutes discovering it, and
         * Prompt 38's MCP server needs exactly this to decide whether to try.
         */
        const repoRoot = scratch();
        const http = await serve({ repoRoot });

        for (const who of [http.asSession, http.asToken]) {
            const response = await http.send('GET', '/api/me/usage', who);
            assert.equal(response.status, 200);
            const usage = await response.json();
            assert.equal(usage.byok, false);
            assert.equal(usage.keySource, 'house');
            assert.equal(usage.freeTierExhausted, false);
        }
    });

test('usage says byok once a key is stored, and never the key',
    { skip: !expressAvailable }, async () => {
        const http = await serve();
        await http.send('PUT', '/api/me/key', http.asSession, { apiKey: A_KEY });

        const response = await http.send('GET', '/api/me/usage', http.asToken);
        const text = await response.text();
        const usage = JSON.parse(text);

        assert.equal(usage.byok, true);
        assert.equal(usage.keySource, 'byok');
        /* Null rather than 0: on a user's own key there is no daily count to
         * report, and 0 would read as "you have used none of your five". */
        assert.equal(usage.runsToday, null);
        /* The hint belongs to the key-management surface, which a token may
         * not reach -- so it must not arrive here by the back door. */
        assert.equal(Object.hasOwn(usage, 'keyHint'), false);
        assert.equal(text.includes('AB12'), false);
        assert.equal(text.includes('sk-ant'), false);
    });

test('usage reports a BROKEN key as broken, and meters the house tier',
    { skip: !expressAvailable }, async () => {
        /* The state create.js falls back on. A user whose record will not
         * decrypt is on the house tier whether they realise it or not, and
         * this is the route that tells them. */
        const http = await serve({
            byok: {
                describe: () => ({ byok: true, broken: true, error: 'will not decrypt' }),
                /* The usage route reads describeAll since Prompt 44, so an
                 * OpenAI-only account is not reported as having no key. */
                describeAll: () => ({
                    anthropic: { byok: true, broken: true, error: 'will not decrypt' },
                    openai: { byok: false, broken: false },
                }),
            },
        });

        const usage = await (await http.send('GET', '/api/me/usage', http.asSession)).json();
        assert.equal(usage.byok, false, 'a key that cannot be read is not a key in use');
        assert.equal(usage.byokBroken, true);
        assert.equal(usage.byokProvider, null, 'a broken key cannot be the one that pays');
        assert.equal(usage.keySource, 'house');
    });

test('usage is 401 to a stranger rather than a default answer',
    { skip: !expressAvailable }, async () => {
        const http = await serve();
        assert.equal((await http.send('GET', '/api/me/usage', {})).status, 401);
    });

/* ------------------------------------------------------------------- v1 */

test('the same three routes answer under /api/v1',
    { skip: !expressAvailable }, async () => {
        const http = await serve();

        const added = await http.send('PUT', '/api/v1/me/key', http.asSession, { apiKey: A_KEY });
        assert.equal(added.status, 201);
        assert.equal((await added.json()).keyHint, 'AB12');

        const described = await http.send('GET', '/api/v1/me/key', http.asSession);
        assert.equal((await described.json()).byok, true);

        assert.equal((await http.send('DELETE', '/api/v1/me/key', http.asSession)).status, 200);
    });
