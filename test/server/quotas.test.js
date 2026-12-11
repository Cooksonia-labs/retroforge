/*
 * THE DONE-WHEN: "two different logged-in test users see their own quotas
 * enforced" -- and, since the prompt also asks for visibility to be enforced
 * "on every surface (pages, API, downloads, remix)", every surface that can
 * disclose a game, driven by a real second user against a real app.
 *
 * TWO USERS, NO FAKE PROVIDER WHERE IT MATTERS. The session signer is the
 * real one, so the cookies below are signed exactly as a browser's would be
 * and read by the same verifier; only the identity PROVIDER is stubbed,
 * because GitHub's redirect dance is the part that cannot be wrong in an
 * interesting way. What is being tested is the enforcement code.
 *
 * WHY EVERY SURFACE GETS ITS OWN ASSERTION rather than a loop over paths with
 * one shared expectation: the failures differ in kind. /downloads hands over
 * bytes and was never keyed on games/ at all; /game.html renders into <head>
 * for clients that run no JavaScript; the stream replays from byte zero; the
 * listing has two sources and a filter on one of them is a hole that is open
 * for the whole of a build. A single parameterised test would pass with four
 * of those unguarded.
 *
 * These were written BEFORE the enforcement they test, run against an
 * unguarded build, and confirmed to fail -- all of them. A visibility suite
 * that passes on a server with no checks is worth nothing, and "found no
 * leak" is exactly what looking in the wrong place produces.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

import { createApp, loadExpress } from '../../server/app.js';
import { createQueue } from '../../server/queue.js';
import { SESSION_COOKIE, createSessions } from '../../server/auth.js';
import { readGameJson } from '../../forge/game-json.js';
import { loadMutations } from '../../forge/mutations.js';
import { surprisePrompt } from '../../forge/surprise.js';
import { slugify } from '../../forge/slug.js';
import { DEFAULT_KEY_PROVIDER, KEY_PROVIDERS } from '../../server/byok.js';

/**
 * A key store stub, from one `describe` answer.
 *
 * Since Prompt 44 `paymentFor` reads `describeAll`, not `describe`, because a
 * user may have only an OpenAI key. These tests all mean "a user with a key"
 * in Prompt 37's sense -- the Anthropic one -- so the helper answers for the
 * default provider and reports no key for every other.
 *
 * Built off the REAL KEY_PROVIDERS rather than a literal pair, so adding a
 * third vendor cannot leave this stub answering for two.
 */
const byokOf = (describe) => ({
    describe,
    describeAll: (who) => Object.fromEntries(KEY_PROVIDERS.map((name) => [
        name,
        name === DEFAULT_KEY_PROVIDER ? describe(who) : { byok: false, broken: false },
    ])),
});

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

let expressAvailable = true;
try {
    await loadExpress();
} catch {
    expressAvailable = false;
}

const ALICE = 'test:alice';
const BOB = 'test:bob';
const SECRET = 'a-test-session-secret-at-least-32-chars';

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-quotas-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const sub of ['games', 'dist', 'public', 'server', 'forge']) {
        mkdirSync(join(dir, sub), { recursive: true });
    }
    /* The real files, for the reason surprise.test.js copies the real twist
     * list: these routes read them from the repoRoot they are given, and a
     * fixture would mean the suite never exercises what ships. */
    copyFileSync(join(REPO_ROOT, 'forge', 'mutations.json'), join(dir, 'forge', 'mutations.json'));
    copyFileSync(join(REPO_ROOT, 'server', 'limits.json'), join(dir, 'server', 'limits.json'));
    return dir;
}

/*
 * A game on disk, owned, at a level.
 *
 * Written with writeFileSync rather than writeGameJson so a test can also
 * produce a record writeGameJson would refuse -- the same reason
 * lineage.test.js does it by hand.
 */
function writeGame(repoRoot, slug, {
    owner = null, visibility = null, status = 'ok', parent = null,
    template = 'top-down', zip = null, disc = null, record = true, log = true,
    /* Prompt 37. Absent on purpose by default, because that is what every
     * record written before Prompt 37 looks like and the readings must treat
     * it as a house run without the field being there. */
    createdAt = '2026-10-18T00:00:00.000Z', keySource = undefined,
} = {}) {
    const dir = join(repoRoot, 'games', slug);
    mkdirSync(dir, { recursive: true });
    if (record) {
        writeFileSync(join(dir, 'game.json'), `${JSON.stringify({
            slug, title: slug.toUpperCase(), prompt: `the prompt of ${slug}`, template,
            parent, createdAt, status, remixCount: 0,
            owner, visibility,
            ...(keySource === undefined ? {} : { keySource }),
        }, null, 2)}\n`);
    }
    if (log) {
        writeFileSync(join(dir, 'forge-log.md'),
            `# Forge log\n\n- **Prompt:** \`the prompt of ${slug}\`\n\n## Result: FORGED\n`);
    }
    if (zip !== null) {
        writeFileSync(join(repoRoot, 'dist', `${slug}-sd.zip`), zip);
    }
    if (disc !== null) {
        writeFileSync(join(repoRoot, 'dist', `${slug}-disc.iso`), disc);
    }
    return dir;
}

function fakeQueue(overrides = {}) {
    return {
        calls: [],
        enqueue(input) {
            this.calls.push(input);
            return { slug: `forged-${this.calls.length}`, position: 0 };
        },
        job: () => null,
        activeJobs: () => [],
        position: () => null,
        ...overrides,
    };
}

/* The stub identity provider. Only the OAuth routes touch it; every test
 * below mints its cookie through the real signer instead. */
const stubProvider = {
    name: 'test',
    authorizeUrl: ({ state }) => `https://example.test/authorize?state=${state}`,
    exchange: async () => ALICE,
};

async function serve(repoRoot, queue, { now, admins, byok } = {}) {
    const sessions = createSessions({ secret: SECRET, ...(now ? { now } : {}) });
    const app = await createApp({
        repoRoot,
        queue,
        /* `admins` is Prompt 37's: the monthly cap pauses the free tier and
         * not the operator, so a test about that has to be able to say which
         * account the operator is. `byok` stands in for a stored user key. */
        auth: { sessions, provider: stubProvider, ...(admins ? { admins } : {}) },
        ...(byok ? { byok } : {}),
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    const { port } = server.address();

    /* `as` is the whole ergonomic point: every request below says who is
     * making it, and `as(null)` is a stranger with no cookie at all. */
    const headers = (who) => (who
        ? { cookie: `${SESSION_COOKIE}=${encodeURIComponent(sessions.issue(who))}` }
        : {});

    return {
        sessions,
        get: (path, who = null) => fetch(`http://127.0.0.1:${port}${path}`, {
            headers: headers(who),
        }),
        /* A request carrying a cookie value verbatim, for the forgery tests:
         * `who` goes through the real signer, which is exactly what a forgery
         * must not be able to do. */
        withCookie: (path, token) => fetch(`http://127.0.0.1:${port}${path}`, {
            headers: { cookie: `${SESSION_COOKIE}=${encodeURIComponent(token)}` },
        }),
        send: (method, path, body, who = null) => fetch(`http://127.0.0.1:${port}${path}`, {
            method,
            headers: { 'content-type': 'application/json', ...headers(who) },
            body: body === undefined ? undefined : JSON.stringify(body),
        }),
    };
}

/* ------------------------------------------------- the surfaces */

/*
 * ONE TEST PER SURFACE, and that is not style.
 *
 * These were one test with nine assertions, and the negative control is what
 * showed up the problem: assert stops at the first failure, so against an
 * unguarded build the single test proved only that the LISTING leaked. The
 * other eight surfaces were riding on it. Split, each one fails on its own
 * when enforcement is removed -- which is the only way to know all nine are
 * actually being checked.
 */

/** A private game of Alice's, with every artefact a surface could serve. */
function alicesSecret() {
    const repoRoot = scratch();
    writeGame(repoRoot, 'alices-secret', {
        owner: ALICE, visibility: 'private',
        zip: 'PK-pretend-a-zip', disc: 'ISO-pretend-a-disc',
    });
    mkdirSync(join(repoRoot, 'games', 'alices-secret', 'preview'), { recursive: true });
    writeFileSync(join(repoRoot, 'games', 'alices-secret', 'preview', 'shot-1.png'), 'PNG');
    writeFileSync(join(repoRoot, 'public', 'game.html'),
        '<title>Quovel</title>\n'
        + '<meta property="og:title" content="Quovel">\n'
        + '<meta name="description" content="generic">\n'
        + '<meta property="og:type" content="website">\n'
        + '<meta property="og:site_name" content="Quovel">\n');
    return repoRoot;
}

/* Both outsiders, every time: a signed-in stranger and nobody at all. A rule
 * that refused only anonymous callers would pass half of these. */
const OUTSIDERS = [[BOB, 'another user'], [null, 'a stranger']];

test('surface 1/9: the listing does not include it', { skip: !expressAvailable }, async () => {
    const http = await serve(alicesSecret(), fakeQueue());
    for (const [who, label] of OUTSIDERS) {
        const { games } = await (await http.get('/api/games', who)).json();
        assert.deepEqual(games.map((g) => g.slug), [], label);
    }
});

test('surface 2/9: the detail object is a 404', { skip: !expressAvailable }, async () => {
    /* Seventeen fields including the prompt, the description and the lineage. */
    const http = await serve(alicesSecret(), fakeQueue());
    for (const [who, label] of OUTSIDERS) {
        assert.equal((await http.get('/api/games/alices-secret', who)).status, 404, label);
    }
});

test('surface 3/9: the log is a 404', { skip: !expressAvailable }, async () => {
    /* forge writes the prompt into the log header verbatim and the whole
     * instruction payload into the body; this route serves 500 lines of it. */
    const http = await serve(alicesSecret(), fakeQueue());
    for (const [who, label] of OUTSIDERS) {
        const res = await http.get('/api/games/alices-secret/log', who);
        assert.equal(res.status, 404, label);
        assert.ok(!(await res.text()).includes('the prompt of'), `${label}: no prompt`);
    }
});

test('surface 4/9: the stream is a 404', { skip: !expressAvailable }, async () => {
    /* Worse than the log: replayed from byte zero, so it is the whole file. */
    const http = await serve(alicesSecret(), fakeQueue());
    for (const [who, label] of OUTSIDERS) {
        assert.equal((await http.get('/api/forge/alices-secret/stream', who)).status, 404, label);
    }
});

test('surface 5/9: a screenshot is a 404', { skip: !expressAvailable }, async () => {
    /* Raw PNG bytes. This route never consulted a game record at all. */
    const http = await serve(alicesSecret(), fakeQueue());
    for (const [who, label] of OUTSIDERS) {
        assert.equal(
            (await http.get('/api/games/alices-secret/preview/shot-1.png', who)).status,
            404, label,
        );
    }
});

test('surface 6/9: the SD package is a 404', { skip: !expressAvailable }, async () => {
    /*
     * The playable game, as bytes. Keyed on dist/ and not games/ -- dist/
     * holds four reference packages with no game directory at all -- so a
     * filter written over the listing would have left this wide open.
     */
    const http = await serve(alicesSecret(), fakeQueue());
    for (const [who, label] of OUTSIDERS) {
        const res = await http.get('/downloads/alices-secret-sd.zip', who);
        assert.equal(res.status, 404, label);
        assert.ok(!(await res.text()).includes('PK-pretend'), `${label}: no bytes`);
    }
});

test('surface 6b/9: the collector DISC is a 404 too', { skip: !expressAvailable }, async () => {
    /*
     * THE ONE THIS MERGE WAS ABOUT.
     *
     * Prompt 25 added GET /downloads/<slug>-disc.iso as a SECOND artifact
     * through the same route, on main, while Prompt 26 was on a branch. So
     * whichever side won the merge decided whether a private game's disc
     * image was downloadable by anyone who could guess the name -- and
     * neither branch's tests could have noticed: Prompt 25's predate
     * ownership, Prompt 26's predate the disc.
     *
     * It passes because the gate is keyed on the SLUG and sits ahead of
     * sendFile, so it covered the new artifact the moment the resolver landed.
     * That is the property worth pinning, not the 404 itself: the next
     * artifact through this route gets it for free, and this test says so.
     */
    const http = await serve(alicesSecret(), fakeQueue());
    for (const [who, label] of OUTSIDERS) {
        const res = await http.get('/downloads/alices-secret-disc.iso', who);
        assert.equal(res.status, 404, label);
        assert.ok(!(await res.text()).includes('ISO-pretend'), `${label}: no bytes`);
    }
    /* And the owner still gets it, so this is not passing by refusing all. */
    assert.equal((await http.get('/downloads/alices-secret-disc.iso', ALICE)).status, 200);
});

test('surface 7/9: the unfurled page carries no game data',
    { skip: !expressAvailable }, async () => {
        /*
         * The only surface a crawler reads, because it needs no JavaScript.
         * And the page must be INDISTINGUISHABLE from one for a game that
         * never existed -- an explicit 404 here would itself answer "does
         * this game exist", which is why the route falls through instead.
         */
        const repoRoot = alicesSecret();
        const http = await serve(repoRoot, fakeQueue());
        const absent = await (await http.get('/game.html?slug=never-forged-at-all', null)).text();

        for (const [who, label] of OUTSIDERS) {
            const html = await (await http.get('/game.html?slug=alices-secret', who)).text();
            assert.ok(!html.includes('ALICES-SECRET'), `${label}: no title`);
            assert.ok(!html.includes('the prompt of alices-secret'), `${label}: no prompt`);
            assert.equal(html, absent,
                `${label}: byte-for-byte the page a nonexistent game gets`);
        }
    });

test('surface 8/9: remixing it is a 404', { skip: !expressAvailable }, async () => {
    /* A remix would fork the game AND write its slug into a child record. */
    const http = await serve(alicesSecret(), fakeQueue());
    assert.equal((await http.send('POST', '/api/games/alices-secret/remix',
        { prompt: 'twice as fast' }, BOB)).status, 404);
    assert.equal((await http.send('POST', '/api/games/alices-secret/remix',
        { prompt: 'twice as fast' }, null)).status, 401, 'a stranger is asked to sign in first');
});

test('surface 9/9: changing its visibility is a 404', { skip: !expressAvailable }, async () => {
    /* 404 rather than 403: a 403 would confirm the game exists. */
    const http = await serve(alicesSecret(), fakeQueue());
    assert.equal((await http.send('PATCH', '/api/games/alices-secret/visibility',
        { visibility: 'public' }, BOB)).status, 404);
    assert.equal((await http.send('PATCH', '/api/games/alices-secret/visibility',
        { visibility: 'public' }, null)).status, 401);
});

test('and the owner can reach all of it, so none of the nine passes by refusing everybody',
    { skip: !expressAvailable }, async () => {
        /*
         * THE POSITIVE CONTROL. Nine refusals are also what a server that
         * answered 404 to everything would produce, and that server would be
         * broken rather than secure.
         */
        const http = await serve(alicesSecret(), fakeQueue());

        assert.deepEqual(
            (await (await http.get('/api/games', ALICE)).json()).games.map((g) => g.slug),
            ['alices-secret'],
        );
        assert.equal((await http.get('/api/games/alices-secret', ALICE)).status, 200);
        assert.equal((await http.get('/api/games/alices-secret/log', ALICE)).status, 200);
        assert.equal(
            (await http.get('/api/games/alices-secret/preview/shot-1.png', ALICE)).status, 200,
        );
        assert.equal((await http.get('/downloads/alices-secret-sd.zip', ALICE)).status, 200);
        assert.ok((await (await http.get('/game.html?slug=alices-secret', ALICE)).text())
            .includes('ALICES-SECRET'));
        assert.equal((await http.send('PATCH', '/api/games/alices-secret/visibility',
            { visibility: 'unlisted' }, ALICE)).status, 200);
    });

test('an owner id never reaches a client, but "mine" does',
    { skip: !expressAvailable }, async () => {
        /*
         * The prompt asks for ownership to be ENFORCED, never displayed. An
         * owner id is an account identifier, and publishing one on every
         * public game would hand out a map of which account made what for no
         * feature at all. One bit is what a page actually needs.
         */
        const repoRoot = scratch();
        writeGame(repoRoot, 'alices-public', { owner: ALICE, visibility: 'public' });
        const http = await serve(repoRoot, fakeQueue());

        const seen = await (await http.get('/api/games', BOB)).json();
        assert.deepEqual(seen.games.map((g) => g.slug), ['alices-public']);
        assert.ok(!('owner' in seen.games[0]), 'no owner id on the wire');
        assert.equal(seen.games[0].mine, false);
        assert.equal(seen.games[0].visibility, 'public');

        const asOwner = await (await http.get('/api/games/alices-public', ALICE)).json();
        assert.ok(!('owner' in asOwner), 'nor on the detail object');
        assert.equal(asOwner.mine, true);

        const raw = JSON.stringify(await (await http.get('/api/games', BOB)).json());
        assert.ok(!raw.includes(ALICE), 'the id appears nowhere in the response body');
    });

test('unlisted works by link and is absent from the gallery',
    { skip: !expressAvailable }, async () => {
        /* The pair of behaviours that IS the definition of unlisted, proved
         * through HTTP rather than only against the predicates. */
        const repoRoot = scratch();
        writeGame(repoRoot, 'shared-by-link', {
            owner: ALICE, visibility: 'unlisted', zip: 'z',
        });
        const http = await serve(repoRoot, fakeQueue());

        const { games } = await (await http.get('/api/games', BOB)).json();
        assert.deepEqual(games.map((g) => g.slug), [], 'not listed');

        assert.equal((await http.get('/api/games/shared-by-link', BOB)).status, 200,
            'but reachable by anyone holding the link');
        assert.equal((await http.get('/downloads/shared-by-link-sd.zip', BOB)).status, 200,
            'including the package -- a link you can open is a game you can play');
        assert.equal((await http.get('/api/games/shared-by-link', null)).status, 200,
            'and a stranger with the link needs no account');
    });

test('a private ancestor becomes an unknown hop, not a named one',
    { skip: !expressAvailable }, async () => {
        /*
         * A public child of a private parent. The child's own record names the
         * parent slug and cannot unsay it, but the parent's TITLE is genuinely
         * private -- and `known: false` is the flag the client already renders
         * as plain text with no link, so an unviewable hop and a deleted one
         * look identical on the page.
         */
        const repoRoot = scratch();
        writeGame(repoRoot, 'hidden-parent', { owner: ALICE, visibility: 'private' });
        writeGame(repoRoot, 'public-child', {
            owner: BOB, visibility: 'public', parent: 'hidden-parent',
        });
        const http = await serve(repoRoot, fakeQueue());

        const asBob = await (await http.get('/api/games/public-child', BOB)).json();
        assert.deepEqual(asBob.lineage, [{ slug: 'hidden-parent', title: null, known: false }]);

        const asAlice = await (await http.get('/api/games/public-child', ALICE)).json();
        assert.deepEqual(asAlice.lineage,
            [{ slug: 'hidden-parent', title: 'HIDDEN-PARENT', known: true }]);
    });

test('a private remix does not tick a public parent\'s remix count',
    { skip: !expressAvailable }, async () => {
        /*
         * Otherwise the existence of a private game is published as an
         * increment a stranger can watch -- and can be probed for deliberately
         * by remixing a game and reading the delta.
         */
        const repoRoot = scratch();
        writeGame(repoRoot, 'popular', { owner: ALICE, visibility: 'public' });
        writeGame(repoRoot, 'quiet-remix', {
            owner: BOB, visibility: 'private', parent: 'popular',
        });
        const http = await serve(repoRoot, fakeQueue());

        const toStranger = await (await http.get('/api/games/popular', null)).json();
        assert.equal(toStranger.remixCount, 0, 'a stranger counts only what they can see');

        const toBob = await (await http.get('/api/games/popular', BOB)).json();
        assert.equal(toBob.remixCount, 1, 'Bob counts his own');
    });

test('surprise rolls only over games the caller may list',
    { skip: !expressAvailable }, async () => {
        /*
         * The response names the parent's slug AND its title, so an
         * unfiltered roll hands out the name of a random private game to
         * anybody who presses the button. And the refusal has to describe the
         * set that was actually rolled over: the old sentence would have told
         * Bob his games "were made before forge kept a record", which is a
         * confident lie about somebody else's library.
         */
        const repoRoot = scratch();
        writeGame(repoRoot, 'alices-secret', { owner: ALICE, visibility: 'private' });
        const http = await serve(repoRoot, fakeQueue());

        const refused = await http.send('POST', '/api/surprise', {}, BOB);
        assert.equal(refused.status, 409);
        const { error } = await refused.json();
        assert.match(error, /belong to other people/);
        assert.ok(!error.includes('alices-secret'), 'and it does not name the game');
        assert.ok(!/made before/.test(error), 'nor claim they predate the record format');

        /* Alice can roll over her own. */
        assert.equal((await http.send('POST', '/api/surprise', {}, ALICE)).status, 201);
    });

test('a remix of someone else\'s public game is the remixer\'s own and private',
    { skip: !expressAvailable }, async () => {
        const repoRoot = scratch();
        writeGame(repoRoot, 'alices-public', { owner: ALICE, visibility: 'public' });
        const queue = fakeQueue();
        const http = await serve(repoRoot, queue);

        assert.equal((await http.send('POST', '/api/games/alices-public/remix',
            { prompt: 'twice as fast' }, BOB)).status, 201);

        assert.deepEqual(queue.calls, [{
            prompt: 'twice as fast',
            parent: 'alices-public',
            owner: BOB,
            visibility: 'private',
            /* Prompt 37: who pays. Bob is not on the admin allowlist, so the
             * monthly cap can pause him -- which is the whole point of the
             * free tier being the thing it pauses. */
            keySource: 'house',
            isOwner: false,
        }]);
    });

/* ------------------------------------------------- the toggle */

test('an owner can change a visibility and nobody else can',
    { skip: !expressAvailable }, async () => {
        const repoRoot = scratch();
        writeGame(repoRoot, 'alices-game', { owner: ALICE, visibility: 'private' });
        const http = await serve(repoRoot, fakeQueue());

        const ok = await http.send('PATCH', '/api/games/alices-game/visibility',
            { visibility: 'public' }, ALICE);
        assert.equal(ok.status, 200);
        assert.deepEqual(await ok.json(), {
            slug: 'alices-game', visibility: 'public', mine: true,
        });

        /* It reached the disk, and took nothing else with it. */
        const { record } = readGameJson(join(repoRoot, 'games', 'alices-game'));
        assert.equal(record.visibility, 'public');
        assert.equal(record.owner, ALICE);
        assert.equal(record.title, 'ALICES-GAME', 'the rest of the record survived');
        assert.equal(record.prompt, 'the prompt of alices-game');

        /* Now that it is public, Bob can see it -- but still not change it. */
        assert.equal((await http.get('/api/games/alices-game', BOB)).status, 200);
        const refused = await http.send('PATCH', '/api/games/alices-game/visibility',
            { visibility: 'private' }, BOB);
        assert.equal(refused.status, 403, 'a 403, because its existence is no longer a secret');
        assert.match((await refused.json()).error, /not your game/);
    });

test('a level that is not one of the three is refused by name',
    { skip: !expressAvailable }, async () => {
        const repoRoot = scratch();
        writeGame(repoRoot, 'alices-game', { owner: ALICE, visibility: 'private' });
        const http = await serve(repoRoot, fakeQueue());

        for (const bad of ['friends', 'PUBLIC', '', null, 7]) {
            const res = await http.send('PATCH', '/api/games/alices-game/visibility',
                { visibility: bad }, ALICE);
            assert.equal(res.status, 400, JSON.stringify(bad));
            assert.match((await res.json()).error, /private, unlisted, public/);
        }
        /* The record is untouched by any of them. */
        assert.equal(readGameJson(join(repoRoot, 'games', 'alices-game')).record.visibility,
            'private');
    });

test('an unowned game says so rather than claiming it belongs to somebody else',
    { skip: !expressAvailable }, async () => {
        /* Like games/pong-but-the-paddles-are-sharks, once the only committed
         * game (removed in December 2026): no record, so nothing to hold an owner. "You do not own this" would be
         * misleading when the truth is that nobody does. */
        const repoRoot = scratch();
        writeGame(repoRoot, 'ancient-game', { record: false });
        const http = await serve(repoRoot, fakeQueue());

        const res = await http.send('PATCH', '/api/games/ancient-game/visibility',
            { visibility: 'private' }, ALICE);
        assert.equal(res.status, 403);
        assert.match((await res.json()).error, /has no owner/);
    });

/* ------------------------------------------------- the quotas */

test('two logged-in users see their own daily quotas enforced',
    { skip: !expressAvailable }, async () => {
        /*
         * THE DONE-WHEN, stated as plainly as it can be: Alice spends her
         * allowance, is refused, and Bob -- who has spent nothing -- is not.
         *
         * The real queue, not the fake one, because the counting is the thing
         * being tested and the fake queue does not count. spawnForge is
         * stubbed so no child is ever started.
         */
        const repoRoot = scratch();
        /*
         * BOTH DATED TODAY, EXPLICITLY. This read `createdAt: 'today'` until
         * Prompt 37, and that option did not exist on writeGame -- it was
         * dropped on the floor and the record got the fixture default, which
         * happens to be the same day as the injected clock. So the test was
         * right by coincidence and would have gone on passing if the default
         * had ever moved. Prompt 37 gave writeGame a real `createdAt` (the
         * free-tier counter needs records on different days), which turned
         * the string 'today' into a date that matches nothing and failed
         * this immediately.
         */
        writeGame(repoRoot, 'alice-one', { owner: ALICE, createdAt: '2026-10-18T08:00:00.000Z' });
        writeGame(repoRoot, 'alice-two', { owner: ALICE, createdAt: '2026-10-18T08:30:00.000Z' });

        const queue = createQueue({
            repoRoot,
            spawnForge: () => ({ on() {}, once() {}, kill() {}, stdout: null, stderr: null }),
            runsPerDay: 2,
            now: () => new Date(Date.UTC(2026, 9, 18, 9, 0, 0)),
        });
        const http = await serve(repoRoot, queue);

        /* Alice already has two games dated today, which is her limit. */
        const refused = await http.send('POST', '/api/forge', { prompt: 'one more game' }, ALICE);
        assert.equal(refused.status, 429, 'a rate that lifts with time');
        const { error } = await refused.json();
        assert.match(error, /forged 2 games today/);
        assert.match(error, /limit of 2/);
        assert.match(error, /resets at midnight/, 'and says when it lifts');

        /* Bob is a different user with a different count. THIS is the
         * assertion that makes the quota per-user rather than global. */
        const allowed = await http.send('POST', '/api/forge', { prompt: 'bobs first game' }, BOB);
        assert.equal(allowed.status, 201, await allowed.text());
    });

test('a day boundary releases the quota', { skip: !expressAvailable }, async () => {
    /*
     * The first test in this repository to move a clock. createQueue has
     * taken an injectable `now` since Prompt 21 and nothing had ever passed
     * one -- so this is also the first exercise of that seam.
     */
    const repoRoot = scratch();
    writeGame(repoRoot, 'alice-one', { owner: ALICE });

    const atNoonOn = (day) => createQueue({
        repoRoot,
        spawnForge: () => ({ on() {}, once() {}, kill() {}, stdout: null, stderr: null }),
        runsPerDay: 1,
        now: () => new Date(Date.UTC(2026, 9, day, 12, 0, 0)),
    });

    /* alice-one is dated 2026-10-18, so on the 18th she is at her limit. */
    const sameDay = await serve(repoRoot, atNoonOn(18));
    assert.equal((await sameDay.send('POST', '/api/forge', { prompt: 'again today' }, ALICE))
        .status, 429);

    /* The next day, the same records, the same limit -- and she may forge. */
    const nextDay = await serve(repoRoot, atNoonOn(19));
    assert.equal((await nextDay.send('POST', '/api/forge', { prompt: 'a new day' }, ALICE))
        .status, 201);
});

test('the stored-games cap is counted per user and is not a rate',
    { skip: !expressAvailable }, async () => {
        const repoRoot = scratch();
        writeGame(repoRoot, 'alice-one', { owner: ALICE });
        writeGame(repoRoot, 'alice-two', { owner: ALICE });
        writeGame(repoRoot, 'bob-one', { owner: BOB });

        const queue = createQueue({
            repoRoot,
            spawnForge: () => ({ on() {}, once() {}, kill() {}, stdout: null, stderr: null }),
            storedPerUser: 2,
            now: () => new Date(Date.UTC(2026, 9, 25, 9, 0, 0)),
        });
        const http = await serve(repoRoot, queue);

        const refused = await http.send('POST', '/api/forge', { prompt: 'a third game' }, ALICE);
        assert.equal(refused.status, 403, 'not 429 -- waiting will not help');
        const { error } = await refused.json();
        assert.match(error, /You have 2 games/);
        assert.match(error, /Delete one/, 'and says what would');

        /* Bob has one game, so the cap is his own and not the server's. */
        assert.equal((await http.send('POST', '/api/forge', { prompt: 'bobs second' }, BOB))
            .status, 201);
    });

test('a game being built counts before it has a record',
    { skip: !expressAvailable }, async () => {
        /*
         * game.json is written LAST, so a quota that read only the disk would
         * let somebody queue their whole allowance again during the twenty
         * minutes the first one takes. The in-flight fold is the same one
         * games.js uses for remix counts.
         */
        const repoRoot = scratch();
        const queue = createQueue({
            repoRoot,
            /* Never exits, so the first job stays in flight for the test. */
            spawnForge: () => ({ on() {}, once() {}, kill() {}, stdout: null, stderr: null }),
            runsPerDay: 1,
            now: () => new Date(Date.UTC(2026, 9, 18, 9, 0, 0)),
        });
        const http = await serve(repoRoot, queue);

        assert.equal((await http.send('POST', '/api/forge', { prompt: 'the first one' }, ALICE))
            .status, 201);

        const refused = await http.send('POST', '/api/forge', { prompt: 'a second one' }, ALICE);
        assert.equal(refused.status, 429, 'the in-flight build has already spent the allowance');
        /* Singular, because "1 games" is the kind of sentence that makes a
         * product feel unfinished -- and this is user-facing copy. */
        assert.match((await refused.json()).error, /forged 1 game today/);
    });

test('an in-flight private build is not listed to anybody else',
    { skip: !expressAvailable }, async () => {
        /*
         * The pendingSummary seam. For the whole of a build there is no record
         * -- the only thing that knows the game is private is the job -- and
         * this is the window in which somebody is actually watching.
         */
        const repoRoot = scratch();
        const queue = createQueue({
            repoRoot,
            spawnForge: () => ({ on() {}, once() {}, kill() {}, stdout: null, stderr: null }),
            now: () => new Date(Date.UTC(2026, 9, 18, 9, 0, 0)),
        });
        const http = await serve(repoRoot, queue);

        const created = await http.send('POST', '/api/forge',
            { prompt: 'a lone diver dodges jellyfish' }, ALICE);
        assert.equal(created.status, 201);
        const { slug } = await created.json();

        /* No directory yet, so every answer about it comes from the job. */
        assert.deepEqual(
            (await (await http.get('/api/games', BOB)).json()).games.map((g) => g.slug),
            [],
            'not in Bob\'s listing',
        );
        assert.equal((await http.get(`/api/games/${slug}`, BOB)).status, 404);
        assert.equal((await http.get(`/api/forge/${slug}/stream`, BOB)).status, 404);

        /* Alice sees her own build immediately -- the newest thing there is. */
        const mine = await (await http.get('/api/games', ALICE)).json();
        assert.deepEqual(mine.games.map((g) => g.slug), [slug]);
        assert.equal(mine.games[0].status, 'building');
    });

test('a collision with a game the caller cannot see does not describe it',
    { skip: !expressAvailable }, async () => {
        /*
         * The one leak this prompt does NOT close, narrowed. Two games cannot
         * share a directory and slugify is deterministic, so a guessed prompt
         * must still collide -- but the refusal no longer says whether the
         * game is building or finished, nor points at a URL the caller cannot
         * open.
         */
        const repoRoot = scratch();
        writeGame(repoRoot, 'a-lone-diver', { owner: ALICE, visibility: 'private' });
        const queue = createQueue({
            repoRoot,
            spawnForge: () => ({ on() {}, once() {}, kill() {}, stdout: null, stderr: null }),
            now: () => new Date(Date.UTC(2026, 9, 18, 9, 0, 0)),
        });
        const http = await serve(repoRoot, queue);

        const res = await http.send('POST', '/api/forge', { prompt: 'a lone diver' }, BOB);
        assert.equal(res.status, 409);
        const { error } = await res.json();
        assert.match(error, /is taken/);
        assert.ok(!error.includes('/api/games/'), 'no pointer at a page he cannot open');

        /* Alice gets the useful version, because for her it is her own game. */
        const toOwner = await http.send('POST', '/api/forge', { prompt: 'a lone diver' }, ALICE);
        assert.match((await toOwner.json()).error, /already exists/);
    });

/* ------------------------------------------------- anonymous */

test('forging anonymously is refused with somewhere to go',
    { skip: !expressAvailable }, async () => {
        const repoRoot = scratch();
        writeGame(repoRoot, 'alices-public', { owner: ALICE, visibility: 'public' });
        const http = await serve(repoRoot, fakeQueue());

        for (const [path, body] of [
            ['/api/forge', { prompt: 'a game' }],
            ['/api/games/alices-public/remix', { prompt: 'faster' }],
            ['/api/surprise', {}],
        ]) {
            const res = await http.send('POST', path, body, null);
            assert.equal(res.status, 401, path);
            const answer = await res.json();
            assert.match(answer.error, /Sign in/);
            assert.equal(answer.signIn, '/auth/signin', 'and says where');
        }
    });

test('a stranger can still browse what is public', { skip: !expressAvailable }, async () => {
    /* Enforcement must not turn the gallery into a login wall: the product is
     * a gallery, and a public game is public. */
    const repoRoot = scratch();
    writeGame(repoRoot, 'alices-public', { owner: ALICE, visibility: 'public', zip: 'z' });
    writeGame(repoRoot, 'ancient-game', { record: false });
    const http = await serve(repoRoot, fakeQueue());

    const { games } = await (await http.get('/api/games', null)).json();
    assert.deepEqual(games.map((g) => g.slug).sort(), ['alices-public', 'ancient-game']);
    assert.equal((await http.get('/api/games/alices-public', null)).status, 200);
    assert.equal((await http.get('/downloads/alices-public-sd.zip', null)).status, 200);
});

test('a forged session cookie is not a session', { skip: !expressAvailable }, async () => {
    /*
     * The signature is the only thing standing between a cookie and an
     * identity, so this asserts the obvious attack rather than assuming
     * node:crypto was wired up correctly: a payload that SAYS it is Alice,
     * signed with the wrong key, and signed with no key at all.
     */
    const repoRoot = scratch();
    writeGame(repoRoot, 'alices-secret', { owner: ALICE, visibility: 'private' });
    const http = await serve(repoRoot, fakeQueue());

    const payload = Buffer.from(JSON.stringify({
        sub: ALICE, iat: 0, exp: 2 ** 40,
    })).toString('base64url');
    const elsewhere = createSessions({ secret: 'a-different-secret-of-at-least-32-chars' });

    const forgeries = {
        'no signature at all': `${payload}.`,
        'a made-up signature': `${payload}.not-a-signature`,
        'no separator': payload,
        'signed with a different secret': elsewhere.issue(ALICE),
        'an empty cookie': '',
        'a signature from a different payload': `${payload}.${
            createSessions({ secret: SECRET }).issue(BOB).split('.')[1]}`,
    };
    for (const [why, token] of Object.entries(forgeries)) {
        const answer = await http.withCookie('/api/games/alices-secret', token);
        assert.equal(answer.status, 404, why);
    }

    /*
     * And an EXPIRED but correctly signed token, which is the one forgery the
     * signature cannot catch -- only the exp check can.
     */
    const past = createSessions({
        secret: SECRET,
        now: () => new Date(Date.UTC(2020, 0, 1)),
    });
    assert.equal(
        (await http.withCookie('/api/games/alices-secret', past.issue(ALICE))).status,
        404,
        'a session signed five years ago has expired',
    );

    /* And the properly signed one works, so the refusals above are about the
     * token rather than about the route being broken for everybody. */
    assert.equal((await http.get('/api/games/alices-secret', ALICE)).status, 200);
});

test('the limit sentences are sentences, singular and plural', { skip: !expressAvailable }, async () => {
    /*
     * These strings ARE the UI: public/forge.js shows the server's own
     * sentence verbatim, on purpose, because "the server's own sentence
     * already says what to do next" and replacing it with a generic apology
     * throws away the only useful part. So "1 games" is not a nitpick -- it
     * is the copy a user reads at the moment they are blocked.
     */
    const cases = [
        /* Prompt 37 renamed the daily allowance in the copy, because it is
         * now the FREE TIER's and there is a way out of it that the sentence
         * has to name. The singular/plural agreement is what this test is
         * actually about and is unchanged. */
        { runsPerDay: 1, games: 1, want: /forged 1 game today, which is the free tier's limit of 1\./ },
        { runsPerDay: 2, games: 2, want: /forged 2 games today, which is the free tier's limit of 2\./ },
        { storedPerUser: 1, games: 1, want: /You have 1 game, which is the limit of 1\./ },
        { storedPerUser: 2, games: 2, want: /You have 2 games, which is the limit of 2\./ },
    ];

    for (const { games, want, ...limits } of cases) {
        const repoRoot = scratch();
        for (let i = 0; i < games; i += 1) {
            writeGame(repoRoot, `alice-${i}`, { owner: ALICE });
        }
        const queue = createQueue({
            repoRoot,
            spawnForge: () => ({ on() {}, once() {}, kill() {}, stdout: null, stderr: null }),
            now: () => new Date(Date.UTC(2026, 9, 18, 9, 0, 0)),
            ...limits,
        });
        const http = await serve(repoRoot, queue);
        const res = await http.send('POST', '/api/forge', { prompt: 'one more please' }, ALICE);
        assert.match((await res.json()).error, want, JSON.stringify(limits));
    }
});

test('the taken-names set is NOT filtered, or the picker proposes slugs that exist',
    { skip: !expressAvailable }, async () => {
        /*
         * MUTATION SURVIVOR. Building `existingSlugs` from the filtered
         * candidates instead of every game survived a green suite, and the
         * bug it allows is nasty precisely because it looks like a tidy-up:
         *
         * `candidates` must be filtered -- the response names the parent's
         * slug and title. `existingSlugs` must NOT be -- a directory name is
         * taken whether or not this caller can see what took it, because two
         * games cannot share a directory. Filter both and the picker
         * confidently proposes a slug that already exists on disk, which the
         * queue then refuses with a 409 no sentence on the page can explain.
         *
         * Driven through the REAL queue, because the fake one does not refuse
         * collisions and so cannot show the symptom.
         */
        const repoRoot = scratch();

        /* Alice owns a public game Bob may roll over... */
        writeGame(repoRoot, 'scrap-runner', { owner: ALICE, visibility: 'public' });

        /*
         * ...and every slug that roll could produce already exists as one of
         * Alice's PRIVATE games, which Bob cannot see. If the taken-set were
         * filtered to what Bob can see, it would look empty and the picker
         * would hand back a slug whose directory is already there.
         */
        const mutations = loadMutations({ repoRoot });
        for (const mutation of mutations) {
            const prompt = surprisePrompt({ slug: 'scrap-runner', record: { title: 'SCRAP-RUNNER' } },
                mutation);
            writeGame(repoRoot, slugify(prompt), { owner: ALICE, visibility: 'private' });
        }

        const queue = createQueue({
            repoRoot,
            spawnForge: () => ({ on() {}, once() {}, kill() {}, stdout: null, stderr: null }),
            now: () => new Date(Date.UTC(2026, 9, 18, 9, 0, 0)),
        });
        const http = await serve(repoRoot, queue);

        const res = await http.send('POST', '/api/surprise', {}, BOB);
        const body = await res.json();

        /*
         * The honest answer is "every twist has been tried" -- a 409 the page
         * can explain. What must NOT happen is a 201 naming a slug that
         * already exists, or a 409 from the COLLISION check, which would mean
         * the picker proposed something impossible.
         */
        assert.equal(res.status, 409, JSON.stringify(body));
        assert.match(body.error, /Every twist has already been tried/);
        assert.ok(!/already exists|is taken/.test(body.error),
            'a collision refusal here means the picker proposed a slug it should have skipped');
    });

/* ------------------------------------------------- the monthly spend cap */

/*
 * A real queue with a pinned clock, records written by hand, and no child ever
 * started. `spawnForge` returns an inert handle so the forge route can answer
 * 201 without a process.
 */
function cappedQueue(repoRoot, { capCents, day = 18, month = 9 } = {}) {
    return createQueue({
        repoRoot,
        spawnForge: () => ({ on() {}, once() {}, kill() {}, stdout: null, stderr: null }),
        monthlyCapCents: capCents,
        now: () => new Date(Date.UTC(2026, month, day, 9, 0, 0)),
    });
}

/** A game of Alice's that cost `usd`, dated in the given month. */
function spentGame(repoRoot, slug, usd, { month = '2026-10', day = '05', keySource } = {}) {
    writeGame(repoRoot, slug, { owner: ALICE, visibility: 'private' });
    const path = join(repoRoot, 'games', slug, 'game.json');
    const record = JSON.parse(readFileSync(path, 'utf8'));
    record.costUsd = usd;
    record.createdAt = `${month}-${day}T12:00:00.000Z`;
    /* Absent by default, which is what a pre-Prompt-37 record looks like and
     * must still read as the house's. */
    if (keySource !== undefined) {
        record.keySource = keySource;
    }
    writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);
}

test('under the cap, forging works', { skip: !expressAvailable }, async () => {
    /*
     * The positive control, and it goes first. A cap that refused everything
     * would pass every test below while being completely broken.
     */
    const repoRoot = scratch();
    spentGame(repoRoot, 'cheap-one', 1.50);
    const http = await serve(repoRoot, cappedQueue(repoRoot, { capCents: 5000 }));

    assert.equal((await http.send('POST', '/api/forge', { prompt: 'one more game' }, ALICE))
        .status, 201);
});

test('at the cap, the FREE TIER pauses -- for every user on the house key',
    { skip: !expressAvailable }, async () => {
        /*
         * PROMPT 28's done-when, narrowed by PROMPT 37.
         *
         * This test used to be called "forging pauses for EVERYBODY" and
         * asserted exactly that, with a comment arguing it: "the bill is the
         * instance's, not a user's, and a cap that only stopped the big
         * spender would not stop the bill". That argument is still right
         * about the bill and was wrong about the blast radius, which is what
         * Prompt 37 changes: the cap exists to stop the OPERATOR's spend
         * running away while strangers forge, and it now stops exactly that
         * and nothing else. The two accounts it no longer pauses are tested
         * immediately below; this one is the case that must keep working,
         * because a cap nobody is paused by is not a cap.
         *
         * Bob, who has spent nothing, is still paused. That half never
         * changed: a free tier funded from one bill cannot be metered per
         * user, or the bill is whatever everybody spends together.
         */
        const repoRoot = scratch();
        spentGame(repoRoot, 'alices-expensive-game', 30.00);
        spentGame(repoRoot, 'alices-other-game', 20.50);
        const http = await serve(repoRoot, cappedQueue(repoRoot, { capCents: 5000 }));

        for (const who of [ALICE, BOB]) {
            const res = await http.send('POST', '/api/forge', { prompt: `a game for ${who}` }, who);
            assert.equal(res.status, 503, `${who} must be paused too`);
            const { error, code } = await res.json();
            assert.equal(code, 'free_tier_paused', who);
            assert.match(error, /free tier is paused/, who);
            assert.match(error, /\$50\.50/, 'it says what was spent');
            assert.match(error, /cap of \$50\.00/, 'and what the cap is');
            /* And it names the way through, which there now is. */
            assert.match(error, /your own\s+Anthropic API key/, `${who}: the remedy`);
            /*
             * It must NOT read like a per-user quota. "You have forged..."
             * would tell Bob he had spent fifty dollars, which is false and
             * would send him looking at his own games.
             */
            assert.ok(!/You have/.test(error), `${who}: not phrased as a personal limit`);
            assert.ok(!/midnight/.test(error), 'and not the daily wording');
        }
    });

test('the cap never pauses the OPERATOR\'s own account',
    { skip: !expressAvailable }, async () => {
        /*
         * Prompt 37, in as many words: "the cap pauses the free tier, never
         * my own account."
         *
         * The reason is not a privilege, it is a tautology. The cap exists to
         * protect ONE bill -- the operator's -- from strangers. Pausing the
         * person whose bill it is does not protect anything; it locks them
         * out of their own instance at exactly the moment they would want to
         * look at it, and the remedy the message offers everybody else
         * ("bring your own key") is nonsense addressed to the person who
         * already owns the house key.
         *
         * ALICE is the operator here and BOB is the control, over the SAME
         * records and the same cap -- so this cannot pass against a server
         * that had simply stopped enforcing the cap.
         */
        const repoRoot = scratch();
        spentGame(repoRoot, 'well-over', 60.00);
        const http = await serve(repoRoot, cappedQueue(repoRoot, { capCents: 5000 }),
            { admins: [ALICE] });

        assert.equal(
            (await http.send('POST', '/api/forge', { prompt: 'the operator forges' }, ALICE)).status,
            201, 'the operator is never paused by their own cap',
        );
        assert.equal(
            (await http.send('POST', '/api/forge', { prompt: 'a stranger forges' }, BOB)).status,
            503, 'and the control proves the cap is still on',
        );
    });

test('the cap never pauses a user forging on their OWN key',
    { skip: !expressAvailable }, async () => {
        /*
         * The other half of Prompt 37's pricing: a BYOK run bills Anthropic
         * directly and costs this instance nothing, so pausing it would be
         * charging somebody for a bill they are not on. BOB is the control
         * again -- same cap, same records, no key.
         */
        const repoRoot = scratch();
        spentGame(repoRoot, 'well-over', 60.00);
        const http = await serve(repoRoot, cappedQueue(repoRoot, { capCents: 5000 }), {
            byok: byokOf((who) => (who === ALICE
                ? { byok: true, broken: false, keyHint: 'AB12' }
                : { byok: false, broken: false })),
        });

        assert.equal(
            (await http.send('POST', '/api/forge', { prompt: 'on my own key' }, ALICE)).status,
            201, 'a BYOK run is outside the cap',
        );
        assert.equal(
            (await http.send('POST', '/api/forge', { prompt: 'on the house' }, BOB)).status,
            503, 'and the control proves the cap is still on',
        );
    });

test('a BROKEN stored key falls back to the house tier rather than refusing',
    { skip: !expressAvailable }, async () => {
        /*
         * The judgement call in create.js:paymentFor, asserted so it is a
         * decision rather than an accident. A record that will not decrypt --
         * a rotated RETROFORGE_TOKEN_KEY, most likely -- means the user
         * cannot forge on their key. Refusing the run would lock somebody out
         * of a product they can still use; falling back costs the operator
         * one free-tier run and the user is told through /api/me/key, which
         * reports `broken`.
         *
         * So: paused by the cap exactly as if they had no key, which is what
         * they effectively have.
         */
        const repoRoot = scratch();
        spentGame(repoRoot, 'well-over', 60.00);
        const http = await serve(repoRoot, cappedQueue(repoRoot, { capCents: 5000 }), {
            byok: byokOf(() => ({ byok: true, broken: true, error: 'will not decrypt' })),
        });

        const res = await http.send('POST', '/api/forge', { prompt: 'with a broken key' }, ALICE);
        assert.equal(res.status, 503);
        assert.equal((await res.json()).code, 'free_tier_paused');
    });

test('the daily allowance is the FREE TIER, so a BYOK run is not refused by it',
    { skip: !expressAvailable }, async () => {
        /*
         * Prompt 37's first shape of "free": N runs a day per account ON THE
         * HOUSE KEY. Counting a run the user paid Anthropic for against an
         * allowance they are paying to be outside of would charge them twice.
         *
         * Alice is at her limit on the house key and BOB is not the control
         * here -- ALICE IS HER OWN CONTROL, forging the same prompt on the
         * same records with and without a key, because that is the only
         * comparison that isolates the key from everything else about her.
         */
        const repoRoot = scratch();
        writeGame(repoRoot, 'alice-already-forged', {
            owner: ALICE, createdAt: '2026-10-18T08:00:00.000Z',
        });
        const queueOf = () => createQueue({
            repoRoot,
            spawnForge: () => ({ on() {}, once() {}, kill() {}, stdout: null, stderr: null }),
            runsPerDay: 1,
            now: () => new Date(Date.UTC(2026, 9, 18, 9, 0, 0)),
        });

        const onHouse = await serve(repoRoot, queueOf());
        const refused = await onHouse.send('POST', '/api/forge', { prompt: 'one more' }, ALICE);
        assert.equal(refused.status, 429, 'the house tier is spent');
        assert.equal((await refused.json()).code, 'free_tier_exhausted');

        const withKey = await serve(repoRoot, queueOf(), {
            byok: byokOf(() => ({ byok: true, broken: false })),
        });
        assert.equal(
            (await withKey.send('POST', '/api/forge', { prompt: 'one more' }, ALICE)).status,
            201, 'the same account, the same day, on its own key',
        );

        /*
         * AND THE SAME IS TRUE OF A USER WHOSE ONLY KEY IS AN OPENAI ONE,
         * which it was not until Prompt 44 fixed it.
         *
         * `paymentFor` asked `byok.describe(owner)` -- the default provider,
         * Anthropic, and nothing else. An OpenAI-only account answered "no
         * key", so the run was classed as a HOUSE run: refused here by the
         * free tier it should never have touched, and when the tier had room,
         * billed to the operator while the user's own key sat unused on disk.
         * Every counter would have agreed with itself and been wrong.
         *
         * NOTE the shape -- present-and-false for Anthropic, which is what
         * `describeAll` guarantees. A stub that simply omitted the Anthropic
         * entry would pass a `?.byok` read by accident.
         */
        const openaiOnly = await serve(repoRoot, queueOf(), {
            byok: {
                describe: () => ({ byok: false, broken: false }),
                describeAll: () => ({
                    anthropic: { byok: false, broken: false },
                    openai: { byok: true, broken: false, keyHint: 'CD34' },
                }),
            },
        });
        assert.equal(
            (await openaiOnly.send('POST', '/api/forge', { prompt: 'one more' }, ALICE)).status,
            201, 'an OpenAI-only account was put back on the house key',
        );
    });

test('a BYOK run does not spend a free-tier slot it never used',
    { skip: !expressAvailable }, async () => {
        /*
         * The counter's other direction, and the one that is easy to get
         * wrong by filtering only the refusal and not the count. Alice's
         * allowance is two; she has one HOUSE run and one BYOK run on the
         * books. If the BYOK record were counted she would be refused, and
         * the bug would look exactly like the free tier working.
         */
        const repoRoot = scratch();
        writeGame(repoRoot, 'alice-on-the-house', {
            owner: ALICE, createdAt: '2026-10-18T08:00:00.000Z',
        });
        writeGame(repoRoot, 'alice-on-her-own-key', {
            owner: ALICE, createdAt: '2026-10-18T08:30:00.000Z', keySource: 'byok',
        });
        const queue = createQueue({
            repoRoot,
            spawnForge: () => ({ on() {}, once() {}, kill() {}, stdout: null, stderr: null }),
            runsPerDay: 2,
            now: () => new Date(Date.UTC(2026, 9, 18, 9, 0, 0)),
        });
        const http = await serve(repoRoot, queue);

        assert.equal(
            (await http.send('POST', '/api/forge', { prompt: 'my second free one' }, ALICE)).status,
            201, 'only the house run counted',
        );
    });

test("a BYOK run's COST does not count toward the instance's cap",
    { skip: !expressAvailable }, async () => {
        /*
         * THE MONEY ASSERTION, and it is about the SUM rather than about who
         * is refused -- which is why the two tests above do not cover it.
         * Those pass a keySource into the refusal; this one is about whether
         * a stored BYOK record inflates the monthly total that the refusal
         * compares against.
         *
         * Getting it wrong is expensive and silent: a user who forges forty
         * dollars' worth on their own key would pause the free tier for every
         * stranger on the instance, and the operator's spend page would say
         * they had spent money they never spent.
         *
         * Found by mutating forge/game-json.js:isHouseRun to `return true`
         * and noticing nothing failed.
         */
        const repoRoot = scratch();
        spentGame(repoRoot, 'alices-own-key-spree', 90.00, { keySource: 'byok' });
        spentGame(repoRoot, 'a-house-run', 1.00);
        const http = await serve(repoRoot, cappedQueue(repoRoot, { capCents: 5000 }));

        /* $1 of house spend against a $50 cap -- the $90 is somebody else's
         * bill and must be invisible here. */
        const made = await http.send('POST', '/api/forge', { prompt: 'still fine' }, BOB);
        assert.equal(made.status, 201, await made.text());

        /* And the control: make the HOUSE run expensive instead, same total,
         * and the cap trips. Without this the test would pass against a cap
         * that had stopped working. */
        const other = scratch();
        spentGame(other, 'a-house-spree', 90.00);
        const capped = await serve(other, cappedQueue(other, { capCents: 5000 }));
        assert.equal(
            (await capped.send('POST', '/api/forge', { prompt: 'not fine' }, BOB)).status,
            503,
        );
    });

test('the cap counts only THIS month, and lifts when the month turns',
    { skip: !expressAvailable }, async () => {
        /*
         * The month boundary, moved with the injected clock. Same records,
         * same cap -- only the date differs, which is what makes this a test
         * of the bucketing rather than of the arithmetic.
         */
        const repoRoot = scratch();
        spentGame(repoRoot, 'octobers-spend', 60.00, { month: '2026-10' });

        /* In October, that is over a $50 cap. */
        const october = await serve(repoRoot, cappedQueue(repoRoot, { capCents: 5000, month: 9 }));
        assert.equal((await october.send('POST', '/api/forge', { prompt: 'in october' }, ALICE))
            .status, 503);

        /* In November, October's spend is not this month's. */
        const november = await serve(repoRoot, cappedQueue(repoRoot, { capCents: 5000, month: 10 }));
        assert.equal((await november.send('POST', '/api/forge', { prompt: 'in november' }, ALICE))
            .status, 201);
    });

test('a record with no cost contributes nothing rather than breaking the sum',
    { skip: !expressAvailable }, async () => {
        /*
         * Runs that predate Prompt 28, and runs whose reply could not be
         * parsed, have costUsd null. They are invisible to the cap -- the one
         * blind spot, named in queue.js rather than papered over, because
         * inventing a number for an unmeasured run would be worse than
         * admitting the gap.
         *
         * What must NOT happen is NaN. A single null poisoning the total
         * would pause the instance forever, since NaN >= cap is false but
         * every comparison downstream is wrong.
         */
        const repoRoot = scratch();
        writeGame(repoRoot, 'legacy-no-cost', { owner: ALICE });     // costUsd null
        writeGame(repoRoot, 'ancient-no-record', { record: false }); // no record at all
        spentGame(repoRoot, 'a-measured-one', 10.00);
        const http = await serve(repoRoot, cappedQueue(repoRoot, { capCents: 5000 }));

        /* $10 of $50 -- so still forging, which proves the nulls summed to
         * nothing rather than to NaN. */
        assert.equal((await http.send('POST', '/api/forge', { prompt: 'still fine' }, ALICE))
            .status, 201);
    });

test('the cap is checked before the per-user quotas, so the reason is the real one',
    { skip: !expressAvailable }, async () => {
        /*
         * Ordering, and it is a usability property rather than a security
         * one. Somebody who is BOTH out of daily runs and on a paused
         * instance should be told the instance is paused -- raising their own
         * allowance would not help, and the daily message would send them to
         * wait for midnight for nothing.
         */
        const repoRoot = scratch();
        spentGame(repoRoot, 'expensive', 60.00);
        const queue = createQueue({
            repoRoot,
            spawnForge: () => ({ on() {}, once() {}, kill() {}, stdout: null, stderr: null }),
            monthlyCapCents: 5000,
            runsPerDay: 1,
            now: () => new Date(Date.UTC(2026, 9, 18, 9, 0, 0)),
        });
        const http = await serve(repoRoot, queue);

        const res = await http.send('POST', '/api/forge', { prompt: 'blocked twice over' }, ALICE);
        assert.equal(res.status, 503, 'the cap, not the 429');
        assert.match((await res.json()).error, /free tier is paused/);
    });
