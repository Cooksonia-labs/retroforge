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
 *     --owner <name>     who the game belongs to, recorded in game.json
 *     --visibility <l>   private | unlisted | public; omitted means unset
 *     --target <t>       wii | gc | ps1 | gba | psp | genesis | n64 | nds |
 *                        dreamcast; the console
 *     --force            replace games/<slug>/ if it already exists
 *     --no-plan          `import` only: build, and do not propose a PLAN.md
 *                        even if the project has none
 *     --milestone <id>   `studio` only: which PLAN.md milestone to resume.
 *                        Defaults to the first one not marked done.
 *     --plan <path>       `studio` only: a PLAN.md somewhere other than the
 *                        repository root
 *     --memory <path>    `studio` only: the project memory file. Defaults to
 *                        a sibling of the clone, named for the plan.
 *     --owner <id>       whose GitHub connection to use for `task` and
 *                        `studio`. Defaults to the single-operator identity,
 *                        which is the one a command-line run has.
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
 *     FORGE_GATE_MODEL           the content gate's model (default haiku)
 *     FORGE_GATE_MAX_USD         the gate's own ceiling (default 0.25)
 *     FORGE_GATE_TIMEOUT_MS      the gate's own timeout (default 3 min)
 *     ANTHROPIC_API_KEY          optional; the SDK uses your CLI login without it
 *     RETROFORGE_IMAGE           passed through to toolchain/build.sh
 *     RETROFORGE_BUILD_MEM       build container memory cap (default 2g)
 *     RETROFORGE_BUILD_CPUS      build container CPU cap (default 2)
 *
 * Needs: node 20+, docker, zip, and `claude` on PATH -- both paths go through
 * it in the end. The SDK path also needs `npm install`.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { verifyHardware } from './hardware-verify.js';
import { createLog } from './log.js';
import {
    buildGame,
    verifyGame,
    gitStatusPaths,
    runClaudeGate,
    runClaudeReadOnly,
    runScript,
} from './exec.js';
import { reviewAndMaybeRevise } from './finish.js';
import {
    KEY_SOURCES, TARGETS, TARGET_DEFAULT, VISIBILITY_LEVELS, normaliseTargets, readGameJson,
    targetOf, templateRootFor,
} from './game-json.js';
import { createProvider } from './providers/index.js';
import { listGames } from './game-json.js';
import { reconcileRemixCounts } from './lineage.js';
import { renderList } from './list.js';
import { ForgeError, MAX_REPAIR_ATTEMPTS, forge, remix } from './run.js';

/* Prompt 32. The server modules are imported by the CLI here for the same
 * reason game-json.js is shared the other way: there is one implementation of
 * "where a connection is stored" and both entry points use it. */
import { LOCAL_OWNER } from '../server/auth.js';
import { createGitHubApi } from '../server/github-api.js';
import { KEY_ENV, createTokenStore, parseTokenKey } from '../server/github-tokens.js';
import { repoTask } from './repo-task.js';
import { extractSections } from './instructions.js';
import { studioSession } from './studio.js';
import { describeCapture, readCapture } from './perf.js';
import { appendEntry, memoryPathFor, readMemory } from './memory.js';
import { cloneDirFor } from './repo-task.js';
import { PLAN_FILE } from './import.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

const USAGE = `usage:
  node forge/cli.js "<prompt>"                        forge a new game
  node forge/cli.js remix <parent-slug> "<change>"    forge a variant of one
  node forge/cli.js list                              what has been forged
  node forge/cli.js recount                           recheck every remix count
  node forge/cli.js verify --hardware <slug>          walk the six-point
                                                      on-device checklist and
                                                      stamp the game
  node forge/cli.js review <slug> [shot.png ...]      look at a game and say
                                                      whether it matches
  node forge/cli.js task <owner/repo> "<change>"      do one task in a
                                                      connected GitHub repo
                                                      and open a pull request
  node forge/cli.js import <owner/repo | dir>          detect a homebrew
                                                      project's toolchain and
                                                      build it
  node forge/cli.js studio <owner/repo>               resume one PLAN.md
                                                      milestone in a connected
                                                      repo, with the project's
                                                      own memory, and open a
                                                      pull request
  node forge/cli.js perf <capture.csv> <owner/repo>   file a frame-rate
                                                      measurement from real
                                                      hardware in a project's
                                                      memory

  Forging prints the path to the game's SD zip. Every run writes
  games/<slug>/game.json, including the runs that fail.

  --template <name>  use this template instead of keyword-matching the prompt
                     (ignored by remix, which inherits the parent's)
  --target <t>       which console: wii, gc, ps1, gba, psp, genesis, n64,
                     nds or dreamcast.
                     Defaults to wii,
                     which is what every game forged before this flag existed
                     is. Ignored by remix, which inherits the parent's console
                     the same way it inherits the template -- a variant of a
                     GameCube game is a GameCube game.
                       wii  an SD-card package for the Homebrew Channel
                       gc   an SD-card package for Swiss, via an SD Gecko
                       ps1  a .bin/.cue disc image. Runs in an emulator or on
                            a modded console; a stock PlayStation cannot boot
                            a burned disc.
                       gba  a .gba ROM. Runs in an emulator, or on hardware
                            from a flashcart -- a Game Boy Advance cannot be
                            softmodded at all.
                       psp  an EBOOT.PBP in a PSP/GAME tree. Drag it onto a
                            custom-firmware PSP's memory stick; a stock PSP
                            will not list it.
                       genesis
                            a .gen ROM for the Mega Drive. Runs in an emulator,
                            or on hardware from a flashcart -- a cartridge
                            console has no other way in, and no softmod to
                            offer. It then runs at full speed on the real
                            machine with nothing installed, which is more than
                            a stock PlayStation or PSP manages.
                       n64  a .z64 ROM for the Nintendo 64. Same story as the
                            Mega Drive on hardware -- a flashcart such as an
                            EverDrive-64 and then full speed with nothing
                            installed. In an emulator use ares specifically:
                            mupen64plus mis-detects libdragon's open-source
                            boot code and corrupts memory for the whole run,
                            so it shows a black screen for a ROM that is fine.
                       nds  a .nds ROM for the Nintendo DS. On hardware it
                            needs a flashcard -- a cartridge with a microSD
                            slot -- which are the cheapest and most widely
                            sold loader of any console here. In an emulator
                            DeSmuME or melonDS both work: unlike the N64,
                            this console's emulators need no copyrighted boot
                            ROM, so there is nothing to warn about.
                       dreamcast
                            a disc kit -- the scrambled 1ST_READ.BIN a console
                            runs, plus the .elf an emulator loads. THE ONLY
                            target here whose real hardware needs nothing
                            bought and nothing modified: a stock Dreamcast
                            boots a burned CD-R. Making the disc bootable
                            needs an IP.BIN, which carries Sega's licence text
                            and is not generated here; the zip's README says
                            what to do.
  --owner <name>     who the game belongs to, recorded in game.json. The
                     server passes the signed-in user; from the command line
                     there is nobody to pass, so a game forged here is
                     unowned unless you say otherwise.
  --visibility <l>   private, unlisted or public. Omitted means unset, which
                     the server reads as public -- the same as every game
                     forged before this field existed. The server's own
                     default for a forge somebody requests is private.
  --milestone <id>   studio only: which PLAN.md milestone to resume -- M3, m3
                     and 3 all mean the same one. Omitted means the first
                     milestone not marked done, which is named before the
                     session starts.
  --plan <path>      studio only: a PLAN.md that is not at the repository
                     root. One repository can hold several projects, and each
                     plan gets its own memory.
  --memory <path>    studio only: where the project memory lives. It defaults
                     to a sibling of the clone named for the plan, and it is
                     deliberately OUTSIDE the checkout -- a reused clone is
                     reset between sessions, and anything inside it would be
                     committed into the pull request.
  --force            replace games/<slug>/ if it already exists
  --dry-run          scaffold and assemble instructions, then stop
  --headless         drive the agent with \`claude -p\` and Claude Code's own
                     Read/Write/Edit instead of the Agent SDK and forge's five
                     jailed tools. Use it when the SDK is not installed.
  -h, --help         this

  recount rewrites games/<slug>/game.json for every game whose remixCount
  disagrees with how many games name it as their parent. Every remix does
  this for itself, so recount is for a tree that predates the field or that
  somebody edited by hand. It writes nothing when nothing is wrong.

  Every subcommand name above is reserved, so a game cannot be forged from
  one of those words alone as a prompt. Rephrase if you really want one.
  (This said "those four words" until Prompt 34, by which point there were
  seven -- which is why a test now asserts that every name in SUBCOMMANDS
  appears in this text.)

  studio is the long-project mode: it reads the repository's PLAN.md, resumes
  one milestone, and writes what the session decided into a memory file beside
  the clone so the next session is told it. Each session ends in a pull
  request, an updated PLAN.md and one paragraph in that file. It needs a
  stored GitHub connection, the same one \`task\` uses.

  perf is how the 60fps bar gets answered. Nothing here can run a Wii or
  GameCube binary, so templates/stealth-3d counts its own vertical retraces
  and writes the tally to the memory card; this reads that file and files it as
  a hardware finding in the project's memory, where every later pull request
  quotes it. It refuses a capture of zero frames -- that is what a run which
  never started writes, and recording it would read as a measurement that
  failed rather than one that never happened.

  review with no screenshots tries to capture them itself with
  scripts/preview.sh. That does not work on this machine -- Dolphin reads the
  DOL and never starts the emulated machine -- so pass a screenshot you took
  in the Dolphin GUI. preview.sh's header has the six things that were tried.`;

/*
 * Dispatched on the first positional, disambiguated by how many follow: `list`
 * takes none and `remix` takes two, while a prompt is one quoted argument. The
 * cost is that a game cannot be forged from the single-word prompt "list" --
 * stated in --help rather than left as a surprise.
 *
 * These are `node forge/cli.js <sub>` and not a real `forge` command, and
 * since Prompt 36 that is a CHOICE rather than a gap: `cli/forge.js` is the
 * installed one, and it talks to a SERVER over HTTP. This file runs the
 * pipeline locally and needs the checkout, Docker and a Claude login, so two
 * programs called `forge` on one PATH would be an ambiguity nobody can see.
 * package.json gives this one no `bin` on purpose. See docs/CLI.md.
 */
const SUBCOMMANDS = [
    'remix', 'list', 'recount', 'review', 'task', 'import', 'studio', 'perf', 'verify',
];

function parseArgs(argv) {
    const options = {
        template: null, force: false, dryRun: false, headless: false, screenshots: [],
        proposePlan: true,
        /*
         * All three null, and null means "nobody asked" rather than a value.
         * --milestone null is what lets a session pick the first milestone not
         * marked done and SAY which one it picked; a default of 'M1' would
         * quietly redo finished work on every run after the first.
         */
        milestone: null,
        planPath: null,
        memoryPath: null,
        capture: null,
        /*
         * Both null, and the CLI invents neither.
         *
         * A game forged from the command line belongs to the filesystem it is
         * on: there is no session to read an identity from, and stamping a
         * made-up owner would make the record claim something untrue. Null
         * owner plus null visibility is how every pre-Prompt-26 record already
         * reads -- unowned and public -- so `node forge/cli.js "..."` keeps
         * behaving exactly as it did.
         *
         * The server is the thing that has an identity to pass, and it always
         * passes both. "Private by default" is a rule about a forge somebody
         * requests over HTTP, which is where the default lives.
         */
        owner: null,
        keySource: null,
        visibility: null,
        /* verify only. False means the flag was not passed, which verify
         * refuses rather than interpreting. */
        hardware: false,
        /*
         * Null, not 'wii', and the difference matters one layer down.
         *
         * Null here means "nobody asked", which is what lets a REMIX inherit
         * its parent's console: prepare.js can tell an unspecified target from
         * a deliberate one, and only an unspecified one gets replaced by the
         * parent's. Defaulting to 'wii' at the parser would turn every remix
         * of a GameCube game into a Wii game and look like a deliberate
         * choice while doing it.
         *
         * A fresh forge with nothing asked for does become 'wii', in
         * writeGameJson's parameter list -- one default, in the one place that
         * writes the record.
         */
        target: null,
    };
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
            case '--owner':
                options.owner = argv[i + 1] ?? null;
                if (!options.owner || options.owner.startsWith('-')) {
                    throw new ForgeError('--owner needs a name');
                }
                i += 1;
                break;
            /*
             * Prompt 37. Which key is paying for this run, so the record can
             * say -- the server resolves it from the caller's stored key and
             * the child has no way to tell on its own: an API key in the
             * environment looks identical whoever it belongs to.
             *
             * REFUSED rather than defaulted when the value is unknown. A
             * typo here would silently move somebody's self-funded run onto
             * the operator's monthly cap, and game-json.js refuses the same
             * value for the same reason.
             */
            case '--key-source':
                options.keySource = argv[i + 1] ?? null;
                if (!KEY_SOURCES.includes(options.keySource)) {
                    throw new ForgeError(
                        `--key-source must be ${KEY_SOURCES.join(' or ')}`,
                    );
                }
                i += 1;
                break;
            case '--visibility':
                options.visibility = argv[i + 1] ?? null;
                if (!options.visibility || options.visibility.startsWith('-')) {
                    throw new ForgeError('--visibility needs a level');
                }
                if (!VISIBILITY_LEVELS.includes(options.visibility)) {
                    throw new ForgeError(
                        `--visibility must be one of ${VISIBILITY_LEVELS.join(', ')}, `
                        + `got "${options.visibility}"`,
                    );
                }
                i += 1;
                break;
            case '--target': {
                /*
                 * ONE OR MORE CONSOLES, comma-separated -- Prompt 46's
                 * `--target a,b,c`. A game is for the consoles its creator
                 * picked, and that is now allowed to be several.
                 *
                 * normaliseTargets does the validating, so the CLI, the server
                 * and the MCP server all refuse the same strings with the same
                 * words. Writing the check out here again is how `nintendo-64`
                 * ends up accepted on one surface and refused on another.
                 */
                const raw = argv[i + 1] ?? null;
                if (!raw || raw.startsWith('-')) {
                    throw new ForgeError('--target needs a console');
                }
                /*
                 * SPLIT, NOT TRIMMED. A `.trim()` here looked like a courtesy
                 * and was a regression: `--target "wii "` was refused before
                 * Prompt 46 and started succeeding, which
                 * test/forge/cli-args.test.js documents as wrong on purpose --
                 * the template Makefile $(strip)s its copy, so that value
                 * WOULD build, and the CLI being stricter than the thing it
                 * drives is the right way round. A comma list does not change
                 * that: `wii, gba` is refused, `wii,gba` is not.
                 */
                const picked = normaliseTargets(raw.split(','));
                if (picked.error) {
                    throw new ForgeError(`--target: ${picked.error}`);
                }
                options.targets = picked.targets;
                /* The primary, kept for every caller written when a game had
                 * exactly one console. */
                [options.target] = picked.targets;
                i += 1;
                break;
            }
            /*
             * THREE STUDIO FLAGS, each following --target's shape: take the
             * next argv entry, refuse an empty one and refuse one that starts
             * with a dash. The dash check is what stops `--milestone --force`
             * from silently consuming the next flag as a value and leaving
             * the session resuming a milestone called "--force".
             */
            case '--milestone':
                options.milestone = argv[i + 1] ?? null;
                if (!options.milestone || options.milestone.startsWith('-')) {
                    throw new ForgeError('--milestone needs a milestone id, such as M3');
                }
                i += 1;
                break;
            case '--plan':
                options.planPath = argv[i + 1] ?? null;
                if (!options.planPath || options.planPath.startsWith('-')) {
                    throw new ForgeError('--plan needs a path to a PLAN.md');
                }
                i += 1;
                break;
            case '--memory':
                options.memoryPath = argv[i + 1] ?? null;
                if (!options.memoryPath || options.memoryPath.startsWith('-')) {
                    throw new ForgeError('--memory needs a path to a project memory file');
                }
                i += 1;
                break;
            case '--no-plan':
                options.proposePlan = false;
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
            /*
             * verify only, and REQUIRED there rather than a mode -- see the
             * validation below. `forge verify <slug>` with no flag is refused
             * instead of guessing, because the obvious guess would be the
             * artifact check that scripts/verify.sh already does, and the two
             * answer completely different questions.
             */
            case '--hardware':
                options.hardware = true;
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

        /* Both take nothing: they act on the whole tree or not at all. */
        if (first === 'list' || first === 'recount') {
            if (rest.length > 0) {
                throw new ForgeError(`${first} takes no arguments, got ${rest.length}`);
            }
            return options;
        }

        if (first === 'verify') {
            /*
             * One slug, and --hardware is MANDATORY rather than a mode.
             *
             * `forge verify <slug>` reads like it should check the game, and
             * the thing it would most plausibly mean -- parse the artifact,
             * boot it in an emulator -- is scripts/verify.sh's job and takes
             * a target rather than a slug. Two commands one letter apart
             * doing different checks is bad enough without one of them
             * guessing which was meant, so the flag has to be typed.
             */
            if (rest.length !== 1) {
                throw new ForgeError(
                    'verify takes one game slug:\n'
                    + '  node forge/cli.js verify --hardware <slug>',
                );
            }
            [options.slug] = rest;
            if (!options.hardware) {
                throw new ForgeError(
                    'verify needs --hardware:\n'
                    + '  node forge/cli.js verify --hardware <slug>\n\n'
                    + 'It walks the six-point on-device checklist with you and stamps\n'
                    + 'game.json when every point passes. See docs/HARDWARE.md.\n\n'
                    + 'For the ARTIFACT check -- headers, bytes, an emulator boot -- the\n'
                    + 'command is ./scripts/verify.sh <game-dir> <target>, which is a\n'
                    + 'different question and needs no person in the room.',
                );
            }
            return options;
        }

        if (first === 'review') {
            /*
             * One slug, then zero or more screenshots. Zero means "go and take
             * them yourself" -- which on this machine exits 3 and says so, so
             * the useful form is the one with files. See scripts/preview.sh's
             * header for why.
             */
            if (rest.length < 1) {
                throw new ForgeError(
                    'review needs a game, and optionally the screenshots to look at:\n' +
                    '  node forge/cli.js review <slug> [screenshot.png ...]',
                );
            }
            [options.slug, ...options.screenshots] = rest;
            const notPng = options.screenshots.filter((path) => !path.endsWith('.png'));
            if (notPng.length > 0) {
                /* Caught here rather than handed to the model, which would
                 * dutifully try to read a .c file as an image. */
                throw new ForgeError(
                    `review takes PNG screenshots; these are not: ${notPng.join(', ')}`,
                );
            }
            return options;
        }

        if (first === 'import') {
            /* One thing to import. `--target` is accepted but deliberately not
             * required -- the whole point is that it is inferred. */
            if (rest.length !== 1) {
                throw new ForgeError(
                    `import takes one repository or directory, got ${rest.length}:\n`
                    + '  node forge/cli.js import <owner/repo>\n'
                    + '  node forge/cli.js import ./some-project',
                );
            }
            [options.source] = rest;
            return options;
        }

        if (first === 'perf') {
            /*
             * A capture and the repository it belongs to. Both, because a
             * measurement with no project is a number nobody can find again --
             * the whole point is that it lands in a memory the next session
             * reads.
             */
            if (rest.length !== 2) {
                throw new ForgeError(
                    `perf needs a capture and the repository it belongs to, got `
                    + `${rest.length} argument(s):\n`
                    + '  node forge/cli.js perf <capture.csv> <owner/repo>\n\n'
                    + 'The capture is the CSV templates/stealth-3d writes to the '
                    + 'memory card when you press the capture button.',
                );
            }
            [options.capture, options.repo] = rest;
            if (!options.capture.endsWith('.csv')) {
                /* Caught here rather than handed to the parser, which would
                 * dutifully try to read a .dol as text. */
                throw new ForgeError(
                    `perf reads the CSV a frame capture writes; "${options.capture}" `
                    + 'is not one.',
                );
            }
            return options;
        }

        if (first === 'studio') {
            /*
             * One repository, and no second argument. A studio session's
             * subject is a milestone in the repository's own PLAN.md, not a
             * sentence typed at a shell -- which is the whole difference from
             * `task`. Passing a description would look like it worked and be
             * ignored, so it is refused with the flag that does what the
             * caller meant.
             */
            if (rest.length !== 1) {
                throw new ForgeError(
                    `studio takes one repository, got ${rest.length} argument(s):\n`
                    + '  node forge/cli.js studio <owner/repo> [--milestone M3]\n\n'
                    + 'What to work on comes from the repository\'s PLAN.md, not from '
                    + 'the command line. Use --milestone to pick one.',
                );
            }
            [options.repo] = rest;
            return options;
        }

        if (first === 'task') {
            /*
             * A repository and a change, same shape as remix -- and the same
             * refusal, because "task octocat/hello" with no description would
             * otherwise reach the agent as an empty instruction.
             */
            if (rest.length !== 2) {
                throw new ForgeError(
                    `task needs a repository and what to change, got ${rest.length} `
                    + 'argument(s):\n'
                    + '  node forge/cli.js task <owner/repo> "<what to change>"',
                );
            }
            [options.repo, options.prompt] = rest;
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
 * ONE of them differs between the agent paths -- `runClaude` -- and nothing
 * else does. That is deliberate and it is what makes "every path produces the
 * same game" a testable claim rather than a hope: everything after the agent
 * returns is literally the same code reading the same contract.
 *
 * Since Prompt 44 that one dependency comes from forge/providers/, so the
 * sentence above is now enforced by construction rather than by care: there is
 * no second place to put a model call even if somebody wanted one.
 */
function makeDeps({ headless }) {
    /*
     * Built once, outside the returned object, so `runnerLabel` and
     * `runClaude` cannot come from two different providers -- which is exactly
     * the shape of bug that would make a log say `agent-sdk` over a run that
     * went somewhere else.
     */
    const provider = createProvider({
        repoRoot: REPO_ROOT,
        templateRootFor,
        maxRepairAttempts: MAX_REPAIR_ATTEMPTS,
        headless,
    });

    return {
        readFile: (path) => readFileSync(path, 'utf8'),
        createLog,
        now: () => new Date(),
        gitStatusPaths,

        /*
         * THE PROVIDER, and it is still exactly ONE dependency.
         *
         * The two arrow functions that used to be written out here now live in
         * forge/providers/anthropic.js, unchanged. The comment below this one
         * is the reason they moved rather than being rewritten: Prompt 44 adds
         * a THIRD way to run the agent, and the way to add one to a tested pair
         * is to leave the pair alone.
         *
         * `runnerLabel` still says which path ran rather than saying `claude -p`
         * whatever happened -- the provider supplies it, so a new provider
         * cannot forget to.
         */
        runnerLabel: provider.label,
        runClaude: provider.runAgent,

        /*
         * Always through toolchain/build.sh, never a bare make: CLAUDE.md's
         * first convention is one build entry point, so that a build is
         * identical on a laptop and in CI. The same function backs the agent's
         * own `run_build` tool on the SDK path.
         */
        runBuild: ({ gameDir, target }) => buildGame({ gameDir, repoRoot: REPO_ROOT, target }),
        /* Prompt 42's second gate -- `ok` now waits on the verifier, not
         * just the compiler. See forge/exec.js's verifyGame header for what
         * its tiers do and do not prove. */
        runVerify: ({ gameDir, target }) => verifyGame({ gameDir, repoRoot: REPO_ROOT, target }),

        /*
         * The reviewer, read-only on BOTH agent paths. It reads PNGs, which
         * Claude Code's Read tool already does, and it makes no edits -- so the
         * jail that justifies the SDK path has nothing to protect here.
         */
        runReview: ({ cwd, instructions }) => runClaudeReadOnly({ cwd, instructions }),

        /*
         * The content gate. cwd is the REPO, not a game directory, because at
         * the moment this runs the game directory does not exist -- refusing
         * before it does is the whole point of where the gate sits.
         */
        runGate: ({ instructions }) => runClaudeGate({ cwd: REPO_ROOT, instructions }),

        /* preview.sh, for the self-review's screenshots. */
        runScript,

        runIcon: ({ gameDir, title }) => runScript({
            command: './scripts/make-icon.sh',
            args: [gameDir, title],
            cwd: REPO_ROOT,
        }),

        /*
         * THE TARGET HAS TO REACH HERE, and until Prompt 30 it did not.
         *
         * Prompt 29 threaded `target` as far as the BUILD and stopped. This
         * function took only `{ gameDir }`, so package-sd.sh fell back to its
         * own `wii` default and looked for dist/<slug>/boot.dol -- while a
         * GameCube build had written dist/<slug>/gc/boot.dol. Every
         * `--target gc` forge therefore died at the packaging step:
         *
         *     package-sd.sh: missing dist/platformer/boot.dol
         *
         * Nothing caught it because nothing exercises this seam: smoke stage 5
         * calls package-sd.sh DIRECTLY with --target, stage 6 forges only a
         * wii game, and every test's runPackage is a stub that ignores its
         * arguments. The flag is omitted when it is the default, the same
         * discipline forgeArgv and buildGame use, so a wii run's argv is
         * unchanged.
         */
        runPackage: ({ gameDir, target }) => {
            const result = runScript({
                command: './scripts/package-sd.sh',
                args: target && target !== TARGET_DEFAULT
                    ? ['--target', target, gameDir]
                    : [gameDir],
                cwd: REPO_ROOT,
            });
            /*
             * ANCHORED ON package-sd.sh's OWN LINE, and matching ANY suffix.
             *
             * Two sessions fixed this independently and each caught half of
             * it. The suffix list went from `-sd` to `(?:sd|ps1)`, which is
             * still a list -- there are five targets now and `-gba.zip` and
             * `-psp.zip` are not in it. And the `dist/` prefix had gone
             * missing from the script's output entirely, which made the older
             * regex match nothing for ANY target, wii included.
             *
             * So: the prefix is back in package-sd.sh (see the note at its
             * foot), and this anchors on the one line that script commits to
             * and takes whatever .zip it names. A list of suffixes here is a
             * thing to forget on the sixth console; the anchor is not.
             *
             * Not an unanchored /(dist\/\S+\.zip)/ either: package-sd.sh's
             * own verifier line prints an ABSOLUTE path containing dist/, and
             * matching the first occurrence in the whole log rather than the
             * line that is a promise is how this went wrong the first time.
             */
            const zip = result.output.match(/^package-sd\.sh: (dist\/\S+\.zip) for /m);
            const zipPath = zip ? join(REPO_ROOT, zip[1]) : null;

            /*
             * VERIFIED HERE, because this is the only layer that knows a real
             * file was written. finish.js takes runPackage as an injected dep
             * and its test doubles write nothing, so the check cannot live
             * there -- see the note beside zipPath in finish.js.
             *
             * It matters because the path forge prints is the only thing most
             * runs leave the user with. A parse that silently returns null
             * lets finish.js fall back to a derived name, and for a ps1 game
             * that used to be a `-sd.zip` which did not exist.
             */
            if (result.ok && zipPath !== null && !existsSync(zipPath)) {
                return {
                    ...result,
                    ok: false,
                    output: `${result.output}\n`
                        + `package-sd.sh named ${zip[1]} but it is not there.`,
                    zipPath: null,
                };
            }
            return { ...result, zipPath };
        },
    };
}

/*
 * `forge review <slug> [shot.png ...]` -- the fallback Prompt 20 asks for, and
 * on this machine the only route that works, because headless capture does not
 * (scripts/preview.sh's header has the six attempts).
 *
 * It reviews a game that already exists rather than forging one, so it reads
 * the prompt and title back out of game.json: asking "does this match the
 * request" needs the request, and re-typing it on the command line would let
 * somebody review a game against a sentence it was never built from.
 */
function reviewCommand(options) {
    const gameDir = join(REPO_ROOT, 'games', options.slug);
    const { record, error } = readGameJson(gameDir);

    if (error) {
        throw new ForgeError(`games/${options.slug}/game.json is ${error}`);
    }
    if (!record) {
        throw new ForgeError(
            `games/${options.slug} has no game.json, so forge does not know what it was ` +
            'asked to be -- and "does this match the request" needs the request. Games ' +
            'forged before Prompt 18 have no record; re-forge it with --force.',
        );
    }

    const screenshots = options.screenshots.map(
        (path) => (path.startsWith('/') ? path : join(process.cwd(), path)),
    );
    const missing = screenshots.filter((path) => !existsSync(path));
    if (missing.length > 0) {
        throw new ForgeError(`no such screenshot(s): ${missing.join(', ')}`);
    }

    const deps = makeDeps({ headless: options.headless });
    const log = createLog({ path: join(gameDir, 'forge-log.md'), now: deps.now });
    /*
     * APPENDED, not truncated. createLog().start() writes a fresh file, which
     * is right for a forge run and would be vandalism here -- the log is the
     * record of how the game was made and a review is a note added to it.
     */
    log.note(`\n# Review -- ${new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')}`);

    const outcome = reviewAndMaybeRevise({
        repoRoot: REPO_ROOT,
        gameDir,
        slug: options.slug,
        title: record.title ?? options.slug,
        prompt: record.prompt ?? '',
        /* From the record, because `forge review` is handed a slug and not a
         * console -- and a revision rebuilds the game, so it has to rebuild it
         * for whatever it was built for. targetOf covers a pre-Prompt-29
         * record, which has no target and means wii. */
        target: targetOf(record),
        /* A review invoked by hand does not revise: the conduct rules are only
         * needed by a revision, and `forge review` is for looking. Passing an
         * empty string would silently drop them from a revision prompt, so a
         * problems verdict here reports and stops. */
        conduct: '',
        deps: { ...deps, runClaude: null },
        say: (line) => process.stdout.write(`${line}\n`),
        log,
        frames: screenshots.length > 0 ? screenshots : null,
    });

    process.stdout.write(`\nforge: verdict ${outcome.verdict.toUpperCase()}\n`);
    if (outcome.paragraph) {
        process.stdout.write(`\n${outcome.paragraph}\n`);
    }
    process.stdout.write(`\nforge: written into games/${options.slug}/forge-log.md\n`);
    /* Exit 0 even on a `problems` verdict: the review ran and answered, which
     * is success for this command. The verdict is the output, not the status. */
    return 0;
}

/*
 * Rechecks every stored remix count against the `parent` fields.
 *
 * Exits 0 whether or not it changed anything -- "nothing was wrong" is a
 * success, not a no-op worth failing over. It reports a game it could not
 * store a count in, because that is the one outcome a person might want to go
 * and fix by hand.
 */
/*
 * `verify --hardware <slug>`. The thin half: everything that decides anything
 * is in forge/hardware-verify.js, which takes its streams and its clock as
 * arguments so the walk is testable without a terminal.
 *
 * It returns a non-zero exit when the game did NOT pass, which is what makes
 * the command usable from a script that is tallying consoles -- and the
 * distinction that matters is 1 (walked it, something failed) against 2 (could
 * not walk it at all). A caller that treated every non-zero as "broken" would
 * be told the same thing by a missing slug and by a game that crashes on real
 * hardware.
 */
async function verifyCommand(options) {
    const { stamped, failed } = await verifyHardware({
        repoRoot: REPO_ROOT,
        slug: options.slug,
    });
    if (stamped) {
        return 0;
    }
    process.stderr.write(
        `forge: ${options.slug} did not pass: ${failed.join(', ')}\n`,
    );
    return 1;
}

function recountCommand() {
    const { written, skipped } = reconcileRemixCounts({ repoRoot: REPO_ROOT });

    for (const { slug, why } of skipped) {
        process.stdout.write(`forge: cannot record a remix count for "${slug}": ${why}\n`);
    }
    if (written.length === 0) {
        process.stdout.write('forge: every remix count was already right\n');
        return 0;
    }
    for (const { slug, from, to } of written) {
        const had = from === undefined ? 'no count' : String(from);
        process.stdout.write(`forge: ${slug}  ${had} -> ${to}\n`);
    }
    process.stdout.write(`forge: ${written.length} record(s) updated\n`);
    return 0;
}

/**
 * `import <owner/repo | dir>` -- make a homebrew project buildable.
 *
 * A GitHub repository needs a stored connection (and therefore
 * RETROFORGE_TOKEN_KEY); a local directory needs nothing at all, which is why
 * `forge import ./wii-starter` works on a clean clone with no configuration.
 * The credential is only loaded for the case that needs it.
 */
async function importCommand(options) {
    const { classifySource, importProject } = await import('./import.js');
    const { repoTask } = await import('./repo-task.js');

    /* Classified first, so a local directory never touches the token store.
     * This also means a typo'd path reports as a path, not as "connect a
     * GitHub account". */
    const classified = classifySource(options.source, { cwd: REPO_ROOT });

    let api = null;
    let token = null;
    let owner = LOCAL_OWNER;

    if (classified.kind === 'repo') {
        ({ owner, token } = connectionFor(options, {
            missingKey: `importing ${classified.fullName} needs a connected GitHub account, `
                + `and ${KEY_ENV} is not set, so there is no connection to read. Import a `
                + 'local directory by path instead, or connect an account.',
        }));
        api = createGitHubApi({ token });
    }

    const result = await importProject({
        repoRoot: REPO_ROOT,
        workspaceRoot: join(REPO_ROOT, 'workspace'),
        source: options.source,
        owner,
        token,
        api,
        target: options.target,
        proposePlan: options.proposePlan,
        deps: { runTask: repoTask },
        say: (line) => process.stdout.write(`forge: ${line}\n`),
    });

    process.stdout.write('\n');
    process.stdout.write(`forge: ${result.target} <- ${result.file ?? 'explicit --target'}\n`);
    if (result.plan.pullRequest) {
        process.stdout.write(`forge: PLAN.md proposed: ${result.plan.pullRequest.url}\n`);
    } else if (result.plan.skipped) {
        process.stdout.write(`forge: ${result.plan.skipped}\n`);
    }

    /* Last line is the artefact and nothing else, so `| tail -1` is usable --
     * the contract the forge path keeps for its zip and the task path for its
     * pull request URL. */
    process.stdout.write(`${result.artifactPath ?? '(no artefact reported)'}\n`);
    return 0;
}

/**
 * `task <owner/repo> "<change>"` -- one agent task in a connected repository.
 *
 * Here so the whole of Prompt 32 is drivable without a browser and without the
 * server: the OAuth round trip is the only part that genuinely needs one, and
 * a connection made in the browser is readable from here because both sides go
 * through server/github-tokens.js.
 *
 * The owner defaults to LOCAL_OWNER, which is who a command-line run is. A
 * server with GitHub sign-in configured stores connections under
 * "github:<id>", so driving that connection from a shell needs --owner and is
 * deliberately explicit rather than guessed.
 */
async function taskCommand(options) {
    const { owner, token } = connectionFor(options);

    const result = await repoTask({
        repoRoot: REPO_ROOT,
        workspaceRoot: join(REPO_ROOT, 'workspace'),
        owner,
        fullName: options.repo,
        task: options.prompt,
        token,
        api: createGitHubApi({ token }),
        deps: { say: (line) => process.stdout.write(`forge: ${line}\n`) },
    });

    process.stdout.write(`\nforge: log ${result.logPath}\n`);
    if (!result.changed) {
        process.stdout.write(`${result.message}\n`);
        /*
         * 1, not 0. Nothing went wrong and nothing was delivered either, and a
         * script wants to tell those apart without parsing prose.
         */
        return 1;
    }
    /* Last line is the pull request URL and nothing else, so `| tail -1` is
     * usable -- the contract the forge path keeps for its zip path. */
    process.stdout.write(`${result.pullRequest.url}\n`);
    return 0;
}

/*
 * THE CONNECTION LOOKUP IS taskCommand's, FACTORED OUT.
 *
 * Both subcommands need the same three things in the same order -- the
 * encryption key, the identity, the stored record -- and each refusal names a
 * different remedy. Written twice, the second copy is the one that would still
 * say "/github/connect" after somebody moved the route.
 */
function connectionFor(options, { missingKey = null } = {}) {
    const key = parseTokenKey(process.env[KEY_ENV]);
    if (!key) {
        /*
         * `import` says something different here, and keeps saying it: a
         * missing key is not fatal for an import, because importing a local
         * DIRECTORY needs no connection at all -- so its message names that
         * way out, where the others have none to offer.
         */
        throw new ForgeError(missingKey ?? (
            `${KEY_ENV} is not set, so there is no connection to read. It is the key `
            + 'the stored access token is encrypted with -- see server/github-tokens.js.'
        ));
    }

    const owner = options.owner ?? LOCAL_OWNER;
    const tokens = createTokenStore({
        dir: join(REPO_ROOT, 'state', 'connections'),
        key,
    });

    const record = tokens.load(owner);
    if (!record) {
        throw new ForgeError(
            `no GitHub connection is stored for ${owner}. Connect one at `
            + '/github/connect, or pass --owner for a different identity.',
        );
    }

    return { owner, token: record.token };
}

async function studioCommand(options) {
    const { owner, token } = connectionFor(options);

    const result = await studioSession({
        repoRoot: REPO_ROOT,
        workspaceRoot: join(REPO_ROOT, 'workspace'),
        owner,
        source: options.repo,
        token,
        api: createGitHubApi({ token }),
        planPath: options.planPath ?? undefined,
        memoryPath: options.memoryPath,
        milestone: options.milestone,
        /*
         * Prompt 35: when the server starts a session it wants a live log it
         * can tail, and tells us where through the environment rather than a
         * flag -- a path is not something a person types, and a flag would
         * invite one being typed. Empty or unset means no live log, which is
         * every terminal run.
         */
        sessionLogPath: process.env.RETROFORGE_SESSION_LOG || null,
        /*
         * The same conduct block every forge agent gets, quoted from
         * CLAUDE.md by the one function that knows which sections those are.
         * A studio session writes real console C over many sessions, so the
         * language rules and the hard rules are exactly what keep it on the
         * rails -- more so than for a one-shot reskin, not less.
         */
        conduct: extractSections(readFileSync(join(REPO_ROOT, 'CLAUDE.md'), 'utf8')),
        headless: options.headless,
        say: (line) => process.stdout.write(`forge: ${line}\n`),
    });

    process.stdout.write(`\nforge: ${result.milestone}, session ${result.sessionNumber}\n`);
    process.stdout.write(`forge: memory ${result.memoryPath}\n`);
    if (result.logPath) {
        process.stdout.write(`forge: log ${result.logPath}\n`);
    }

    /*
     * SAID OUT LOUD, both ways. The agent's verdict decides what PLAN.md says
     * and therefore what the next session believes, so an operator reading one
     * screen of output should not have to open the pull request to find out
     * whether the milestone closed.
     */
    if (result.acceptanceMet === true) {
        process.stdout.write(`forge: ${result.milestone} is marked done\n`);
    } else if (result.acceptanceMet === false) {
        process.stdout.write(
            `forge: ${result.milestone} is marked in progress -- the agent says its `
            + 'acceptance is not met yet\n',
        );
    } else {
        process.stdout.write(
            `forge: ${result.milestone} has no verdict from this session, so it is left `
            + 'as it was\n',
        );
    }

    if (!result.changed) {
        process.stdout.write(`${result.message}\n`);
        /* 1, not 0: nothing went wrong and nothing was delivered either, and a
         * script wants to tell those apart without parsing prose. The same
         * contract taskCommand keeps. */
        return 1;
    }

    /* Last line is the pull request URL and nothing else, so `| tail -1` is
     * usable -- the contract every path here keeps. */
    process.stdout.write(`${result.pullRequest.url}\n`);
    return 0;
}

/*
 * THE LAST STEP OF THE 60FPS BAR, AND THE ONLY ONE A PERSON HAS TO TAKE.
 *
 * It needs no GitHub connection and no agent: the memory file lives beside the
 * clone on this disk, so filing a measurement is a local write. That is
 * deliberate -- a hardware finding should be recordable from the room the
 * console is in, without a token.
 */
function perfCommand(options) {
    const owner = options.owner ?? LOCAL_OWNER;
    const capture = readCapture(options.capture);

    const planPath = options.planPath ?? PLAN_FILE;
    const memoryPath = options.memoryPath ?? memoryPathFor({
        cloneDir: cloneDirFor({
            workspaceRoot: join(REPO_ROOT, 'workspace'),
            owner,
            fullName: options.repo,
        }),
        planPath,
    });

    const memory = readMemory(memoryPath);
    const now = new Date();

    const written = appendEntry(memoryPath, {
        kind: 'measurement',
        ref: now.toISOString().slice(0, 10),
        when: now.toISOString(),
        summary: `A frame capture from real hardware, filed from ${options.capture}.`,
        notes: [{
            kind: 'hardware',
            text: describeCapture(capture, { when: now.toISOString().slice(0, 10) }),
        }],
    }, { project: options.repo });

    process.stdout.write(`forge: ${describeCapture(capture)}\n`);
    process.stdout.write(
        `forge: filed as a hardware finding; the project now has `
        + `${memory.entries.length + 1} memory entr`
        + `${memory.entries.length === 0 ? 'y' : 'ies'}\n`,
    );

    /*
     * THE VERDICT IS THE EXIT CODE, so a script can gate on it without parsing
     * prose -- 0 when the hardware held 60fps and 1 when it did not. Neither is
     * an error: a measurement that says no is a successful measurement, and
     * conflating "the tool failed" with "the frame rate failed" is how a bar
     * stops being believed.
     */
    process.stdout.write(`${written.path}\n`);
    return capture.heldSixty ? 0 : 1;
}

function main() {
    const options = parseArgs(process.argv.slice(2));

    if (options.help) {
        process.stdout.write(`${USAGE}\n`);
        return 0;
    }
    /* Before the prompt check: `list`, `recount` and `review` legitimately
     * have no prompt -- review takes its prompt from the game's own record. */
    if (options.command === 'list') {
        process.stdout.write(`${renderList(listGames(REPO_ROOT))}\n`);
        return 0;
    }
    if (options.command === 'recount') {
        return recountCommand();
    }
    if (options.command === 'review') {
        return reviewCommand(options);
    }
    if (options.command === 'import') {
        /* Async, like `task`, for the same reason -- it may clone and open a
         * pull request. See the comment on that branch. */
        return importCommand(options);
    }
    if (options.command === 'perf') {
        return perfCommand(options);
    }

    if (options.command === 'verify') {
        /* Async for the same reason `task` is: it reads from a terminal. */
        return verifyCommand(options);
    }

    if (options.command === 'studio') {
        return studioCommand(options);
    }

    if (options.command === 'task') {
        /*
         * RETURNS A PROMISE, and it is the only command that does.
         *
         * repoTask is async -- it awaits GitHub -- and main() is synchronous
         * because run.js's forge loop is. Converting the spine to async to
         * accommodate one command would put the orchestration every game goes
         * through inside the diff, which forge/agent-sdk.js's header already
         * declines to do for the same reason. So this branch hands back a
         * promise and the caller at the bottom awaits whatever it gets.
         */
        return taskCommand(options);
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
    /* `task` is the one command that returns a promise; everything else
     * returns a number. Awaiting either keeps main() synchronous. */
    const outcome = main();
    process.exitCode = outcome instanceof Promise ? await outcome : outcome;
} catch (error) {
    /* Named errors are the expected failures -- a prompt that cannot be a
     * directory name, a catalog that will not parse, a game that will not
     * compile after three repairs -- and their messages are written to be read
     * on their own. Anything else keeps its stack, because it is a bug here. */
    if (error instanceof Error && /Error$/.test(error.constructor.name)
        && error.constructor !== Error) {
        process.stderr.write(`forge: ${error.message}\n`);
        /* Most named failures are 1. An error may ask for its own code when
         * the distinction is useful to a script -- forge/import.js's
         * UnknownToolchainError uses 2 for "we cannot build this", which is
         * not the same answer as "it did not compile". */
        process.exitCode = Number.isInteger(error.exitCode) ? error.exitCode : 1;
    } else {
        throw error;
    }
}
