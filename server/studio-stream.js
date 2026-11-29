/*
 * studio-stream.js -- GET /api/studio/stream, tailing a session log live.
 *
 * THE TRANSPORT IS SHARED, THE ENDING IS NOT. server/sse.js carries the
 * framing, the headers and the heartbeat; the poll loop lives here because a
 * studio session ends on a completely different signal from a game build.
 * createStreamHandler reads `queue.job(slug)` and `game.json`, and a studio
 * session is deliberately in neither -- see server/studio-runner.js for why it
 * is not on the games queue.
 *
 * THE IDLE TIMEOUT IS THE SESSION TIMEOUT, NOT SIXTY SECONDS, and getting this
 * wrong would break the feature rather than degrade it. server/stream.js ends
 * a stream after 60s of silence, which is right for a build that prints
 * constantly. A studio agent can THINK for many minutes between tool calls
 * inside a 90-minute budget, so a 60-second idle-end would cut the stream
 * mid-session, every session, and look exactly like a crash.
 *
 * REPLAYED FROM BYTE ZERO, like the game stream: whoever attaches, whenever,
 * gets the whole session, and a dropped connection is recoverable by
 * reconnecting with no Last-Event-ID bookkeeping on either side.
 */

import { existsSync } from 'node:fs';

import {
    DEFAULT_MAX_CLIENTS,
    DEFAULT_POLL_MS,
    openStream,
    send,
    sendJson,
    startHeartbeat,
} from './sse.js';
import { createTail } from './tail.js';

/*
 * Ninety minutes plus a margin: FORGE_STUDIO_TIMEOUT_MS is the agent's own
 * ceiling, and a stream that gave up at exactly that moment would race the
 * session's own last words.
 */
export const DEFAULT_STUDIO_IDLE_MS = 95 * 60 * 1000;

/**
 * @param {{
 *   runner: object, resolve: Function, viewer: Function,
 *   pollMs?: number, idleEndMs?: number, maxClients?: number,
 * }} input
 * @returns {Function} an Express handler
 */
export function createStudioStreamHandler({
    runner,
    /*
     * Turns a request into `{key, logPath}` or throws. Injected rather than
     * done here so the owner-from-session rule and the clone jail live in one
     * place -- server/studio.js -- instead of being restated by every route
     * that needs them.
     */
    resolve,
    viewer = () => null,
    pollMs = DEFAULT_POLL_MS,
    idleEndMs = DEFAULT_STUDIO_IDLE_MS,
    maxClients = DEFAULT_MAX_CLIENTS,
}) {
    let clients = 0;

    return function studioStream(req, res) {
        /* EVERY REFUSAL BEFORE flushHeaders(): once the stream is open there
         * is no status code left to send. */
        const who = viewer(req);
        if (!who) {
            res.status(401).json({ error: 'sign in to watch a session' });
            return;
        }

        let target;
        try {
            target = resolve(req, who);
        } catch (cause) {
            res.status(400).json({ error: cause.message });
            return;
        }

        if (clients >= maxClients) {
            res.status(503).json({ error: 'too many open log streams; try again shortly' });
            return;
        }
        clients += 1;

        openStream(res);

        const tail = createTail({ path: target.logPath });
        let finished = false;
        let lastChangeAt = Date.now();
        let lastState = null;

        function reportState() {
            const session = runner.session(target.key);
            const state = session?.state ?? 'none';
            if (state === lastState) {
                return;
            }
            lastState = state;
            sendJson(res, 'status', {
                state: session?.state ?? null,
                milestone: session?.milestone ?? null,
                startedAt: session?.startedAt ?? null,
            });
        }

        function emit(lines) {
            if (lines.length > 0) {
                lastChangeAt = Date.now();
            }
            for (const line of lines) {
                send(res, 'log', line);
            }
        }

        function close() {
            if (finished) {
                return;
            }
            finished = true;
            clearInterval(poller);
            clearInterval(heartbeat);
            clients -= 1;
        }

        function finish() {
            if (finished) {
                return;
            }
            /* Drain first: whatever the worker wrote between the last poll and
             * its exit still belongs to this stream. */
            try {
                emit(tail.read().lines);
                emit(tail.drain());
            } catch {
                /* The log may be gone; the done event still matters more. */
            }

            const session = runner.session(target.key);
            /*
             * THE PULL REQUEST URL IS THE POINT OF THE WHOLE FEATURE, so it
             * rides the terminal event rather than making the page poll for
             * it. `changed:false` is a real outcome and not an error -- the
             * agent concluded there was nothing to do.
             */
            sendJson(res, 'done', {
                state: session?.state ?? null,
                changed: session?.changed ?? null,
                pullRequest: session?.pullRequest ?? null,
                error: session?.error ?? null,
                milestone: session?.milestone ?? null,
            });
            close();
            res.end();
        }

        const poller = setInterval(() => {
            if (finished) {
                return;
            }

            if (existsSync(target.logPath)) {
                let batch;
                try {
                    batch = tail.read();
                } catch (cause) {
                    send(res, 'error', `the log could not be read: ${cause.message}`);
                    finish();
                    return;
                }
                if (batch.restarted) {
                    /* A second session over the same path. The header carries
                     * the start timestamp precisely so this is detectable --
                     * see forge/session-log.js. */
                    sendJson(res, 'restart', { key: target.key });
                    lastChangeAt = Date.now();
                }
                emit(batch.lines);
            }

            reportState();

            const session = runner.session(target.key);
            if (session && (session.state === 'done' || session.state === 'failed')) {
                finish();
                return;
            }
            /*
             * No session this server knows of -- one driven from a terminal,
             * or one lost to a restart. End on silence rather than holding the
             * connection open on a file nobody is writing.
             */
            if (!session && Date.now() - lastChangeAt > idleEndMs) {
                finish();
            }
        }, pollMs);

        const heartbeat = startHeartbeat(res, { isFinished: () => finished });

        req.on('close', close);
        res.on('close', close);

        reportState();
    };
}
