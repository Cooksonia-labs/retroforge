/*
 * pat-routes.js -- the HTTP surface for a terminal's credential.
 *
 * Seven routes, mounted from one line in app.js the way createAuth's are,
 * because app.js is at the repo's 500-line limit. Two groups:
 *
 *   the device flow -- how a token comes to exist without a browser on the
 *   machine that wants it (server/device.js has the mechanics and the one
 *   attack it has);
 *
 *   token management -- what you can see and revoke afterwards
 *   (server/pat.js has the store).
 *
 * WHICH HALF NEEDS WHICH CREDENTIAL IS THE DESIGN, so it is stated here
 * rather than inferred from four call sites:
 *
 *   POST /api/device/code      nobody. It is the start of a sign-in.
 *   GET  /api/device/pending   a SESSION. It reveals what a code grants.
 *   POST /api/device/approve   a SESSION. It IS the grant, and a token
 *                              approving a device-code request would be a
 *                              credential minting a credential with no
 *                              person in the loop.
 *   POST /api/device/token     nobody, but the device code is a secret.
 *   GET  /api/tokens           either. Reading your own list.
 *   DELETE /api/tokens/current a TOKEN -- it is `forge logout`, and there is
 *                              no "current" token in a browser.
 *   DELETE /api/tokens/:id     either, owner-scoped by the store.
 *
 * ONE DIVERGENCE FROM RFC 8628, NAMED. The spec answers a still-waiting poll
 * with HTTP 400 and `error: "authorization_pending"`. This answers 200 with
 * `{status: "pending", ...}`, because waiting is not a failure: a 400 in a
 * terminal reads as one, and `forge login` polls on a loop. The CODE is the
 * spec's spelling, so a client branching on `authorization_pending` works
 * either way. Codes for requests that are genuinely over -- expired, unknown
 * -- do come back as 4xx with this repo's `{error, code}` body.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { DEVICE_CODES, DeviceError, createDeviceFlow } from './device.js';
import { PAT_SCOPES, PatError, parseScopes } from './pat.js';
import { API_CODES } from './codes.js';

/** Where the approval page lives, and the path the CLI prints. */
export const DEVICE_PAGE = '/device';

/*
 * The absolute base this server believes it is reachable at.
 *
 * Rebuilt per request from the proxy headers express normalises, exactly as
 * auth.js's redirectUriFor and app.js's unfurl canonical do -- there is no
 * BASE_URL anywhere in this repo and adding one here would be a second
 * source for a fact three files already derive.
 *
 * BEHIND A PROXY WITHOUT TRUST_PROXY=1 THIS IS WRONG, and it is wrong in the
 * same direction as sign-in: `req.protocol` reads `http` and the printed link
 * is unusable. The CLI therefore prints ITS OWN origin -- it knows the URL it
 * just POSTed to -- and treats this field as advisory. app.js's header has
 * the longer version of that warning.
 */
const baseOf = (req) => `${req.protocol}://${req.get('host')}`;

/**
 * @param {{
 *   app: object, repoRoot: string, auth: object, fail: Function,
 *   device?: object, now?: () => Date,
 * }} input
 */
export function registerPatRoutes({
    app,
    repoRoot,
    auth,
    fail,
    /* Injected so a test owns the clock and the table. index.js makes the
     * real one; there is no env var that swaps it, for the reason auth.js
     * gives about its provider. */
    device = createDeviceFlow(),
}) {
    const tokens = auth.tokens ?? null;

    /*
     * A server with no token store answers every route here with one named
     * refusal rather than a 404, which is the shape github.js uses for an
     * unconfigured connection: "there is nothing to configure here" and
     * "that URL is wrong" are different things to be told, and only the
     * first tells an operator anything.
     *
     * In practice index.js always builds a store -- it needs no key and no
     * configuration -- so this is reachable only through createApp in a
     * test. It exists so that it cannot be reached by accident in
     * production instead.
     */
    const unavailable = (req, res) => {
        fail(res, 501,
            'This server issues no access tokens, so `forge login` cannot work '
            + 'against it. The operator builds the store in server/index.js.',
            { code: API_CODES.NOT_CONFIGURED });
    };

    if (!tokens) {
        for (const path of [
            '/api/device/code', '/api/device/approve', '/api/device/token',
        ]) {
            app.post(path, unavailable);
        }
        app.get('/api/device/pending', unavailable);
        app.get('/api/tokens', unavailable);
        app.delete('/api/tokens/current', unavailable);
        app.delete('/api/tokens/:id', unavailable);
        return;
    }

    /* ------------------------------------------------------- the device flow */

    /*
     * POST /api/device/code {scopes?} -> 201
     *
     * Unauthenticated on purpose: this is the start of a sign-in, and
     * requiring a credential to ask for one would be circular. The ceiling on
     * concurrent requests is what keeps it from being a way to fill memory,
     * and it answers 503 rather than 400 because "ask again shortly" is the
     * honest instruction -- the same reading queue.js gives a full queue.
     */
    app.post('/api/device/code', (req, res) => {
        let asked;
        try {
            asked = req.body?.scopes === undefined
                ? [...PAT_SCOPES]
                : parseScopes(req.body.scopes);
        } catch (cause) {
            fail(res, 400, cause instanceof PatError
                ? cause.message
                : 'scopes could not be read', { code: API_CODES.BAD_REQUEST });
            return;
        }

        let started;
        try {
            started = device.request({ scopes: asked });
        } catch (cause) {
            if (cause instanceof DeviceError) {
                fail(res, 503, cause.message, { code: DEVICE_CODES.TOO_MANY_PENDING });
                return;
            }
            throw cause;
        }

        const base = baseOf(req);
        res.status(201).json({
            ...started,
            verification_uri: `${base}${DEVICE_PAGE}`,
            verification_uri_complete:
                `${base}${DEVICE_PAGE}?code=${encodeURIComponent(started.user_code)}`,
        });
    });

    /*
     * GET /api/device/pending?code=XXXX-XXXX -> what approving it would grant.
     *
     * Session-only, and it counts against the same attempt budget approval
     * does -- otherwise it would be the unlimited code oracle that approval
     * is deliberately not. See device.js's header.
     */
    app.get('/api/device/pending', (req, res) => {
        const who = auth.requireUser(req, res);
        if (!who) {
            return;
        }
        if (auth.principal(req).via === 'token') {
            fail(res, 403, 'a browser session approves a sign-in, not a token.',
                { code: API_CODES.NOT_YOURS });
            return;
        }

        const answer = device.describe({
            userCode: Array.isArray(req.query?.code) ? req.query.code[0] : req.query?.code,
            approver: who,
        });
        if (!answer.ok) {
            fail(res, answer.code === DEVICE_CODES.TOO_MANY_ATTEMPTS ? 429 : 404,
                describeRefusal(answer.code), { code: answer.code });
            return;
        }
        res.json(answer);
    });

    /*
     * POST /api/device/approve {user_code} -> the grant.
     *
     * A SESSION, never a token. A token approving a device-code request
     * would be one credential minting another with no person in the loop,
     * which is the whole thing the browser step exists to prevent.
     */
    app.post('/api/device/approve', (req, res) => {
        const who = auth.requireUser(req, res);
        if (!who) {
            return;
        }
        if (auth.principal(req).via === 'token') {
            fail(res, 403,
                'a browser session approves a sign-in, not a token: otherwise one '
                + 'credential could mint another with nobody in the loop.',
                { code: API_CODES.NOT_YOURS });
            return;
        }

        const answer = device.approve({ userCode: req.body?.user_code, approver: who });
        if (!answer.ok) {
            fail(res, answer.code === DEVICE_CODES.TOO_MANY_ATTEMPTS ? 429 : 404,
                describeRefusal(answer.code), { code: answer.code });
            return;
        }
        res.json({
            ok: true,
            user_code: answer.user_code,
            owner: answer.owner,
            scopes: answer.scopes,
        });
    });

    /*
     * POST /api/device/token {device_code} -> the token, ONCE.
     *
     * Unauthenticated, because the device code IS the credential for this
     * one call. device.js destroys the record on success, so a leaked poll
     * secret cannot be replayed into a second token.
     */
    app.post('/api/device/token', (req, res) => {
        const answer = device.claim({ deviceCode: req.body?.device_code });

        if (!answer.ok) {
            if (answer.code === DEVICE_CODES.PENDING
                || answer.code === DEVICE_CODES.SLOW_DOWN) {
                /* 200: waiting is not a failure. See the header. */
                res.json({
                    status: 'pending',
                    code: answer.code,
                    interval: answer.interval,
                    ...(answer.expires_in === undefined
                        ? {}
                        : { expires_in: answer.expires_in }),
                });
                return;
            }
            fail(res, 400, describeRefusal(answer.code), { code: answer.code });
            return;
        }

        const minted = tokens.mint(answer.owner, {
            scopes: answer.scopes,
            label: labelFor(req),
        });
        res.status(201).json({
            status: 'ok',
            token: minted.token,
            owner: minted.record.owner,
            scopes: minted.record.scopes,
            id: minted.record.id,
        });
    });

    /* --------------------------------------------------- token management */

    /* GET /api/tokens -- your own, never anybody else's, never a token value. */
    app.get('/api/tokens', (req, res) => {
        const who = auth.requireUser(req, res);
        if (!who) {
            return;
        }
        res.json({
            tokens: tokens.list(who),
            /* So a CLI can print what it COULD have asked for without
               carrying a second copy of the list. */
            scopes: [...PAT_SCOPES],
            current: auth.principal(req).tokenId,
        });
    });

    /*
     * DELETE /api/tokens/current -- `forge logout`.
     *
     * Revokes the token that made the request, which needs no id in the URL
     * and so cannot be pointed at somebody else's by a typo. A browser gets
     * a named refusal rather than a 404: there is no "current token" in a
     * session, and /auth/signout is the thing it wanted.
     */
    app.delete('/api/tokens/current', (req, res) => {
        const who = auth.requireUser(req, res);
        if (!who) {
            return;
        }
        const me = auth.principal(req);
        if (me.via !== 'token') {
            fail(res, 400,
                'there is no access token on this request to revoke. '
                + 'A browser session signs out at /auth/signout.',
                { code: API_CODES.BAD_REQUEST });
            return;
        }
        const gone = tokens.revokeById(who, me.tokenId);
        if (!gone) {
            /* Reachable only if the record vanished between the verify and
             * here -- a concurrent revoke, or somebody in state/tokens/. */
            fail(res, 404, 'that access token no longer exists.',
                { code: API_CODES.NOT_FOUND });
            return;
        }
        res.json({ ok: true, id: gone.id, revokedAt: gone.revokedAt });
    });

    /*
     * DELETE /api/tokens/:id -- revoke one of yours by id.
     *
     * 404 for an id that is not yours, and the SAME 404 for one that does not
     * exist. An id is a prefix of a hash and appears in a listing, so a 403
     * would confirm which ids are real and whose -- the reasoning auth.js
     * gives for answering /admin with a 404.
     */
    app.delete('/api/tokens/:id', (req, res) => {
        const who = auth.requireUser(req, res);
        if (!who) {
            return;
        }
        const gone = tokens.revokeById(who, req.params.id);
        if (!gone) {
            fail(res, 404, 'no such access token.', { code: API_CODES.NOT_FOUND });
            return;
        }
        res.json({ ok: true, id: gone.id, revokedAt: gone.revokedAt });
    });

    /* ------------------------------------------------------ the browser page */

    /*
     * GET /device -- where the printed URL goes.
     *
     * Registered HERE, before express.static, for the reason admin.js
     * documents: `{extensions: ['html']}` would otherwise serve
     * public/device.html at /device with no route of its own, which is
     * harmless for this page and is exactly how /admin was nearly served to
     * anybody at all. Keeping the explicit route means the ordering is a
     * decision rather than a coincidence.
     */
    const sendPage = (req, res) => {
        const page = join(repoRoot, 'public', 'device.html');
        if (!existsSync(page)) {
            fail(res, 404, `no such endpoint: ${req.method} ${req.path}`,
                { code: API_CODES.NOT_FOUND });
            return;
        }
        res.type('html').send(readFileSync(page, 'utf8'));
    };
    app.get(DEVICE_PAGE, sendPage);
    app.get('/device.html', sendPage);
}

/**
 * A sentence for each code a device-flow route can refuse with.
 *
 * Exported so the page and the tests read the same words the route sends,
 * and so a code added to DEVICE_CODES without a sentence is visible as the
 * default rather than as silence.
 */
export function describeRefusal(code) {
    switch (code) {
        case DEVICE_CODES.UNKNOWN_USER_CODE:
            return 'that code is not one this server is waiting for. It may have '
                + 'expired -- they last ten minutes. Run `forge login` again.';
        case DEVICE_CODES.UNKNOWN_DEVICE:
            return 'that sign-in request has expired or already completed. '
                + 'Run `forge login` again.';
        case DEVICE_CODES.EXPIRED:
            return 'that sign-in request expired. Run `forge login` again.';
        case DEVICE_CODES.TOO_MANY_ATTEMPTS:
            return 'too many codes have been tried from this account. '
                + 'Wait a few minutes, then try again.';
        case DEVICE_CODES.TOO_MANY_PENDING:
            return 'too many sign-ins are already in progress on this server; '
                + 'try again in a few minutes.';
        default:
            return `that sign-in could not be completed (${code}).`;
    }
}

/*
 * A label for a minted token, so `forge tokens` is readable.
 *
 * The User-Agent, clipped, and nothing else -- no IP address. An IP is
 * personal data this repo stores nowhere else, and it would be stored
 * unencrypted in state/tokens/ beside a credential, which is a worse trade
 * than a slightly vaguer listing. `forge` sets a recognisable agent; a
 * missing one gets null rather than "unknown", because a null is a fact and
 * a placeholder is a guess.
 */
function labelFor(req) {
    const agent = req.get?.('user-agent');
    if (typeof agent !== 'string' || agent.trim() === '') {
        return null;
    }
    return agent.trim().slice(0, 80);
}
