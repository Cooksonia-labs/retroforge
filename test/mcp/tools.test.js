/*
 * mcp/tools.js -- the six tools, driven against a recording fetch.
 *
 * NO SDK AND NO SERVER, which is what lets this file run on the bare-Node
 * machine CI uses. The tools are plain functions over a client whose
 * transport is injected -- that is the whole reason tools.js imports
 * nothing third-party -- so every refusal, every request body and every
 * returned field is checked here rather than in the two dependency-gated
 * files. Seven of the nine test files in this directory run unskipped
 * because of that arrangement; this is the one that makes it worth it.
 *
 * THE REQUESTS ARE ASSERTED, NOT JUST THE ANSWERS. A tool that returned a
 * plausible object while sending the wrong body would pass any test that
 * only read its result -- and the body is the half the server acts on. So
 * `calls` records method, path and body, and the interesting tests assert
 * on what went out.
 *
 * THE MOST IMPORTANT TEST IN THIS FILE is that an unconfirmed
 * publish_to_gallery sends NO PATCH. test/mcp/confirm.test.js proves the
 * rule in isolation; this proves the tool is wired to it, by watching the
 * wire. A gate that decided correctly and published anyway would pass that
 * file completely.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createClient } from '../../mcp/api.js';
import {
    BUILD_TERMINAL,
    GAME_RUNNING,
    GAME_TERMINAL,
    TOOLS,
    runTool,
    toolNamed,
} from '../../mcp/tools.js';

/**
 * A client whose transport is a scripted table, plus the call log.
 *
 * `routes` maps "METHOD /path" (without query) to either a
 * `[status, body]` pair or a function of the request.
 */
function harness(routes, { scopes = ['forge', 'build', 'publish'] } = {}) {
    const calls = [];

    const fetchImpl = async (url, init = {}) => {
        const method = init.method ?? 'GET';
        const { pathname, search } = new URL(url);
        const body = init.body ? JSON.parse(init.body) : null;
        calls.push({ method, path: pathname, search, body });

        if (pathname === '/api/me' && method === 'GET') {
            return json(200, { user: 'x', via: 'token', scopes });
        }

        const route = routes[`${method} ${pathname}`];
        if (route === undefined) {
            return json(404, { error: `no such endpoint: ${method} ${pathname}` });
        }
        const [status, payload] = typeof route === 'function'
            ? route({ body, search })
            : route;
        return json(status, payload);
    };

    const client = createClient({ base: 'http://forge.test', token: 'rf_pat_secret', fetchImpl });

    const ctx = {
        client,
        cwd: '/nowhere',
        scopes: async () => scopes,
        roots: async () => null,
        elicit: null,
    };

    return { calls, ctx, client };
}

function json(status, body) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    });
}

/** Runs a tool by name through the same path the SDK uses. */
const call = (name, args, ctx) => runTool(toolNamed(name), args, ctx);

/** The text a result carries, whether it succeeded or refused. */
const textOf = (result) => result.content[0].text;

/* ---------------------------------------------------------- the tool set */

test('there are six tools, each named once', () => {
    const names = TOOLS.map((tool) => tool.name);
    assert.deepEqual(names.sort(), [
        'build_repo', 'download_package', 'forge_game',
        'get_build_log', 'list_templates', 'publish_to_gallery',
    ]);
    assert.equal(new Set(names).size, names.length);
});

test('every tool carries the three annotations a host needs', () => {
    /*
     * readOnlyHint and destructiveHint decide whether a host may
     * auto-approve a call, and a title is what it shows when it asks. An
     * unset annotation makes a host assume the worst, which for a read
     * tool means a confirmation dialog in front of something harmless.
     */
    for (const tool of TOOLS) {
        assert.equal(typeof tool.title, 'string', tool.name);
        assert.equal(typeof tool.annotations.readOnlyHint, 'boolean', tool.name);
        assert.ok(tool.description.length > 120,
            `${tool.name}: the description is what a model decides on`);
    }
});

test('exactly one tool is marked destructive, and it is the publishing one', () => {
    const destructive = TOOLS.filter((tool) => tool.annotations.destructiveHint === true);
    assert.deepEqual(destructive.map((tool) => tool.name), ['publish_to_gallery']);
});

test('every read-only tool is honestly read-only', () => {
    /* A tool marked readOnlyHint may be auto-approved, so one that wrote
     * would write without anybody being asked. Checked structurally: a
     * read-only tool must need no scope, since all three scopes gate
     * writes. */
    for (const tool of TOOLS.filter((candidate) => candidate.annotations.readOnlyHint)) {
        assert.equal(tool.scope, null,
            `${tool.name} is read-only but requires the "${tool.scope}" scope`);
    }
});

/* ------------------------------------------------------- list_templates */

test('list_templates answers without touching the network', async () => {
    const { calls, ctx } = harness({});

    const result = await call('list_templates', {}, ctx);

    assert.equal(result.isError ?? false, false);
    assert.deepEqual(calls, [], 'list_templates must make no request at all');
    assert.ok(result.structuredContent.templates.length >= 2);
    assert.equal(result.structuredContent.targets.length, 9);
});

test('list_templates says which templates exist on which consoles', async () => {
    const { ctx } = harness({});
    const { templates } = (await call('list_templates', {}, ctx)).structuredContent;

    const topDown = templates.find((template) => template.name === 'top-down');
    const platformer = templates.find((template) => template.name === 'platformer');

    assert.equal(topDown.consoles.length, 9);
    assert.deepEqual(platformer.consoles, ['wii', 'gc'],
        'a model told a platformer works on a Dreamcast would write a prompt '
        + 'that silently gets a top-down game instead');
});

/* ----------------------------------------------------------- forge_game */

test('forge_game posts the prompt and returns the slug to poll', async () => {
    const { calls, ctx } = harness({
        'POST /api/forge': [201, {
            slug: 'a-game-about-sharks', position: 2, visibility: 'private', target: 'wii',
        }],
    });

    const result = await call('forge_game', { prompt: 'a game about sharks' }, ctx);

    const posted = calls.find((entry) => entry.path === '/api/forge');
    assert.deepEqual(posted.body, { prompt: 'a game about sharks' },
        'absent options must be omitted, not sent as null -- the server '
        + 'applies its own defaults');
    assert.equal(result.structuredContent.slug, 'a-game-about-sharks');
    assert.deepEqual(result.structuredContent.next.poll,
        { tool: 'get_build_log', arguments: { slug: 'a-game-about-sharks' } });
});

test('forge_game forwards targets, template and visibility when given', async () => {
    const { calls, ctx } = harness({
        'POST /api/forge': [201, {
            slug: 'x', targets: ['nds', 'gba'], visibility: 'unlisted',
        }],
    });

    const result = await call('forge_game', {
        prompt: 'p', targets: ['nds', 'gba'], template: 'top-down', visibility: 'unlisted',
    }, ctx);

    /* The LIST, forwarded as a list rather than flattened to the first or
     * joined into a string -- the API takes `targets`, and a tool that sent
     * one console of two would build a game the caller did not ask for. */
    assert.deepEqual(calls.find((entry) => entry.path === '/api/forge').body, {
        prompt: 'p', targets: ['nds', 'gba'], template: 'top-down', visibility: 'unlisted',
    });

    /* And read BACK from the response, not echoed from the arguments: the
     * server is the authority on what it accepted. */
    assert.deepEqual(result.structuredContent.targets, ['nds', 'gba']);
    assert.equal(result.structuredContent.target, 'nds', 'the primary is targets[0]');
});

test('forge_game reads the consoles back from the SERVER, not its own arguments', async () => {
    /*
     * The failure this rules out is a tool that reports what it ASKED for.
     * The server resolves the default and is free to normalise -- so a
     * response claiming a console the server dropped would be a lie the
     * caller cannot detect, and the next poll would be against a game built
     * for something else.
     *
     * An OLDER SERVER is the same case: one that predates Prompt 46 answers
     * with `target` and no `targets`, and the tool has to read that rather
     * than assume its own list came back.
     */
    const { ctx } = harness({
        'POST /api/forge': [201, { slug: 'x', target: 'wii' }],
    });

    const result = await call('forge_game', { prompt: 'p', targets: ['gba'] }, ctx);
    assert.deepEqual(result.structuredContent.targets, ['wii'],
        'the tool echoed its own argument instead of reading the response');
    assert.match(result.content[0].text, /for wii/);
});

test('forge_game passes the server\'s own refusal through, verbatim', async () => {
    /*
     * server/queue.js writes better sentences about its own limits than
     * this package could, and they name what to do: the daily one says
     * when the count resets. Two copies of that advice can disagree, so
     * there is only ever one.
     */
    const sentence = 'You have forged 5 games today, which is the limit of 5. '
        + 'The count resets at midnight UTC.';
    const { ctx } = harness({ 'POST /api/forge': [429, { error: sentence }] });

    const result = await call('forge_game', { prompt: 'p' }, ctx);

    assert.equal(result.isError, true);
    assert.equal(textOf(result), sentence);
});

test('forge_game reports each of the three "you cannot forge" conditions', async () => {
    /*
     * server/queue.js uses three different statuses deliberately -- 503 for
     * the instance spend cap, 403 for stored games, 429 for the daily rate.
     * A client that collapsed them into "try again later" would tell
     * somebody to wait out a cap that resets next month.
     */
    const conditions = [
        [503, 'Forging is paused: this instance has spent $50 this month.'],
        [403, 'You have 20 games, which is the limit of 20.'],
        [429, 'You have forged 5 games today, which is the limit of 5.'],
    ];

    for (const [status, sentence] of conditions) {
        const { ctx } = harness({ 'POST /api/forge': [status, { error: sentence }] });
        const result = await call('forge_game', { prompt: 'p' }, ctx);

        assert.equal(result.isError, true, String(status));
        assert.equal(textOf(result), sentence, String(status));
    }
});

test('forge_game is refused locally when the token lacks the forge scope', async () => {
    const { calls, ctx } = harness({ 'POST /api/forge': [201, { slug: 'x' }] },
        { scopes: ['build'] });

    const result = await call('forge_game', { prompt: 'p' }, ctx);

    assert.equal(result.isError, true);
    assert.match(textOf(result), /does not carry the "forge" scope/);
    /* The point of checking locally: it names the remedy AND costs nothing. */
    assert.match(textOf(result), /forge login --scope forge/);
    assert.deepEqual(calls, [], 'nothing should have been sent');
});

test('an unknown scope list does NOT pre-refuse -- the server decides', async () => {
    /*
     * Null means "/api/me could not be reached", not "this token can do
     * nothing". Refusing on an absent list would turn one unreachable
     * endpoint into six broken tools.
     */
    const { calls, ctx } = harness({ 'POST /api/forge': [201, { slug: 'x' }] });
    ctx.scopes = async () => null;

    const result = await call('forge_game', { prompt: 'p' }, ctx);

    assert.equal(result.isError ?? false, false);
    assert.equal(calls.length, 1);
});

/* -------------------------------------------------------- get_build_log */

test('get_build_log reads a forge\'s status and its log tail', async () => {
    const { calls, ctx } = harness({
        'GET /api/games/a-game': [200, {
            slug: 'a-game', status: 'building', target: 'wii', visibility: 'private', download: null,
        }],
        'GET /api/games/a-game/log': [200, {
            slug: 'a-game', lines: ['cc main.c'], total: 1, truncated: false, hasLog: true,
        }],
    });

    const result = await call('get_build_log', { slug: 'a-game' }, ctx);

    assert.equal(result.structuredContent.kind, 'forge');
    assert.equal(result.structuredContent.status, 'building');
    assert.equal(result.structuredContent.done, false);
    assert.deepEqual(result.structuredContent.lines, ['cc main.c']);
    assert.equal(calls.find((entry) => entry.path.endsWith('/log')).search, '?tail=80');
});

test('the running and terminal statuses are disjoint and cover all seven', () => {
    /*
     * GAME_RUNNING exists to make this checkable. The `done` flag is
     * computed from GAME_TERMINAL alone, so a status missing from BOTH
     * lists would silently read as not-done forever -- a poller looping
     * until the client gave up. Comparing the union against server/games.js
     * is what turns the second list from documentation into a control.
     */
    const server = [...GAME_RUNNING, ...GAME_TERMINAL].sort();

    assert.deepEqual(server, [
        'building', 'failed', 'interrupted', 'no-record', 'ok', 'queued', 'unreadable',
    ], 'the two lists must together be exactly server/games.js\'s seven statuses');
    assert.equal(new Set(server).size, server.length,
        'a status in both lists would be both done and not done');
});

test('a game that is queued but not yet scaffolded is NOT reported as missing', async () => {
    /*
     * THE TWO ENDPOINTS DISAGREE FOR A FEW SECONDS AND THIS IS THE SEAM.
     *
     * server/games.js synthesises a detail record from the live JOB when
     * there is no directory yet, so `/api/games/:slug` answers 200 with
     * status `queued`. The log route consults only the filesystem, so for
     * that same window `/api/games/:slug/log` answers 404 "no such game".
     *
     * A client that believed the 404 would refuse the FIRST poll after
     * every forge_game -- telling a model the game it had just made does
     * not exist, which is the worst possible moment to say it. The
     * end-to-end test found this, and only once the whole suite ran at
     * once; this pins it where it costs nothing to check.
     */
    const { ctx } = harness({
        'GET /api/games/a-game': [200, { slug: 'a-game', status: 'queued', download: null }],
        'GET /api/games/a-game/log': [404, { error: 'no such game' }],
    });

    const result = await call('get_build_log', { slug: 'a-game' }, ctx);

    assert.notEqual(result.isError, true,
        `a queued game must not read as missing: ${textOf(result)}`);
    assert.equal(result.structuredContent.status, 'queued');
    assert.equal(result.structuredContent.done, false);
    assert.deepEqual(result.structuredContent.lines, []);
});

test('a log failure that is NOT a 404 is still a real failure', async () => {
    /*
     * The reverse control. Swallowing every error from the log call would
     * make a 500, or a token that stopped working midway, look like a
     * game with no output yet -- and a model would poll a dead server
     * forever rather than reporting it.
     */
    const { ctx } = harness({
        'GET /api/games/a-game': [200, { slug: 'a-game', status: 'building' }],
        'GET /api/games/a-game/log': [500, { error: 'the log could not be read' }],
    });

    const result = await call('get_build_log', { slug: 'a-game' }, ctx);

    assert.equal(result.isError, true);
    assert.equal(textOf(result), 'the log could not be read');
});

test('get_build_log marks every terminal status done, and the two running ones not', async () => {
    /*
     * The `done` flag is what a polling model loops on. Reporting
     * `interrupted` as still-running would loop until the client gave up --
     * those three bad terminal states are the ones a naive
     * "done = ok || failed" check gets wrong.
     */
    const expectations = [
        ['queued', false], ['building', false],
        ['ok', true], ['failed', true], ['interrupted', true],
        ['no-record', true], ['unreadable', true],
    ];

    for (const [status, done] of expectations) {
        const { ctx } = harness({
            'GET /api/games/a-game': [200, { slug: 'a-game', status }],
            'GET /api/games/a-game/log': [200, { lines: [], total: 0, hasLog: false }],
        });
        const result = await call('get_build_log', { slug: 'a-game' }, ctx);
        assert.equal(result.structuredContent.done, done, status);
    }
});

test('get_build_log honours tail, and refuses a slug that is not one', async () => {
    const { calls, ctx } = harness({
        'GET /api/games/a-game': [200, { status: 'ok' }],
        'GET /api/games/a-game/log': [200, { lines: [], total: 0 }],
    });

    await call('get_build_log', { slug: 'a-game', tail: 200 }, ctx);
    assert.equal(calls.find((entry) => entry.path.endsWith('/log')).search, '?tail=200');

    for (const bad of ['../etc', 'A-GAME', 'double--hyphen', 'trailing-']) {
        const result = await call('get_build_log', { slug: bad }, ctx);
        assert.equal(result.isError, true, bad);
        assert.match(textOf(result), /is not a game name/, bad);
    }

    /*
     * An EMPTY slug is a different refusal, deliberately: it means nothing
     * was passed, not that what was passed is malformed, and "pass a slug"
     * is a more useful sentence than '"" is not a game name'. Asserted
     * rather than folded into the loop above, because the two messages
     * send somebody to different places.
     */
    const empty = await call('get_build_log', { slug: '' }, ctx);
    assert.equal(empty.isError, true);
    assert.match(textOf(empty), /pass a slug/);
});

test('get_build_log needs exactly one of slug and build_id', async () => {
    const { ctx } = harness({});

    const both = await call('get_build_log', { slug: 'a-game', build_id: 'build_0' }, ctx);
    assert.equal(both.isError, true);
    assert.match(textOf(both), /not both/);

    const neither = await call('get_build_log', {}, ctx);
    assert.equal(neither.isError, true);
    assert.match(textOf(neither), /pass a slug/);
});

test('get_build_log reads a build by id, and refuses a malformed one', async () => {
    const { ctx } = harness({
        'GET /api/build/build_0123456789abcdef': [200, {
            id: 'build_0123456789abcdef', state: 'done', target: 'wii',
            artifacts: [{ path: 'boot.dol', bytes: 12 }],
        }],
        /* The stream leg returns a body this fake cannot produce, so the
         * tool's own fallback is exercised: the STATE still comes back. */
    });

    const result = await call('get_build_log', { build_id: 'build_0123456789abcdef' }, ctx);

    assert.equal(result.structuredContent.kind, 'build');
    assert.equal(result.structuredContent.status, 'done');
    assert.equal(result.structuredContent.done, true);
    assert.deepEqual(result.structuredContent.artifacts, [{ path: 'boot.dol', bytes: 12 }]);
    assert.ok(result.structuredContent.note,
        'a log that could not be read must say so rather than returning silence');

    const bad = await call('get_build_log', { build_id: 'nope' }, ctx);
    assert.equal(bad.isError, true);
    assert.match(textOf(bad), /is not a build id/);
});

/* ------------------------------------------------------------ build_repo */

test('build_repo posts owner/name and returns the id to poll', async () => {
    const { calls, ctx } = harness({
        'POST /api/build/repo': [201, {
            id: 'build_0123456789abcdef', position: 1, repo: 'me/game', target: null,
        }],
    });

    const result = await call('build_repo', { repo: 'me/game' }, ctx);

    assert.deepEqual(calls.find((entry) => entry.path === '/api/build/repo').body,
        { repo: 'me/game' });
    assert.equal(result.structuredContent.build_id, 'build_0123456789abcdef');
    assert.equal(result.structuredContent.branch, 'default',
        'the API takes no branch, so the tool says which one it built');
});

test('build_repo refuses a repo that is not owner/name before the round trip', async () => {
    const { calls, ctx } = harness({ 'POST /api/build/repo': [201, { id: 'x' }] });

    for (const bad of ['justaname', '../etc', 'a/..', 'owner/name/extra', '']) {
        const result = await call('build_repo', { repo: bad }, ctx);
        assert.equal(result.isError, true, bad);
        assert.match(textOf(result), /is not a repository/, bad);
    }
    assert.deepEqual(calls, [], 'nothing should have been sent');
});

test('build_repo passes the "no GitHub connection" refusals through', async () => {
    /* A 501 (the server has no GitHub app at all) and a 400 (this account
     * has not connected one) are different problems with different fixes,
     * and the server's sentences name both. */
    const server501 = 'This server has no GitHub connection configured, so there '
        + 'is no repository to build.';
    const account400 = 'this account has no GitHub connection. Connect one at '
        + '/github/connect, then try again.';

    for (const [status, sentence] of [[501, server501], [400, account400]]) {
        const { ctx } = harness({ 'POST /api/build/repo': [status, { error: sentence }] });
        const result = await call('build_repo', { repo: 'me/game' }, ctx);

        assert.equal(result.isError, true, String(status));
        assert.equal(textOf(result), sentence, String(status));
    }
});

/* ------------------------------------------------------ download_package */

test('download_package refuses when there is no package, and says why', async () => {
    /*
     * Two different sentences for two different situations, because they
     * send a model to different next steps: still building means poll
     * again, finished without one means read the log.
     */
    const stillGoing = harness({
        'GET /api/games/a-game': [200, { slug: 'a-game', status: 'building', download: null }],
    });
    const building = await call('download_package', { slug: 'a-game' }, stillGoing.ctx);
    assert.equal(building.isError, true);
    assert.match(textOf(building), /still being made/);
    assert.match(textOf(building), /get_build_log/);

    const finished = harness({
        'GET /api/games/a-game': [200, { slug: 'a-game', status: 'failed', download: null }],
    });
    const failed = await call('download_package', { slug: 'a-game' }, finished.ctx);
    assert.equal(failed.isError, true);
    assert.match(textOf(failed), /finished without producing one/);
});

test('download_package refuses a download URL it would not write', async () => {
    const { ctx } = harness({
        'GET /api/games/a-game': [200, {
            slug: 'a-game', status: 'ok', download: '/downloads/../../../etc/passwd',
        }],
    });

    const result = await call('download_package', { slug: 'a-game' }, ctx);

    assert.equal(result.isError, true);
    assert.match(textOf(result), /not a name this will write/);
});

/* ---------------------------------------------------- publish_to_gallery */

test('an unconfirmed publish sends NO PATCH, and says what it would do', async () => {
    /*
     * THE MOST IMPORTANT ASSERTION IN THIS FILE. confirm.test.js proves
     * the rule; this proves the tool obeys it, by watching the wire. A
     * gate that decided "confirm" and then published anyway would pass
     * that entire file.
     */
    const { calls, ctx } = harness({
        'GET /api/games/a-game': [200, { slug: 'a-game', visibility: 'private' }],
        'PATCH /api/games/a-game/visibility': [200, { slug: 'a-game', visibility: 'public' }],
    });

    const result = await call('publish_to_gallery', { slug: 'a-game' }, ctx);

    assert.equal(calls.filter((entry) => entry.method === 'PATCH').length, 0,
        'the first call must not write');
    assert.equal(result.structuredContent.status, 'confirmation_required');
    assert.deepEqual(result.structuredContent.replay.arguments,
        { slug: 'a-game', visibility: 'public', confirm: true });
    assert.match(textOf(result), /Nothing has been changed yet/);
});

test('a confirmed publish sends the PATCH, with the level in the body', async () => {
    const { calls, ctx } = harness({
        'GET /api/games/a-game': [200, { slug: 'a-game', visibility: 'private' }],
        'PATCH /api/games/a-game/visibility': [200, { slug: 'a-game', visibility: 'public', mine: true }],
    });

    const result = await call('publish_to_gallery',
        { slug: 'a-game', confirm: true }, ctx);

    const patched = calls.find((entry) => entry.method === 'PATCH');
    assert.deepEqual(patched.body, { visibility: 'public' });
    assert.equal(result.structuredContent.visibility, 'public');
    assert.equal(result.structuredContent.changed, true);
    assert.equal(result.structuredContent.was, 'private');
});

test('making a game PRIVATE needs no confirmation and writes immediately', async () => {
    /* The remedy direction. A confirmation round trip in front of somebody
     * undoing a mistake is the wrong way round. */
    const { calls, ctx } = harness({
        'GET /api/games/a-game': [200, { slug: 'a-game', visibility: 'public' }],
        'PATCH /api/games/a-game/visibility': [200, { slug: 'a-game', visibility: 'private' }],
    });

    const result = await call('publish_to_gallery',
        { slug: 'a-game', visibility: 'private' }, ctx);

    assert.equal(calls.filter((entry) => entry.method === 'PATCH').length, 1);
    assert.equal(result.structuredContent.changed, true);
});

test('publishing a game that is already public changes nothing', async () => {
    const { calls, ctx } = harness({
        'GET /api/games/a-game': [200, { slug: 'a-game', visibility: 'public' }],
    });

    const result = await call('publish_to_gallery', { slug: 'a-game', confirm: true }, ctx);

    assert.equal(result.isError ?? false, false);
    assert.equal(result.structuredContent.changed, false);
    assert.equal(calls.filter((entry) => entry.method === 'PATCH').length, 0);
});

test('elicitation replaces the prose requirement when the client has it', async () => {
    const { calls, ctx } = harness({
        'GET /api/games/a-game': [200, { slug: 'a-game', visibility: 'private' }],
        'PATCH /api/games/a-game/visibility': [200, { slug: 'a-game', visibility: 'public' }],
    });

    const asked = [];
    ctx.elicit = async (detail) => {
        asked.push(detail);
        return true;
    };

    const result = await call('publish_to_gallery', { slug: 'a-game' }, ctx);

    assert.equal(asked.length, 1, 'the person should have been asked');
    assert.equal(asked[0].from, 'private');
    assert.equal(calls.filter((entry) => entry.method === 'PATCH').length, 1);
    assert.equal(result.structuredContent.changed, true);
});

test('a declined elicitation publishes nothing', async () => {
    const { calls, ctx } = harness({
        'GET /api/games/a-game': [200, { slug: 'a-game', visibility: 'private' }],
        'PATCH /api/games/a-game/visibility': [200, { slug: 'a-game', visibility: 'public' }],
    });
    ctx.elicit = async () => false;

    const result = await call('publish_to_gallery', { slug: 'a-game' }, ctx);

    assert.equal(calls.filter((entry) => entry.method === 'PATCH').length, 0);
    assert.equal(result.structuredContent.changed, false);
    assert.match(textOf(result), /still private/);
});

test('publish is refused locally when the token lacks the publish scope', async () => {
    const { calls, ctx } = harness({
        'GET /api/games/a-game': [200, { slug: 'a-game', visibility: 'private' }],
    }, { scopes: ['forge'] });

    const result = await call('publish_to_gallery', { slug: 'a-game', confirm: true }, ctx);

    assert.equal(result.isError, true);
    assert.match(textOf(result), /does not carry the "publish" scope/);
    assert.deepEqual(calls, [], 'not even the read should have happened');
});

/* ------------------------------------------------------------- the token */

test('a token echoed back in an error is redacted from the result', async () => {
    /*
     * A tool result is transcript: it is pasted into issues, logged by the
     * host, and sometimes sent back to a model provider. cli/api.js
     * redacts for the same reason one layer down.
     */
    const { ctx } = harness({
        'POST /api/forge': [400, { error: 'bad request with rf_pat_secret in it' }],
    });

    const result = await call('forge_game', { prompt: 'p' }, ctx);

    assert.equal(result.isError, true);
    assert.doesNotMatch(textOf(result), /rf_pat_secret/);
    assert.match(textOf(result), /rf_pat_\[redacted\]/);
});

test('an unreachable server names the URL that was tried', async () => {
    /* The commonest cause by a distance is talking to the wrong one, and
     * an MCP server's URL came from a config file nobody has looked at
     * since they wrote it. */
    const client = createClient({
        base: 'http://forge.test',
        token: 'rf_pat_secret',
        fetchImpl: async () => { throw new Error('ECONNREFUSED'); },
    });
    const ctx = { client, cwd: '/nowhere', scopes: async () => null, roots: async () => null, elicit: null };

    const result = await call('forge_game', { prompt: 'p' }, ctx);

    assert.equal(result.isError, true);
    assert.match(textOf(result), /could not reach a Retro Forge at http:\/\/forge.test/);
});

test('a bug in a handler is NOT dressed up as a refusal', async () => {
    /*
     * An error this package did not raise deliberately keeps its stack and
     * is re-thrown. A TypeError turned into `isError` would make a defect
     * here look like the server saying no -- and a model would report to
     * the person that Retro Forge refused something it never saw.
     */
    const broken = { ...toolNamed('list_templates'), run: async () => { throw new TypeError('bug'); } };
    const { ctx } = harness({});

    await assert.rejects(() => runTool(broken, {}, ctx), TypeError);
});
