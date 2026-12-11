/*
 * security.js -- the request-level defences that are not about any one route.
 *
 * Prompt 55, the security sweep. Each export answers one finding in
 * docs/SECURITY.md, and each is small on purpose: a defence nobody can read is
 * one nobody notices is switched off.
 *
 *   hostGuard     -- DNS rebinding. A page on evil.example that re-points its
 *                    own name at 127.0.0.1 is SAME-ORIGIN with a loopback
 *                    server, so the browser sends it every response. The
 *                    only thing that differs is the Host header, so the Host
 *                    header is what is checked.
 *   originGuard   -- cross-site and same-site request forgery. Every browser
 *                    puts an Origin header on a POST, PUT, PATCH or DELETE; a
 *                    request from another origin is refused before any route
 *                    sees it. A request with no Origin is a terminal, a
 *                    script or the CLI, and goes on to its route's own
 *                    authentication.
 *   rateLimit     -- a fixed window per caller per bucket, in memory. Enough
 *                    to stop one browser tab or one script turning a
 *                    sign-in, a key check or a build into a flood; not a
 *                    substitute for limits at the edge.
 *   childEnv      -- what a forge or build child process may inherit. The
 *                    server's own secrets are not on that list.
 *   mainCsp / playCsp -- the two Content-Security-Policies: the site's, and
 *                    the one an untrusted game's web build runs under.
 */

import { API_CODES } from './codes.js';

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** `https://play.example.com` -> `play.example.com`; null for nothing usable. */
export function hostOf(origin) {
    if (!origin) return null;
    try {
        return new URL(origin).host.toLowerCase();
    } catch {
        return null;
    }
}

/** The origin a URL string names, normalised, or null. */
export function originOf(value) {
    if (typeof value !== 'string' || value === '' || value === 'null') return null;
    try {
        return new URL(value).origin.toLowerCase();
    } catch {
        return null;
    }
}

/*
 * The Host header without its port, lower-cased. Bracketed IPv6 keeps its
 * brackets, which is how it appears in a Host header.
 */
function hostName(host) {
    const h = String(host ?? '').toLowerCase();
    if (h.startsWith('[')) return h.slice(0, h.indexOf(']') + 1);
    const colon = h.lastIndexOf(':');
    return colon === -1 ? h : h.slice(0, colon);
}

/**
 * Refuse a request whose Host is not one this server answers to.
 *
 * `allowed` is the set of host NAMES (no port) the operator configured -- the
 * public origin and the play origin. Loopback names are always allowed, so a
 * developer's `localhost:3000` and the health check keep working. With
 * nothing configured and a non-loopback bind, nothing is checked: the startup
 * check in index.js refuses that combination whenever sign-in is on.
 */
export function hostGuard({ allowed = [], enforce = true } = {}) {
    const names = new Set([...allowed].filter(Boolean).map((h) => hostName(h)));
    for (const name of LOOPBACK_HOSTS) names.add(name);
    return (req, res, next) => {
        if (!enforce) {
            next();
            return;
        }
        const name = hostName(req.headers?.host);
        if (names.has(name)) {
            next();
            return;
        }
        res.status(421).type('text/plain').send('This server does not answer to that host name.\n');
    };
}

/**
 * Refuse an unsafe request that came from another origin.
 *
 * Every current browser sends Origin on POST, PUT, PATCH and DELETE --
 * same-origin included -- and Sec-Fetch-Site alongside it. So a request whose
 * Origin is not this site, or whose Sec-Fetch-Site says another site sent it,
 * came from a page that is not ours and is refused before any route sees it.
 * That covers the case SameSite=Lax does not: a SIBLING site on the same
 * registrable domain (a play.* subdomain, say) is "same-site" to the cookie
 * and still a different origin here.
 *
 * A request with neither header is not a browser's -- the CLI, the MCP
 * server, curl -- and is let through to the route's own authentication.
 *
 * @param {{ownOrigins: (req) => Set<string>}} options
 *   ownOrigins: the origins this request may legitimately come from -- the
 *   configured public origin and the one the browser actually used.
 */
export function originGuard({ ownOrigins }) {
    return (req, res, next) => {
        if (!UNSAFE_METHODS.has(req.method)) {
            next();
            return;
        }
        const raw = req.headers?.origin;
        if (raw !== undefined) {
            const origin = originOf(raw);
            if (!origin || !ownOrigins(req).has(origin)) {
                refuse(res, 'that request came from another site');
                return;
            }
        }
        const site = String(req.headers?.['sec-fetch-site'] ?? '').toLowerCase();
        if (site === 'cross-site' || site === 'same-site') {
            refuse(res, 'that request came from another site');
            return;
        }
        next();
    };
}

function refuse(res, why) {
    res.status(403).json({ error: `${why}, so it was refused`, code: 'forbidden-origin' });
}

/**
 * A fixed-window limiter. `key(req)` names the caller (a user id, else the
 * address); each bucket has its own window and ceiling.
 *
 * In memory and per process, which is right for one server and is said so in
 * docs/SECURITY.md: a fleet needs the limit at the edge as well.
 */
export function createRateLimiter({ now = () => Date.now(), enabled = true } = {}) {
    const windows = new Map();
    let sweepAt = 0;

    function hit(bucket, caller, { max, windowMs }) {
        const t = now();
        if (t > sweepAt) {
            for (const [k, w] of windows) if (w.reset <= t) windows.delete(k);
            sweepAt = t + 60_000;
        }
        const k = `${bucket}\u0000${caller}`;
        let w = windows.get(k);
        if (!w || w.reset <= t) {
            w = { count: 0, reset: t + windowMs };
            windows.set(k, w);
        }
        w.count += 1;
        return { ok: w.count <= max, retryAfterS: Math.max(1, Math.ceil((w.reset - t) / 1000)) };
    }

    /** Express middleware for one bucket. */
    function limit(bucket, { max, windowMs }, key) {
        return (req, res, next) => {
            if (!enabled) {
                next();
                return;
            }
            const caller = key(req) || 'unknown';
            const { ok, retryAfterS } = hit(bucket, caller, { max, windowMs });
            if (ok) {
                next();
                return;
            }
            res.setHeader('Retry-After', String(retryAfterS));
            res.status(429).json({
                error: `too many requests of this kind -- try again in ${retryAfterS} seconds`,
                code: API_CODES.RATE_LIMITED,
                retryAfterS,
            });
        };
    }

    return { limit, hit };
}

/*
 * The buckets. Generous for a person, tight for a loop. Each is per caller:
 * the signed-in user where there is one, else the address.
 */
export const RATE_LIMITS = Object.freeze({
    signin: { max: 30, windowMs: 10 * 60_000 },
    device: { max: 60, windowMs: 10 * 60_000 },
    keyCheck: { max: 10, windowMs: 60 * 60_000 },
    forge: { max: 30, windowMs: 60 * 60_000 },
    build: { max: 60, windowMs: 60 * 60_000 },
    studioAgent: { max: 60, windowMs: 60 * 60_000 },
    studioSave: { max: 1200, windowMs: 60 * 60_000 },
    tokens: { max: 30, windowMs: 60 * 60_000 },
});

/*
 * Server secrets a child process never needs. The forge child needs a model
 * key (forgeEnv decides which); a build child needs neither -- it runs
 * Docker, and Docker passes nothing in. Neither needs to be able to sign a
 * session, decrypt a stored GitHub token or talk to GitHub as the app.
 */
const NEVER_INHERITED = [
    'SESSION_SECRET',
    'GITHUB_CLIENT_SECRET',
    'RETROFORGE_TOKEN_KEY',
];
const MODEL_KEYS = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'];

/**
 * The environment for a child process.
 * @param {object} env the parent's environment
 * @param {{modelKeys?: boolean, tokenKey?: boolean}} options keep the model
 *   keys (a forge run) or not (a build); keep RETROFORGE_TOKEN_KEY only for a
 *   child that must itself decrypt a stored GitHub connection (a repository
 *   build or a Studio ask)
 */
export function childEnv(env = process.env, { modelKeys = true, tokenKey = false } = {}) {
    const out = { ...env };
    for (const name of NEVER_INHERITED) {
        if (tokenKey && name === 'RETROFORGE_TOKEN_KEY') continue;
        delete out[name];
    }
    for (const name of Object.keys(out)) {
        if (/_SECRET$/.test(name) && name !== 'GITHUB_CLIENT_ID') delete out[name];
    }
    if (!modelKeys) for (const name of MODEL_KEYS) delete out[name];
    return out;
}

/*
 * The site's own policy. Scripts and styles from this origin and the one CDN
 * whose files are pinned by SHA-512 (scripts/check-cdn-pins.sh); fonts are
 * served from here; nothing may frame the site but itself; games are framed
 * only from the play origin (or this one, in single-user mode).
 *
 * 'unsafe-inline' for STYLES only: a handful of style="" attributes remain in
 * public/*.html. No inline script exists, and script-src does not allow one.
 */
export function mainCsp({ playOrigin = null } = {}) {
    const frames = ["'self'", playOrigin].filter(Boolean).join(' ');
    return [
        "default-src 'self'",
        "script-src 'self' https://cdnjs.cloudflare.com",
        "style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com",
        "font-src 'self'",
        "img-src 'self' data: blob:",
        "connect-src 'self'",
        "media-src 'self' blob:",
        `frame-src ${frames}`,
        "worker-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'self'",
    ].join('; ');
}

/*
 * The policy a game's web build runs under. A Godot export starts from an
 * inline script and compiles WebAssembly, so both are allowed -- and it may
 * reach NOTHING but its own files: no fetch to the site's API, no call out to
 * the internet. That is what stops a game written to steal from whoever plays
 * it, together with being served from an origin that holds no cookie.
 */
export function playCsp({ embedder = "'self'" } = {}) {
    return [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "media-src 'self' blob:",
        "connect-src 'self'",
        "worker-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
        `frame-ancestors ${embedder}`,
    ].join('; ');
}

export { LOOPBACK_HOSTS, UNSAFE_METHODS };
