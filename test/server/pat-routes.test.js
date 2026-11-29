/*
 * The device-code sign-in and token management, over real HTTP.
 *
 * SKIPPED WHOLESALE WHERE EXPRESS IS ABSENT, like every other file in this
 * directory: CI runs `make test` with no install step and the rest of the
 * suite must still run there. The skip is real -- it tries the import rather
 * than reading an env var -- so it cannot hide a broken route on a machine
 * that does have the package.
 *
 * Which is exactly why the facts that matter are ALSO pinned without express:
 * device.js's state machine in device-flow.test.js and the store in
 * pat.test.js, both unskipped on bare Node. This file is the wiring.
 *
 * The clock and the pending table are injected through createApp's
 * patOptions, so the poll interval and expiry are exercised without sleeping.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createApp, loadExpress } from '../../server/app.js';
import {
    SESSION_COOKIE,
    createSessions,
} from '../../server/auth.js';
import { DEVICE_CODES, MAX_APPROVAL_ATTEMPTS, createDeviceFlow } from '../../server/device.js';
import { PAT_SCOPES, createPatStore } from '../../server/pat.js';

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
    authorizeUrl: ({ state }) => `https://example.test/authorize?state=${state}`,
    exchange: async () => ALICE,
};

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-patroutes-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(join(dir, 'games'), { recursive: true });
    mkdirSync(join(dir, 'dist'), { recursive: true });
    mkdirSync(join(dir, 'public'), { recursive: true });
    return dir;
}

const fakeQueue = () => ({
    enqueue: () => ({ slug: 'a-forged-game', position: 0 }),
    job: () => null,
    activeJobs: () => [],
    position: () => null,
});

/**
 * A server with a token store, a device flow whose clock the test owns, and
 * optionally an identity provider.
 *
 * `configured: false` is the single-operator server -- no sessions, no
 * provider -- which is how a clean checkout runs and the mode the revocation
 * walk below deliberately uses.
 */
async function serve({ configured = true, startAt = '2026-11-08T09:00:00.000Z' } = {}) {
    const repoRoot = scratch();
    let when = new Date(startAt);
    const now = () => when;

    const tokens = createPatStore({ dir: join(repoRoot, 'state', 'tokens'), now });
    const device = createDeviceFlow({ now });
    const sessions = configured ? createSessions({ secret: SECRET, now }) : null;

    const app = await createApp({
        repoRoot,
        queue: fakeQueue(),
        auth: {
            tokens,
            ...(configured ? { sessions, provider: stubProvider } : {}),
        },
        patOptions: { device },
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    const { port } = server.address();
    const at = (path) => `http://127.0.0.1:${port}${path}`;

    const headers = (who) => (configured && who
        ? { cookie: `${SESSION_COOKIE}=${encodeURIComponent(sessions.issue(who))}` }
        : {});

    return {
        tokens,
        device,
        repoRoot,
        travel: (seconds) => { when = new Date(when.getTime() + seconds * 1000); },
        at,
        /** As a signed-in person (a cookie), or as nobody. */
        get: (path, who = null) => fetch(at(path), { headers: headers(who) }),
        send: (method, path, body, who = null) => fetch(at(path), {
            method,
            headers: { 'content-type': 'application/json', ...headers(who) },
            body: body === undefined ? undefined : JSON.stringify(body),
        }),
        /** As a terminal holding a token. */
        bearer: (method, path, token, body) => fetch(at(path), {
            method,
            headers: {
                'content-type': 'application/json',
                authorization: `Bearer ${token}`,
            },
            body: body === undefined ? undefined : JSON.stringify(body),
        }),
    };
}

/* ------------------------------------------------------ the whole walk */

/*
 * THE DONE-WHEN, AT THE ROUTE LEVEL, IN UNCONFIGURED MODE.
 *
 * Mode 2 on purpose: with no provider every request would otherwise be
 * LOCAL_OWNER, so it is the mode where a revoked token could have been
 * accepted silently. See server/bearer.js's header.
 */
test('login -> approve -> token -> revoked, on a single-operator server',
    { skip: !expressAvailable }, async () => {
        const http = await serve({ configured: false });

        /* 1. The terminal asks. */
        const started = await (await http.send('POST', '/api/device/code',
            { scopes: ['forge', 'publish'] })).json();
        assert.match(started.user_code, /^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/,
            started.user_code);
        assert.equal(started.expires_in, 600);
        assert.equal(started.interval, 5);
        assert.deepEqual(started.scopes, ['forge', 'publish']);
        assert.ok(started.verification_uri.endsWith('/device'));
        assert.ok(started.verification_uri_complete.includes(
            encodeURIComponent(started.user_code)));

        /* 2. Polling before approval is PENDING, and that is a 200: waiting
         *    is not a failure. */
        const waiting = await http.send('POST', '/api/device/token',
            { device_code: started.device_code });
        assert.equal(waiting.status, 200);
        assert.deepEqual(await waiting.json(), {
            status: 'pending',
            code: DEVICE_CODES.PENDING,
            interval: 5,
            expires_in: 600,
        });

        /* 3. The browser looks the code up, then approves it. */
        const pending = await (await http.get(
            `/api/device/pending?code=${encodeURIComponent(started.user_code)}`)).json();
        assert.deepEqual(pending.scopes, ['forge', 'publish']);
        assert.equal(pending.approved, false);

        const approved = await (await http.send('POST', '/api/device/approve',
            { user_code: started.user_code })).json();
        assert.equal(approved.ok, true);
        assert.equal(approved.owner, 'local:operator');

        /* 4. The next poll gets the token. The interval is enforced, so the
         *    clock has to move -- which is the real client's `interval`. */
        http.travel(6);
        const claimed = await http.send('POST', '/api/device/token',
            { device_code: started.device_code });
        assert.equal(claimed.status, 201);
        const body = await claimed.json();
        assert.match(body.token, /^rf_pat_[A-Za-z0-9_-]{43}$/);
        assert.deepEqual(body.scopes, ['forge', 'publish']);

        /* 5. It works. */
        const me = await (await http.bearer('GET', '/api/me', body.token)).json();
        assert.equal(me.user, 'local:operator');
        assert.equal(me.via, 'token');
        assert.deepEqual(me.scopes, ['forge', 'publish']);

        /* 6. `forge logout`. */
        const out = await http.bearer('DELETE', '/api/tokens/current', body.token);
        assert.equal(out.status, 200);
        assert.equal((await out.json()).ok, true);

        /* 7. AND THE DONE-WHEN: a revoked token fails with a NAMED error,
         *    and is not quietly accepted as the local operator. */
        const after = await http.bearer('GET', '/api/me', body.token);
        assert.equal(after.status, 401);
        const refusal = await after.json();
        assert.equal(refusal.code, 'token_revoked');
        assert.match(refusal.error, /revoked/);

        /* The control: with no Authorization header this server still answers
         * with its one user, so step 7 is not green because everything
         * broke. */
        const anon = await (await http.get('/api/me')).json();
        assert.equal(anon.user, 'local:operator');
    });

/* --------------------------------------------------- the code endpoint */

test('a device code can be asked for by anybody -- it IS the start of a sign-in',
    { skip: !expressAvailable }, async () => {
        const http = await serve();
        const res = await http.send('POST', '/api/device/code', {});
        assert.equal(res.status, 201);
        /* Defaults to every scope, so `forge login` with no flags works. */
        assert.deepEqual((await res.json()).scopes, [...PAT_SCOPES]);
    });

test('a misspelled scope is refused at the START, not after a walk to a browser',
    { skip: !expressAvailable }, async () => {
        const http = await serve();
        const res = await http.send('POST', '/api/device/code',
            { scopes: ['forge', 'publsh'] });
        assert.equal(res.status, 400);
        assert.match((await res.json()).error, /"publsh"/);
    });

test('the server refuses to hold more than its ceiling of pending sign-ins',
    { skip: !expressAvailable }, async () => {
        const http = await serve();
        /* 32 is MAX_PENDING; the 33rd is the one being tested. */
        for (let i = 0; i < 32; i += 1) {
            assert.equal(
                (await http.send('POST', '/api/device/code', {})).status, 201, `#${i}`);
        }
        const over = await http.send('POST', '/api/device/code', {});
        assert.equal(over.status, 503, 'ask again shortly, not a bad request');
        assert.equal((await over.json()).code, DEVICE_CODES.TOO_MANY_PENDING);
    });

/* ------------------------------------------------------------- approval */

test('approving needs a SESSION: a token cannot mint another token',
    { skip: !expressAvailable }, async () => {
        const http = await serve();
        const started = await (await http.send('POST', '/api/device/code', {})).json();
        const { token } = http.tokens.mint(ALICE, { scopes: [...PAT_SCOPES] });

        const res = await http.bearer('POST', '/api/device/approve', token,
            { user_code: started.user_code });
        assert.equal(res.status, 403);
        assert.match((await res.json()).error, /browser session/);

        /* The control: the same code, approved by a cookie, works -- so this
         * is not green because approval is broken for everybody. */
        const ok = await http.send('POST', '/api/device/approve',
            { user_code: started.user_code }, ALICE);
        assert.equal(ok.status, 200);
    });

test('a stranger cannot approve anything at all', { skip: !expressAvailable },
    async () => {
        const http = await serve();
        const started = await (await http.send('POST', '/api/device/code', {})).json();

        const res = await http.send('POST', '/api/device/approve',
            { user_code: started.user_code });
        assert.equal(res.status, 401);
        assert.equal((await res.json()).signIn, '/auth/signin');
    });

test('the code is read however it was typed -- case, spaces, no hyphen',
    { skip: !expressAvailable }, async () => {
        const http = await serve();
        const started = await (await http.send('POST', '/api/device/code', {})).json();
        const bare = started.user_code.replace('-', '');

        for (const typed of [bare.toLowerCase(), `${bare.slice(0, 4)} ${bare.slice(4)}`]) {
            const res = await http.send('POST', '/api/device/approve',
                { user_code: typed }, ALICE);
            assert.equal(res.status, 200, typed);
        }
    });

test('a wrong code is a 404 and counts against the approver, not the victim',
    { skip: !expressAvailable }, async () => {
        const http = await serve();

        for (let i = 0; i < MAX_APPROVAL_ATTEMPTS; i += 1) {
            const res = await http.send('POST', '/api/device/approve',
                { user_code: 'AAAA-AAAA' }, BOB);
            assert.equal(res.status, 404, `attempt ${i}`);
        }
        const over = await http.send('POST', '/api/device/approve',
            { user_code: 'AAAA-AAAA' }, BOB);
        assert.equal(over.status, 429);
        assert.equal((await over.json()).code, DEVICE_CODES.TOO_MANY_ATTEMPTS);

        /*
         * THE WHOLE POINT OF KEYING IT ON THE APPROVER: the person whose code
         * it really is must not have been locked out by somebody else's
         * guessing.
         */
        const started = await (await http.send('POST', '/api/device/code', {})).json();
        const mine = await http.send('POST', '/api/device/approve',
            { user_code: started.user_code }, ALICE);
        assert.equal(mine.status, 200);
    });

test('approving twice does not reassign the terminal to the second person',
    { skip: !expressAvailable }, async () => {
        const http = await serve();
        const started = await (await http.send('POST', '/api/device/code', {})).json();

        await http.send('POST', '/api/device/approve',
            { user_code: started.user_code }, ALICE);
        const second = await (await http.send('POST', '/api/device/approve',
            { user_code: started.user_code }, BOB)).json();
        assert.equal(second.owner, ALICE, 'the first approval is the one that counts');

        http.travel(6);
        const got = await (await http.send('POST', '/api/device/token',
            { device_code: started.device_code })).json();
        assert.equal(got.owner, ALICE);
    });

/* ---------------------------------------------------------- the polling */

test('a device code is good for exactly ONE token', { skip: !expressAvailable },
    async () => {
        const http = await serve();
        const started = await (await http.send('POST', '/api/device/code', {})).json();
        await http.send('POST', '/api/device/approve',
            { user_code: started.user_code }, ALICE);

        const first = await http.send('POST', '/api/device/token',
            { device_code: started.device_code });
        assert.equal(first.status, 201);

        http.travel(6);
        const replay = await http.send('POST', '/api/device/token',
            { device_code: started.device_code });
        assert.equal(replay.status, 400);
        assert.equal((await replay.json()).code, DEVICE_CODES.UNKNOWN_DEVICE);
    });

test('polling faster than the advertised interval is slowed, not locked out',
    { skip: !expressAvailable }, async () => {
        const http = await serve();
        const started = await (await http.send('POST', '/api/device/code', {})).json();

        /* First poll sets the window. */
        assert.equal((await (await http.send('POST', '/api/device/token',
            { device_code: started.device_code })).json()).code, DEVICE_CODES.PENDING);

        /* Immediately again: too fast. */
        const fast = await (await http.send('POST', '/api/device/token',
            { device_code: started.device_code })).json();
        assert.equal(fast.code, DEVICE_CODES.SLOW_DOWN);
        assert.equal(fast.interval, 5);

        /* And a client that ignores slow_down is not punished further -- the
         * rejected poll did not move the window, so waiting still works. */
        http.travel(5);
        assert.equal((await (await http.send('POST', '/api/device/token',
            { device_code: started.device_code })).json()).code, DEVICE_CODES.PENDING);
    });

test('an unapproved request expires, and says to start again',
    { skip: !expressAvailable }, async () => {
        const http = await serve();
        const started = await (await http.send('POST', '/api/device/code', {})).json();

        http.travel(601);

        const res = await http.send('POST', '/api/device/token',
            { device_code: started.device_code });
        assert.equal(res.status, 400);
        assert.equal((await res.json()).code, DEVICE_CODES.UNKNOWN_DEVICE);
        assert.match((await (await http.send('POST', '/api/device/token',
            { device_code: started.device_code })).json()).error, /forge login/);
    });

test('a device code from nowhere is refused without a stack trace',
    { skip: !expressAvailable }, async () => {
        const http = await serve();
        for (const body of [{}, { device_code: '' }, { device_code: 42 }, undefined]) {
            const res = await http.send('POST', '/api/device/token', body);
            assert.equal(res.status, 400, JSON.stringify(body));
        }
    });

/* ------------------------------------------------------ token management */

test('a listing shows your own tokens and marks which one is asking',
    { skip: !expressAvailable }, async () => {
        const http = await serve();
        const mine = http.tokens.mint(ALICE, { scopes: ['forge'], label: 'laptop' });
        http.tokens.mint(BOB, { scopes: ['forge'] });

        const body = await (await http.bearer('GET', '/api/tokens', mine.token)).json();
        assert.deepEqual(body.tokens.map((row) => row.id), [mine.record.id]);
        assert.equal(body.current, mine.record.id);
        assert.deepEqual(body.scopes, [...PAT_SCOPES]);
        assert.equal(JSON.stringify(body).includes(mine.token), false);
    });

test('a browser can read its own token list, and has no "current" one',
    { skip: !expressAvailable }, async () => {
        const http = await serve();
        const mine = http.tokens.mint(ALICE, { scopes: ['forge'] });

        const body = await (await http.get('/api/tokens', ALICE)).json();
        assert.deepEqual(body.tokens.map((row) => row.id), [mine.record.id]);
        assert.equal(body.current, null);

        /* And `forge logout` has no meaning here, so it says so rather than
         * 404ing at somebody who is looking for sign-out. */
        const res = await http.send('DELETE', '/api/tokens/current', undefined, ALICE);
        assert.equal(res.status, 400);
        assert.match((await res.json()).error, /auth\/signout/);
    });

test('revoking by id is a 404 for somebody else, the same one a nonexistent id gets',
    { skip: !expressAvailable }, async () => {
        const http = await serve();
        const theirs = http.tokens.mint(BOB, { scopes: ['forge'] });

        const stranger = await http.send('DELETE',
            `/api/tokens/${theirs.record.id}`, undefined, ALICE);
        assert.equal(stranger.status, 404);
        const nonsense = await http.send('DELETE',
            '/api/tokens/ffffffffffff', undefined, ALICE);
        assert.equal(nonsense.status, 404);
        assert.deepEqual(await stranger.json(), await nonsense.json(),
            'a different answer would say which ids are real');

        assert.equal(http.tokens.verify(theirs.token).ok, true, "Bob's token survived");

        /* The positive control. */
        const mine = http.tokens.mint(ALICE, { scopes: ['forge'] });
        const ok = await http.send('DELETE',
            `/api/tokens/${mine.record.id}`, undefined, ALICE);
        assert.equal(ok.status, 200);
        assert.equal(http.tokens.verify(mine.token).ok, false);
    });

test('a token with one scope can still read and revoke its own list',
    { skip: !expressAvailable }, async () => {
        /* No scope is required to manage your own credentials: a token that
         * could not revoke itself would make `forge logout` depend on which
         * flags somebody passed to `forge login`. */
        const http = await serve();
        const mine = http.tokens.mint(ALICE, { scopes: ['publish'] });

        assert.equal((await http.bearer('GET', '/api/tokens', mine.token)).status, 200);
        assert.equal(
            (await http.bearer('DELETE', '/api/tokens/current', mine.token)).status, 200);
    });

/* --------------------------------------------------------- the page */

test('/device serves the approval page, and 404s honestly when it is absent',
    { skip: !expressAvailable }, async () => {
        const http = await serve();
        /* scratch() makes an empty public/, so the page is genuinely missing
         * here -- which is the branch worth pinning, since the real file is
         * served by express.static anyway once it exists. */
        const res = await http.get('/device');
        assert.equal(res.status, 404);
        assert.match((await res.json()).error, /no such endpoint: GET \/device/);
    });

/* ------------------------------------------- a server with no token store */

test('a server built with no token store refuses by NAME, not with a 404',
    { skip: !expressAvailable }, async () => {
        const repoRoot = scratch();
        const app = await createApp({ repoRoot, queue: fakeQueue(), auth: {} });
        const server = app.listen(0);
        await new Promise((resolve) => server.once('listening', resolve));
        test.after(() => new Promise((resolve) => server.close(resolve)));
        const { port } = server.address();

        const res = await fetch(`http://127.0.0.1:${port}/api/device/code`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{}',
        });
        assert.equal(res.status, 501, '"nothing configured" is not "wrong URL"');
        assert.match((await res.json()).error, /issues no access tokens/);
    });
