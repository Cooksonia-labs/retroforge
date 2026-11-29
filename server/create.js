/*
 * create.js -- the three routes that spend money.
 *
 * Split out of app.js, which was at the repo's 500-line limit, on the seam
 * Prompt 26 put there: POST /api/forge, POST /api/games/:slug/remix and
 * POST /api/surprise are now the only routes that require a signed-in user,
 * consume a quota, and stamp an owner onto something permanent. Everything
 * left in app.js reads.
 *
 * The seam is not just about line count. These three share four things that
 * no read route has, and having them in one file is what keeps them the same:
 *
 *   1. requireUser -- all three refuse an anonymous caller, because all three
 *      cost real money and the record they write has to say whose it is.
 *   2. The forge-time visibility default. PRIVATE, from the prompt's own
 *      words, and defaulted HERE rather than in forge/ or game-json.js: a
 *      record written without the field means "forged before this existed",
 *      which is a different thing from "somebody chose private", and only
 *      this layer knows which it is looking at.
 *   3. Ownership is never inherited. A remix and a surprise both read a
 *      parent, and neither takes anything from it but the template.
 *   4. QueueError's status is passed through, never re-derived.
 */

import { existsSync } from 'node:fs';

import { gameDir, isValidSlug } from './games.js';
import {
    KEY_BYOK, KEY_HOUSE, TARGET_DEFAULT, listGames, normaliseTargets, readGameJson,
} from '../forge/game-json.js';
import { loadMutations } from '../forge/mutations.js';
import { noSurpriseReason, pickSurprise } from '../forge/surprise.js';
import { KEY_PROVIDERS } from './byok.js';
import { QueueError } from './queue.js';
import {
    DEFAULT_VISIBILITY, VISIBILITY, canList, canReach, isVisibility, ownership,
} from './visibility.js';
import { API_CODES } from './codes.js';
import { apiBase, linkFor } from './v1.js';

/*
 * THE `forge` SCOPE GUARDS ALL THREE ROUTES HERE.
 *
 * Every one of them spends real money -- a forge, a remix and a surprise are
 * the same agent run with different prompts -- so a token that was not
 * granted `forge` must not reach any of them. All three were unguarded until
 * an end-to-end test caught the sibling omission on the publish route; a
 * scope that is granted, shown on the approval page and checked nowhere is a
 * promise the product does not keep.
 *
 * A browser session is unaffected: see server/auth.js, where a scope narrows
 * a credential living in a file on somebody's laptop rather than describing
 * a person.
 */
/**
 * Registers the three creation routes.
 *
 * @param {{
 *   app: object, repoRoot: string, queue: object, auth: object,
 *   fail: Function,
 * }} input
 */
export function registerCreateRoutes({
    app, repoRoot, queue, auth, fail,
    /* Prompt 37: the BYOK store, or null when no key is configured. */
    byok = null,
    /*
     * Whether an owner id is the operator's -- auth.js's own allowlist, by
     * reference rather than copied, so "the operator" cannot come to mean
     * two different things in two files. The monthly cap does not pause
     * these accounts. Defaults to "nobody is", which is the direction that
     * cannot accidentally exempt a stranger.
     */
    isOwnerId = () => false,
}) {
    /**
     * Who is paying for this run.
     *
     * RESOLVED HERE, NEVER SENT BY THE CLIENT. A request that could name its
     * own keySource would be a request that could opt out of the free tier's
     * counter by typing one word, which is the whole of the metering.
     *
     * A BROKEN KEY FALLS BACK TO THE HOUSE rather than refusing the forge,
     * and that is the one judgement call in this function. byok.describe()
     * reports `broken` for a record that will not decrypt -- a rotated
     * RETROFORGE_TOKEN_KEY, most likely -- and the alternatives were to
     * refuse the run or to try the key and let the agent fail twenty minutes
     * in. Falling back costs the operator one free-tier run and tells the
     * user through GET /api/v1/me/key, which already reports `broken`.
     * Refusing would lock somebody out of a product they can still use.
     */
    function paymentFor(owner) {
        const isOwner = isOwnerId(owner);
        if (!byok) {
            return { keySource: KEY_HOUSE, isOwner };
        }
        /*
         * EVERY PROVIDER, not just the default one. Prompt 37 asked
         * `byok.describe(owner)` -- which answers for Anthropic alone -- and
         * since Prompt 44 a user may have only an OpenAI key. That question
         * would have answered "no key", put the run on the HOUSE key, and
         * counted it against the free tier: the operator billed for a run the
         * user had already paid to make, with the user's own key sitting
         * unused on disk and nothing anywhere saying so.
         *
         * WHICH key is not decided here. server/queue.js:keyFor resolves that
         * at spawn time, twenty minutes later, from the same list in the same
         * order -- because a key removed while a job waited must not still be
         * spent. This function answers one question: is there a usable key of
         * the user's own at all.
         */
        const described = byok.describeAll(owner);
        const usable = KEY_PROVIDERS.some(
            (name) => described[name]?.byok && !described[name]?.broken,
        );
        return {
            keySource: usable ? KEY_BYOK : KEY_HOUSE,
            isOwner,
        };
    }

    /* The queue knows whether a refusal is the caller's fault, a collision,
     * a quota or back-pressure; this file does not re-derive it. */
    const passThrough = (res, cause) => {
        if (cause instanceof QueueError) {
            fail(res, cause.status, cause.message,
                cause.slug ? { slug: cause.slug, code: cause.code } : { code: cause.code });
            return true;
        }
        return false;
    };

    /*
     * The level this request asked for, or the default, or a refusal.
     *
     * Validated here as well as in the queue because this is the layer that
     * can tell "absent" from "wrong": an absent field means take the default,
     * a wrong one means say so. The queue sees only the resolved value.
     */
    function chosenVisibility(body) {
        const asked = body?.visibility;
        if (asked === undefined || asked === null) {
            /*
             * "chosen at forge time, PRIVATE BY DEFAULT". The constant lives
             * in visibility.js beside LEGACY_VISIBILITY, because the pair is
             * the point: one is a choice being made, the other is what an old
             * record MEANS, and keeping them apart in two files is how they
             * drift into one. game-json.js deliberately defaults neither --
             * a missing field there predates the field.
             */
            return { visibility: DEFAULT_VISIBILITY };
        }
        if (!isVisibility(asked)) {
            return {
                error: `visibility must be one of ${VISIBILITY.join(', ')}`,
            };
        }
        return { visibility: asked };
    }

    /*
     * The console this request asked for, or the default, or a refusal.
     *
     * The same shape as chosenVisibility above and for the same reason -- this
     * is the layer that can tell "absent" from "wrong" -- but the default
     * comes from game-json.js rather than from a server-side policy constant,
     * and that difference is the whole distinction between these two fields.
     * "Private by default" is a RULE about what a forge over HTTP should
     * choose, so it lives here. "Absent means wii" is a FACT about records
     * written before there was a second console, so it lives with the record.
     * A second DEFAULT_TARGET here would be a policy where there is none.
     */
    function chosenTargets(body) {
        /*
         * ONE OR MORE CONSOLES, and BOTH KEYS ACCEPTED. `targets` is what the
         * multi-select picker sends; `target` is what every client written
         * before Prompt 46 sends, including the published cli/ package, which
         * a stranger has already npm-installed and will not upgrade because
         * the server did. Refusing the old key would break them for no gain.
         *
         * normaliseTargets does the deciding, so this route, the forge CLI and
         * the MCP server refuse the same strings with the same words -- a
         * check written out per surface is how `nintendo-64` ends up accepted
         * on one and refused on another.
         *
         * REFUSED HERE, BEFORE ANYTHING IS ENQUEUED, which is requirement 2's
         * "never fails late". A bad console must cost nothing: no queue slot,
         * no directory, no container.
         */
        const asked = body?.targets ?? body?.target;
        if (asked === undefined || asked === null) {
            return { targets: [TARGET_DEFAULT] };
        }
        const picked = normaliseTargets(asked);
        if (picked.error) {
            return { error: picked.error };
        }
        return { targets: picked.targets };
    }

    /*
     * POST /api/forge {prompt, template?, target?, visibility?} -> {slug}
     *
     * Enqueues and returns immediately. A forge takes 5-25 minutes, so there
     * is no version of this that waits for the answer -- the slug is the
     * handle, and /api/forge/:slug/stream is where the answer arrives.
     */
    app.post('/api/forge', (req, res) => {
        const owner = auth.requireUser(req, res, { scope: 'forge' });
        if (!owner) {
            return;
        }
        const { prompt, template = null } = req.body ?? {};
        const { visibility, error } = chosenVisibility(req.body);
        if (error) {
            fail(res, 400, error, { code: API_CODES.BAD_REQUEST });
            return;
        }
        const { targets, error: badTarget } = chosenTargets(req.body);
        if (badTarget) {
            fail(res, 400, badTarget, { code: API_CODES.BAD_REQUEST });
            return;
        }

        try {
            /*
             * ONE enqueue() FOR THE WHOLE MULTI-TARGET RUN, which is
             * requirement 1's "counts as ONE forge run against the daily cap".
             *
             * That requirement needs no counter and no code: server/queue.js
             * DERIVES the daily count from on-disk records plus in-flight
             * forge jobs. So it holds precisely as long as a multi-target run
             * stays one enqueue() writing one game.json -- and would break
             * SILENTLY if this were ever a loop, multiplying the count by the
             * number of consoles picked.
             */
            const { slug, position } = queue.enqueue({
                prompt, template, targets, target: targets[0], owner, visibility,
                ...paymentFor(owner),
            });
            res.status(201).json({
                slug,
                position,
                visibility,
                targets,
                /* The primary, for clients written before Prompt 46 -- the
                 * published cli/ reads this key. */
                target: targets[0],
                stream: linkFor(apiBase(req), `/api/forge/${slug}/stream`),
                game: linkFor(apiBase(req), `/api/games/${slug}`),
            });
        } catch (cause) {
            if (passThrough(res, cause)) {
                return;
            }
            throw cause;
        }
    });

    /*
     * POST /api/games/:slug/remix {prompt, visibility?}
     *
     * The parent is checked HERE rather than left to forge. prepareFromParent
     * refuses four ways, but it refuses inside the child twenty minutes
     * later, where the refusal becomes a run that left no record -- reported
     * as `interrupted`, which is a bad answer to "that game cannot be
     * remixed". The checks below are the same four, run before anything is
     * spawned, and they carry forge's own sentences so the two cannot drift
     * into saying different things.
     *
     * Note what is NOT required: success. A failed parent is remixable, and
     * one really was -- give-the-smoke-test-two-extra-lanes descends from the
     * deliberate-failure game. All that is needed is a readable record naming
     * a template.
     *
     * And note what the parent does NOT confer. "A remix of someone's public
     * game is the remixer's own and starts private too", so the child's owner
     * is the caller and its visibility is the caller's choice or the default.
     * The parent's own level is read only to decide whether this caller may
     * see it at all.
     */
    app.post('/api/games/:slug/remix', (req, res) => {
        const owner = auth.requireUser(req, res, { scope: 'forge' });
        if (!owner) {
            return;
        }
        const parent = req.params.slug;
        const { prompt } = req.body ?? {};
        const { visibility, error: badLevel } = chosenVisibility(req.body);
        if (badLevel) {
            fail(res, 400, badLevel, { code: API_CODES.BAD_REQUEST });
            return;
        }

        if (!isValidSlug(parent)) {
            fail(res, 404, 'no such game', { code: API_CODES.NOT_FOUND });
            return;
        }
        const dir = gameDir(repoRoot, parent);
        if (!existsSync(dir)) {
            fail(res, 404, 'no such game', { code: API_CODES.NOT_FOUND });
            return;
        }

        const { record, error } = readGameJson(dir);

        /*
         * BEFORE the four record checks below, and that order is the point.
         * Those four answer with graded 409s that describe the parent's state
         * -- unreadable, recordless, templateless -- which together make a
         * precise oracle over a game the caller may not be allowed to know
         * exists. The same 404 as a missing directory comes first.
         *
         * An UNLISTED parent is remixable: a link is all unlisted requires,
         * and somebody who was given one can build on it.
         */
        if (!canReach(ownership({ record, job: queue.job(parent) }), owner)) {
            fail(res, 404, 'no such game', { code: API_CODES.NOT_FOUND });
            return;
        }

        if (error) {
            fail(res, 409, `"${parent}" has a game.json that is ${error}`,
                { slug: parent, code: API_CODES.SLUG_TAKEN });
            return;
        }
        if (!record) {
            fail(res, 409,
                `"${parent}" was forged before games kept a record, so forge cannot tell `
                + 'which template it came from. Forge it again from its own description '
                + 'and remix the new one.',
                { slug: parent, code: API_CODES.SLUG_TAKEN });
            return;
        }
        if (!record.template) {
            fail(res, 409, `"${parent}" does not say which template it came from`,
                { slug: parent, code: API_CODES.SLUG_TAKEN });
            return;
        }

        /*
         * CONSOLES ARE OPTIONAL HERE AND INHERITED WHEN ABSENT -- requirement
         * 4, "remixes inherit the parent's targets, editable".
         *
         * The inheriting itself is forge/prepare.js's: prepareFromParent reads
         * targetsOf(record), which handles a parent forged before there was a
         * choice. So this route's job is only to VALIDATE an override and pass
         * it on -- and to stay silent when there is none, because a default
         * supplied here would quietly override the parent rather than inherit
         * from it.
         */
        let targets = null;
        if (req.body?.targets !== undefined || req.body?.target !== undefined) {
            const picked = normaliseTargets(req.body.targets ?? req.body.target);
            if (picked.error) {
                fail(res, 400, picked.error);
                return;
            }
            targets = picked.targets;
        }

        try {
            const { slug, position } = queue.enqueue({
                prompt, parent, owner, visibility, ...paymentFor(owner),
                ...(targets ? { targets, target: targets[0] } : {}),
            });
            res.status(201).json({
                slug,
                parent,
                position,
                visibility,
                /* Only when overridden. Echoing the parent's list back would
                 * claim this route resolved it, and it did not -- the preparer
                 * does, after the job is picked up. */
                ...(targets ? { targets } : {}),
                stream: linkFor(apiBase(req), `/api/forge/${slug}/stream`),
                game: linkFor(apiBase(req), `/api/games/${slug}`),
            });
        } catch (cause) {
            if (passThrough(res, cause)) {
                return;
            }
            throw cause;
        }
    });

    /*
     * POST /api/surprise -- one random game, one random twist.
     *
     * The two no-pick cases are 409s with different sentences, because "there
     * is nothing here that can be remixed" and "every twist has been tried"
     * look identical from the outside -- a button that does nothing -- and
     * need completely different things done about them. Prompt 26 adds a
     * third: "the only games here are other people's".
     */
    app.post('/api/surprise', (req, res) => {
        const owner = auth.requireUser(req, res, { scope: 'forge' });
        if (!owner) {
            return;
        }
        const { visibility, error } = chosenVisibility(req.body);
        if (error) {
            fail(res, 400, error, { code: API_CODES.BAD_REQUEST });
            return;
        }

        const games = listGames(repoRoot);

        /*
         * TWO DIFFERENT SETS OVER ONE LISTING, and conflating them is a real
         * bug rather than a tidy-up.
         *
         * `candidates` must be filtered: the response names the parent's slug
         * AND its title, so an unfiltered roll hands out the name of a random
         * private game to anybody who presses the button.
         *
         * `existingSlugs` must NOT be. It is the taken-names set, and a name
         * is taken whether or not this caller can see what took it -- two
         * games cannot share a directory. Filtering it would have the picker
         * confidently propose slugs that already exist, which the queue then
         * refuses with a 409 that no sentence on the page can explain.
         *
         * Note `canList`, not `canReach`: a surprise is a roll over the games
         * on offer, which is the gallery's question, so an unlisted game is
         * not a candidate even though it could be remixed by link.
         */
        const candidates = games.filter(
            (game) => canList(ownership({ record: game.record }), owner),
        );
        const existingSlugs = [
            ...games.map((game) => game.slug),
            ...queue.activeJobs().map((job) => job.slug),
        ];

        const picked = pickSurprise({
            games: candidates,
            mutations: loadMutations({ repoRoot }),
            existingSlugs,
        });
        if (!picked) {
            /* Asked about the candidates, not the whole tree: the reason has
             * to describe the set that was actually rolled over, or it tells
             * somebody their games predate the record format when the truth
             * is that the games it skipped were not theirs. */
            fail(res, 409, noSurpriseReason(candidates, { total: games.length }),
                { code: API_CODES.SLUG_TAKEN });
            return;
        }

        try {
            const { slug, position } = queue.enqueue({
                prompt: picked.prompt,
                parent: picked.game.slug,
                owner,
                visibility,
                ...paymentFor(owner),
            });
            res.status(201).json({
                slug,
                parent: picked.game.slug,
                /* The pairing in words, so the page can say what it rolled
                 * before the log starts scrolling. */
                parentTitle: picked.game.record?.title ?? null,
                mutation: picked.mutation,
                prompt: picked.prompt,
                position,
                visibility,
                stream: linkFor(apiBase(req), `/api/forge/${slug}/stream`),
                game: linkFor(apiBase(req), `/api/games/${slug}`),
            });
        } catch (cause) {
            if (passThrough(res, cause)) {
                return;
            }
            throw cause;
        }
    });
}
