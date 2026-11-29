/*
 * stream.js -- GET /api/forge/:slug/stream, tailing forge-log.md live.
 *
 * THE LOG IS THE PROGRESS CHANNEL. forge already writes everything worth
 * watching into games/<slug>/forge-log.md, unbuffered, as it happens. A
 * second channel -- piping the child's stdout, or an event bus -- would be a
 * second account of the same run that could disagree with the recorded one,
 * and the recorded one is what somebody reads afterwards. So this streams
 * the file, and a browser watching live sees exactly the bytes a human
 * reading the log tomorrow will see.
 *
 * REPLAYED FROM BYTE ZERO. A forge takes 5-25 minutes and the done-when is a
 * curl attaching to it; whoever attaches, whenever, gets the whole log. It
 * also makes a dropped connection recoverable by simply reconnecting, with
 * no Last-Event-ID bookkeeping on either side.
 *
 * THE RUN IS OVER WHEN THE RECORD SAYS SO, not when the log says so. The
 * "## Result:" marker is the wrong thing to key on twice over: `forge
 * review` appends a whole section AFTER it, and a killed run never writes
 * one at all. So the terminal signal is this server's own job state, or --
 * for a game it did not forge -- game.json appearing.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { GAME_JSON, readGameJson } from '../forge/game-json.js';
import {
    deriveStatus,
    gameDir,
    isValidSlug,
    logPath,
    readGameDetail,
} from './games.js';
import {
    DEFAULT_HEARTBEAT_MS,
    DEFAULT_IDLE_END_MS,
    DEFAULT_MAX_CLIENTS,
    DEFAULT_POLL_MS,
    openStream,
    send,
    sendJson,
    startHeartbeat,
} from './sse.js';
import { createTail } from './tail.js';
import { canReach, ownership } from './visibility.js';
import { API_CODES, fail } from './codes.js';
import { apiBase } from './v1.js';

/**
 * @param {{
 *   repoRoot: string, queue: object, pollMs?: number, heartbeatMs?: number,
 *   idleEndMs?: number, maxClients?: number, viewer?: Function,
 * }} input
 * @returns {Function} an Express handler
 */
export function createStreamHandler({
    repoRoot,
    queue,
    pollMs = DEFAULT_POLL_MS,
    heartbeatMs = DEFAULT_HEARTBEAT_MS,
    idleEndMs = DEFAULT_IDLE_END_MS,
    maxClients = DEFAULT_MAX_CLIENTS,
    /*
     * Who is asking, as a function of the request.
     *
     * Defaults to "nobody", which is the SAFE default rather than a
     * convenient one: an unconfigured stream handler can reach public and
     * legacy games and nothing else. app.js always passes the real one.
     */
    viewer = () => null,
}) {
    let clients = 0;

    return function stream(req, res) {
        const { slug } = req.params;

        if (!isValidSlug(slug)) {
            fail(res, 404, 'no such game', { code: API_CODES.NOT_FOUND });
            return;
        }

        const job = queue.job(slug);
        const dir = gameDir(repoRoot, slug);
        if (job === null && !existsSync(dir)) {
            /*
             * Nothing queued, nothing running, nothing on disk. Note this is
             * checked BEFORE the headers go out -- once a stream has started
             * there is no way to send a status code, so every refusal has to
             * happen here.
             */
            fail(res, 404, 'no such game', { code: API_CODES.NOT_FOUND });
            return;
        }

        /*
         * THE SAME 404, FOR A GAME THAT IS NOT YOURS.
         *
         * This endpoint is the most generous of the lot: it replays the log
         * from BYTE ZERO, and forge writes the prompt into the header and the
         * entire instruction payload into the body, so an unguarded stream
         * hands over everything a private game contains -- not a 500-line
         * tail of it like /log, all of it.
         *
         * Identical in shape to the existence check above on purpose. A
         * distinguishable refusal would answer "does this game exist" for
         * every slug somebody cares to guess, and the slug is derived
         * deterministically from the prompt.
         */
        const who = viewer(req);
        if (!canReach(ownership({ record: readGameJson(dir).record, job }), who)) {
            fail(res, 404, 'no such game', { code: API_CODES.NOT_FOUND });
            return;
        }

        if (clients >= maxClients) {
            fail(res, 503, 'too many open log streams; try again shortly',
                { code: API_CODES.STREAM_BUSY });
            return;
        }
        clients += 1;

        openStream(res);

        const tail = createTail({ path: logPath(repoRoot, slug) });
        const recordPath = join(gameDir(repoRoot, slug), GAME_JSON);

        let finished = false;
        let lastChangeAt = Date.now();
        let lastState = null;

        /* position changes as the queue drains, so a waiting client can
         * watch itself move up rather than staring at nothing. */
        function reportState() {
            const job = queue.job(slug);
            const state = job
                ? `${job.state}:${job.position ?? ''}`
                : 'none';
            if (state === lastState) {
                return;
            }
            lastState = state;
            sendJson(res, 'status', {
                slug,
                state: job?.state ?? null,
                position: job?.position ?? null,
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
            /* Drain first: whatever forge wrote between the last poll and
             * its exit still belongs to this stream. */
            emit(tail.read().lines);
            emit(tail.drain());

            /* The same viewer the stream was authorised with. Without it a
             * private game's own owner would get the fallback status here
             * rather than the real one -- readGameDetail answers null for a
             * game the caller may not see, and "may not see" must not change
             * mid-stream for somebody who was already let in. */
            const detail = readGameDetail({
                repoRoot, slug, job: queue.job(slug), viewer: who, base: apiBase(req),
            });
            sendJson(res, 'done', {
                slug,
                status: detail?.status ?? deriveStatus({
                    dir: gameDir(repoRoot, slug), record: null, error: null, job: null,
                }),
                download: detail?.download ?? null,
            });
            close();
            res.end();
        }

        const poller = setInterval(() => {
            if (finished) {
                return;
            }

            let batch;
            try {
                batch = tail.read();
            } catch (cause) {
                send(res, 'error', `the log could not be read: ${cause.message}`);
                finish();
                return;
            }

            if (batch.restarted) {
                /* The log being shown is gone -- forge was re-run over this
                 * slug. Say so, or the client would splice two runs together
                 * and the result would read as one incoherent build. */
                sendJson(res, 'restart', { slug });
                lastChangeAt = Date.now();
            }
            emit(batch.lines);
            reportState();

            const job = queue.job(slug);
            if (job && (job.state === 'done' || job.state === 'failed')) {
                finish();
                return;
            }
            if (!job) {
                /* Not ours. A record means it is definitely over. */
                if (existsSync(recordPath)) {
                    finish();
                    return;
                }
                /* No record and nobody we know of is writing: end once the
                 * file has stopped changing, rather than holding the
                 * connection open on a dead folder forever. */
                if (Date.now() - lastChangeAt > idleEndMs) {
                    finish();
                }
            }
        }, pollMs);

        const heartbeat = startHeartbeat(res, {
            heartbeatMs,
            isFinished: () => finished,
        });

        /* Both timers must go, or a closed browser tab leaks two intervals
         * and a client slot for the lifetime of the process. */
        req.on('close', close);
        res.on('close', close);

        /* Say where things stand before the first poll, so an immediate
         * curl sees something rather than a blank terminal. */
        reportState();
    };
}
