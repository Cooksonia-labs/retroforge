/*
 * auth.js -- who is asking.
 *
 * NO SESSION STORE, NO DATABASE, NO DEPENDENCY. A session is a cookie holding
 * a user id and an HMAC-SHA256 signature over it, verified with node:crypto --
 * already imported by forge/prepare.js and forge/scaffold.js, so this adds
 * nothing to package.json. Prompt 21's "the games/ folder IS the database --
 * no DB" would be contradicted by a session table, and express 5 ships no
 * cookie parser, so the ~20 lines below replace the `cookie-parser` and
 * `express-session` the obvious implementation would have pulled in.
 *
 * THE PROVIDER IS INJECTED AND THERE IS NO ENV VAR THAT SELECTS A STUB.
 * server/index.js constructs the real GitHub provider or none at all; a test
 * passes a fake in through createApp({auth}). This is deliberate: a dev-bypass
 * switchable by environment is how an auth hole ships to production, and there
 * is no configuration here capable of turning the checks off.
 *
 * TWO MODES, AND THE SECOND ONE IS WHY THIS FILE IS SHAPED LIKE THIS.
 *
 *   1. A provider is configured. Strangers sign in with GitHub; `owner` is
 *      "github:<numeric id>" and every quota and visibility rule applies per
 *      account.
 *
 *   2. No provider is configured -- a clean clone, which is how smoke.sh and
 *      anybody trying the repo for the first time runs. The server then has
 *      exactly ONE user, the operator at the keyboard, and says so: every
 *      request is LOCAL_OWNER. Forging keeps working, quotas still apply, and
 *      nothing about a fresh checkout breaks.
 *
 * What makes mode 2 safe is the one refusal in server/index.js: with no
 * provider configured the server will not bind anything but loopback. Mode 2
 * on 0.0.0.0 would hand every stranger on the network the operator's
 * identity, so it is refused by name rather than documented as a footgun.
 * index.js's own comment already asked for this -- "binding 0.0.0.0 should be
 * a decision somebody makes out loud rather than a default they inherit" --
 * and this is the decision it was waiting for.
 *
 * ------------------------------------------------------------------------
 * PROMPT 36: A THIRD WAY IN.
 *
 * The CLI has no browser, so it sends `Authorization: Bearer rf_pat_...` --
 * a personal access token from server/pat.js. Identity now resolves in
 * `principal()` and `viewer()` is a thin reading of it, so the twenty-odd
 * call sites that existed before this prompt are untouched.
 *
 * **A present Authorization header is AUTHORITATIVE**, and the whole
 * argument for that -- including why the test must run in mode 2 -- is in
 * server/bearer.js's header, next to the code it governs.
 *
 * A SESSION HOLDS EVERY SCOPE; A TOKEN HOLDS WHAT IT WAS GRANTED. Scopes
 * exist to NARROW a credential living in a file on somebody's laptop, not to
 * describe a person. So a cookie -- and the single operator in mode 2 --
 * carries PAT_SCOPES in full, and `requireUser(req, res, {scope})` is a
 * no-op for them and a real check for a token.
 *
 * AND /admin IS SESSION-ONLY. No scope grants it: the three in PAT_SCOPES
 * are forge, build and publish, and an instance's spend page is none of
 * them. A token that could reach it would be a privilege nobody asked for
 * and nobody could see they had granted.
 */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import { PAT_SCOPES, hasScope } from './pat.js';
import { SCOPE_REQUIRED, tokenPrincipal } from './bearer.js';
import { API_CODES, fail } from './codes.js';

export class AuthError extends Error {
    constructor(message, { status = 401 } = {}) {
        super(message);
        this.status = status;
    }
}

/** The single user of a server with no identity provider. See mode 2 above. */
export const LOCAL_OWNER = 'local:operator';

export const SESSION_COOKIE = 'rf_session';
export const STATE_COOKIE = 'rf_oauth_state';

/* Thirty days. Long enough that signing in is not a chore, short enough that
 * a stolen cookie is not a permanent grant -- and it is the only expiry there
 * is, because a stateless session cannot be revoked server-side. */
export const SESSION_MAX_AGE_S = 30 * 24 * 60 * 60;

/* The OAuth round trip is seconds; anything longer is a stale tab. */
const STATE_MAX_AGE_S = 10 * 60;

const b64url = (buf) => Buffer.from(buf).toString('base64url');

/*
 * Constant-time compare that cannot throw on a length mismatch.
 *
 * timingSafeEqual REQUIRES equal lengths and throws otherwise, so the obvious
 * call is a crash on any malformed cookie. Comparing the HMACs of the two
 * values instead gives fixed-length inputs whatever arrives, which is both
 * safe to compare and safe to receive.
 */
function sameSecret(a, b) {
    const key = 'retroforge-compare';
    const ha = createHmac('sha256', key).update(String(a)).digest();
    const hb = createHmac('sha256', key).update(String(b)).digest();
    return timingSafeEqual(ha, hb);
}

/**
 * Parses a Cookie header.
 *
 * Deliberately small and total: a header this cannot understand yields no
 * cookies rather than an error, because the header is attacker-controlled and
 * a 500 on a malformed cookie would be a denial of service with extra steps.
 */
export function parseCookies(header) {
    const out = new Map();
    if (typeof header !== 'string' || header === '') {
        return out;
    }
    for (const part of header.split(';')) {
        const eq = part.indexOf('=');
        if (eq < 1) {
            continue;
        }
        const name = part.slice(0, eq).trim();
        const value = part.slice(eq + 1).trim();
        /* First wins: a second cookie of the same name is how a path-scoped
         * stale cookie shadows the real one, and taking the first matches what
         * browsers send in priority order. */
        if (name !== '' && !out.has(name)) {
            out.set(name, decodeURIComponent(value));
        }
    }
    return out;
}

/**
 * Builds a Set-Cookie value.
 *
 * SameSite=Lax is load-bearing and not a default inherited from anywhere: it
 * is what stops a cross-site POST from arriving with this cookie attached.
 * Together with the fact that public/app.js sends `content-type:
 * application/json` -- not a CORS-simple type, so a cross-origin page cannot
 * forge one of these requests without a preflight that will fail -- it is the
 * whole CSRF defence, and it needs no token plumbing.
 *
 * Secure is conditional because the server's default bind is loopback over
 * plain HTTP, where a Secure cookie would simply never be stored.
 */
export function serializeCookie(name, value, {
    maxAge = SESSION_MAX_AGE_S,
    secure = false,
    path = '/',
} = {}) {
    const parts = [
        `${name}=${encodeURIComponent(value)}`,
        `Path=${path}`,
        'HttpOnly',
        'SameSite=Lax',
        `Max-Age=${maxAge}`,
    ];
    if (secure) {
        parts.push('Secure');
    }
    return parts.join('; ');
}

/**
 * Signed, stateless tokens: `<payload>.<signature>`.
 *
 * The payload is base64url JSON, so it is readable by anyone holding the
 * cookie. That is fine -- it contains a user id the holder already is -- and
 * it is why there is nothing secret in it.
 */
export function createSessions({ secret, now = () => new Date(), epochs = null }) {
    if (typeof secret !== 'string' || secret.length < 16) {
        throw new AuthError(
            'a session secret of at least 16 characters is required',
            { status: 500 },
        );
    }

    /* Only an ACCOUNT's sessions carry an epoch -- "github:583231". The
     * sign-in state token (a random string) and a play ticket ("play:slug")
     * do not: they are short-lived, and a damaged epoch file must never stop
     * somebody signing in to fix it. */
    const tracked = (sub) => Boolean(epochs) && typeof sub === 'string'
        && sub.includes(':') && !sub.startsWith('play:');

    const sign = (payloadB64) => b64url(
        createHmac('sha256', secret).update(payloadB64).digest(),
    );

    function issue(subject, { maxAgeS = SESSION_MAX_AGE_S } = {}) {
        const payload = b64url(JSON.stringify({
            sub: subject,
            iat: Math.floor(now().getTime() / 1000),
            exp: Math.floor(now().getTime() / 1000) + maxAgeS,
            /* Prompt 55: the subject's session epoch when this was issued.
             * "Sign out everywhere" bumps it, and every older token stops
             * reading -- the one way to revoke a stateless session. */
            ...(tracked(subject) ? { ep: epochs.get(subject) } : {}),
        }));
        return `${payload}.${sign(payload)}`;
    }

    /** The subject this token attests to, or null for anything we cannot trust. */
    function read(token) {
        if (typeof token !== 'string') {
            return null;
        }
        const dot = token.lastIndexOf('.');
        if (dot < 1) {
            return null;
        }
        const payloadB64 = token.slice(0, dot);
        if (!sameSecret(sign(payloadB64), token.slice(dot + 1))) {
            return null;
        }
        let payload;
        try {
            payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
        } catch {
            /* Signed by us and still unparseable should be impossible; treated
             * as no session rather than as a 500, because the alternative is
             * trusting a payload we could not read. */
            return null;
        }
        if (typeof payload?.sub !== 'string' || payload.sub === '') {
            return null;
        }
        if (!Number.isFinite(payload.exp)
            || payload.exp * 1000 <= now().getTime()) {
            return null;
        }
        if (tracked(payload.sub) && (payload.ep ?? 0) !== epochs.get(payload.sub)) {
            return null;
        }
        return payload.sub;
    }

    /** Every session this subject holds, on every device, stops working. */
    function revokeAll(subject) {
        if (!epochs) {
            throw new AuthError('this server cannot revoke sessions: no epoch store', { status: 501 });
        }
        epochs.bump(subject);
    }

    return { issue, read, revokeAll, canRevoke: Boolean(epochs) };
}

/**
 * The GitHub OAuth web flow, as three HTTP calls.
 *
 * `owner` is "github:<id>", the NUMERIC id, never the login. A login can be
 * renamed, and an owner field that changed underneath a game would orphan
 * every game that user had -- a correctness bug in an ownership system. The
 * prompt never asks for an owner to be displayed, so stability wins over
 * readability here.
 *
 * `fetchImpl` is injectable so the exchange can be tested without the network.
 */
export function githubProvider({
    clientId,
    clientSecret,
    fetchImpl = globalThis.fetch,
}) {
    if (!clientId || !clientSecret) {
        throw new AuthError('github provider needs a client id and secret', { status: 500 });
    }

    return {
        name: 'github',

        authorizeUrl({ state, redirectUri }) {
            const query = new URLSearchParams({
                client_id: clientId,
                redirect_uri: redirectUri,
                state,
                /* No scope. The default grant already returns the numeric id
                 * of the authenticated user, which is the only thing wanted;
                 * asking for more would be asking for data to not use. */
                scope: '',
                allow_signup: 'true',
            });
            return `https://github.com/login/oauth/authorize?${query}`;
        },

        async exchange({ code, redirectUri }) {
            const tokenResponse = await fetchImpl('https://github.com/login/oauth/access_token', {
                method: 'POST',
                headers: { accept: 'application/json', 'content-type': 'application/json' },
                body: JSON.stringify({
                    client_id: clientId,
                    client_secret: clientSecret,
                    code,
                    redirect_uri: redirectUri,
                }),
            });
            if (!tokenResponse.ok) {
                throw new AuthError(`github refused the code exchange (${tokenResponse.status})`);
            }
            const token = await tokenResponse.json();
            if (!token?.access_token) {
                /* GitHub answers 200 with {error: "bad_verification_code"}, so
                 * the status is not the signal here. */
                throw new AuthError(
                    `github refused the code exchange: ${token?.error ?? 'no access token'}`,
                );
            }

            const userResponse = await fetchImpl('https://api.github.com/user', {
                headers: {
                    accept: 'application/vnd.github+json',
                    authorization: `Bearer ${token.access_token}`,
                    'user-agent': 'retroforge',
                },
            });
            if (!userResponse.ok) {
                throw new AuthError(`github would not say who signed in (${userResponse.status})`);
            }
            const user = await userResponse.json();
            if (!Number.isFinite(user?.id)) {
                throw new AuthError('github returned a user with no id');
            }
            return `github:${user.id}`;
        },
    };
}

/**
 * The auth half of the request pipeline, and the routes that drive it.
 *
 * Returned as a registrar rather than wired into app.js directly, the way
 * createStreamHandler is: app.js is at the repo's 500-line limit and mounting
 * four routes from one call keeps it there.
 *
 * @param {{sessions?: object, provider?: object, secure?: boolean}} auth
 */
export function createAuth({
    sessions = null, provider = null, secure = false, admins = [LOCAL_OWNER], publicOrigin = null,
    /*
     * The personal-token store, or null for a server that issues none.
     *
     * INJECTED, never selected by an environment variable, for the reason
     * the provider is: a credential path switchable by configuration is how
     * an auth hole ships to production. index.js builds the real one.
     */
    tokens = null,
    /* Whether this server can build games at all; see createApp. Reported
     * by GET /api/me so a page can say so before anybody types a prompt. */
    buildsAvailable = true,
} = {}) {
    const configured = Boolean(sessions && provider);
    /*
     * WHO MAY SEE THE WHOLE INSTANCE, as distinct from who owns a game.
     *
     * Prompt 28's /admin page is "owner-only" in the sense of the person who
     * RUNS this, and nothing in the repo expressed that before: every
     * authority check was `owner === viewer` over one game. LOCAL_OWNER looks
     * like it would serve and does not -- it is a per-request viewer identity
     * in unconfigured mode, and with a provider configured viewer() never
     * returns it, so on a deployed server nobody is ever 'local:operator'.
     *
     * Hence an explicit allowlist, from the environment. The default is
     * [LOCAL_OWNER], which makes a single-operator server work with no
     * configuration and FAILS CLOSED on a deployed one: with GitHub
     * configured the default matches nobody, so /admin is reachable by no one
     * until somebody sets RETROFORGE_ADMINS. The failure mode of forgetting
     * is "I cannot see my own spend page", never "strangers can".
     */
    const adminIds = new Set(admins.filter((id) => typeof id === 'string' && id !== ''));

    /**
     * Who is making this request, by what means, and what they may do.
     *
     * Always returns an object, never null -- `owner: null` is "nobody", and
     * `refusal` is set when there was an authentication ATTEMPT that failed,
     * which is a different thing from not having tried. A route needs both:
     * "sign in" is the right answer to the second and a misleading one to
     * the first.
     *
     * @param {object} req
     * @returns {{owner: string|null, via: 'token'|'session'|'local',
     *            scopes: string[], tokenId: string|null,
     *            refusal: {code: string, message: string}|null}}
     */
    function principal(req) {
        /* A present Authorization header decides this request. No
         * fall-through to the cookie and none to LOCAL_OWNER -- the argument
         * is in bearer.js's header. */
        const byToken = tokenPrincipal({
            header: req.headers?.authorization, tokens,
        });
        if (byToken !== null) {
            return byToken;
        }

        /* Mode 2: one user, the operator at the keyboard, on loopback only. */
        if (!configured) {
            return {
                owner: LOCAL_OWNER, via: 'local', scopes: [...PAT_SCOPES],
                tokenId: null, refusal: null,
            };
        }

        const cookies = parseCookies(req.headers?.cookie);
        const who = sessions.read(cookies.get(SESSION_COOKIE)) ?? null;
        return {
            owner: who,
            via: 'session',
            /* A browser session is the full-authority identity; scopes exist
             * to narrow a token, not to describe a person. */
            scopes: who ? [...PAT_SCOPES] : [],
            tokenId: null,
            refusal: null,
        };
    }

    /**
     * The owner id for this request, or null.
     *
     * Unchanged in shape and in every existing caller's reading of it: a
     * string or null. A failed bearer attempt is null here, and the route
     * that needs to SAY why calls requireUser instead.
     */
    function viewer(req) {
        return principal(req).owner;
    }

    /**
     * The viewer, or an explanation of why there is not one.
     *
     * Returns null having already answered, so a route reads:
     *     const who = requireUser(req, res);
     *     if (!who) { return; }
     *
     * `scope` is checked only for a token -- see the header. Pass the one
     * this route needs and a session is unaffected.
     */
    function requireUser(req, res, { scope = null } = {}) {
        const who = principal(req);

        /*
         * A FAILED TOKEN IS NOT "SIGN IN", and the distinction is the whole
         * point of carrying a code. Somebody whose token was revoked needs
         * to run `forge login` again; telling them to open a browser and
         * sign in describes a different problem.
         */
        if (who.refusal) {
            fail(res, 401, who.refusal.message, { code: who.refusal.code });
            return null;
        }
        if (!who.owner) {
            fail(res, 401, 'Sign in to forge a game. Everything you make starts private.', {
                signIn: '/auth/signin',
                code: API_CODES.SIGN_IN_REQUIRED,
            });
            return null;
        }
        if (scope !== null && !hasScope(who.scopes, scope)) {
            fail(res, 403, `that token does not carry the "${scope}" scope, so it cannot `
                + 'do this. Run `forge login` again and grant it.', {
                code: SCOPE_REQUIRED,
                scope,
            });
            return null;
        }
        return who.owner;
    }

    function register(app) {
        /* Always present, so a page can ask who it is talking to without
         * having to know whether a provider was configured. */
        app.get('/api/me', (req, res) => {
            const who = principal(req);
            /*
             * A FAILED BEARER ATTEMPT IS ANSWERED HERE TOO, and that is what
             * makes this route the one `forge login` checks a fresh token
             * against. A credential is verified by USING it: login mints a
             * token, calls this, and only writes ~/.forge/config.json if the
             * server agrees about who it belongs to. Reporting `user: null`
             * for a revoked token would make this route the one place the
             * refusal went quiet.
             */
            if (who.refusal) {
                fail(res, 401, who.refusal.message, { code: who.refusal.code });
                return;
            }
            res.json({
                user: who.owner,
                /* The page needs to know whether to offer a sign-in button at
                 * all; on a single-operator server there is nothing to sign
                 * in to and the button would be a dead end. */
                signInAvailable: configured,
                /* Prompt 36: the CLI prints these back, so somebody can see
                 * what their terminal is actually allowed to do. `via` says
                 * which credential answered -- a cookie in a browser, a token
                 * from the CLI, or the single operator of an unconfigured
                 * server. */
                via: who.via,
                scopes: who.scopes,
                buildsAvailable,
            });
        });

        if (!configured) {
            /* Named refusals rather than 404s: "there is no sign-in here" is a
             * different thing to be told than "that URL is wrong", and the
             * first one tells an operator what to configure. */
            const explain = (req, res) => fail(res, 501,
                'This server has no sign-in configured, so it has exactly one '
                + 'user: whoever is at the keyboard. Set GITHUB_CLIENT_ID, '
                + 'GITHUB_CLIENT_SECRET and SESSION_SECRET to open it to accounts.',
                { code: API_CODES.NOT_CONFIGURED });
            app.get('/auth/signin', explain);
            app.get('/auth/callback', explain);
            app.post('/auth/signout', explain);
            app.post('/auth/signout-everywhere', explain);
            return;
        }

        /* Prompt 55: from the configured public origin when there is one,
         * never from a Host header a client chose. */
        const redirectUriFor = (req) => `${publicOrigin ?? `${req.protocol}://${req.get('host')}`}/auth/callback`;

        app.get('/auth/signin', (req, res) => {
            /*
             * The state parameter is carried in its OWN signed cookie rather
             * than in a server-side map, for the same reason the session is:
             * there is nowhere to keep a map. Signing it is what makes it
             * unforgeable; the short expiry is what keeps a stale tab from
             * completing a sign-in an hour later.
             */
            const state = randomBytes(16).toString('base64url');
            res.setHeader('Set-Cookie', serializeCookie(
                STATE_COOKIE,
                sessions.issue(state, { maxAgeS: STATE_MAX_AGE_S }),
                { maxAge: STATE_MAX_AGE_S, secure },
            ));
            res.redirect(302, provider.authorizeUrl({
                state,
                redirectUri: redirectUriFor(req),
            }));
        });

        app.get('/auth/callback', async (req, res) => {
            const { code, state } = req.query;
            const expected = sessions.read(parseCookies(req.headers?.cookie).get(STATE_COOKIE));

            if (typeof code !== 'string' || code === '') {
                fail(res, 400, 'that sign-in did not come back with a code',
                    { code: API_CODES.BAD_REQUEST });
                return;
            }
            /*
             * Both halves matter. A missing cookie means the round trip did
             * not start here (or took too long); a mismatch means somebody
             * else started it. Either way this is not a sign-in to complete.
             */
            if (!expected || typeof state !== 'string' || !sameSecret(expected, state)) {
                fail(res, 400,
                    'that sign-in could not be verified. Start again from /auth/signin.',
                    { code: API_CODES.BAD_REQUEST });
                return;
            }

            let who;
            try {
                who = await provider.exchange({ code, redirectUri: redirectUriFor(req) });
            } catch (cause) {
                fail(res, cause instanceof AuthError ? cause.status : 502,
                    `sign-in failed: ${cause.message}`,
                    { code: API_CODES.SERVER_ERROR });
                return;
            }

            res.setHeader('Set-Cookie', [
                serializeCookie(SESSION_COOKIE, sessions.issue(who), { secure }),
                /* The state cookie has done its job; leaving it set would let
                 * a replay of the same callback URL be verified twice. */
                serializeCookie(STATE_COOKIE, '', { maxAge: 0, secure }),
            ]);
            res.redirect(302, '/');
        });

        app.post('/auth/signout', (req, res) => {
            res.setHeader('Set-Cookie', serializeCookie(SESSION_COOKIE, '', { maxAge: 0, secure }));
            res.json({ user: null });
        });

        /*
         * Prompt 55. Signing out clears THIS browser's cookie and nothing
         * else -- a session is a signed token, so a copy taken from another
         * device kept working for its full thirty days. This ends every
         * session the account holds, this one included.
         */
        app.post('/auth/signout-everywhere', (req, res) => {
            const who = principal(req);
            if (who.via !== 'session' || !who.owner) {
                fail(res, 401, 'sign in first', { code: API_CODES.SIGN_IN_REQUIRED });
                return;
            }
            if (!sessions.canRevoke) {
                fail(res, 501, 'this server keeps no session epochs, so it cannot end other sessions',
                    { code: API_CODES.NOT_CONFIGURED });
                return;
            }
            sessions.revokeAll(who.owner);
            res.setHeader('Set-Cookie', serializeCookie(SESSION_COOKIE, '', { maxAge: 0, secure }));
            res.json({ user: null, signedOutEverywhere: true });
        });
    }

    /**
     * Is this request from somebody who runs this instance?
     *
     * Deliberately NOT folded into visibility.js's predicates. "May this
     * person see the whole instance's spend" is a different question from
     * "may they see this game", and a single is-this-person-allowed helper
     * that answered both would be one edit away from making every game
     * readable by an admin -- which is not what the prompt asks for and is
     * not what anybody forging a private game would expect.
     */
    function isAdmin(req) {
        const who = principal(req);
        /*
         * SESSION-ONLY, never a token. No scope in PAT_SCOPES grants this --
         * they are forge, build and publish -- so a token reaching the
         * instance's spend page would be an authority the person who ran
         * `forge login` never saw themselves grant. If a later prompt wants
         * `forge admin`, it adds a scope and this line reads it.
         */
        if (who.via === 'token') {
            return false;
        }
        return who.owner !== null && adminIds.has(who.owner);
    }

    /**
     * The admin, or a refusal already sent.
     *
     * 404, NOT 403, and the same body a nonexistent endpoint gets. A 403
     * confirms /admin exists and is worth attacking; a 404 says nothing. The
     * page holds an instance's spend, so its existence is not a thing
     * strangers need to learn.
     */
    function requireAdmin(req, res) {
        if (isAdmin(req)) {
            return viewer(req);
        }
        fail(res, 404, `no such endpoint: ${req.method} ${req.path}`,
            { code: API_CODES.NOT_FOUND });
        return null;
    }

    return {
        configured,
        /* Prompt 36. `viewer` stays the one-line reading of it that every
         * route before this prompt already used; `principal` is for the
         * places that need to know HOW somebody got here. */
        principal,
        viewer,
        requireUser,
        isAdmin,
        /*
         * Prompt 37. Whether an OWNER ID is the operator's -- which is a
         * different question from isAdmin(req), and the difference matters.
         *
         * isAdmin is about a REQUEST and deliberately refuses a token
         * (auth.js's "a credential in a file on a laptop must not reach the
         * spend page"). The monthly cap's exemption is about an ACCOUNT: if
         * the operator forges from their own terminal with a personal access
         * token, that is still their account and still the one account the
         * cap exists to protect rather than to pause. Routing that through
         * isAdmin would have made `forge new` the one way the operator could
         * pause themselves.
         *
         * Same set, one source, two readings.
         */
        isOwnerId: (owner) => typeof owner === 'string' && adminIds.has(owner),
        requireAdmin,
        register,
        /* Whether this server can check a bearer token at all, so a route
         * can refuse by name rather than 404 -- the shape github.js uses for
         * an unconfigured connection. */
        issuesTokens: Boolean(tokens),
        tokens,
    };
}
