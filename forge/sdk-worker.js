#!/usr/bin/env node
/*
 * sdk-worker.js -- one agent session, in its own process.
 *
 *     node forge/sdk-worker.js <request.json> <reply.json>
 *
 * Not meant to be run by hand. agent-sdk.js spawns it because `query()` is an
 * async generator and run.js's loop is synchronous; the reasoning for keeping
 * the asynchrony on this side of a process boundary is in that file's header.
 *
 * It reads the request, runs the session, and writes forge's ten-field result
 * to the reply file. It writes nothing to stdout, because the SDK's own child
 * process writes there and the two would interleave.
 *
 * Both module specifiers are overridable by environment variable so the whole
 * round trip -- spawn, request, tools, reply -- can be tested against a fake
 * SDK, with no package installed and no credential. That is a stronger test
 * than an in-process fake: it exercises the real process boundary.
 */

import { readFileSync, writeFileSync } from 'node:fs';

import { buildGame, runScript } from './exec.js';
import { loadSdk, loadZod, runSdkQuery } from './agent-sdk.js';
import { createArtProvider } from './art.js';

const [requestPath, replyPath] = process.argv.slice(2);

function fail(message) {
    /* Written to the reply file rather than thrown, so the parent reports
     * forge's own message instead of a node stack trace. */
    writeFileSync(replyPath, JSON.stringify({ failed: message }));
    process.exitCode = 1;
}

async function main() {
    const request = JSON.parse(readFileSync(requestPath, 'utf8'));
    const {
        gameDir, repoRoot, instructions, readRoots, buildBudget, maxUsd, model,
        systemPromptPath, target = null,
    } = request;

    const [sdk, zod] = await Promise.all([
        loadSdk({ specifier: process.env.FORGE_SDK_MODULE || undefined }),
        loadZod({ specifier: process.env.FORGE_ZOD_MODULE || undefined }),
    ]);

    const result = await runSdkQuery({
        sdk,
        zod,
        gameDir,
        instructions,
        /*
         * The same file both paths use. Read here rather than passed through
         * the request so the bytes that reach the model and the sha256 the log
         * records come from one place on disk.
         */
        systemPrompt: readFileSync(systemPromptPath, 'utf8'),
        readRoots,
        buildBudget,
        maxUsd,
        model,
        /*
         * The agent's own compiler, and the same function forge's repair loop
         * calls -- one build entry point, one set of flags, one shape of
         * output. run_build keeps only {ok, output}; the artifactPath is forge's
         * business, not the agent's.
         */
        runBuild: () => {
            const build = buildGame({ gameDir, repoRoot, target });
            return { ok: build.ok, output: build.output };
        },
        /*
         * The art engine. Built here, in the worker, because this is already
         * the process that holds the session -- and because createArtProvider
         * reads FORGE_ART_PROVIDER, which must come from the environment the
         * operator set rather than from the request, since which engine draws
         * the sprites is their decision and not the agent's.
         *
         * A misconfigured FORGE_ART_PROVIDER throws here, before any spend,
         * which is the right moment to find out.
         */
        art: createArtProvider({
            repoRoot,
            runScript,
            say: (line) => process.stderr.write(`${line}\n`),
        }),
    });

    writeFileSync(replyPath, JSON.stringify(result));
}

if (!requestPath || !replyPath) {
    process.stderr.write('usage: node forge/sdk-worker.js <request.json> <reply.json>\n');
    process.exitCode = 2;
} else {
    try {
        await main();
    } catch (error) {
        fail(`${error.message}`);
    }
}
