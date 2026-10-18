#!/usr/bin/env node
/*
 * cli.js -- prompt in, packaged game out.
 *
 *     node forge/cli.js "pong but the paddles are sharks"
 *
 * Slugifies the prompt, copies the best-matching template to games/<slug>/,
 * renames it, hands it to an agent to turn into the game that was asked for,
 * compiles it in the toolchain container, repairs it up to three times with the
 * compiler log, then makes an icon and packages an SD zip. Every invocation and
 * its output lands in games/<slug>/forge-log.md.
 *
 *     --template <name>  skip keyword matching and use this template
 *     --force            replace games/<slug>/ if it already exists
 *     --dry-run          scaffold and assemble the instructions, then stop
 *                        before the first claude call. Spends nothing and
 *                        needs no Docker.
 *     --headless         drive the agent with `claude -p` instead of the
 *                        Agent SDK (see below)
 *
 * TWO WAYS TO DRIVE THE AGENT.
 *
 * The default is the Agent SDK: the agent gets five tools forge wrote, writes
 * cannot leave the game directory, and the shared engine is read-only.
 *
 * `--headless` is `claude -p` with Claude Code's own Read/Write/Edit. It is the
 * fallback when the SDK is not installed, and it is the path that has actually
 * forged games so far.
 *
 * ON THE CREDENTIAL, measured rather than assumed. I expected the SDK to need
 * ANTHROPIC_API_KEY and therefore to be a separate, pay-per-token billing path.
 * It is not: `query()` spawns the Claude Code executable, so with no key set at
 * all it authenticated with the CLI's own login and reported its cost the same
 * way `claude -p` does. ANTHROPIC_API_KEY is honoured when present -- that is
 * how you would point this at an API account -- but it is not required, and
 * neither path is cheaper than the other by virtue of which one it is.
 *
 * Environment:
 *     FORGE_MODEL                --model for the agent (default: your own)
 *     FORGE_MAX_USD              spend ceiling per invocation (default 5)
 *     FORGE_CLAUDE_TIMEOUT_MS    per invocation (default 30 min)
 *     FORGE_CLAUDE_CMD           the claude binary, for testing with a stub
 *     ANTHROPIC_API_KEY          optional; the SDK uses your CLI login without it
 *     RETROFORGE_IMAGE           passed through to toolchain/build.sh
 *
 * Needs: node 20+, docker, zip, and `claude` on PATH -- both paths go through
 * it in the end. The SDK path also needs `npm install`.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createLog } from './log.js';
import {
    buildGame,
    gitStatusPaths,
    runClaude,
    runScript,
} from './exec.js';
import { runClaudeViaSdk } from './agent-sdk.js';
import { listGames } from './game-json.js';
import { renderList } from './list.js';
import { ForgeError, MAX_REPAIR_ATTEMPTS, forge, remix } from './run.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

const USAGE = `usage:
  node forge/cli.js "<prompt>"                        forge a new game
  node forge/cli.js remix <parent-slug> "<change>"    forge a variant of one
  node forge/cli.js list                              what has been forged

  Forging prints the path to the game's SD zip. Every run writes
  games/<slug>/game.json, including the runs that fail.

  --template <name>  use this template instead of keyword-matching the prompt
                     (ignored by remix, which inherits the parent's)
  --force            replace games/<slug>/ if it already exists
  --dry-run          scaffold and assemble instructions, then stop
  --headless         drive the agent with \`claude -p\` and Claude Code's own
                     Read/Write/Edit instead of the Agent SDK and forge's five
                     jailed tools. Use it when the SDK is not installed.
  -h, --help         this

  "list" and "remix" are subcommands, so a game cannot be forged from those
  two words alone as a prompt. Rephrase if you really want one.`;

/*
 * Dispatched on the first positional, disambiguated by how many follow: `list`
 * takes none and `remix` takes two, while a prompt is one quoted argument. The
 * cost is that a game cannot be forged from the single-word prompt "list" --
 * stated in --help rather than left as a surprise.
 *
 * These are `node forge/cli.js <sub>` and not a real `forge` command because
 * there is no bin yet; Prompt 36 is the installable CLI.
 */
const SUBCOMMANDS = ['remix', 'list'];

function parseArgs(argv) {
    const options = { template: null, force: false, dryRun: false, headless: false };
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
            case '--headless':
                options.headless = true;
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

    const [first, ...rest] = positional;

    if (SUBCOMMANDS.includes(first)) {
        options.command = first;

        if (first === 'list') {
            if (rest.length > 0) {
                throw new ForgeError(`list takes no arguments, got ${rest.length}`);
            }
            return options;
        }

        /* remix */
        if (rest.length !== 2) {
            throw new ForgeError(
                `remix needs a parent game and a prompt, got ${rest.length} argument(s):\n` +
                '  node forge/cli.js remix <parent-slug> "<what to change>"',
            );
        }
        [options.parentSlug, options.prompt] = rest;
        return options;
    }

    options.command = 'forge';
    if (positional.length > 1) {
        throw new ForgeError(
            `expected one prompt, got ${positional.length}. Quote it:\n` +
            `  node forge/cli.js "${positional.join(' ')}"`,
        );
    }

    options.prompt = positional[0] ?? null;
    return options;
}

/*
 * The real outside world. run.js takes all of these as dependencies so its
 * tests can supply fakes; this is the only place they are the real thing.
 *
 * ONE of them differs between the two paths -- runClaude -- and nothing else
 * does. That is deliberate and it is what makes "both paths produce the same
 * game" a testable claim rather than a hope: everything after the agent
 * returns is literally the same code reading the same contract.
 */
function makeDeps({ headless }) {
    return {
        readFile: (path) => readFileSync(path, 'utf8'),
        createLog,
        now: () => new Date(),
        gitStatusPaths,

        /* Printed and logged, so the record says which path ran rather than
         * saying `claude -p` whatever happened. */
        runnerLabel: headless ? 'claude -p' : 'agent-sdk',

        runClaude: headless
            ? ({ cwd, instructions }) => runClaude({
                cwd,
                instructions,
                templatesDir: join(REPO_ROOT, 'templates'),
            })
            : ({ cwd, instructions }) => runClaudeViaSdk({
                cwd,
                instructions,
                repoRoot: REPO_ROOT,
                /*
                 * READ-ONLY, and only this one directory. The shared engine's
                 * headers are the cure for CLAUDE.md's "never code against a
                 * libogc signature from memory", so the agent must reach them
                 * -- but a sibling template is somebody else's game and the
                 * repo root is not its business. Compare --headless, where
                 * --add-dir grants WRITE access to all of templates/.
                 */
                readRoots: [join(REPO_ROOT, 'templates', 'common')],
                /* The same number of compiles the headless path gets, so
                 * neither path can out-iterate the other. */
                buildBudget: MAX_REPAIR_ATTEMPTS + 1,
            }),

        /*
         * Always through toolchain/build.sh, never a bare make: CLAUDE.md's
         * first convention is one build entry point, so that a build is
         * identical on a laptop and in CI. The same function backs the agent's
         * own `run_build` tool on the SDK path.
         */
        runBuild: ({ gameDir }) => buildGame({ gameDir, repoRoot: REPO_ROOT }),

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
}

function main() {
    const options = parseArgs(process.argv.slice(2));

    if (options.help) {
        process.stdout.write(`${USAGE}\n`);
        return 0;
    }
    /* Before the prompt check: `list` legitimately has no prompt. */
    if (options.command === 'list') {
        process.stdout.write(`${renderList(listGames(REPO_ROOT))}\n`);
        return 0;
    }
    if (!options.prompt) {
        process.stderr.write(`${USAGE}\n`);
        return 2;
    }

    const deps = makeDeps({ headless: options.headless });

    const result = options.command === 'remix'
        ? remix({
            parentSlug: options.parentSlug,
            prompt: options.prompt,
            repoRoot: REPO_ROOT,
            options,
            deps,
        })
        : forge({ prompt: options.prompt, repoRoot: REPO_ROOT, options, deps });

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
