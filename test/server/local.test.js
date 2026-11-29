/*
 * local.test.js -- the scaffold a `forge new --local` run is handed.
 *
 * NO EXPRESS for most of this: server/local.js is the part that assembles the
 * payload and it takes `prepare` and `deps` as arguments, so it can be driven
 * against a fake template tree with nothing installed. The route's own tests
 * carry `{skip: !expressAvailable}` and sit at the bottom.
 *
 * WHAT WOULD GO WRONG QUIETLY, which is what the assertions are aimed at:
 *
 *   - A payload MISSING THE SHARED ENGINE still scaffolds, still looks right,
 *     and hands the agent nothing to read -- so it codes against invented
 *     signatures, which CLAUDE.md bans in those words, and then fails to
 *     compile on files nobody mentioned.
 *   - A payload with BACKSLASHES in its paths is built by a Windows server and
 *     refused by the upload route that receives it.
 *   - A SCRATCH TREE LEFT BEHIND puts a half-finished `games/<slug>` in the
 *     repo for work happening on somebody else's computer.
 *
 * The real template trees are exercised too, in one test, because a fake tree
 * proves the assembly and says nothing about the thing a user actually gets.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    LocalError,
    SIBLING_COMMON_TARGETS,
    requireLocalTarget,
    scaffoldForLocal,
    sharedFilesFor,
} from '../../server/local.js';
import { prepareFromTemplate } from '../../forge/prepare.js';
import { createApp, loadExpress } from '../../server/app.js';
import { createPatStore } from '../../server/pat.js';
import { createSessions } from '../../server/auth.js';
import { TARGETS, TARGET_DEFAULT } from '../../forge/game-json.js';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-localtest-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

/** Writes a file, creating its directories -- writeFileSync does not. */
function put(at, text) {
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, text);
    return at;
}

/** A repo root holding just enough for a wii or gba scaffold. */
function fakeRepo() {
    const root = scratch();
    put(join(root, 'templates', 'common', 'sprite.h'), '#pragma once\n');
    put(join(root, 'forge', 'system-prompt.md'), 'be a good agent\n');
    return root;
}

/** The deps prepareFromTemplate needs, reading the real repo. */
const realDeps = {
    readFile: (at) => readFileSync(at, 'utf8'),
    gitStatusPaths: () => [],
    now: () => new Date('2026-11-14T20:00:00Z'),
};

/** A prepare that writes a tiny game and reports a fixed pick. */
const fakePrepare = ({ gamesRoot, options }) => {
    const slug = 'sunken-city';
    const gameDir = join(gamesRoot, slug);
    mkdirSync(join(gameDir, 'source'), { recursive: true });
    mkdirSync(join(gameDir, 'build'), { recursive: true });
    writeFileSync(join(gameDir, 'Makefile'), 'all:\n\t@true\n');
    writeFileSync(join(gameDir, 'source', 'main.c'), 'int main(void){return 0;}\n');
    /* Objects from a previous build, which must NOT travel. */
    writeFileSync(join(gameDir, 'build', 'main.o'), 'OBJECT');
    return {
        slug,
        title: 'SUNKEN CITY',
        gameDir,
        template: 'top-down',
        target: options.target,
        instructions: '# Forge this game\n',
        systemPrompt: { sha256: 'deadbeef' },
    };
};

/* ------------------------------------------- an app, for the route tests */

const expressAvailable = await loadExpress().then(() => true, () => false);

const ALICE = 'github:583231';
const SECRET = 'a-test-session-secret-at-least-32-chars';

const stubProvider = {
    name: 'github',
    authorizeUrl: () => 'https://example.invalid/authorize',
    exchange: async () => ({ owner: ALICE }),
};

/**
 * The real app, over the real repo, with the local route's recorder injected.
 *
 * `repoRoot` is the checkout rather than a tempdir: the route's whole job is
 * handing out the real templates, and a fake tree would prove the plumbing and
 * nothing a user gets.
 */
async function serve({ record, scopes = ['forge', 'build'] } = {}) {
    const stateRoot = scratch();
    const tokens = createPatStore({ dir: join(stateRoot, 'tokens') });
    const sessions = createSessions({ secret: SECRET });

    const app = await createApp({
        repoRoot: REPO_ROOT,
        queue: {
            job: () => null, jobs: () => [], activeJobs: () => [], buildJob: () => null,
        },
        auth: { tokens, sessions, provider: stubProvider },
        /*
         * ALWAYS REPLACED, even when a test does not look at it. The first
         * version of this harness passed the real recorder through whenever a
         * test did not ask for one, and six lines landed in this checkout's
         * own state/sessions/2026-11.jsonl before anything noticed. A test
         * must not write into the repository it is testing.
         */
        localRecord: record ?? (() => {}),
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    const { port } = server.address();

    const { token } = tokens.mint(ALICE, { scopes });
    const asToken = { authorization: `Bearer ${token}` };

    const send = (method, path, headers = {}, body) => fetch(
        `http://127.0.0.1:${port}${path}`,
        {
            method,
            headers: body === undefined
                ? headers
                : { ...headers, 'content-type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
        },
    );
    return { send, asToken };
}

/** The same server, reached with a browser SESSION instead of a token. */
async function serveWithSession() {
    const stateRoot = scratch();
    const tokens = createPatStore({ dir: join(stateRoot, 'tokens') });
    const sessions = createSessions({ secret: SECRET });
    const app = await createApp({
        repoRoot: REPO_ROOT,
        queue: { job: () => null, jobs: () => [], activeJobs: () => [], buildJob: () => null },
        auth: { tokens, sessions, provider: stubProvider },
        localRecord: () => {},
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    const { port } = server.address();
    const asSession = {
        cookie: `rf_session=${encodeURIComponent(sessions.issue(ALICE))}`,
    };
    const send = (method, path, headers = {}, body) => fetch(
        `http://127.0.0.1:${port}${path}`,
        {
            method,
            headers: body === undefined ? headers : { ...headers, 'content-type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
        },
    );
    return { send, asSession };
}

/* ------------------------------------------------- where the engine goes */

test('THE SHARED-ENGINE LAYOUT MATCHES THE MAKEFILES, read off the Makefiles', () => {
    /*
     * The one fact in server/local.js that is a claim about other files, so it
     * is checked against them rather than restated. The devkitPPC trees say
     *
     *     COMMON := $(firstword $(wildcard ../common ../../templates/common))
     *
     * and every other tree says
     *
     *     SHARED := $(firstword $(wildcard ../../templates ../templates))
     *
     * which is why the two groups want the engine in two different places. If
     * a tree's Makefile is rewritten and this list is not, a local run for
     * that console scaffolds cleanly and fails to compile.
     */
    const read = (at) => readFileSync(join(REPO_ROOT, at), 'utf8');
    const ppc = read(join('templates', 'top-down', 'Makefile'));
    assert.match(ppc, /wildcard \.\.\/common /,
        'the devkitPPC tree no longer looks for ../common');

    for (const target of SIBLING_COMMON_TARGETS) {
        assert.ok(TARGETS.includes(target), target);
        const [only, ...rest] = sharedFilesFor(target);
        assert.deepEqual(rest, [], `${target} should want exactly one shared tree`);
        assert.equal(only.to, 'common',
            `${target}'s engine must land where ../common finds it`);
    }

    /* And a console from the other group, checked against ITS Makefile. */
    const gba = read(join('templates-gba', 'top-down', 'Makefile'));
    assert.match(gba, /wildcard \.\.\/\.\.\/templates \.\.\/templates/);
    assert.match(gba, /top-down\/source/,
        'the staging loop no longer pulls the shared game logic');

    const other = sharedFilesFor('gba');
    assert.deepEqual(other.map((entry) => entry.to).sort(), [
        join('templates', 'common'),
        join('templates', 'top-down', 'source'),
    ].sort());
});

test('every target gets a layout, and no target gets both', () => {
    /* The inventory, not the uses: a console added to TARGETS with no entry
     * here would hand out a scaffold that cannot compile. */
    for (const target of TARGETS) {
        const layout = sharedFilesFor(target);
        assert.ok(layout.length > 0, `${target} has no shared layout`);
        const tos = layout.map((entry) => entry.to);
        assert.equal(new Set(tos).size, tos.length, `${target} lists a path twice`);
        /* Exactly one of the two shapes, never a mixture -- the Makefile looks
         * in one place and a payload with both would hide which. */
        const sibling = tos.includes('common');
        assert.equal(
            sibling, SIBLING_COMMON_TARGETS.includes(target),
            `${target} is in the wrong group`,
        );
    }
});

/* --------------------------------------------------------- the target */

test('an unknown console is refused, naming the set', () => {
    assert.equal(requireLocalTarget(null), TARGET_DEFAULT);
    assert.equal(requireLocalTarget(undefined), TARGET_DEFAULT);
    assert.equal(requireLocalTarget(''), TARGET_DEFAULT);
    assert.equal(requireLocalTarget('gba'), 'gba');
    for (const bad of ['WII', 'nintendo', 'wii ', 42, {}]) {
        assert.throws(() => requireLocalTarget(bad), (error) => {
            assert.ok(error instanceof LocalError);
            assert.match(error.message, /is not a console this builds for/);
            assert.match(error.message, new RegExp(TARGETS[0]));
            return true;
        }, JSON.stringify(bad));
    }
});

/* ------------------------------------------------------ the payload */

test('the payload carries the game AND the engine', () => {
    const repoRoot = fakeRepo();

    const out = scaffoldForLocal({
        prompt: 'a lone diver',
        repoRoot,
        target: 'wii',
        prepare: fakePrepare,
        deps: realDeps,
        scratchRoot: repoRoot,
    });

    assert.equal(out.slug, 'sunken-city');
    assert.equal(out.project, 'sunken-city');
    assert.equal(out.target, 'wii');
    assert.equal(out.instructions, '# Forge this game\n');
    assert.equal(out.systemPrompt, 'be a good agent\n');
    assert.equal(out.systemPromptSha256, 'deadbeef');

    const paths = out.files.map((file) => file.path).sort();
    assert.deepEqual(paths, [
        'common/sprite.h',
        'sunken-city/Makefile',
        'sunken-city/source/main.c',
    ]);

    /* The content really is the file's, base64'd. */
    const makefile = out.files.find((file) => file.path === 'sunken-city/Makefile');
    assert.equal(Buffer.from(makefile.base64, 'base64').toString(), 'all:\n\t@true\n');
});

test('ARTEFACTS DO NOT TRAVEL', () => {
    /*
     * `build/` holds objects from whichever machine compiled last. Sent down,
     * written out, and uploaded back, they would be compiled over -- and the
     * four names skipped here are the same four server/manifest.js refuses, so
     * a payload this builds can always be uploaded by the route that gets it.
     */
    const repoRoot = fakeRepo();

    const out = scaffoldForLocal({
        prompt: 'a lone diver',
        repoRoot,
        target: 'wii',
        prepare: fakePrepare,
        deps: realDeps,
        scratchRoot: repoRoot,
    });

    assert.equal(out.files.some((file) => file.path.includes('/build/')), false,
        'a previous build\'s objects are in the payload');
    assert.equal(out.files.some((file) => file.path.endsWith('.o')), false);
    /* The control: the game's real files DID travel, so this is a filter and
     * not an empty payload. */
    assert.ok(out.files.some((file) => file.path === 'sunken-city/source/main.c'));
});

test('EVERY PATH USES FORWARD SLASHES', () => {
    /*
     * This is a wire format and the server may not share the client's
     * platform. server/manifest.js:safePath refuses a backslash outright --
     * "a separator on the uploader's machine and a legal filename character on
     * the server's" -- so a payload built with host separators would be
     * refused by the very route it is meant to be uploaded to.
     */
    const repoRoot = fakeRepo();
    put(join(repoRoot, 'templates', 'common', 'deep', 'nested.h'), '#pragma once\n');
    put(join(repoRoot, 'templates', 'top-down', 'source', 'run.c'), 'void run(void){}\n');

    const out = scaffoldForLocal({
        prompt: 'a lone diver',
        repoRoot,
        target: 'gba',
        prepare: fakePrepare,
        deps: realDeps,
        scratchRoot: repoRoot,
    });

    for (const file of out.files) {
        assert.equal(file.path.includes('\\'), false, file.path);
    }

    /*
     * AND A SOURCE SCAN, because no behavioural test on this machine can catch
     * the bug. `path.join` and `path.posix.join` are the SAME FUNCTION on
     * posix, so swapping one for the other changes nothing here and breaks
     * every payload a Windows server builds -- a platform-conditional defect,
     * which is exactly the class that needs the source read rather than the
     * behaviour measured. A mutation doing precisely that swap survived the
     * assertions above.
     */
    const source = readFileSync(join(REPO_ROOT, 'server', 'local.js'), 'utf8');
    const assignment = source
        .split('\n')
        .filter((line) => /^\s*path:/.test(line));
    assert.equal(assignment.length, 1, `expected one \`path:\` assignment, got ${assignment.length}`);
    assert.match(assignment[0], /posix\.join/,
        'the payload path is built with the HOST separator; use posix.join');
    /* A nested path really was produced, so the loop above is not vacuous. */
    assert.ok(out.files.some((file) => file.path.split('/').length >= 3),
        'no nested path in the payload, so the separator check proves nothing');
});

test('THE SCRATCH TREE IS REMOVED, even when preparing throws', () => {
    /*
     * A local run must not leave a half-finished game directory on the server
     * for work happening on somebody else's computer.
     */
    const repoRoot = fakeRepo();
    const before = readdirSync(repoRoot).sort();

    scaffoldForLocal({
        prompt: 'a lone diver',
        repoRoot,
        prepare: fakePrepare,
        deps: realDeps,
        scratchRoot: repoRoot,
    });
    assert.deepEqual(readdirSync(repoRoot).sort(), before, 'a scratch tree survived');

    /* And when the copy fails half way, which is the case a `try` without a
     * `finally` gets wrong. */
    assert.throws(() => scaffoldForLocal({
        prompt: 'a lone diver',
        repoRoot,
        prepare: ({ gamesRoot }) => {
            mkdirSync(join(gamesRoot, 'half-done'), { recursive: true });
            throw new Error('the template was unreadable');
        },
        deps: realDeps,
        scratchRoot: repoRoot,
    }), /unreadable/);
    assert.deepEqual(readdirSync(repoRoot).sort(), before,
        'a failed scaffold left its scratch tree behind');
});

test('a missing engine is a 500 that says what is missing', () => {
    /* Not a payload without it. A scaffold that quietly omitted the engine
     * would hand the agent nothing to read and fail at the build. */
    const repoRoot = scratch();
    put(join(repoRoot, 'forge', 'system-prompt.md'), 'x\n');

    assert.throws(() => scaffoldForLocal({
        prompt: 'a lone diver',
        repoRoot,
        prepare: fakePrepare,
        deps: realDeps,
        scratchRoot: repoRoot,
    }), (error) => {
        assert.ok(error instanceof LocalError);
        assert.equal(error.status, 500, 'a broken checkout is not the caller\'s fault');
        assert.match(error.message, /templates.common is missing from its checkout/);
        return true;
    });
});

test('an empty prompt is refused before anything is written', () => {
    const repoRoot = scratch();
    let prepared = false;
    for (const prompt of ['', '   ', null, undefined, 42]) {
        assert.throws(() => scaffoldForLocal({
            prompt,
            repoRoot,
            prepare: () => { prepared = true; return {}; },
            deps: realDeps,
            scratchRoot: repoRoot,
        }), (error) => {
            assert.ok(error instanceof LocalError);
            assert.match(error.message, /a prompt is required/);
            return true;
        }, JSON.stringify(prompt));
    }
    assert.equal(prepared, false);
    assert.deepEqual(readdirSync(repoRoot), [], 'a refused request wrote something');
});

/* ------------------------------------------- the real templates, once */

test('THE REAL WII SCAFFOLD IS COMPLETE AND SELF-CONTAINED', () => {
    /*
     * The integration case. Everything above uses a fake tree, which proves
     * the assembly and nothing about what a user gets -- and a payload is only
     * worth anything if it compiles. This asserts the SHAPE here; the proof
     * that it builds is a real `forge import` of exactly this payload, run by
     * hand and recorded in the commit, because a 90-second Docker build does
     * not belong in `make test-js`.
     */
    const out = scaffoldForLocal({
        prompt: 'a lone diver exploring a sunken city',
        repoRoot: REPO_ROOT,
        target: 'wii',
        prepare: prepareFromTemplate,
        deps: realDeps,
    });

    assert.equal(out.slug, 'a-lone-diver-exploring-a-sunken-city');
    assert.equal(out.target, 'wii');
    assert.equal(out.template, 'top-down');

    const paths = out.files.map((file) => file.path);
    /* The three files the instructions name by name. */
    assert.ok(paths.includes(`${out.slug}/Makefile`));
    assert.ok(paths.includes(`${out.slug}/meta.xml`));
    assert.ok(paths.some((path) => path.startsWith(`${out.slug}/source/`)));
    /* The headers the instructions tell the agent to read "for every
     * signature you use", and which CLAUDE.md makes a hard rule. */
    for (const header of ['sprite.h', 'collide.h', 'sound.h', 'text.h', 'hiscore.h']) {
        assert.ok(paths.includes(`common/${header}`), `common/${header} is missing`);
    }

    /* The Makefile really does look for the engine where the payload puts
     * it -- read from the bytes being sent, not from the repo. */
    const makefile = Buffer.from(
        out.files.find((file) => file.path === `${out.slug}/Makefile`).base64, 'base64',
    ).toString();
    assert.match(makefile, /wildcard \.\.\/common/);
    assert.match(makefile, new RegExp(`TARGET\\s*:?=\\s*${out.slug}`));

    /* The prompt is the real one, and the system prompt is the real file. */
    assert.ok(out.instructions.length > 5000, `instructions were ${out.instructions.length}`);
    assert.match(out.instructions, /a lone diver exploring a sunken city/);
    assert.equal(
        out.systemPrompt,
        readFileSync(join(REPO_ROOT, 'forge', 'system-prompt.md'), 'utf8'),
    );
    assert.match(out.systemPromptSha256, /^[0-9a-f]{64}$/);

    /* And it fits inside what the upload route will accept, which is the
     * thing that makes it uploadable at all. */
    const bytes = out.files.reduce(
        (total, file) => total + Buffer.from(file.base64, 'base64').length, 0,
    );
    assert.ok(out.files.length < 2000, `${out.files.length} files`);
    assert.ok(bytes < 8 * 1024 * 1024, `${bytes} bytes`);

    /* Nothing was left in the repo's games/. */
    assert.equal(existsSync(join(REPO_ROOT, 'games', out.slug)), false,
        'the real scaffold wrote into the repo');
});

/* ------------------------------------------------------------- the route */

test('POST /api/v1/forge/local hands over a scaffold a token can use',
    { skip: !expressAvailable }, async () => {
        /*
         * Through the REAL app, so the `/api/v1` mirror is covered: a route
         * registered but missing from v1.js's table answers at `/api/...` and
         * 404s at `/api/v1/...`, which is working through the undocumented
         * path and absent from the published one.
         *
         * A TOKEN IS ENOUGH HERE, unlike the key routes, and that asymmetry is
         * the point: this does not change who pays. A leaked `forge` token used
         * here spends the leaker's own subscription on their own machine.
         */
        const http = await serve();

        const res = await http.send('POST', '/api/v1/forge/local', http.asToken, {
            prompt: 'a lone diver exploring a sunken city',
            target: 'wii',
        });
        assert.equal(res.status, 201);
        const body = await res.json();

        assert.equal(body.slug, 'a-lone-diver-exploring-a-sunken-city');
        assert.equal(body.project, body.slug);
        assert.equal(body.target, 'wii');
        assert.ok(body.instructions.includes('a lone diver exploring a sunken city'));
        assert.ok(body.systemPrompt.length > 1000);
        assert.ok(body.files.length > 20, `${body.files.length} files`);
        assert.ok(body.files.some((file) => file.path.startsWith('common/')));

        /* WHERE TO SEND THE RESULT comes back in the response, so the client
         * does not build the URL -- and it is a /api/v1 link, not a legacy
         * one, because a v1 response handing back a legacy link sends a public
         * client off the versioned surface on its second call. */
        assert.match(body.build, /\/api\/v1\/build$/);
    });

test('the local route records the run, with cost UNMEASURED rather than zero',
    { skip: !expressAvailable }, async () => {
        /*
         * `GET /api/me/usage` has nothing else to read for this mode: no game
         * record is written, because the agent ran elsewhere. Without the
         * ledger line the account page would report a free tier untouched by
         * runs that happened.
         *
         * costUsd and tokens stay NULL. The agent ran somewhere this server
         * cannot see, so its cost is unmeasured -- forge/usage.js's invariant,
         * and zero would make a local run look free to everybody.
         */
        const recorded = [];
        const http = await serve({ record: (entry) => recorded.push(entry) });

        await http.send('POST', '/api/v1/forge/local', http.asToken, { prompt: 'a diver' });

        assert.equal(recorded.length, 1);
        const { entry } = recorded[0];
        assert.equal(entry.kind, 'local');
        assert.equal(entry.owner, ALICE);
        assert.equal(entry.slug, 'a-diver');
        assert.equal(entry.target, 'wii');
        assert.equal(entry.costUsd, null, 'a local run reported a cost it cannot know');
        assert.equal(entry.tokens, null);
        assert.match(entry.at, /^\d{4}-\d{2}-\d{2}T/);
    });

test('a recording failure does not cost the caller their scaffold',
    { skip: !expressAvailable }, async () => {
        /* Best effort in ONE direction. The ledger is a counter for a page,
         * not a quota, and nothing is gated on it -- so a full disk must not
         * turn into a user who cannot forge. */
        const http = await serve({
            record: () => { throw new Error('the ledger could not be written'); },
        });
        const res = await http.send('POST', '/api/v1/forge/local', http.asToken, {
            prompt: 'a diver',
        });
        assert.equal(res.status, 201);
        assert.ok((await res.json()).files.length > 0);
    });

test('no prompt, a bad console, and no credential are each refused',
    { skip: !expressAvailable }, async () => {
        const http = await serve();

        const noPrompt = await http.send('POST', '/api/v1/forge/local', http.asToken, {});
        assert.equal(noPrompt.status, 400);
        assert.match((await noPrompt.json()).error, /a prompt is required/);

        const badTarget = await http.send('POST', '/api/v1/forge/local', http.asToken, {
            prompt: 'a diver', target: 'nintendo',
        });
        assert.equal(badTarget.status, 400);
        assert.match((await badTarget.json()).error, /is not a console this builds for/);

        const noAuth = await http.send('POST', '/api/v1/forge/local', {}, {
            prompt: 'a diver',
        });
        assert.equal(noAuth.status, 401);
    });

test('a token WITHOUT the forge scope is refused', { skip: !expressAvailable }, async () => {
    /* The same scope `POST /api/forge` needs, because it is the same kind of
     * operation -- making a game -- and a `build`-only token is for compiling
     * code you already have. */
    const http = await serve({ scopes: ['build'] });
    const res = await http.send('POST', '/api/v1/forge/local', http.asToken, {
        prompt: 'a diver',
    });
    assert.equal(res.status, 403);
    assert.match((await res.json()).code, /scope/);
});

test('THIS SUITE WRITES NOTHING INTO THE CHECKOUT', { skip: !expressAvailable }, async () => {
    /*
     * The guard for a mistake this file already made. Every route test above
     * runs the real app over the REAL repo root -- which is the point, because
     * handing out the real templates is the route's whole job -- and that makes
     * it one hard-wired dependency away from appending to the repo's own
     * state/sessions ledger. It did exactly that, six lines, until the
     * recorder became injectable.
     *
     * Asserted on the FILESYSTEM rather than on the injection, because the
     * injection is the current fix and this is the rule.
     */
    /*
     * MEASURED BEFORE AND AFTER, not asserted absent. The first version of
     * this checked that state/sessions did not EXIST -- which is a different
     * claim, and a wrong one: running the real server against this checkout
     * creates that ledger legitimately, so the test failed on a machine where
     * somebody had done exactly what this prompt asks them to do.
     *
     * What is actually being guarded is that THIS SUITE adds nothing, so the
     * before/after size is the measurement. Zero for absent, so the ordinary
     * case is covered too.
     */
    const ledgerDir = join(REPO_ROOT, 'state', 'sessions');
    const weigh = () => (existsSync(ledgerDir)
        ? readdirSync(ledgerDir)
            .map((name) => statSync(join(ledgerDir, name)).size)
            .reduce((total, size) => total + size, 0)
        : 0);

    const before = weigh();
    const http = await serve();
    await http.send('POST', '/api/v1/forge/local', http.asToken, { prompt: 'a diver' });
    assert.equal(weigh(), before,
        `${ledgerDir} grew during this suite; the recorder is not isolated`);

    /* And no game directory either -- the scaffold is a temp tree. */
    assert.equal(existsSync(join(REPO_ROOT, 'games', 'a-diver')), false);
});

/* --------------------------------------------- the AI & usage page's gate */

test('BOTH SPELLINGS OF THE ACCOUNT PAGE ARE GATED',
    { skip: !expressAvailable }, async () => {
        /*
         * `express.static`'s `extensions: ['html']` serves public/account.html
         * at /account AND at /account.html, so gating only the pretty one
         * leaves the other wide open -- and this page shows one account's
         * usage and the last four characters of its API keys. server/admin.js
         * states the same trap in the same words for /admin.
         *
         * Asserted on BOTH paths because the failure is invisible from the
         * one that works: /account would 401 correctly while /account.html
         * served the page to anybody who guessed it.
         */
        const http = await serve();

        for (const path of ['/account', '/account.html']) {
            const anonymous = await http.send('GET', path, {});
            assert.equal(anonymous.status, 401, `${path} was served to a stranger`);
            const body = await anonymous.text();
            assert.equal(body.includes('<h1>AI'), false, `${path} leaked the page body`);
        }
    });

test('a signed-in session gets the page', { skip: !expressAvailable }, async () => {
    /*
     * The positive control, without which the test above passes against a
     * route that refuses everybody -- which would be a page nobody can reach
     * and a feature that silently does not exist.
     *
     * A SESSION, not the token: the page manages the credential that bills
     * you, and server/byok-routes.js refuses a token for that.
     */
    const http = await serveWithSession();
    for (const path of ['/account', '/account.html']) {
        const res = await http.send('GET', path, http.asSession);
        assert.equal(res.status, 200, path);
        const body = await res.text();
        assert.match(body, /AI &amp; usage/);
        assert.match(body, /account\.js/);
    }
});
