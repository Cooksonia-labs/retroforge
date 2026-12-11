/*
 * Sessions, cookies, the OAuth round trip, and the one refusal that makes
 * single-operator mode safe.
 *
 * The enforcement these feed is proved in quotas.test.js against a real app.
 * This file is the machinery: that a signature cannot be faked, that a cookie
 * header full of junk yields no session rather than a 500, that the state
 * parameter actually has to match, and that a server with no provider will not
 * agree to face a network.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createApp, loadExpress } from '../../server/app.js';

import {
    AuthError,
    LOCAL_OWNER,
    SESSION_COOKIE,
    SESSION_MAX_AGE_S,
    STATE_COOKIE,
    createAuth,
    createSessions,
    githubProvider,
    parseCookies,
    serializeCookie,
} from '../../server/auth.js';
import { StartupError, readAuth } from '../../server/index.js';

const SECRET = 'a-test-session-secret-at-least-32-chars';
const ALICE = 'test:alice';
const BOB = 'test:bob';

const at = (ms) => () => new Date(ms);

/* ------------------------------------------------- sessions */

test('a session round-trips through its own signature', () => {
    const sessions = createSessions({ secret: SECRET });
    assert.equal(sessions.read(sessions.issue(ALICE)), ALICE);
});

test('a token signed with another secret is not a session', () => {
    /* The whole security property, stated as its own test: the signature is
     * the only thing between a cookie and an identity. */
    const ours = createSessions({ secret: SECRET });
    const theirs = createSessions({ secret: 'a-completely-different-secret-32+' });
    assert.equal(ours.read(theirs.issue(ALICE)), null);
    assert.equal(theirs.read(ours.issue(ALICE)), null);
});

test('a tampered payload is not a session', () => {
    /*
     * Re-signing is the attack this must survive: take a real token for Bob,
     * swap the payload for one that says Alice, keep the valid-looking
     * signature. The signature is over the payload, so it stops matching.
     */
    const sessions = createSessions({ secret: SECRET });
    const [, bobSignature] = sessions.issue(BOB).split('.');
    const [alicePayload] = sessions.issue(ALICE).split('.');

    assert.equal(sessions.read(`${alicePayload}.${bobSignature}`), null);
});

test('a malformed token is no session rather than an exception', () => {
    /*
     * Every one of these arrives from a header an attacker controls, so a
     * throw here would be a denial of service with extra steps -- and
     * timingSafeEqual in particular THROWS on a length mismatch, which is
     * exactly what a short signature is.
     */
    const sessions = createSessions({ secret: SECRET });
    for (const bad of [
        '', '.', '..', 'nodot', 'a.b', '.sig', 'payload.',
        'not-base64!!.not-base64!!', null, undefined, 7, {}, [],
        'eyJzdWIiOiJ0ZXN0OmFsaWNlIn0', /* unsigned but valid base64 JSON */
    ]) {
        assert.equal(sessions.read(bad), null, JSON.stringify(bad) ?? String(bad));
    }
});

test('a CORRECTLY SIGNED token whose payload is not a session is refused', () => {
    /*
     * Signed by us and still unusable. These payloads have to be signed
     * PROPERLY, with the real secret, or this test proves nothing: pairing a
     * hand-made payload with a signature over some other payload fails on the
     * signature, and the payload checks never run at all. (That is how this
     * test was first written, and it passed without exercising a line of what
     * it claimed to.)
     */
    const sessions = createSessions({ secret: SECRET });
    const sign = (payload) => {
        const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
        const signature = createHmac('sha256', SECRET).update(body).digest('base64url');
        return `${body}.${signature}`;
    };

    /* The signer is right, so a GOOD payload must come back -- otherwise
     * every refusal below could be a broken signer rather than a check. */
    const future = Math.floor(Date.now() / 1000) + 1000;
    assert.equal(sessions.read(sign({ sub: ALICE, exp: future })), ALICE,
        'the hand-rolled signer agrees with the real one');

    const refused = {
        'no subject': { exp: future },
        'an empty subject': { sub: '', exp: future },
        'a subject that is not a name': { sub: 7, exp: future },
        'no expiry at all': { sub: ALICE },
        'an expiry that is not a number': { sub: ALICE, exp: 'soon' },
        'an expiry in the past': { sub: ALICE, exp: 1 },
        'an array': [],
        'a bare string': 'nope',
    };
    for (const [why, payload] of Object.entries(refused)) {
        assert.equal(sessions.read(sign(payload)), null, why);
    }
});

test('a session expires, and the expiry is the only revocation there is', () => {
    /*
     * A stateless session cannot be revoked server-side -- there is no store
     * to delete it from -- so the expiry is load-bearing rather than hygiene.
     */
    const issued = createSessions({ secret: SECRET, now: at(1_000_000) });
    const token = issued.issue(ALICE);

    const justBefore = createSessions({
        secret: SECRET, now: at(1_000_000 + (SESSION_MAX_AGE_S * 1000) - 1000),
    });
    assert.equal(justBefore.read(token), ALICE, 'still valid a second before');

    const justAfter = createSessions({
        secret: SECRET, now: at(1_000_000 + (SESSION_MAX_AGE_S * 1000) + 1000),
    });
    assert.equal(justAfter.read(token), null, 'and not a second after');
});

test('a secret too short to be a secret is refused at construction', () => {
    /* Refused where it can still be fixed, rather than silently signing
     * everything with "dev". */
    for (const bad of ['', 'short', 'fifteen-chars-x', null, 7, undefined]) {
        assert.throws(
            () => createSessions({ secret: bad }),
            (error) => error instanceof AuthError && error.status === 500,
            JSON.stringify(bad) ?? String(bad),
        );
    }
});

/* ------------------------------------------------- cookies */

test('a cookie header is parsed, and an unparseable one yields nothing', () => {
    assert.deepEqual([...parseCookies('a=1; b=2').entries()], [['a', '1'], ['b', '2']]);
    assert.equal(parseCookies('rf_session=abc%20def').get('rf_session'), 'abc def');

    /* Total on junk: the header is attacker-controlled. */
    for (const bad of ['', '   ', ';;;', '=novalue', 'noequals', null, undefined, 7, {}]) {
        assert.equal(parseCookies(bad).size === 0 || !parseCookies(bad).has('rf_session'), true,
            JSON.stringify(bad) ?? String(bad));
    }
});

test('the first cookie of a name wins', () => {
    /*
     * A path-scoped stale cookie shadowing the live one is how somebody gets
     * mysteriously signed out, and browsers send them in priority order.
     */
    assert.equal(parseCookies('rf_session=live; rf_session=stale').get('rf_session'), 'live');
});

test('a session cookie is HttpOnly, SameSite=Lax and scoped to the root', () => {
    /*
     * SameSite=Lax is the CSRF defence, not hygiene: it is what stops a
     * cross-site POST arriving with this cookie attached. Together with
     * public/app.js sending `content-type: application/json` -- not a
     * CORS-simple type, so a cross-origin page cannot forge one without a
     * preflight that will fail -- it is the whole of it, with no token
     * plumbing and no new dependency.
     */
    const header = serializeCookie(SESSION_COOKIE, 'token-value');
    assert.match(header, /^rf_session=token-value/);
    assert.match(header, /HttpOnly/);
    assert.match(header, /SameSite=Lax/);
    assert.match(header, /Path=\//);
    assert.match(header, new RegExp(`Max-Age=${SESSION_MAX_AGE_S}`));
    assert.ok(!/Secure/.test(header), 'off by default: the default bind is plain-HTTP loopback');

    assert.match(serializeCookie(SESSION_COOKIE, 'v', { secure: true }), /Secure/);
});

test('a cookie value that needs escaping is escaped', () => {
    /* A signed token is base64url and needs none, but a value that did and
     * was not would let somebody write a second attribute. */
    assert.match(serializeCookie('n', 'a; Domain=evil.test'), /^n=a%3B%20Domain%3Devil\.test;/);
});

/* ------------------------------------------------- the two modes */

test('with no provider configured every request is the local operator', () => {
    /*
     * Single-operator mode. A clean clone has no OAuth app, and `npm start`
     * has to keep working -- so the server says plainly that it has one user
     * rather than pretending to have none.
     */
    const auth = createAuth({});
    assert.equal(auth.configured, false);
    assert.equal(auth.viewer({ headers: {} }), LOCAL_OWNER);
    /* Even with somebody else's cookie attached: there is no signer to
     * believe it with. */
    assert.equal(auth.viewer({ headers: { cookie: 'rf_session=anything' } }), LOCAL_OWNER);
});

test('with a provider configured a request with no cookie is nobody', () => {
    const auth = createAuth({
        sessions: createSessions({ secret: SECRET }),
        provider: { name: 'test' },
    });
    assert.equal(auth.configured, true);
    assert.equal(auth.viewer({ headers: {} }), null);
    assert.equal(auth.viewer({ headers: { cookie: 'rf_session=forged' } }), null);
});

test('readAuth refuses to bind a network with no sign-in configured', () => {
    /*
     * THE refusal that makes single-operator mode defensible. Bound to
     * anything but loopback, "one user, whoever is at the keyboard" means
     * every stranger on the network arrives holding the operator's games and
     * daily allowance. server/index.js's own comment asked for this: "binding
     * 0.0.0.0 should be a decision somebody makes out loud rather than a
     * default they inherit".
     */
    for (const host of ['0.0.0.0', '::', '192.168.1.10', 'retroforge.example']) {
        assert.throws(
            () => readAuth({ env: {}, host }),
            (error) => error instanceof StartupError
                && /refusing to bind/.test(error.message)
                && /whoever is at the keyboard/.test(error.message),
            host,
        );
    }

    /* And loopback, by each of its three spellings, is allowed. */
    for (const host of ['127.0.0.1', 'localhost', '::1']) {
        assert.deepEqual(readAuth({ env: {}, host }), {}, host);
    }
});

test('readAuth refuses half a GitHub setup', () => {
    /* One without the other fails at the callback, a long way from the
     * cause. */
    assert.throws(
        () => readAuth({ env: { GITHUB_CLIENT_ID: 'id' }, host: '127.0.0.1' }),
        /must both be set, or neither/,
    );
    assert.throws(
        () => readAuth({ env: { GITHUB_CLIENT_SECRET: 's' }, host: '127.0.0.1' }),
        /must both be set, or neither/,
    );
});

test('readAuth requires a real SESSION_SECRET once a provider is configured', () => {
    const env = { GITHUB_CLIENT_ID: 'id', GITHUB_CLIENT_SECRET: 'secret' };
    for (const secret of [undefined, '', 'too-short', 'x'.repeat(31)]) {
        assert.throws(
            () => readAuth({ env: { ...env, SESSION_SECRET: secret }, host: '127.0.0.1' }),
            (error) => error instanceof StartupError
                && /SESSION_SECRET must be at least 32/.test(error.message)
                /* The message has to say how to make one, or it is a wall. */
                && /randomBytes/.test(error.message),
            JSON.stringify(secret),
        );
    }

    const auth = readAuth({
        env: { ...env, SESSION_SECRET: 'x'.repeat(32) },
        host: '127.0.0.1',
    });
    assert.equal(typeof auth.sessions.issue, 'function');
    assert.equal(auth.provider.name, 'github');
    assert.equal(auth.secure, false, 'plain HTTP on loopback: a Secure cookie is never stored');
});

test('secure cookies are on everywhere but loopback', () => {
    const env = {
        GITHUB_CLIENT_ID: 'id',
        GITHUB_CLIENT_SECRET: 'secret',
        SESSION_SECRET: 'x'.repeat(32),
    };
    assert.equal(readAuth({ env, host: '0.0.0.0' }).secure, true);
    assert.equal(readAuth({ env, host: '127.0.0.1' }).secure, false);
});

/* ------------------------------------------------- the github provider */

test('the github provider needs both halves of a credential', () => {
    assert.throws(() => githubProvider({ clientId: 'id' }), /client id and secret/);
    assert.throws(() => githubProvider({ clientSecret: 's' }), /client id and secret/);
});

test('the authorize url carries the state and asks for no scope', () => {
    /*
     * No scope on purpose: the default grant already returns the numeric id
     * of the authenticated user, which is the only thing wanted. Asking for
     * more would be asking for data not to use.
     */
    const url = new URL(githubProvider({ clientId: 'cid', clientSecret: 's' })
        .authorizeUrl({ state: 'st8', redirectUri: 'http://localhost:3000/auth/callback' }));

    assert.equal(url.origin + url.pathname, 'https://github.com/login/oauth/authorize');
    assert.equal(url.searchParams.get('client_id'), 'cid');
    assert.equal(url.searchParams.get('state'), 'st8');
    assert.equal(url.searchParams.get('redirect_uri'), 'http://localhost:3000/auth/callback');
    assert.equal(url.searchParams.get('scope'), '');
});

test('an exchange yields a provider-qualified numeric id, never a login', () => {
    /*
     * github:583231, not github:octocat. A login can be RENAMED, which would
     * orphan every game that user had -- a correctness bug in an ownership
     * system. The prompt never asks for an owner to be displayed, so
     * stability wins over readability.
     */
    const calls = [];
    const provider = githubProvider({
        clientId: 'cid',
        clientSecret: 'csecret',
        fetchImpl: async (url, options) => {
            calls.push({ url, options });
            if (url.includes('access_token')) {
                return { ok: true, json: async () => ({ access_token: 'gho_token' }) };
            }
            return { ok: true, json: async () => ({ id: 583231, login: 'octocat' }) };
        },
    });

    return provider.exchange({ code: 'the-code', redirectUri: 'http://x/auth/callback' })
        .then((owner) => {
            assert.equal(owner, 'github:583231');
            assert.ok(!owner.includes('octocat'), 'the login is not the identity');
            /* The secret goes in the body, never a query string. */
            assert.ok(!calls[0].url.includes('csecret'));
            assert.match(calls[0].options.body, /csecret/);
            assert.match(calls[1].options.headers.authorization, /^Bearer gho_token$/);
        });
});

test('github answering 200 with an error is still a failure', async () => {
    /*
     * The trap: a bad verification code comes back as HTTP 200 with
     * {error: "bad_verification_code"}, so the status is not the signal.
     */
    const provider = githubProvider({
        clientId: 'cid',
        clientSecret: 's',
        fetchImpl: async () => ({
            ok: true,
            json: async () => ({ error: 'bad_verification_code' }),
        }),
    });
    await assert.rejects(
        () => provider.exchange({ code: 'stale', redirectUri: 'http://x/auth/callback' }),
        /bad_verification_code/,
    );
});

test('a user with no numeric id is refused rather than owned by undefined', async () => {
    const provider = githubProvider({
        clientId: 'cid',
        clientSecret: 's',
        fetchImpl: async (url) => (url.includes('access_token')
            ? { ok: true, json: async () => ({ access_token: 't' }) }
            : { ok: true, json: async () => ({ login: 'octocat' }) }),
    });
    await assert.rejects(
        () => provider.exchange({ code: 'c', redirectUri: 'http://x/auth/callback' }),
        /no id/,
    );
});

test('a failed token or user call is reported, not swallowed', async () => {
    for (const failAt of ['access_token', 'user']) {
        const provider = githubProvider({
            clientId: 'cid',
            clientSecret: 's',
            fetchImpl: async (url) => {
                const isToken = url.includes('access_token');
                if ((failAt === 'access_token') === isToken) {
                    return { ok: false, status: 503, json: async () => ({}) };
                }
                return { ok: true, json: async () => ({ access_token: 't', id: 1 }) };
            },
        });
        await assert.rejects(
            () => provider.exchange({ code: 'c', redirectUri: 'http://x/auth/callback' }),
            /503/,
            failAt,
        );
    }
});

test('the state cookie name is not the session cookie name', () => {
    /* They have different lifetimes and one is cleared at the callback;
     * sharing a name would sign somebody out every time they signed in. */
    assert.notEqual(STATE_COOKIE, SESSION_COOKIE);
});

/* ------------------------------------------------- the oauth routes */

/*
 * Driven through a real app, because the state check spans three requests --
 * a cookie set at /auth/signin and read at /auth/callback -- and nothing
 * below the HTTP layer can be wrong about it in an interesting way.
 *
 * Skipped wholesale where express is absent, for the reason app.test.js gives:
 * CI runs `make test` with no install step.
 */
let expressAvailable = true;
try {
    await loadExpress();
} catch {
    expressAvailable = false;
}

async function serveAuth({ exchange = async () => ALICE, configured = true } = {}) {
    const repoRoot = mkdtempSync(join(tmpdir(), 'retroforge-authroutes-'));
    test.after(() => rmSync(repoRoot, { recursive: true, force: true }));
    for (const sub of ['games', 'dist', 'public']) {
        mkdirSync(join(repoRoot, sub), { recursive: true });
    }

    const app = await createApp({
        repoRoot,
        queue: { enqueue: () => ({ slug: 's', position: 0 }), job: () => null, activeJobs: () => [] },
        auth: configured
            ? {
                sessions: createSessions({ secret: SECRET }),
                provider: {
                    name: 'test',
                    authorizeUrl: ({ state, redirectUri }) =>
                        `https://example.test/authorize?state=${state}`
                        + `&redirect_uri=${encodeURIComponent(redirectUri)}`,
                    exchange,
                },
            }
            : {},
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;
    return {
        go: (path, init = {}) => fetch(`${base}${path}`, { redirect: 'manual', ...init }),
    };
}

/* Set-Cookie, as a map of name to value. */
function setCookies(res) {
    const out = new Map();
    for (const header of res.headers.getSetCookie()) {
        const [pair] = header.split(';');
        const eq = pair.indexOf('=');
        out.set(pair.slice(0, eq).trim(), decodeURIComponent(pair.slice(eq + 1)));
    }
    return out;
}

test('/api/me says who you are and whether signing in is even possible',
    { skip: !expressAvailable }, async () => {
        /* A page needs the second half: on a single-operator server there is
         * nothing to sign in to and the button would be a dead end.
         *
         * `via` and `scopes` joined the body in Prompt 36, so the CLI can
         * print back what a terminal is actually allowed to do. Still
         * deepEqual rather than a field-by-field check: this body is a
         * contract two clients read, and a field appearing in it by accident
         * is exactly what that catches.
         *
         * `buildsAvailable` joined in December 2026 (QUOVEL_BUILDS=off, for
         * Railway), so a page can grey out the forge before anybody types. */
        const configured = await serveAuth();
        assert.deepEqual(await (await configured.go('/api/me')).json(),
            {
                user: null, signInAvailable: true, via: 'session', scopes: [],
                buildsAvailable: true,
            });

        const solo = await serveAuth({ configured: false });
        assert.deepEqual(await (await solo.go('/api/me')).json(),
            {
                user: LOCAL_OWNER,
                signInAvailable: false,
                /* Not 'session': nothing was signed in, this server simply
                 * has one user. */
                via: 'local',
                /* Full authority. A scope narrows a token, not a person. */
                scopes: ['forge', 'build', 'publish'],
                buildsAvailable: true,
            });
    });

test('a sign-in redirects to the provider and plants a signed state cookie',
    { skip: !expressAvailable }, async () => {
        const http = await serveAuth();
        const res = await http.go('/auth/signin');

        assert.equal(res.status, 302);
        const location = new URL(res.headers.get('location'));
        assert.equal(location.origin, 'https://example.test');

        const state = location.searchParams.get('state');
        assert.ok(state && state.length >= 16, 'a state worth checking');

        const cookie = setCookies(res).get(STATE_COOKIE);
        assert.ok(cookie, 'and it is carried in its own cookie');
        /*
         * Signed, not stored: there is nowhere to keep a map of pending
         * sign-ins, and signing it is what makes it unforgeable.
         */
        assert.equal(createSessions({ secret: SECRET }).read(cookie), state);
    });

test('a callback with no state cookie is refused', { skip: !expressAvailable }, async () => {
    /* The round trip did not start here, or took longer than its ten
     * minutes. Either way it is not a sign-in to complete. */
    const http = await serveAuth();
    const res = await http.go('/auth/callback?code=c&state=whatever');
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /could not be verified/);
});

test('a callback whose state does not match the cookie is refused',
    { skip: !expressAvailable }, async () => {
        /* Somebody else started this round trip -- the CSRF case the state
         * parameter exists for. */
        const http = await serveAuth();
        const started = await http.go('/auth/signin');
        const cookie = setCookies(started).get(STATE_COOKIE);

        const res = await http.go('/auth/callback?code=c&state=not-the-one', {
            headers: { cookie: `${STATE_COOKIE}=${encodeURIComponent(cookie)}` },
        });
        assert.equal(res.status, 400);
        assert.match((await res.json()).error, /could not be verified/);
    });

test('a callback with no code is refused before the provider is called',
    { skip: !expressAvailable }, async () => {
        let called = false;
        const http = await serveAuth({ exchange: async () => { called = true; return ALICE; } });
        const res = await http.go('/auth/callback?state=s');
        assert.equal(res.status, 400);
        assert.match((await res.json()).error, /did not come back with a code/);
        assert.equal(called, false);
    });

test('a verified callback sets a session and clears the state cookie',
    { skip: !expressAvailable }, async () => {
        const http = await serveAuth();
        const started = await http.go('/auth/signin');
        const stateCookie = setCookies(started).get(STATE_COOKIE);
        const state = new URL(started.headers.get('location')).searchParams.get('state');

        const res = await http.go(`/auth/callback?code=the-code&state=${state}`, {
            headers: { cookie: `${STATE_COOKIE}=${encodeURIComponent(stateCookie)}` },
        });

        assert.equal(res.status, 302);
        assert.equal(res.headers.get('location'), '/');

        const cookies = setCookies(res);
        assert.equal(createSessions({ secret: SECRET }).read(cookies.get(SESSION_COOKIE)), ALICE);
        /*
         * And the state cookie is emptied. Leaving it set would let a replay
         * of the same callback URL verify a second time.
         */
        assert.equal(cookies.get(STATE_COOKIE), '');
    });

test('a provider that refuses the exchange is a 502, not a session',
    { skip: !expressAvailable }, async () => {
        const http = await serveAuth({
            exchange: async () => { throw new Error('github said no'); },
        });
        const started = await http.go('/auth/signin');
        const stateCookie = setCookies(started).get(STATE_COOKIE);
        const state = new URL(started.headers.get('location')).searchParams.get('state');

        const res = await http.go(`/auth/callback?code=c&state=${state}`, {
            headers: { cookie: `${STATE_COOKIE}=${encodeURIComponent(stateCookie)}` },
        });
        assert.equal(res.status, 502);
        assert.match((await res.json()).error, /github said no/);
        assert.equal(setCookies(res).get(SESSION_COOKIE), undefined, 'and no cookie is set');
    });

test('signing out empties the cookie', { skip: !expressAvailable }, async () => {
    const http = await serveAuth();
    const res = await http.go('/auth/signout', { method: 'POST' });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { user: null });
    assert.equal(setCookies(res).get(SESSION_COOKIE), '');
});

test('a server with no provider explains rather than 404s the sign-in routes',
    { skip: !expressAvailable }, async () => {
        /* "There is no sign-in here" is a different thing to be told than
         * "that URL is wrong", and the first tells an operator what to set. */
        const http = await serveAuth({ configured: false });
        for (const [method, path] of [
            ['GET', '/auth/signin'], ['GET', '/auth/callback'], ['POST', '/auth/signout'],
        ]) {
            const res = await http.go(path, { method });
            assert.equal(res.status, 501, path);
            assert.match((await res.json()).error, /GITHUB_CLIENT_ID/, path);
        }
    });
