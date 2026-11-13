/*
 * THE DONE-WHEN, AS A TEST.
 *
 * Prompt 38: "a fresh Claude Code session with the MCP server configured
 * can forge, poll the log, and download the zip using only the tools."
 *
 * A real server on an ephemeral loopback port, the real `mcp/forge-mcp.js`
 * spawned as a child process, and a real MCP client -- the SDK's own
 * `Client` over `StdioClientTransport`, not a hand-rolled JSON-RPC harness,
 * because a harness that spoke the protocol the way this server happens to
 * speak it would prove nothing about any other client. A real
 * `~/.forge/config.json` at mode 600 in a temp HOME. A real zip on disk at
 * the end. Nothing is stubbed between the MCP server and the HTTP server.
 *
 * The only stub is the thing that would need Docker and twenty minutes: the
 * forge child itself. It writes what a real forge writes -- a log, a
 * game.json with status ok, and a package in dist/ -- because the queue
 * decides a forge's outcome by READING game.json, so a stub that only
 * exited 0 would make the server report `interrupted` and prove nothing.
 *
 * AN ASYNCHRONOUS SPAWN IS NOT OPTIONAL HERE. The HTTP server under test
 * runs IN THIS PROCESS, so a synchronous child would block the event loop
 * and its first request would have nobody to answer it --
 * test/cli/e2e.test.js hit exactly that and every case failed after sixty
 * seconds with a null exit code. StdioClientTransport uses `spawn`, so
 * this file is safe; the point is that it is safe by luck of the SDK's
 * choice rather than by anything written here, and a future change to
 * drive the bin directly must not reach for spawnSync.
 *
 * STDOUT PURITY IS PROVEN BY THE SESSION EXISTING. Under this transport
 * stdout carries JSON-RPC and nothing else, so one stray byte from
 * anywhere in the package makes `initialize` fail to parse and every test
 * below dies at connect. There is no separate assertion for it because
 * there is no way to get this far without it -- and the bin's own refusal
 * paths, which never reach a transport, are checked byte-for-byte in
 * test/mcp/forge-mcp.test.js.
 *
 * MODE 2 ON PURPOSE -- no GitHub provider, the single-operator server a
 * clean checkout is. That is the mode where a token could have been
 * silently accepted as the operator, so it is the mode the done-when is
 * proven in.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

import { createApp, loadExpress } from '../../server/app.js';
import { createPatStore } from '../../server/pat.js';
import { createQueue } from '../../server/queue.js';

let express = true;
try {
    await loadExpress();
} catch {
    express = false;
}

let sdk = null;
try {
    sdk = {
        Client: (await import('@modelcontextprotocol/sdk/client/index.js')).Client,
        StdioClientTransport:
            (await import('@modelcontextprotocol/sdk/client/stdio.js')).StdioClientTransport,
    };
} catch {
    /* Left null; the skip below names it. */
}

/*
 * The skip NAMES ITS REASON. A dependency-gated skip is how a suite
 * reports green while covering nothing, so a reader checking the run's
 * SKIPPED count has to be able to explain it. This file and
 * server.test.js are the only two gated ones in test/mcp/, deliberately --
 * everything else is plain Node and runs on the bare machine CI uses.
 */
const SKIP = express && sdk
    ? false
    : `needs ${!express ? 'express' : ''}${!express && !sdk ? ' and ' : ''}`
        + `${!sdk ? 'the MCP SDK' : ''}. CI runs with no node_modules by design; `
        + 'run `npm install` at the repo root to exercise the done-when.';

const BIN = fileURLToPath(new URL('../../mcp/forge-mcp.js', import.meta.url));

/* Not a real zip. What is being proven is that the tool pulled the
 * server's artefact down intact, and a recognisable string makes a
 * mismatch obvious. */
const ZIP_BYTES = 'PK not really a zip, but it is MY not-really-a-zip';

/*
 * realpath because macOS hands out /var/folders/... which IS a symlink to
 * /private/var/folders/..., and the spawned child's own `process.cwd()`
 * reports the resolved form. Without this the download assertion compares
 * two spellings of the same directory and fails for a reason that has
 * nothing to do with the code under test.
 */
function scratch(prefix) {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), `retroforge-mcp-${prefix}-`)));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

/** A server an MCP server can talk to, with the forge stubbed. */
async function serve() {
    const repoRoot = scratch('e2e-server');
    for (const name of ['games', 'dist', 'public', 'server']) {
        mkdirSync(join(repoRoot, name), { recursive: true });
    }
    writeFileSync(join(repoRoot, 'server', 'limits.json'), JSON.stringify({
        version: 1,
        forgeRunsPerUserPerDay: 5,
        maxStoredGamesPerUser: 20,
        maxQueued: 20,
        maxBuildMinutesPerRun: 60,
        monthlySpendCapUsdCents: 5000,
    }));

    const tokens = createPatStore({ dir: join(repoRoot, 'state', 'tokens') });
    const queue = createQueue({
        repoRoot,
        spawnForge: ({ prompt }) => {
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
                        '# Forge log\n\ncc main.c\nelf2dol game.elf\n\n'
                        + '## Result: FORGED\n');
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
                        owner: 'local:operator',
                        visibility: 'private',
                        costUsd: null,
                        tokens: null,
                    }, null, 2)}\n`);
                    writeFileSync(join(repoRoot, 'dist', `${slug}-sd.zip`), ZIP_BYTES);
                } catch {
                    /* The scratch tree is gone -- the test finished without
                     * waiting for this run. Nothing to report to. */
                }
                child.emit('exit', 0, null);
            }, 10);
            timer.unref?.();

            return child;
        },
    });

    const app = await createApp({
        repoRoot,
        queue,
        /* No sessions and no provider: MODE 2, the single-operator server. */
        auth: { tokens },
        streamOptions: { pollMs: 10 },
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));

    const { port } = server.address();
    return { repoRoot, tokens, base: `http://127.0.0.1:${port}` };
}

/**
 * A fresh client, with the MCP server spawned exactly as a host spawns it.
 *
 * The credential arrives the way `claude mcp add --env` delivers one. A
 * separate HOME with no ~/.forge in it means the machine running the tests
 * cannot lend the subject a real token by accident.
 */
async function connect({ base, token, cwd, home = scratch('e2e-home') }) {
    const transport = new sdk.StdioClientTransport({
        command: process.execPath,
        args: [BIN],
        cwd,
        env: { PATH: process.env.PATH, HOME: home, FORGE_SERVER: base, FORGE_TOKEN: token },
        /* Swallowed rather than inherited, so the server's startup banner
         * does not interleave with the test reporter's output. */
        stderr: 'pipe',
    });
    const client = new sdk.Client({ name: 'e2e', version: '0' });
    await client.connect(transport);
    test.after(() => client.close());
    return client;
}

/** The structured payload of a successful call, or a thrown assertion. */
function payload(result, what) {
    assert.notEqual(result.isError, true,
        `${what} refused: ${result.content?.[0]?.text}`);
    return result.structuredContent;
}

/* ========================================================================= */

test('DONE-WHEN: forge -> poll the log -> a zip on disk, using only the tools',
    { skip: SKIP }, async () => {
        const { base, tokens, repoRoot } = await serve();
        const { token } = tokens.mint('local:operator', {
            scopes: ['forge', 'build', 'publish'],
        });
        const workdir = scratch('e2e-cwd');
        const client = await connect({ base, token, cwd: workdir });

        /* 1. The tools are there, and the model can see what it may ask for. */
        const { tools } = await client.listTools();
        assert.deepEqual(tools.map((tool) => tool.name).sort(), [
            'build_repo', 'download_package', 'forge_game',
            'get_build_log', 'list_templates', 'publish_to_gallery',
        ]);

        const catalog = payload(
            await client.callTool({ name: 'list_templates', arguments: {} }),
            'list_templates',
        );
        assert.equal(catalog.targets.length, 9);

        /* 2. Forge. */
        const started = payload(
            await client.callTool({
                name: 'forge_game',
                arguments: { prompt: 'a game about sharks', target: 'wii' },
            }),
            'forge_game',
        );
        assert.equal(started.slug, 'a-game-about-sharks');
        assert.equal(started.visibility, 'private',
            'everything you make starts private');

        /* 3. Poll the log until it says it is finished -- which is what a
         *    client actually does, rather than sleeping a fixed time. */
        let log = null;
        for (let attempt = 0; attempt < 200; attempt += 1) {
            log = payload(
                await client.callTool({
                    name: 'get_build_log',
                    arguments: { slug: started.slug },
                }),
                'get_build_log',
            );
            if (log.done) {
                break;
            }
            await new Promise((resolve) => { setTimeout(resolve, 25); });
        }

        assert.equal(log.done, true, `never finished: ${JSON.stringify(log)}`);
        assert.equal(log.status, 'ok');
        assert.ok(log.lines.some((line) => line.includes('cc main.c')),
            `the log should carry the forge's output: ${JSON.stringify(log.lines)}`);
        assert.ok(log.download, 'a finished forge should offer a package');

        /* 4. Download it, and assert the BYTES rather than the call. */
        const written = payload(
            await client.callTool({
                name: 'download_package',
                arguments: { slug: started.slug },
            }),
            'download_package',
        );

        const landed = join(workdir, 'a-game-about-sharks-sd.zip');
        assert.equal(written.path, landed);
        assert.ok(existsSync(landed), 'the zip should be on disk');
        assert.equal(readFileSync(landed, 'utf8'), ZIP_BYTES,
            'the bytes on disk must be the ones the server had');
        assert.equal(written.bytes, ZIP_BYTES.length);

        /* And it came from the server, not from the scratch tree being
         * visible to this process by accident. */
        assert.ok(existsSync(join(repoRoot, 'dist', 'a-game-about-sharks-sd.zip')));
    });

test('a second download refuses rather than overwriting, and the file survives',
    { skip: SKIP }, async () => {
        const { base, tokens } = await serve();
        const { token } = tokens.mint('local:operator', { scopes: ['forge'] });
        const workdir = scratch('e2e-cwd');
        const client = await connect({ base, token, cwd: workdir });

        const started = payload(await client.callTool({
            name: 'forge_game', arguments: { prompt: 'a game about otters' },
        }), 'forge_game');

        for (let attempt = 0; attempt < 200; attempt += 1) {
            const log = payload(await client.callTool({
                name: 'get_build_log', arguments: { slug: started.slug },
            }), 'get_build_log');
            if (log.done) {
                break;
            }
            await new Promise((resolve) => { setTimeout(resolve, 25); });
        }

        const first = payload(await client.callTool({
            name: 'download_package', arguments: { slug: started.slug },
        }), 'download_package');

        /* A model retrying is the normal response to an ambiguous result.
         * The second call must refuse AND leave the bytes alone. */
        const again = await client.callTool({
            name: 'download_package', arguments: { slug: started.slug },
        });
        assert.equal(again.isError, true);
        assert.match(again.content[0].text, /already exists/);
        assert.equal(readFileSync(first.path, 'utf8'), ZIP_BYTES);

        /* And with permission it replaces it. */
        const forced = payload(await client.callTool({
            name: 'download_package',
            arguments: { slug: started.slug, overwrite: true },
        }), 'download_package with overwrite');
        assert.equal(forced.bytes, ZIP_BYTES.length);
    });

test('an unconfirmed publish changes NOTHING on the server, and then confirms',
    { skip: SKIP }, async () => {
        /*
         * THE OTHER HALF OF THE DONE-WHEN, and the one worth proving
         * end to end rather than against a fake: the assertion is about
         * the SERVER's record, read back through its own API, not about
         * what the tool said it did.
         */
        const { base, tokens } = await serve();
        const { token } = tokens.mint('local:operator', {
            scopes: ['forge', 'publish'],
        });
        const workdir = scratch('e2e-cwd');
        const client = await connect({ base, token, cwd: workdir });

        const started = payload(await client.callTool({
            name: 'forge_game', arguments: { prompt: 'a game about bees' },
        }), 'forge_game');

        for (let attempt = 0; attempt < 200; attempt += 1) {
            const log = payload(await client.callTool({
                name: 'get_build_log', arguments: { slug: started.slug },
            }), 'get_build_log');
            if (log.done) {
                break;
            }
            await new Promise((resolve) => { setTimeout(resolve, 25); });
        }

        /* Unconfirmed. */
        const asked = payload(await client.callTool({
            name: 'publish_to_gallery', arguments: { slug: started.slug },
        }), 'publish_to_gallery');

        assert.equal(asked.status, 'confirmation_required');
        assert.deepEqual(asked.replay.arguments,
            { slug: started.slug, visibility: 'public', confirm: true });

        /* Read the SERVER's own record back. This is the assertion that
         * matters: a gate that returned the right sentence and published
         * anyway would pass every unit test in this directory. */
        const stillPrivate = payload(await client.callTool({
            name: 'get_build_log', arguments: { slug: started.slug },
        }), 'get_build_log');
        assert.equal(stillPrivate.visibility, 'private',
            'an unconfirmed publish must not have changed the game');

        /* Confirmed. */
        const published = payload(await client.callTool({
            name: 'publish_to_gallery',
            arguments: { slug: started.slug, visibility: 'public', confirm: true },
        }), 'confirmed publish_to_gallery');
        assert.equal(published.visibility, 'public');
        assert.equal(published.changed, true);

        const after = payload(await client.callTool({
            name: 'get_build_log', arguments: { slug: started.slug },
        }), 'get_build_log');
        assert.equal(after.visibility, 'public');
    });

test('a forge-only token cannot publish, and is told which scope it needs',
    { skip: SKIP }, async () => {
        /*
         * The scope the server was found NOT to be enforcing in Prompt 36,
         * checked here through the whole stack: a token minted without
         * `publish`, a real binary, a real route.
         */
        const { base, tokens } = await serve();
        const { token } = tokens.mint('local:operator', { scopes: ['forge'] });
        const client = await connect({ base, token, cwd: scratch('e2e-cwd') });

        const started = payload(await client.callTool({
            name: 'forge_game', arguments: { prompt: 'a game about moths' },
        }), 'forge_game');

        const refused = await client.callTool({
            name: 'publish_to_gallery',
            arguments: { slug: started.slug, confirm: true },
        });

        assert.equal(refused.isError, true);
        assert.match(refused.content[0].text, /"publish" scope/);
        assert.match(refused.content[0].text, /forge login --scope publish/);
    });

test('a token the server has never seen fails by name, not by silence',
    { skip: SKIP }, async () => {
        /*
         * MODE 2 is the mode where this could go wrong: with no identity
         * provider the server answers `local:operator` for an
         * unauthenticated request, so a bad bearer token that FELL THROUGH
         * would be silently accepted as the operator. server/bearer.js
         * makes a present Authorization header authoritative; this proves
         * the MCP server benefits from that rather than working around it.
         */
        const { base } = await serve();
        const client = await connect({
            base,
            token: 'rf_pat_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
            cwd: scratch('e2e-cwd'),
        });

        const refused = await client.callTool({
            name: 'forge_game', arguments: { prompt: 'a game about wasps' },
        });

        assert.equal(refused.isError, true);
        assert.match(refused.content[0].text, /token/i);
    });

test('the config file route works too, at mode 600', { skip: SKIP }, async () => {
    /*
     * The other half of how a credential arrives. An MCP client passes
     * $FORGE_TOKEN; somebody who already ran `forge login` has it on disk
     * instead, and both must work -- otherwise the install instructions
     * are right for one kind of user and wrong for the other.
     */
    const { base, tokens } = await serve();
    const { token } = tokens.mint('local:operator', { scopes: ['forge'] });

    const home = scratch('e2e-home');
    mkdirSync(join(home, '.forge'), { recursive: true });
    const path = join(home, '.forge', 'config.json');
    writeFileSync(path, `${JSON.stringify({
        version: 1,
        default: base,
        servers: { [base]: { token, owner: 'local:operator', scopes: ['forge'] } },
    }, null, 2)}\n`);
    chmodSync(path, 0o600);
    assert.equal(statSync(path).mode & 0o777, 0o600);

    /* No FORGE_TOKEN and no FORGE_SERVER: everything comes from the file. */
    const transport = new sdk.StdioClientTransport({
        command: process.execPath,
        args: [BIN],
        cwd: scratch('e2e-cwd'),
        env: { PATH: process.env.PATH, HOME: home },
        stderr: 'pipe',
    });
    const client = new sdk.Client({ name: 'e2e-config', version: '0' });
    await client.connect(transport);
    test.after(() => client.close());

    const started = payload(await client.callTool({
        name: 'forge_game', arguments: { prompt: 'a game about newts' },
    }), 'forge_game');
    assert.equal(started.slug, 'a-game-about-newts');
});
