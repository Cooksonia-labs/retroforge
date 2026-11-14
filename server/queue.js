/*
 * queue.js -- one forge at a time.
 *
 * WHY A CHILD PROCESS, AND NOT A FUNCTION CALL.
 *
 * forge() is exported from forge/run.js and would be the obvious thing to
 * call. It is also completely synchronous: forge/exec.js drives claude, the
 * Docker build, make-icon.sh and package-sd.sh through spawnSync, and
 * forge/log.js appends with appendFileSync. The measured runs in games/ took
 * 770, 1379 and 1451 seconds. Calling that from an Express handler would
 * block the event loop for twenty-odd minutes: no health check, no second
 * request, and every SSE stream frozen -- including the one showing the
 * build that is blocking them.
 *
 * forge/agent-sdk.js already solved the same problem the same way, and says
 * why making forge async instead was rejected: "the orchestration staying
 * identical is the only reason the parity claim means anything". So the
 * queue spawns `node forge/cli.js "<prompt>"` and watches the file forge was
 * already writing.
 *
 * WHY THE EXIT CODE IS NOT THE ANSWER.
 *
 * game.json is. forge writes it from a `finally` for every run including the
 * failures (run.js:121-139), while the exit code is 1 for every ForgeError
 * including a usage mistake that never started a build. So the child exiting
 * is the signal to go and read the record, and the record decides. A child
 * that exited without leaving one did not finish -- which is the honest
 * reading of a kill, and the state this queue reports as `interrupted`
 * through server/games.js.
 *
 * WHY THERE IS NO PERSISTENCE.
 *
 * "The games/ folder IS the database -- no DB." Queued jobs never touched
 * the disk, so a restart has nothing to clean up; the running job's child
 * died with the server and left a folder with no record, which games.js
 * already knows how to describe. A queue file on disk would be a second
 * source of truth that starts lying the moment the process is killed, which
 * is the one event it would exist to survive.
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

import {
    STATUS_FAILED,
    STATUS_OK,
    TARGET_DEFAULT,
    TARGETS,
    VISIBILITY_LEVELS,
    listGames as listGamesOnDisk,
    readGameJson,
    KEY_BYOK,
    KEY_HOUSE,
    isHouseRun,
} from '../forge/game-json.js';
import { slugify } from '../forge/slug.js';
import { gameDir } from './games.js';
import { API_CODES } from './codes.js';

/** Jobs waiting. Past this, a POST is refused rather than silently buffered. */
export const DEFAULT_MAX_QUEUED = 20;

/* How long a child gets to notice SIGTERM before SIGKILL, when a run is
 * stopped for hitting its ceiling. Same two seconds stop() allows. */
const KILL_GRACE_MS = 2000;

/* Enough of the child's own output to explain a failure in the response.
 * The real record is forge-log.md; this is for the case where forge died
 * before it had a log to write to. */
const KEPT_OUTPUT_LINES = 40;

/*
 * The two things this queue runs, and the rule that keeps them apart.
 *
 * A FORGE makes a game in games/<slug>/ and belongs in the gallery. A BUILD
 * (Prompt 36) compiles an uploaded source tree or a connected repository and
 * owns nothing in games/ at all.
 *
 * So `job()` and `activeJobs()` -- the two readers every GAME surface uses --
 * answer about forges ONLY, and a build is reachable only through
 * `buildJob()`. Without that, server/games.js's listGameSummaries, which
 * builds a gallery row per entry in activeJobs(), would list every running
 * build as a pending game with no title and no prompt. The boundary is here
 * rather than in each caller because there are four callers and one of them
 * is a public listing.
 *
 * THERE ARE THREE READERS OF THE RAW LISTS, not two, and the third was found
 * by a test rather than by reading this file: `liveFor`, which counts a
 * caller's in-flight work towards maxStoredGamesPerUser. A queued build was
 * counted there, so the refusal said "You have 3 games" to somebody who had
 * none. If a fourth reader appears, it goes in this list.
 *
 * AND A BUILD ID CANNOT BE A GAME SLUG, structurally rather than by luck. An
 * id is `build_<16 hex>`, and the underscore is the point: slugify() joins
 * words with hyphens and isValidSlug() refuses underscores, so no prompt can
 * produce one. Without that, the prompt "build 0123456789abcdef" would
 * slugify into something that collides with a real build id -- in a Map keyed
 * by slug, where one would silently overwrite the other.
 */
export const KIND_FORGE = 'forge';
export const KIND_BUILD = 'build';

export const JOB_QUEUED = 'queued';
export const JOB_RUNNING = 'running';
export const JOB_DONE = 'done';
export const JOB_FAILED = 'failed';

/*
 * Named *Error so forge/cli.js's convention holds, and carrying the status
 * the API should answer with -- the queue is the thing that knows whether a
 * refusal is the caller's fault (400), a collision (409) or back-pressure
 * (503), and re-deriving that from a message in app.js would be guesswork.
 */
export class QueueError extends Error {
    constructor(message, { status = 409, slug = null, code = null } = {}) {
        super(message);
        this.status = status;
        this.slug = slug;
        /*
         * Prompt 37. The code travels with the status for the same reason the
         * status does: this file is where a refusal's KIND is known, and
         * re-deriving "was that 409 a collision or an unreadable record?" from
         * a sentence in create.js would be guesswork over prose any later
         * prompt is free to rewrite.
         *
         * A 409 MAY DEFAULT; NOTHING ELSE MAY. Every 409 this class throws is
         * a name collision, so the eight sites that say `{ status: 409, slug }`
         * are already saying `slug_taken` and restating it would be noise.
         * Every other status is a different KIND of refusal each time -- a 503
         * is the queue being full or the free tier being paused, a 400 is six
         * different shape complaints -- so a default there would be a code
         * that is merely plausible, which is worse than none at all because a
         * client would branch on it.
         *
         * Hence the throw rather than a fallback. It fires at construction, in
         * the test that exercises the new refusal, which is the cheapest
         * possible place to find out. ManifestError derives its code from its
         * status instead, and its comment says why that is honest there and
         * would be a lie here.
         */
        if (code === null && status !== 409) {
            throw new Error(
                `QueueError(${status}) must name a code from server/codes.js: ${message}`,
            );
        }
        this.code = code ?? API_CODES.SLUG_TAKEN;
    }
}

/* A template name forge could plausibly have. Not checked against the real
 * catalog here: forge does that properly and says so in the log, and parsing
 * templates/README.md on every POST to pre-empt it would be a second, worse
 * copy of forge/catalog.js. This only rules out shapes that are obviously
 * not a name. */
const TEMPLATE_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Spawns the real forge CLI, for a fresh forge or a remix.
 *
 * There is no `run` subcommand -- the prompt is a bare positional, and
 * `remix`, `list` and `review` are the only subcommands (cli.js:71-76).
 */
/**
 * The argv for one run. Separated from the spawn so it can be asserted
 * without starting a process -- forge/exec.js exports claudeArgv for the
 * same reason, and the argv is the part that is easy to get silently wrong.
 *
 * @param {{
 *   prompt: string, template?: string|null, parent?: string|null,
 *   target?: string|null, owner?: string|null, visibility?: string|null,
 *   env?: object,
 * }} input
 */
export function forgeArgv({
    prompt, template = null, parent = null, target = null,
    owner = null, visibility = null, keySource = KEY_HOUSE, env = process.env,
}) {
    /*
     * A remix is the same pipeline over a copy of an existing game:
     * `forge/cli.js remix <parent> "<change>"`. --template is deliberately
     * NOT passed -- remix inherits the parent's template rather than
     * re-matching the change prompt, and cli.js documents the flag as
     * ignored here. Passing it anyway would read as a choice that has no
     * effect.
     */
    const args = parent
        ? ['forge/cli.js', 'remix', parent, prompt]
        : ['forge/cli.js', prompt];
    if (template && !parent) {
        args.push('--template', template);
    }
    /*
     * --target follows --template exactly, including the `!parent` guard: a
     * remix inherits its parent's console for the same reason it inherits the
     * parent's template, and passing one anyway would read as a choice that
     * has no effect. forge/prepare.js is where the inheritance happens.
     *
     * Also skipped when the target is the default, so the argv only ever says
     * `--target gc`. The argv is what the log shows, and a flag that appears
     * only when somebody chose it carries information a constant one does not.
     */
    if (target && target !== TARGET_DEFAULT && !parent) {
        args.push('--target', target);
    }
    /*
     * FLAGS, NOT ENVIRONMENT, and unlike --headless below these two are
     * passed on EVERY run including a remix.
     *
     * --template is skipped for a remix because a remix inherits its parent's
     * template; ownership is the opposite case. "A remix of someone's public
     * game is the remixer's own and starts private too" means a remix needs
     * these MORE than a fresh forge does, because they are the only thing
     * stopping the child from reading as the parent's.
     *
     * Argv rather than an added environment variable because the child
     * inherits `process.env` untouched -- the server adds no configuration of
     * its own on top of the CLI's -- and because env is, in this file's own
     * words, "an operator's decision, not a caller's". An owner is precisely a
     * caller's, so it travels the way every other per-request value does.
     */
    if (owner) {
        args.push('--owner', owner);
    }
    if (visibility) {
        args.push('--visibility', visibility);
    }
    /*
     * Prompt 37. WHICH KEY PAYS, in argv beside --owner and --visibility
     * because it is the same kind of value: a fact about the request that the
     * child cannot work out for itself. An API key in the environment looks
     * identical whoever it belongs to, so without this the record would say
     * `house` for every run -- and two counters read that field.
     *
     * The KEY ITSELF goes the other way, in the environment, because argv is
     * world-readable through `ps`. The word "byok" is not a secret; the key
     * is. See forgeEnv.
     */
    if (keySource && keySource !== KEY_HOUSE) {
        args.push('--key-source', keySource);
    }
    /*
     * The escape hatch the smoke test needs: with FORGE_CLAUDE_CMD pointing
     * at a stub, --headless drives the whole pipeline for nothing. Named like
     * forge's other FORGE_* knobs and read from the SERVER's environment, not
     * from the request -- which path drives the agent is an operator's
     * decision, not a caller's.
     */
    if (env.FORGE_HEADLESS === '1') {
        args.push('--headless');
    }
    return args;
}

/*
 * The Anthropic credentials a child must not inherit when it is running on
 * somebody else's key.
 *
 * NOTHING IN THIS REPO CONSTRUCTS AN ANTHROPIC CLIENT -- forge/exec.js shells
 * out to `claude` and forge/agent-sdk.js spawns a worker around the Agent
 * SDK, and both ride whatever credential that process finds. So BYOK is an
 * environment swap at this seam and nowhere else.
 *
 * Setting ANTHROPIC_API_KEY is not sufficient on its own, and the reason is
 * in forge/cli.js:49: the SDK "uses your CLI login without it". A user key
 * that Anthropic rejects could therefore fall back to the operator's login
 * and bill them for a run this server has recorded as `byok` -- the one
 * outcome worse than the run failing, because it is silent and it is money.
 *
 * ON A DEPLOYED SERVER THIS IS AIRTIGHT: the container has no `claude` login
 * at all, so the variable is the only credential there is. On a laptop a
 * stray ~/.claude login is a credential this code cannot reach in and
 * remove, so what is guaranteed -- and what the test asserts -- is that the
 * child's environment carries the user's key and no other Anthropic
 * variable.
 */
export const ANTHROPIC_ENV_VARS = Object.freeze([
    'ANTHROPIC_API_KEY',
    'ANTHROPIC_AUTH_TOKEN',
    'ANTHROPIC_API_URL',
    'ANTHROPIC_BASE_URL',
    'CLAUDE_CODE_OAUTH_TOKEN',
]);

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
 * @param {{apiKey?: string|null, env?: object}} input
 */
export function forgeEnv({ apiKey = null, env = process.env } = {}) {
    if (!apiKey) {
        /* The house run: the server's own environment, untouched, exactly as
         * it has always been. */
        return env;
    }
    const child = { ...env };
    for (const name of ANTHROPIC_ENV_VARS) {
        delete child[name];
    }
    child.ANTHROPIC_API_KEY = apiKey;
    return child;
}

export function defaultSpawnForge({
    repoRoot, prompt, template, parent = null, target = null,
    owner = null, visibility = null, apiKey = null, keySource = KEY_HOUSE,
}) {
    const argv = forgeArgv({
        prompt, template, parent, target, owner, visibility, keySource,
    });

    return spawn(process.execPath, argv, {
        cwd: repoRoot,
        env: forgeEnv({ apiKey }),
        /*
         * Not detached. The child dies with the server on purpose: the
         * requirement is that killing the server must not CORRUPT a game
         * folder, not that the build must survive it, and game.json being
         * written last and atomically already guarantees the former. An
         * orphan would be worse -- it would keep writing into a folder the
         * server no longer tracks, and would race a restarted server's new
         * job for the same deterministic slug.
         */
        stdio: ['ignore', 'pipe', 'pipe'],
    });
}

/**
 * @param {{
 *   repoRoot: string, spawnForge?: Function, maxQueued?: number,
 *   now?: Function, runsPerDay?: number|null, storedPerUser?: number|null,
 *   maxBuildMs?: number|null, listGames?: Function,
 * }} input
 */
export function createQueue({
    repoRoot,
    spawnForge = defaultSpawnForge,
    maxQueued = DEFAULT_MAX_QUEUED,
    now = () => new Date(),
    /*
     * The per-user quotas, from server/limits.json by way of index.js.
     *
     * Null means unenforced, which is NOT a convenience default -- it is what
     * a directly-constructed queue in a test gets so that the hundred existing
     * queue tests keep testing the queue rather than the quotas. The server
     * always passes real numbers, and limits.js refuses to load a file that
     * omits any of them, so "null in production" is not reachable through
     * configuration.
     */
    runsPerDay = null,
    storedPerUser = null,
    /*
     * Prompt 37's key store, or null. Injected whole like every other
     * dependency here; null means every run is a house run, which is exactly
     * what an instance with no RETROFORGE_TOKEN_KEY is.
     */
    byok = null,
    maxBuildMs = null,
    monthlyCapCents = null,
    /* Injected for the same reason lineage.js injects it: a quota test should
     * not have to build a games/ tree to exercise a refusal. */
    listGames = listGamesOnDisk,
} = {}) {
    /** @type {Array<object>} waiting, in order. */
    const waiting = [];
    /** @type {object|null} */
    let active = null;
    /** @type {Map<string, object>} finished jobs, newest last. */
    const finished = new Map();
    let nextId = 1;
    let stopped = false;

    const iso = () => now().toISOString();

    /* Finished jobs are kept so a stream that attaches just after a run ends
     * still gets a terminal event instead of a shrug. Bounded, because this
     * server is meant to stay up. */
    function remember(job) {
        finished.set(job.slug, job);
        while (finished.size > 200) {
            finished.delete(finished.keys().next().value);
        }
    }

    /** The raw job for a slug or id, whatever kind it is. */
    function findBySlug(slug) {
        if (active?.slug === slug) {
            return active;
        }
        return waiting.find((item) => item.slug === slug)
            ?? finished.get(slug)
            ?? null;
    }

    function positionOf(slug) {
        if (active?.slug === slug) {
            return 0;
        }
        const index = waiting.findIndex((job) => job.slug === slug);
        return index === -1 ? null : index + 1;
    }

    /*
     * The per-user counts, DERIVED on demand rather than kept.
     *
     * Same argument lineage.js makes for remixCount: a stored counter is a
     * second representation of a fact the records already carry, and two
     * copies of one fact drift. There is a sharper version of it here --
     * an in-memory ledger would RESET ON RESTART, so bouncing the server
     * would refund everybody's daily quota, and a quota you can clear by
     * restarting is not a quota.
     *
     * One listing serves both counts and the caller's, because listGames is
     * synchronous and re-walks the whole directory each time (there is no
     * cache: "the games/ folder IS the database"), and this runs on the hot
     * POST path.
     *
     * Two blind spots, both accepted and neither patched, in the same spirit
     * as server/lineage.js's "two things it genuinely cannot see":
     *
     *   - A run killed before it writes a record leaves nothing to count, so
     *     it does not consume a day's allowance. Not reachable by a caller --
     *     only the server can kill its child.
     *   - Deleting a game gives back its stored slot and its run. Already
     *     accepted for remix counts, and the alternative is a tombstone for
     *     every game anyone ever deleted.
     */
    function ownedBy(games, who) {
        return games.filter((game) => game.record?.owner === who);
    }

    /* Live jobs for this owner that have no record yet, so a build in flight
     * counts from the moment it is enqueued rather than only once it finishes.
     * Deduped against the directory listing the way games.js does, because a
     * job stays `active` for a moment after forge writes game.json and would
     * otherwise be counted twice. */
    function liveFor(games, who) {
        const onDisk = new Set(games.map((game) => game.slug));
        return [active, ...waiting]
            .filter(Boolean)
            /*
             * NOT BUILDS. This is the SECOND reader of the raw job lists --
             * activeJobs() is the other -- and it was found by a test, not by
             * reading: a queued build counted against the owner's
             * maxStoredGamesPerUser and the refusal said "You have 3 games"
             * about somebody who had none. A build stores no game.
             *
             * The filter is repeated here rather than routed through
             * activeJobs() because that one returns PUBLIC jobs and this
             * needs the raw `owner`. Both call sites are named in KIND_BUILD's
             * comment so a third reader has somewhere to look.
             */
            .filter((job) => job.kind !== KIND_BUILD)
            .filter((job) => job.owner === who && !onDisk.has(job.slug));
    }

    /*
     * Today, as a date prefix compare rather than a parsed Date.
     *
     * createdAt is stored as an ISO string and nothing in this repo has ever
     * parsed it -- listGames only ever localeCompares it. Comparing the first
     * ten characters keeps that property: a hand-edited or malformed
     * createdAt cannot throw here, it simply does not match today, and a
     * value that cannot be understood counting toward nobody's quota is the
     * failure direction that does not lock a user out.
     */
    const dayOf = (iso8601) => (typeof iso8601 === 'string' ? iso8601.slice(0, 10) : '');
    /* The same trick one field shorter: "2026-10". A malformed createdAt
     * cannot throw here either, it simply matches no month -- and a value
     * nobody can read counting toward nothing is the failure direction that
     * does not pause the instance by accident. */
    const monthOf = (iso8601) => (typeof iso8601 === 'string' ? iso8601.slice(0, 7) : '');

    /*
     * What every game recorded this month, in cents.
     *
     * DERIVED from the records, like every other count here, and for the
     * sharpest version of the reason: an in-memory total would reset on
     * restart, so bouncing the server would un-pause a capped instance. A cap
     * you can clear by restarting is not a cap.
     *
     * Rounded to cents at the END rather than per game. game.json holds
     * fractional dollars as the API reports them, and rounding each of two
     * hundred records before summing would drift by up to a dollar.
     *
     * A record with no costUsd contributes nothing, which is the one blind
     * spot worth naming: runs that predate Prompt 28, and runs whose reply
     * could not be parsed, are invisible to the cap. Null is the absence of a
     * measurement, and inventing a number for it would be worse than
     * admitting the gap.
     *
     * SINCE PROMPT 37 IT COUNTS HOUSE RUNS ONLY. A BYOK run bills the user
     * directly, so adding it here would let one user's spending pause the
     * free tier for every stranger on the instance -- which is the precise
     * failure forge/ledger.js:11 already refuses to allow for studio
     * sessions, and it would be worse here because the person paying would be
     * the one causing it.
     *
     * The reading goes through game-json.js's isHouseRun rather than an
     * inline `!== 'byok'`, because server/admin.js sums these same records to
     * draw the page and admin.js:107 already states the two must not be able
     * to disagree about the cap.
     */
    function spentThisMonthCents(games, nowIso) {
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
     * What this caller may be refused for, before anything is enqueued.
     *
     * PROMPT 37 SPLIT THIS IN TWO, and the split is the product decision.
     *
     * Before, every limit here was about AGENT SPEND on one key -- the
     * operator's -- so the monthly cap pausing everybody including the
     * operator was coherent. Now a run is paid for by the house or by the
     * caller, and the two limits that are about the house's money must stop
     * applying to a run the house is not paying for:
     *
     *   monthlySpendCapUsdCents   house, and not the operator's own account
     *   forgeRunsPerUserPerDay    house only -- it IS the free tier
     *   maxStoredGamesPerUser     everybody: disk is disk
     *   maxQueued, maxBuildMs     everybody, elsewhere: compute is compute
     *
     * That last pair is why Prompt 37 says "builds stay rate-limited either
     * way" and why nothing about them changes: they live on the single
     * `active` slot and the build timer, which no key can buy past.
     *
     * @param {{games: Array<object>, who: string|null, slug: string|null,
     *          keySource?: string, isOwner?: boolean}} input
     */
    function quotaRefusals({
        games, who, slug, keySource = KEY_HOUSE, isOwner = false,
    }) {
        const onHouseKey = keySource !== KEY_BYOK;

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
         * running away while strangers forge. What has changed is the blast
         * radius. Pausing the owner's own account was never part of that job
         * -- it is the one account whose spending the cap exists to protect
         * -- and pausing a BYOK user is charging them for somebody else's
         * bill.
         *
         * 503 rather than 429, still. The 429 beside it says "the count
         * resets at midnight UTC", which is true of a daily allowance and
         * false of a monthly cap; and 503 is already this file's and
         * stream.js's code for "the server is not taking work right now".
         * These strings ARE the UI, shown verbatim by public/forge.js:323, so
         * the sentence has to name the free tier rather than the instance --
         * and it names the way through, because there now is one.
         */
        if (Number.isFinite(monthlyCapCents) && onHouseKey && !isOwner) {
            const spent = spentThisMonthCents(games, now().toISOString());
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
        const mine = ownedBy(games, who);

        if (Number.isFinite(storedPerUser)) {
            const stored = mine.length + liveFor(games, who).length;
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
         *
         * Both halves of the count are filtered, and the second half is the
         * one that is easy to miss: `liveFor` returns jobs that have no
         * record yet, so a BYOK run in flight would spend a free-tier slot
         * for the twenty minutes before it writes one. The job carries
         * `keySource` for exactly this.
         */
        if (Number.isFinite(runsPerDay) && onHouseKey) {
            const today = dayOf(now().toISOString());
            const runs = mine.filter((game) => dayOf(game.record?.createdAt) === today
                && isHouseRun(game.record)).length
                + liveFor(games, who).filter((job) => job.keySource !== KEY_BYOK).length;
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
     * The API key one job should run on, or null for the house key.
     *
     * READ AT SPAWN TIME from the store, never carried on the job. A job can
     * wait behind another run for twenty minutes, and in that window the user
     * can remove their key or add one; the record is the source of truth and
     * this is the last moment it can be consulted.
     *
     * A key that will not decrypt is treated as no key -- the same fallback
     * server/create.js:paymentFor already made when it decided this run's
     * keySource, so the two agree and the record cannot say `byok` about a
     * run that went out on the house key.
     */
    function keyFor(job) {
        if (!byok || job.keySource !== KEY_BYOK || !job.owner) {
            return null;
        }
        try {
            return byok.load(job.owner);
        } catch {
            /* Reported to the user by GET /api/me/key, which says `broken`.
             * Here it is simply not a key. */
            return null;
        }
    }

    /**
     * What a caller has spent today, without refusing anything.
     *
     * DERIVED FROM THE SAME TWO EXPRESSIONS THE REFUSAL USES, in the same
     * function scope, because the failure this is most likely to have is
     * disagreeing with the thing it describes -- a page that says "3 of 5"
     * next to a 429 is worse than no page. If these ever need to diverge,
     * that is a sign one of them is wrong.
     *
     * It REFUSES NOTHING and throws nothing: it is the answer to "how am I
     * being metered", which a personal access token may ask even though it
     * may not change the key that decides.
     *
     * @param {{who: string|null, keySource?: string, isOwner?: boolean}} input
     */
    function usageFor({ who, keySource = KEY_HOUSE, isOwner = false }) {
        const games = listGames(repoRoot);
        const onHouseKey = keySource !== KEY_BYOK;
        const mine = who ? ownedBy(games, who) : [];
        const today = dayOf(now().toISOString());
        const runsToday = mine.filter((game) => dayOf(game.record?.createdAt) === today
            && isHouseRun(game.record)).length
            + (who ? liveFor(games, who).filter((job) => job.keySource !== KEY_BYOK).length : 0);

        const spentCents = Number.isFinite(monthlyCapCents)
            ? spentThisMonthCents(games, now().toISOString())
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

    /* What a caller is allowed to see. The child handle and the output
     * buffer stay inside. */
    function publicJob(job) {
        if (!job) {
            return null;
        }
        return {
            id: job.id,
            slug: job.slug,
            prompt: job.prompt,
            template: job.template,
            /* Exposed for the same reason as `template`: games.js builds a row
             * for a job with no directory yet, and that row says which console
             * the game being watched is for. */
            target: job.target,
            /* Exposed because games.js builds a row for a job that has no
             * directory yet; without it an in-flight remix would report
             * parent: null and the gallery would call it a fresh forge. */
            parent: job.parent,
            /*
             * Exposed for the same reason, and it is the one that matters
             * most. game.json is written LAST, so for the whole of a build --
             * up to twenty minutes -- the only place a game's owner and
             * visibility exist is this job. Leaving them off here is not a
             * missing field: it is a private game being listed as public for
             * exactly as long as somebody is watching it being made, which is
             * the same shape as the `parent` bug the CHANGELOG records and a
             * far worse consequence.
             */
            owner: job.owner,
            visibility: job.visibility,
            state: job.state,
            position: positionOf(job.slug),
            enqueuedAt: job.enqueuedAt,
            startedAt: job.startedAt,
            endedAt: job.endedAt,
            exitCode: job.exitCode,
            error: job.error,
        };
    }

    function settle(job, { exitCode = null, signal = null, spawnError = null }) {
        if (job.settled) {
            /* 'error' and 'exit' can both fire for one child. */
            return;
        }
        job.settled = true;
        job.endedAt = iso();
        job.exitCode = exitCode;
        clearTimeout(job.buildTimer);

        /*
         * A JOB MAY DECIDE ITS OWN OUTCOME, which is how Prompt 36's builds
         * ride this queue without a second one.
         *
         * A forge's verdict is game.json -- see the header -- and a BUILD
         * writes no game.json at all, because it compiles somebody else's
         * repository and owns nothing in games/. So `decide` is supplied by
         * the caller that knows, and everything around it here (the timer,
         * the exit bookkeeping, `active`, `remember`, `pump`) is shared. A
         * second queue would have been a second place to forget maxQueued and
         * the build ceiling.
         */
        if (typeof job.decide === 'function') {
            const verdict = job.decide({
                exitCode, signal, spawnError, timedOut: job.timedOut, output: job.output,
            });
            job.state = verdict?.ok ? JOB_DONE : JOB_FAILED;
            job.error = verdict?.ok ? null : (verdict?.error ?? 'the build failed');
            if (active === job) {
                active = null;
            }
            remember(job);
            pump();
            return;
        }

        const { record } = readGameJson(gameDir(repoRoot, job.slug));

        if (record?.status === STATUS_OK) {
            job.state = JOB_DONE;
            job.error = null;
        } else if (record?.status === STATUS_FAILED) {
            job.state = JOB_FAILED;
            /* The reason lives in forge-log.md by design -- game.json records
             * only THAT a run failed (game-json.js:14-18). */
            job.error = 'the run failed; forge-log.md has the reason';
        } else {
            /*
             * No record at all. The child was killed, or died before forge
             * reached the `finally`. This is the state a stopped server
             * leaves behind, and it must not be reported as a build failure
             * -- nothing was wrong with the game.
             */
            job.state = JOB_FAILED;
            const reason = spawnError
                ?? (job.timedOut
                    /* Said in minutes, because that is the unit the limit is
                     * written in and "600000ms" is not a sentence anybody can
                     * act on. */
                    ? `the run hit the ${Math.round(maxBuildMs / 60000)}-minute `
                      + 'ceiling for a single build and was stopped'
                    : signal
                        ? `the run was stopped (${signal}) before it recorded a result`
                        : 'the run was interrupted before it recorded a result');
            /* Whatever forge managed to say, for the case where it died
             * before it had a log to write to. */
            const said = job.output.length > 0 ? `\n${job.output.join('\n')}` : '';
            job.error = `${reason}${said}`;
        }

        if (active === job) {
            active = null;
        }
        remember(job);
        pump();
    }

    function collect(job, stream) {
        if (!stream) {
            return;
        }
        stream.setEncoding('utf8');
        let carry = '';
        stream.on('data', (chunk) => {
            carry += chunk;
            const lines = carry.split('\n');
            carry = lines.pop();
            job.output.push(...lines);
            if (job.output.length > KEPT_OUTPUT_LINES) {
                job.output.splice(0, job.output.length - KEPT_OUTPUT_LINES);
            }
        });
        /* A pipe nobody reads can fill and block the child. */
        stream.on('error', () => {});
    }

    /*
     * The whole-run ceiling, enforced on the process the server already owns.
     *
     * WHY IT LIVES HERE AND NOT IN forge. There is no whole-run timeout to
     * configure in the child: a run is 1 + MAX_REPAIR_ATTEMPTS agent calls
     * plus four builds, each with its own 30-minute ceiling, so the worst case
     * is about four hours and no single number bounds it. Rather than teach
     * forge a new limit and pass it down -- which would make the server add
     * configuration on top of the CLI's, which index.js says it does not do --
     * the server kills its own child, which it already knows how to do at
     * shutdown.
     *
     * SIGTERM then SIGKILL, same as stop(), and killing a build is safe for
     * the same reason killing the server is: game.json is written last and
     * atomically, so the folder is never left half-written. The job settles
     * through the no-record branch and reads as interrupted, which is true.
     */
    function startBuildTimer(job, child) {
        if (!Number.isFinite(maxBuildMs) || maxBuildMs <= 0) {
            return;
        }
        const hard = setTimeout(() => {
            job.timedOut = true;
            const kill = setTimeout(() => child.kill('SIGKILL'), KILL_GRACE_MS);
            if (typeof kill.unref === 'function') {
                kill.unref();
            }
            child.once('exit', () => clearTimeout(kill));
            child.kill('SIGTERM');
        }, maxBuildMs);
        /* Never hold the process open just to wait for a ceiling nobody hit. */
        if (typeof hard.unref === 'function') {
            hard.unref();
        }
        job.buildTimer = hard;
    }

    function pump() {
        if (stopped || active || waiting.length === 0) {
            return;
        }
        const job = waiting.shift();
        job.state = JOB_RUNNING;
        job.startedAt = iso();
        active = job;

        let child;
        try {
            /* A build carries its own spawn for the reason it carries its own
             * `decide`: the argv is `forge/cli.js import <dir>`, not a prompt.
             * See settle(). */
            child = typeof job.spawn === 'function'
                ? job.spawn()
                : spawnForge({
                    repoRoot,
                    prompt: job.prompt,
                    template: job.template,
                    target: job.target,
                    parent: job.parent,
                    owner: job.owner,
                    visibility: job.visibility,
                    /*
                     * Resolved HERE, at the moment the child starts, rather
                     * than held on the job from enqueue time. A job can wait
                     * in the queue for twenty minutes behind another run, and
                     * a key the user removed in that window must not still be
                     * spent -- nor a key they added be ignored. The record is
                     * the source of truth and this is the last moment it can
                     * be read.
                     */
                    apiKey: keyFor(job),
                    /* And the WORD, in argv, so the record can say who paid.
                     * The key and the label travel separately on purpose. */
                    keySource: job.keySource,
                });
        } catch (cause) {
            settle(job, { spawnError: `forge could not be started: ${cause.message}` });
            return;
        }

        job.child = child;
        startBuildTimer(job, child);
        collect(job, child.stdout);
        collect(job, child.stderr);
        child.on('error', (cause) => settle(job, {
            spawnError: `forge could not be started: ${cause.message}`,
        }));
        child.on('exit', (code, signal) => settle(job, { exitCode: code, signal }));
    }

    return {
        /**
         * Accept a prompt, or say exactly why not.
         *
         * The slug is computed HERE, before anything is spawned, because
         * slugify is deterministic (slug.js:10-14): the same prompt always
         * lands in the same directory, and forge/scaffold.js:106 throws on an
         * existing one. Finding that out twenty minutes in, from a child
         * process, would turn a 409 into a failed build.
         *
         * @returns {{slug: string, position: number}}
         */
        usageFor,

        enqueue({
            prompt, template = null, parent = null, target = null,
            owner = null, visibility = null,
            /*
             * Prompt 37. Which key pays for this run, and whether the caller
             * is the operator -- both resolved by server/create.js from the
             * stored BYOK record and RETROFORGE_ADMINS, never sent by a
             * client. A request that could name its own keySource would be a
             * request that could opt out of the free tier's counter.
             */
            keySource = KEY_HOUSE,
            isOwner = false,
        } = {}) {
            if (typeof prompt !== 'string' || prompt.trim() === '') {
                throw new QueueError('a prompt is required: say what game you want',
                    { status: 400, code: API_CODES.BAD_REQUEST });
            }
            if (template !== null && template !== undefined
                && !(typeof template === 'string' && TEMPLATE_PATTERN.test(template))) {
                throw new QueueError(
                    'template must be a name like "top-down"',
                    { status: 400, code: API_CODES.BAD_REQUEST },
                );
            }
            /*
             * Checked HERE, not left to forge, for the reason the remix route
             * already gives about the parent: writeGameJson does validate it,
             * but run.js calls that write from a `finally` and downgrades its
             * refusal to a warning on purpose, so a bad level twenty minutes
             * in becomes a run with no record -- reported as `interrupted`,
             * which is a terrible answer to "that is not a visibility".
             */
            if (visibility !== null && visibility !== undefined
                && !VISIBILITY_LEVELS.includes(visibility)) {
                throw new QueueError(
                    `visibility must be one of ${VISIBILITY_LEVELS.join(', ')}`,
                    { status: 400, code: API_CODES.BAD_REQUEST },
                );
            }
            /*
             * Checked here for the same reason, and this one is a CLOSED SET
             * rather than the shape check `template` gets. That is not
             * inconsistency: a template name is matched against
             * templates/README.md by forge, which does it properly and says so
             * in the log, so re-parsing the catalogue on every POST would be a
             * second, worse copy of forge/catalog.js. A console is a fixed list
             * of two, and this file can hold the whole truth about it.
             */
            if (target !== null && target !== undefined
                && !TARGETS.includes(target)) {
                throw new QueueError(
                    `target must be one of ${TARGETS.join(', ')}`,
                    { status: 400, code: API_CODES.BAD_REQUEST },
                );
            }

            let slug;
            try {
                slug = slugify(prompt);
            } catch (cause) {
                /* SlugError extends Error, not ForgeError -- catching the
                 * class would miss it, so the message is passed through. */
                throw new QueueError(cause.message, { status: 400, code: API_CODES.BAD_REQUEST });
            }

            /*
             * A remix whose change prompt names the parent back again. forge
             * refuses this too (prepare.js:212-222) but twenty minutes later,
             * inside the child, where it becomes a run with no record. Here
             * it is a sentence the person can act on immediately.
             */
            if (parent && slug === parent) {
                throw new QueueError(
                    `"${prompt}" names the same game again. `
                    + 'Describe the change you want -- "twice as fast", "at night" -- '
                    + 'so the remix gets a name of its own.',
                    { status: 400, slug, code: API_CODES.BAD_REQUEST },
                );
            }

            /*
             * THE QUOTAS GO HERE: after the shape checks, before the
             * collisions. Both halves of that are deliberate.
             *
             * After the 400s, because a typo'd prompt should be reported as a
             * typo -- telling somebody they are out of runs when the request
             * was malformed anyway sends them to the wrong problem.
             *
             * Before the 409s, because a collision answer describes a game
             * that may not be the caller's and may not even be visible to
             * them. A user with nothing left to spend has no business
             * learning, from the shape of a refusal, which prompts are
             * already taken.
             */
            const games = listGames(repoRoot);
            quotaRefusals({ games, who: owner, slug, keySource, isOwner });

            const live = active?.slug === slug
                ? active
                : waiting.find((job) => job.slug === slug);
            if (live) {
                /*
                 * A collision with somebody else's build says only that the
                 * name is taken. Whether a game is BEING FORGED or already
                 * FINISHED is a fact about that game, and the slug is
                 * deterministic, so spelling it out turns a guessed prompt
                 * into an existence-and-state oracle over other people's
                 * games. The owner of the colliding run gets the useful
                 * version, because for them it is their own build.
                 */
                if (owner && live.owner && live.owner !== owner) {
                    throw new QueueError(
                        `"${slug}" is taken. Change the wording to forge a different game.`,
                        { status: 409, slug },
                    );
                }
                throw new QueueError(
                    `"${slug}" is already ${live.state === JOB_RUNNING ? 'being forged' : 'queued'}`,
                    { status: 409, slug, code: API_CODES.ALREADY_FORGING },
                );
            }

            if (existsSync(gameDir(repoRoot, slug))) {
                /*
                 * Refused rather than forced. --force deletes the existing
                 * game, and a POST must not be able to do that -- least of all
                 * to somebody else's game.
                 *
                 * Changing the prompt changes the slug, which is the way out,
                 * and that sentence is all a caller who cannot see the
                 * colliding game is told. The pointer at /api/games/<slug> is
                 * only useful to somebody who can open it, and only offered to
                 * them: see visibility.js for the rule, and note this is the
                 * one leak the plan names as NOT closed -- the collision
                 * itself is unavoidable while the slug namespace is global,
                 * because two games cannot share a directory.
                 */
                const existing = games.find((game) => game.slug === slug);
                const reachable = !owner
                    || !existing?.record?.owner
                    || existing.record.owner === owner
                    || existing.record.visibility === 'public'
                    || existing.record.visibility === 'unlisted';
                throw new QueueError(
                    reachable
                        ? `"${slug}" already exists -- see /api/games/${slug}. `
                          + 'Change the wording to forge a different game.'
                        : `"${slug}" is taken. Change the wording to forge a different game.`,
                    { status: 409, slug },
                );
            }

            if (waiting.length >= maxQueued) {
                throw new QueueError(
                    `the queue is full (${maxQueued} waiting); try again shortly`,
                    { status: 503, slug, code: API_CODES.QUEUE_FULL },
                );
            }

            const job = {
                id: nextId,
                kind: KIND_FORGE,
                slug,
                prompt,
                template: template ?? null,
                target: target ?? null,
                parent,
                owner: owner ?? null,
                visibility: visibility ?? null,
                /* Read by quotaRefusals through liveFor, so a BYOK run in
                 * flight does not spend a free-tier slot for the twenty
                 * minutes before it writes a record. */
                keySource,
                state: JOB_QUEUED,
                enqueuedAt: iso(),
                startedAt: null,
                endedAt: null,
                exitCode: null,
                error: null,
                output: [],
                settled: false,
                child: null,
                /* Set by the build timer when it fires, read by settle() to
                 * say why the run stopped. */
                timedOut: false,
                buildTimer: null,
            };
            nextId += 1;
            waiting.push(job);
            pump();

            return { slug, position: positionOf(slug) };
        },

        /**
         * Accept a build, or say exactly why not.
         *
         * WHAT IT SHARES WITH A FORGE, AND WHAT IT DOES NOT.
         *
         * Shared: the single `active` slot, so a build and a forge never
         * compile at once; `maxQueued`, so back-pressure is one number; and
         * startBuildTimer, so maxBuildMinutesPerRun bounds a build the same
         * way it bounds a forge. All three come free from being the same
         * queue, which is the whole reason this is a method here rather than
         * a second queue in server/build.js.
         *
         * NOT shared: quotaRefusals. Those three limits are about AGENT SPEND
         * -- forgeRunsPerUserPerDay, maxStoredGamesPerUser and the monthly
         * cap -- and a build runs no agent, spends no money and stores no
         * game. Counting a build against a daily FORGE allowance would make
         * compiling your own code cost you the thing you were saving it for.
         * Prompt 37 says compute stays rate-limited either way, and
         * maxQueued plus the ceiling is what does that.
         *
         * @param {{id: string, owner: string, target?: string|null,
         *          spawn: Function, decide: Function,
         *          artifactsAt?: string|null}} input
         * @returns {{id: string, position: number|null}}
         */
        enqueueBuild({
            id, owner, target = null, spawn, decide, artifactsAt = null,
        } = {}) {
            if (typeof id !== 'string' || id === '') {
                throw new QueueError('a build id is required',
                    { status: 500, code: API_CODES.SERVER_ERROR });
            }
            if (typeof owner !== 'string' || owner === '') {
                /*
                 * 500, not 400: a route that reached here without an owner is
                 * a wiring mistake in this repo, not something a caller sent.
                 * Refused rather than defaulted to null, because `owner: null`
                 * is what makes a forge skip every per-user check and an
                 * unowned BUILD would be an artifact nobody could be refused
                 * access to.
                 */
                throw new QueueError('a build needs an owner',
                     { status: 500, code: API_CODES.SERVER_ERROR });
            }
            if (typeof spawn !== 'function' || typeof decide !== 'function') {
                throw new QueueError('a build needs a spawn and a verdict',
                    { status: 500, code: API_CODES.SERVER_ERROR });
            }
            if (findBySlug(id) && !finished.has(id)) {
                throw new QueueError(`build ${id} is already queued`,
                    { status: 409, code: API_CODES.ALREADY_FORGING });
            }
            if (waiting.length >= maxQueued) {
                throw new QueueError(
                    `the queue is full (${maxQueued} waiting); try again shortly`,
                    { status: 503, code: API_CODES.QUEUE_FULL },
                );
            }

            const job = {
                id: nextId,
                kind: KIND_BUILD,
                slug: id,
                /* A build has no prompt, template, parent or visibility. They
                 * are present and null rather than absent so publicJob's
                 * shape does not change per kind. */
                prompt: null,
                template: null,
                target: target ?? null,
                parent: null,
                owner,
                visibility: null,
                state: JOB_QUEUED,
                enqueuedAt: iso(),
                startedAt: null,
                endedAt: null,
                exitCode: null,
                error: null,
                output: [],
                settled: false,
                child: null,
                timedOut: false,
                buildTimer: null,
                spawn,
                decide,
                artifactsAt,
            };
            nextId += 1;
            waiting.push(job);
            pump();

            return { id, position: positionOf(id) };
        },

        /**
         * The FORGE for this slug: live if there is one, else the last
         * finished. Never a build -- see KIND_BUILD above.
         */
        job(slug) {
            const found = findBySlug(slug);
            return found?.kind === KIND_BUILD ? null : publicJob(found);
        },

        /**
         * The BUILD for this id, which is the only way to reach one.
         *
         * Carries `artifactsAt`, because a finished build's output is the
         * thing its caller came for and the server needs to know where to
         * enumerate it.
         */
        buildJob(id) {
            const found = findBySlug(id);
            if (found?.kind !== KIND_BUILD) {
                return null;
            }
            return { ...publicJob(found), artifactsAt: found.artifactsAt ?? null };
        },

        /** Queued and running FORGES, in the order they will run. */
        activeJobs() {
            return [active, ...waiting]
                .filter(Boolean)
                .filter((job) => job.kind !== KIND_BUILD)
                .map(publicJob);
        },

        position: positionOf,

        get running() {
            return publicJob(active);
        },

        get waitingCount() {
            return waiting.length;
        },

        /**
         * Stop taking work and kill the running build.
         *
         * SIGTERM first; forge is synchronous and will not handle it, so this
         * is really "let the OS tear it down", and the grace period only
         * matters for the stub children tests use.
         */
        stop({ grace = 2000, onExit = null } = {}) {
            stopped = true;
            waiting.length = 0;
            const child = active?.child;
            if (!child) {
                if (onExit) {
                    onExit();
                }
                return;
            }
            const hard = setTimeout(() => child.kill('SIGKILL'), grace);
            /* Do not hold the process open just to wait for the kill. */
            if (typeof hard.unref === 'function') {
                hard.unref();
            }
            child.once('exit', () => {
                clearTimeout(hard);
                if (onExit) {
                    onExit();
                }
            });
            child.kill('SIGTERM');
        },
    };
}
