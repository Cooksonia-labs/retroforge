#!/usr/bin/env node
/*
 * index.js -- the one socket, and the only file that opens it.
 *
 *     node server/index.js          (or: npm start)
 *
 * Everything else in server/ is a function that takes its dependencies, so
 * this is the only place that reads the environment, binds a port, or
 * installs a signal handler.
 *
 * IT DOES NOT RUN ON IMPORT. forge/cli.js calls main() at module scope, and
 * forge/list.js exists as a separate module purely because of it: "a test
 * that imported it to check the table would execute the CLI". Same trap, so
 * start() is exported and only called when this file IS the entry point.
 *
 * Environment:
 *     PORT             default 3000
 *     HOST             default 127.0.0.1 -- loopback, because this serves an
 *                      endpoint that spawns a process that spends money, and
 *                      binding 0.0.0.0 should be a decision somebody makes
 *                      out loud rather than a default they inherit
 *     FORGE_HEADLESS   1 to drive the agent with `claude -p` (see queue.js)
 *
 *     TRUST_PROXY       1 when a reverse proxy terminates TLS in front of
 *                      this, which makes X-Forwarded-Proto believed. Required
 *                      behind Caddy or sign-in breaks; wrong without one.
 *
 *     RETROFORGE_ADMINS     comma-separated identity strings ("github:583231")
 *                           allowed to open /admin. Unset means the local
 *                           operator only, which on a server with a sign-in
 *                           provider means NOBODY -- see readAuth().
 *
 *     GITHUB_CLIENT_ID      } all three together, or none of them. Set, and
 *     GITHUB_CLIENT_SECRET  } strangers sign in with GitHub and every game
 *     SESSION_SECRET        } has an owner. Unset, and this server has one
 *                             user -- whoever is at the keyboard -- which it
 *                             will only agree to be on loopback. See
 *                             readAuth() below for why that refusal exists.
 *
 * Everything forge itself reads -- FORGE_MODEL, FORGE_MAX_USD,
 * FORGE_CLAUDE_CMD, ANTHROPIC_API_KEY, RETROFORGE_IMAGE -- is inherited by
 * the child untouched, so the server adds no configuration of its own on
 * top of the CLI's.
 *
 * Prompt 26 looked like it would have to break that, and did not. "Max build
 * minutes per run" from server/limits.json is enforced by this server killing
 * its own child, not by a new knob passed down -- there is no whole-run
 * ceiling in forge to configure, only four separate 30-minute ones. What DOES
 * travel to the child is `--owner` and `--visibility`, as argv, because those
 * are per-request values and this file's rule is about per-OPERATOR ones.
 */

import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { createApp } from './app.js';
import { createQueue } from './queue.js';
import { createEpochStore } from './session-epochs.js';
import { createSessions, githubProvider } from './auth.js';
import { KEY_ENV, createTokenStore, parseTokenKey } from './github-tokens.js';
import {
    BYOK_DIR, createByokStore, parseTokenKey as parseByokKey,
} from './byok.js';
import { repoTask } from '../forge/repo-task.js';
import { loadLimits } from './limits.js';
import { PAT_DIR, createPatStore } from './pat.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const DEFAULT_PORT = 3000;
const DEFAULT_HOST = '127.0.0.1';
/* 32 hex characters is 128 bits. Short enough to type, long enough that
 * guessing it is not a strategy. */
const MIN_SESSION_SECRET = 32;
/* Long enough for a build to notice SIGTERM, short enough that Ctrl-C feels
 * like Ctrl-C. */
const SHUTDOWN_GRACE_MS = 2000;

export class StartupError extends Error {}

/*
 * QUOVEL_BUILDS=off for a host with no Docker daemon (Railway). Unset or any
 * other value means on, so an existing deployment changes nothing. A typo
 * that meant "off" leaves builds ON and they fail at `docker run` -- loud,
 * which is the right direction to be wrong in for a switch that hides a
 * feature.
 */
export function readBuilds(env = process.env) {
    const value = (env.QUOVEL_BUILDS ?? '').trim().toLowerCase();
    return !['off', '0', 'false', 'no'].includes(value);
}

/* Loopback, by any of the three spellings a person might use. */
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

/**
 * The identity provider, or none, and a refusal if "none" would be unsafe.
 *
 * THIS IS THE ONE DECISION THAT MAKES SINGLE-OPERATOR MODE DEFENSIBLE.
 *
 * With no GitHub credentials configured the server has exactly one user --
 * whoever is at the keyboard -- and that is the right answer for a clean
 * clone: `npm start` keeps working, smoke.sh keeps working, and nobody has to
 * register an OAuth app to try the repository. On loopback the claim is
 * simply true.
 *
 * Bound to anything else it is false, and dangerously so: every stranger on
 * the network would arrive already holding the operator's identity, able to
 * read every private game and spend from their allowance. So it is refused by
 * name rather than written down as a footgun. This file's own header asked for
 * exactly this -- "binding 0.0.0.0 should be a decision somebody makes out
 * loud rather than a default they inherit" -- and a decision made out loud is
 * one you have to configure a provider for.
 */
export function readAuth({ env = process.env, host = DEFAULT_HOST, stateRoot = REPO_ROOT } = {}) {
    const clientId = env.GITHUB_CLIENT_ID;
    /*
     * Who may open /admin. Comma-separated identity strings, exactly as they
     * appear in a game's `owner` field -- "github:583231", not a login.
     *
     * Unset means the default in createAuth, [LOCAL_OWNER], which is right in
     * both directions: a single-operator server needs no configuration, and a
     * server with a provider matches nobody until this is set, so forgetting
     * it locks the operator out rather than letting strangers in.
     */
    const admins = (env.RETROFORGE_ADMINS ?? '')
        .split(',')
        .map((id) => id.trim())
        .filter((id) => id !== '');
    const clientSecret = env.GITHUB_CLIENT_SECRET;
    const secret = env.SESSION_SECRET;

    if (!clientId && !clientSecret) {
        if (!LOOPBACK.has(host)) {
            throw new StartupError(
                `refusing to bind ${host} with no sign-in configured.\n`
                + 'Without GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET this server has one '
                + 'user -- whoever is at the keyboard -- so every request from the network '
                + "would arrive holding that user's games and daily allowance.\n"
                + 'Either set those two plus SESSION_SECRET, or leave HOST at 127.0.0.1.',
            );
        }
        return admins.length > 0 ? { admins } : {};
    }

    /* One without the other is a half-finished setup, and the failure it
     * produces at the callback is far from the cause. */
    if (!clientId || !clientSecret) {
        throw new StartupError(
            'GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET must both be set, or neither',
        );
    }
    if (!secret || secret.length < MIN_SESSION_SECRET) {
        throw new StartupError(
            `SESSION_SECRET must be at least ${MIN_SESSION_SECRET} characters when a `
            + 'sign-in provider is configured -- it is what signs session cookies, and a '
            + 'guessable one lets anybody mint a session for anybody.\n'
            + 'Generate one with: node -e "console.log(require(\'crypto\')'
            + '.randomBytes(32).toString(\'hex\'))"',
        );
    }

    return {
        /* Prompt 55: epochs make "sign out everywhere" possible. */
        sessions: createSessions({ secret, epochs: createEpochStore({ dir: join(stateRoot, 'state') }) }),
        provider: githubProvider({ clientId, clientSecret }),
        ...(admins.length > 0 ? { admins } : {}),
        /*
         * Secure cookies off on loopback, on everywhere else. A Secure cookie
         * is never stored over plain HTTP, so forcing it on would silently
         * break sign-in for somebody running this locally with a provider --
         * and leaving it off in production would put the session on the wire.
         */
        secure: !LOOPBACK.has(host),
    };
}

/**
 * The GitHub connection config, or an empty object meaning "unavailable".
 *
 * A SIBLING OF readAuth RATHER THAN PART OF IT, because the two answer
 * different questions and fail differently. readAuth decides who may sign in
 * and REFUSES to start when half-configured, because a server with a client id
 * and no secret is broken in a way that only shows up at a callback. This
 * decides whether a signed-in user may additionally connect a repository, and
 * being unconfigured is a perfectly good state: the gallery serves, sign-in
 * works, forging works, and the Connect panel says what to set.
 *
 * So the only thing here that throws is a MALFORMED key, which parseTokenKey
 * raises -- a typo must not read as "not configured", or an operator goes
 * looking for a variable they already set.
 *
 * @returns {{tokens?: object, oauth?: object, workspaceRoot?: string, runTask?: Function}}
 */
export function readGitHub({ env = process.env, repoRoot = REPO_ROOT, auth = {} } = {}) {
    /* Nothing to connect per account without accounts. */
    if (!auth.sessions) {
        return {};
    }

    /* Throws on a malformed key; null when simply unset. */
    const key = parseTokenKey(env[KEY_ENV]);
    if (!key) {
        return {};
    }

    return {
        tokens: createTokenStore({ dir: join(repoRoot, 'state', 'connections'), key }),
        oauth: {
            clientId: env.GITHUB_CLIENT_ID,
            clientSecret: env.GITHUB_CLIENT_SECRET,
        },
        workspaceRoot: join(repoRoot, 'workspace'),
        runTask: repoTask,
        secure: !LOOPBACK.has(env.HOST || DEFAULT_HOST),
    };
}

/**
 * The BYOK key store, or null meaning "nobody can store a key here".
 *
 * A sibling of readGitHub for the same reasons, and it shares the same
 * RETROFORGE_TOKEN_KEY -- which is on purpose rather than for convenience.
 * Both are credentials this server has to be able to RECOVER in order to use
 * them, which is exactly the property that distinguishes them from Prompt
 * 36's access tokens (stored as sha256, never recovered, no key needed). A
 * second variable would mean two things to rotate, two ways to be half
 * configured, and one more line in .env.example that an operator can skip.
 *
 * UNLIKE readGitHub this does NOT require sessions. A single-operator server
 * -- no provider, loopback only -- has exactly one user who may perfectly
 * well want their runs on their own key rather than on whatever the shell
 * exported. Requiring accounts for that would make the single-operator case
 * the only one that cannot choose how it pays.
 */
export function readByok({ env = process.env, repoRoot = REPO_ROOT } = {}) {
    /* Throws on a malformed key; null when simply unset. */
    const key = parseByokKey(env[KEY_ENV]);
    if (!key) {
        return null;
    }
    return createByokStore({ dir: join(repoRoot, BYOK_DIR), key });
}

function readPort(raw) {
    if (raw === undefined || raw === '') {
        return DEFAULT_PORT;
    }
    const port = Number(raw);
    /* A typo in PORT should say so, not silently bind a random port -- 0 is
     * a real request for one, and is how the tests bind. */
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
        throw new StartupError(`PORT must be a number from 0 to 65535, not ${JSON.stringify(raw)}`);
    }
    return port;
}

/**
 * Prompt 55: where the site and its games are reached.
 *
 *   QUOVEL_PUBLIC_ORIGIN  https://quovel.example -- the site. Sign-in
 *                         callbacks are built from it, and requests for any
 *                         other host name are refused (DNS rebinding).
 *   QUOVEL_PLAY_ORIGIN    https://quovel-play.example -- a SEPARATE site
 *                         that serves games' web builds and nothing else. It
 *                         must be a different registrable domain, not a
 *                         subdomain: a subdomain is "same-site" to the
 *                         session cookie's SameSite rule.
 *
 * Signed in and off loopback, the public origin is required: without it the
 * server would trust whatever Host a client sent. With no play origin there,
 * browser play is switched off rather than run where it could reach a session.
 *
 * @returns {{publicOrigin: string|null, playOrigin: string|null, warnings: string[]}}
 */
export function readOrigins({ env = process.env, host = DEFAULT_HOST, signIn = false } = {}) {
    const parse = (name) => {
        const raw = env[name];
        if (raw === undefined || raw === '') return null;
        let url;
        try {
            url = new URL(raw);
        } catch {
            throw new StartupError(`${name} must be an origin like https://example.com, not ${JSON.stringify(raw)}`);
        }
        if (url.pathname !== '/' || url.search || url.hash || !/^https?:$/.test(url.protocol)) {
            throw new StartupError(`${name} must be just a scheme and host, like https://example.com -- got ${JSON.stringify(raw)}`);
        }
        return url.origin;
    };
    const publicOrigin = parse('QUOVEL_PUBLIC_ORIGIN');
    const playOrigin = parse('QUOVEL_PLAY_ORIGIN');
    const warnings = [];
    if (signIn && !LOOPBACK.has(host) && !publicOrigin) {
        throw new StartupError(
            'QUOVEL_PUBLIC_ORIGIN must be set when sign-in is on and the server is not on loopback.\n'
            + 'It is the address people use (https://quovel.example). Without it, sign-in callbacks and '
            + 'the host check would trust whatever Host header a client sent. See docs/SECURITY.md.',
        );
    }
    if (playOrigin && !publicOrigin) {
        throw new StartupError('QUOVEL_PLAY_ORIGIN needs QUOVEL_PUBLIC_ORIGIN too: games are framed only by the site.');
    }
    if (playOrigin && publicOrigin && registrable(playOrigin) === registrable(publicOrigin)) {
        throw new StartupError(
            'QUOVEL_PLAY_ORIGIN must be a different site from QUOVEL_PUBLIC_ORIGIN, not a subdomain of it '
            + `(${playOrigin} vs ${publicOrigin}): a subdomain counts as the same site for the session cookie. `
            + 'See docs/SECURITY.md.',
        );
    }
    if (signIn && !playOrigin) {
        warnings.push('browser play is OFF: set QUOVEL_PLAY_ORIGIN to a separate domain to turn it on (docs/SECURITY.md)');
    }
    return { publicOrigin, playOrigin, warnings };
}

/*
 * The last two labels of a host name -- a deliberate under-approximation of
 * the public suffix list (it treats example.co.uk as "co.uk"). It errs toward
 * calling two origins the same site, which refuses a setup rather than
 * allowing an unsafe one.
 */
function registrable(origin) {
    const hostname = new URL(origin).hostname;
    if (/^[\d.]+$/.test(hostname) || hostname.includes(':')) return hostname;
    return hostname.split('.').slice(-2).join('.');
}

/**
 * Builds the queue and the app and starts listening.
 *
 * @returns {Promise<{server: object, queue: object, port: number, close: Function}>}
 */
export async function start({
    repoRoot = REPO_ROOT,
    port = readPort(process.env.PORT),
    host = process.env.HOST || DEFAULT_HOST,
    log = (line) => process.stdout.write(`${line}\n`),
    env = process.env,
} = {}) {
    const limits = loadLimits({ repoRoot });
    const auth = {
        ...readAuth({ env, host, stateRoot: repoRoot }),
        /*
         * Prompt 36. ALWAYS built, unlike the GitHub connection store beside
         * it: this one needs no key and no configuration, because a personal
         * access token is stored as a hash and there is nothing to decrypt.
         *
         * That is the whole reason it is not a readSomething() that can
         * return {} -- a `forge login` that worked only on a configured
         * server would not work on a clean checkout, which is exactly the
         * machine Prompt 36's done-when describes.
         */
        tokens: createPatStore({ dir: join(repoRoot, PAT_DIR) }),
    };
    const github = readGitHub({ env, repoRoot, auth });
    const byok = readByok({ env, repoRoot });

    const queue = createQueue({
        repoRoot,
        maxQueued: limits.maxQueued,
        runsPerDay: limits.forgeRunsPerUserPerDay,
        storedPerUser: limits.maxStoredGamesPerUser,
        maxBuildMs: limits.maxBuildMinutesPerRun * 60_000,
        monthlyCapCents: limits.monthlySpendCapUsdCents,
        /* Prompt 37: read at spawn time to decide whose key a run spends. */
        byok,
    });
    const origins = readOrigins({ env, host, signIn: Boolean(auth.sessions) });
    for (const line of origins.warnings) log(`server: ${line}`);
    const app = await createApp({
        repoRoot, queue, auth, limits, github, byok,
        publicOrigin: origins.publicOrigin,
        playOrigin: origins.playOrigin,
        /* DNS rebinding: always checked on loopback; checked everywhere once
         * the operator has named the origins. */
        hostCheck: LOOPBACK.has(host) || Boolean(origins.publicOrigin),
        /*
         * Set by docker-compose.yml, where Caddy terminates TLS in front of
         * this. Without it the OAuth redirect_uri is built with an http://
         * scheme and GitHub refuses the exchange -- see createApp.
         */
        trustProxy: env.TRUST_PROXY === '1',
        buildsAvailable: readBuilds(env),
    });
    if (!readBuilds(env)) {
        log('server: QUOVEL_BUILDS=off -- build routes answer 501; browsing and downloads work');
    }
    const server = app.listen(port, host);

    await new Promise((resolve, reject) => {
        server.once('listening', resolve);
        server.once('error', (cause) => reject(
            cause.code === 'EADDRINUSE'
                ? new StartupError(
                    `port ${port} is already in use -- stop whatever is on it, `
                    + 'or start this with a different PORT',
                )
                : cause,
        ));
    });

    const actual = server.address().port;

    /*
     * Stop listening, then kill the build. In that order: a new request
     * arriving between the two would be accepted by a server that is about
     * to go away.
     *
     * The child is killed rather than detached. The requirement is that
     * killing the server must not CORRUPT a game folder, and game.json being
     * written last and atomically already guarantees that -- a killed run
     * leaves a folder with a log and no record, which games.js reports as
     * `interrupted`. An orphaned build would keep writing into a directory
     * nothing was tracking.
     */
    function close() {
        return new Promise((resolve) => {
            server.close(() => {
                queue.stop({ grace: SHUTDOWN_GRACE_MS, onExit: resolve });
            });
            /* Idle keep-alive sockets would otherwise hold close() open. */
            server.closeIdleConnections?.();
        });
    }

    return { server, queue, port: actual, close };
}

async function main() {
    let started;
    try {
        started = await start();
    } catch (cause) {
        if (cause instanceof StartupError) {
            process.stderr.write(`server: ${cause.message}\n`);
            process.exitCode = 1;
            return;
        }
        throw cause;
    }

    const { port, queue, close } = started;
    process.stdout.write(`server: listening on http://${process.env.HOST || DEFAULT_HOST}:${port}\n`);
    process.stdout.write('server: POST /api/forge {"prompt":"..."} to forge a game\n');

    let stopping = false;
    for (const signal of ['SIGINT', 'SIGTERM']) {
        process.on(signal, () => {
            if (stopping) {
                /* A second Ctrl-C means they want out now. */
                process.exit(130);
            }
            stopping = true;
            const running = queue.running;
            process.stdout.write(running
                ? `\nserver: stopping -- "${running.slug}" will be left unfinished, `
                    + 'with its log and no game.json\n'
                : '\nserver: stopping\n');
            close().then(() => process.exit(0));
        });
    }
}

/* Only when invoked directly, never on import. */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    await main();
}
