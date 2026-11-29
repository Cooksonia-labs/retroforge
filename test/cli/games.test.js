/*
 * cli/games.js -- list, open, publish, tokens.
 *
 * `forge open` SPAWNS something, so the spawn is injected and recorded rather
 * than performed. A test that actually launched a browser would be the
 * desktop version of the Dolphin incident test/forge/cli-args.test.js
 * records: "every `make test` left a GUI process behind, and
 * scripts/mutate.py runs `make test` once per mutation: a 50-mutation run
 * opened fifty Dolphins. A unit suite must not be able to do that."
 *
 * The things worth pinning beyond the happy paths: that a slug is validated
 * before it ever reaches an argv entry, that `open` checks the game exists
 * before launching anything, and that `publish` really is the visibility
 * route rather than an invented one.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createClient } from '../../cli/api.js';
import { CliError } from '../../cli/errors.js';
import {
    listGames,
    manageTokens,
    openGame,
    openerFor,
    publishGame,
    renderTable,
    requireSlug,
} from '../../cli/games.js';
import { API } from '../../cli/args.js';

const SERVER = 'http://127.0.0.1:3000';

function recorder() {
    const lines = [];
    return { out: (line) => lines.push(line), text: () => lines.join('\n') };
}

/** A fetch that answers from a map of path -> {status, body}. */
function serverOf(routes) {
    const calls = [];
    const impl = async (url, options = {}) => {
        const path = new URL(String(url)).pathname;
        calls.push({
            path,
            method: options.method ?? 'GET',
            body: options.body === undefined ? null : JSON.parse(options.body),
        });
        const answer = routes[path] ?? { status: 404, body: { error: 'no such game' } };
        return {
            ok: answer.status >= 200 && answer.status < 300,
            status: answer.status,
            json: async () => answer.body,
        };
    };
    return {
        calls,
        client: createClient({ base: SERVER, token: 'rf_pat_x', fetchImpl: impl }),
    };
}

/** A spawn that records instead of launching. */
function fakeSpawn() {
    const spawned = [];
    const impl = (command, args, options) => {
        spawned.push({ command, args, options });
        return { on: () => {}, unref: () => {} };
    };
    return { impl, spawned };
}

/* ------------------------------------------------------------------- slugs */

test('a slug is matched against the server pattern before it goes anywhere', () => {
    assert.equal(requireSlug('pong-but-the-paddles-are-sharks', 'open'),
        'pong-but-the-paddles-are-sharks');
    assert.equal(requireSlug('x', 'open'), 'x');
    assert.equal(requireSlug('a1-b2-c3', 'open'), 'a1-b2-c3');
});

test('anything that could become a path or an argument is refused', () => {
    /*
     * The pattern is tighter than [a-z0-9-]{1,40} for server/games.js's
     * reason: it cannot express `.`, `..` or `/`. That matters more here than
     * on the server, because a slug reaches an argv entry in `forge open`.
     */
    for (const bad of [
        '', '..', '../etc/passwd', 'a/b', 'a.b', 'UPPER', 'has space',
        '-leading', 'trailing-', 'double--hyphen', '$(whoami)', 'a;rm -rf /',
        'x'.repeat(41), null, undefined, 42,
    ]) {
        assert.throws(() => requireSlug(bad, 'open'), CliError, JSON.stringify(bad));
    }
});

test('a missing slug says what the command wants', () => {
    assert.throws(() => requireSlug(undefined, 'publish'),
        /forge publish needs a game: forge publish <slug>/);
});

/* ------------------------------------------------------------------ tables */

test('a table is padded to its widest cell, and the last column is not', () => {
    const text = renderTable(['A', 'BB'], [['x', 'y'], ['longer', 'z']]);
    assert.deepEqual(text.split('\n'), [
        'A       BB',
        'x       y',
        'longer  z',
    ]);
    /* Trailing spaces on every line are what makes a copied block messy. */
    for (const line of text.split('\n')) {
        assert.equal(line, line.trimEnd(), JSON.stringify(line));
    }
});

test('a header wider than its content still fits', () => {
    const text = renderTable(['SLUG', 'X'], [['a', 'b']]);
    assert.equal(text.split('\n')[1], 'a     b');
});

test('no rows renders nothing, so a caller prints its own sentence', () => {
    assert.equal(renderTable(['A'], []), '');
});

/* -------------------------------------------------------------------- list */

test('list shows the games, with the ones you own marked', async () => {
    const screen = recorder();
    const { client } = serverOf({
        [`${API}/games`]: {
            status: 200,
            body: {
                games: [
                    {
                        slug: 'mine', title: 'MINE', target: 'nds', status: 'ok',
                        visibility: 'private', mine: true,
                    },
                    {
                        slug: 'theirs', title: 'THEIRS', target: 'wii', status: 'ok',
                        visibility: 'public', mine: false,
                    },
                ],
            },
        },
    });

    await listGames({ client, out: screen.out });

    assert.match(screen.text(), /SLUG +TITLE +TARGET +STATUS +WHO SEES IT +MINE/);
    assert.match(screen.text(), /mine +MINE +nds +ok +private +yes/);
    assert.match(screen.text(), /theirs +THEIRS +wii +ok +public/);
});

test('--mine filters to your own', async () => {
    const screen = recorder();
    const { client } = serverOf({
        [`${API}/games`]: {
            status: 200,
            body: {
                games: [
                    { slug: 'mine', mine: true },
                    { slug: 'theirs', mine: false },
                ],
            },
        },
    });

    const games = await listGames({ client, out: screen.out, mine: true });

    assert.deepEqual(games.map((g) => g.slug), ['mine']);
    assert.equal(screen.text().includes('theirs'), false);
});

test('an empty list says what to do next rather than printing a bare header', async () => {
    const screen = recorder();
    const { client } = serverOf({ [`${API}/games`]: { status: 200, body: { games: [] } } });
    await listGames({ client, out: screen.out });
    assert.match(screen.text(), /forge new "a game about/);
});

test('a game with no title or target falls back without printing undefined', async () => {
    /* The one committed game in this repo predates game.json entirely, so a
     * row with almost nothing in it is a real case rather than a hypothetical
     * -- see forge/game-json.js's note about it. */
    const screen = recorder();
    const { client } = serverOf({
        [`${API}/games`]: { status: 200, body: { games: [{ slug: 'bare' }] } },
    });
    await listGames({ client, out: screen.out });
    assert.match(screen.text(), /bare +bare +wii/);
    assert.equal(screen.text().includes('undefined'), false);
});

test('--json prints the rows and no table', async () => {
    const screen = recorder();
    const { client } = serverOf({
        [`${API}/games`]: { status: 200, body: { games: [{ slug: 'x', mine: true }] } },
    });
    await listGames({ client, out: screen.out, json: true });
    assert.deepEqual(JSON.parse(screen.text()).games, [{ slug: 'x', mine: true }]);
});

/* -------------------------------------------------------------------- open */

test('open checks the game exists, THEN launches, and prints the URL', async () => {
    const screen = recorder();
    const { impl, spawned } = fakeSpawn();
    const { client, calls } = serverOf({
        [`${API}/games/x`]: { status: 200, body: { slug: 'x' } },
    });

    const url = await openGame({
        client, slug: 'x', out: screen.out, platform: 'darwin', spawnImpl: impl,
    });

    assert.deepEqual(calls.map((c) => c.path), [`${API}/games/x`]);
    assert.equal(url, `${SERVER}/game.html?slug=x`);
    assert.deepEqual(spawned, [{
        command: 'open',
        args: [`${SERVER}/game.html?slug=x`],
        options: { stdio: 'ignore', detached: true },
    }]);
    assert.match(screen.text(), /game\.html\?slug=x/);
});

test('open NOTHING for a game that does not exist', async () => {
    /*
     * The lookup is first so a 404 is answered in the terminal where it was
     * asked, rather than in a browser tab where it reads as "my forge
     * failed".
     */
    const { impl, spawned } = fakeSpawn();
    const { client } = serverOf({});

    await assert.rejects(() => openGame({
        client, slug: 'nope', out: () => {}, platform: 'darwin', spawnImpl: impl,
    }), /no such game/);
    assert.deepEqual(spawned, [], 'nothing was launched');
});

test('the slug is checked before any request, let alone any spawn', async () => {
    const { impl, spawned } = fakeSpawn();
    const { client, calls } = serverOf({});
    await assert.rejects(() => openGame({
        client, slug: '$(whoami)', out: () => {}, spawnImpl: impl,
    }), /is not a game name/);
    assert.deepEqual(calls, []);
    assert.deepEqual(spawned, []);
});

test('the opener is right per platform, and start gets its empty title', () => {
    assert.deepEqual(openerFor('darwin'), ['open']);
    assert.deepEqual(openerFor('linux'), ['xdg-open']);
    /*
     * The empty string is `start`'s TITLE argument. Without it cmd reads the
     * quoted URL as a window title and opens nothing -- a twenty-year-old
     * trap and still the first thing to go wrong on Windows.
     */
    assert.deepEqual(openerFor('win32'), ['cmd', '/c', 'start', '']);
    /* Anything unfamiliar gets the freedesktop tool rather than nothing. */
    assert.deepEqual(openerFor('freebsd'), ['xdg-open']);
});

test('a URL is never handed to a shell -- always an argv array', async () => {
    const { impl, spawned } = fakeSpawn();
    const { client } = serverOf({ [`${API}/games/x`]: { status: 200, body: { slug: 'x' } } });

    await openGame({
        client, slug: 'x', out: () => {}, platform: 'win32', spawnImpl: impl,
    });

    assert.deepEqual(spawned[0].command, 'cmd');
    assert.deepEqual(spawned[0].args, ['/c', 'start', '', `${SERVER}/game.html?slug=x`]);
    assert.equal(Object.hasOwn(spawned[0].options, 'shell'), false,
        'shell: true would make the URL a command line');
});

test('--json on open prints the URL and launches nothing', async () => {
    const screen = recorder();
    const { impl, spawned } = fakeSpawn();
    const { client } = serverOf({ [`${API}/games/x`]: { status: 200, body: { slug: 'x' } } });

    await openGame({
        client, slug: 'x', out: screen.out, json: true, spawnImpl: impl,
    });

    assert.equal(JSON.parse(screen.text()).url, `${SERVER}/game.html?slug=x`);
    assert.deepEqual(spawned, [], 'a script asking for JSON did not ask for a browser');
});

test('a box with no opener still gets the URL', async () => {
    /* A container, or a bare ssh session -- which is exactly where `forge
     * open` gets run. The URL is the useful thing, not a fallback. */
    const screen = recorder();
    const { client } = serverOf({ [`${API}/games/x`]: { status: 200, body: { slug: 'x' } } });
    const exploding = () => { throw new Error('spawn ENOENT'); };

    const url = await openGame({
        client, slug: 'x', out: screen.out, platform: 'linux', spawnImpl: exploding,
    });

    assert.equal(url, `${SERVER}/game.html?slug=x`);
    assert.match(screen.text(), /game\.html\?slug=x/);
});

/* ----------------------------------------------------------------- publish */

test('publish IS the visibility route, set to public', async () => {
    const screen = recorder();
    const { client, calls } = serverOf({
        [`${API}/games/x/visibility`]: {
            status: 200,
            body: { slug: 'x', visibility: 'public', mine: true },
        },
    });

    await publishGame({ client, slug: 'x', out: screen.out });

    assert.deepEqual(calls, [{
        path: `${API}/games/x/visibility`,
        method: 'PATCH',
        body: { visibility: 'public' },
    }]);
    assert.match(screen.text(), /x is public/);
    assert.match(screen.text(), /gallery\.html/);
});

test('a token without the publish scope is told so, and that is exit 2', async () => {
    /*
     * The server's own sentence and code reach the terminal unchanged -- the
     * whole point of the publish scope existing is that this refusal is
     * readable.
     */
    const { client } = serverOf({
        [`${API}/games/x/visibility`]: {
            status: 403,
            body: {
                error: 'that token does not carry the "publish" scope, so it cannot '
                    + 'do this. Run `forge login` again and grant it.',
                code: 'scope_required',
                scope: 'publish',
            },
        },
    });

    await assert.rejects(() => publishGame({ client, slug: 'x', out: () => {} }),
        (error) => {
            assert.equal(error.code, 'scope_required');
            assert.equal(error.exitCode, 2);
            assert.match(error.message, /"publish" scope/);
            return true;
        });
});

test('publishing somebody else\'s game is the server\'s refusal, verbatim', async () => {
    const { client } = serverOf({
        [`${API}/games/x/visibility`]: {
            status: 403,
            body: { error: 'That is not your game.' },
        },
    });
    await assert.rejects(() => publishGame({ client, slug: 'x', out: () => {} }),
        /That is not your game\./);
});

/* ------------------------------------------------------------------ tokens */

test('tokens lists them and marks the one asking', async () => {
    const screen = recorder();
    const { client } = serverOf({
        [`${API}/tokens`]: {
            status: 200,
            body: {
                current: 'aaaaaaaaaaaa',
                scopes: ['forge', 'build', 'publish'],
                tokens: [
                    {
                        id: 'aaaaaaaaaaaa', scopes: ['forge'], label: 'forge-cli',
                        createdAt: '2026-11-08T09:00:00.000Z', revokedAt: null,
                    },
                    {
                        id: 'bbbbbbbbbbbb', scopes: ['publish'], label: null,
                        createdAt: '2026-11-01T09:00:00.000Z', revokedAt: null,
                    },
                    {
                        id: 'cccccccccccc', scopes: ['forge'], label: null,
                        createdAt: '2026-10-01T09:00:00.000Z',
                        revokedAt: '2026-10-02T09:00:00.000Z',
                    },
                ],
            },
        },
    });

    await manageTokens({ client, out: screen.out });

    /* "this one" matters: somebody about to revoke needs to know which row
     * would log them out. */
    assert.match(screen.text(), /aaaaaaaaaaaa +forge +2026-11-08 +this one +forge-cli/);
    assert.match(screen.text(), /bbbbbbbbbbbb +publish +2026-11-01 +active/);
    assert.match(screen.text(), /cccccccccccc +forge +2026-10-01 +revoked/);
    assert.match(screen.text(), /forge tokens --revoke <id>/);
    /* And no token value anywhere, because the server never sends one. */
    assert.equal(screen.text().includes('rf_pat_'), false);
});

test('an account with no tokens says so', async () => {
    const screen = recorder();
    const { client } = serverOf({
        [`${API}/tokens`]: { status: 200, body: { tokens: [], current: null } },
    });
    await manageTokens({ client, out: screen.out });
    assert.match(screen.text(), /No access tokens/);
});

test('--revoke calls DELETE by id and says what it did', async () => {
    const screen = recorder();
    const { client, calls } = serverOf({
        [`${API}/tokens/bbbbbbbbbbbb`]: {
            status: 200,
            body: { ok: true, id: 'bbbbbbbbbbbb', revokedAt: '2026-11-08T09:00:00.000Z' },
        },
    });

    await manageTokens({ client, revoke: 'bbbbbbbbbbbb', out: screen.out });

    assert.deepEqual(calls, [{
        path: `${API}/tokens/bbbbbbbbbbbb`, method: 'DELETE', body: null,
    }]);
    assert.match(screen.text(), /Revoked bbbbbbbbbbbb/);
    assert.match(screen.text(), /forge login/);
});

test('revoking an id that is not yours is the server\'s 404, not a crash', async () => {
    const { client } = serverOf({});
    await assert.rejects(() => manageTokens({
        client, revoke: 'ffffffffffff', out: () => {},
    }), /no such game|no such access token/);
});
