#!/usr/bin/env node
/*
 * art-worker.js -- one image request, in its own process.
 *
 *     node forge/art-worker.js <request.json> <reply.json>
 *
 * Not meant to be run by hand. forge/art.js spawns it for the same reason
 * agent-sdk.js spawns sdk-worker.js: every provider is async and run.js's
 * loop is synchronous, so the asynchrony lives on this side of a process
 * boundary rather than turning the whole pipeline inside out.
 *
 * It fetches, downloads, and writes the raw image where the parent asked.
 * It does NOT resize, quantise or check anything -- scripts/art-retrofit.sh
 * owns all of that, and a second implementation of the power-of-two rule is
 * exactly the kind of thing that drifts.
 *
 * Failures go into the reply file rather than up as a stack trace, so the
 * parent can report forge's own sentence and fall back to the procedural
 * generator. A missing key is a normal outcome here, not a crash.
 */

import { writeFileSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

import { ArtProviderError, HTTP_PROVIDERS } from './art-providers.js';

const [requestPath, replyPath] = process.argv.slice(2);

/*
 * Write the answer and LEAVE, rather than returning and hoping the event
 * loop drains.
 *
 * fetch keeps its connections in a pool, and a pooled socket is a live
 * handle: the first version of this returned normally after a successful
 * download and the process simply never exited. The parent uses spawnSync,
 * so "never exits" means the whole forge run blocks until the script
 * timeout -- ten minutes of nothing, for a request that had already
 * succeeded.
 *
 * Exiting explicitly is safe here because the only output that matters is
 * the reply file and it is written synchronously before the call.
 */
function finish(payload, code) {
    writeFileSync(replyPath, JSON.stringify(payload));
    process.exit(code);
}

function fail(message) {
    finish({ failed: message }, 1);
}

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function download(url, transport) {
    const response = await transport(url);
    if (!response?.ok) {
        throw new ArtProviderError(`downloading the image failed (HTTP ${response?.status})`);
    }
    return Buffer.from(await response.arrayBuffer());
}

async function main() {
    const request = JSON.parse(readFileSync(requestPath, 'utf8'));
    const provider = HTTP_PROVIDERS[request.provider];
    if (!provider) {
        fail(`unknown art provider: ${request.provider}`);
        return;
    }

    const result = await provider({
        request,
        env: process.env,
        transport: fetch,
        sleep,
        uuid: randomUUID,
    });

    let bytes;
    if (result.imageBase64) {
        bytes = Buffer.from(result.imageBase64, 'base64');
    } else if (result.imageUrl) {
        bytes = await download(result.imageUrl, fetch);
    } else {
        fail('the provider returned no image');
        return;
    }

    if (bytes.length === 0) {
        fail('the provider returned an empty image');
        return;
    }

    writeFileSync(request.rawPath, bytes);
    finish({ ok: true, bytes: bytes.length, provider: request.provider }, 0);
}

main().catch((error) => {
    /* ArtProviderError messages are written to be read by a person; anything
     * else is a bug and keeps its own text. */
    fail(error instanceof ArtProviderError ? error.message : `${error}`);
});
