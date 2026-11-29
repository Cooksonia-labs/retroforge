/*
 * THE DONE-WHEN, AS A TEST.
 *
 * Prompt 37: "curl with a token can run the full forge loop against /api/v1,
 * the docs page matches reality, and the free-tier counter + BYOK path both
 * demonstrably work."
 *
 * CURL, NOT fetch, AND THAT IS THE POINT. Every other test in this directory
 * drives the server with Node's `fetch`, which shares a process, an agent and
 * a header-casing convention with the thing it is testing. The done-when says
 * curl, because curl is what a stranger has: a separate process, its own HTTP
 * implementation, no shared anything. Running it proves the surface works for
 * a client this repo did not write -- which is the whole claim of a public
 * API, and the one claim `fetch` cannot make.
 *
 * It also means the commands below are literally the ones that go in the
 * documentation. An example that is also a test cannot rot.
 *
 * WHAT IS STUBBED, AND WHY ONLY THAT. The forge child, exactly as
 * test/cli/e2e.test.js stubs it and for the same reason: a real one needs
 * Docker and twenty minutes. Everything between curl and that child is real
 * -- the device flow, the token store, the queue, the quotas, the encrypted
 * key store, the SSE stream, the file serving.
 *
 * SKIPS WITHOUT EXPRESS, like every route test here, and additionally
 * without curl -- which is loud rather than silent: a skipped done-when is
 * reported by the runner, and `scripts/check-openapi.sh` covers the
 * documentation half on every push regardless.
 *
 * EVERY CURL IS AWAITED, NEVER spawnSync'd, and the first draft of this file
 * got it wrong in the most instructive way available. `execFileSync('curl')`
 * blocks the event loop -- and the server curl is talking to is in THIS
 * process, so it can never answer. All five tests timed out at thirty
 * seconds on their first request, with no error from either side: a deadlock,
 * not a failure. The same trap test/cli/e2e.test.js hit in Prompt 36.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

import { createApp, loadExpress } from '../../server/app.js';
import { createByokStore } from '../../server/byok.js';
import { createPatStore } from '../../server/pat.js';
import { createQueue } from '../../server/queue.js';
import { createSessions } from '../../server/auth.js';
import { createDeviceFlow } from '../../server/device.js';

let expressAvailable = true;
try {
    await loadExpress();
} catch {
    expressAvailable = false;
}

const curlAvailable = spawnSync('curl', ['--version'], { encoding: 'utf8' }).status === 0;
const ready = expressAvailable && curlAvailable;

const ALICE = 'local:operator';
const SECRET = 'a-test-session-secret-at-least-32-chars';
const ZIP_BYTES = 'PK not really a zip, but it is MY not-really-a-zip';
const A_KEY = 'sk-ant-api03-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaAB12';

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-donewhen-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const name of ['games', 'dist', 'public', 'server', 'state']) {
        mkdirSync(join(dir, name), { recursive: true });
    }
    writeFileSync(join(dir, 'server', 'limits.json'), JSON.stringify({
        version: 1,
        forgeRunsPerUserPerDay: 2,
        maxStoredGamesPerUser: 20,
        maxQueued: 20,
        maxBuildMinutesPerRun: 60,
        monthlySpendCapUsdCents: 5000,
    }));
    writeFileSync(join(dir, 'server', 'mutations.json'), JSON.stringify({ mutations: [] }));
    /*
     * The REAL spec, copied in rather than a fixture. The server reads
     * docs/openapi.yaml relative to its repoRoot, and a stub document here
     * would make the last test pass while saying nothing about the file that
     * actually ships -- which is the whole subject of "the docs page matches
     * reality".
     */
    mkdirSync(join(dir, 'docs'), { recursive: true });
    writeFileSync(
        join(dir, 'docs', 'openapi.yaml'),
        readFileSync(fileURLToPath(new URL('../../docs/openapi.yaml', import.meta.url)), 'utf8'),
    );
    /* docs.html and its modules, for the /docs assertion. */
    for (const name of ['docs.html', 'docs.js', 'docsview.js']) {
        writeFileSync(
            join(dir, 'public', name),
            readFileSync(fileURLToPath(new URL(`../../public/${name}`, import.meta.url)), 'utf8'),
        );
    }
    return dir;
}

/** The forge stub: writes what a real forge writes, because the queue READS it. */
function stubForge(repoRoot) {
    return ({ prompt, owner, visibility, keySource }) => {
        const slug = prompt.toLowerCase().replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '').slice(0, 40);
        const child = new EventEmitter();
        child.stdout = null;
        child.stderr = null;
        child.kill = () => {};
        const timer = setTimeout(() => {
            try {
                const dir = join(repoRoot, 'games', slug);
                mkdirSync(dir, { recursive: true });
                writeFileSync(join(dir, 'forge-log.md'),
                    '# Forge log\n\ncc main.c\nelf2dol game.elf\n\n## Result: FORGED\n');
                writeFileSync(join(dir, 'game.json'), `${JSON.stringify({
                    slug,
                    title: slug,
                    prompt,
                    template: 'top-down',
                    target: 'wii',
                    parent: null,
                    createdAt: new Date().toISOString(),
                    status: 'ok',
                    remixCount: 0,
                    owner: owner ?? null,
                    visibility: visibility ?? 'private',
                    costUsd: 0.25,
                    tokens: 60,
                    /* The field the counters read. A stub that wrote 'house'
                     * unconditionally would make the BYOK assertions below
                     * pass for the wrong reason. */
                    keySource: keySource ?? 'house',
                }, null, 2)}\n`);
                writeFileSync(join(repoRoot, 'dist', `${slug}-sd.zip`), ZIP_BYTES);
            } catch {
                /* The scratch tree is gone -- the test finished already. */
            }
            child.emit('exit', 0, null);
        }, 10);
        timer.unref?.();
        return child;
    };
}

async function serve({ byokVerify = async () => ({ ok: true }), admins } = {}) {
    const repoRoot = scratch();
    const tokens = createPatStore({ dir: join(repoRoot, 'state', 'tokens') });
    const sessions = createSessions({ secret: SECRET });
    const byok = createByokStore({
        dir: join(repoRoot, 'state', 'keys'), key: randomBytes(32), verify: byokVerify,
    });
    const queue = createQueue({
        repoRoot,
        spawnForge: stubForge(repoRoot),
        runsPerDay: 2,
        byok,
    });
    const app = await createApp({
        repoRoot,
        queue,
        /* MODE 2 -- no provider, the single-operator server a clean checkout
         * is, and the mode test/cli/e2e.test.js chose for the same reason:
         * it is where a bad credential could have been accepted silently. */
        auth: { tokens, sessions, ...(admins ? { admins } : {}) },
        byok,
        patOptions: { device: createDeviceFlow() },
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    const { port } = server.address();
    return { repoRoot, base: `http://127.0.0.1:${port}`, sessions, byok, queue };
}

const run = promisify(execFile);

/**
 * Runs curl and returns {status, body, json}.
 *
 * ASYNC, and that is load-bearing rather than stylistic -- see the header.
 *
 * `-sS` so a failure is reported rather than silent, and `-w` to get the
 * status out of a process whose exit code says nothing about HTTP: curl exits
 * 0 for a 503, which is exactly the trap a test driving it must not fall
 * into.
 */
async function curl(args) {
    const marker = '\n<<<STATUS>>>';
    const { stdout } = await run(
        'curl', ['-sS', '-w', `${marker}%{http_code}`, ...args],
        { encoding: 'utf8', timeout: 30_000 },
    );
    const at = stdout.lastIndexOf(marker);
    const body = stdout.slice(0, at);
    const status = Number(stdout.slice(at + marker.length).trim());
    let json = null;
    try {
        json = JSON.parse(body);
    } catch {
        /* Not every route answers JSON -- a download does not. */
    }
    return { status, body, json };
}

const authed = (token, ...args) => curl(['-H', `Authorization: Bearer ${token}`, ...args]);
const jsonPost = (token, url, payload) => authed(
    token, '-X', 'POST', '-H', 'Content-Type: application/json',
    '--data', JSON.stringify(payload), url,
);
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** The whole device flow, over curl, exactly as a stranger would. */
async function tokenViaDeviceFlow({ base, sessions }) {
    const started = await curl([
        '-X', 'POST', '-H', 'Content-Type: application/json',
        '--data', JSON.stringify({ scopes: ['forge', 'build', 'publish'] }),
        `${base}/api/v1/device/code`,
    ]);
    assert.equal(started.status, 201, started.body);

    /* Approving is a browser's job -- the one step that is deliberately NOT
     * curl-with-a-token, because a token minting its own successor would be a
     * credential with nobody in the loop (pat-routes.js:198). */
    const cookie = `rf_session=${encodeURIComponent(sessions.issue(ALICE))}`;
    const approved = await curl([
        '-X', 'POST', '-H', 'Content-Type: application/json', '-H', `Cookie: ${cookie}`,
        '--data', JSON.stringify({ user_code: started.json.user_code }),
        `${base}/api/v1/device/approve`,
    ]);
    assert.equal(approved.status, 200, approved.body);

    const issued = await curl([
        '-X', 'POST', '-H', 'Content-Type: application/json',
        '--data', JSON.stringify({ device_code: started.json.device_code }),
        `${base}/api/v1/device/token`,
    ]);
    assert.equal(issued.status, 201, issued.body);
    assert.match(issued.json.token, /^rf_pat_/);
    return issued.json.token;
}

/** Waits for a forge to land, by asking the API rather than by sleeping. */
async function settle(base, token, slug) {
    for (let i = 0; i < 200; i += 1) {
        /* eslint-disable-next-line no-await-in-loop -- polling is the point */
        const game = await authed(token, `${base}/api/v1/games/${slug}`);
        if (game.status === 200 && game.json?.status === 'ok') {
            return game.json;
        }
        /* eslint-disable-next-line no-await-in-loop */
        await pause(20);
    }
    throw new Error(`${slug} never settled`);
}

test('curl with a token runs the whole forge loop against /api/v1',
    { skip: !ready }, async () => {
        const { base, sessions } = await serve();
        const token = await tokenViaDeviceFlow({ base, sessions });

        /* 1. Who am I, and may I? */
        const me = await authed(token, `${base}/api/v1/me`);
        assert.equal(me.status, 200);
        assert.equal(me.json.via, 'token');
        assert.deepEqual(me.json.scopes, ['forge', 'build', 'publish']);

        /* 2. Forge. */
        const started = await jsonPost(token, `${base}/api/v1/forge`,
            { prompt: 'a lone diver dodges drifting jellyfish', target: 'wii' });
        assert.equal(started.status, 201, started.body);
        const { slug } = started.json;

        /* EVERY LINK IS INSIDE THE VERSION. A 201 handing back /api/forge/...
         * would walk a public client off the versioned surface on its second
         * call, which is the failure this asserts rather than hopes for. */
        assert.match(started.json.stream, /^\/api\/v1\//);
        assert.match(started.json.game, /^\/api\/v1\//);

        /* 3. Follow the log stream the 201 named, with a deadline so a broken
         * stream fails rather than hanging the suite. */
        const stream = await authed(token, '--max-time', '10', '-N',
            `${base}${started.json.stream}`);
        assert.match(stream.body, /event: /, 'no SSE events arrived');
        assert.match(stream.body, /elf2dol|Result: FORGED|event: done/);

        /* 4. The game, and its download link. */
        const game = await settle(base, token, slug);
        assert.equal(game.slug, slug);
        assert.match(game.download, /^\/api\/v1\/downloads\//);

        /* 5. The package itself, followed from that link. */
        const zip = await authed(token, `${base}${game.download}`);
        assert.equal(zip.status, 200);
        assert.equal(zip.body, ZIP_BYTES, 'the bytes curl pulled are the package');

        /* 6. Publish it, which needs the publish scope. */
        const published = await authed(
            token, '-X', 'PATCH', '-H', 'Content-Type: application/json',
            '--data', JSON.stringify({ visibility: 'public' }),
            `${base}/api/v1/games/${slug}/visibility`,
        );
        assert.equal(published.status, 200, published.body);
        assert.equal(published.json.visibility, 'public');

        /* 7. Remix it -- the loop closing on itself. */
        const remix = await jsonPost(token, `${base}/api/v1/games/${slug}/remix`,
            { prompt: 'the jellyfish glow in the dark' });
        assert.equal(remix.status, 201, remix.body);
        assert.equal(remix.json.parent, slug);
    });

test('a revoked token fails every v1 route with a named code, over curl',
    { skip: !ready }, async () => {
        /*
         * Prompt 36's done-when, re-proven on the versioned surface -- and on
         * the READ routes especially, because those answered 200 with the
         * public list before this prompt. A script whose token died would
         * have concluded its games were deleted.
         */
        const { base, sessions } = await serve();
        const token = await tokenViaDeviceFlow({ base, sessions });
        assert.equal((await authed(token, '-X', 'DELETE',
            `${base}/api/v1/tokens/current`)).status, 200);

        for (const path of ['/api/v1/me', '/api/v1/games', '/api/v1/tokens']) {
            const answer = await authed(token, `${base}${path}`);
            assert.equal(answer.status, 401, `${path}: ${answer.body}`);
            assert.equal(answer.json.code, 'token_revoked', path);
        }

        /* And the control: no header at all still reads the gallery. */
        assert.equal((await curl([`${base}/api/v1/games`])).status, 200);
    });

test('the free-tier counter refuses the run after the limit, by code',
    { skip: !ready }, async () => {
        const { base, sessions } = await serve();
        const token = await tokenViaDeviceFlow({ base, sessions });

        for (const prompt of ['first free game', 'second free game']) {
            const made = await jsonPost(token, `${base}/api/v1/forge`, { prompt });
            assert.equal(made.status, 201, made.body);
            await settle(base, token, made.json.slug);
        }

        const usage = await authed(token, `${base}/api/v1/me/usage`);
        assert.equal(usage.status, 200);
        assert.equal(usage.json.keySource, 'house');
        assert.equal(usage.json.runsToday, 2);
        assert.equal(usage.json.runsPerDay, 2);
        assert.equal(usage.json.freeTierExhausted, true);

        const refused = await jsonPost(token, `${base}/api/v1/forge`, { prompt: 'one too many' });
        assert.equal(refused.status, 429, refused.body);
        assert.equal(refused.json.code, 'free_tier_exhausted');
        assert.match(refused.json.error, /free tier's limit of 2/);
        assert.match(refused.json.error, /your own\s+Anthropic API key/,
            'the refusal names the way through');
    });

test('the BYOK path is unmetered, and the run records whose key paid',
    { skip: !ready }, async () => {
        /*
         * The other half of the pricing done-when, and the assertions are
         * chosen so none of them can pass by the counter simply being off:
         * the SAME account is refused on the house key first, then forges
         * with a key stored, then is shown runsToday: null.
         */
        const { base, sessions, repoRoot } = await serve();
        const token = await tokenViaDeviceFlow({ base, sessions });
        const cookie = `rf_session=${encodeURIComponent(sessions.issue(ALICE))}`;

        for (const prompt of ['house game one', 'house game two']) {
            const made = await jsonPost(token, `${base}/api/v1/forge`, { prompt });
            assert.equal(made.status, 201, made.body);
            await settle(base, token, made.json.slug);
        }
        assert.equal(
            (await jsonPost(token, `${base}/api/v1/forge`, { prompt: 'blocked on the house' })).status,
            429, 'the house tier is spent',
        );

        /* Storing the key is a BROWSER's job -- a token is refused, which is
         * asserted here as well as in byok-routes.test.js because it is part
         * of what a curl user has to be told. */
        const refusedByToken = await authed(
            token, '-X', 'PUT', '-H', 'Content-Type: application/json',
            '--data', JSON.stringify({ apiKey: A_KEY }), `${base}/api/v1/me/key`,
        );
        assert.equal(refusedByToken.status, 403);
        assert.equal(refusedByToken.json.code, 'not_yours');

        const stored = await curl([
            '-X', 'PUT', '-H', 'Content-Type: application/json', '-H', `Cookie: ${cookie}`,
            '--data', JSON.stringify({ apiKey: A_KEY }), `${base}/api/v1/me/key`,
        ]);
        assert.equal(stored.status, 201, stored.body);
        assert.equal(stored.json.keyHint, 'AB12');
        assert.equal(stored.body.includes(A_KEY), false, 'the key came back');

        /* The same account, the same day, now unmetered. */
        const onOwnKey = await jsonPost(token, `${base}/api/v1/forge`, { prompt: 'on my own key' });
        assert.equal(onOwnKey.status, 201, onOwnKey.body);
        const game = await settle(base, token, onOwnKey.json.slug);
        assert.equal(game.status, 'ok');

        const usage = await authed(token, `${base}/api/v1/me/usage`);
        assert.equal(usage.json.byok, true);
        assert.equal(usage.json.keySource, 'byok');
        assert.equal(usage.json.runsToday, null, 'no free-tier count applies');
        assert.equal(usage.json.freeTierExhausted, false);

        /* The record says who paid, which is what the cap and the counter
         * both read. */
        const record = JSON.parse(readFileSync(
            join(repoRoot, 'games', onOwnKey.json.slug, 'game.json'), 'utf8',
        ));
        assert.equal(record.keySource, 'byok');

        /* Removing it puts the account back on the exhausted free tier --
         * which proves the key was what lifted the limit, rather than the
         * limit having quietly stopped applying. */
        assert.equal((await curl(['-X', 'DELETE', '-H', `Cookie: ${cookie}`,
            `${base}/api/v1/me/key`])).status, 200);
        assert.equal(
            (await jsonPost(token, `${base}/api/v1/forge`, { prompt: 'back on the house' })).status,
            429,
        );
    });

test('the spec curl can fetch describes the routes curl just used',
    { skip: !ready }, async () => {
        /*
         * The documentation half of the done-when, from the client's side.
         * scripts/check-openapi.sh proves the spec matches V1_ROUTES as data;
         * this proves the SERVER serves that spec, and that the paths it
         * names are the paths a caller just drove successfully.
         */
        const { base } = await serve();

        const yaml = await curl([`${base}/api/v1/openapi.yaml`]);
        assert.equal(yaml.status, 200);
        assert.match(yaml.body, /^openapi: "3\.1\.0"$/m);

        const parsed = await curl([`${base}/api/v1/openapi.json`]);
        assert.equal(parsed.status, 200);
        for (const path of ['/forge', '/games/{slug}', '/me/usage', '/me/key', '/device/code']) {
            assert.ok(Object.hasOwn(parsed.json.paths, path), `${path} is undocumented`);
        }

        /* And the page a person reads is served. */
        assert.equal((await curl([`${base}/docs`])).status, 200);
    });
