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

import { STATUS_FAILED, STATUS_OK, readGameJson } from '../forge/game-json.js';
import { slugify } from '../forge/slug.js';
import { gameDir } from './games.js';

/** Jobs waiting. Past this, a POST is refused rather than silently buffered. */
export const DEFAULT_MAX_QUEUED = 20;

/* Enough of the child's own output to explain a failure in the response.
 * The real record is forge-log.md; this is for the case where forge died
 * before it had a log to write to. */
const KEPT_OUTPUT_LINES = 40;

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
    constructor(message, { status = 409, slug = null } = {}) {
        super(message);
        this.status = status;
        this.slug = slug;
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
 * @param {{prompt: string, template?: string|null, parent?: string|null, env?: object}} input
 */
export function forgeArgv({ prompt, template = null, parent = null, env = process.env }) {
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

export function defaultSpawnForge({ repoRoot, prompt, template, parent = null }) {
    return spawn(process.execPath, forgeArgv({ prompt, template, parent }), {
        cwd: repoRoot,
        env: process.env,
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
 * @param {{repoRoot: string, spawnForge?: Function, maxQueued?: number, now?: Function}} input
 */
export function createQueue({
    repoRoot,
    spawnForge = defaultSpawnForge,
    maxQueued = DEFAULT_MAX_QUEUED,
    now = () => new Date(),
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

    function positionOf(slug) {
        if (active?.slug === slug) {
            return 0;
        }
        const index = waiting.findIndex((job) => job.slug === slug);
        return index === -1 ? null : index + 1;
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
            /* Exposed because games.js builds a row for a job that has no
             * directory yet; without it an in-flight remix would report
             * parent: null and the gallery would call it a fresh forge. */
            parent: job.parent,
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
                ?? (signal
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
            child = spawnForge({
                repoRoot, prompt: job.prompt, template: job.template, parent: job.parent,
            });
        } catch (cause) {
            settle(job, { spawnError: `forge could not be started: ${cause.message}` });
            return;
        }

        job.child = child;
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
        enqueue({ prompt, template = null, parent = null } = {}) {
            if (typeof prompt !== 'string' || prompt.trim() === '') {
                throw new QueueError('a prompt is required: say what game you want', { status: 400 });
            }
            if (template !== null && template !== undefined
                && !(typeof template === 'string' && TEMPLATE_PATTERN.test(template))) {
                throw new QueueError(
                    'template must be a name like "top-down"',
                    { status: 400 },
                );
            }

            let slug;
            try {
                slug = slugify(prompt);
            } catch (cause) {
                /* SlugError extends Error, not ForgeError -- catching the
                 * class would miss it, so the message is passed through. */
                throw new QueueError(cause.message, { status: 400 });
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
                    { status: 400, slug },
                );
            }

            const live = active?.slug === slug
                ? active
                : waiting.find((job) => job.slug === slug);
            if (live) {
                throw new QueueError(
                    `"${slug}" is already ${live.state === JOB_RUNNING ? 'being forged' : 'queued'}`,
                    { status: 409, slug },
                );
            }

            if (existsSync(gameDir(repoRoot, slug))) {
                /*
                 * Refused rather than forced. --force deletes the existing
                 * game, and an anonymous POST must not be able to do that.
                 * Changing the prompt changes the slug, which is the way out.
                 */
                throw new QueueError(
                    `"${slug}" already exists -- see /api/games/${slug}. `
                    + 'Change the wording to forge a different game.',
                    { status: 409, slug },
                );
            }

            if (waiting.length >= maxQueued) {
                throw new QueueError(
                    `the queue is full (${maxQueued} waiting); try again shortly`,
                    { status: 503, slug },
                );
            }

            const job = {
                id: nextId,
                slug,
                prompt,
                template: template ?? null,
                parent,
                state: JOB_QUEUED,
                enqueuedAt: iso(),
                startedAt: null,
                endedAt: null,
                exitCode: null,
                error: null,
                output: [],
                settled: false,
                child: null,
            };
            nextId += 1;
            waiting.push(job);
            pump();

            return { slug, position: positionOf(slug) };
        },

        /** The job for this slug: live if there is one, else the last finished. */
        job(slug) {
            if (active?.slug === slug) {
                return publicJob(active);
            }
            const queued = waiting.find((item) => item.slug === slug);
            return publicJob(queued ?? finished.get(slug) ?? null);
        },

        /** Queued and running, in the order they will run. */
        activeJobs() {
            return [active, ...waiting].filter(Boolean).map(publicJob);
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
