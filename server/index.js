#!/usr/bin/env node
/*
 * index.js -- the one socket, and the only file that opens it.
 *
 *     node server/index.js          (or: npm start)
 *
 * Everything else in server/ is a function that takes its dependencies, so
 * this is the only place that reads the environment, binds a port, or
 * installs a signal handler.
 *
 * IT DOES NOT RUN ON IMPORT. forge/cli.js calls main() at module scope, and
 * forge/list.js exists as a separate module purely because of it: "a test
 * that imported it to check the table would execute the CLI". Same trap, so
 * start() is exported and only called when this file IS the entry point.
 *
 * Environment:
 *     PORT             default 3000
 *     HOST             default 127.0.0.1 -- loopback, because this serves an
 *                      endpoint that spawns a process that spends money, and
 *                      binding 0.0.0.0 should be a decision somebody makes
 *                      out loud rather than a default they inherit
 *     FORGE_HEADLESS   1 to drive the agent with `claude -p` (see queue.js)
 *
 * Everything forge itself reads -- FORGE_MODEL, FORGE_MAX_USD,
 * FORGE_CLAUDE_CMD, ANTHROPIC_API_KEY, RETROFORGE_IMAGE -- is inherited by
 * the child untouched, so the server adds no configuration of its own on
 * top of the CLI's.
 */

import { fileURLToPath, pathToFileURL } from 'node:url';

import { createApp } from './app.js';
import { createQueue } from './queue.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const DEFAULT_PORT = 3000;
const DEFAULT_HOST = '127.0.0.1';
/* Long enough for a build to notice SIGTERM, short enough that Ctrl-C feels
 * like Ctrl-C. */
const SHUTDOWN_GRACE_MS = 2000;

export class StartupError extends Error {}

function readPort(raw) {
    if (raw === undefined || raw === '') {
        return DEFAULT_PORT;
    }
    const port = Number(raw);
    /* A typo in PORT should say so, not silently bind a random port -- 0 is
     * a real request for one, and is how the tests bind. */
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
        throw new StartupError(`PORT must be a number from 0 to 65535, not ${JSON.stringify(raw)}`);
    }
    return port;
}

/**
 * Builds the queue and the app and starts listening.
 *
 * @returns {Promise<{server: object, queue: object, port: number, close: Function}>}
 */
export async function start({
    repoRoot = REPO_ROOT,
    port = readPort(process.env.PORT),
    host = process.env.HOST || DEFAULT_HOST,
    log = (line) => process.stdout.write(`${line}\n`),
} = {}) {
    const queue = createQueue({ repoRoot });
    const app = await createApp({ repoRoot, queue });
    const server = app.listen(port, host);

    await new Promise((resolve, reject) => {
        server.once('listening', resolve);
        server.once('error', (cause) => reject(
            cause.code === 'EADDRINUSE'
                ? new StartupError(
                    `port ${port} is already in use -- stop whatever is on it, `
                    + 'or start this with a different PORT',
                )
                : cause,
        ));
    });

    const actual = server.address().port;

    /*
     * Stop listening, then kill the build. In that order: a new request
     * arriving between the two would be accepted by a server that is about
     * to go away.
     *
     * The child is killed rather than detached. The requirement is that
     * killing the server must not CORRUPT a game folder, and game.json being
     * written last and atomically already guarantees that -- a killed run
     * leaves a folder with a log and no record, which games.js reports as
     * `interrupted`. An orphaned build would keep writing into a directory
     * nothing was tracking.
     */
    function close() {
        return new Promise((resolve) => {
            server.close(() => {
                queue.stop({ grace: SHUTDOWN_GRACE_MS, onExit: resolve });
            });
            /* Idle keep-alive sockets would otherwise hold close() open. */
            server.closeIdleConnections?.();
        });
    }

    return { server, queue, port: actual, close };
}

async function main() {
    let started;
    try {
        started = await start();
    } catch (cause) {
        if (cause instanceof StartupError) {
            process.stderr.write(`server: ${cause.message}\n`);
            process.exitCode = 1;
            return;
        }
        throw cause;
    }

    const { port, queue, close } = started;
    process.stdout.write(`server: listening on http://${process.env.HOST || DEFAULT_HOST}:${port}\n`);
    process.stdout.write('server: POST /api/forge {"prompt":"..."} to forge a game\n');

    let stopping = false;
    for (const signal of ['SIGINT', 'SIGTERM']) {
        process.on(signal, () => {
            if (stopping) {
                /* A second Ctrl-C means they want out now. */
                process.exit(130);
            }
            stopping = true;
            const running = queue.running;
            process.stdout.write(running
                ? `\nserver: stopping -- "${running.slug}" will be left unfinished, `
                    + 'with its log and no game.json\n'
                : '\nserver: stopping\n');
            close().then(() => process.exit(0));
        });
    }
}

/* Only when invoked directly, never on import. */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    await main();
}
