/*
 * v1.js -- /api/v1, which is the SAME routes under a second name.
 *
 * Prompt 37's first line is "turn the internal routes into a documented
 * public API", and the word that does the work is *turn*. There is one
 * implementation of forging a game, and `/api/v1/forge` has to be it -- not a
 * second handler that calls the same queue, because two handlers drift and
 * the drift is invisible until somebody's script breaks.
 *
 * SO THIS IS A URL REWRITE, NOT A SECOND REGISTRATION, and that choice is
 * worth the paragraph because the obvious alternative looks tidier.
 *
 * The obvious alternative is to hand every `register*Routes` an array of
 * mount points and have it register each path twice. It works, and it costs:
 * each registrar grows a loop, and the ones holding per-mount state grow a
 * bug. `registerBuildRoutes` keeps `let clients = 0` for the 50-stream
 * ceiling; registered twice, that is two counters and a cap of a hundred.
 * `registerPatRoutes` closes over the device-flow table. A reviewer cannot
 * see which registrars are safe to call twice by looking at the call site,
 * which is exactly the kind of thing that is correct on the day it is written
 * and wrong two prompts later.
 *
 * Rewriting the URL in one middleware has none of that. Every route is
 * registered once, holds its state once, and answers on both paths because
 * Express dispatches on `req.url` and this changes `req.url` before dispatch.
 * `req.originalUrl` keeps what the client actually asked for, which is what
 * the 404 catch-all and any log should say.
 *
 * WHAT IS MIRRORED: everything under `/api/`, plus `/downloads/`, MINUS the
 * prefixes in NOT_MIRRORED. A denylist rather than an allowlist, on purpose:
 * a new `/api/` route becomes public the moment it is added, and
 * `scripts/check-openapi.sh` fails on the next push because it is not in
 * `docs/openapi.yaml`. That forces somebody to decide. An allowlist would let
 * a new route sit undocumented and unreachable, which looks like nothing
 * happened and is the quieter failure of the two.
 *
 * THE BASE IS STAMPED ON THE REQUEST because a dozen handlers build
 * self-referential links -- `stream`, `game`, `build`, `download` -- as
 * hard-coded `/api/...` strings. A v1 response handing back a legacy link
 * sends a public client straight off the versioned surface on its second
 * call. `apiBase(req)` is what they interpolate instead.
 */

import { API_CODES, fail } from './codes.js';

export const V1_BASE = '/api/v1';

/** The default for a request that did not come in through /api/v1. */
export const LEGACY_BASE = '/api';

/*
 * Reachable at /api/... and deliberately NOT at /api/v1/....
 *
 * `/api/admin` is the operator's own page and server/auth.js:586 already
 * refuses every token for it, so a version of it in a public API would be a
 * route that exists only to say no. `/api/github` is Studio's connect flow:
 * it is a browser round trip with state cookies, half of it redirects, and
 * none of it is a resource a script drives.
 *
 * `/api/studio` SPENT EXACTLY ONE MERGE ON THIS LIST, and the round trip is
 * the best evidence the denylist earns its keep.
 *
 * Prompt 35's `/api/studio/*` routes were written against a server with no
 * versioned API. When that branch landed ahead of this one, the rewrite
 * published every one of them undeclared, and test/server/v1.test.js failed
 * with the list -- exactly the mechanism this comment describes: a new route
 * IS public until somebody says otherwise, and the gate makes them say it.
 * `/studio` went in here then, because the alternative was inventing a scope
 * per route on the way past, which is a product decision about what this API
 * promises rather than a merge conflict to resolve.
 *
 * Prompt 47 is the prompt that took the decision, so it came back out. All
 * twelve routes are now declared in V1_ROUTES as `scope: null, auth:
 * 'token'` -- owner-only by token, no scope of their own, because Studio
 * reads and writes one person's project and a scope would imply a sharing
 * model that does not exist -- and all twelve are in docs/openapi.yaml, so
 * check-openapi.sh holds both ends. That is what publishing deliberately
 * looks like, against what a rewrite does when nobody is asked.
 *
 * Prefixes, matched against the path AFTER `/api/v1`, so `/api/v1/admin/spend`
 * is covered by `/admin`.
 */
export const NOT_MIRRORED = Object.freeze(['/admin', '/github']);

/*
 * Every route /api/v1 answers on, as data.
 *
 * THIS TABLE IS A DECLARATION, NOT THE REGISTRATION -- the rewrite above is
 * what actually serves them -- and that is precisely why it is useful. It can
 * be read with no express installed, which CI has none of, so
 * `scripts/check-openapi.sh` can compare it against docs/openapi.yaml on
 * every push. test/server/v1.test.js then compares it against the MOUNTED
 * router stack, which is what stops the table quietly describing a route that
 * was renamed or deleted. One layer proves the document matches the
 * declaration; the other proves the declaration matches the server. Neither
 * is worth much alone.
 *
 * `scope` is the PAT scope server/auth.js:requireUser demands, or null for a
 * route any valid credential (or none) may reach.
 *
 * `auth` IS A DIFFERENT QUESTION FROM `scope`, and conflating them produced a
 * real bug the rendered page showed: /docs built its curl examples from "is
 * this a GET?", so the line for POST /api/v1/device/code told a reader to
 * send `Authorization: Bearer $FORGE_TOKEN` -- on the one route whose whole
 * purpose is getting a token when you do not have one. An example nobody can
 * follow is worse than no example, and nothing but a person trying it would
 * ever have caught it.
 *
 *   none      no credential is needed or used
 *   optional  public without one; shows more of your own with one
 *   token     a personal access token (or a session) is required
 *   session   a BROWSER session only; a token is refused
 */
export const V1_ROUTES = Object.freeze([
    /* Making games. These spend money; see server/queue.js's quotas. */
    { method: 'POST', path: '/api/v1/forge', scope: 'forge', auth: 'token' },
    { method: 'POST', path: '/api/v1/games/:slug/remix', scope: 'forge', auth: 'token' },
    { method: 'POST', path: '/api/v1/surprise', scope: 'forge', auth: 'token' },

    /* Reading them. Viewer-filtered rather than scoped: a public game is
     * public, and a private one is a 404 to everybody else. */
    { method: 'GET', path: '/api/v1/games', scope: null, auth: 'optional' },
    { method: 'GET', path: '/api/v1/games/:slug', scope: null, auth: 'optional' },
    { method: 'GET', path: '/api/v1/games/:slug/log', scope: null, auth: 'optional' },
    { method: 'GET', path: '/api/v1/games/:slug/preview/:file', scope: null, auth: 'optional' },
    /* Prompt 47's Source tab. `optional` like the log and the preview beside
     * it: a public game's source is readable by anyone, which is what the
     * gallery's view-and-remix licence means, and a private one 404s. */
    { method: 'GET', path: '/api/v1/games/:slug/source', scope: null, auth: 'optional' },
    { method: 'GET', path: '/api/v1/games/:slug/source.zip', scope: null, auth: 'optional' },
    { method: 'GET', path: '/api/v1/games/:slug/source/*splat', scope: null, auth: 'optional' },
    { method: 'GET', path: '/api/v1/forge/:slug/stream', scope: null, auth: 'optional' },
    { method: 'GET', path: '/api/v1/downloads/:file', scope: null, auth: 'optional' },
    { method: 'GET', path: '/api/v1/mutations', scope: null, auth: 'none' },
    { method: 'GET', path: '/api/v1/story/shape', scope: null, auth: 'none' },

    /*
     * Studio -- the long-project workspace (Prompt 35), made public here
     * because the mirror is a denylist and these were reachable at
     * /api/v1/studio/* the moment they existed. The parity test found all
     * eight on the merge, which is the denylist working as designed.
     *
     * All eight take `requireUser` with NO scope: a session or any valid
     * token reaches them. They are reads of your own clone plus one POST
     * that starts a session, and none of them is narrowed by the three
     * scopes, which describe spending, compiling and publishing.
     */
    { method: 'GET', path: '/api/v1/studio/projects', scope: null, auth: 'token' },
    { method: 'GET', path: '/api/v1/studio/project', scope: null, auth: 'token' },
    { method: 'GET', path: '/api/v1/studio/plan', scope: null, auth: 'token' },
    { method: 'GET', path: '/api/v1/studio/files', scope: null, auth: 'token' },
    /* Prompt 47 turns the listing into an editor: one file's text, and the
     * write that commits it on the agent/* branch. */
    { method: 'GET', path: '/api/v1/studio/file', scope: null, auth: 'token' },
    { method: 'PUT', path: '/api/v1/studio/file', scope: null, auth: 'token' },
    { method: 'GET', path: '/api/v1/studio/log', scope: null, auth: 'token' },
    { method: 'GET', path: '/api/v1/studio/sessions', scope: null, auth: 'token' },
    { method: 'GET', path: '/api/v1/studio/stream', scope: null, auth: 'token' },
    { method: 'POST', path: '/api/v1/studio/session', scope: null, auth: 'token' },
    /* Prompt 47: the agent half of the editing loop. `forge` scope, not null
     * -- it spends tokens, like every other route that does. */
    { method: 'POST', path: '/api/v1/studio/ask', scope: 'forge', auth: 'token' },

    /* The spec itself, served from the version it describes. */
    { method: 'GET', path: '/api/v1/openapi.yaml', scope: null, auth: 'none' },
    { method: 'GET', path: '/api/v1/openapi.json', scope: null, auth: 'none' },

    /* Publishing. */
    { method: 'PATCH', path: '/api/v1/games/:slug/visibility', scope: 'publish', auth: 'token' },

    /* Forging with your own AI, on your own machine -- the scaffold only. */
    { method: 'POST', path: '/api/v1/forge/local', scope: 'forge', auth: 'token' },

    /* Compiling code you already have. */
    { method: 'POST', path: '/api/v1/build', scope: 'build', auth: 'token' },
    { method: 'POST', path: '/api/v1/build/repo', scope: 'build', auth: 'token' },
    /* Prompt 47: compile a directory that is already here -- a forged game or
     * a connected repository's clone. NOT the repo leg, which resets. */
    { method: 'POST', path: '/api/v1/build/project', scope: 'build', auth: 'token' },
    { method: 'GET', path: '/api/v1/build/:id', scope: 'build', auth: 'token' },
    { method: 'GET', path: '/api/v1/build/:id/artifact/*splat', scope: 'build', auth: 'token' },
    { method: 'GET', path: '/api/v1/build/:id/stream', scope: 'build', auth: 'token' },

    /* Who you are, and what this terminal may do. */
    { method: 'GET', path: '/api/v1/me', scope: null, auth: 'optional' },
    { method: 'GET', path: '/api/v1/tokens', scope: null, auth: 'token' },
    { method: 'GET', path: '/api/v1/me/usage', scope: null, auth: 'token' },
    { method: 'GET', path: '/api/v1/me/key', scope: null, auth: 'session' },
    { method: 'PUT', path: '/api/v1/me/key', scope: null, auth: 'session' },
    { method: 'DELETE', path: '/api/v1/me/key', scope: null, auth: 'session' },
    /* Prompt 44: the same three, per vendor. The bare paths above still mean
     * the Anthropic key, because they are published and a published route
     * does not change meaning for the convenience of a later prompt. */
    { method: 'GET', path: '/api/v1/me/key/:provider', scope: null, auth: 'session' },
    { method: 'PUT', path: '/api/v1/me/key/:provider', scope: null, auth: 'session' },
    { method: 'DELETE', path: '/api/v1/me/key/:provider', scope: null, auth: 'session' },
    { method: 'DELETE', path: '/api/v1/tokens/current', scope: null, auth: 'token' },
    { method: 'DELETE', path: '/api/v1/tokens/:id', scope: null, auth: 'token' },

    /* Getting a token in the first place -- RFC 8628, and unauthenticated by
     * definition. Without these the API is unusable by a stranger, which is
     * the only test of whether something belongs in a public surface. */
    { method: 'POST', path: '/api/v1/device/code', scope: null, auth: 'none' },
    { method: 'GET', path: '/api/v1/device/pending', scope: null, auth: 'session' },
    { method: 'POST', path: '/api/v1/device/approve', scope: null, auth: 'session' },
    { method: 'POST', path: '/api/v1/device/token', scope: null, auth: 'none' },
]);

/**
 * The legacy path a /api/v1 path maps onto, or null if it is not mirrored.
 *
 * Pure, and exported for the tests and the spec check -- the mapping is the
 * part that is easy to get silently wrong, which is why server/queue.js
 * exports `forgeArgv` separately from the spawn for the same reason.
 *
 * @param {string} path a request path, already free of its query string
 * @returns {string|null}
 */
export function legacyPathFor(path) {
    if (typeof path !== 'string') {
        return null;
    }
    if (path !== V1_BASE && !path.startsWith(`${V1_BASE}/`)) {
        return null;
    }
    /* `/api/v1` and `/api/v1/` alone are not routes; answering them as
     * `/api` would hand back whatever /api happens to be. */
    const rest = path.slice(V1_BASE.length);
    if (rest === '' || rest === '/') {
        return null;
    }
    if (NOT_MIRRORED.some((prefix) => rest === prefix || rest.startsWith(`${prefix}/`))) {
        return null;
    }
    /* `/api/v1/downloads/x` is the one that does not simply lose `/v1`: the
     * legacy route is `/downloads/x`, outside `/api` entirely, because it
     * hands over raw bytes rather than JSON. Under a versioned API it belongs
     * inside the version like everything else. */
    if (rest === '/downloads' || rest.startsWith('/downloads/')) {
        return rest;
    }
    return `${LEGACY_BASE}${rest}`;
}

/**
 * The /api/v1 path a legacy path is reachable at, or null.
 *
 * The inverse of legacyPathFor, and tested as one -- a round trip over
 * V1_ROUTES is what proves the two agree, rather than two tables that happen
 * to look similar.
 */
export function v1PathFor(path) {
    if (typeof path !== 'string') {
        return null;
    }
    if (path === '/downloads' || path.startsWith('/downloads/')) {
        return `${V1_BASE}${path}`;
    }
    if (path !== LEGACY_BASE && !path.startsWith(`${LEGACY_BASE}/`)) {
        return null;
    }
    const rest = path.slice(LEGACY_BASE.length);
    if (rest === '' || rest === '/') {
        return null;
    }
    if (NOT_MIRRORED.some((prefix) => rest === prefix || rest.startsWith(`${prefix}/`))) {
        return null;
    }
    return `${V1_BASE}${rest}`;
}

/**
 * A self-referential link, written once and pointed at the caller's base.
 *
 * Handlers keep writing the path they always wrote -- `/api/forge/x/stream`,
 * `/downloads/x-sd.zip` -- and this maps it. That is deliberately not
 * `${base}${rest}` string-building: `/downloads` does not live under `/api`
 * at all, so an interpolation would produce `/api/downloads/x` for the legacy
 * caller and break every existing client. Routing the legacy path through
 * `v1PathFor` means the two mappings cannot disagree, because there is only
 * one of them.
 *
 * @param {string} base from apiBase(req)
 * @param {string} legacyPath the path as the handler has always written it
 */
export function linkFor(base, legacyPath) {
    if (base !== V1_BASE) {
        return legacyPath;
    }
    return v1PathFor(legacyPath) ?? legacyPath;
}

/**
 * Where this request's self-referential links should point.
 *
 * `/api/v1` for a request that came in through the version, `/api` for one
 * that did not. Every handler that builds a `stream`, `game`, `build` or
 * `download` field interpolates this rather than writing `/api/` itself, and
 * test/server/v1.test.js fails if a v1 response body carries a link outside
 * `/api/v1/`.
 */
export function apiBase(req) {
    return req?.rfApiBase ?? LEGACY_BASE;
}

/**
 * The middleware that makes /api/v1 exist.
 *
 * Mounted FIRST, before the body parser and before any route, because it has
 * to run before Express dispatches. It does three things and nothing else:
 * stamps the base, rewrites `req.url`, and leaves `req.originalUrl` alone.
 *
 * A /api/v1 path that is not mirrored falls through UNREWRITTEN, so it meets
 * the 404 catch-all at the bottom of app.js and is answered as JSON rather
 * than as a static-file miss. That is the right answer for `/api/v1/admin`:
 * not "forbidden", which would confirm it exists one version up, but the same
 * nothing any other wrong path gets.
 */
export function createV1Rewriter() {
    return function rewriteToV1(req, res, next) {
        const query = req.url.indexOf('?');
        const path = query === -1 ? req.url : req.url.slice(0, query);
        const legacy = legacyPathFor(path);
        if (legacy === null) {
            next();
            return;
        }
        req.rfApiBase = V1_BASE;
        req.url = query === -1 ? legacy : legacy + req.url.slice(query);
        next();
    };
}

/**
 * The one behaviour /api/v1 does NOT share with the route it mirrors.
 *
 * Seven routes -- the games list, a game, its log, the forge stream, a
 * preview, a download -- resolve the caller with `viewer()` rather than
 * `requireUser()`, so they return 200 and the PUBLIC rows when a token is
 * revoked, malformed or expired. On the website that is right: a signed-out
 * browser should still see the gallery.
 *
 * On a public API it is not. server/bearer.js's governing rule is that "a
 * present Authorization header is authoritative" -- a bad one is a refusal,
 * never a fall-through -- and it is honoured today only on the routes that
 * call requireUser. A script whose token was revoked would otherwise get a
 * 200 and a shorter list, and conclude its games had been deleted.
 *
 * So: NO header is still anonymous, and public games are still readable with
 * no credential at all. A header that is PRESENT AND BAD is 401, with the
 * PAT_CODES code that says which of the five things went wrong. The legacy
 * paths are untouched, because public/ depends on the old behaviour and this
 * prompt is not the place to change what the website does.
 */
export function createV1BearerGuard({ principal }) {
    return function refuseBadBearerOnV1(req, res, next) {
        if (req.rfApiBase !== V1_BASE) {
            next();
            return;
        }
        const who = principal(req);
        if (who.refusal) {
            fail(res, 401, who.refusal.message, { code: who.refusal.code });
            return;
        }
        next();
    };
}

export { API_CODES };
