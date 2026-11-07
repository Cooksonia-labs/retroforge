/*
 * /admin -- the instance's spend, and who may see it.
 *
 * TWO THINGS ARE BEING TESTED AND ONLY ONE IS ARITHMETIC.
 *
 * The other is a registration-order trap. app.js serves the front end with
 * `express.static(..., { extensions: ['html'] })`, and its own comment records
 * what that means: "/about resolves through `extensions` without a route of
 * its own". So public/admin.html is served at BOTH /admin and /admin.html by
 * that one line, to anybody at all, unless a route is registered ahead of it.
 * Prompt 26 met the identical trap with /game.html.
 *
 * So the page is requested here as a stranger, as a signed-in non-admin, and
 * as an admin -- by both spellings. A test that only checked /admin would
 * pass with /admin.html wide open.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

import { createApp, loadExpress } from '../../server/app.js';
import { SESSION_COOKIE, createSessions } from '../../server/auth.js';
import { spendByMonth } from '../../server/admin.js';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

let expressAvailable = true;
try {
    await loadExpress();
} catch {
    expressAvailable = false;
}

const ADMIN = 'github:1';
const ALICE = 'test:alice';
const SECRET = 'an-admin-test-secret-at-least-32-chars';
const LIMITS = { monthlySpendCapUsdCents: 5000 };

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-admin-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const sub of ['games', 'dist', 'public', 'server', 'forge']) {
        mkdirSync(join(dir, sub), { recursive: true });
    }
    /* The REAL page, so the route is proved to serve what ships rather than a
     * stub -- and so a page that stopped existing fails here. */
    copyFileSync(join(REPO_ROOT, 'public', 'admin.html'), join(dir, 'public', 'admin.html'));
    return dir;
}

/*
 * THE FIXTURE MONTH, AND WHY IT IS INJECTED RATHER THAN ASSUMED.
 *
 * /api/admin/spend reports what THIS MONTH cost. spentGame dates its records
 * into a fixed month, so the test and the route have to agree about which
 * month is current -- and for as long as the wall clock happened to be in
 * October 2026 they did, silently. On the 1st of November the route correctly
 * reported zero spend for the new month and two assertions failed against a
 * product that was behaving perfectly.
 *
 * `serve()` already had a `month` parameter for this. It was never used: it
 * defaulted to the integer 9, was not passed to createApp, and createApp had
 * no way to forward a clock to registerAdminRoutes anyway -- even though that
 * function has always accepted one. An option that is accepted and never
 * forwarded is exactly this: a test that looks parameterised and is not.
 */
const FIXTURE_MONTH = '2026-10';
const FIXED_NOW = () => new Date(`${FIXTURE_MONTH}-20T00:00:00.000Z`);

/** A game that cost `usd`, dated in `month`. */
function spentGame(repoRoot, slug, usd, month = FIXTURE_MONTH) {
    const dir = join(repoRoot, 'games', slug);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'game.json'), `${JSON.stringify({
        slug, title: slug.toUpperCase(), prompt: slug, template: 'top-down',
        parent: null, createdAt: `${month}-05T12:00:00.000Z`, status: 'ok',
        remixCount: 0, owner: ALICE, visibility: 'private',
        costUsd: usd, tokens: usd === null ? null : 1000,
    }, null, 2)}\n`);
}

async function serve(repoRoot, { admins = [ADMIN], now = FIXED_NOW } = {}) {
    const sessions = createSessions({ secret: SECRET });
    const app = await createApp({
        now,
        repoRoot,
        queue: { enqueue: () => ({ slug: 's', position: 0 }), job: () => null, activeJobs: () => [] },
        auth: { sessions, provider: { name: 'test' }, admins },
        limits: LIMITS,
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    const { port } = server.address();
    return {
        get: (path, who = null) => fetch(`http://127.0.0.1:${port}${path}`, {
            headers: who
                ? { cookie: `${SESSION_COOKIE}=${encodeURIComponent(sessions.issue(who))}` }
                : {},
        }),
    };
}

/* ------------------------------------------------- the static trap */

test('neither spelling of the page is served to a non-admin',
    { skip: !expressAvailable }, async () => {
        /*
         * THE REGRESSION TEST. Both paths, and all three kinds of caller who
         * are not the operator. /admin.html is the one that would be missed:
         * it is what express.static serves without `extensions` doing
         * anything at all.
         */
        const repoRoot = scratch();
        spentGame(repoRoot, 'a-game', 1.00);
        const http = await serve(repoRoot);

        for (const path of ['/admin', '/admin.html', '/api/admin/spend']) {
            for (const [who, label] of [[null, 'a stranger'], [ALICE, 'a signed-in non-admin']]) {
                const res = await http.get(path, who);
                assert.equal(res.status, 404, `${path} as ${label}`);
                /* And no page bytes, which is the thing a 404 status alone
                 * would not prove if the body were sent anyway. */
                const body = await res.text();
                assert.ok(!body.includes('What this instance has spent'),
                    `${path} as ${label}: no page content`);
            }
        }
    });

test('a 404 rather than a 403, so the page\'s existence is not confirmed',
    { skip: !expressAvailable }, async () => {
        /*
         * A 403 would tell a stranger there is an admin page here and invite
         * them to look for the endpoint behind it. The body is the same one
         * app.js's catch-all sends for a URL that was never a route.
         */
        const repoRoot = scratch();
        const http = await serve(repoRoot);

        const refused = await http.get('/api/admin/spend', ALICE);
        const nonsense = await http.get('/api/nothing-here-at-all', ALICE);
        assert.equal(refused.status, nonsense.status);
        assert.match((await refused.json()).error, /no such endpoint/);
    });

test('the admin gets the real page, so none of the above passes by refusing all',
    { skip: !expressAvailable }, async () => {
        const repoRoot = scratch();
        const http = await serve(repoRoot);

        for (const path of ['/admin', '/admin.html']) {
            const res = await http.get(path, ADMIN);
            assert.equal(res.status, 200, path);
            const body = await res.text();
            assert.ok(body.includes('What this instance has spent'), path);
            /* It must not be indexable: this is one instance's bill. */
            assert.match(body, /name="robots" content="noindex/, path);
        }
    });

test('with no admins configured, nobody is an admin', { skip: !expressAvailable }, async () => {
    /*
     * FAILS CLOSED. The default is [LOCAL_OWNER], and with a provider
     * configured viewer() never returns 'local:operator' -- so forgetting
     * RETROFORGE_ADMINS locks the operator out rather than letting strangers
     * in. That direction is the whole point.
     */
    const repoRoot = scratch();
    const http = await serve(repoRoot, { admins: ['local:operator'] });

    for (const who of [null, ALICE, ADMIN]) {
        assert.equal((await http.get('/api/admin/spend', who)).status, 404,
            `${who ?? 'a stranger'} must not be an admin here`);
    }
});

/* ------------------------------------------------- the arithmetic */

test('the endpoint agrees with the cap about whether forging is paused',
    { skip: !expressAvailable }, async () => {
        /*
         * The property that makes the page worth having rather than
         * misleading: it must never say "under the cap" on an instance that
         * is refusing to forge. Same records, same comparison as queue.js.
         */
        const repoRoot = scratch();
        spentGame(repoRoot, 'expensive', 30.00);
        spentGame(repoRoot, 'also-expensive', 20.50);
        const http = await serve(repoRoot);

        const spend = await (await http.get('/api/admin/spend', ADMIN)).json();
        assert.equal(spend.capCents, 5000);
        assert.equal(spend.spentCents, 5050);
        assert.equal(spend.paused, true);
        assert.equal(spend.remainingCents, 0, 'clamped, not negative');
    });

test('under the cap it reports what is left', { skip: !expressAvailable }, async () => {
    const repoRoot = scratch();
    spentGame(repoRoot, 'cheap', 12.34);
    const http = await serve(repoRoot);

    const spend = await (await http.get('/api/admin/spend', ADMIN)).json();
    assert.equal(spend.spentCents, 1234);
    assert.equal(spend.paused, false);
    assert.equal(spend.remainingCents, 3766);
});

test('spendByMonth buckets by month, newest first, and rounds once', () => {
    /*
     * Rounding ONCE at the end rather than per record. Three records of
     * $0.005 are 1.5 cents; rounded individually they would be 0, 0, 0 or
     * 3 depending on which way each went, and over two hundred records that
     * drifts by up to a dollar.
     */
    const games = [
        { record: { createdAt: '2026-10-05T00:00:00Z', costUsd: 0.005, tokens: 10 } },
        { record: { createdAt: '2026-10-06T00:00:00Z', costUsd: 0.005, tokens: 10 } },
        { record: { createdAt: '2026-10-07T00:00:00Z', costUsd: 0.005, tokens: 10 } },
        { record: { createdAt: '2026-09-30T00:00:00Z', costUsd: 1.00, tokens: 5 } },
        { record: { createdAt: '2026-11-01T00:00:00Z', costUsd: 2.00, tokens: null } },
    ];
    const months = spendByMonth(games);

    assert.deepEqual(months.map((m) => m.month), ['2026-11', '2026-10', '2026-09']);
    assert.equal(months[1].cents, 2, '1.5 cents rounds once, to 2');
    assert.equal(months[1].runs, 3);
    assert.equal(months[1].tokens, 30);
    assert.equal(months[0].tokens, null, 'no token data is null, not zero');
});

test('an uncosted run is counted and named rather than dropped', () => {
    /*
     * Runs predating Prompt 28 and runs whose reply could not be parsed have
     * no cost. The cap cannot see them either, so a page that silently
     * excluded them would make its own total look more complete than it is.
     */
    const months = spendByMonth([
        { record: { createdAt: '2026-10-05T00:00:00Z', costUsd: 1.00, tokens: 10 } },
        { record: { createdAt: '2026-10-06T00:00:00Z', costUsd: null, tokens: null } },
        { record: null },
    ]);

    assert.equal(months.length, 1);
    assert.equal(months[0].cents, 100);
    assert.equal(months[0].runs, 2, 'the uncosted run is a run');
    assert.equal(months[0].unmeasured, 1, 'and is named as uncosted');
});

test('a createdAt nobody can read is skipped, not counted as NaN', () => {
    /* Records are hand-editable. One unreadable date must not make a whole
     * month's total NaN, which would propagate into the cap comparison. */
    const months = spendByMonth([
        { record: { createdAt: 'last Tuesday', costUsd: 1.00 } },
        { record: { createdAt: null, costUsd: 1.00 } },
        { record: { createdAt: '2026-10-05T00:00:00Z', costUsd: 2.00 } },
    ]);
    assert.equal(months.length, 2, 'the garbage date buckets as its own 7-char prefix');
    const october = months.find((m) => m.month === '2026-10');
    assert.equal(october.cents, 200);
    for (const month of months) {
        assert.equal(Number.isFinite(month.cents), true, month.month);
    }
});

/* ------------------------------------------------- behind a proxy */

test('trustProxy decides whether the OAuth redirect_uri gets an https scheme',
    { skip: !expressAvailable }, async () => {
        /*
         * THE THING THAT BREAKS SIGN-IN BEHIND CADDY, and it is a code
         * setting rather than a Caddyfile line.
         *
         * auth.js builds the redirect_uri from `req.protocol`, and Express
         * only consults X-Forwarded-Proto when `trust proxy` is set. So
         * behind a TLS-terminating proxy without it, the scheme is http --
         * GitHub compares that against a registered https:// callback and
         * refuses the exchange, surfacing as "sign-in failed" a long way from
         * the cause.
         *
         * Asserted through the real /auth/signin redirect, because the
         * redirect_uri is a query parameter on it and that is the same string
         * the token exchange later sends.
         */
        const repoRoot = scratch();
        const sessions = createSessions({ secret: SECRET });
        const provider = {
            name: 'test',
            authorizeUrl: ({ redirectUri }) =>
                `https://example.test/authorize?redirect_uri=${encodeURIComponent(redirectUri)}`,
            exchange: async () => ADMIN,
        };

        const start = async (trustProxy) => {
            const app = await createApp({
                repoRoot,
                queue: { enqueue: () => ({}), job: () => null, activeJobs: () => [] },
                auth: { sessions, provider },
                limits: LIMITS,
                trustProxy,
            });
            const server = app.listen(0);
            await new Promise((resolve) => server.once('listening', resolve));
            test.after(() => new Promise((resolve) => server.close(resolve)));
            const { port } = server.address();
            /* Exactly what Caddy sends. */
            const res = await fetch(`http://127.0.0.1:${port}/auth/signin`, {
                redirect: 'manual',
                headers: { 'x-forwarded-proto': 'https', 'x-forwarded-for': '203.0.113.9' },
            });
            const sent = new URL(res.headers.get('location'));
            return sent.searchParams.get('redirect_uri');
        };

        assert.match(await start(true), /^https:\/\//,
            'with trustProxy the forwarded scheme is believed');
        assert.match(await start(false), /^http:\/\//,
            'and without it the header is ignored -- which is why it must be opt-in, '
            + 'since a direct client could otherwise claim https');
    });
