/*
 * THE DONE-WHEN, AS A TEST.
 *
 * Prompt 36: "on a machine with ONLY Node installed, login -> new -> a zip
 * lands in ./dist/, and a revoked token cleanly fails with a named error."
 *
 * A real server on an ephemeral loopback port, the real `cli/forge.js` run as
 * a child process, a real `~/.forge/config.json` in a temp HOME, and a real
 * zip arriving on disk. Nothing is stubbed between the CLI and the server --
 * no injected fetch, no injected config path. The only stub is the thing that
 * would need Docker and twenty minutes: the forge child itself.
 *
 * WHAT "ONLY NODE" MEANS, PRECISELY, because the claim is easy to overstate.
 * The USER's machine needs only Node -- that is the whole point of "local code
 * never needs the Docker setup", and it is what this file proves: the CLI
 * imports builtins only, and every assertion below is about the CLI's side.
 * The SERVER still needs Docker to compile anything, which is why the forge is
 * stubbed here and the real one is run by hand with SMOKE_FORGE=real.
 *
 * This test needs express, so it SKIPS on a bare-Node CI run like every other
 * express-dependent file -- which is a little ironic for the test of a
 * bare-Node promise. The irony is unavoidable and the gap is covered: the
 * CLI's own 100-odd tests all run unskipped, and this one runs wherever the
 * server does.
 *
 * MODE 2 ON PURPOSE -- no GitHub provider, the single-operator server a clean
 * checkout is. That is the mode where a revoked token could have been silently
 * accepted as the operator, so it is the mode the done-when is proven in.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { createApp, loadExpress } from '../../server/app.js';
import { createPatStore } from '../../server/pat.js';
import { createQueue } from '../../server/queue.js';

let expressAvailable = true;
try {
    await loadExpress();
} catch {
    expressAvailable = false;
}

const BIN = fileURLToPath(new URL('../../cli/forge.js', import.meta.url));

/* The bytes a stub forge writes as its package. Not a real zip -- what is
 * being proven is that the CLI pulled the server's artefact down intact, and
 * a recognisable string makes a mismatch obvious. */
const ZIP_BYTES = 'PK not really a zip, but it is MY not-really-a-zip';

function scratch(prefix) {
    const dir = mkdtempSync(join(tmpdir(), `retroforge-${prefix}-`));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

/**
 * A server a CLI can talk to, with the forge stubbed.
 *
 * The stub writes what a real forge writes -- a log, a game.json with
 * status ok, and a package in dist/ -- because the queue decides a forge's
 * outcome by READING game.json ("the exit code is not the answer"), and the
 * download URL comes from the server deriving it off that record. A stub that
 * only exited 0 would make the server report `interrupted` and prove nothing.
 */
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
        /* Poll fast, so a stubbed forge's log reaches the CLI promptly rather
         * than at the default quarter-second cadence. */
        streamOptions: { pollMs: 10 },
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));

    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    return {
        repoRoot,
        base,
        tokens,
        /** Approves a device code the way the browser page does. */
        approve: (userCode) => fetch(`${base}/api/device/approve`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ user_code: userCode }),
        }),
    };
}

/** A HOME with nothing in it, so no developer's real config is ever touched. */
const freshHome = () => scratch('e2e-home');

/*
 * EVERY `forge` CALL HERE IS ASYNCHRONOUS, AND spawnSync IS A DEADLOCK.
 *
 * The server under test runs IN THIS PROCESS. `spawnSync` blocks the event
 * loop until the child exits -- so the child's very first request has nobody
 * to answer it, and the two sit there until something times out. The first
 * version of this file used spawnSync for everything except `login` and every
 * test failed after exactly sixty seconds with a null exit code, which reads
 * like a hung CLI and is really a hung test.
 *
 * Worth stating rather than just fixing: it is the same shape as the
 * spawnSync trap this repo already knows about, where a synchronous child
 * blinds a parent that was supposed to be watching it. A CLI test with its
 * server out of process would never see this; one with the server inside it
 * cannot use spawnSync at all.
 */

/**
 * Runs the real binary and resolves when it exits.
 *
 * Returns the handle immediately so a caller can interact with the child
 * while it runs -- which `login` needs, because it polls until somebody
 * approves and the approval has to happen meanwhile.
 */
function forgeAsync(args, { HOME, cwd, server }) {
    const child = spawn(process.execPath, [BIN, ...args], {
        cwd,
        env: { ...process.env, HOME, FORGE_SERVER: server },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });

    const exited = new Promise((resolve) => {
        child.once('exit', (code) => resolve({
            code, stdout, stderr, both: stdout + stderr,
        }));
    });

    return {
        child,
        exited,
        /** Waits for a pattern to appear on stdout. */
        async waitFor(pattern, { tries = 400 } = {}) {
            for (let n = 0; n < tries; n += 1) {
                const found = pattern.exec(stdout);
                if (found) {
                    return found;
                }
                await new Promise((resolve) => { setTimeout(resolve, 25); });
            }
            throw new Error(
                `never printed ${pattern}:\n${stdout}\n--- stderr ---\n${stderr}`,
            );
        },
    };
}

/** Runs the real binary to completion. */
const forge = (args, where) => forgeAsync(args, where).exited;

/* ========================================================================= */

test('DONE-WHEN: login -> new -> a zip in ./dist -> a revoked token fails by name',
    { skip: !expressAvailable }, async () => {
        const http = await serve();
        const HOME = freshHome();
        const cwd = scratch('e2e-cwd');
        const configPath = join(HOME, '.forge', 'config.json');

        /* ---------------------------------------------------------- login */

        assert.equal(existsSync(configPath), false,
            'the machine starts with no credential at all');

        const login = forgeAsync(['login'], { HOME, cwd, server: http.base });

        /* It prints a code and a URL -- the two things a person needs. */
        const [, userCode] = await login.waitFor(/Your code: +([2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4})/);
        await login.waitFor(new RegExp(`Open: +${http.base}/device\\?code=`));

        /* The browser half, which is the only part a terminal cannot do. */
        const approved = await http.approve(userCode);
        assert.equal(approved.status, 200, await approved.text());

        const loginResult = await login.exited;
        assert.equal(loginResult.code, 0, loginResult.both);
        assert.match(loginResult.stdout, /Connected to .* as local:operator/);

        /* The credential is on disk, owner-only. */
        assert.ok(existsSync(configPath), 'no config was written');
        if (process.platform !== 'win32') {
            assert.equal(statSync(configPath).mode & 0o777, 0o600,
                'the prompt asks for 0600 and means it');
            assert.equal(statSync(dirname(configPath)).mode & 0o777, 0o700);
        }
        const stored = JSON.parse(readFileSync(configPath, 'utf8'));
        const token = stored.servers[http.base].token;
        assert.match(token, /^rf_pat_[A-Za-z0-9_-]{43}$/);
        assert.equal(stored.servers[http.base].owner, 'local:operator');

        /* --------------------------------------------------------- whoami */

        const me = await forge(['whoami'], { HOME, cwd, server: http.base });
        assert.equal(me.code, 0, me.both);
        assert.match(me.stdout, /local:operator at /);
        assert.match(me.stdout, /credential: token/);

        /* ------------------------------------------------------------ new */

        const made = await forge(['new', 'a game about sharks'], { HOME, cwd, server: http.base });
        assert.equal(made.code, 0, made.both);

        /* The log reached the terminal, raw, through SSE. */
        assert.match(made.stdout, /cc main\.c/);
        assert.match(made.stdout, /elf2dol game\.elf/);

        /*
         * AND THE ZIP LANDED IN ./dist -- the literal done-when. Checked as
         * bytes on disk in the CLI's working directory, not as a line of
         * output claiming it happened.
         */
        const dist = join(cwd, 'dist');
        assert.deepEqual(readdirSync(dist), ['a-game-about-sharks-sd.zip']);
        assert.equal(
            readFileSync(join(dist, 'a-game-about-sharks-sd.zip'), 'utf8'),
            ZIP_BYTES,
            'the package arrived intact',
        );

        /* ----------------------------------------------------------- list */

        const listed = await forge(['list'], { HOME, cwd, server: http.base });
        assert.equal(listed.code, 0, listed.both);
        assert.match(listed.stdout, /a-game-about-sharks/);

        /* --------------------------------------------------------- logout */

        const out = await forge(['logout'], { HOME, cwd, server: http.base });
        assert.equal(out.code, 0, out.both);
        assert.match(out.stdout, /no longer connected/);
        assert.equal(
            JSON.parse(readFileSync(configPath, 'utf8')).servers[http.base],
            undefined,
            'the token is gone locally too',
        );

        /*
         * ------------------------------------------- THE REVOKED TOKEN
         *
         * The server-side half, proven by putting the revoked token back and
         * using it -- not by the absence of a config, which would only show
         * that `forge logout` deleted a file.
         */
        assert.equal(http.tokens.verify(token).ok, false, 'revoked on the server');

        mkdirSync(dirname(configPath), { recursive: true, mode: 0o700 });
        writeFileSync(configPath, `${JSON.stringify({
            version: 1,
            default: http.base,
            servers: {
                [http.base]: {
                    token,
                    owner: 'local:operator',
                    scopes: ['forge', 'build', 'publish'],
                    createdAt: new Date().toISOString(),
                },
            },
        }, null, 2)}\n`, { mode: 0o600 });

        const after = await forge(['new', 'another game'], { HOME, cwd, server: http.base });

        /* CLEANLY: a named error, one line, no stack, and an exit code a
         * script can branch on. */
        assert.equal(after.code, 2, after.both);
        assert.match(after.stderr, /token_revoked/);
        assert.match(after.stderr, /revoked/);
        assert.match(after.stderr, /forge login/);
        assert.equal(after.stderr.includes('    at '), false,
            `a stack trace is not a clean failure:\n${after.stderr}`);
        assert.equal(after.stderr.trim().split('\n').length, 1, after.stderr);

        /*
         * AND IT WAS NOT SILENTLY ACCEPTED AS THE OPERATOR, which is the
         * failure this whole design exists to prevent and which only shows up
         * in mode 2. Nothing new was forged.
         */
        assert.equal(after.stdout, '');
        assert.deepEqual(readdirSync(dist), ['a-game-about-sharks-sd.zip'],
            'a revoked token must not have been able to forge anything');

        /*
         * THE NEGATIVE CONTROL. With no Authorization header at all this
         * server still answers as its one user -- so the refusal above is
         * about the token, not about everything having broken.
         */
        const anon = await (await fetch(`${http.base}/api/me`)).json();
        assert.equal(anon.user, 'local:operator');
        assert.equal(anon.via, 'local');
    });

test('a second login works after a logout, so the flow is repeatable',
    { skip: !expressAvailable }, async () => {
        /* `forge login` after `forge logout` is the commonest thing anybody
         * will do with this, and a device flow that only worked once -- a
         * stale pending record, a config the writer refused to overwrite --
         * would pass every test above. */
        const http = await serve();
        const HOME = freshHome();
        const cwd = scratch('e2e-cwd2');

        for (let round = 0; round < 2; round += 1) {
            const login = forgeAsync(['login'], { HOME, cwd, server: http.base });
            const [, code] = await login.waitFor(/Your code: +(\S+)/);
            assert.equal((await http.approve(code)).status, 200);
            const result = await login.exited;
            assert.equal(result.code, 0, `round ${round}: ${result.both}`);

            const me = await forge(['whoami'], { HOME, cwd, server: http.base });
            assert.equal(me.code, 0, `round ${round}: ${me.both}`);

            const out = await forge(['logout'], { HOME, cwd, server: http.base });
            assert.equal(out.code, 0, `round ${round}: ${out.both}`);
        }
    });

test('a scoped login is honoured end to end: no publish scope, no publishing',
    { skip: !expressAvailable }, async () => {
        /*
         * The scope system's whole point, through the real binary: a token
         * granted only `forge` can make games and cannot show them to
         * strangers. Asserted with its CONTROL -- the same terminal forging
         * fine -- so it is not green because everything is refused.
         */
        const http = await serve();
        const HOME = freshHome();
        const cwd = scratch('e2e-cwd3');

        const login = forgeAsync(['login', '--scope', 'forge'], {
            HOME, cwd, server: http.base,
        });
        const [, code] = await login.waitFor(/Your code: +(\S+)/);
        assert.equal((await http.approve(code)).status, 200);
        assert.equal((await login.exited).code, 0);

        /* The control: forging works. */
        const made = await forge(['new', 'a scoped game'], { HOME, cwd, server: http.base });
        assert.equal(made.code, 0, made.both);
        assert.ok(existsSync(join(cwd, 'dist', 'a-scoped-game-sd.zip')));

        /* And publishing does not. */
        const published = await forge(['publish', 'a-scoped-game'], {
            HOME, cwd, server: http.base,
        });
        assert.notEqual(published.code, 0);
        assert.match(published.stderr, /scope_required/);
        assert.match(published.stderr, /"publish"/);
    });
