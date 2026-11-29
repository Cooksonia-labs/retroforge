/*
 * server/bearer.js and createAuth's identity resolution.
 *
 * THE LOAD-BEARING TESTS HERE RUN IN UNCONFIGURED MODE, and that is the
 * point of the file. With no identity provider, auth.js answers LOCAL_OWNER
 * for every request -- so a bearer token that fell through to the cookie
 * path would be accepted as the operator, and Prompt 36's done-when ("a
 * revoked token cleanly fails with a named error") would pass for the wrong
 * reason on exactly the single-operator machine that done-when describes.
 *
 * Configured mode is tested too, but it is the EASY case: there, a bad token
 * yields no session either, so a fall-through and a refusal look the same
 * from outside. A test written only against configured mode would be green
 * against the bug.
 *
 * Every refusal is paired with a negative control -- the same request with
 * no Authorization header at all -- so none of these can be green because
 * everything is being refused.
 *
 * No express: createAuth takes a plain `req`-shaped object, which is all
 * `principal` reads. The routes over the top are in app.test.js's half,
 * which skips with no node_modules; these do not.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    LOCAL_OWNER,
    SESSION_COOKIE,
    createAuth,
    createSessions,
} from '../../server/auth.js';
import { SCOPE_REQUIRED, bearerValue, refusalText, tokenPrincipal } from '../../server/bearer.js';
import { PAT_CODES, PAT_PREFIX, createPatStore } from '../../server/pat.js';
import { API_CODES } from '../../server/codes.js';

const ALICE = 'test:alice';
const SECRET = 'a-test-session-secret-at-least-32-chars';

const stubProvider = {
    name: 'test',
    authorizeUrl: () => 'https://example.test/authorize',
    exchange: async () => ALICE,
};

function tokenStore() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-bearer-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return createPatStore({ dir: join(dir, 'tokens') });
}

/** A request, as much of one as `principal` ever reads. */
const req = (headers = {}) => ({ headers });
const withToken = (token) => req({ authorization: `Bearer ${token}` });

/** A recorder with just enough of an express response on it. */
function capture() {
    const sent = { status: null, body: null };
    const res = {
        status(code) { sent.status = code; return res; },
        json(body) { sent.body = body; return res; },
    };
    return { res, sent };
}

/* ----------------------------------------------------------- bearerValue() */

test('an absent, empty or whitespace Authorization header is NO ATTEMPT', () => {
    /* A proxy adding a blank header is not a claim about identity. */
    for (const header of [undefined, null, '', '   ', '\t', 42, {}]) {
        assert.equal(bearerValue(header), null, JSON.stringify(header));
    }
});

test('a Bearer value is read whatever the case and spacing', () => {
    assert.equal(bearerValue('Bearer abc'), 'abc');
    assert.equal(bearerValue('bearer abc'), 'abc');
    assert.equal(bearerValue('BEARER abc'), 'abc');
    assert.equal(bearerValue('Bearer    abc  '), 'abc');
    assert.equal(bearerValue('\tBearer\tabc\t'), 'abc');
    /* Repeated header: express hands over an array. The first wins, matching
     * parseCookies' rule for the same situation. */
    assert.equal(bearerValue(['Bearer first', 'Bearer second']), 'first');
});

test('an UNRECOGNISED scheme is an attempt, not a shrug', () => {
    /*
     * The empty string rather than null: somebody sending Basic credentials
     * believes they authenticated, and falling back to the cookie would let
     * that belief be wrong in silence. pat.js answers `token_malformed`.
     */
    assert.equal(bearerValue('Basic dXNlcjpwYXNz'), '');
    assert.equal(bearerValue('Token abc'), '');
    assert.equal(bearerValue('Bearer'), '');
    assert.equal(bearerValue('Bearerabc'), '');
});

/* ----------------------------------------------------------- refusalText() */

test('every code pat.js can produce has a sentence naming what to do', () => {
    for (const code of Object.values(PAT_CODES)) {
        const text = refusalText(code);
        assert.ok(text.length > 20, code);
        assert.doesNotMatch(text, new RegExp(code),
            `${code}: the sentence should read as English, not echo the code`);
    }
    /* A code this has never heard of means this function went stale against
     * PAT_CODES, and saying so beats inventing advice. */
    assert.match(refusalText('token_from_the_future'), /token_from_the_future/);
});

/* --------------------------------------------------------- tokenPrincipal() */

test('no header means no answer, so the caller goes on to read the cookie', () => {
    assert.equal(tokenPrincipal({ header: undefined, tokens: tokenStore() }), null);
});

test('a server with no token store REFUSES a bearer token rather than ignoring it', () => {
    const answer = tokenPrincipal({ header: 'Bearer rf_pat_x', tokens: null });
    assert.equal(answer.owner, null);
    assert.equal(answer.via, 'token');
    assert.match(answer.refusal.message, /issues no access tokens/);
});

/* ------------------------------------------------- precedence, in MODE TWO */

test('MODE 2: a revoked token is REFUSED, not accepted as the local operator', () => {
    const tokens = tokenStore();
    const { token } = tokens.mint(ALICE, { scopes: ['forge'] });
    /* No sessions, no provider -- the single-operator server. */
    const authn = createAuth({ tokens });
    assert.equal(authn.configured, false);

    /* Before: the token is who it says it is, NOT the local operator. */
    assert.equal(authn.viewer(withToken(token)), ALICE);

    tokens.revoke(token);

    const after = authn.principal(withToken(token));
    assert.equal(after.owner, null,
        'a revoked token must not resolve to anybody, least of all LOCAL_OWNER');
    assert.notEqual(after.owner, LOCAL_OWNER);
    assert.equal(after.refusal.code, PAT_CODES.REVOKED);

    /*
     * THE NEGATIVE CONTROL. Without it this test would pass against a server
     * that had simply stopped authenticating anyone, which is not the claim.
     */
    assert.equal(authn.viewer(req()), LOCAL_OWNER,
        'with no header at all, mode 2 still answers with its one user');
});

test('MODE 2: every flavour of bad token is refused, and each says which', () => {
    const tokens = tokenStore();
    const authn = createAuth({ tokens });

    const revoked = tokens.mint(ALICE, { scopes: ['forge'] });
    tokens.revoke(revoked.token);

    /* `Basic ...` goes in whole: bearerValue() turns an unrecognised scheme
     * into the empty string, which is malformed rather than ignored. */
    const cases = [
        ['Bearer nonsense', PAT_CODES.MALFORMED],
        ['Basic dXNlcjpwYXNz', PAT_CODES.MALFORMED],
        [`Bearer ${PAT_PREFIX}${'A'.repeat(43)}`, PAT_CODES.UNKNOWN],
        [`Bearer ${revoked.token}`, PAT_CODES.REVOKED],
    ];
    for (const [header, code] of cases) {
        const answer = authn.principal(req({ authorization: header }));
        assert.equal(answer.owner, null, header);
        assert.equal(answer.refusal.code, code, header);
    }

    assert.equal(authn.viewer(req()), LOCAL_OWNER, 'the control, again');
});

test('MODE 2: an EXPIRED token is refused, and it is the clock that decides', () => {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-bearer-exp-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));

    let when = new Date('2026-11-08T09:00:00.000Z');
    const tokens = createPatStore({ dir: join(dir, 'tokens'), now: () => when });
    const authn = createAuth({ tokens });
    const { token } = tokens.mint(ALICE, { scopes: ['forge'], ttlS: 60 });

    assert.equal(authn.viewer(withToken(token)), ALICE, 'good while it lasts');

    when = new Date(when.getTime() + 61_000);

    const answer = authn.principal(withToken(token));
    assert.equal(answer.owner, null);
    assert.equal(answer.refusal.code, PAT_CODES.EXPIRED);
    assert.equal(authn.viewer(req()), LOCAL_OWNER, 'the control');
});

test('MODE 2: a GOOD token is its own owner, not the local operator', () => {
    const tokens = tokenStore();
    const { token } = tokens.mint('github:583231', { scopes: ['forge', 'publish'] });
    const authn = createAuth({ tokens });

    const who = authn.principal(withToken(token));
    assert.equal(who.owner, 'github:583231');
    assert.equal(who.via, 'token');
    assert.deepEqual(who.scopes, ['forge', 'publish']);
    assert.notEqual(who.owner, LOCAL_OWNER,
        'otherwise a token would silently inherit the operator identity');
});

/* ------------------------------------------- precedence, in CONFIGURED mode */

test('a bearer token BEATS a session cookie on the same request', () => {
    const tokens = tokenStore();
    const sessions = createSessions({ secret: SECRET });
    const authn = createAuth({ sessions, provider: stubProvider, tokens });
    const { token } = tokens.mint('github:1', { scopes: ['forge'] });

    const both = {
        headers: {
            authorization: `Bearer ${token}`,
            cookie: `${SESSION_COOKIE}=${encodeURIComponent(sessions.issue(ALICE))}`,
        },
    };

    assert.equal(authn.principal(both).owner, 'github:1');
    assert.equal(authn.principal(both).via, 'token');
    /* And the control: the same cookie on its own is still Alice, so the
     * cookie path has not simply been broken. */
    assert.equal(authn.viewer({ headers: { cookie: both.headers.cookie } }), ALICE);
});

test('a BAD bearer token does not fall through to a perfectly good cookie', () => {
    const tokens = tokenStore();
    const sessions = createSessions({ secret: SECRET });
    const authn = createAuth({ sessions, provider: stubProvider, tokens });
    const cookie = `${SESSION_COOKIE}=${encodeURIComponent(sessions.issue(ALICE))}`;
    const { token } = tokens.mint('github:1', { scopes: ['forge'] });
    tokens.revoke(token);

    const answer = authn.principal({
        headers: { authorization: `Bearer ${token}`, cookie },
    });
    assert.equal(answer.owner, null);
    assert.equal(answer.refusal.code, PAT_CODES.REVOKED);
    assert.equal(authn.viewer({ headers: { cookie } }), ALICE, 'the control');
});

/* ------------------------------------------------------------ requireUser */

test('a failed token gets its code, not "sign in" -- they are different problems', () => {
    const tokens = tokenStore();
    const authn = createAuth({ tokens });
    const { token } = tokens.mint(ALICE, { scopes: ['forge'] });
    tokens.revoke(token);

    const { res, sent } = capture();
    assert.equal(authn.requireUser(withToken(token), res), null);
    assert.equal(sent.status, 401);
    assert.equal(sent.body.code, PAT_CODES.REVOKED);
    assert.match(sent.body.error, /revoked/);
    assert.equal(Object.hasOwn(sent.body, 'signIn'), false,
        'pointing a terminal at a browser sign-in describes the wrong problem');
});

test('a signed-out browser still gets "sign in", with the link', () => {
    const sessions = createSessions({ secret: SECRET });
    const authn = createAuth({ sessions, provider: stubProvider, tokens: tokenStore() });

    const { res, sent } = capture();
    assert.equal(authn.requireUser(req(), res), null);
    assert.equal(sent.status, 401);
    assert.equal(sent.body.signIn, '/auth/signin');
    /*
     * Prompt 37 gave this refusal a code too, because /api/v1 promises one on
     * every failure -- but the PAIRING with the test above is still the point.
     * A token refusal says `token_revoked` and offers no sign-in link; this
     * one says `sign_in_required` and offers the link. What must never happen
     * is this answering with a PAT code, which would send somebody to
     * `forge login` to fix a browser session they never had.
     */
    assert.equal(sent.body.code, API_CODES.SIGN_IN_REQUIRED);
    assert.equal(Object.values(PAT_CODES).includes(sent.body.code), false,
        'a missing session is not a credential `forge login` can replace');
});

test('a scope a token was not granted is a 403 naming the scope', () => {
    const tokens = tokenStore();
    const authn = createAuth({ tokens });
    const { token } = tokens.mint(ALICE, { scopes: ['forge'] });

    /* Granted: no refusal, and the owner comes back. */
    const ok = capture();
    assert.equal(authn.requireUser(withToken(token), ok.res, { scope: 'forge' }), ALICE);
    assert.equal(ok.sent.status, null, 'nothing should have been sent');

    /* Not granted. */
    const no = capture();
    assert.equal(authn.requireUser(withToken(token), no.res, { scope: 'publish' }), null);
    assert.equal(no.sent.status, 403);
    assert.equal(no.sent.body.code, SCOPE_REQUIRED);
    assert.equal(no.sent.body.scope, 'publish');
    assert.match(no.sent.body.error, /"publish"/);
});

test('a scope check is a no-op for a session and for the single operator', () => {
    const tokens = tokenStore();
    const sessions = createSessions({ secret: SECRET });

    /* Mode 2: the operator holds every scope, because a scope narrows a
     * token and there is no token here. */
    const solo = createAuth({ tokens });
    for (const scope of ['forge', 'build', 'publish']) {
        const { res, sent } = capture();
        assert.equal(solo.requireUser(req(), res, { scope }), LOCAL_OWNER, scope);
        assert.equal(sent.status, null, scope);
    }

    /* And a signed-in browser. */
    const authn = createAuth({ sessions, provider: stubProvider, tokens });
    const cookie = `${SESSION_COOKIE}=${encodeURIComponent(sessions.issue(ALICE))}`;
    for (const scope of ['forge', 'build', 'publish']) {
        const { res, sent } = capture();
        assert.equal(authn.requireUser({ headers: { cookie } }, res, { scope }),
            ALICE, scope);
        assert.equal(sent.status, null, scope);
    }
});

test('requireUser with no scope asked for is unchanged for every caller before this prompt', () => {
    const tokens = tokenStore();
    const authn = createAuth({ tokens });
    /* A token with ONE scope must still satisfy a route that asks for none,
     * or every pre-Prompt-36 route would start refusing CLI callers. */
    const { token } = tokens.mint(ALICE, { scopes: ['publish'] });
    const { res, sent } = capture();
    assert.equal(authn.requireUser(withToken(token), res), ALICE);
    assert.equal(sent.status, null);
});

/* ----------------------------------------------------------------- /admin */

test('a token NEVER counts as an admin, whatever it was granted', () => {
    const tokens = tokenStore();
    const authn = createAuth({ tokens, admins: [ALICE] });
    const { token } = tokens.mint(ALICE, { scopes: ['forge', 'build', 'publish'] });

    assert.equal(authn.isAdmin(withToken(token)), false,
        'no scope grants the instance spend page, so no token may reach it');

    /*
     * THE CONTROL, and it is the whole value of the test: the same owner id
     * IS an admin through a session, so this is not green because the
     * allowlist stopped working.
     */
    const sessions = createSessions({ secret: SECRET });
    const configured = createAuth({
        sessions, provider: stubProvider, tokens, admins: [ALICE],
    });
    const cookie = `${SESSION_COOKIE}=${encodeURIComponent(sessions.issue(ALICE))}`;
    assert.equal(configured.isAdmin({ headers: { cookie } }), true);
});

test('requireAdmin answers a token with the same 404 a stranger gets', () => {
    const tokens = tokenStore();
    const authn = createAuth({ tokens, admins: [ALICE] });
    const { token } = tokens.mint(ALICE, { scopes: ['forge'] });

    const { res, sent } = capture();
    const request = { ...withToken(token), method: 'GET', path: '/api/admin/spend' };
    assert.equal(authn.requireAdmin(request, res), null);
    assert.equal(sent.status, 404, 'a 403 would confirm the page is worth attacking');
});
