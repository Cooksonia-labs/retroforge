/*
 * Booting the server, and the two things about it that are easy to get
 * wrong and invisible once they are:
 *
 *   - IMPORTING THIS FILE MUST NOT START A SERVER. forge/cli.js runs main()
 *     at module scope, and forge/list.js only exists as a separate module
 *     because of it -- "a test that imported it to check the table would
 *     execute the CLI". This test file is itself the proof: it imports
 *     server/index.js at the top and no port gets bound.
 *
 *   - CLOSING MUST ACTUALLY LET GO. A server that keeps an idle keep-alive
 *     socket open never finishes closing, and the symptom is a test run or
 *     a Ctrl-C that hangs for no visible reason.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

import { loadExpress } from '../../server/app.js';
import { StartupError, readAuth, readGitHub, start } from '../../server/index.js';
import { repoTask } from '../../forge/repo-task.js';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

let expressAvailable = true;
try {
    await loadExpress();
} catch {
    expressAvailable = false;
}

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-index-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(join(dir, 'games'), { recursive: true });
    mkdirSync(join(dir, 'dist'), { recursive: true });
    mkdirSync(join(dir, 'public'), { recursive: true });
    mkdirSync(join(dir, 'server'), { recursive: true });
    /*
     * The REAL limits file, copied rather than faked, for the reason
     * surprise.test.js copies the real mutations.json: start() reads it from
     * the repoRoot it was given, and a two-field fixture would mean these
     * tests never exercise the numbers that actually ship. It also means a
     * limits.json edited into an invalid state fails HERE, in a fast suite,
     * rather than at somebody's `npm start`.
     */
    copyFileSync(join(REPO_ROOT, 'server', 'limits.json'), join(dir, 'server', 'limits.json'));
    return dir;
}

test('importing server/index.js does not bind anything', () => {
    /*
     * Not a tautology: if the module had called main() on import, this file
     * would have started a real server on PORT before the first test ran,
     * and every later test would be racing it. The assertion is that we got
     * here at all with the import at the top of the file.
     */
    assert.equal(typeof start, 'function');
});

test('PORT that is not a port is refused by name', async () => {
    /*
     * Through the documented entry point rather than by reaching into the
     * parser: start() reads process.env.PORT as a parameter default, and
     * the point is that a typo there says so instead of silently binding
     * something else. Needs no express -- it fails before the app is built.
     */
    const previous = process.env.PORT;
    try {
        for (const bad of ['http', '-1', '70000', '3000.5', 'eighty']) {
            process.env.PORT = bad;
            await assert.rejects(
                () => start({ repoRoot: scratch() }),
                (error) => error instanceof StartupError
                    && /PORT must be a number/.test(error.message),
                `PORT=${bad} should have been refused`,
            );
        }
    } finally {
        if (previous === undefined) {
            delete process.env.PORT;
        } else {
            process.env.PORT = previous;
        }
    }
});

test('start listens, serves, and closes cleanly', { skip: !expressAvailable }, async () => {
    const repoRoot = scratch();
    const { port, close } = await start({ repoRoot, port: 0, host: '127.0.0.1' });

    assert.ok(port > 0, 'port 0 should have been resolved to a real one');

    const response = await fetch(`http://127.0.0.1:${port}/api/games`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { games: [] });

    /* If this never resolves, close() is holding a socket open. The test
     * runner would hang rather than fail, so the race is made explicit. */
    const closed = await Promise.race([
        close().then(() => 'closed'),
        new Promise((resolve) => setTimeout(() => resolve('hung'), 4000)),
    ]);
    assert.equal(closed, 'closed');

    await assert.rejects(() => fetch(`http://127.0.0.1:${port}/api/games`));
});

test('a port already in use is explained rather than thrown as a stack', { skip: !expressAvailable }, async () => {
    const repoRoot = scratch();
    const first = await start({ repoRoot, port: 0, host: '127.0.0.1' });

    await assert.rejects(
        () => start({ repoRoot, port: first.port, host: '127.0.0.1' }),
        (error) => error instanceof StartupError
            && /already in use/.test(error.message)
            && new RegExp(String(first.port)).test(error.message),
    );

    await first.close();
});

/* ------------------------------------------------- the repository-task seam */

/*
 * NOT express-gated, on purpose. CI deliberately has no `npm install`, so a
 * `{ skip: !expressAvailable }` test never runs there -- which is exactly how
 * a wiring defect would reach main. These need no express: readGitHub only
 * reads env and builds a config object, and createTokenStore is lazy.
 */

const TOKEN_KEY = 'a'.repeat(64);

/** The minimum readGitHub needs to decide a connection is possible. */
function githubEnv(extra = {}) {
    return {
        RETROFORGE_TOKEN_KEY: TOKEN_KEY,
        GITHUB_CLIENT_ID: 'id',
        GITHUB_CLIENT_SECRET: 'secret',
        ...extra,
    };
}

test('readGitHub wires the REAL repoTask into the server', () => {
    /*
     * THE ONE LINE THAT JOINS POST /api/github/task TO THE PIPELINE, and
     * nothing asserted it. Every other `runTask` in this suite is an injected
     * fake -- which is the right way to test the route's behaviour and no way
     * at all to test that production passes the real function. Rename or drop
     * this key and every test stays green while the route answers
     * `501 This server was built without the repository task runner.`
     *
     * An identity check rather than a typeof: `runTask: async () => {}` would
     * satisfy "is a function" and do nothing. This is the
     * accepted-but-never-forwarded failure, and the only cure is asserting
     * through the public path that the value is the real one.
     */
    const repoRoot = mkdtempSync(join(tmpdir(), 'retroforge-seam-'));
    test.after(() => rmSync(repoRoot, { recursive: true, force: true }));

    const github = readGitHub({
        env: githubEnv(),
        repoRoot,
        auth: { sessions: { issue: () => '', read: () => null } },
    });

    assert.equal(github.runTask, repoTask,
        'readGitHub must pass forge/repo-task.js\'s repoTask, not a stand-in');
    assert.ok(github.tokens, 'a configured key must produce a token store');
    assert.equal(github.workspaceRoot, join(repoRoot, 'workspace'));
});

test('readGitHub offers no task runner when it is not configured', () => {
    /*
     * The negative half, so the assertion above cannot pass by readGitHub
     * returning a populated object unconditionally. Both refusals are real
     * states a deployment sits in: no accounts at all, and accounts without
     * a token key.
     */
    const repoRoot = mkdtempSync(join(tmpdir(), 'retroforge-seam-off-'));
    test.after(() => rmSync(repoRoot, { recursive: true, force: true }));

    const noSessions = readGitHub({ env: githubEnv(), repoRoot, auth: {} });
    assert.equal(noSessions.runTask, undefined);

    const noKey = readGitHub({
        env: { GITHUB_CLIENT_ID: 'id', GITHUB_CLIENT_SECRET: 'secret' },
        repoRoot,
        auth: { sessions: { issue: () => '', read: () => null } },
    });
    assert.equal(noKey.runTask, undefined);
    assert.equal(noKey.tokens, undefined);
});

test('forge/cli.js hands the real repoTask to importProject', () => {
    /*
     * The import side of the same seam, and a STRUCTURAL check rather than a
     * behavioural one -- which is weaker, and worth saying so rather than
     * dressing up.
     *
     * forge/cli.js runs main() at module scope (this file's own header is
     * about that), so importing it to call importCommand would execute the
     * CLI against the test runner's argv. And no gate reaches the wiring
     * either: smoke's two import stages both pass --no-plan or import by
     * path, and the PLAN.md proposal is the only thing that calls runTask.
     * So the choice is a source assertion or nothing, and nothing is how the
     * genesis marker went a whole prompt matching no files.
     */
    const cli = readFileSync(join(REPO_ROOT, 'forge', 'cli.js'), 'utf8');
    assert.match(cli, /from '\.\/repo-task\.js'/,
        'cli.js must import repoTask to be able to forward it');
    assert.match(cli, /deps:\s*\{\s*runTask:\s*repoTask\s*\}/,
        'cli.js must forward the real repoTask into importProject');
});
