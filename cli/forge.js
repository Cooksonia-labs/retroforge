#!/usr/bin/env node
/*
 * forge.js -- the installable `forge` command.
 *
 * Prompt 36. forge/cli.js's own comment pointed here: "These are
 * `node forge/cli.js <sub>` and not a real `forge` command because there is
 * no bin yet; Prompt 36 is the installable CLI." This is that, and the two
 * are different programs with different jobs:
 *
 *   forge/cli.js   runs the pipeline LOCALLY, inside the checkout. It needs
 *                  the repo, Docker, nine toolchain images and a Claude
 *                  login. Invoked by path, never installed -- `package.json`
 *                  deliberately gives it no bin entry, because two programs
 *                  called `forge` on one PATH is an ambiguity nobody can see.
 *
 *   cli/forge.js   talks to a SERVER over HTTP. It needs Node and nothing
 *                  else, which is the whole point of the prompt: "Local code
 *                  never needs the Docker setup."
 *
 * EVERY MODULE UNDER cli/ IMPORTS NODE BUILTINS AND ITS OWN SIBLINGS ONLY.
 *
 * Three reasons that agree. This directory is published as an npm package, so
 * reaching into server/ or forge/ would ship a client that secretly depends
 * on the repository it was built in. CI runs `make test` with no
 * `npm install`, so a dependency here would make this CLI's own tests the
 * ones that skip -- on exactly the bare-Node machine the done-when
 * describes. And `fetch`, `node:fs`, `node:crypto`, `node:zlib` and
 * `node:child_process` cover all of it, which is why forge/ has no
 * argument-parser or colour dependency either.
 *
 * test/cli/imports.test.js enforces it by reading every import in this
 * directory. The visible cost is that cli/config.js carries its own copy of
 * server/secret-file.js's atomic write, and cli/args.js its own copy of three
 * server-side lists; both say so where they are.
 *
 * main() RUNS ONLY WHEN THIS FILE IS THE ENTRY POINT, which is the other half
 * of the split from forge/cli.js. That file calls main() at module scope, so
 * `test/forge/cli-args.test.js` cannot import its parser and has to regex
 * SUBCOMMANDS out of the source text -- and `forge/list.js` exists purely
 * because "a test that imported it to check the table would execute the CLI".
 * Here every command is an importable function and this file is a runner.
 */

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { requireClient } from './api.js';
import { DEFAULT_SERVER, SCOPES, USAGE, parseArgs } from './args.js';
import {
    CliError,
    EXIT_FAILED,
    EXIT_OK,
    formatError,
} from './errors.js';
import {
    configPath,
    entryFor,
    readConfig,
    resolveServer,
} from './config.js';
import { login, logout, whoami } from './login.js';
import {
    listGames,
    manageTokens,
    openGame,
    publishGame,
    requireSlug,
} from './games.js';
import { pullSource } from './source.js';
import { buildHere, buildRepo } from './build.js';
import { DEFAULT_OUT, newGame } from './new.js';
import { installGame } from './install.js';
import { burnGame } from './burn.js';
import { newGameLocal } from './local.js';

/*
 * A literal, PINNED to package.json by test/cli/forge.test.js rather than
 * read from it.
 *
 * Reading it would mean `createRequire(import.meta.url)('../package.json')`,
 * which breaks the import rule above by reaching outside cli/ -- and a
 * published package's own package.json is not reliably resolvable from a
 * module inside it anyway (a global install, an `exports` map, a bundler).
 * So it is written twice and a test fails when the two disagree.
 *
 * 0.0.0 because that is what package.json says and nothing has been
 * published. A CLI that claimed 1.0.0 to look finished would be the one piece
 * of this prompt that lied.
 */
export const VERSION = '0.0.0';

/**
 * Runs one command.
 *
 * Returns an exit code and throws CliError for anything it refuses, so the
 * whole program has one place that prints and one place that exits.
 *
 * @param {string[]} argv argv without node and the script path
 * @param {object} deps injected for the tests: stdout, fetch, the clock
 */
export async function run(argv, {
    out = (line) => process.stdout.write(`${line}\n`),
    fetchImpl = globalThis.fetch,
    wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }),
    now = () => new Date(),
    env = process.env,
    path = configPath(),
} = {}) {
    const { command, positional, options } = parseArgs(argv);

    if (command === 'help') {
        out(USAGE);
        return EXIT_OK;
    }
    if (command === 'version') {
        out(VERSION);
        return EXIT_OK;
    }

    /* Read before the server is resolved, because the config is where the
     * remembered default lives. */
    const config = readConfig({ path });
    const server = resolveServer({
        flag: options.server, env, config, fallback: DEFAULT_SERVER,
    });

    /* `login` is the one command that works without a token -- getting one is
     * what it does. */
    if (command === 'login') {
        await login({
            server,
            config,
            configPath: path,
            scopes: options.scope ?? [...SCOPES],
            out,
            fetchImpl,
            wait,
            now,
            json: options.json,
        });
        return EXIT_OK;
    }
    if (command === 'logout') {
        await logout({
            server, config, configPath: path, out, fetchImpl, json: options.json,
        });
        return EXIT_OK;
    }

    const client = requireClient({
        server, entry: entryFor(config, server), fetchImpl,
    });

    switch (command) {
        case 'whoami':
            await whoami({ server, client, out, json: options.json });
            return EXIT_OK;

        case 'new':
            /*
             * TWO FLOWS, ONE SUBCOMMAND. `--local` runs the agent on this
             * machine and only the build on the server, so it is a different
             * sequence of requests -- but it is the same thing a person is
             * asking for, and `forge new-local` would be a second name for
             * one idea.
             */
            if (options.local) {
                await newGameLocal({
                    client,
                    prompt: positional.join(' '),
                    target: options.target,
                    tool: options.localAgent,
                    out,
                    outDir: options.out ?? DEFAULT_OUT,
                    download: options.download,
                    json: options.json,
                });
                return EXIT_OK;
            }
            await newGame({
                client,
                /*
                 * Joined rather than requiring one argument, so an unquoted
                 * prompt still works: `forge new a game about sharks` is what
                 * somebody types the first time, and refusing it over a
                 * missing pair of quotes would be pedantry with a 25-minute
                 * round trip behind it.
                 */
                prompt: positional.join(' '),
                /* The LIST, and the primary beside it -- see the --target
                 * case in args.js for why both go on the wire. `build` below
                 * keeps a single target on purpose: it compiles code that
                 * already exists, and a repository is one toolchain. */
                targets: options.targets,
                target: options.target,
                visibility: options.visibility,
                out,
                outDir: options.out ?? DEFAULT_OUT,
                download: options.download,
                json: options.json,
            });
            return EXIT_OK;

        case 'build':
            /*
             * Two legs, one command. `--from-repo owner/name` builds the
             * repository connected on the website; without it the folder you
             * are standing in is uploaded. The prompt offers these as
             * alternatives and they share everything after the first request.
             */
            if (options.fromRepo) {
                await buildRepo({
                    client,
                    repo: positional[0],
                    target: options.target,
                    out,
                    outDir: options.out ?? DEFAULT_OUT,
                    download: options.download,
                    json: options.json,
                });
                return EXIT_OK;
            }
            await buildHere({
                client,
                /* A directory may be given; the point of the command is that
                 * the default is the one you are standing in. */
                dir: positional[0] ?? '.',
                target: options.target,
                out,
                outDir: options.out ?? DEFAULT_OUT,
                download: options.download,
                json: options.json,
            });
            return EXIT_OK;

        case 'list':
            await listGames({ client, out, json: options.json, mine: options.mine });
            return EXIT_OK;

        case 'open':
            /*
             * PROMPT 47 CHANGED WHAT THIS DOES: it pulls the source now, and
             * `--browser` asks for the page, which is what it used to do.
             * The prompt says `forge open <slug>` should leave "a local
             * folder ready for any editor"; the old behaviour is kept rather
             * than deleted because opening the page is still the right thing
             * sometimes and somebody may have it in a script.
             */
            if (options.browser) {
                await openGame({ client, slug: positional[0], out, json: options.json });
                return EXIT_OK;
            }
            await pullSource({
                client,
                slug: requireSlug(positional[0], 'open'),
                dir: positional[1] ?? null,
                out,
                json: options.json,
            });
            return EXIT_OK;

        case 'publish':
            await publishGame({ client, slug: positional[0], out, json: options.json });
            return EXIT_OK;

        case 'tokens':
            await manageTokens({
                client, revoke: options.revoke, out, json: options.json,
            });
            return EXIT_OK;

        case 'burn':
            /*
             * The disc path. `--media` is the optical DEVICE here rather than
             * a mount point, which is why burn.js calls it `device` -- one
             * flag, two meanings, and the usage text says which is which.
             */
            await burnGame({
                client,
                slug: positional[0],
                device: options.media,
                yes: options.yes,
                outDir: options.out ?? DEFAULT_OUT,
                out,
                json: options.json,
            });
            return EXIT_OK;

        case 'install':
            /*
             * The only arm that writes outside this process's own output
             * directory, so it is handed the real platform and environment
             * rather than defaults -- cli/media.js needs both to tell a card
             * from a hard disk, and `install.js` asks before it writes.
             */
            await installGame({
                client,
                slug: positional[0],
                media: options.media,
                yes: options.yes,
                outDir: options.out ?? DEFAULT_OUT,
                out,
                json: options.json,
            });
            return EXIT_OK;

        default:
            /*
             * Reachable only for a name in SUBCOMMANDS with no arm here,
             * which is a bug in this file rather than in what somebody typed
             * -- so it says that, instead of printing the usage as though
             * they had got it wrong. test/cli/args.test.js asserts every
             * subcommand is dispatched, so this is a belt and not the braces.
             */
            throw new CliError(
                `\`forge ${command}\` is listed but not wired up. That is a bug `
                + 'in this CLI, not in what you typed.',
            );
    }
}

/**
 * Is this module the program, rather than something a test imported?
 *
 * realpath on both sides because an npm install puts a SYMLINK in
 * node_modules/.bin and that is what lands in argv[1]; comparing the raw
 * paths would make an installed `forge` think it had been imported and do
 * nothing at all.
 */
function invokedDirectly() {
    const entry = process.argv[1];
    if (!entry) {
        return false;
    }
    try {
        return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
    } catch {
        return false;
    }
}

if (invokedDirectly()) {
    try {
        process.exitCode = await run(process.argv.slice(2));
    } catch (error) {
        if (error instanceof CliError) {
            process.stderr.write(formatError(error));
            process.exitCode = error.exitCode;
        } else {
            /*
             * Not a CliError, so it is a bug here rather than an answer.
             * Re-thrown with its stack: swallowing it into a tidy one-liner
             * is how a defect in this program comes to look like a server
             * refusing something.
             */
            throw error;
        }
    }
    if (process.exitCode === undefined) {
        process.exitCode = EXIT_FAILED;
    }
}
