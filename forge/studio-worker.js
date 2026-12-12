/*
 * studio-worker.js -- one studio session: a milestone, in a repository, with a
 * memory.
 *
 * The third sibling of sdk-worker.js and repo-worker.js, and a separate file
 * for the same reason the second one is. All three spawn from
 * runClaudeViaSdk and hand off to the same runSdkQuery, so the agent loop, the
 * spend accounting and the tool protocol are shared. What differs is the TOOL
 * SET -- which is precisely the difference agent-sdk.js's header says earns a
 * new worker rather than a flag:
 *
 *   record_note EXISTS HERE AND NOWHERE ELSE. It is the only channel between
 *   one session and the next, and the reason a studio project accumulates
 *   instead of restarting. A game forge has no next session, so offering it
 *   the tool would be offering a promise nothing keeps.
 *
 *   done() REQUIRES AN ACCEPTANCE VERDICT. forge writes it into PLAN.md and
 *   the next session is told what that file says, so this is the one argument
 *   in the whole tool set whose absence has to be a refusal rather than a
 *   default. See DESCRIBE_MILESTONE in tools.js.
 *
 *   run_build DETECTS the toolchain, exactly as repo-worker.js does -- a
 *   studio project is a checkout, and the target is a property of the
 *   repository rather than of the request. Detected per CALL, because the
 *   agent can create the thing that makes a project detectable.
 *
 *   run_playtest EXISTS HERE TOO (Prompt 57). It plays a Godot game headless
 *   with its own self-test and reports what failed, which is the acceptance
 *   line story mode writes into every milestone. Found per call, like the
 *   toolchain, and it refuses without counting when there is no game.
 *
 *   request_art is NOT WIRED, for the same reason it is not in a repo task:
 *   `art: null` is the supported shape and createTools turns it into a tool
 *   that refuses legibly.
 *
 * THE NOTES LEAVE THIS PROCESS AS DATA AND THE PARENT WRITES THEM. Nothing
 * here touches the memory file. That is the same arrangement as git -- "the
 * agent has no git tool, and that is the enforcement" -- and for the same
 * reason twice over: the memory lives OUTSIDE the checkout, which is the only
 * place this process can write; and a memory a model can rewrite is a memory
 * that can lose a hardware finding in a tidy-up.
 */

import { readFileSync, writeFileSync } from 'node:fs';

import { loadSdk, loadZod, runSdkQuery } from './agent-sdk.js';
import { buildGame } from './exec.js';
import { DESCRIBE_MILESTONE, STUDIO_TOOL_NAMES } from './tools.js';
import { runPlaytest } from './playtest.js';
import { detectToolchain } from './toolchain-detect.js';
import { createSessionLog } from './session-log.js';

const [requestPath, replyPath] = process.argv.slice(2);

function fail(message) {
    try {
        writeFileSync(replyPath, JSON.stringify({
            ok: false, output: message, usage: null, cost: null,
        }));
    } catch {
        /* Nowhere to write the reply; stderr below is the only channel left. */
    }
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
}

async function main() {
    const request = JSON.parse(readFileSync(requestPath, 'utf8'));
    const {
        gameDir, repoRoot, instructions, readRoots, buildBudget, maxUsd, model,
        systemPromptPath, sessionLogPath = null, playtestBudget = 0,
    } = request;

    /*
     * THE LIVE LOG IS WRITTEN HERE, IN THE CHILD, because the parent is
     * blocked in spawnSync for the whole session and cannot see a single tool
     * call until it is over. Opening it is best-effort: a session that can
     * work must not be stopped by a log that cannot be written.
     */
    let live = null;
    if (sessionLogPath) {
        try {
            live = createSessionLog({
                path: sessionLogPath,
                startedAt: new Date().toISOString(),
            });
        } catch {
            live = null;
        }
    }

    const [sdk, zod] = await Promise.all([
        loadSdk({ specifier: process.env.FORGE_SDK_MODULE || undefined }),
        loadZod({ specifier: process.env.FORGE_ZOD_MODULE || undefined }),
    ]);

    const result = await runSdkQuery({
        sdk,
        zod,
        /* runSdkQuery's name for "the one directory the agent may write to".
         * Here, as in repo-worker.js, it is the clone. */
        gameDir,
        instructions,
        systemPrompt: readFileSync(systemPromptPath, 'utf8'),
        readRoots,
        buildBudget,
        maxUsd,
        model,

        /* The seventh tool, and the contract that requires a verdict. */
        toolNames: STUDIO_TOOL_NAMES,
        describe: DESCRIBE_MILESTONE,

        /* One line per tool call, flushed, so a browser can tail it. */
        onToolCall: live ? (call) => live.tool(call) : null,

        runBuild: () => {
            const detected = detectToolchain(gameDir);
            if (!detected.ok) {
                return {
                    ok: false,
                    output: 'There is no build this knows how to run for this project.\n'
                        + `${detected.reason}\n\n`
                        + 'Make the change this milestone asks for and stop; a human '
                        + 'reviews the pull request.',
                };
            }
            const build = buildGame({
                gameDir: detected.buildDir,
                repoRoot,
                target: detected.target,
            });
            return {
                ok: build.ok,
                /* The target is in the output because the agent cannot see it
                 * any other way, and "it failed" is a different problem from
                 * "it was built for the wrong console". */
                output: `[${detected.target}, from ${detected.file}]\n${build.output ?? ''}`,
            };
        },

        /*
         * Prompt 57: the play-test loop. The game is found in the CHECKOUT
         * (gameDir), and the script that plays it is QUOVEL's, so it runs from
         * repoRoot -- the same split as run_build above.
         */
        runPlaytest: ({ attempt, budget }) => runPlaytest({
            root: gameDir, repoRoot, attempt, budget,
        }),
        playtestBudget,

        art: null,
    });

    writeFileSync(replyPath, JSON.stringify({
        ...result,
        /*
         * WHICH PIPELINE RAN, said by the process that ran it -- and here it
         * carries more weight than it does for a repo task.
         *
         * `workerPath` is an option, and an option accepted and never
         * forwarded is a silent failure: the call succeeds, the DEFAULT worker
         * runs, and nothing says so. For Prompt 32 the consequence was a
         * stranger's repository handed to a tool set that tries to
         * cross-compile it for a Wii. Here it is worse and quieter -- the
         * default worker has no record_note, so the session would run, finish,
         * open a pull request, and record nothing for the next session. A
         * project that silently stops accumulating is exactly the failure this
         * prompt exists to fix, so the field that proves the right worker ran
         * is asserted rather than assumed.
         */
        pipeline: 'studio',
    }));
}

if (!requestPath || !replyPath) {
    process.stderr.write('usage: node forge/studio-worker.js <request.json> <reply.json>\n');
    process.exitCode = 2;
} else {
    try {
        await main();
    } catch (error) {
        fail(`${error.message}`);
    }
}
