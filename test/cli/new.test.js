/*
 * cli/new.js -- `forge new`, from the 201 to the zip on disk.
 *
 * THE CENTRAL CLAIM OF THIS FILE is that the CLI knows nothing about consoles
 * or artefact names: the stream URL comes from the 201 and the download URL
 * comes from the `done` event, so a tenth console needs no edit here. That is
 * asserted by driving a PlayStation run, whose package is `-ps1.zip` and not
 * `-sd.zip`, through code that has never heard of either -- the exact bug
 * server/games.js records, where something probed for `-sd.zip` regardless of
 * target and reported `download: null` for every finished PS1 game.
 *
 * The transport is an injected function and the output directory is a
 * tempdir, so nothing here reaches a network or writes into the checkout.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createClient } from '../../cli/api.js';
import { EXIT_BUILD_FAILED } from '../../cli/errors.js';
import { newGame, packageFileName } from '../../cli/new.js';
import { API } from '../../cli/args.js';

const SERVER = 'http://127.0.0.1:3000';

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-clinew-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

function recorder() {
    const lines = [];
    return { out: (line) => lines.push(line), text: () => lines.join('\n') };
}

/** An SSE body from a list of `[event, data]` pairs. */
function sseBody(records) {
    const text = records
        .map(([event, data]) => `event: ${event}\ndata: ${data}\n\n`)
        .join('');
    const bytes = new TextEncoder().encode(text);
    return new ReadableStream({
        start(controller) {
            controller.enqueue(bytes);
            controller.close();
        },
    });
}

/** Bytes, as a body a download can be piped from. */
function byteBody(text) {
    const bytes = new TextEncoder().encode(text);
    return new ReadableStream({
        start(controller) {
            controller.enqueue(bytes);
            controller.close();
        },
    });
}

/**
 * A fetch that answers a whole forge: the POST, the stream, the download.
 *
 * `records` is the SSE script. `zip` is what /downloads serves. Everything
 * requested is recorded so a test can assert which URLs were used -- which is
 * the point, since "the client built this URL itself" is the failure mode.
 */
function forgeServer({
    created = {},
    records = [],
    zip = 'PK-not-really-a-zip',
    downloadStatus = 200,
} = {}) {
    const calls = [];
    const impl = async (url, options = {}) => {
        const path = new URL(String(url)).pathname;
        calls.push({ path, method: options.method ?? 'GET' });

        if (path === `${API}/forge`) {
            return {
                ok: true,
                status: 201,
                json: async () => ({
                    slug: 'a-game-about-sharks',
                    position: 0,
                    visibility: 'private',
                    target: 'wii',
                    stream: `${API}/forge/a-game-about-sharks/stream`,
                    game: `${API}/games/a-game-about-sharks`,
                    ...created,
                }),
            };
        }
        /* Whatever the 201 said the stream was -- which is the point of the
         * "comes from the 201" test, where it is deliberately not a path this
         * client would ever have composed. */
        if (path === (created.stream ?? `${API}/forge/a-game-about-sharks/stream`)) {
            return { ok: true, status: 200, body: sseBody(records) };
        }
        if (path.startsWith('/downloads/')) {
            return {
                ok: downloadStatus >= 200 && downloadStatus < 300,
                status: downloadStatus,
                body: byteBody(zip),
                json: async () => ({ error: 'no such game' }),
            };
        }
        throw new Error(`unexpected ${path}`);
    };
    return { impl, calls, client: createClient({ base: SERVER, token: 'rf_pat_x', fetchImpl: impl }) };
}

/* -------------------------------------------------------- packageFileName */

test('a package name is matched then rebuilt, and a traversal cannot survive', () => {
    assert.equal(packageFileName('/downloads/x-sd.zip', 'x'), 'x-sd.zip');
    assert.equal(packageFileName('/downloads/x-ps1.zip', 'x'), 'x-ps1.zip');
    assert.equal(packageFileName('/downloads/x-disc.iso', 'x'), 'x-disc.iso');

    /* Only the last segment is ever used, so a path cannot escape the output
     * directory however the URL is shaped. */
    assert.equal(packageFileName('/downloads/../../../etc/passwd', 'x'), null);
    assert.equal(packageFileName('/downloads/x-sd.zip?../../y', 'x'), 'x-sd.zip');
    for (const bad of ['', null, undefined, '/downloads/', '/downloads/X-SD.ZIP',
        '/downloads/-sd.zip', `/downloads/${'x'.repeat(200)}.zip`]) {
        assert.equal(packageFileName(bad, 'x'), null, JSON.stringify(bad));
    }
});

test('a package that is not THIS run\'s is refused', () => {
    /*
     * Without this, a mis-routed response could have `forge new` overwrite
     * the package of a game already sitting in ./dist.
     */
    assert.equal(packageFileName('/downloads/someone-elses-sd.zip', 'my-game'), null);
    /* And the control: the same URL for the run it belongs to is fine. */
    assert.equal(packageFileName('/downloads/someone-elses-sd.zip', 'someone-elses'),
        'someone-elses-sd.zip');
});

/* ------------------------------------------------------------ the happy run */

test('a green forge streams its log and lands a zip in ./dist', async () => {
    const cwd = scratch();
    const screen = recorder();
    const { client } = forgeServer({
        records: [
            ['status', '{"slug":"a-game-about-sharks","state":"queued","position":1}'],
            ['status', '{"slug":"a-game-about-sharks","state":"building"}'],
            ['log', 'cc main.c'],
            ['log', 'elf2dol a-game-about-sharks.elf'],
            ['done', '{"slug":"a-game-about-sharks","status":"ok","download":"/downloads/a-game-about-sharks-sd.zip"}'],
        ],
        zip: 'the package bytes',
    });

    const result = await newGame({
        client, prompt: 'a game about sharks', out: screen.out, cwd,
    });

    assert.equal(result.status, 'ok');
    assert.deepEqual(readdirSync(join(cwd, 'dist')), ['a-game-about-sharks-sd.zip']);
    assert.equal(
        readFileSync(join(cwd, 'dist', 'a-game-about-sharks-sd.zip'), 'utf8'),
        'the package bytes');

    /* The log reached the terminal, raw. */
    assert.match(screen.text(), /cc main\.c/);
    assert.match(screen.text(), /elf2dol/);
    /* And the state changes were reported once each, not per event. */
    assert.equal((screen.text().match(/--- building ---/g) ?? []).length, 1);
});

/*
 * THE CENTRAL CLAIM, and the bug it prevents.
 */
test('a PlayStation run downloads -ps1.zip, from code that knows no suffixes', async () => {
    const cwd = scratch();
    const { client, calls } = forgeServer({
        created: { slug: 'a-ps1-game', target: 'ps1', stream: `${API}/forge/a-ps1-game/stream` },
        records: [
            ['done', '{"slug":"a-ps1-game","status":"ok","download":"/downloads/a-ps1-game-ps1.zip"}'],
        ],
    });

    await newGame({ client, prompt: 'a ps1 game', target: 'ps1', out: () => {}, cwd });

    assert.deepEqual(readdirSync(join(cwd, 'dist')), ['a-ps1-game-ps1.zip']);
    /* Proven by the URL that was actually requested: nothing here composed
     * it, so nothing here can get it wrong for a tenth console. */
    assert.ok(calls.some((c) => c.path === '/downloads/a-ps1-game-ps1.zip'),
        JSON.stringify(calls));
    assert.equal(calls.some((c) => c.path.includes('-sd.zip')), false,
        'a -sd.zip probe is the bug server/games.js records');
});

test('the stream URL comes from the 201, not from a shape written here', async () => {
    const { client, calls } = forgeServer({
        created: { slug: 'x', stream: '/api/v1/somewhere/else/entirely' },
        records: [['done', '{"slug":"x","status":"ok","download":"/downloads/x-sd.zip"}']],
    });

    await newGame({ client, prompt: 'x', out: () => {}, cwd: scratch() });

    assert.ok(calls.some((c) => c.path === '/api/v1/somewhere/else/entirely'),
        'Prompt 37 moves these routes under /api/v1; this must follow the 201');
});

test('--no-download streams and stops, leaving the package on the server', async () => {
    const cwd = scratch();
    const screen = recorder();
    const { client, calls } = forgeServer({
        records: [['done', '{"slug":"x","status":"ok","download":"/downloads/x-sd.zip"}']],
    });

    await newGame({
        client, prompt: 'x', out: screen.out, cwd, download: false,
    });

    assert.equal(existsSync(join(cwd, 'dist')), false, 'nothing was created');
    assert.equal(calls.some((c) => c.path.startsWith('/downloads/')), false);
    assert.match(screen.text(), /The package is at http:\/\/127\.0\.0\.1:3000\/downloads\/x-sd\.zip/);
});

test('--out puts the package somewhere else', async () => {
    const cwd = scratch();
    const { client } = forgeServer({
        records: [['done', '{"slug":"x","status":"ok","download":"/downloads/x-sd.zip"}']],
    });

    await newGame({
        client, prompt: 'x', out: () => {}, cwd, outDir: 'packages/here',
    });

    assert.deepEqual(readdirSync(join(cwd, 'packages', 'here')), ['x-sd.zip']);
});

test('--json prints one machine-readable object and no log', async () => {
    const cwd = scratch();
    const screen = recorder();
    const { client } = forgeServer({
        records: [
            ['log', 'cc main.c'],
            ['done', '{"slug":"x","status":"ok","download":"/downloads/x-sd.zip"}'],
        ],
    });

    await newGame({ client, prompt: 'x', out: screen.out, cwd, json: true });

    const parsed = JSON.parse(screen.text());
    assert.equal(parsed.slug, 'x');
    assert.equal(parsed.status, 'ok');
    assert.match(parsed.file, /x-sd\.zip$/);
    assert.equal(screen.text().includes('cc main.c'), false,
        'a log line would make the output unparseable');
});

/* ------------------------------------------------------------ the failures */

test('a failed forge exits 3, which is not the same as 1', async () => {
    /*
     * The request was fine and the credential was fine; the game did not come
     * out. A CI job branches on that difference.
     */
    const cwd = scratch();
    const { client, calls } = forgeServer({
        records: [
            ['log', 'error: expected ; before }'],
            ['done', '{"slug":"x","status":"failed","download":null}'],
        ],
    });

    await assert.rejects(() => newGame({
        client, prompt: 'x', out: () => {}, cwd,
    }), (error) => {
        assert.equal(error.exitCode, EXIT_BUILD_FAILED);
        assert.match(error.message, /did not come out/);
        assert.match(error.message, /"failed"/);
        assert.match(error.message, /forge open x/);
        return true;
    });
    assert.equal(calls.some((c) => c.path.startsWith('/downloads/')), false,
        'nothing is downloaded for a run that failed');
});

/*
 * `status: ok` WITH NO DOWNLOAD IS NOT GREEN, which is server/games.js's own
 * rule: "The zip is the last step and the only honest signal", because a
 * FAILED game still leaves a .dol behind. public/forge.js tests exactly this
 * pair and so does this.
 */
test('ok with no package is still a failure, because the zip is the signal', async () => {
    const { client } = forgeServer({
        records: [['done', '{"slug":"x","status":"ok","download":null}']],
    });
    await assert.rejects(() => newGame({
        client, prompt: 'x', out: () => {}, cwd: scratch(),
    }), (error) => {
        assert.equal(error.exitCode, EXIT_BUILD_FAILED);
        return true;
    });
});

test('a stream that ends with no `done` says the run may still be going', async () => {
    /*
     * A dropped connection or a restarted server. NOT reported as a failed
     * build -- the run probably is still going, and claiming otherwise is
     * something this client cannot know.
     */
    const { client } = forgeServer({ records: [['log', 'cc main.c']] });
    await assert.rejects(() => newGame({
        client, prompt: 'x', out: () => {}, cwd: scratch(),
    }), (error) => {
        assert.match(error.message, /ended before the forge did/);
        assert.match(error.message, /forge list/);
        assert.notEqual(error.exitCode, EXIT_BUILD_FAILED,
            'an unknown outcome is not a failed build');
        return true;
    });
});

test('a download the server refuses is reported, with nothing half-written', async () => {
    const cwd = scratch();
    const { client } = forgeServer({
        records: [['done', '{"slug":"x","status":"ok","download":"/downloads/x-sd.zip"}']],
        downloadStatus: 404,
    });

    await assert.rejects(() => newGame({
        client, prompt: 'x', out: () => {}, cwd,
    }), /no such game/);
});

test('a prompt that is not one is refused before any money is spent', async () => {
    const { client, calls } = forgeServer();
    for (const bad of ['', '   ', undefined, null]) {
        await assert.rejects(() => newGame({
            client, prompt: bad, out: () => {}, cwd: scratch(),
        }), /forge new needs a prompt/, JSON.stringify(bad));
    }
    assert.deepEqual(calls, [], 'nothing was requested at all');
});

test('a restart is announced, because a terminal cannot un-print', async () => {
    const screen = recorder();
    const { client } = forgeServer({
        records: [
            ['log', 'from the old run'],
            ['restart', '{"slug":"x"}'],
            ['log', 'from the new run'],
            ['done', '{"slug":"x","status":"ok","download":"/downloads/x-sd.zip"}'],
        ],
    });

    await newGame({ client, prompt: 'x', out: screen.out, cwd: scratch() });

    assert.match(screen.text(), /the server restarted this forge/);
    assert.match(screen.text(), /belongs to the previous run/);
});

test('an event this version does not know is ignored, not fatal', async () => {
    /* So a server one prompt ahead of this client still works. */
    const { client } = forgeServer({
        records: [
            ['cost', '{"usd":1.23}'],
            ['done', '{"slug":"x","status":"ok","download":"/downloads/x-sd.zip"}'],
        ],
    });
    const result = await newGame({
        client, prompt: 'x', out: () => {}, cwd: scratch(),
    });
    assert.equal(result.status, 'ok');
});

test('the target and visibility are sent only when asked for', async () => {
    /*
     * server/create.js defaults both, and forge/exec.js's comment explains
     * why an omitted flag beats a defaulted one: "a flag that appears only
     * when somebody chose it says more than one that is always there."
     */
    const sent = [];
    const impl = async (url, options = {}) => {
        const path = new URL(String(url)).pathname;
        if (path === `${API}/forge`) {
            sent.push(JSON.parse(options.body));
            return {
                ok: true,
                status: 201,
                json: async () => ({ slug: 'x', stream: '/s' }),
            };
        }
        if (path === '/s') {
            return {
                ok: true,
                status: 200,
                body: sseBody([['done', '{"slug":"x","status":"ok","download":null}']]),
            };
        }
        throw new Error(path);
    };
    const client = createClient({ base: SERVER, token: 'rf_pat_x', fetchImpl: impl });

    await newGame({ client, prompt: 'x', out: () => {}, cwd: scratch() }).catch(() => {});
    assert.deepEqual(sent[0], { prompt: 'x' });

    await newGame({
        client, prompt: 'x', target: 'nds', visibility: 'public', out: () => {}, cwd: scratch(),
    }).catch(() => {});
    assert.deepEqual(sent[1], { prompt: 'x', target: 'nds', visibility: 'public' });
});
