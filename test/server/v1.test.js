/*
 * v1.test.js -- that /api/v1 is the same server, and the three ways it is not.
 *
 * TWO HALVES, AND THE SPLIT IS THE POINT. Everything above the first rule is
 * pure and runs on CI's no-install push; everything below it needs express
 * and skips there, exactly like the 171 route tests beside it.
 *
 * That matters more here than usual. The headline claim -- "the declaration
 * in V1_ROUTES matches the routes the server actually mounts" -- can only be
 * checked by building the app, so it is in the half that skips. If it were
 * the ONLY check, a push would prove nothing about the surface at all. So
 * `scripts/check-openapi.sh` reads V1_ROUTES with no express and compares it
 * to docs/openapi.yaml on every push, and the test below compares V1_ROUTES
 * to the mounted stack when somebody runs the suite locally. One proves the
 * document matches the declaration; the other proves the declaration matches
 * the server.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    LEGACY_BASE, NOT_MIRRORED, V1_BASE, V1_ROUTES,
    apiBase, legacyPathFor, linkFor, v1PathFor,
} from '../../server/v1.js';
import { createApp, loadExpress } from '../../server/app.js';
import { createPatStore } from '../../server/pat.js';
import { PAT_CODES } from '../../server/codes.js';

let expressAvailable = true;
try {
    await loadExpress();
} catch {
    expressAvailable = false;
}

/* ------------------------------------------------------- the path mapping */

test('a v1 path maps onto the legacy path it mirrors', () => {
    assert.equal(legacyPathFor('/api/v1/forge'), '/api/forge');
    assert.equal(legacyPathFor('/api/v1/games/scrap-runner'), '/api/games/scrap-runner');
    assert.equal(legacyPathFor('/api/v1/build/build_0123456789abcdef/stream'),
        '/api/build/build_0123456789abcdef/stream');
});

test('downloads is the one that does not simply lose its /v1', () => {
    /*
     * /downloads lives OUTSIDE /api because it hands over raw bytes rather
     * than JSON, and under a version it belongs inside the version like
     * everything else. A `${base}${rest}` interpolation would have produced
     * `/api/downloads/x` for the legacy caller and broken every existing
     * client, which is why linkFor routes through this mapping instead.
     */
    assert.equal(legacyPathFor('/api/v1/downloads/scrap-runner-sd.zip'),
        '/downloads/scrap-runner-sd.zip');
    assert.equal(v1PathFor('/downloads/scrap-runner-sd.zip'),
        '/api/v1/downloads/scrap-runner-sd.zip');
});

test('the two mappings are inverses over every route in the table', () => {
    /* Two tables that merely look similar is the failure this rules out. */
    assert.ok(V1_ROUTES.length > 0, 'an empty table would make this vacuous');
    for (const { path } of V1_ROUTES) {
        const legacy = legacyPathFor(path);
        assert.notEqual(legacy, null, `${path} is not reachable`);
        assert.equal(v1PathFor(legacy), path, `${path} does not round-trip`);
    }
});

test('the un-mirrored prefixes are not reachable under /api/v1', () => {
    assert.ok(NOT_MIRRORED.length > 0);
    for (const prefix of NOT_MIRRORED) {
        assert.equal(legacyPathFor(`${V1_BASE}${prefix}`), null, prefix);
        assert.equal(legacyPathFor(`${V1_BASE}${prefix}/anything`), null, prefix);
        /* And the inverse refuses too, so no handler can build a link to one. */
        assert.equal(v1PathFor(`${LEGACY_BASE}${prefix}/anything`), null, prefix);
    }
});

test('/api/v1 itself is not a route, and neither is a path outside the version', () => {
    for (const path of ['/api/v1', '/api/v1/', '/api/forge', '/downloads/x', '/game.html', '', '/']) {
        assert.equal(legacyPathFor(path), null, path);
    }
    for (const bad of [null, undefined, 42, {}]) {
        assert.equal(legacyPathFor(bad), null);
        assert.equal(v1PathFor(bad), null);
    }
});

test('a prefix that merely STARTS with a mirrored name is not a false match', () => {
    /* `/api/v1/adminish` is not `/api/v1/admin`, and a `startsWith` with no
     * boundary check would have swallowed it. */
    assert.equal(legacyPathFor('/api/v1/adminish'), '/api/adminish');
    assert.equal(legacyPathFor('/api/v1/githubbed'), '/api/githubbed');
});

/* ------------------------------------------------------------- the links */

test('linkFor leaves a legacy caller exactly as it found them', () => {
    for (const path of ['/api/forge/x/stream', '/api/games/x', '/downloads/x-sd.zip']) {
        assert.equal(linkFor(LEGACY_BASE, path), path);
        assert.equal(linkFor(undefined, path), path);
    }
});

test('linkFor moves a v1 caller onto the version', () => {
    assert.equal(linkFor(V1_BASE, '/api/forge/x/stream'), '/api/v1/forge/x/stream');
    assert.equal(linkFor(V1_BASE, '/downloads/x-sd.zip'), '/api/v1/downloads/x-sd.zip');
});

test('apiBase defaults to the legacy base rather than throwing', () => {
    assert.equal(apiBase(undefined), LEGACY_BASE);
    assert.equal(apiBase({}), LEGACY_BASE);
    assert.equal(apiBase({ rfApiBase: V1_BASE }), V1_BASE);
});

/* ----------------------------------------------------- the running server */

const ALICE = 'test:alice';

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-v1-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const sub of ['games', 'dist', 'public', 'state']) {
        mkdirSync(join(dir, sub), { recursive: true });
    }
    return dir;
}

function writeGame(repoRoot, slug, { visibility = 'public', owner = ALICE } = {}) {
    const dir = join(repoRoot, 'games', slug);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'game.json'), JSON.stringify({
        slug,
        title: slug,
        prompt: 'a prompt',
        template: 'top-down',
        target: 'wii',
        createdAt: '2026-11-13T00:00:00Z',
        status: 'ok',
        owner,
        visibility,
    }));
    mkdirSync(join(repoRoot, 'dist'), { recursive: true });
    writeFileSync(join(repoRoot, 'dist', `${slug}-sd.zip`), 'zip bytes');
    return dir;
}

const fakeQueue = () => ({
    job: () => null,
    jobs: () => [],
    activeJobs: () => [],
    buildJob: () => null,
    enqueue: () => ({ slug: 'x', position: 0 }),
});

async function serve(repoRoot, { tokens = null } = {}) {
    const app = await createApp({
        repoRoot,
        queue: fakeQueue(),
        auth: tokens ? { tokens } : {},
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    const { port } = server.address();
    return {
        app,
        url: (path) => `http://127.0.0.1:${port}${path}`,
        get: (path, headers = {}) => fetch(`http://127.0.0.1:${port}${path}`, { headers }),
    };
}

test('V1_ROUTES describes exactly the routes the server mounts',
    { skip: !expressAvailable }, async () => {
        /*
         * THE ONE THAT STOPS THE TABLE LYING. V1_ROUTES is a declaration --
         * the rewriter is what actually serves these -- so without this it
         * could name a route that was renamed two prompts ago and every other
         * guard would still pass, because they all read the same table.
         *
         * Walked off `app.router.stack`, which is Express's own record of
         * what was registered, mapped through v1PathFor so a route that is
         * not mirrored simply drops out.
         */
        const { app } = await serve(scratch());
        const mounted = new Set();
        for (const layer of (app.router ?? app._router).stack) {
            if (!layer.route) {
                continue;
            }
            const v1 = v1PathFor(layer.route.path);
            if (v1 === null) {
                continue;
            }
            for (const [method, on] of Object.entries(layer.route.methods)) {
                if (on) {
                    mounted.add(`${method.toUpperCase()} ${v1}`);
                }
            }
        }

        const declared = new Set(V1_ROUTES.map((r) => `${r.method} ${r.path}`));
        assert.ok(mounted.size > 0, 'walking the stack found nothing, so this proves nothing');

        const undocumented = [...mounted].filter((r) => !declared.has(r)).sort();
        const missing = [...declared].filter((r) => !mounted.has(r)).sort();
        assert.deepEqual(undocumented, [],
            'these are reachable at /api/v1 and not in V1_ROUTES');
        assert.deepEqual(missing, [],
            'these are in V1_ROUTES and reachable nowhere');
    });

test('/api/v1 answers the same bytes as /api, apart from the links',
    { skip: !expressAvailable }, async () => {
        const repoRoot = scratch();
        writeGame(repoRoot, 'scrap-runner');
        const http = await serve(repoRoot);

        const legacy = await (await http.get('/api/games')).json();
        const versioned = await (await http.get('/api/v1/games')).json();

        assert.equal(legacy.games.length, 1);
        assert.equal(versioned.games.length, 1);
        assert.equal(versioned.games[0].slug, legacy.games[0].slug);
        assert.equal(legacy.games[0].download, '/downloads/scrap-runner-sd.zip');
        assert.equal(versioned.games[0].download, '/api/v1/downloads/scrap-runner-sd.zip');
    });

test('a v1 response never hands back a link off the version',
    { skip: !expressAvailable }, async () => {
        /*
         * The failure this exists for is quiet: a handler interpolates
         * `/api/...` directly, the response looks fine, and a client's SECOND
         * call -- the one that follows the `stream` link -- leaves the
         * versioned surface without anybody noticing. Asserted over the whole
         * body rather than per field, so a link added later is covered too.
         */
        const repoRoot = scratch();
        writeGame(repoRoot, 'scrap-runner');
        const http = await serve(repoRoot);

        for (const path of ['/api/v1/games', '/api/v1/games/scrap-runner']) {
            const body = JSON.stringify(await (await http.get(path)).json());
            const strays = [...body.matchAll(/"(\/(?:api|downloads)\/[^"]*)"/g)]
                .map((m) => m[1])
                .filter((link) => !link.startsWith('/api/v1/'));
            assert.deepEqual(strays, [], `${path} handed back a link off /api/v1`);
        }
    });

test('a download link out of a v1 listing is one a v1 client can follow',
    { skip: !expressAvailable }, async () => {
        /* Following the link is the only proof that rewriting it did not
         * invent a path. A 404 here is what a plausible-looking but wrong
         * mapping produces. */
        const repoRoot = scratch();
        writeGame(repoRoot, 'scrap-runner');
        const http = await serve(repoRoot);

        const listing = await (await http.get('/api/v1/games')).json();
        const response = await http.get(listing.games[0].download);
        assert.equal(response.status, 200);
        assert.equal(await response.text(), 'zip bytes');
    });

test('an unknown /api/v1 path is a JSON 404 naming the path the client asked for',
    { skip: !expressAvailable }, async () => {
        const http = await serve(scratch());
        const response = await http.get('/api/v1/nope');

        assert.equal(response.status, 404);
        const body = await response.json();
        assert.equal(body.code, 'not_found');
        /* And NOT "/api/nope", which is what leaks the rewrite. */
        assert.match(body.error, /\/api\/v1\/nope/);
    });

test('/api/v1/admin is the same nothing any other wrong path gets',
    { skip: !expressAvailable }, async () => {
        /* Not 403, which would confirm it exists one version up. */
        const http = await serve(scratch());
        for (const path of ['/api/v1/admin', '/api/v1/admin/spend', '/api/v1/github']) {
            const response = await http.get(path);
            assert.equal(response.status, 404, path);
            assert.equal((await response.json()).code, 'not_found', path);
        }
    });

test('on /api/v1 a REVOKED token is a 401, where the legacy route answers 200',
    { skip: !expressAvailable }, async () => {
        /*
         * The one behaviour v1 does not share with the route it mirrors, and
         * the assertion is the CONTRAST -- the legacy 200 is what proves the
         * website is untouched, and without it this would pass against a
         * server that had simply started refusing everything.
         */
        const repoRoot = scratch();
        writeGame(repoRoot, 'scrap-runner');
        const tokens = createPatStore({ dir: join(repoRoot, 'state', 'tokens') });
        const { token } = tokens.mint(ALICE, { scopes: ['forge'] });
        tokens.revoke(token);
        const http = await serve(repoRoot, { tokens });
        const auth = { authorization: `Bearer ${token}` };

        const legacy = await http.get('/api/games', auth);
        assert.equal(legacy.status, 200, 'the website must keep working');

        const versioned = await http.get('/api/v1/games', auth);
        assert.equal(versioned.status, 401);
        assert.equal((await versioned.json()).code, PAT_CODES.REVOKED);
    });

test('on /api/v1 NO token is still anonymous, and public games are still readable',
    { skip: !expressAvailable }, async () => {
        /* The other half of the rule. A public API that needed a credential
         * to read a public game would be a different product. */
        const repoRoot = scratch();
        writeGame(repoRoot, 'scrap-runner');
        const tokens = createPatStore({ dir: join(repoRoot, 'state', 'tokens') });
        const http = await serve(repoRoot, { tokens });

        const response = await http.get('/api/v1/games');
        assert.equal(response.status, 200);
        assert.equal((await response.json()).games.length, 1);
    });

test('a MALFORMED authorization header is refused on v1 rather than ignored',
    { skip: !expressAvailable }, async () => {
        /* server/bearer.js's rule: an unrecognised scheme is somebody who
         * believes they authenticated, not a shrug. */
        const repoRoot = scratch();
        const tokens = createPatStore({ dir: join(repoRoot, 'state', 'tokens') });
        const http = await serve(repoRoot, { tokens });

        for (const header of ['Bearer not-a-token', 'Basic dXNlcjpwYXNz', 'Bearer rf_pat_short']) {
            const response = await http.get('/api/v1/games', { authorization: header });
            assert.equal(response.status, 401, header);
            assert.equal((await response.json()).code, PAT_CODES.MALFORMED, header);
        }
    });
