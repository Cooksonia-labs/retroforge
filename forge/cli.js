#!/usr/bin/env node
/*
 * cli.js -- prompt in, packaged game out.
 *
 *     node forge/cli.js "pong but the paddles are sharks"
 *
 * Slugifies the prompt, copies the best-matching template to games/<slug>/,
 * renames it, hands it to Claude Code headless to turn into the game that was
 * asked for, compiles it in the toolchain container, repairs it up to three
 * times with the compiler log, then makes an icon and packages an SD zip. Every
 * invocation and its output lands in games/<slug>/forge-log.md.
 *
 *     --template <name>  skip keyword matching and use this template
 *     --force            replace games/<slug>/ if it already exists
 *     --dry-run          scaffold and assemble the instructions, then stop
 *                        before the first claude call. Spends nothing and
 *                        needs no Docker.
 *
 * Environment:
 *     FORGE_MODEL                --model for the agent (default: your own)
 *     FORGE_MAX_USD              spend ceiling per invocation (default 5)
 *     FORGE_CLAUDE_TIMEOUT_MS    per invocation (default 15 min)
 *     FORGE_CLAUDE_CMD           the claude binary, for testing with a stub
 *     RETROFORGE_IMAGE           passed through to toolchain/build.sh
 *
 * Needs: node 20+, docker, zip, and `claude` on PATH.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createLog } from './log.js';
import {
    DEFAULT_BUILD_TIMEOUT_MS,
    gitStatusPaths,
    runClaude,
    runScript,
} from './exec.js';
import { ForgeError, forge } from './run.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

const USAGE = `usage: node forge/cli.js "<prompt>" [--template <name>] [--force] [--dry-run]

  Forges a Wii game from a sentence and prints the path to its SD zip.

  --template <name>  use this template instead of keyword-matching the prompt
  --force            replace games/<slug>/ if it already exists
  --dry-run          scaffold and assemble instructions, then stop
  -h, --help         this`;

function parseArgs(argv) {
    const options = { template: null, force: false, dryRun: false };
    const positional = [];

    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        switch (arg) {
            case '--template':
                options.template = argv[i + 1] ?? null;
                if (!options.template || options.template.startsWith('-')) {
                    throw new ForgeError('--template needs a template name');
                }
                i += 1;
                break;
            case '--force':
                options.force = true;
                break;
            case '--dry-run':
                options.dryRun = true;
                break;
            case '-h':
            case '--help':
                options.help = true;
                break;
            default:
                /* An unknown flag is refused rather than taken as the prompt: a
                 * typo like --forse would otherwise become the name of a game. */
                if (arg.startsWith('--')) {
                    throw new ForgeError(`unknown option ${arg}\n\n${USAGE}`);
                }
                positional.push(arg);
        }
    }

    if (positional.length > 1) {
        throw new ForgeError(
            `expected one prompt, got ${positional.length}. Quote it:\n` +
            `  node forge/cli.js "${positional.join(' ')}"`,
        );
    }

    options.prompt = positional[0] ?? null;
    return options;
}

/* The real outside world. run.js takes all of these as dependencies so its
 * tests can supply fakes; this is the only place they are the real thing. */
const deps = {
    readFile: (path) => readFileSync(path, 'utf8'),
    createLog,
    now: () => new Date(),
    gitStatusPaths,

    runClaude: ({ cwd, instructions }) => runClaude({
        cwd,
        instructions,
        templatesDir: join(REPO_ROOT, 'templates'),
    }),

    /*
     * Always through toolchain/build.sh, never a bare make: CLAUDE.md's first
     * convention is one build entry point, so that a build is identical on a
     * laptop and in CI. It is given a path relative to the repo root because
     * build.sh derives the game name from the directory's basename.
     */
    runBuild: ({ gameDir }) => {
        const result = runScript({
            command: './toolchain/build.sh',
            args: [gameDir],
            cwd: REPO_ROOT,
            timeoutMs: DEFAULT_BUILD_TIMEOUT_MS,
            /*
             * Wider than build.sh's 80-line default for a human at a terminal.
             * That tail is the only compiler output anyone gets -- the full log
             * is a tempfile deleted on exit -- and `tail` keeps the LAST n
             * lines, so one bad #include producing a cascade of knock-on errors
             * would push the real cause off the top. The repair instructions
             * tell the agent to read the first error; this is what makes the
             * first error present to read.
             */
            env: { ...process.env, LOG_TAIL_LINES: process.env.LOG_TAIL_LINES ?? '400' },
        });
        const dol = result.output.match(/-> (dist\/\S+\/boot\.dol)/);
        return { ...result, dolPath: dol ? dol[1] : null };
    },

    runIcon: ({ gameDir, title }) => runScript({
        command: './scripts/make-icon.sh',
        args: [gameDir, title],
        cwd: REPO_ROOT,
    }),

    runPackage: ({ gameDir }) => {
        const result = runScript({
            command: './scripts/package-sd.sh',
            args: [gameDir],
            cwd: REPO_ROOT,
        });
        const zip = result.output.match(/(dist\/\S+-sd\.zip)/);
        return { ...result, zipPath: zip ? join(REPO_ROOT, zip[1]) : null };
    },
};

function main() {
    const options = parseArgs(process.argv.slice(2));

    if (options.help) {
        process.stdout.write(`${USAGE}\n`);
        return 0;
    }
    if (!options.prompt) {
        process.stderr.write(`${USAGE}\n`);
        return 2;
    }

    const result = forge({ prompt: options.prompt, repoRoot: REPO_ROOT, options, deps });

    process.stdout.write('\n');
    if (result.dryRun) {
        process.stdout.write(`${result.gameDir}\n`);
        process.stdout.write(`${result.logPath}\n`);
        return 0;
    }

    /* The last line of stdout is the zip path and nothing else, so that
     * `node forge/cli.js "..." | tail -1` is a usable thing to pipe. */
    process.stdout.write(`forge: log ${result.logPath}\n`);
    process.stdout.write(`${result.zipPath}\n`);
    return 0;
}

try {
    process.exitCode = main();
} catch (error) {
    /* Named errors are the expected failures -- a prompt that cannot be a
     * directory name, a catalog that will not parse, a game that will not
     * compile after three repairs -- and their messages are written to be read
     * on their own. Anything else keeps its stack, because it is a bug here. */
    if (error instanceof Error && /Error$/.test(error.constructor.name)
        && error.constructor !== Error) {
        process.stderr.write(`forge: ${error.message}\n`);
        process.exitCode = 1;
    } else {
        throw error;
    }
}
