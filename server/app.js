/*
 * app.js -- the HTTP surface, and nothing else.
 *
 * createApp() returns an app it has NOT called listen() on, so tests drive
 * it on an ephemeral port and server/index.js owns the one real socket. The
 * queue is injected for the same reason: every route here is a thin mapping
 * from a request onto server/games.js or server/queue.js, and both of those
 * are tested without an HTTP server in the way.
 *
 * EXPRESS IS IMPORTED LAZILY, and that is not a style choice. CI runs
 * `make test` with no install step -- there is no `npm ci` in
 * .github/workflows/ci.yml -- so a static `import express from 'express'`
 * would fail at module load and take the entire JavaScript suite red on a
 * machine that has never needed the package. forge/agent-sdk.js does the
 * same thing with the Agent SDK and says so in as many words: "Lazy because
 * CI runs `make test` with no install step". The tests for the modules that
 * hold the logic import none of this, and the route tests skip when express
 * is absent.
 */

import { securityHeaders } from './headers.js';
import {
    RATE_LIMITS, createRateLimiter, hostGuard, hostOf, originGuard, originOf, playCsp,
} from './security.js';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import {
    createReach,
    gameDir,
    isValidSlug,
    listGameSummaries,
    logPath,
    readGameDetail,
} from './games.js';
import { VISIBILITY_LEVELS, readGameJson, writeGameJson } from '../forge/game-json.js';
import { loadMutations } from '../forge/mutations.js';
import { DEFAULT_STORY_TEMPLATE, STORY_LENGTH_PRESETS, STORY_TEMPLATES, StoryError, storyShape } from '../forge/story.js';
import { registerAdminRoutes } from './admin.js';
import { createAuth } from './auth.js';
import { registerCreateRoutes } from './create.js';
import { registerGitHubRoutes } from './github.js';
import { registerStudioRoutes } from './studio.js';
import { registerFileRoutes } from './files.js';
import { registerSourceRoutes } from './source.js';
import { registerBuildRoutes } from './build.js';
import { registerPatRoutes } from './pat-routes.js';
import { createStreamHandler } from './stream.js';
import { createTail } from './tail.js';
import { injectUnfurl } from './unfurl.js';
import { canChange, canReach, ownership } from './visibility.js';
import { API_CODES, fail } from './codes.js';
import { parseYaml } from './yaml.js';
import { apiBase, createV1BearerGuard, createV1Rewriter, linkFor } from './v1.js';
import { registerByokRoutes } from './byok-routes.js';
import { registerLocalRoutes } from './local-routes.js';
import { prepareFromTemplate } from '../forge/prepare.js';
import { recordSession } from '../forge/ledger.js';

export class ServerError extends Error {}

/* A prompt is a sentence. Anything near this is not one, and refusing early
 * keeps a megabyte of JSON from being parsed before it is thrown away. */
const MAX_BODY_BYTES = 32 * 1024;

/**
 * Imports express, or explains how to proceed without it.
 *
 * `specifier` is injectable so a test can point at a fake, exactly as
 * loadSdk({specifier}) does in forge/agent-sdk.js.
 */
export async function loadExpress({ specifier = 'express' } = {}) {
    try {
        const module = await import(specifier);
        return module.default ?? module;
    } catch (cause) {
        throw new ServerError(
            `express could not be loaded: ${cause.message}\n`
            + 'Install it with `npm install`. The forge CLI does not need it; '
            + 'only the server does.',
        );
    }
}

/* How many trailing log lines a client may ask for. */
const DEFAULT_TAIL_LINES = 40;
const MAX_TAIL_LINES = 500;

/* `?tail=` is a string, an array when repeated, or absent. Clamped rather
 * than rejected: a bad window is not worth a 400 when a default exists, and
 * a caller asking for a million lines gets the ceiling, not the heap. */
function tailSize(raw) {
    const value = Number(Array.isArray(raw) ? raw[0] : raw);
    if (!Number.isFinite(value) || value < 1) {
        return DEFAULT_TAIL_LINES;
    }
    return Math.min(Math.floor(value), MAX_TAIL_LINES);
}

/*
 * Every route that starts a toolchain build, as it looks after the v1
 * rewriter. A build is `docker run` against the host daemon (toolchain/
 * build.sh), so on a host without one these can only fail -- after a queue
 * wait and, for the agent routes, after spending money on the agent.
 *
 * POST /api/github/task is NOT here: it edits a repository and has no build
 * step (forge/repo-task.js runs with buildBudget 0).
 */
export const BUILD_ROUTES = Object.freeze([
    /^\/api\/forge\/?$/,
    /^\/api\/forge\/local\/?$/,
    /^\/api\/surprise\/?$/,
    /^\/api\/games\/[^/]+\/remix\/?$/,
    /^\/api\/build\/?$/,
    /^\/api\/build\/repo\/?$/,
    /^\/api\/build\/project\/?$/,
    /^\/api\/studio\/ask\/?$/,
]);

export const BUILDS_OFF_MESSAGE = 'This Quovel server cannot build games: it runs on a host '
    + 'with no Docker, so the toolchain has nowhere to run. Browsing, playing and '
    + 'downloading still work.';

/** 501 not_configured for every build route: nothing is broken, it is off. */
export function buildsOffGuard() {
    return (req, res, next) => {
        if (req.method === 'POST' && BUILD_ROUTES.some((route) => route.test(req.path))) {
            fail(res, 501, BUILDS_OFF_MESSAGE, { code: API_CODES.NOT_CONFIGURED });
            return;
        }
        next();
    };
}

/**
 * @param {{
 *   repoRoot: string, queue: object, expressSpecifier?: string,
 *   streamOptions?: object, auth?: object,
 * }} input
 * @returns {Promise<object>} an Express app, not listening
 */
/*
 * Prompt 55: where games' web builds are served from, as one object the file
 * routes and the game detail both read, so the link a page is handed and the
 * route that answers it cannot disagree.
 */
export const PLAY_TICKET_TTL_S = 6 * 60 * 60;

export function playPolicy({ playOrigin = null, publicOrigin = null, signInConfigured = false, sessions = null } = {}) {
    const origin = originOf(playOrigin);
    if (origin) {
        const tickets = {
            issue: (slug) => sessions ? sessions.issue(`play:${slug}`, { maxAgeS: PLAY_TICKET_TTL_S }) : null,
            check: (slug, ticket) => Boolean(sessions)
                && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(String(ticket))
                && sessions.read(ticket) === `play:${slug}`,
        };
        return {
            mode: 'separate',
            origin,
            tickets,
            csp: playCsp({ embedder: originOf(publicOrigin) ?? "'self'" }),
            /* Public and unlisted games need no ticket; anything else does,
             * and the detail is only built for a viewer who may see it. */
            link: () => (slug, { visibility }) => {
                if (visibility === 'public' || visibility === 'unlisted') return `${origin}/play/${slug}/index.html`;
                const ticket = tickets.issue(slug);
                return ticket ? `${origin}/play/${slug}/${ticket}/index.html` : null;
            },
        };
    }
    if (signInConfigured) {
        return { mode: 'off', csp: playCsp(), link: () => () => null };
    }
    return {
        mode: 'same-origin',
        csp: playCsp(),
        link: (base) => (slug) => linkFor(base, `/play/${slug}/index.html`),
    };
}

export async function createApp({
    repoRoot,
    queue,
    expressSpecifier = 'express',
    /*
     * Prompt 44: how a `forge new --local` scaffold is recorded. Injectable
     * for one reason, learned the hard way: with the real recorder hard-wired,
     * a route test appends to this checkout's own state/sessions ledger. The
     * default IS the real one, so production is unchanged.
     */
    localRecord = recordSession,
    /* Poll and heartbeat intervals, so a test does not have to wait out the
     * real ones. See server/stream.js for the defaults. */
    streamOptions = {},
    /*
     * The loaded limits, for the admin page. Passed in rather than read here
     * so that /admin and the queue's spend pause cannot disagree about the
     * cap: index.js loads the file once and hands the same object to both.
     */
    limits = {},
    /*
     * Whether a reverse proxy in front of this is to be believed about the
     * request's scheme.
     *
     * OFF BY DEFAULT, AND THAT IS THE SECURITY-RELEVANT HALF. With it on,
     * Express trusts X-Forwarded-Proto -- so a client talking to this server
     * DIRECTLY could claim https and get a Secure cookie set over plain HTTP.
     * It is only correct when something that overwrites those headers is
     * genuinely in front, which is a fact about the deployment and not about
     * the code. docker-compose.yml turns it on because Caddy is there.
     *
     * With it OFF behind a TLS-terminating proxy, req.protocol is 'http' --
     * and auth.js:redirectUriFor builds the OAuth redirect_uri from it, so
     * GitHub would compare http://host/auth/callback against a registered
     * https:// callback and refuse. SIGN-IN SIMPLY BREAKS, reported as
     * "sign-in failed". The unfurl canonical in /game.html has the same bug
     * with smaller consequences: an http:// URL published to crawlers.
     */
    trustProxy = false,
    /*
     * The identity provider and the session signer, injected the way the
     * queue is -- and there is deliberately NO environment variable that can
     * select a stub in its place. server/index.js builds the real GitHub
     * provider or none at all; a test passes a fake in here.
     *
     * Omitted means no provider configured, which is NOT "no checks": it is
     * single-operator mode, and server/auth.js explains why that is safe
     * (index.js will not bind anything but loopback without a provider).
     */
    auth = {},
    /* Injectable so /api/admin/spend's "this month" can be pinned in a test.
     * See the registerAdminRoutes call below. */
    now = () => new Date(),
    /* Prompt 32: {tokens, oauth, workspaceRoot, runTask}. Injected whole for
     * the reason `auth` is -- index.js decides whether a token store exists,
     * and {} means connecting is unavailable rather than unguarded. */
    github = {},
    /* Prompt 35: injectable so a test can drive a studio session without
     * spawning one that costs $14 and takes ninety minutes. Null builds the
     * real single-slot runner. */
    studioRunner = null,
    /* Prompt 36: {device}. Injected whole, like `github` and `auth`, so a
     * test can own the device-flow clock and table. */
    patOptions = {},
    /* Prompt 36: {spawnBuild}. Injected like spawnForge is, so a route test
     * needs neither Docker nor a toolchain image. */
    buildOptions = {},
    /*
     * Prompt 37: {save, load, describe, forget} over an encrypted store, or
     * null when RETROFORGE_TOKEN_KEY is unset. Injected whole for the reason
     * `github` is -- index.js decides whether a store can exist at all, and
     * null means storing a key is unavailable rather than unguarded.
     */
    byok = null,
    /*
     * Prompt 55. `publicOrigin` is where the site is reached
     * (https://quovel.example); `playOrigin` is a SEPARATE site that serves
     * nothing but games' web builds (https://quovel-play.example), so a game
     * runs where no Quovel cookie exists. `rateLimits: false` only in tests
     * that need to hammer a route.
     */
    publicOrigin = null,
    playOrigin = null,
    rateLimits = true,
    hostCheck = null,
    /*
     * False on a host that cannot run the toolchain -- Railway, or any
     * platform without a Docker socket. Every route that would start a build
     * answers 501 not_configured, and GET /api/me says so, so the page can
     * grey out the form instead of letting somebody wait for a failure.
     * index.js reads it from QUOVEL_BUILDS. See docs/DEPLOY.md, "Railway".
     */
    buildsAvailable = true,
}) {
    const express = await loadExpress({ specifier: expressSpecifier });
    const app = express();
    const authn = createAuth({
        ...auth, publicOrigin: originOf(publicOrigin), buildsAvailable,
    });

    app.disable('x-powered-by');
    if (trustProxy) {
        /*
         * 1, not `true`. `true` trusts the leftmost X-Forwarded-For entry,
         * which the client itself can set; 1 trusts exactly one hop, which is
         * the proxy we actually put there. Compose runs Caddy adjacent to
         * this, so the hop count is known rather than guessed.
         */
        app.set('trust proxy', 1);
    }
    /*
     * Prompt 37: /api/v1, and it goes FIRST -- before the body parser, before
     * the build routes, before anything that could match.
     *
     * It rewrites `req.url` from `/api/v1/x` to `/api/x` so every route below
     * is registered exactly once and answers on both paths. Mounted anywhere
     * later and the request would already have been dispatched (or refused by
     * the 404 catch-all) against a path no route has.
     *
     * The bearer guard sits immediately behind it, so it can see the base
     * stamp. It exists because seven routes below resolve the caller with
     * `viewer()` and answer 200 to a revoked token; see server/v1.js for why
     * that is right for the website and wrong for a public API.
     */
    const signInConfigured = Boolean(auth?.sessions);
    const playHost = hostOf(playOrigin);
    /*
     * GET /healthz -- for a platform health check, and mounted BEFORE the
     * host check on purpose. Railway's checker sends Host:
     * healthcheck.railway.app, which the host guard below would answer 421,
     * and a deploy whose health check can never pass is never promoted.
     *
     * Safe to answer for any Host because it says nothing: "ok" or
     * "unavailable", no data, no cookies read. DNS rebinding is an attack on
     * what a response CONTAINS, and this one contains one word.
     *
     * It still checks something real: that games/ can be listed. On Railway
     * that directory is a link onto the volume (deploy/railway-start.sh), so
     * a volume that failed to mount fails the check instead of serving an
     * empty gallery that looks healthy.
     */
    app.get('/healthz', (req, res) => {
        try {
            readdirSync(join(repoRoot, 'games'));
            res.type('text/plain').send('ok\n');
        } catch {
            res.status(503).type('text/plain').send('unavailable\n');
        }
    });
    /* Host check: on whenever the operator named the origins, and always on
     * loopback (DNS rebinding is a loopback attack). index.js passes
     * hostCheck explicitly; a test that omits it keeps the old behaviour. */
    if (hostCheck !== null) {
        app.use(hostGuard({ allowed: [hostOf(publicOrigin), playHost], enforce: hostCheck }));
    }
    /* The play origin serves games and nothing else: no API, no pages, and
     * so no reason for a request there to ever reach a route below. */
    if (playHost) {
        app.use((req, res, next) => {
            if (String(req.headers?.host ?? '').toLowerCase() !== playHost) {
                next();
                return;
            }
            req.quovelPlayHost = true;
            if ((req.method === 'GET' || req.method === 'HEAD') && req.path.startsWith('/play/')) {
                next();
                return;
            }
            res.status(404).type('text/plain').send('This address only serves games.\n');
        });
    }
    app.use(securityHeaders({ playOrigin }));
    app.use(originGuard({
        ownOrigins: (req) => new Set([
            originOf(publicOrigin),
            originOf(`${req.protocol}://${req.get('host')}`),
        ].filter(Boolean)),
    }));
    app.use(createV1Rewriter());
    app.use(createV1BearerGuard({ principal: authn.principal }));
    /* AFTER the v1 rewriter, so /api/v1/forge and /api/forge are one path
     * here, and BEFORE every registrar, so no build route is reached. */
    if (!buildsAvailable) {
        app.use(buildsOffGuard());
    }

    const limiter = createRateLimiter({ enabled: rateLimits !== false });
    const caller = (req) => {
        const who = authn.viewer(req);
        return who ? `u:${who}` : `ip:${req.ip ?? req.socket?.remoteAddress ?? ''}`;
    };
    const limited = (method, paths, bucket) => {
        for (const path of paths) app[method](path, limiter.limit(bucket, RATE_LIMITS[bucket], caller));
    };
    limited('get', ['/auth/signin', '/auth/callback', '/github/connect', '/github/callback'], 'signin');
    limited('post', ['/api/device/code', '/api/device/token', '/api/device/approve'], 'device');
    limited('get', ['/api/device/pending'], 'device');
    limited('put', ['/api/me/key', '/api/me/key/:provider'], 'keyCheck');
    limited('post', ['/api/forge', '/api/surprise', '/api/games/:slug/remix', '/api/forge/local', '/api/github/task'], 'forge');
    limited('post', ['/api/build', '/api/build/repo', '/api/build/project'], 'build');
    limited('post', ['/api/studio/ask', '/api/studio/session'], 'studioAgent');
    limited('put', ['/api/studio/file'], 'studioSave');
    limited('delete', ['/api/tokens/current', '/api/tokens/:id'], 'tokens');

    /*
     * Prompt 36's build routes go in BEFORE the body parser, and that
     * ordering is a decision rather than a tidiness.
     *
     * POST /api/build carries a GZIPPED source tree and reads the raw stream
     * itself, with its own ceiling. Mounted after express.json it still
     * worked -- the parser's matcher only accepts `application/json`, so a
     * gzip body passed through unread -- but a client that sent the right
     * bytes under the WRONG content type got the parser first, and the answer
     * was its sentence: "the request body must be JSON of the form
     * {"prompt": "..."}". That is a confusing thing to be told about an 8 MB
     * upload of somebody's game, and it made this route's own 415 (which
     * names the format and the shape) unreachable for the likeliest mistake.
     *
     * Found by a test that asked for a 415 and got a 400.
     */
    registerBuildRoutes({
        app,
        repoRoot,
        auth: authn,
        queue,
        fail,
        now,
        /* The SAME connection store the /github routes use -- Prompt 32's
         * encrypted records -- so `forge build --from-repo` reaches the
         * repository somebody connected in a browser. Absent when connecting
         * was never configured, which that route answers by name. */
        github,
        /* The one route here that takes JSON needs its own parser, because
         * this whole block is mounted before the global one. */
        jsonBody: express.json({ limit: MAX_BODY_BYTES }),
        ...buildOptions,
    });

    app.use(express.json({ limit: MAX_BODY_BYTES }));

    /* Sign-in, the callback, sign-out and /api/me. Mounted from one line for
     * the same reason the stream handler is. */
    authn.register(app);

    /* The three routes that spend money and stamp an owner. */
    registerCreateRoutes({
        app, repoRoot, queue, auth: authn, fail,
        /* Prompt 37: who pays for the run. Both resolved per request in
         * create.js, never read from the body. */
        byok,
        isOwnerId: authn.isOwnerId,
    });

    /* Connect, pick a repo, run a task, disconnect. `sessions` comes from the
     * auth config: authn does not expose its signer. */
    registerGitHubRoutes({
        app, repoRoot, auth: authn, sessions: auth.sessions ?? null, fail, ...github,
        publicOrigin: originOf(publicOrigin),
    });

    /* The Studio workspace. Deliberately NOT spread from `github`: it reads
     * local disk and must answer with no connection configured. */
    registerStudioRoutes({ app, repoRoot, auth: authn, now, runner: studioRunner });

    /*
     * The admin page, mounted HERE -- well before express.static, which would
     * otherwise serve public/admin.html at /admin to anybody at all. See
     * server/admin.js.
     */
    registerAdminRoutes({
        app,
        repoRoot,
        auth: authn,
        limits,
        /* Forwarded so a test can pin "this month". registerAdminRoutes
         * always accepted `now`; nothing ever passed one. */
        now,
        sendPage: (res) => {
            const page = join(repoRoot, 'public', 'admin.html');
            if (!existsSync(page)) {
                fail(res, 404, 'no such endpoint: GET /admin', { code: API_CODES.NOT_FOUND });
                return;
            }
            res.type('html').send(readFileSync(page, 'utf8'));
        },
    });

    /*
     * Prompt 36: the device-code sign-in, token management, and the approval
     * page. Mounted HERE for the reason the admin page is -- express.static
     * below would otherwise serve public/device.html at /device with no route
     * of its own, and an ordering that works by coincidence is one file move
     * from not working.
     */
    registerPatRoutes({
        app, repoRoot, auth: authn, fail, ...patOptions,
    });

    /*
     * Prompt 37: bring your own Anthropic key. Beside the token routes
     * because it is the other credential a user owns, and it answers 501
     * rather than 404 when there is no RETROFORGE_TOKEN_KEY to encrypt with.
     */
    registerByokRoutes({ app, auth: authn, fail, byok, queue, isOwnerId: authn.isOwnerId });

    /*
     * Prompt 44: the AI & usage page, mounted HERE and under BOTH SPELLINGS,
     * for the reason the admin page is and in the same words.
     * `express.static`'s `extensions: ['html']` would serve public/account.html
     * at /account AND at /account.html to anybody at all -- so gating only the
     * pretty one leaves the other wide open, and this page shows one account's
     * usage and the last four characters of its API keys.
     *
     * A SESSION, NOT ADMIN: it is the user's own page. Signed out, it is a 401
     * rather than a page that renders empty and looks broken.
     */
    for (const path of ['/account', '/account.html']) {
        app.get(path, (req, res) => {
            if (!authn.requireUser(req, res)) {
                return;
            }
            const page = join(repoRoot, 'public', 'account.html');
            if (!existsSync(page)) {
                fail(res, 404, 'no such endpoint: GET /account',
                    { code: API_CODES.NOT_FOUND });
                return;
            }
            res.type('html').send(readFileSync(page, 'utf8'));
        });
    }

    /*
     * Prompt 44: the scaffold a `forge new --local` run is handed, so the
     * agent on somebody's own machine gets the same prompt and the same files
     * a server-side forge would. Registered BEFORE the stream handler below,
     * because `/api/forge/local` and `/api/forge/:slug/stream` do not collide
     * but `/api/forge/:slug` family routes are easy to shadow -- express
     * matches in registration order, and a `:slug` route registered first
     * would make `local` a game name.
     */
    registerLocalRoutes({
        app,
        repoRoot,
        auth: authn,
        fail,
        prepare: prepareFromTemplate,
        /* The same reads prepareFromTemplate gets from forge/cli.js -- the
         * catalog, CLAUDE.md and CUSTOMIZING.md off disk -- and nothing else.
         * `gitStatusPaths` returns nothing because a request handler is not
         * inspecting the server's working tree. */
        deps: {
            readFile: (at) => readFileSync(at, 'utf8'),
            gitStatusPaths: () => [],
            now: () => new Date(),
        },
        /*
         * INJECTABLE, and it had to become so the moment it was tested: with
         * the real recorder hard-wired, a route test appends to this
         * checkout's own state/sessions ledger -- which is exactly what the
         * first run of test/server/local.test.js did, six lines of it, before
         * anything noticed. A test must not write into the repo it is testing.
         */
        record: localRecord,
    });

    /* GET /api/forge/:slug/stream -- forge-log.md, live. */
    app.get('/api/forge/:slug/stream', createStreamHandler({
        repoRoot, queue, viewer: authn.viewer, ...streamOptions,
    }));

    /* One question, four routes, two files. See games.js for why it is there. */
    const mayReach = createReach({ repoRoot, queue, viewer: authn.viewer });

    /* The two routes that hand over raw bytes rather than JSON. */
    /* Where games' web builds run -- see files.js. */
    const play = playPolicy({ playOrigin, publicOrigin, signInConfigured, sessions: auth?.sessions });
    registerFileRoutes({ app, repoRoot, queue, viewer: authn.viewer, mayReach, fail, play });

    /*
     * Prompt 47: the game's own C, listed, read and zipped. The SAME
     * `mayReach` the downloads and the log use, so source is visible to
     * exactly the people who can already open the page.
     */
    registerSourceRoutes({ app, repoRoot, mayReach, fail });

    /*
     * The spec, verbatim and parsed.
     *
     * Both, because they answer different callers: a tool wants the YAML it
     * can feed to a generator, and public/docs.js wants JSON it can render
     * without carrying a parser into the browser.
     *
     * PARSED ONCE, AT BOOT, and a spec that will not parse REFUSES TO START
     * -- the same posture limits.js takes ("a missing file is an error, not
     * an unlimited server"). A server that came up serving a broken /docs
     * would be lying to every reader until somebody happened to look.
     */
    const specPath = join(repoRoot, 'docs', 'openapi.yaml');
    const specText = existsSync(specPath) ? readFileSync(specPath, 'utf8') : null;
    const spec = specText === null ? null : parseYaml(specText);

    app.get('/api/openapi.yaml', (req, res) => {
        if (specText === null) {
            fail(res, 501, 'this checkout has no docs/openapi.yaml.',
                { code: API_CODES.NOT_CONFIGURED });
            return;
        }
        /* text/yaml rather than application/yaml: the latter was
         * unregistered for most of this format's life and tools accept the
         * former. */
        res.type('text/yaml; charset=utf-8').send(specText);
    });

    app.get('/api/openapi.json', (req, res) => {
        if (spec === null) {
            fail(res, 501, 'this checkout has no docs/openapi.yaml.',
                { code: API_CODES.NOT_CONFIGURED });
            return;
        }
        res.json(spec);
    });

    /*
     * GET /api/mutations -- the twist list, so a page can name what it rolled.
     *
     * Served rather than duplicated into public/: the list is read by the
     * picker too, and two copies of twenty sentences is one copy that goes
     * stale. A malformed file is a 500 on purpose -- it is a broken checkout,
     * not a bad request, and MutationsError says which entry.
     */
    /*
     * GET /api/match is NOT mounted, and this note is here so it is not added
     * back a third time. 11f02d3 removed it because nothing calls it, and the
     * test below the fold -- test/server/v1.test.js's V1_ROUTES parity check --
     * fails on any route that is mounted and undeclared. The Prompt 55 handoff
     * was cut from a tree that still had it and brought it back; the parity
     * check caught it immediately. /api/story/shape occupies the same slot and
     * serves the same purpose for the make-a-game page.
     */

    /*
     * GET /api/story/shape?hours=5&template=stealth -- what a story of that
     * length becomes: missions, acts, and what each mission introduces. Pure
     * arithmetic (forge/story.js), so it is free, instant and needs no
     * account; the make-a-game page calls it as the length is picked.
     */
    app.get('/api/story/shape', (req, res) => {
        const template = typeof req.query.template === 'string' ? req.query.template : DEFAULT_STORY_TEMPLATE;
        const hours = Number(req.query.hours);
        try {
            res.json({
                ...storyShape({ hours, template }),
                presets: STORY_LENGTH_PRESETS,
                templates: Object.keys(STORY_TEMPLATES),
                labels: Object.fromEntries(Object.entries(STORY_TEMPLATES).map(([k, v]) => [k, v.label])),
            });
        } catch (cause) {
            if (!(cause instanceof StoryError)) throw cause;
            fail(res, 400, cause.message, { code: API_CODES.BAD_REQUEST });
        }
    });

    app.get('/api/mutations', (req, res) => {
        res.json({ mutations: loadMutations({ repoRoot }) });
    });

    /* GET /api/games -- straight off the game.json files, newest first, and
     * only the ones this caller may list. The filter lives inside
     * listGameSummaries because BOTH of its sources need it: the rows on disk
     * and the rows for jobs that have no directory yet. */
    app.get('/api/games', (req, res) => {
        res.json({
            games: listGameSummaries({
                repoRoot,
                jobs: queue.activeJobs(),
                viewer: authn.viewer(req),
                base: apiBase(req),
            }),
        });
    });

    /*
     * GET /api/games/:slug/log?tail=N -- the end of forge-log.md, as JSON.
     *
     * The SSE stream is for a build that is HAPPENING; this is for one that
     * already failed, which should not need an EventSource, a replay from
     * byte zero and an idle timeout. It also keeps index.html's standing
     * promise of a "Read the full log" button.
     *
     * `tail` is a WINDOW, not a read limit: createTail is a forward cursor,
     * so one read returns the file and the last N are sliced off the end.
     * `truncated` and `total` go in the body because a panel silently showing
     * the last 40 of 706 lines is lying by omission.
     */
    app.get('/api/games/:slug/log', (req, res) => {
        const { slug } = req.params;
        if (!isValidSlug(slug)) {
            fail(res, 404, 'no such game', { code: API_CODES.NOT_FOUND });
            return;
        }

        const dir = gameDir(repoRoot, slug);
        if (!existsSync(dir)) {
            fail(res, 404, 'no such game', { code: API_CODES.NOT_FOUND });
            return;
        }
        /*
         * The log is the most quotable thing a game has: forge writes the
         * prompt into the header verbatim and the whole instruction payload
         * into the body, so this route hands over up to 500 lines of what
         * somebody typed. Note the 404 matches the one above exactly -- the
         * `200 {hasLog: false}` answer further down is itself an existence
         * oracle, and it must not be reachable for a game that is not yours.
         */
        if (!mayReach(slug, req)) {
            fail(res, 404, 'no such game', { code: API_CODES.NOT_FOUND });
            return;
        }

        const wanted = tailSize(req.query.tail);
        const { exists, lines } = createTail({ path: logPath(repoRoot, slug) }).read();

        if (!exists) {
            /*
             * 200 with an empty list, not a 404. The game is real and the
             * answer "this one has no log" is a fact about it, not a missing
             * resource -- and `hasLog` on the detail endpoint already told the
             * client to expect that.
             */
            res.json({ slug, lines: [], total: 0, truncated: false, hasLog: false });
            return;
        }

        const total = lines.length;
        res.json({
            slug,
            lines: lines.slice(-wanted),
            total,
            truncated: total > wanted,
            hasLog: true,
        });
    });

    app.get('/api/games/:slug', (req, res) => {
        const { slug } = req.params;
        /*
         * An unparseable slug is a 404 rather than a 400: there is no such
         * game, which is the same answer as for a well-formed name that was
         * never forged, and saying "bad slug" would confirm the shape of
         * names that do exist.
         */
        if (!isValidSlug(slug)) {
            fail(res, 404, 'no such game', { code: API_CODES.NOT_FOUND });
            return;
        }

        const detail = readGameDetail({
            repoRoot,
            slug,
            base: apiBase(req),
            playLink: play.link(apiBase(req)),
            job: queue.job(slug),
            /* Every live job, not just this game's: what bumps THIS game's
             * remix count is a queued remix OF it, which is a different job
             * entirely. Passing only queue.job(slug) is how the listing and
             * the detail endpoint came to disagree in the first place. */
            jobs: queue.activeJobs(),
            /* Null for a game this caller may not see, which every caller
             * below already turns into a 404 -- the right answer, because a
             * 403 would confirm the game exists. */
            viewer: authn.viewer(req),
        });
        if (!detail) {
            fail(res, 404, 'no such game', { code: API_CODES.NOT_FOUND });
            return;
        }
        res.json(detail);
    });

    /*
    /*
     * GET /game.html?slug=... -- the same file, with per-game unfurl tags.
     *
     * BEFORE express.static, deliberately: it is the only way a shared game
     * link can preview as that game, since a scraper never runs the fetch
     * that sets the title. See server/unfurl.js for the whole argument.
     *
     * Every refusal path calls next(): a bad slug is the client's problem to
     * report, not a 500. */
    const gamePage = join(repoRoot, 'public', 'game.html');
    app.get('/game.html', (req, res, next) => {
        const slug = typeof req.query.slug === 'string' ? req.query.slug : '';
        if (!slug || !isValidSlug(slug) || !existsSync(gamePage)) {
            /* No slug, a bad one, or no such file: let express.static serve
             * the page unchanged and let the client say "no such game". */
            next();
            return;
        }

        /*
         * THE WORST LEAK ON THE LIST, AND THE QUIETEST FIX.
         *
         * This route server-renders the game's title and a description that
         * falls back to the PROMPT into <head>, which is the one place game
         * data reaches a client that never runs JavaScript -- every crawler,
         * every chat link preview, every scraper. An unguarded version
         * publishes a private game's prompt to anybody who shares the URL.
         *
         * The fix is one argument, and then the EXISTING next() does exactly
         * the right thing. I expected to need an explicit 404 here and that
         * would have been a mistake: next() serves the unchanged static page,
         * whose client-side fetch then gets a 404 from /api/games/:slug and
         * renders "no such game" -- which is byte-for-byte what a slug that
         * never existed produces. A 404 from this route would instead make a
         * private game DISTINGUISHABLE from a nonexistent one, turning the
         * refusal into the existence oracle it was supposed to close.
         *
         * So: no injected tags, no og:type flip to `article`, no title. The
         * page a stranger gets for somebody's private game is the page they
         * get for a game nobody ever forged.
         */
        let detail = null;
        try {
            detail = readGameDetail({
                repoRoot, slug, job: queue.job(slug), viewer: authn.viewer(req),
            });
        } catch {
            next();
            return;
        }
        if (!detail) {
            next();
            return;
        }

        let html;
        try {
            html = readFileSync(gamePage, 'utf8');
        } catch {
            next();
            return;
        }

        const canonical =
            `${req.protocol}://${req.get('host')}/game.html`
            + `?slug=${encodeURIComponent(slug)}`;

        res.type('html').send(injectUnfurl({ html, detail, canonical }));
    });

    /*
     * PATCH /api/games/:slug/visibility {visibility} -- the only route in
     * this repository that changes something already on disk.
     *
     * There was no PUT, PATCH or DELETE anywhere before this, and `forge
     * recount` was the only code path that rewrote a record. Two consequences
     * worth naming rather than discovering:
     *
     *   1. It is the first route where a forged cross-site request would
     *      change stored state rather than spend money. What stops one is the
     *      SameSite=Lax session cookie plus the fact that a browser cannot
     *      send `content-type: application/json` cross-origin without a
     *      preflight that has no CORS headers to satisfy it. See auth.js.
     *   2. The read-modify-write is lineage.js's idiom exactly -- spread the
     *      record off disk and override one key -- because writeGameJson
     *      rewrites the whole file and a field it forgot to carry over would
     *      be destroyed by a visibility toggle.
     */
    app.patch('/api/games/:slug/visibility', (req, res) => {
        const { slug } = req.params;
        /*
         * THE `publish` SCOPE, and this is the route it exists for.
         *
         * Making a game public is the one thing a terminal can do that
         * strangers see, which is why Prompt 36 gives it a scope of its own --
         * `forge login --scope forge` is meant to mint a credential that can
         * spend money on games and cannot put one in front of anybody.
         *
         * It was MISSING here until an end-to-end test ran the real binary
         * with a forge-only token and watched `forge publish` succeed. A scope
         * that is granted, displayed on the approval page, listed by `forge
         * tokens` and checked NOWHERE is worse than no scope at all: it is a
         * promise the product does not keep. A session is unaffected -- see
         * auth.js, scopes narrow a token rather than describe a person.
         */
        const who = authn.requireUser(req, res, { scope: 'publish' });
        if (!who) {
            return;
        }
        if (!isValidSlug(slug)) {
            fail(res, 404, 'no such game', { code: API_CODES.NOT_FOUND });
            return;
        }

        const asked = req.body?.visibility;
        if (!VISIBILITY_LEVELS.includes(asked)) {
            fail(res, 400, `visibility must be one of ${VISIBILITY_LEVELS.join(', ')}`,
                { code: API_CODES.BAD_REQUEST });
            return;
        }

        const dir = gameDir(repoRoot, slug);
        const { record, error } = readGameJson(dir);
        const own = ownership({ record, job: queue.job(slug) });

        /*
         * 404, not 403, and the same one a missing game gets -- for a game
         * this caller cannot even see. Below that, a game they CAN see but do
         * not own is a 403, because its existence is not a secret from them.
         */
        if (!existsSync(dir) || !canReach(own, who)) {
            fail(res, 404, 'no such game', { code: API_CODES.NOT_FOUND });
            return;
        }
        if (!canChange(own, who)) {
            fail(res, 403, own.owner === null
                /*
                 * The committed game is exactly this: no record at all, so
                 * nothing to hold an owner, and nothing a reconcile will
                 * invent for it. Said plainly rather than as a bare refusal,
                 * because "you do not own this" would be misleading when the
                 * truth is that nobody does.
                 */
                ? `"${slug}" has no owner -- it was forged before games recorded one, `
                  + 'so its visibility cannot be changed. Forge it again to own it.'
                : 'That is not your game.', { slug, code: API_CODES.NOT_YOURS });
            return;
        }
        if (error || !record) {
            fail(res, 409,
                `"${slug}" has no readable game.json, so there is nowhere to store this.`,
                { slug, code: API_CODES.SLUG_TAKEN });
            return;
        }

        try {
            const written = writeGameJson({ dir, ...record, visibility: asked });
            res.json({ slug, visibility: written.visibility, mine: true });
        } catch (cause) {
            /* A record this cannot be stored in -- a hand-edited status, most
             * likely. The same class whyNotWritable() refuses for, and worth
             * the sentence rather than a 500. */
            fail(res, 409, `"${slug}" cannot be updated: ${cause.message}`,
                { slug, code: API_CODES.SLUG_TAKEN });
        }
    });

    /* The front end. Four pages as of Prompt 24; /about resolves through
     * `extensions` without a route of its own. */
    app.use(express.static(join(repoRoot, 'public'), { extensions: ['html'] }));

    app.use((req, res) => {
        if (req.path.startsWith('/api/') || req.path.startsWith('/downloads/')) {
            /*
             * originalUrl, not req.path: the v1 rewriter above has already
             * turned `/api/v1/nope` into `/api/nope`, and telling somebody
             * their `/api/nope` is wrong when they asked for `/api/v1/nope`
             * sends them looking in the wrong place. The rewrite is an
             * implementation detail and this is the one line that would
             * otherwise leak it.
             */
            fail(res, 404,
                `no such endpoint: ${req.method} ${req.originalUrl.split('?')[0]}`,
                { code: API_CODES.NOT_FOUND });
            return;
        }
        /* A browser asking for a page gets a real page; everything else
         * (curl, fetch with the default Accept) keeps the plain answer. */
        const page = join(repoRoot, 'public', '404.html');
        if (req.method === 'GET' && (req.headers.accept ?? '').includes('text/html')
                && existsSync(page)) {
            res.status(404).type('html').send(readFileSync(page, 'utf8'));
            return;
        }
        res.status(404).type('text/plain').send('not found\n');
    });

    /* Four arguments, or Express treats it as ordinary middleware. */
    app.use((error, req, res, next) => {
        if (res.headersSent) {
            next(error);
            return;
        }
        /* A body that is not JSON, or is over the cap. */
        if (error?.type === 'entity.parse.failed' || error?.type === 'entity.too.large') {
            fail(res, 400, 'the request body must be JSON of the form {"prompt": "..."}',
                { code: API_CODES.BAD_REQUEST });
            return;
        }
        process.stderr.write(`server: unhandled ${error?.stack ?? error}\n`);
        fail(res, 500, 'something went wrong on the server',
            { code: API_CODES.SERVER_ERROR });
    });

    return app;
}
