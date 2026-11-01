/*
 * repo-worker.js -- one agent session over somebody else's repository.
 *
 * The sibling of sdk-worker.js, and a separate file rather than a flag inside
 * it. Both spawn from runClaudeViaSdk and both hand off to the same
 * runSdkQuery, so the agent loop, the spend accounting and the tool protocol
 * are shared. What differs is the TOOL SET, and that difference is the whole
 * reason Prompt 32 needs its own worker:
 *
 *   run_build is REFUSED, not absent. sdk-worker.js wires it to
 *   buildGame({target}), which runs a Wii or GBA cross-compiler in Docker over
 *   the directory it is given. Pointed at a user's own repository that is at
 *   best meaningless and at worst destructive -- it would write build/ and
 *   dist/ into their checkout, which the agent would then commit. So the tool
 *   exists and explains itself, because forge/tools.js's own header makes the
 *   case: "a tool that is absent on some runs and present on others is the
 *   worst of both -- the agent cannot tell which it is in."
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
import { DESCRIBE_CHANGE } from './tools.js';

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
        gameDir, instructions, readRoots, buildBudget, maxUsd, model, systemPromptPath,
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

        runBuild: () => ({
            ok: false,
            output: 'There is no build step for a repository task. This is somebody\'s '
                + 'own project, not a console game, and forge does not know how to build '
                + 'it. Make the change they asked for and stop; a human reviews the pull '
                + 'request.',
        }),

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
