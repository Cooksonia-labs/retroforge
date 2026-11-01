/*
 * repo-worker.js -- one agent session over somebody else's repository.
 *
 * The sibling of sdk-worker.js, and a separate file rather than a flag inside
 * it. Both spawn from runClaudeViaSdk and both hand off to the same
 * runSdkQuery, so the agent loop, the spend accounting and the tool protocol
 * are shared. What differs is the TOOL SET, and that difference is the whole
 * reason Prompt 32 needs its own worker:
 *
 *   run_build DETECTS the toolchain, where sdk-worker.js is told the target by
 *   the forge. Prompt 32 refused to build at all here, on the grounds that
 *   forge "does not know how to build" somebody's own project; Prompt 33's
 *   whole point is that it can work it out, so the refusal is gone and what is
 *   left is a build bound to whatever forge/toolchain-detect.js finds in the
 *   checkout. A project nothing here can build still gets a refusal -- now
 *   carrying the detector's named reason, which is actionable where the old
 *   sentence was not.
 *
 *   request_art is NOT WIRED. The art engine draws sprites for console games.
 *   Passing art: null is already the supported shape -- createTools documents
 *   it and makes the tool refuse with a sentence the agent can act on.
 *
 * WHY NOT A `kind` FIELD IN sdk-worker.js. Because that file is the forge --
 * the product's core path, the one every game anybody has made goes through.
 * A branch inside it to serve a different pipeline is a change to the thing
 * that works in order to add a thing that does not yet. Forty lines here
 * leaves the forge untouched.
 *
 * NO GIT TOOL, AND THAT IS THE POINT. The agent cannot commit, branch, push or
 * reach a remote, because none of those are among the tools it is given. "The
 * agent only ever works on agent/<task> branches" is therefore not a rule it
 * is asked to follow -- it is a thing it has no means to break. forge/git.js
 * does every git operation, from the parent process, after the session ends.
 */

import { readFileSync, writeFileSync } from 'node:fs';

import { loadSdk, loadZod, runSdkQuery } from './agent-sdk.js';
import { buildGame } from './exec.js';
import { DESCRIBE_CHANGE } from './tools.js';
import { detectToolchain } from './toolchain-detect.js';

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
        systemPromptPath,
    } = request;

    const [sdk, zod] = await Promise.all([
        loadSdk({ specifier: process.env.FORGE_SDK_MODULE || undefined }),
        loadZod({ specifier: process.env.FORGE_ZOD_MODULE || undefined }),
    ]);

    const result = await runSdkQuery({
        sdk,
        zod,
        /*
         * `gameDir` is runSdkQuery's name for "the one directory the agent may
         * write to". Here it is the clone. The name is not changed because
         * changing it would mean editing the shared agent loop to make this
         * file read better, which is the wrong direction -- forge/jail.js
         * calls the same thing a root and treats it identically.
         */
        gameDir,
        instructions,
        systemPrompt: readFileSync(systemPromptPath, 'utf8'),
        readRoots,
        buildBudget,
        maxUsd,
        model,

        /*
         * REAL SINCE PROMPT 33, and this replaces a refusal that said forge
         * "does not know how to build it". It does now: the toolchain is
         * detected from the checkout and handed to the one build entry point.
         *
         * Detected per CALL rather than once at startup, because the agent can
         * CREATE the thing that makes a project detectable -- adding the
         * Makefile, or the include line that names the rules file. A target
         * resolved before the session began would still be refusing a build
         * the agent had just made possible.
         *
         * The refusal remains for a checkout nothing here can build, and it is
         * now the detector's own named reason rather than a generic sentence --
         * "none of the toolchain markers this recognises; looked for ..." tells
         * the agent something it can act on, which the old message did not.
         */
        runBuild: () => {
            const detected = detectToolchain(gameDir);
            if (!detected.ok) {
                return {
                    ok: false,
                    output: `There is no build this knows how to run for this project.\n`
                        + `${detected.reason}\n\n`
                        + 'Make the change that was asked for and stop; a human reviews '
                        + 'the pull request.',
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

        /* See the header: null is the supported "no art engine" shape, and
         * createTools turns it into a tool that refuses legibly. */
        art: null,

        /*
         * done() RECORDS rather than writes, and this is not cosmetic.
         *
         * The game contract writes description.md into the agent's write root.
         * Here that root is a CLONE of somebody's repository, and
         * forge/repo-task.js commits with `git add --all` -- so a successful
         * done() would put a Retro Forge description.md into their pull
         * request. A live run against a real repository surfaced it, and only
         * because the stub's description was too short to pass the word count:
         * the bug was one longer sentence away from shipping.
         *
         * It also stops asking for "player-facing prose describing the game as
         * it is now", which is not a sentence anybody can write about a change
         * to a build script.
         */
        describe: DESCRIBE_CHANGE,
    });

    writeFileSync(replyPath, JSON.stringify({
        ...result,
        /*
         * WHICH PIPELINE RAN, said by the process that ran it.
         *
         * runClaudeViaSdk returns `{...reply}`, so this reaches the caller and
         * the log. It is here for two reasons and both are real:
         *
         * A task record that cannot say whether it went through the game
         * pipeline or the repository one is a record that cannot explain its
         * own tool set, and "why did run_build refuse" is exactly the question
         * somebody asks six weeks later.
         *
         * And it makes the forwarding of `workerPath` checkable. An option
         * accepted and never forwarded is a silent failure -- the call
         * succeeds, the default worker runs, nothing says so -- and here the
         * consequence would be a stranger's repository handed to a tool set
         * that tries to cross-compile it for a Wii. Inferring which worker ran
         * from a tool's exit status does not work: both refuse a build in a
         * checkout, for different reasons, and look identical doing it.
         */
        pipeline: 'repo',
    }));
}

if (!requestPath || !replyPath) {
    process.stderr.write('usage: node forge/repo-worker.js <request.json> <reply.json>\n');
    process.exitCode = 2;
} else {
    try {
        await main();
    } catch (error) {
        fail(`${error.message}`);
    }
}
