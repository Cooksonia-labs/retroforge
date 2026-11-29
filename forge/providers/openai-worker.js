#!/usr/bin/env node
/*
 * openai-worker.js -- one OpenAI forge session, in its own process.
 *
 *     node forge/providers/openai-worker.js <request.json> <reply.json>
 *
 * Not meant to be run by hand. The twin of forge/sdk-worker.js, and it exists
 * for the identical reason, stated in that file: the session is async and
 * run.js's loop is synchronous, so the asynchrony lives on this side of a
 * process boundary. Keeping the shape the same is deliberate -- a reader who
 * knows one knows the other, and `runOpenaiViaWorker` is `runClaudeViaSdk`
 * with a different script name.
 *
 * It reads the request, runs the loop, and writes forge's fourteen-field
 * result to the reply file. Nothing goes to stdout: the parent reads the file,
 * and a stray line would turn a working session into an unparseable reply.
 *
 * THE KEY ARRIVES IN THE ENVIRONMENT, NEVER IN THE REQUEST FILE. The request
 * is JSON on disk in a temp directory; a credential written there outlives the
 * call if the process dies before its `finally`. `server/metering.js:95`
 * already made this choice for the Anthropic path -- "env, never argv, because
 * argv lands in `ps`" -- and a file is worse than argv, not better.
 */

import { readFileSync, writeFileSync } from 'node:fs';

import { buildGame } from '../exec.js';
import { createArtProvider } from '../art.js';
import { DESCRIBE_GAME, TOOL_NAMES } from '../tools.js';
import { runOpenaiAgent } from './openai.js';

const [requestPath, replyPath] = process.argv.slice(2);

function fail(message) {
    /* Written to the reply file rather than thrown, so the parent reports
     * forge's own sentence instead of a stack trace from a child it spawned. */
    writeFileSync(replyPath, JSON.stringify({ failed: message }));
    process.exit(0);
}

async function main() {
    const request = JSON.parse(readFileSync(requestPath, 'utf8'));
    const {
        gameDir, repoRoot, instructions, readRoots, buildBudget,
        maxUsd, maxTurns, model, systemPromptPath, base, target = null,
    } = request;

    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
        fail('OPENAI_API_KEY is not set in this process\'s environment. The key is '
            + 'passed through the environment and never through the request file.');
        return;
    }

    const result = await runOpenaiAgent({
        gameDir,
        instructions,
        /*
         * The same file every path uses, read here rather than passed through
         * the request so the bytes that reach the model and the sha256 the log
         * records come from one place on disk -- sdk-worker.js's reasoning,
         * unchanged.
         */
        systemPrompt: readFileSync(systemPromptPath, 'utf8'),
        readRoots,
        buildBudget,
        maxUsd,
        maxTurns,
        model,
        apiKey,
        ...(base ? { base } : {}),
        toolNames: TOOL_NAMES,
        describe: DESCRIBE_GAME,
        /*
         * The agent's own compiler, and the same function forge's repair loop
         * calls -- one build entry point, one set of flags, one shape of
         * output. Identical to sdk-worker.js's, so neither provider's agent
         * can compile differently from the other's.
         */
        runBuild: () => {
            const build = buildGame({ gameDir, repoRoot, target });
            return { ok: build.ok, output: build.output };
        },
        /*
         * The art engine, built here for the same reason sdk-worker.js builds
         * it here: this is the process that holds the session, and
         * createArtProvider reads FORGE_ART_PROVIDER from the operator's
         * environment rather than from the agent's request.
         */
        art: createArtProvider({ repoRoot }),
    });

    writeFileSync(replyPath, JSON.stringify(result));
}

main().catch((error) => {
    fail(error?.message ?? String(error));
});
