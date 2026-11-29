/*
 * anthropic.js -- the Anthropic provider: a WRAPPER, not a rewrite.
 *
 * forge has driven Claude two ways since Prompt 20 -- `runClaude` spawns the
 * `claude` binary, `runClaudeViaSdk` calls the agent SDK -- and
 * `test/forge/parity.test.js` proves both produce a BYTE-IDENTICAL game. That
 * is a working, tested pair, and Prompt 44's job is to let a third provider in
 * beside it, not to re-plumb it.
 *
 * So this file moves the wiring rather than rewriting it. The two arrow
 * functions here were `forge/cli.js`'s `makeDeps` and are reproduced exactly,
 * comments and all -- `templatesDir` per target on the headless path,
 * `readRoots`/`buildBudget` on the SDK path. If the parity test still passes
 * after this commit, nothing moved that mattered; that is the whole check.
 *
 * WHY THERE IS NO ANTHROPIC API CALL IN HERE, which is the thing to understand
 * before reading openai.js. There is no Anthropic Messages-API call anywhere
 * in this repo: both paths ride the `claude` CLI's own login, as
 * `forge/exec.js:95-116` and `forge/gate.js:17-30` both record. So the
 * "Anthropic provider" is an agent forge *drives*, and it brings its own tool
 * loop. OpenAI has no equivalent to drive, which is why that provider has to
 * implement the loop itself against forge's own tools.
 *
 * The consequence worth stating: these two are not symmetrical
 * implementations of one interface. They are two things that answer the same
 * question -- "run the agent in this directory and tell me what happened in
 * forge's ten-field contract" -- by completely different means. The contract
 * is the interface; `forge/sdk-result.js` is where it lives.
 */

import { join } from 'node:path';

import { runClaude } from '../exec.js';
import { runClaudeViaSdk } from '../agent-sdk.js';

/** What the log and the console call each path. */
export const HEADLESS_LABEL = 'claude -p';
export const SDK_LABEL = 'agent-sdk';

/**
 * The Anthropic provider.
 *
 * `repoRoot` and `templateRootFor` are parameters rather than imports so this
 * module does not depend on `forge/cli.js` -- which depends on it. Same reason
 * `runBuild` and friends are injected into `run.js`.
 *
 * `runners` is injectable, defaulting to the real pair, for the same reason
 * `run.js` takes `runBuild` and `cli/media.js` takes `spawnImpl`: the
 * arguments this function computes are the ones Prompt 30 got wrong once, and
 * a test that cannot see them can only assert that SOME directory was passed.
 * The parity test proves the real runners still work; this makes the per-target
 * arithmetic assertable for all nine consoles without nine real agent runs.
 *
 * @param {{headless: boolean, repoRoot: string,
 *          templateRootFor: (target: string|null) => string,
 *          maxRepairAttempts: number,
 *          runners?: {headless: Function, sdk: Function}}} input
 * @returns {{name: string, label: string, runAgent: Function}}
 */
export function createAnthropicProvider({
    headless = false,
    repoRoot,
    templateRootFor,
    maxRepairAttempts,
    runners = { headless: runClaude, sdk: runClaudeViaSdk },
}) {
    const runAgent = headless
        ? ({ cwd, instructions, target }) => runners.headless({
            cwd,
            instructions,
            /* PER TARGET since Prompt 30. A PS1 game's shared engine is in
             * templates-ps1/, so granting templates/ would hand the agent the
             * Wii engine -- GRRLIB headers for a machine with no GRRLIB -- and
             * withhold the one it needs. `target` reaches this path for no
             * other reason. */
            templatesDir: join(repoRoot, templateRootFor(target)),
        })
        /* target reaches the SDK path because the agent compiles its own work
         * mid-session through run_build, and it has to compile for the console
         * the game is for. The headless path does not build at all -- Claude
         * Code's own tools do the editing and forge's repair loop does the
         * compiling -- so it needs nothing. */
        : ({ cwd, instructions, target }) => runners.sdk({
            cwd,
            instructions,
            target,
            repoRoot,
            /*
             * READ-ONLY, and only this one directory. The shared engine's
             * headers are the cure for CLAUDE.md's "never code against a
             * libogc signature from memory", so the agent must reach them --
             * but a sibling template is somebody else's game and the repo root
             * is not its business. Compare --headless, where --add-dir grants
             * WRITE access to all of templates/.
             */
            readRoots: [join(repoRoot, templateRootFor(target), 'common')],
            /* The same number of compiles the headless path gets, so neither
             * path can out-iterate the other. */
            buildBudget: maxRepairAttempts + 1,
        });

    return {
        name: 'anthropic',
        label: headless ? HEADLESS_LABEL : SDK_LABEL,
        runAgent,
    };
}
