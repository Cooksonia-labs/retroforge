/*
 * security.test.js -- Prompt 55's sweep, one finding per block.
 *
 * The pure parts (policies, guards, the limiter, the child environment, the
 * epoch store, startup validation) run with nothing installed. The route
 * parts need express and skip without it, like every route test here.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';

import {
    RATE_LIMITS, childEnv, createRateLimiter, mainCsp, originOf, playCsp,
} from '../../server/security.js';
import { createEpochStore, EPOCHS_FILE } from '../../server/session-epochs.js';
import { SESSION_COOKIE, createSessions } from '../../server/auth.js';
import { StartupError, readOrigins } from '../../server/index.js';

const SECRET = 'x'.repeat(40);
const ALICE = 'github:1';

let createApp;
let playPolicy;
let expressAvailable = true;
try {
    const app = await import('../../server/app.js');
    createApp = app.createApp;
    playPolicy = app.playPolicy;
    await app.loadExpress();
} catch {
    expressAvailable = false;
    playPolicy = (await import('../../server/app.js')).playPolicy;
}

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'quovel-security-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const sub of ['games', 'dist', 'public', 'state']) mkdirSync(join(dir, sub), { recursive: true });
    writeFileSync(join(dir, 'public', 'index.html'), '<!doctype html><title>x</title>');
    return dir;
}

const QUEUE = { job: () => null, activeJobs: () => [], position: () => null, enqueue() {}, buildJob: () => null };

async function serve(options = {}) {
    const repoRoot = options.repoRoot ?? scratch();
    const app = await createApp({ repoRoot, queue: QUEUE, ...options, repoRoot });
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    return { base, repoRoot, port: server.address().port };
}

/* fetch() will not send a Host header of the caller's choosing; this will. */
function raw(base, path, headers = {}) {
    const url = new URL(path, base);
    return new Promise((resolve, reject) => {
        const req = request({ host: url.hostname, port: url.port, path: url.pathname + url.search, headers }, (res) => {
            let body = '';
            res.on('data', (c) => { body += c; });
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
        });
        req.on('error', reject);
        req.end();
    });
}

/* ------------------------------------------------- the two policies */

test('the site CSP allows no inline script, no plugins, no <base>, and frames only itself', () => {
    const csp = mainCsp();
    assert.match(csp, /script-src 'self' https:\/\/cdnjs\.cloudflare\.com(;|$)/);
    assert.doesNotMatch(csp.match(/script-src[^;]*/)[0], /unsafe-inline|unsafe-eval/);
    assert.match(csp, /object-src 'none'/);
    assert.match(csp, /base-uri 'none'/);
    assert.match(csp, /frame-ancestors 'self'/);
    assert.match(csp, /font-src 'self'(;|$)/, 'fonts are served from here');
    assert.match(mainCsp({ playOrigin: 'https://play.test' }), /frame-src 'self' https:\/\/play\.test/);
});

test('a game may reach only its own files: connect-src self, and only the site may frame it', () => {
    const csp = playCsp({ embedder: 'https://quovel.test' });
    assert.match(csp, /connect-src 'self'/);
    assert.match(csp, /frame-ancestors https:\/\/quovel\.test/);
    assert.match(csp, /form-action 'none'/);
});

test('no page loads a stylesheet or script from anywhere but here and the pinned CDN', () => {
    for (const page of ['index.html', 'game.html', 'gallery.html', 'studio.html', 'account.html', 'device.html', 'about.html', 'docs.html', 'admin.html', '404.html']) {
        const html = readFileSync(join('public', page), 'utf8');
        for (const [, url] of html.matchAll(/(?:src|href)="(https?:\/\/[^"]+)"/g)) {
            if (/<link rel="stylesheet"|<script/.test(html.slice(Math.max(0, html.indexOf(url) - 40), html.indexOf(url)))) {
                assert.ok(url.startsWith('https://cdnjs.cloudflare.com/'), `${page} loads ${url}`);
            }
        }
        assert.doesNotMatch(html, /fonts\.googleapis|fonts\.gstatic/, `${page} still asks Google for fonts`);
        assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/, `${page} has an inline script the CSP would block`);
    }
});

/* ------------------------------------------------- where games run */

test('play policy: a separate origin when configured, off when signed-in without one, same-origin for one operator', () => {
    const sessions = createSessions({ secret: SECRET });
    const separate = playPolicy({
        playOrigin: 'https://quovel-play.test', publicOrigin: 'https://quovel.test', signInConfigured: true, sessions,
    });
    assert.equal(separate.mode, 'separate');
    assert.equal(separate.link('')('neon', { visibility: 'public' }), 'https://quovel-play.test/play/neon/index.html');
    const privateLink = separate.link('')('neon', { visibility: 'private' });
    const ticket = privateLink.split('/')[5];
    assert.ok(separate.tickets.check('neon', ticket), 'the ticket in a private link opens that game');
    assert.ok(!separate.tickets.check('other', ticket), 'and no other');
    assert.ok(!separate.tickets.check('neon', 'forged.ticket'));

    const off = playPolicy({ signInConfigured: true, sessions });
    assert.equal(off.mode, 'off');
    assert.equal(off.link('')('neon', { visibility: 'public' }), null);

    const local = playPolicy({ signInConfigured: false });
    assert.equal(local.mode, 'same-origin');
    assert.match(local.link('')('neon', { visibility: 'public' }), /\/play\/neon\/index\.html$/);
});

function webGame(repoRoot, slug, visibility = 'public') {
    const dir = join(repoRoot, 'games', slug);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'game.json'), JSON.stringify({
        slug, title: 'Neon', prompt: 'p', template: 'top-down', targets: [], status: 'ok',
        createdAt: '2026-12-07T00:00:00Z', parent: null, owner: ALICE, visibility,
    }));
    mkdirSync(join(repoRoot, 'dist', slug, 'godot'), { recursive: true });
    writeFileSync(join(repoRoot, 'dist', slug, 'godot', 'index.html'), '<!doctype html><script>start()</script>');
}

test('one operator, no sign-in: the game plays from this origin under the game policy', { skip: !expressAvailable }, async () => {
    const { base, repoRoot } = await serve();
    webGame(repoRoot, 'neon');
    const res = await fetch(`${base}/play/neon/index.html`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-security-policy'), /connect-src 'self'/);
    assert.match(res.headers.get('content-security-policy'), /'wasm-unsafe-eval'/);
});

test('signed in with no play origin: browser play is off, and says why', { skip: !expressAvailable }, async () => {
    const { base, repoRoot } = await serve({ auth: { sessions: createSessions({ secret: SECRET }), provider: { name: 'test' } } });
    webGame(repoRoot, 'neon');
    const res = await fetch(`${base}/play/neon/index.html`);
    assert.equal(res.status, 404);
    assert.match((await res.json()).error, /QUOVEL_PLAY_ORIGIN/);
});

test('with a play origin: the site sends /play there, and the play host serves games and nothing else', { skip: !expressAvailable }, async () => {
    const sessions = createSessions({ secret: SECRET });
    const repoRoot = scratch();
    const probe = await serve({ repoRoot });
    const playOrigin = `http://play-host.test:${probe.port}`;
    const { base } = await serve({
        repoRoot,
        auth: { sessions, provider: { name: 'test' } },
        publicOrigin: 'http://127.0.0.1',
        playOrigin,
    });
    webGame(repoRoot, 'neon');
    webGame(repoRoot, 'secret', 'private');

    const onSite = await fetch(`${base}/play/neon/index.html`, { redirect: 'manual' });
    assert.equal(onSite.status, 302);
    assert.equal(onSite.headers.get('location'), `${playOrigin}/play/neon/index.html`);

    const host = { host: `play-host.test:${probe.port}` };
    const game = await raw(base, '/play/neon/index.html', host);
    assert.equal(game.status, 200);
    assert.equal(game.headers['x-frame-options'], undefined, 'the site may frame it');
    assert.match(game.headers['content-security-policy'], /frame-ancestors http:\/\/127\.0\.0\.1/);

    for (const path of ['/api/me', '/', '/api/games']) {
        assert.equal((await raw(base, path, host)).status, 404, `${path} is not served on the play host`);
    }
    assert.equal((await raw(base, '/play/secret/index.html', host)).status, 404, 'a private game needs a ticket');
    const ticket = sessions.issue('play:secret', { maxAgeS: 60 });
    assert.equal((await raw(base, `/play/secret/${ticket}/index.html`, host)).status, 200);
    assert.equal((await raw(base, `/play/neon/${ticket}/index.html`, host)).status, 404, 'a ticket is for one game');
});

/* ------------------------------------------------- forgery and rebinding */

test('a POST from another site is refused before any route sees it; the CLI with no Origin is not', { skip: !expressAvailable }, async () => {
    const { base } = await serve();
    const evil = await fetch(`${base}/api/forge`, {
        method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.test' }, body: '{}',
    });
    assert.equal(evil.status, 403);
    assert.equal((await evil.json()).code, 'forbidden-origin');

    const sibling = await fetch(`${base}/api/forge`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-site' }, body: '{}',
    });
    assert.equal(sibling.status, 403, 'a same-site sibling (a subdomain) is another origin');

    const own = await fetch(`${base}/api/forge`, {
        method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: '{}',
    });
    assert.notEqual(own.status, 403);
    const cli = await fetch(`${base}/api/forge`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.notEqual(cli.status, 403);
});

test('DNS rebinding: a loopback server answers only to its own names', { skip: !expressAvailable }, async () => {
    const { base } = await serve({ hostCheck: true });
    assert.equal((await raw(base, '/api/games', { host: 'evil.test' })).status, 421);
    assert.equal((await raw(base, '/api/games', { host: 'localhost:3000' })).status, 200);
    assert.equal((await fetch(`${base}/api/games`)).status, 200);
});

/* ------------------------------------------------- rate limits */

test('the limiter counts per caller per bucket and resets with its window', () => {
    let t = 0;
    const limiter = createRateLimiter({ now: () => t });
    const rule = { max: 2, windowMs: 1000 };
    assert.ok(limiter.hit('b', 'alice', rule).ok);
    assert.ok(limiter.hit('b', 'alice', rule).ok);
    const third = limiter.hit('b', 'alice', rule);
    assert.ok(!third.ok);
    assert.equal(third.retryAfterS, 1);
    assert.ok(limiter.hit('b', 'bob', rule).ok, 'another caller has their own count');
    assert.ok(limiter.hit('other', 'alice', rule).ok, 'and another bucket its own');
    t = 1001;
    assert.ok(limiter.hit('b', 'alice', rule).ok, 'a new window starts clean');
});

test('checking API keys is rate-limited: the server is not a free oracle for stolen keys', { skip: !expressAvailable }, async () => {
    const { base } = await serve();
    let last;
    for (let i = 0; i <= RATE_LIMITS.keyCheck.max; i += 1) {
        last = await fetch(`${base}/api/me/key`, {
            method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{"key":"x"}',
        });
    }
    assert.equal(last.status, 429);
    assert.ok(Number(last.headers.get('retry-after')) > 0);
});

/* ------------------------------------------------- sessions */

test('sign out everywhere: every older session stops reading; state tokens and play tickets are untouched', () => {
    const dir = scratch();
    const epochs = createEpochStore({ dir: join(dir, 'state') });
    const sessions = createSessions({ secret: SECRET, epochs });
    const laptop = sessions.issue(ALICE);
    const state = sessions.issue('randomstate', { maxAgeS: 60 });
    const ticket = sessions.issue('play:neon', { maxAgeS: 60 });
    assert.equal(sessions.read(laptop), ALICE);
    sessions.revokeAll(ALICE);
    assert.equal(sessions.read(laptop), null, 'the old cookie no longer signs anybody in');
    assert.equal(sessions.read(sessions.issue(ALICE)), ALICE, 'a new sign-in works');
    assert.equal(sessions.read(state), 'randomstate');
    assert.equal(sessions.read(ticket), 'play:neon');
    const file = join(dir, 'state', EPOCHS_FILE);
    assert.equal(statSync(file).mode & 0o777, 0o600);
});

test('a damaged epoch file ends every session rather than reviving revoked ones -- and sign-in still works', () => {
    const dir = scratch();
    writeFileSync(join(dir, 'state', EPOCHS_FILE), '{not json');
    const sessions = createSessions({ secret: SECRET, epochs: createEpochStore({ dir: join(dir, 'state') }) });
    const old = createSessions({ secret: SECRET }).issue(ALICE);
    assert.equal(sessions.read(old), null);
    assert.equal(sessions.read(sessions.issue('state-token', { maxAgeS: 60 })), 'state-token');
});

test('POST /auth/signout-everywhere ends the session it was sent with', { skip: !expressAvailable }, async () => {
    const dir = scratch();
    const sessions = createSessions({ secret: SECRET, epochs: createEpochStore({ dir: join(dir, 'state') }) });
    const { base } = await serve({ repoRoot: dir, auth: { sessions, provider: { name: 'test', authorizeUrl: () => '/' } } });
    const cookie = `${SESSION_COOKIE}=${encodeURIComponent(sessions.issue(ALICE))}`;
    const me = async () => (await (await fetch(`${base}/api/me`, { headers: { cookie } })).json()).user;
    assert.ok(await me());
    const res = await fetch(`${base}/auth/signout-everywhere`, { method: 'POST', headers: { cookie, origin: base } });
    assert.equal(res.status, 200);
    assert.equal(await me(), null);
});

/* ------------------------------------------------- children and startup */

test('a child process never inherits the server\'s own secrets', () => {
    const env = {
        PATH: '/bin', SESSION_SECRET: 's', GITHUB_CLIENT_SECRET: 'g', GITHUB_CLIENT_ID: 'id',
        RETROFORGE_TOKEN_KEY: 'k', STRIPE_SECRET: 'x', ANTHROPIC_API_KEY: 'a',
    };
    const forge = childEnv(env);
    assert.deepEqual(Object.keys(forge).sort(), ['ANTHROPIC_API_KEY', 'GITHUB_CLIENT_ID', 'PATH']);
    const build = childEnv(env, { modelKeys: false });
    assert.equal(build.ANTHROPIC_API_KEY, undefined, 'a build spends nobody\'s key');
    assert.equal(childEnv(env, { tokenKey: true }).RETROFORGE_TOKEN_KEY, 'k', 'only when a child must decrypt a connection');
});

test('startup: signed in off loopback needs a public origin, and the play origin must be another site', () => {
    assert.throws(() => readOrigins({ env: {}, host: '0.0.0.0', signIn: true }), StartupError);
    const ok = readOrigins({
        env: { QUOVEL_PUBLIC_ORIGIN: 'https://quovel.test', QUOVEL_PLAY_ORIGIN: 'https://quovel-play.test' },
        host: '0.0.0.0', signIn: true,
    });
    assert.equal(ok.playOrigin, 'https://quovel-play.test');
    assert.throws(() => readOrigins({
        env: { QUOVEL_PUBLIC_ORIGIN: 'https://quovel.test', QUOVEL_PLAY_ORIGIN: 'https://play.quovel.test' },
        host: '0.0.0.0', signIn: true,
    }), /different site/);
    assert.throws(() => readOrigins({ env: { QUOVEL_PUBLIC_ORIGIN: 'https://quovel.test/app' } }), /just a scheme and host/);
    const off = readOrigins({ env: { QUOVEL_PUBLIC_ORIGIN: 'https://quovel.test' }, host: '0.0.0.0', signIn: true });
    assert.match(off.warnings.join(' '), /browser play is OFF/);
    assert.deepEqual(readOrigins({ env: {}, host: '127.0.0.1' }), { publicOrigin: null, playOrigin: null, warnings: [] });
});

test('originOf normalises and refuses the opaque origin', () => {
    assert.equal(originOf('HTTPS://Quovel.Test/x?y'), 'https://quovel.test');
    assert.equal(originOf('null'), null);
    assert.equal(originOf(''), null);
});

test('a rate-limited request answers with a code from server/codes.js', async () => {
    /* December 2026 review: it said `rate-limited`, which no list held, so a
     * client branching on codes could not recognise it. */
    const { API_CODES, isApiCode } = await import('../../server/codes.js');
    const limiter = createRateLimiter({ now: () => 0 });
    const mw = limiter.limit('test', { max: 1, windowMs: 60_000 }, () => 'caller');
    const res = {
        headers: {}, statusCode: 0, body: null,
        setHeader(k, v) { this.headers[k] = v; },
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; },
    };
    let passed = 0;
    mw({}, res, () => { passed += 1; });
    mw({}, res, () => { passed += 1; });
    assert.equal(passed, 1);
    assert.equal(res.statusCode, 429);
    assert.equal(res.body.code, API_CODES.RATE_LIMITED);
    assert.ok(isApiCode(res.body.code));
    assert.equal(res.headers['Retry-After'], '60');
});
