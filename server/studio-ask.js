/*
 * studio-ask.js -- POST /api/v1/studio/ask: the agent half of the loop.
 *
 * The prompt's item 3 is that the loop closes BOTH ways -- edit by hand and
 * rebuild, or select code and ask the agent to change it -- and that both
 * land as ordinary commits side by side. The hand half is
 * PUT /api/v1/studio/file; this is the other one.
 *
 * QUEUED AND STREAMED, NOT HELD OPEN. It spawns `node forge/ask.js` the way a
 * build spawns `forge/cli.js import`, so the answer is a build id and a
 * stream URL and the browser watches it the same way it watches a build. The
 * alternative that already existed -- POST /api/github/task -- holds ONE
 * synchronous HTTP request open for up to thirty minutes, which is not
 * something a browser, a proxy or a person will sit through.
 *
 * WHAT STOPS IT SPENDING THE OPERATOR'S MONEY, and the answer is NOT the
 * monthly cap -- which is what the first version of this route did, until
 * reading what that cap actually sums corrected it.
 *
 *   - Each ask carries its own ceiling, forge/ask.js's ASK_MAX_USD, which the
 *     SDK enforces by STOPPING the session rather than by asking it nicely.
 *     That is the real limit and it is per-ask.
 *   - Every ask is recorded in the session ledger, so "what has this instance
 *     spent on the editor this month" has an answer. An unanswerable question
 *     is how a bill becomes a surprise.
 *
 * WHY NOT monthlySpendCapUsdCents. `spentThisMonthCents` sums GAME records --
 * it takes the games list, not the ledger -- and forge/ledger.js states the
 * decoupling as a product decision in its own words: that cap pauses the
 * whole instance, and "one operator's long project should not pause forging
 * for strangers". The converse is what a cap here would do: strangers forging
 * games would pause the operator's own editor, which is backwards. A test
 * already asserts queue.js and admin.js do not import the ledger; wiring the
 * cap the other way round would have been the same mistake facing the other
 * direction.
 *
 * THE FREE-TIER DAILY COUNTER does not apply either, and for a plainer
 * reason: it counts "N forge runs per day" and a forge run produces a GAME.
 * Spending one of somebody's five daily games on "rename this variable" would
 * make the editor unusable and would stop the number on the pricing page
 * describing what it counts.
 */

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { cloneFor, studioFile } from './studio-clone.js';
import { API_CODES } from './codes.js';

/** The longest prompt an ask accepts. A paragraph, not a design document. */
export const MAX_ASK_PROMPT = 2000;

/**
 * The longest selection sent with it.
 *
 * Generous enough for a function and short enough that the instruction cannot
 * become the whole file by another route -- the agent has `read_file` and
 * does not need the file pasted to it.
 */
export const MAX_ASK_SELECTION = 20_000;

/**
 * Registers the route.
 *
 * `spawnAsk` is injected for the reason every other spawn here is: a route
 * test should not need an Anthropic key, a worker process or thirty seconds.
 */
export function registerStudioAskRoute({
    app, repoRoot, auth, queue, fail, jsonBody,
    spawnAsk, newBuildId, logFor, buildVerdict, linkFor, apiBase, remember,
}) {
    app.post('/api/studio/ask', ...(jsonBody ? [jsonBody] : []), (req, res) => {
        const who = auth.requireUser(req, res, { scope: 'forge' });
        if (!who) {
            return;
        }

        const { prompt, selection = null, from = null, to = null } = req.body ?? {};
        if (typeof prompt !== 'string' || prompt.trim() === '') {
            fail(res, 400, 'say what to change: send a "prompt" string.',
                { code: API_CODES.BAD_REQUEST });
            return;
        }
        if (prompt.length > MAX_ASK_PROMPT) {
            fail(res, 400,
                `that prompt is ${prompt.length} characters, over the `
                + `${MAX_ASK_PROMPT}-character limit for one ask.`,
                { code: API_CODES.BODY_TOO_LARGE });
            return;
        }
        if (selection !== null && typeof selection !== 'string') {
            fail(res, 400, 'a "selection" is text, or absent.',
                { code: API_CODES.BAD_REQUEST });
            return;
        }
        if (typeof selection === 'string' && selection.length > MAX_ASK_SELECTION) {
            fail(res, 400,
                `that selection is ${selection.length} characters, over the `
                + `${MAX_ASK_SELECTION}-character limit. The agent can read the `
                + 'file itself; send the part you are asking about.',
                { code: API_CODES.BODY_TOO_LARGE });
            return;
        }

        /* The clone and the file, through the SAME jail the read and write
         * routes use. An ask names a file, so the path is checked even though
         * the agent is what opens it. */
        let resolved;
        try {
            resolved = studioFile({ repoRoot, who, req, from: req.body });
        } catch (cause) {
            fail(res, 400, String(cause.message ?? cause), { code: API_CODES.BAD_REQUEST });
            return;
        }

        const id = newBuildId();
        const log = logFor(repoRoot, who, id);
        const request = join(repoRoot, 'workspace', 'builds', `${id}.ask.json`);

        try {
            writeFileSync(request, JSON.stringify({
                dir: resolved.dir,
                repoRoot,
                path: resolved.wanted,
                from, to, selection,
                prompt,
                /* For the ledger row the child writes: a cost with no owner
                 * is a number nobody can act on. */
                owner: who,
                repo: String(req.body?.repo ?? ''),
            }));
        } catch (cause) {
            fail(res, 500, `the request could not be written: ${cause.message}`,
                { code: API_CODES.SERVER_ERROR });
            return;
        }

        try {
            const { position } = queue.enqueueBuild({
                id,
                owner: who,
                target: null,
                /*
                 * No artefacts: an ask edits files, it does not produce a
                 * package. Null rather than a directory so the done event
                 * reports nothing to download instead of an empty list that
                 * reads as a failed build.
                 */
                artifactsAt: null,
                spawn: () => spawnAsk({ repoRoot, request, log }),
                decide: buildVerdict,
            });
            remember({ owner: who, id });

            res.status(201).json({
                id,
                position,
                path: resolved.wanted,
                stream: linkFor(apiBase(req), `/api/build/${id}/stream`),
                build: linkFor(apiBase(req), `/api/build/${id}`),
            });
        } catch (cause) {
            fail(res, cause.status ?? 500, cause.message,
                { code: cause.code ?? API_CODES.SERVER_ERROR });
        }
    });
}

/** `node forge/ask.js <request.json>`, separated so a test can assert it. */
export function askArgv({ request }) {
    return ['forge/ask.js', request];
}
