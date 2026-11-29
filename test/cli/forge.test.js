/*
 * cli/forge.js driven as a real process.
 *
 * WHY A SUBPROCESS AS WELL AS IMPORTS. args.js and login.js are importable on
 * purpose -- that is the whole reason they are separate modules from this one
 * -- but three things only exist in a process: the EXIT CODE, what lands on
 * stderr rather than stdout, and whether the `invokedDirectly()` guard
 * actually lets main() run. The first is part of this CLI's contract (0/1/2/3
 * all mean something), and the last cannot be tested by importing, because
 * importing is the case it is supposed to suppress.
 *
 * EVERY CASE HERE IS INERT. Nothing reaches a server: either the argument
 * parser refuses before any socket opens, or the command is pointed at a port
 * nothing is listening on. HOME is a tempdir in every call, so a developer's
 * real ~/.forge/config.json is never read and never written -- a test that
 * revoked somebody's own token would be a memorable way to learn this lesson.
 *
 * The walk that does talk to a real server is test/cli/e2e.test.js.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
    chmodSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

import { SUBCOMMANDS } from '../../cli/args.js';
import { VERSION } from '../../cli/forge.js';

const BIN = fileURLToPath(new URL('../../cli/forge.js', import.meta.url));

function home() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-clibin-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

/**
 * Runs the real binary.
 *
 * A port nothing is on, so a command that does reach the network fails fast
 * and locally rather than hanging or finding somebody's dev server.
 */
function forge(args, { HOME = home(), env = {} } = {}) {
    const result = spawnSync(process.execPath, [BIN, ...args], {
        encoding: 'utf8',
        env: {
            ...process.env,
            HOME,
            /* Cleared so a developer's own shell cannot point the test
               somewhere real. */
            FORGE_SERVER: '',
            ...env,
        },
        timeout: 30_000,
    });
    return {
        code: result.status,
        stdout: result.stdout ?? '',
        stderr: result.stderr ?? '',
        both: `${result.stdout ?? ''}${result.stderr ?? ''}`,
        HOME,
    };
}

/* --------------------------------------------------- it runs when it is run */

test('the binary runs at all -- the invokedDirectly guard lets main() through', () => {
    /*
     * The load-bearing test of this file. cli/forge.js only calls main() when
     * it is the entry point, and a guard that was too strict would make an
     * installed `forge` print nothing and exit 0 -- which looks like success
     * from every direction.
     */
    const { code, stdout } = forge(['--help']);
    assert.equal(code, 0);
    assert.ok(stdout.length > 500, `--help printed ${stdout.length} characters`);
    assert.match(stdout, /forge login/);
});

test('a bare `forge` prints the usage and exits 0', () => {
    const { code, stdout } = forge([]);
    assert.equal(code, 0);
    assert.match(stdout, /forge -- Retro Forge from your terminal/);
});

test('--version prints one line and nothing else', () => {
    const { code, stdout, stderr } = forge(['--version']);
    assert.equal(code, 0);
    assert.equal(stderr, '');
    assert.match(stdout.trim(), /^\d+\.\d+\.\d+$/, stdout);
});

test('the version the CLI reports is the one package.json declares', () => {
    /*
     * cli/forge.js carries it as a literal, because reading package.json
     * would mean reaching outside cli/ -- which is the one thing that
     * directory may not do. Written twice, so this is the thing that stops
     * them drifting: a release that bumps one and not the other would ship a
     * `forge --version` that is simply wrong.
     */
    const declared = JSON.parse(readFileSync(
        fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8',
    )).version;
    assert.equal(VERSION, declared);
    assert.equal(forge(['--version']).stdout.trim(), declared);
});

/* -------------------------------------------------- refusals, before a socket */

test('an unknown flag goes to STDERR and exits 1', () => {
    const { code, stdout, stderr } = forge(['new', 'a game', '--targte', 'wii']);
    assert.equal(code, 1);
    assert.equal(stdout, '', 'a refusal does not belong on stdout');
    assert.match(stderr, /^forge: unknown option --targte/);
});

test('a bad --target names the consoles that exist', () => {
    const { code, stderr } = forge(['new', 'a game', '--target', 'snes']);
    assert.equal(code, 1);
    /* The console typed AND every one that would have worked. The wording is
     * parseList's since Prompt 46 -- shared with --scope -- so what is pinned
     * is the substance rather than the sentence. */
    assert.match(stderr, /"snes"/);
    assert.match(stderr, /wii, gc, ps1, gba, psp, genesis, n64, nds, dreamcast/);
});

test('--target takes a LIST, and refuses it whole if any member is wrong', () => {
    /*
     * The published package talks to a server that may be older than it, so
     * both keys go on the wire -- see cli/new.js. What this pins is the half
     * that happens before any request: a list is parsed, put in canonical
     * order, and refused entire rather than partially accepted.
     */
    const { code, stderr } = forge(['new', 'a game', '--target', 'wii,snes,gba']);
    assert.equal(code, 1, stderr);
    assert.match(stderr, /"snes"/);
});

test('a word that is not a command suggests `forge new`', () => {
    const { code, stderr } = forge(['a game about sharks']);
    assert.equal(code, 1);
    assert.match(stderr, /forge new "a game about sharks"/);
});

test('an error is ONE LINE with no stack trace', () => {
    /* forge/cli.js's rule: "unknown toolchain" is an answer, not a bug in
     * this program, and a stack trace in front of a user is neither. */
    const { stderr } = forge(['new', 'a game', '--visibility', 'secret']);
    assert.equal(stderr.trim().split('\n').length, 1, stderr);
    assert.equal(stderr.includes('    at '), false, stderr);
});

/* ---------------------------------------------------------------- exit code 2 */

test('a command with no token exits 2 and says to run `forge login`', () => {
    /*
     * EXIT 2, not 1: "this terminal is not connected" is the single most
     * common thing to go wrong and the one with a one-line fix, so a wrapper
     * script can branch on it instead of grepping prose.
     */
    const { code, stderr } = forge(['whoami', '--server', 'http://127.0.0.1:9']);
    assert.equal(code, 2, stderr);
    assert.match(stderr, /not connected to http:\/\/127\.0\.0\.1:9/);
    assert.match(stderr, /forge login/);
});

test('a server that is not listening is named, and that is exit 1 not 2', () => {
    /*
     * With a token present the failure is the network, not the credential --
     * two different facts, and conflating them would send somebody to
     * `forge login` when the server is simply down.
     */
    const HOME = home();
    mkdirSync(join(HOME, '.forge'), { recursive: true });
    const path = join(HOME, '.forge', 'config.json');
    writeFileSync(path, `${JSON.stringify({
        version: 1,
        default: 'http://127.0.0.1:9',
        servers: {
            'http://127.0.0.1:9': {
                token: `rf_pat_${'A'.repeat(43)}`,
                owner: 'test:alice',
                scopes: ['forge'],
                createdAt: '2026-11-08T09:00:00.000Z',
            },
        },
    }, null, 2)}\n`);
    chmodSync(path, 0o600);

    const { code, stderr } = forge(['whoami'], { HOME });
    assert.equal(code, 1, stderr);
    assert.match(stderr, /could not reach a Retro Forge at http:\/\/127\.0\.0\.1:9/);
});

/* --------------------------------------------------------- it reads its config */

test('a world-readable config is refused by the real binary too', (t) => {
    if (process.platform === 'win32') {
        t.skip('no mode bits on this platform');
        return;
    }
    const HOME = home();
    mkdirSync(join(HOME, '.forge'), { recursive: true });
    const path = join(HOME, '.forge', 'config.json');
    writeFileSync(path, '{"version":1,"default":null,"servers":{}}');
    chmodSync(path, 0o644);

    const { code, stderr } = forge(['whoami'], { HOME });
    assert.equal(code, 1);
    assert.match(stderr, /readable by other users/);
    assert.match(stderr, /chmod 600/);
});

test('$FORGE_SERVER is honoured, and --server beats it', () => {
    /* Proven by which URL the refusal names, which is the only observable
     * difference without a server to talk to. */
    const fromEnv = forge(['whoami'], { env: { FORGE_SERVER: 'http://127.0.0.1:9' } });
    assert.match(fromEnv.stderr, /not connected to http:\/\/127\.0\.0\.1:9/);

    const fromFlag = forge(['whoami', '--server', 'http://127.0.0.1:8'], {
        env: { FORGE_SERVER: 'http://127.0.0.1:9' },
    });
    assert.match(fromFlag.stderr, /not connected to http:\/\/127\.0\.0\.1:8/);
});

test('with nothing configured at all it falls back to the local default', () => {
    const { stderr } = forge(['whoami']);
    assert.match(stderr, /not connected to http:\/\/127\.0\.0\.1:3000/,
        'so that trying this out needs no arguments');
});

/* ------------------------------------------------------------- the help text */

test('--help after a subcommand explains instead of doing anything', () => {
    /* `forge new "..." --help` must not spend money finding out what --help
     * does. */
    const { code, stdout } = forge(['new', 'a game', '--help']);
    assert.equal(code, 0);
    assert.match(stdout, /forge -- Retro Forge/);
});

test('EVERY subcommand is dispatched -- none is listed and unwired', () => {
    /*
     * The braces to args.test.js's belt. That test asserts each name appears
     * in --help; this one runs each one and asserts the runner has an arm for
     * it. Driven off SUBCOMMANDS, so adding a name to the list without
     * wiring it fails HERE -- which is the whole reason that list is what
     * works today rather than what is planned.
     *
     * Commands that need a token stop at exit 2, and `logout` succeeds
     * against nothing because "you were not connected" is not an error. Both
     * are dispatch working; the message below is what dispatch failing looks
     * like.
     */
    for (const name of SUBCOMMANDS) {
        const args = name === 'login'
            /* login would otherwise poll a dead port for ten minutes. */
            ? ['login', '--server', 'http://127.0.0.1:9']
            : [name, '--server', 'http://127.0.0.1:9'];
        const { code, stderr } = forge(args);
        assert.equal(stderr.includes('listed but not wired up'), false,
            `forge ${name}: ${stderr}`);
        assert.ok([0, 1, 2].includes(code),
            `forge ${name} exited ${code}: ${stderr}`);
    }
});
