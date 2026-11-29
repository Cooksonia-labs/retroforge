#!/usr/bin/env node
/*
 * forge-mcp.js -- the bin. An MCP server that puts Retro Forge in front of
 * Claude Code, or any other MCP client.
 *
 * THE LOOP THIS EXISTS FOR. Somebody in Claude Code says "make my roguelike
 * idea run on a real Wii". Claude Code is good at planning and writing a
 * game locally and has no cross-compiler; Retro Forge has nine of them and
 * is not where the person is sitting. These six tools are the seam:
 * forge_game starts a run, get_build_log watches it, download_package
 * brings the artifact back, publish_to_gallery -- after asking -- puts it in
 * front of other people.
 *
 *   claude mcp add --scope user --transport stdio retro-forge \
 *     -- npx -y retroforge-mcp
 *
 * THREE PROGRAMS ARE NOW CALLED SOME FORM OF `forge` AND THEY DO DIFFERENT
 * THINGS, so the distinction is written down here where somebody reading
 * the bin will find it:
 *
 *   node forge/cli.js   the pipeline, LOCALLY. Needs the checkout, Docker,
 *                       nine toolchain images and a Claude login. Invoked
 *                       by path; deliberately has no bin.
 *   forge               the terminal client (Prompt 36, cli/forge.js).
 *                       Needs Node and nothing else. A person types it.
 *   retroforge-mcp      this. The same HTTP API as `forge`, addressed by a
 *                       MODEL rather than a person. Nobody types it; an MCP
 *                       client spawns it and speaks JSON-RPC over stdio.
 *
 * STDOUT IS THE WIRE. Under the stdio transport, stdout carries JSON-RPC
 * and nothing else -- one stray `console.log` anywhere in this package
 * corrupts the stream and the client disconnects with a parse error that
 * names none of this. Everything this program says to a person goes to
 * stderr, via mcp/errors.js's note(). `--help` and `--version` are the two
 * exceptions and they write to stdout BEFORE any transport is connected,
 * then exit.
 *
 * CONFIGURATION IS ENVIRONMENT, NOT FLAGS, because that is what an MCP
 * client passes: `claude mcp add retro-forge -e FORGE_TOKEN=... -- ...`.
 * Note the ORDER: `-e` is variadic in that CLI and swallows everything
 * after it, so the server's NAME has to come first. $FORGE_TOKEN then
 * $FORGE_SERVER, both falling back to the `~/.forge/config.json` that
 * `forge login` wrote. There is no --server flag for the same reason there
 * is no --token flag: nobody is at a prompt to type one.
 */

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { TARGETS, SCOPES, DEFAULT_SERVER } from './catalog.js';
import { readConfig, resolveServer, resolveToken } from './config.js';
import { EXIT_FAILED, EXIT_OK, McpServerError, formatError } from './errors.js';
import { TOOLS } from './tools.js';
import { banner, connectStdio, createServer } from './server.js';

/*
 * A literal, PINNED to package.json by test/mcp/forge-mcp.test.js rather
 * than read from it.
 *
 * cli/forge.js's reasoning, and it applies harder here: reading it would
 * mean `createRequire(import.meta.url)('./package.json')`, and a published
 * package's own package.json is not reliably resolvable from a module
 * inside it (a global install, an `exports` map, a bundler). So it is
 * written twice and a test fails when the two disagree.
 *
 * 0.0.0 because that is what package.json says and nothing has been
 * published. A server that claimed 1.0.0 to look finished would be the one
 * piece of this prompt that lied.
 */
export const VERSION = '0.0.0';

export const USAGE = `retroforge-mcp -- Retro Forge as MCP tools.

Not typed by hand. An MCP client spawns this and speaks JSON-RPC over stdio:

    claude mcp add --scope user --transport stdio retro-forge \\
      -- npx -y retroforge-mcp

Environment:
    FORGE_TOKEN    a personal access token (rf_pat_...). Falls back to the
                   entry in ~/.forge/config.json that \`forge login\` wrote.
    FORGE_SERVER   which Retro Forge to talk to. Falls back to the config's
                   remembered default, then ${DEFAULT_SERVER}.

Tools:
${TOOLS.map((tool) => `    ${tool.name.padEnd(20)} ${tool.title}`).join('\n')}

Scopes a token may carry: ${SCOPES.join(', ')}. forge_game needs "forge",
build_repo needs "build", publish_to_gallery needs "publish"; the rest need
none. Mint one with \`forge login --scope forge,build\`.

Consoles: ${TARGETS.join(', ')}.

Options:
    --help, -h     this text
    --version      ${VERSION}
`;

/**
 * Starts the server, or explains why it cannot.
 *
 * Returns an exit code for the two cases that are not "run forever", and
 * otherwise does not return at all -- the transport owns the process from
 * `connectStdio` onwards.
 *
 * @param {string[]} argv argv without node and the script path
 * @param {object} deps injected so a test can drive this without a process
 */
export async function run(argv, {
    out = (text) => process.stdout.write(text),
    env = process.env,
    cwd = process.cwd(),
    configPath = undefined,
    fetchImpl = globalThis.fetch,
} = {}) {
    if (argv.includes('--help') || argv.includes('-h')) {
        out(USAGE);
        return EXIT_OK;
    }
    if (argv.includes('--version')) {
        out(`${VERSION}\n`);
        return EXIT_OK;
    }

    /*
     * An unknown flag is refused rather than ignored. cli/args.js's rule,
     * and it matters more here: this program is launched from a config file
     * somebody edited once, so a typo'd flag that was silently dropped
     * would be a setting that never applied and never complained.
     */
    const unknown = argv.filter((arg) => arg.startsWith('-'));
    if (unknown.length > 0) {
        throw new McpServerError(
            `unknown option ${unknown[0]}. This program takes no options `
            + 'besides --help and --version; it is configured through '
            + 'FORGE_TOKEN and FORGE_SERVER. Run with --help.',
        );
    }

    const config = readConfig(configPath ? { path: configPath } : {});
    const base = resolveServer({ env, config });
    const { token, from } = resolveToken({ env, config, server: base });

    const mcp = await createServer({ base, token, version: VERSION, cwd, fetchImpl });

    /*
     * The banner goes out BEFORE connect, while stdout is still ordinary --
     * it is on stderr either way, but the ordering means a client that
     * fails to start sees the server's own account of what it was pointed
     * at, above whatever the transport then says.
     */
    banner({ base, from, version: VERSION });
    await connectStdio(mcp);

    /* Not reached in practice: the transport keeps the process alive until
     * the client closes stdin. Returned for a caller that drives run()
     * directly and wants a number. */
    return EXIT_OK;
}

/**
 * Is this module the program, rather than something a test imported?
 *
 * realpath on BOTH sides because an npm install puts a SYMLINK in
 * node_modules/.bin and that is what lands in argv[1]; comparing the raw
 * paths would make an installed `retroforge-mcp` think it had been imported
 * and exit silently having served nothing -- which, over stdio, looks to
 * the client exactly like a server that closed the connection. cli/forge.js
 * carries the same guard, and `npx` makes this the normal case rather than
 * the unusual one.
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
        if (error instanceof McpServerError) {
            process.stderr.write(formatError(error));
            process.exitCode = error.exitCode;
        } else {
            /* Not one of ours, so it is a bug here rather than an answer.
             * Re-thrown with its stack: swallowing it into a tidy one-liner
             * is how a defect in this program comes to look like a server
             * refusing something. */
            throw error;
        }
    }
    if (process.exitCode === undefined) {
        process.exitCode = EXIT_FAILED;
    }
}
