/*
 * local-routes.js -- the one route a `forge new --local` run calls first.
 *
 * Mode 3 of Prompt 44: the agent runs on the user's own machine, on their own
 * Claude or ChatGPT subscription, and only the BUILD happens here. That split
 * leaves the client needing exactly two things it cannot work out for itself
 * -- the prompt forge would have given the agent, and the files forge would
 * have put in front of it -- and this hands over both. server/local.js does
 * the work; this is the HTTP around it.
 *
 * A TOKEN MAY CALL IT, unlike the key routes next door, and the asymmetry is
 * the same one `GET /api/me/usage` draws: this does not change who pays. A
 * leaked `forge` token used here spends the LEAKER's own subscription on their
 * own machine and uploads the result to a build that is already rate-limited.
 * The credential that bills somebody is managed by a browser session; this is
 * a CLI operation and `forge` is its scope, exactly as `POST /api/forge` is.
 *
 * NO FREE-TIER COUNT, and that is a decision rather than an omission. The free
 * tier counts runs on the HOUSE KEY, because that is the operator's money; a
 * local run spends none of it. What it does cost is one build, and builds are
 * limited on their own terms -- one at a time across the instance, bounded by
 * `maxBuildMinutesPerRun`, refused with `queue_full`. "Compute is compute, and
 * a key cannot buy past it" already covers this mode, so adding a second
 * counter here would charge somebody twice for one run.
 *
 * IT IS STILL RECORDED. forge/ledger.js is the repo's append-only ledger for
 * agent work that is not a house forge, and it is deliberately not wired into
 * the monthly cap -- which is exactly the shape a local run needs. Without a
 * line there, the account page could not say how a user has been forging, and
 * `GET /api/me/usage` would report a free tier untouched by runs that happened.
 */

import { API_CODES } from './codes.js';
import { LocalError, scaffoldForLocal } from './local.js';
import { apiBase, linkFor } from './v1.js';

/**
 * @param {{app: object, repoRoot: string, auth: object, fail: Function,
 *          prepare: Function, deps: object, record?: Function|null,
 *          now?: Function}} options
 */
export function registerLocalRoutes({
    app, repoRoot, auth, fail, prepare, deps, record = null, now = () => new Date(),
}) {
    /*
     * POST /api/forge/local {prompt, target?, template?}
     *   -> {slug, title, target, template, project, instructions,
     *       systemPrompt, files: [{path, base64, mode?}]}
     *
     * ONE REQUEST, NO JOB, NO STREAM -- which is what makes this different
     * from `POST /api/forge` and is worth saying out loud. Nothing is queued
     * because nothing runs here: the answer is the whole answer, and the next
     * request this client makes is to `POST /api/build` with the tree its
     * agent produced.
     */
    app.post('/api/forge/local', (req, res) => {
        const owner = auth.requireUser(req, res, { scope: 'forge' });
        if (!owner) {
            return;
        }

        const { prompt, target = null, template = null } = req.body ?? {};

        let scaffold;
        try {
            scaffold = scaffoldForLocal({
                prompt, repoRoot, target, template, prepare, deps,
            });
        } catch (cause) {
            if (cause instanceof LocalError) {
                fail(res, cause.status, cause.message, {
                    code: cause.status >= 500
                        ? API_CODES.SERVER_ERROR
                        : API_CODES.BAD_REQUEST,
                });
                return;
            }
            /*
             * A template pick or a copy can fail for reasons that are this
             * server's problem -- a missing CUSTOMIZING.md, an unreadable
             * README -- and those arrive as plain errors from forge/. Reported
             * as a 500 with the sentence rather than rethrown, because an
             * unhandled throw in a route handler is a stack trace to a
             * stranger.
             */
            fail(res, 500,
                `this server could not prepare a local scaffold: ${cause.message}`,
                { code: API_CODES.SERVER_ERROR });
            return;
        }

        /*
         * RECORDED BEFORE THE RESPONSE, so a run the client goes on to make is
         * never missing from the ledger -- and a recording failure must not
         * cost the user their scaffold, which is the whole value of the
         * request. Best-effort in that one direction only: it is a counter for
         * a page, not a quota, and nothing is gated on it.
         */
        if (record) {
            try {
                record({
                    repoRoot,
                    entry: {
                        at: now().toISOString(),
                        kind: 'local',
                        owner,
                        slug: scaffold.slug,
                        target: scaffold.target,
                        /*
                         * costUsd and tokens stay NULL, never zero. The agent
                         * ran somewhere this server cannot see, so its cost is
                         * UNMEASURED rather than free -- forge/usage.js's
                         * invariant, and reporting zero would make a local run
                         * look like a run that cost nothing to anybody.
                         */
                        costUsd: null,
                        tokens: null,
                        outcome: 'scaffolded',
                    },
                });
            } catch {
                /* Nothing to say to the caller: their scaffold is fine. */
            }
        }

        res.status(201).json({
            ...scaffold,
            /*
             * WHERE TO SEND THE RESULT, in the response, so the client does
             * not build the URL. cli/new.js's existing rule -- "the URL to
             * download comes in the `done` event, not built here" -- and for
             * its reason: a tenth console, or a moved route, must not need an
             * edit in the published package.
             */
            build: linkFor(apiBase(req), '/api/build'),
        });
    });
}
