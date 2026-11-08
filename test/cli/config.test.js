/*
 * cli/config.js -- ~/.forge/config.json and its 0600.
 *
 * Every mode assertion READS THE MODE BACK with statSync rather than trusting
 * the call that was made, for the reason test/server/secret-file.test.js
 * gives: the failure being guarded against is a mode argument that was
 * silently ignored, which inspecting the call cannot see.
 *
 * The one here the server's copy cannot cover is the READ side. The prompt
 * asks for 0600 perms, and a mode applied only when writing does not hold --
 * a file restored from a backup or copied with `cp -p` sits there
 * world-readable with a live credential in it. So reading one is a refusal.
 *
 * Nothing in this file imports anything outside cli/ and node:, so it runs
 * unskipped with no node_modules, which is what CI runs.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    chmodSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import {
    CONFIG_VERSION,
    emptyConfig,
    entryFor,
    forgetEntry,
    normaliseServer,
    readConfig,
    resolveServer,
    saveEntry,
    writeConfig,
} from '../../cli/config.js';
import { CliError } from '../../cli/errors.js';

const WINDOWS = process.platform === 'win32';
const modeOf = (path) => statSync(path).mode & 0o777;

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-cliconf-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return join(dir, '.forge', 'config.json');
}

/* ------------------------------------------------------------ the URL key */

test('a server is filed under its origin, so one entry serves every path on it', () => {
    for (const given of [
        'http://127.0.0.1:3000',
        'http://127.0.0.1:3000/',
        'http://127.0.0.1:3000/device?code=AAAA-AAAA',
    ]) {
        assert.equal(normaliseServer(given), 'http://127.0.0.1:3000', given);
    }
    assert.equal(normaliseServer('https://forge.example.com'), 'https://forge.example.com');
});

test('something that is not a URL is refused where the flag can be named', () => {
    for (const bad of ['', 'not a url', '127.0.0.1:3000', 'ftp://host/']) {
        assert.throws(() => normaliseServer(bad), CliError, JSON.stringify(bad));
    }
    assert.throws(() => normaliseServer('ftp://host/'), /not an http or https URL/);
});

/* ------------------------------------------------------------ write / read */

test('a written config is owner-only, and so is its directory', (t) => {
    const path = scratch();
    writeConfig({ ...emptyConfig(), default: 'http://x' }, { path });

    assert.equal(readConfig({ path }).default, 'http://x');
    if (WINDOWS) {
        t.skip('Windows has no mode bits, so there is nothing to read back');
        return;
    }
    assert.equal(modeOf(path), 0o600);
    assert.equal(modeOf(dirname(path)), 0o700);
});

test('a missing config is NOT an error -- it is a machine that has not logged in', () => {
    const path = scratch();
    assert.deepEqual(readConfig({ path }), emptyConfig());
});

test('overwriting a world-readable config leaves it owner-only', (t) => {
    if (WINDOWS) {
        t.skip('no mode bits on this platform');
        return;
    }
    const path = scratch();
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '{}');
    chmodSync(path, 0o644);

    writeConfig(emptyConfig(), { path });

    assert.equal(modeOf(path), 0o600);
});

test('writing leaves exactly one file -- the temp file is renamed, not copied', () => {
    const path = scratch();
    writeConfig(emptyConfig(), { path });
    writeConfig(emptyConfig(), { path });
    assert.deepEqual(readdirSync(dirname(path)), ['config.json']);
});

/*
 * THE READ-SIDE REFUSAL, which is the half a write-time chmod cannot give.
 */
test('a config other users can read is REFUSED, with the chmod in the message', (t) => {
    if (WINDOWS) {
        t.skip('no mode bits on this platform');
        return;
    }
    const path = scratch();
    writeConfig(emptyConfig(), { path });

    for (const loose of [0o644, 0o640, 0o604, 0o666]) {
        chmodSync(path, loose);
        assert.throws(() => readConfig({ path }), (error) => {
            assert.ok(error instanceof CliError);
            assert.match(error.message, /readable by other users/);
            assert.match(error.message, new RegExp(`chmod 600 ${path}`));
            return true;
        }, loose.toString(8));
    }

    /*
     * The controls: 0600 is fine, and so is 0400, which is STRICTER than
     * asked for. A guard that refused that would be refusing a file safer
     * than the one it wanted. (0200 is not in this list because a write-only
     * file cannot be read at all, which is a different refusal and not this
     * one -- the first draft of this test had it here and failed on its own
     * fixture.)
     */
    for (const fine of [0o600, 0o400]) {
        chmodSync(path, fine);
        assert.doesNotThrow(() => readConfig({ path }), fine.toString(8));
    }
});

test('a config this version cannot read is named, not guessed at', () => {
    const path = scratch();
    writeConfig(emptyConfig(), { path });

    writeFileSync(path, '{ not json', { mode: 0o600 });
    chmodSync(path, 0o600);
    assert.throws(() => readConfig({ path }), /could not be read/);

    writeFileSync(path, JSON.stringify({ version: 99, servers: {} }));
    chmodSync(path, 0o600);
    assert.throws(() => readConfig({ path }), /version 99/);
});

test('a config with junk where the servers should be reads as no servers', () => {
    const path = scratch();
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({
        version: CONFIG_VERSION, default: 7, servers: 'nope',
    }), { mode: 0o600 });
    chmodSync(path, 0o600);

    const config = readConfig({ path });
    assert.deepEqual(config.servers, {});
    assert.equal(config.default, null, 'a default that is not a string is no default');
});

/* ------------------------------------------------------------- the entries */

test('saving a token makes that server the default and keeps the others', () => {
    const path = scratch();
    let config = emptyConfig();

    config = saveEntry({
        config, server: 'http://a', token: 'rf_pat_a', owner: 'test:alice',
        scopes: ['forge'], path, now: () => new Date('2026-11-08T09:00:00.000Z'),
    });
    config = saveEntry({
        config, server: 'http://b', token: 'rf_pat_b', owner: 'test:alice',
        scopes: ['publish'], path, now: () => new Date('2026-11-08T10:00:00.000Z'),
    });

    const read = readConfig({ path });
    assert.equal(read.default, 'http://b');
    assert.equal(entryFor(read, 'http://a').token, 'rf_pat_a',
        'logging into a second server must not drop the first');
    assert.deepEqual(entryFor(read, 'http://b').scopes, ['publish']);
    assert.equal(entryFor(read, 'http://b').createdAt, '2026-11-08T10:00:00.000Z');
});

test('entryFor answers null rather than something half-shaped', () => {
    const config = { version: 1, default: null, servers: { 'http://a': { owner: 'x' } } };
    assert.equal(entryFor(config, 'http://a'), null, 'a record with no token is no record');
    assert.equal(entryFor(config, 'http://nope'), null);
    assert.equal(entryFor(null, 'http://a'), null);
});

test('forgetting a server moves the default to one that still has a token', () => {
    const path = scratch();
    let config = emptyConfig();
    config = saveEntry({
        config, server: 'http://a', token: 'rf_pat_a', owner: 'o', scopes: [], path,
    });
    config = saveEntry({
        config, server: 'http://b', token: 'rf_pat_b', owner: 'o', scopes: [], path,
    });

    config = forgetEntry({ config, server: 'http://b', path });

    const read = readConfig({ path });
    assert.equal(entryFor(read, 'http://b'), null);
    /*
     * The point: a default left pointing at a logged-out server would make
     * the next bare `forge list` report "not connected" about a machine that
     * is connected to something.
     */
    assert.equal(read.default, 'http://a');
});

test('forgetting the only server leaves no default rather than a dangling one', () => {
    const path = scratch();
    let config = saveEntry({
        config: emptyConfig(), server: 'http://a', token: 'rf_pat_a',
        owner: 'o', scopes: [], path,
    });
    config = forgetEntry({ config, server: 'http://a', path });
    assert.equal(readConfig({ path }).default, null);
});

test('the stored token is in the file, and nothing else is', () => {
    /* A credential file should contain a credential and no surprises -- no
     * hostnames it was not told about, no environment, no argv. */
    const path = scratch();
    saveEntry({
        config: emptyConfig(), server: 'http://a', token: 'rf_pat_a',
        owner: 'test:alice', scopes: ['forge'], path,
    });
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    assert.deepEqual(Object.keys(parsed).sort(), ['default', 'servers', 'version']);
    assert.deepEqual(Object.keys(parsed.servers['http://a']).sort(),
        ['createdAt', 'owner', 'scopes', 'token']);
});

/* ----------------------------------------------------------- which server */

test('the server is chosen by flag, then env, then the remembered default', () => {
    const config = { version: 1, default: 'http://remembered', servers: {} };

    assert.equal(resolveServer({
        flag: 'http://flag', env: { FORGE_SERVER: 'http://env' }, config,
    }), 'http://flag');

    assert.equal(resolveServer({
        env: { FORGE_SERVER: 'http://env' }, config,
    }), 'http://env');

    assert.equal(resolveServer({ env: {}, config }), 'http://remembered');

    assert.equal(resolveServer({
        env: {}, config: emptyConfig(), fallback: 'http://fallback',
    }), 'http://fallback');
});

test('an empty FORGE_SERVER does not count as a choice', () => {
    /* An exported-but-empty variable is how a shell profile sets nothing, and
     * treating it as a URL would produce an unparseable server rather than
     * falling through. */
    assert.equal(resolveServer({
        env: { FORGE_SERVER: '' }, config: { version: 1, default: 'http://remembered', servers: {} },
    }), 'http://remembered');
});

test('with nothing at all to go on, it says what to do', () => {
    assert.throws(() => resolveServer({ env: {}, config: emptyConfig() }), (error) => {
        assert.match(error.message, /--server/);
        assert.match(error.message, /FORGE_SERVER/);
        assert.match(error.message, /forge login/);
        return true;
    });
});
