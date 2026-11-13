/*
 * Which routes require which scope -- as an INVENTORY, not a sample.
 *
 * WHY THIS FILE EXISTS. The three scopes were granted at login, displayed on
 * the approval page, listed by `forge tokens` and checked on exactly ONE
 * route. `publish` was caught by an end-to-end test that ran the real binary
 * and watched a forge-only token publish a game; `forge` survived the same
 * mutation afterwards, because nothing tested it either. A scope that is
 * promised everywhere and enforced nowhere is worse than no scope at all.
 *
 * So this is driven off a TABLE of every route that spends money or is
 * outward-facing, and each row is checked three ways:
 *
 *   a token WITHOUT the scope  -> 403 scope_required, naming the scope
 *   a token WITH it            -> not that refusal          (the control)
 *   a browser SESSION          -> not that refusal          (the other control)
 *
 * The two controls are what stop this passing against a server that had
 * simply started refusing everything -- which is the failure mode a
 * refusals-only suite cannot see.
 *
 * The table is the point. A fourth route that spends money and is missing
 * from it is still unguarded, so adding one here is the cheap half of adding
 * one at all.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createApp, loadExpress } from '../../server/app.js';
import { SESSION_COOKIE, createSessions } from '../../server/auth.js';
import { PAT_SCOPES, createPatStore } from '../../server/pat.js';
import { MANIFEST_CONTENT_TYPE } from '../../server/manifest.js';

let expressAvailable = true;
try {
    await loadExpress();
} catch {
    expressAvailable = false;
}

const ALICE = 'test:alice';
const SECRET = 'a-test-session-secret-at-least-32-chars';

const stubProvider = {
    name: 'test',
    authorizeUrl: () => 'https://example.test/authorize',
    exchange: async () => ALICE,
};

/**
 * EVERY ROUTE WITH A SCOPE, and what it is.
 *
 * `body` is sent as JSON unless `gzip` says otherwise. A route is listed here
 * because it spends money (`forge`), consumes this machine's compute
 * (`build`), or is seen by strangers (`publish`).
 */
const GUARDED = [
    /* forge: every one of these is the same agent run with a different
     * prompt, and every one of them costs real Claude tokens. */
    {
        scope: 'forge',
        method: 'POST',
        path: '/api/forge',
        body: { prompt: 'a game about sharks' },
    },
    {
        scope: 'forge',
        method: 'POST',
        path: '/api/games/some-parent/remix',
        body: { prompt: 'twice as fast' },
    },
    {
        scope: 'forge',
        method: 'POST',
        path: '/api/surprise',
        body: {},
    },
    /* build: no agent and no money, but it is this machine's compiler. */
    {
        scope: 'build',
        method: 'POST',
        path: '/api/build',
        gzip: { files: [{ path: 'Makefile', base64: Buffer.from('all:\n').toString('base64') }] },
    },
    {
        scope: 'build',
        method: 'POST',
        path: '/api/build/repo',
        body: { repo: 'octocat/hello-world' },
    },
    /* publish: the one thing a terminal can do that strangers see. */
    {
        scope: 'publish',
        method: 'PATCH',
        path: '/api/games/a-game/visibility',
        body: { visibility: 'public' },
    },
];

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-scopes-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const name of ['games', 'dist', 'public', 'server', 'forge']) {
        mkdirSync(join(dir, name), { recursive: true });
    }
    writeFileSync(join(dir, 'server', 'limits.json'), JSON.stringify({
        version: 1,
        forgeRunsPerUserPerDay: 5,
        maxStoredGamesPerUser: 20,
        maxQueued: 20,
        maxBuildMinutesPerRun: 60,
        monthlySpendCapUsdCents: 5000,
    }));
    /* The real twist list, which /api/surprise reads. */
    writeFileSync(join(dir, 'forge', 'mutations.json'), JSON.stringify({
        version: 1,
        mutations: [{ id: 'at-night', text: 'but at night' }],
    }));
    return dir;
}

async function serve() {
    const repoRoot = scratch();
    const tokens = createPatStore({ dir: join(repoRoot, 'state', 'tokens') });
    const sessions = createSessions({ secret: SECRET });

    const app = await createApp({
        repoRoot,
        queue: {
            enqueue: () => ({ slug: 'a-forged-game', position: 0 }),
            enqueueBuild: () => ({ id: 'build_0123456789abcdef', position: 0 }),
            job: () => null,
            buildJob: () => null,
            activeJobs: () => [],
            position: () => null,
        },
        auth: { tokens, sessions, provider: stubProvider },
        /* Connecting is configured, so /api/build/repo reaches its scope check
         * rather than stopping at the 501 for an unconfigured server. */
        github: { tokens: { connection: () => ({ connected: true }) } },
        buildOptions: { spawnBuild: () => { throw new Error('unreachable'); } },
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    const { port } = server.address();

    const send = (route, headers) => fetch(`http://127.0.0.1:${port}${route.path}`, {
        method: route.method,
        headers: {
            'content-type': route.gzip ? MANIFEST_CONTENT_TYPE : 'application/json',
            ...headers,
        },
        body: route.gzip
            ? gzipSync(Buffer.from(JSON.stringify(route.gzip)))
            : JSON.stringify(route.body ?? {}),
    });

    return {
        tokens,
        asToken: (route, token) => send(route, { authorization: `Bearer ${token}` }),
        asSession: (route) => send(route, {
            cookie: `${SESSION_COOKIE}=${encodeURIComponent(sessions.issue(ALICE))}`,
        }),
    };
}

/* ------------------------------------------------------------- the table */

test('the table covers every scope the server issues', () => {
    /*
     * The zero guard, in the shape this repo uses for count-based checks: a
     * scope with no row would be a whole permission nothing here tests, and
     * it would look exactly like a passing file.
     */
    const covered = new Set(GUARDED.map((route) => route.scope));
    assert.deepEqual([...covered].sort(), [...PAT_SCOPES].sort(),
        'a scope with no route in this table is a scope nothing tests');
});

test('a token WITHOUT a route\'s scope is refused, on every guarded route',
    { skip: !expressAvailable }, async () => {
        const http = await serve();

        for (const route of GUARDED) {
            /* Granted every OTHER scope, so the refusal can only be about
             * this one -- a token with no scopes at all would be refused by
             * anything and prove nothing. */
            const others = PAT_SCOPES.filter((scope) => scope !== route.scope);
            const { token } = http.tokens.mint(ALICE, { scopes: others });

            const res = await http.asToken(route, token);
            const label = `${route.method} ${route.path} (needs ${route.scope})`;

            assert.equal(res.status, 403, `${label}: ${res.status}`);
            const body = await res.json();
            assert.equal(body.code, 'scope_required', label);
            assert.equal(body.scope, route.scope, label);
            assert.match(body.error, new RegExp(`"${route.scope}"`), label);
        }
    });

test('CONTROL: a token WITH the scope is not refused for lacking it',
    { skip: !expressAvailable }, async () => {
        /*
         * Without this the test above would pass against a server that had
         * started refusing every request -- which is exactly how a guard
         * ends up "working" for the wrong reason.
         *
         * It asserts only that the answer is not THIS refusal: a route may
         * still 400 or 404 on the fixture it was given (there is no parent
         * game to remix, no game to publish), and that is a different fact.
         */
        const http = await serve();

        for (const route of GUARDED) {
            const { token } = http.tokens.mint(ALICE, { scopes: [route.scope] });
            const res = await http.asToken(route, token);
            const label = `${route.method} ${route.path} with ${route.scope}`;

            if (res.status === 403) {
                const body = await res.json();
                assert.notEqual(body.code, 'scope_required', label);
            }
        }
    });

test('CONTROL: a browser SESSION is never refused for a scope',
    { skip: !expressAvailable }, async () => {
        /*
         * A scope narrows a credential that lives in a file on somebody's
         * laptop; it does not describe a person. server/auth.js gives a
         * session every scope for that reason, and a regression there would
         * break the website rather than the CLI -- which is the half nobody
         * would notice from a CLI test.
         */
        const http = await serve();

        for (const route of GUARDED) {
            const res = await http.asSession(route);
            const label = `${route.method} ${route.path} as a session`;

            if (res.status === 403) {
                const body = await res.json();
                assert.notEqual(body.code, 'scope_required', label);
            }
        }
    });
