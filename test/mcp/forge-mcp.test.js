/*
 * mcp/forge-mcp.js -- the bin, driven as a real process.
 *
 * WHY A SUBPROCESS AND NOT AN IMPORT, for test/forge/cli-args.test.js's
 * reason inverted. That file spawns because cli.js calls main() at module
 * scope; this file CAN import -- `invokedDirectly()` is exactly what makes
 * that safe -- and it spawns anyway, because the things being checked here
 * are only observable from outside: which stream a byte came out of, and
 * what the exit code was. An import can see neither.
 *
 * AND ONE OF THOSE IS THE WHOLE CONTRACT OF A STDIO SERVER. Under this
 * transport stdout IS the JSON-RPC wire, so a single stray byte on it from
 * anywhere in the package corrupts the stream and the client disconnects
 * with a parse error naming none of the cause. The startup-failure tests
 * below therefore assert not merely that the message appeared, but that it
 * appeared on STDERR and that stdout was empty -- which is the assertion
 * that would catch somebody reaching for console.log while debugging.
 *
 * NOTHING HERE NEEDS node_modules. The bin imports the SDK lazily and only
 * after it has resolved a token, so every path exercised in this file --
 * help, version, bad flags, missing credentials -- runs on bare Node. The
 * SDK-dependent paths are in server.test.js and e2e.test.js.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

import { TOOLS } from '../../mcp/tools.js';
import { SCOPES, TARGETS } from '../../mcp/catalog.js';
import { EXIT_FAILED, EXIT_NOT_CONNECTED, EXIT_OK } from '../../mcp/errors.js';
import { VERSION } from '../../mcp/forge-mcp.js';

const BIN = fileURLToPath(new URL('../../mcp/forge-mcp.js', import.meta.url));
const MANIFEST = fileURLToPath(new URL('../../mcp/package.json', import.meta.url));

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-mcp-bin-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

/**
 * Runs the bin with a clean environment and NO stdin.
 *
 * `stdin: 'ignore'` matters: with an inherited stdin a successful start
 * would connect the transport and block forever. Every case here is meant
 * to exit before that, and ignoring stdin means a case that wrongly got
 * that far closes immediately instead of hanging the suite.
 */
function bin(args = [], env = {}) {
    const result = spawnSync(process.execPath, [BIN, ...args], {
        encoding: 'utf8',
        stdin: 'ignore',
        timeout: 20_000,
        env: {
            PATH: process.env.PATH,
            /* A HOME with no ~/.forge in it, so the machine running the
             * tests cannot lend the subject a real credential. */
            HOME: env.HOME ?? scratch(),
            ...env,
        },
    });
    return { code: result.status, out: result.stdout ?? '', err: result.stderr ?? '' };
}

/* ------------------------------------------------------------- the version */

test('VERSION matches package.json, because it is written down twice', () => {
    /*
     * The literal cannot be read from package.json: that would mean
     * reaching for the manifest from inside a published package, which is
     * not reliably resolvable (a global install, an `exports` map, a
     * bundler). cli/forge.js carries the same pin for the same reason.
     */
    const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
    assert.equal(VERSION, manifest.version);
});

test('--version prints it on stdout and exits 0', () => {
    const { code, out, err } = bin(['--version']);

    assert.equal(code, EXIT_OK);
    assert.equal(out.trim(), VERSION);
    assert.equal(err, '', 'nothing belongs on stderr for a successful --version');
});

/* ---------------------------------------------------------------- the help */

test('--help explains the thing nobody types, and exits 0', () => {
    const { code, out } = bin(['--help']);

    assert.equal(code, EXIT_OK);
    /* The install line is the only documentation most people will see. */
    assert.match(out, /claude mcp add/);
    assert.match(out, /npx -y retroforge-mcp/);
    assert.match(out, /FORGE_TOKEN/);
    assert.match(out, /FORGE_SERVER/);
});

test('--help names every tool, so none is undiscoverable', () => {
    /*
     * Driven off TOOLS rather than written out, so a seventh tool cannot
     * be added and left out of the text that tells somebody it exists.
     * cli/args.js pins its usage the same way.
     */
    const { out } = bin(['--help']);
    for (const tool of TOOLS) {
        assert.ok(out.includes(tool.name), `--help never mentions ${tool.name}`);
    }
});

test('--help names every scope and every console', () => {
    const { out } = bin(['--help']);
    for (const scope of SCOPES) {
        assert.ok(out.includes(scope), `--help never mentions the ${scope} scope`);
    }
    for (const target of TARGETS) {
        assert.ok(out.includes(target), `--help never mentions ${target}`);
    }
});

test('-h is --help', () => {
    assert.equal(bin(['-h']).out, bin(['--help']).out);
});

/* ------------------------------------------------------------ the refusals */

test('an unknown option is refused by NAME, never ignored', () => {
    /*
     * This program is launched from a config file somebody edited once, so
     * a typo'd flag that was silently dropped would be a setting that
     * never applied and never complained -- and the person would conclude
     * the feature does not work.
     */
    const { code, out, err } = bin(['--serverr', 'http://x']);

    assert.equal(code, EXIT_FAILED);
    assert.match(err, /unknown option --serverr/);
    assert.equal(out, '', 'a refusal must not put anything on the wire');
});

test('no credential anywhere exits 2 and says both ways to fix it', () => {
    const { code, out, err } = bin([]);

    assert.equal(code, EXIT_NOT_CONNECTED);
    assert.match(err, /no access token/);
    assert.match(err, /forge login/);
    assert.match(err, /FORGE_TOKEN/);
    assert.equal(out, '', 'a refusal must not put anything on the wire');
});

test('every startup failure writes to stderr and leaves stdout EMPTY', () => {
    /*
     * THE TEST THIS FILE EXISTS FOR. stdout is the JSON-RPC wire; one
     * stray byte on it corrupts the stream and the client reports a parse
     * error that names none of this. Checked across every way the program
     * can refuse to start, because the failure would be introduced by
     * somebody adding a console.log to exactly one of them.
     */
    const cases = [
        [[], {}],
        [['--nope'], {}],
        [[], { FORGE_SERVER: 'not a url', FORGE_TOKEN: 'rf_pat_x' }],
        [[], { FORGE_SERVER: 'ftp://host/', FORGE_TOKEN: 'rf_pat_x' }],
    ];

    for (const [args, env] of cases) {
        const { code, out, err } = bin(args, env);
        assert.notEqual(code, EXIT_OK, `${args.join(' ')} should have failed`);
        assert.equal(out, '', `${args.join(' ')} ${JSON.stringify(env)}: stdout must stay clean`);
        assert.ok(err.startsWith('forge-mcp: '),
            `stderr should name the program: ${JSON.stringify(err)}`);
    }
});

test('a world-readable config is refused rather than used', () => {
    /*
     * The mode check from config.js, proven through the real binary --
     * where it matters, because this is the program an MCP client starts
     * unattended and nobody is watching stderr.
     */
    const home = scratch();
    const dir = join(home, '.forge');
    mkdirSync(dir, { recursive: true });
    const path = join(dir, 'config.json');
    writeFileSync(path, JSON.stringify({
        version: 1,
        default: 'http://127.0.0.1:3000',
        servers: { 'http://127.0.0.1:3000': { token: 'rf_pat_x' } },
    }));
    chmodSync(path, 0o644);

    const { code, out, err } = bin([], { HOME: home });

    assert.equal(code, EXIT_FAILED);
    assert.match(err, /readable by other users/);
    assert.match(err, /chmod 600/);
    assert.equal(out, '');
});
