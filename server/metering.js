/*
 * metering.js -- what a run costs, who may have one, and whose key pays.
 *
 * SPLIT OUT OF server/queue.js, which Prompt 37 grew from 1033 lines to
 * 1315 before this file existed -- 2.6x the repo's 500-line guidance, and
 * nearly 300 of those lines were mine. The same move bearer.js made out of
 * auth.js and byok-routes.js made out of this prompt's own work: when a
 * cohesive piece pushes a file further past the limit, the piece leaves.
 *
 * AND IT IS A REAL SEAM, not a line-count dodge. Everything here answers one
 * question -- is this run allowed, and who is billed -- and none of it needs
 * the queue's machinery: no child processes, no `active` slot, no timers, no
 * waiting list. What it needs is a view of the records on disk and the
 * caller's in-flight jobs, which arrive as two functions. That makes all of
 * it testable without starting anything, which is the property the queue
 * does not have and the reason these were the hardest parts of Prompt 37 to
 * be sure about.
 *
 * THE LIMITS, AND WHICH OF THEM THE KEY CHANGES:
 *
 *   monthlySpendCapUsdCents   house only, and not the operator's own account
 *   forgeRunsPerUserPerDay    house only -- it IS the free tier
 *   maxStoredGamesPerUser     everybody: disk is disk
 *   maxQueued, maxBuildMs     everybody, and NOT here -- they live on the
 *                             queue's single `active` slot and its build
 *                             timer, which is why "builds stay rate-limited
 *                             either way" needed no change at all
 */

import { KEY_BYOK, KEY_HOUSE, isHouseRun } from '../forge/key-source.js';
import { API_CODES } from './codes.js';

/*
 * Today, as a date prefix compare rather than a parsed Date.
 *
 * createdAt is stored as an ISO string and nothing in this repo has ever
 * parsed it -- listGames only ever localeCompares it. Comparing the first ten
 * characters keeps that property: a hand-edited or malformed createdAt cannot
 * throw here, it simply does not match today, and a value that cannot be
 * understood counting toward nobody's quota is the failure direction that
 * does not lock a user out.
 */
export const dayOf = (iso8601) => (typeof iso8601 === 'string' ? iso8601.slice(0, 10) : '');

/* The same trick one field shorter: "2026-10". A malformed createdAt cannot
 * throw here either, it simply matches no month -- and a value nobody can
 * read counting toward nothing is the failure direction that does not pause
 * the instance by accident. */
export const monthOf = (iso8601) => (typeof iso8601 === 'string' ? iso8601.slice(0, 7) : '');

/*
 * The Anthropic credentials a child must not inherit when it is running on
 * somebody else's key.
 *
 * NOTHING IN THIS REPO CONSTRUCTS AN ANTHROPIC CLIENT -- forge/exec.js shells
 * out to `claude` and forge/agent-sdk.js spawns a worker around the Agent
 * SDK, and both ride whatever credential that process finds. So BYOK is an
 * environment swap at one seam and nowhere else.
 *
 * Setting ANTHROPIC_API_KEY is not sufficient on its own, and the reason is
 * in forge/cli.js:49: the SDK "uses your CLI login without it". A user key
 * that Anthropic rejects could therefore fall back to the operator's login
 * and bill them for a run this server has recorded as `byok` -- the one
 * outcome worse than the run failing, because it is silent and it is money.
 *
 * ON A DEPLOYED SERVER THIS IS AIRTIGHT: the container has no `claude` login
 * at all, so the variable is the only credential there is. On a laptop a
 * stray ~/.claude login is a credential this code cannot reach in and remove,
 * so what is guaranteed -- and what the test asserts -- is that the child's
 * environment carries the user's key and no other Anthropic variable.
 */
export const ANTHROPIC_ENV_VARS = Object.freeze([
    'ANTHROPIC_API_KEY',
    'ANTHROPIC_AUTH_TOKEN',
    'ANTHROPIC_API_URL',
    'ANTHROPIC_BASE_URL',
    'CLAUDE_CODE_OAUTH_TOKEN',
]);

/**
 * The same list for OpenAI, and it is SHORTER for a reason worth stating.
 *
 * Claude Code reads five variables because it is somebody else's program.
 * forge owns the OpenAI loop outright -- forge/providers/openai.js is the only
 * reader -- so this list is not a guess about a third party's behaviour but an
 * inventory of this repo's own: `OPENAI_API_KEY`, and `FORGE_OPENAI_BASE`,
 * which redirects the endpoint.
 *
 * `FORGE_OPENAI_BASE` IS CLEARED, which is the entry a reader will question.
 * It is an operator's knob, and on a house run the operator's knob rightly
 * applies. On a BYOK run it would send the USER'S credential to an endpoint
 * the user never chose, and the page promises "their key, our server, their
 * bill" with the vendor named. `ANTHROPIC_BASE_URL` is in the list above for
 * exactly the same reason, and this follows that precedent rather than
 * inventing a looser rule for the second vendor.
 *
 * `FORGE_OPENAI_MAX_TURNS` is deliberately NOT here: it is a limit, not a
 * credential or a destination, and an operator's ceiling on turns should hold
 * however the run is paid for.
 */
export const OPENAI_ENV_VARS = Object.freeze([
    'OPENAI_API_KEY',
    'FORGE_OPENAI_BASE',
]);

/**
 * Which variable carries one provider's key into the child.
 *
 * The map is the thing that makes "clear BOTH vendors, set exactly one"
 * expressible without an `if` per vendor -- and a provider missing from it is
 * a throw rather than a run with no credential, because a run with no
 * credential falls back to the operator's login and bills the wrong person in
 * silence. That is the failure this whole file exists to prevent.
 */
export const PROVIDER_ENV = Object.freeze({
    anthropic: Object.freeze({ keyVar: 'ANTHROPIC_API_KEY', clears: ANTHROPIC_ENV_VARS }),
    openai: Object.freeze({ keyVar: 'OPENAI_API_KEY', clears: OPENAI_ENV_VARS }),
});

/**
 * The environment one run gets.
 *
 * Separated from the spawn for the reason forgeArgv is, and it is the same
 * reason: this is the part that is easy to get silently wrong, and a test
 * that had to start a process to check it would not be written.
 *
 * NOT ARGV. forgeArgv's own comment explains why `--owner` travels there --
 * "env is an operator's decision, not a caller's" -- and the key is the one
 * per-request value that has to go the other way: argv lands in `ps`, and in
 * the command line forge/exec.js:271 logs, where redactInstructions covers
 * only the instructions.
 *
 * SINCE PROMPT 44 IT CLEARS BOTH VENDORS AND SETS ONE. A child that could see
 * an Anthropic variable AND an OpenAI key would have two credentials and a
 * choice, and `FORGE_PROVIDER` would decide -- so a user paying with an
 * OpenAI key could have their build quietly run on the operator's Claude
 * login. Nothing fails, nothing logs, and the money moves: the sentence
 * test/server/forge-env.test.js already uses about the one-vendor case.
 *
 * `FORGE_PROVIDER` is therefore SET rather than left alone, because it is the
 * variable that picks which credential gets used. Clearing the other vendor is
 * only half the job: with `FORGE_PROVIDER=openai` in the server's environment
 * and a user's Anthropic key, the child would reach for an OpenAI key that is
 * no longer there and fail -- which is better than billing the wrong person,
 * and still not right.
 *
 * @param {{apiKey?: string|null, provider?: string|null, env?: object}} input
 */
export function forgeEnv({ apiKey = null, provider = null, env = process.env } = {}) {
    if (!apiKey) {
        /* The house run: the server's own environment, untouched, exactly as
         * it has always been. The operator's own FORGE_PROVIDER applies, which
         * is right -- the house key is the operator's. */
        return env;
    }
    /*
     * NO DEFAULT. A key with no provider named is a bug in the caller, and the
     * two ways of papering over it are both worse than a throw: defaulting to
     * Anthropic would hand `api.anthropic.com` an OpenAI key, and defaulting
     * to whatever the environment says would make the server's config decide
     * which vendor a user's key is offered to. The same reasoning
     * forge/providers/index.js:requireProvider gives for not falling back --
     * "the worst case here is a run billed to the wrong account".
     */
    if (!provider) {
        throw new Error(
            'forgeEnv needs the provider a key belongs to. A key with no provider '
            + 'named would be offered to whichever vendor the environment happened '
            + `to select. Valid: ${Object.keys(PROVIDER_ENV).join(', ')}.`,
        );
    }
    const chosen = PROVIDER_ENV[provider];
    if (!chosen) {
        throw new Error(
            `"${provider}" is not a provider a key can be run on. `
            + `Valid: ${Object.keys(PROVIDER_ENV).join(', ')}.`,
        );
    }

    const child = { ...env };
    /* EVERY vendor's variables go, not just the other one's: the chosen
     * vendor's stale entries have to clear too, or an operator's
     * ANTHROPIC_AUTH_TOKEN would sit beside the user's ANTHROPIC_API_KEY and
     * Claude Code would be free to prefer it. */
    for (const { clears } of Object.values(PROVIDER_ENV)) {
        for (const name of clears) {
            delete child[name];
        }
    }
    child[chosen.keyVar] = apiKey;
    child.FORGE_PROVIDER = provider;
    return child;
}

/**
 * What every HOUSE game recorded this month, in cents.
 *
 * DERIVED from the records, like every other count here, and for the sharpest
 * version of the reason: an in-memory total would reset on restart, so
 * bouncing the server would un-pause a capped instance. A cap you can clear
 * by restarting is not a cap.
 *
 * Rounded to cents at the END rather than per game. game.json holds
 * fractional dollars as the API reports them, and rounding each of two hundred
 * records before summing would drift by up to a dollar.
 *
 * A record with no costUsd contributes nothing, which is the one blind spot
 * worth naming: runs that predate Prompt 28, and runs whose reply could not be
 * parsed, are invisible to the cap. Null is the absence of a measurement, and
 * inventing a number for it would be worse than admitting the gap.
 *
 * HOUSE RUNS ONLY, since Prompt 37. A BYOK run bills the user directly, so
 * adding it here would let one user's spending pause the free tier for every
 * stranger on the instance -- the precise failure forge/ledger.js:11 already
 * refuses for studio sessions, and worse here because the person paying would
 * be the one causing it. The reading goes through isHouseRun rather than an
 * inline `!== 'byok'`, because server/admin.js sums these same records to draw
 * the page and admin.js:107 states the two must not be able to disagree.
 */
export function spentThisMonthCents(games, nowIso) {
    const month = monthOf(nowIso);
    let dollars = 0;
    for (const game of games) {
        const record = game.record;
        if (!record || monthOf(record.createdAt) !== month || !isHouseRun(record)) {
            continue;
        }
        if (typeof record.costUsd === 'number' && Number.isFinite(record.costUsd)) {
            dollars += record.costUsd;
        }
    }
    return Math.round(dollars * 100);
}

/**
 * The free-tier runs this caller has used today.
 *
 * ONE EXPRESSION, TWO CALLERS -- the refusal below and `usageFor`. They were
 * two copies in one function scope before this file existed, with a comment
 * admitting that the likeliest failure was them disagreeing: a page saying
 * "3 of 5" beside a 429 is worse than no page. Shared rather than duplicated
 * is the fix the comment was asking for.
 *
 * BOTH HALVES ARE FILTERED, and the second is the one that is easy to miss:
 * `liveFor` returns jobs that have no record yet, so a BYOK run in flight
 * would spend a free-tier slot for the twenty minutes before it writes one.
 */
function houseRunsToday({ games, who, readers, nowIso }) {
    if (!who) {
        return 0;
    }
    const today = dayOf(nowIso);
    const mine = readers.ownedBy(games, who);
    return mine.filter((game) => dayOf(game.record?.createdAt) === today
        && isHouseRun(game.record)).length
        + readers.liveFor(games, who).filter((job) => job.keySource !== KEY_BYOK).length;
}

/**
 * Builds the two functions the queue needs, over the limits and the readers.
 *
 * `readers` is how this module sees the world without owning any of it:
 *
 *   ownedBy(games, who)   the caller's games on disk
 *   liveFor(games, who)   the caller's in-flight jobs with no record yet
 *   listGames()           every game, for the routes that ask unprompted
 *   now()                 the clock, injectable so a test can move a month
 *
 * All four belong to the queue, which is the thing that knows about jobs.
 * Passing them in rather than importing them is what keeps every refusal
 * below testable with four one-line fakes.
 *
 * @param {{
 *   limits: {monthlyCapCents?: number|null, storedPerUser?: number|null,
 *            runsPerDay?: number|null},
 *   readers: {ownedBy: Function, liveFor: Function, listGames: Function,
 *             now: Function},
 *   QueueError: Function,
 * }} input
 */
export function createMetering({ limits, readers, QueueError }) {
    const { monthlyCapCents = null, storedPerUser = null, runsPerDay = null } = limits;

    /**
     * What this caller may be refused for, before anything is enqueued.
     *
     * PROMPT 37 SPLIT THIS IN TWO, and the split is the product decision.
     *
     * Before, every limit here was about AGENT SPEND on one key -- the
     * operator's -- so the monthly cap pausing everybody including the
     * operator was coherent. Now a run is paid for by the house or by the
     * caller, and the two limits that are about the house's money must stop
     * applying to a run the house is not paying for.
     *
     * @param {{games: Array<object>, who: string|null, slug: string|null,
     *          keySource?: string, isOwner?: boolean}} input
     */
    function quotaRefusals({
        games, who, slug, keySource = KEY_HOUSE, isOwner = false,
    }) {
        const onHouseKey = keySource !== KEY_BYOK;
        const nowIso = readers.now().toISOString();

        /*
         * THE SPEND CAP, AND IT NO LONGER COMES FIRST.
         *
         * It used to sit above the `if (!who)` bail with a comment saying it
         * was "the only limit here that is not about the caller". Prompt 37
         * makes it partly about the caller, twice over -- it does not apply
         * to a run on somebody else's key, and it does not apply to the
         * operator's own account -- so it has to be able to see who is
         * asking. With `who` null it applies in full, which is the strict
         * direction and the right one for a caller nobody can identify.
         *
         * WHAT THE CAP IS FOR HAS NOT CHANGED: it stops the operator's bill
         * running away while strangers forge. What changed is the blast
         * radius. Pausing the owner's own account was never part of that job
         * -- it is the one account whose spending the cap exists to protect
         * -- and pausing a BYOK user is charging them for somebody else's
         * bill.
         *
         * 503 rather than 429, still. The 429 below says "the count resets at
         * midnight UTC", which is true of a daily allowance and false of a
         * monthly cap; and 503 is already the queue's and stream.js's code
         * for "the server is not taking work right now". These strings ARE
         * the UI, shown verbatim by public/forge.js:323, so the sentence has
         * to name the free tier rather than the instance -- and it names the
         * way through, because there now is one.
         */
        if (Number.isFinite(monthlyCapCents) && onHouseKey && !isOwner) {
            const spent = spentThisMonthCents(games, nowIso);
            if (spent >= monthlyCapCents) {
                const money = (cents) => `$${(cents / 100).toFixed(2)}`;
                throw new QueueError(
                    `The free tier is paused: this instance has spent ${money(spent)} `
                    + `on forging this month, which is its cap of ${money(monthlyCapCents)}. `
                    + 'It resumes at the start of next month. To forge now, add your own '
                    + 'Anthropic API key -- runs on your key are not capped here.',
                    { status: 503, slug, code: API_CODES.FREE_TIER_PAUSED },
                );
            }
        }

        if (!who) {
            return;
        }

        if (Number.isFinite(storedPerUser)) {
            const stored = readers.ownedBy(games, who).length
                + readers.liveFor(games, who).length;
            if (stored >= storedPerUser) {
                throw new QueueError(
                    `You have ${stored} ${stored === 1 ? 'game' : 'games'}, `
                    + `which is the limit of ${storedPerUser}. `
                    + 'Delete one you no longer want and then forge this.',
                    { status: 403, slug, code: API_CODES.STORED_GAMES_LIMIT },
                );
            }
        }

        /*
         * THE DAILY ALLOWANCE IS THE FREE TIER, which is why this is the
         * second limit Prompt 37 made key-aware. Counting a run the user paid
         * for against an allowance they are paying to be outside of would
         * charge them twice.
         */
        if (Number.isFinite(runsPerDay) && onHouseKey) {
            const runs = houseRunsToday({ games, who, readers, nowIso });
            if (runs >= runsPerDay) {
                throw new QueueError(
                    `You have forged ${runs} ${runs === 1 ? 'game' : 'games'} today, `
                    + `which is the free tier's limit of ${runsPerDay}. `
                    + 'The count resets at midnight UTC, and runs on your own '
                    + 'Anthropic API key do not count against it.',
                    { status: 429, slug, code: API_CODES.FREE_TIER_EXHAUSTED },
                );
            }
        }
    }

    /**
     * How this caller is being metered, refusing nothing.
     *
     * The answer to "how am I being charged", which a personal access token
     * may ask even though it may not change the key that decides. It throws
     * nothing: every field is a fact, and the two booleans are the same two
     * conditions `quotaRefusals` raises -- computed from the same shared
     * expressions, so the page and the refusal cannot disagree.
     *
     * @param {{who: string|null, keySource?: string, isOwner?: boolean}} input
     */
    function usageFor({ who, keySource = KEY_HOUSE, isOwner = false }) {
        const games = readers.listGames();
        const onHouseKey = keySource !== KEY_BYOK;
        const nowIso = readers.now().toISOString();
        const runsToday = houseRunsToday({ games, who, readers, nowIso });

        const spentCents = Number.isFinite(monthlyCapCents)
            ? spentThisMonthCents(games, nowIso)
            : null;

        return {
            keySource,
            /* Null means unenforced rather than zero, the same reading
             * limits.js uses: zero would say "you may forge nothing". */
            runsToday: onHouseKey ? runsToday : null,
            runsPerDay: Number.isFinite(runsPerDay) ? runsPerDay : null,
            /* The two reasons a forge would be refused right now, separately,
             * because the remedies differ: wait a day, or wait a month. */
            freeTierExhausted: Boolean(
                onHouseKey && Number.isFinite(runsPerDay) && runsToday >= runsPerDay,
            ),
            freeTierPaused: Boolean(
                onHouseKey && !isOwner && spentCents !== null && spentCents >= monthlyCapCents,
            ),
        };
    }

    return { quotaRefusals, usageFor };
}
