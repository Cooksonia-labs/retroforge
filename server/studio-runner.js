/*
 * studio-runner.js -- one studio session at a time, off the games queue.
 *
 * NOT server/queue.js, and the three reasons are each citable rather than
 * stylistic:
 *
 *   1. That queue is slug-shaped end to end -- `queue.job(slug)`, `enqueue({
 *      prompt, template, parent, target, visibility })`, `forgeArgv` building
 *      `['forge/cli.js', prompt]`. A studio session has no slug and no prompt;
 *      it has a repository, a plan and a milestone.
 *   2. Sharing the one slot would re-create, as a scheduling decision, exactly
 *      the coupling forge/ledger.js refused in those words: "one operator's
 *      own long project PAUSE FORGING FOR EVERY STRANGER on the instance". A
 *      milestone runs for up to ninety minutes. A test already asserts
 *      queue.js and admin.js do not import the ledger; this keeps the other
 *      half of that separation.
 *   3. The exit contract is different and already defined: forge/cli.js's
 *      studio command exits 1 for "no changes" -- which is a SUCCESS, not a
 *      failure -- and writes the bare pull request URL as the LAST line of
 *      stdout. The games queue has no notion of either.
 *
 * `spawn`, NOT `spawnSync`. The whole point of the live log is that something
 * can watch while the session runs; blocking the server for ninety minutes
 * would make that impossible and take the rest of the site with it.
 *
 * IN MEMORY, LOST ON RESTART -- the same bargain server/queue.js strikes, and
 * a softer one here: the clone, the plan, the live log, the memory and the
 * ledger are all on disk, so a restart loses the fact that a session was
 * running and nothing it produced.
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/* The last line of stdout is the pull request URL, by forge/cli.js's own
 * contract ("deliberately the last line of stdout so `| tail -1` works"). */
function lastLine(text) {
    const lines = String(text).trim().split('\n');
    return lines[lines.length - 1]?.trim() ?? '';
}

export const SESSION_IDLE = 'idle';
export const SESSION_RUNNING = 'running';
export const SESSION_DONE = 'done';
export const SESSION_FAILED = 'failed';

/**
 * @param {{repoRoot: string, spawnSession?: Function, now?: Function}} input
 */
export function createStudioRunner({ repoRoot, spawnSession = defaultSpawn, now = () => new Date() }) {
    /*
     * One at a time, for the whole instance. A second concurrent session would
     * be a second $14 budget and -- on the same repository -- a second process
     * hard-resetting the clone the first is working in.
     */
    let active = null;
    const finished = new Map();

    function record(key, session) {
        finished.set(key, session);
        /* Bounded, like queue.js's `finished`, so a long-lived instance does
         * not grow a map nobody reads. */
        if (finished.size > 50) {
            finished.delete(finished.keys().next().value);
        }
    }

    return {
        /** The live session for a key, or the last finished one. */
        session(key) {
            if (active && active.key === key) {
                return active;
            }
            return finished.get(key) ?? null;
        },

        /** Whatever is running, for the one-at-a-time refusal. */
        active() {
            return active;
        },

        /**
         * Starts a session. Refuses by NAME rather than queueing: a studio
         * session is long and expensive, and silently holding somebody's click
         * for ninety minutes is worse than telling them what is running.
         */
        start({ key, repo, plan, milestone, owner, logPath }) {
            if (active) {
                return {
                    ok: false,
                    reason: active.key === key
                        ? 'a session is already running on this project'
                        : `another studio session is running (${active.repo}); `
                            + 'only one runs at a time',
                    running: { repo: active.repo, milestone: active.milestone },
                };
            }

            const argv = ['forge/cli.js', 'studio', repo];
            if (plan) {
                argv.push('--plan', plan);
            }
            if (milestone) {
                argv.push('--milestone', milestone);
            }
            if (owner) {
                argv.push('--owner', owner);
            }

            const session = {
                key,
                repo,
                plan: plan ?? null,
                milestone: milestone ?? null,
                owner,
                logPath,
                state: SESSION_RUNNING,
                startedAt: now().toISOString(),
                endedAt: null,
                exitCode: null,
                pullRequest: null,
                changed: null,
                error: null,
            };
            active = session;

            let out = '';
            let err = '';
            const child = spawnSession({ repoRoot, argv, logPath });

            child.stdout?.on('data', (chunk) => { out += chunk; });
            child.stderr?.on('data', (chunk) => { err += chunk; });

            child.on('error', (cause) => {
                session.state = SESSION_FAILED;
                session.error = cause.message;
                session.endedAt = now().toISOString();
                active = null;
                record(key, session);
            });

            child.on('close', (code) => {
                session.exitCode = code;
                session.endedAt = now().toISOString();

                /*
                 * EXIT 1 IS NOT A FAILURE HERE. forge/cli.js's studio command
                 * exits 1 when the agent changed no files -- a real outcome
                 * with a real explanation, and a pull request would have been
                 * noise in somebody's repository. Reporting it as a crash
                 * would send the user looking for a bug.
                 */
                const url = lastLine(out);
                if (code === 0 && /^https?:\/\//.test(url)) {
                    session.state = SESSION_DONE;
                    session.changed = true;
                    session.pullRequest = url;
                } else if (code === 1 && existsSync(session.logPath)) {
                    /*
                     * EXIT 1 MEANS TWO DIFFERENT THINGS, and the log file is
                     * what tells them apart. forge/cli.js exits 1 when the
                     * agent changed no files -- a real outcome -- but ALSO
                     * when the command refuses before it ever starts: no
                     * stored connection, no RETROFORGE_TOKEN_KEY, an
                     * unresolvable milestone. Reporting a credential refusal
                     * as "finished with no changes" tells somebody their
                     * agent ran and found nothing to do, when in fact it
                     * never ran at all.
                     *
                     * The live log is only created once the session reaches
                     * the worker, so its absence is exactly the signal: no
                     * log, no session. Measured on a real run here, where a
                     * missing RETROFORGE_TOKEN_KEY exited 1 with no log.
                     */
                    session.state = SESSION_DONE;
                    session.changed = false;
                    session.error = lastLine(err) || 'the session changed no files';
                } else {
                    session.state = SESSION_FAILED;
                    session.error = lastLine(err) || `forge studio exited ${code}`;
                }

                active = null;
                record(key, session);
            });

            return { ok: true, session };
        },
    };
}

/*
 * The same arrangement defaultSpawnForge uses in server/queue.js: piped, not
 * detached, so the child dies with the server rather than outliving it holding
 * a clone and a budget.
 */
function defaultSpawn({ repoRoot, argv, logPath }) {
    return spawn(process.execPath, argv, {
        cwd: repoRoot,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
            ...process.env,
            /* How the CLI tells the worker where to write the live log. */
            RETROFORGE_SESSION_LOG: logPath ?? '',
        },
    });
}

/** Where a project's live log lives: a SIBLING of the clone, never inside it. */
export function sessionLogPathFor(cloneDir) {
    return `${cloneDir}.session-log.md`;
}

/** The repo-root-relative form, for a message that must not leak a path. */
export function displayLogPath(repoRoot, path) {
    return path.startsWith(repoRoot) ? path.slice(repoRoot.length + 1) : join('…', 'session-log.md');
}
