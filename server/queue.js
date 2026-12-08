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

import { childEnv } from './security.js';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

import {
    STATUS_FAILED,
    STATUS_OK,
    TARGET_DEFAULT,
    VISIBILITY_LEVELS,
    listGames as listGamesOnDisk,
    normaliseTargets,
    readGameJson,
} from '../forge/game-json.js';
import { KEY_BYOK, KEY_HOUSE } from '../forge/key-source.js';
import { slugify } from '../forge/slug.js';
import { gameDir } from './games.js';
import { KEY_PROVIDERS } from './byok.js';
import { API_CODES } from './codes.js';
import { createMetering, forgeEnv } from './metering.js';

/** Jobs waiting. Past this, a POST is refused rather than silently buffered. */
export const DEFAULT_MAX_QUEUED = 20;

/**
 * No user key: the run goes out on the house's.
 *
 * A frozen pair rather than `null`, so every caller destructures the same
 * shape and `forgeEnv` gets an explicit `provider: null` instead of a
 * `undefined` it would have to interpret.
 */
const NO_KEY = Object.freeze({ apiKey: null, provider: null });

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
    prompt, template = null, parent = null, target = null, targets = null,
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
    /*
     * ONE FLAG FOR THE WHOLE LIST -- `--target wii,gba,psp` -- rather than one
     * flag per console, because that is the CLI's own spelling and the argv is
     * what a person reads in the log. A repeated flag would also have hit the
     * CLI's last-wins parsing and silently dropped every console but the last.
     *
     * The DEFAULT is still skipped, so a plain Wii forge has no --target at
     * all; a list is never the default, so `wii,gba` always appears.
     */
    const picked = targets ?? (target ? [target] : []);
    const asked = picked.length > 1 || (picked.length === 1 && picked[0] !== TARGET_DEFAULT);
    if (asked && !parent) {
        args.push('--target', picked.join(','));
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

export function defaultSpawnForge({
    repoRoot, prompt, template, parent = null, target = null, targets = null,
    owner = null, visibility = null, apiKey = null, provider = null,
    keySource = KEY_HOUSE,
}) {
    const argv = forgeArgv({
        prompt, template, parent, target, targets, owner, visibility, keySource,
    });

    return spawn(process.execPath, argv, {
        cwd: repoRoot,
        /* Prompt 55: the model key the run spends, and none of the server's
         * own secrets. See security.js. */
        env: childEnv(forgeEnv({ apiKey, provider }), { modelKeys: true }),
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
     * The limits, and the two functions that apply them. See
     * server/metering.js -- everything about whether a run is allowed and
     * who is billed for it lives there, over the four readers below, because
     * none of it needs a child process or the `active` slot and all of it is
     * worth testing without one.
     */
    const { quotaRefusals, usageFor } = createMetering({
        limits: { monthlyCapCents, storedPerUser, runsPerDay },
        readers: {
            ownedBy,
            liveFor,
            listGames: () => listGames(repoRoot),
            now,
        },
        QueueError,
    });

    /**
     * The API key one job should run on AND THE VENDOR IT BELONGS TO, or
     * neither, meaning the house key.
     *
     * The two travel together because they are one fact. A key without its
     * provider is a credential with no idea who to send it to, and the two
     * ways of guessing are both bad enough that server/metering.js:forgeEnv
     * throws rather than accept one: defaulting to Anthropic offers
     * `api.anthropic.com` an OpenAI key, and reading the environment lets the
     * server's own config decide whose vendor a user's key goes to.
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
            return NO_KEY;
        }
        /*
         * WHICH KEY, when a user has two, is decided HERE and in KEY_PROVIDERS
         * ORDER -- not by the request, and not by whichever one the record
         * happens to list first.
         *
         * Not by the request, for the reason server/create.js:78 gives about
         * keySource: a caller who could name it could name a provider they
         * have no key for, and a resolution step that then "fell back" would
         * be a way to reach the house key by typing one word.
         *
         * In a fixed order, because the alternative is JSON key order, which
         * is an artefact of which key the user saved last. A user with two
         * keys would then see their bill move between two vendors for reasons
         * nothing explains. Anthropic first, matching the order the page
         * offers them in.
         */
        for (const provider of KEY_PROVIDERS) {
            let apiKey;
            try {
                apiKey = byok.load(job.owner, { provider });
            } catch {
                /* Broken rather than absent -- a rotated RETROFORGE_TOKEN_KEY,
                 * most likely. Reported to the user by GET /api/v1/me/key,
                 * which says `broken`; here it is simply not a key, and the
                 * NEXT provider still gets its turn. One unreadable slot must
                 * not hide a working key beside it. */
                continue;
            }
            if (apiKey) {
                return { apiKey, provider };
            }
        }
        return NO_KEY;
    }

    /**
     * Why a run never started, said in a way that names the right suspect.
     *
     * THIS CATCH ONCE HID A ReferenceError FOR AN HOUR. Extracting the
     * metering out of this file left `keyFor` referring to a KEY_BYOK the
     * imports no longer had -- which `node --check` cannot see, because a
     * missing import is only an error when the line runs. The line ran
     * inside the try above, the catch turned it into "forge could not be
     * started: KEY_BYOK is not defined", and the job settled as failed. A
     * bug in this repo wearing the costume of a machine that could not spawn
     * a process.
     *
     * So a ReferenceError or a TypeError is labelled as what it is. It still
     * settles the job rather than rethrowing -- `pump` runs outside any
     * request and an unhandled throw there would take the server down, which
     * is a worse answer to a bug than a failed run -- but the sentence now
     * sends the reader to the right place.
     */
    function spawnFailure(cause) {
        const ourFault = cause instanceof ReferenceError || cause instanceof TypeError;
        return ourFault
            ? `forge could not be started -- this is a bug in the server, not in your `
              + `request or your machine: ${cause.name}: ${cause.message}`
            : `forge could not be started: ${cause.message}`;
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
                    /* The LIST, which is what forgeArgv turns into one
                     * `--target wii,gba,psp`. Without this line the job knew
                     * every console and the CHILD was told only the primary,
                     * so a three-console forge would have built one -- and
                     * reported success, because the one it built passed. */
                    targets: job.targets,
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
                    ...keyFor(job),
                    /* And the WORD, in argv, so the record can say who paid.
                     * The key and the label travel separately on purpose. */
                    keySource: job.keySource,
                });
        } catch (cause) {
            settle(job, { spawnError: spawnFailure(cause) });
            return;
        }

        job.child = child;
        startBuildTimer(job, child);
        collect(job, child.stdout);
        collect(job, child.stderr);
        child.on('error', (cause) => settle(job, { spawnError: spawnFailure(cause) }));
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
            prompt, template = null, parent = null, target = null, targets = null,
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
            /*
             * ONE VALIDATOR FOR THE LIST, rather than this closed-set check
             * plus a second one for `targets`. normaliseTargets refuses an
             * unknown or empty list by name, which is what the route, the CLI
             * and the MCP server all use -- so a value refused at one entrance
             * is refused at every entrance, in the same words.
             *
             * `target` alone is still accepted and normalised the same way: a
             * client written before Prompt 46 sends it, including the
             * published cli/ package, and the queue is below the HTTP layer
             * where that compatibility has to hold.
             *
             * THE API CODE RIDES ALONG, because /api/v1 promises a
             * machine-readable `code` on every 4xx and a bare `{status: 400}`
             * would answer this one refusal with prose alone.
             */
            const asked = targets ?? target;
            let picked = null;
            if (asked !== null && asked !== undefined) {
                const resolved = normaliseTargets(asked);
                if (resolved.error) {
                    throw new QueueError(resolved.error, {
                        status: 400, code: API_CODES.BAD_REQUEST,
                    });
                }
                picked = resolved.targets;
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
                /* The PRIMARY, for publicJob's shape and every consumer
                 * written when a game had exactly one console. */
                target: picked?.[0] ?? null,
                /* And the list, which is what the forge child is told and
                 * what the game page draws a row from. */
                targets: picked,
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
