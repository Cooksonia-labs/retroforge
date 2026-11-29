/*
 * mcp/config.js -- where the token comes from, and what it refuses.
 *
 * REAL FILES IN A REAL TEMP DIRECTORY, not a mocked fs. The whole subject
 * of this module is what is true of a file on disk -- its mode, its
 * version, whether it parses -- and a fake filesystem would be checking
 * this test's own idea of those rather than the operating system's. The
 * mode check in particular cannot be faked honestly: `statSync().mode` is
 * the thing under test.
 *
 * THE PRECEDENCE TEST IS THE ONE THAT MATTERS. $FORGE_TOKEN beating the
 * config file is not an accident of ordering, it is the contract: the env
 * var is the explicit per-client setting somebody typed into an MCP config,
 * and the file is the ambient default the last `forge login` left behind.
 * An MCP client configured with a build-only token that silently used the
 * publish-capable one from the file would be doing the opposite of what
 * was asked -- and it would do it invisibly, because both tokens work.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    CONFIG_VERSION,
    emptyConfig,
    entryFor,
    normaliseServer,
    readConfig,
    resolveServer,
    resolveToken,
} from '../../mcp/config.js';
import { DEFAULT_SERVER } from '../../mcp/catalog.js';
import { EXIT_NOT_CONNECTED, McpServerError } from '../../mcp/errors.js';

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-mcp-config-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

/** A config file at a given mode, which is the half that matters. */
function writeConfigFile(dir, body, mode = 0o600) {
    const path = join(dir, 'config.json');
    writeFileSync(path, typeof body === 'string' ? body : JSON.stringify(body));
    chmodSync(path, mode);
    return path;
}

const SERVER = 'http://127.0.0.1:3000';

const filled = () => ({
    version: CONFIG_VERSION,
    default: SERVER,
    servers: {
        [SERVER]: {
            token: 'rf_pat_fromfile',
            owner: 'github:1',
            scopes: ['forge', 'build', 'publish'],
            createdAt: '2026-11-13T00:00:00.000Z',
        },
    },
});

/* --------------------------------------------------------- reading a file */

test('a missing config is empty, not an error', () => {
    /* Normal: $FORGE_TOKEN may be carrying the credential instead, and a
     * machine configured that way has no ~/.forge at all. */
    const config = readConfig({ path: join(scratch(), 'nothing.json') });
    assert.deepEqual(config, emptyConfig());
});

test('a config readable by other users is REFUSED, not warned about', () => {
    /*
     * A mode applied only on write is a mode that does not hold: a file
     * restored from a backup or copied with `cp` can sit there
     * world-readable with a live credential in it. cli/config.js refuses
     * such a file, and this must too -- otherwise `forge` would refuse and
     * `retroforge-mcp`, reading the SAME file, would shrug.
     */
    const dir = scratch();
    for (const mode of [0o644, 0o640, 0o604, 0o666]) {
        const path = writeConfigFile(dir, filled(), mode);
        assert.throws(() => readConfig({ path }), (error) => {
            assert.ok(error instanceof McpServerError);
            assert.match(error.message, /readable by other users/);
            /* The remedy, by name. A refusal that did not say `chmod 600`
             * would leave somebody stuck on their own machine. */
            assert.match(error.message, /chmod 600/);
            return true;
        }, `mode ${mode.toString(8)} must be refused`);
    }
});

test('a stricter mode than asked for is fine', () => {
    /* 0400 is stricter than 0600 and perfectly safe -- the check is on
     * group and other bits only. A test that only covered 0600 would pass
     * against a check written as an equality. */
    const dir = scratch();
    for (const mode of [0o600, 0o400]) {
        const path = writeConfigFile(dir, filled(), mode);
        assert.equal(readConfig({ path }).default, SERVER, mode.toString(8));
    }
});

test('an unparseable or wrong-version config is named, not silently ignored', () => {
    const dir = scratch();

    const broken = writeConfigFile(dir, '{not json');
    assert.throws(() => readConfig({ path: broken }), /could not be read/);

    const old = writeConfigFile(dir, { version: 0, servers: {} });
    assert.throws(() => readConfig({ path: old }), /understands version 1/);
});

/* ------------------------------------------------------- choosing a server */

test('$FORGE_SERVER beats the config default, which beats the built-in', () => {
    const config = filled();

    assert.equal(
        resolveServer({ env: { FORGE_SERVER: 'https://forge.example' }, config }),
        'https://forge.example',
    );
    assert.equal(resolveServer({ env: {}, config }), SERVER);
    assert.equal(resolveServer({ env: {}, config: emptyConfig() }), DEFAULT_SERVER);
});

test('a server URL is normalised to its origin, so one entry is one server', () => {
    for (const written of [
        'http://127.0.0.1:3000',
        'http://127.0.0.1:3000/',
        'http://127.0.0.1:3000/device',
    ]) {
        assert.equal(normaliseServer(written), SERVER, written);
    }
});

test('a server that is not an http URL is refused where the message can explain', () => {
    for (const bad of ['not a url', 'ftp://host/', 'file:///etc/passwd', '']) {
        assert.throws(() => normaliseServer(bad), McpServerError, bad);
    }
});

/* -------------------------------------------------------- choosing a token */

test('$FORGE_TOKEN wins over the config file', () => {
    /*
     * THE CONTRACT. Explicit beats ambient. Reversing these two lines
     * would still pass every other test in this file, and would silently
     * give an MCP client a different token from the one it was configured
     * with.
     */
    const { token, from } = resolveToken({
        env: { FORGE_TOKEN: 'rf_pat_fromenv' },
        config: filled(),
        server: SERVER,
    });
    assert.equal(token, 'rf_pat_fromenv');
    assert.equal(from, 'env');
});

test('the config file is used when $FORGE_TOKEN is absent or blank', () => {
    for (const env of [{}, { FORGE_TOKEN: '' }, { FORGE_TOKEN: '   ' }]) {
        const { token, from } = resolveToken({ env, config: filled(), server: SERVER });
        assert.equal(token, 'rf_pat_fromfile', JSON.stringify(env));
        assert.equal(from, 'config');
    }
});

test('a token is matched to the SERVER it was minted for', () => {
    /*
     * The config is keyed by origin because one machine routinely talks to
     * a local Retro Forge and a deployed one. Handing a deployed server the
     * local token would fail with a confusing `token_unknown` rather than
     * the clear refusal below.
     */
    assert.throws(
        () => resolveToken({ env: {}, config: filled(), server: 'https://elsewhere.example' }),
        /no access token for https:\/\/elsewhere.example/,
    );
});

test('no credential anywhere exits 2 and names BOTH ways to fix it', () => {
    /*
     * Exit 2 is cli/errors.js's "this terminal is not connected", and a
     * wrapper script branching on it should not need a second table
     * because the program changed. The sentence names `forge login` AND
     * FORGE_TOKEN, because an MCP server is usually configured by someone
     * who never runs the CLI.
     */
    assert.throws(() => resolveToken({ env: {}, config: emptyConfig(), server: SERVER }),
        (error) => {
            assert.ok(error instanceof McpServerError);
            assert.equal(error.exitCode, EXIT_NOT_CONNECTED);
            assert.match(error.message, /forge login/);
            assert.match(error.message, /FORGE_TOKEN/);
            return true;
        });
});

test('an entry without a token is not an entry', () => {
    /* A `servers` record left behind by a logout, or hand-edited. It must
     * read as absent rather than as `{token: undefined}`, which would be
     * sent as the string "undefined" in an Authorization header. */
    const config = { version: CONFIG_VERSION, default: SERVER, servers: { [SERVER]: { owner: 'x' } } };
    assert.equal(entryFor(config, SERVER), null);
    assert.throws(() => resolveToken({ env: {}, config, server: SERVER }), /no access token/);
});

test('a real round trip: a file on disk at 0600 yields its token', () => {
    /*
     * The three units above, joined. Each passes against a module where
     * readConfig and resolveToken disagree about the shape they pass
     * between them, and this is the case the program actually performs.
     */
    const path = writeConfigFile(scratch(), filled(), 0o600);
    const config = readConfig({ path });
    const server = resolveServer({ env: {}, config });
    const { token, from } = resolveToken({ env: {}, config, server });

    assert.equal(server, SERVER);
    assert.equal(token, 'rf_pat_fromfile');
    assert.equal(from, 'config');
});
