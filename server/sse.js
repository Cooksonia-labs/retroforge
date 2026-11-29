/*
 * sse.js -- the server-sent-events transport, and nothing that knows what is
 * being streamed.
 *
 * EXTRACTED RATHER THAN GENERALISED, and the distinction is the whole reason
 * this file exists. stream.js tails a game's forge-log.md and ends when the
 * build queue says the job is over; studio-stream.js tails a studio session's
 * log and ends when that session's own record says so. Those two terminal
 * conditions have nothing in common -- one reads `queue.job(slug)`, the other
 * cannot, because studio sessions are deliberately NOT in the game queue. A
 * `createStreamHandler` parameterised over both would be a handler with two
 * unrelated modes and one shared bug surface, and the game stream is the one
 * that already works.
 *
 * So what moves here is only what is genuinely identical: the framing, the
 * header set, the heartbeat, and the four timings. The poll loop stays in each
 * caller, where its ending can be read in one place.
 */

export const DEFAULT_POLL_MS = 250;
/* Comfortably inside the 60s that proxies and load balancers tend to use. */
export const DEFAULT_HEARTBEAT_MS = 15_000;
/*
 * For a log nobody is writing any more -- an interrupted run, or one driven
 * from a terminal that has since stopped. Without it such a connection would
 * hang forever on a file that will never change again.
 */
export const DEFAULT_IDLE_END_MS = 60_000;
export const DEFAULT_MAX_CLIENTS = 50;

/*
 * One SSE message. A lone \r inside the data would be read as a line
 * terminator by the EventSource parser and silently split the message, so
 * carriage returns are stripped; \n cannot occur, since callers only ever emit
 * whole lines. That is the whole of the framing, and it is what keeps log
 * content from being able to forge an event of its own.
 *
 * ON WRITING UNESCAPED BYTES TO A RESPONSE. A static analyser will flag this,
 * and it is worth being precise about why it is not an XSS here and where the
 * real risk actually lives.
 *
 * This response is `text/event-stream`, served with `nosniff`. A browser does
 * not parse it as HTML, so nothing in the body executes -- and SSE cannot be
 * written any other way; there is no template to render.
 *
 * But the content IS partly attacker-influenced, on both streams that use
 * this. forge echoes the prompt verbatim into forge-log.md's header, and a
 * studio session log carries an agent's own prose and the tool details it
 * chose. So a line arriving here can contain anything somebody typed or a
 * model emitted, which makes it UNTRUSTED TEXT, and the obligation lands on
 * whoever consumes it: a client must put these lines on the page with
 * textContent, never innerHTML. public/ does exactly that, and
 * test/public/no-html-sinks.test.js is what keeps it doing it.
 */
export function send(res, event, data) {
    res.write(`event: ${event}\ndata: ${String(data).replace(/\r/g, '')}\n\n`);
}

export function sendJson(res, event, payload) {
    send(res, event, JSON.stringify(payload));
}

/**
 * Sends the status line and headers that make a response a live event stream.
 *
 * EVERY REFUSAL MUST ALREADY HAVE HAPPENED before this is called: once the
 * headers are out there is no way to send a status code, so a 404 or a 503
 * decided afterwards can only be written into the body, where a client reading
 * `event:` frames will never look for it.
 */
export function openStream(res) {
    res.status(200).set({
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        /* The body carries a user's own prompt and an agent's own words back
         * out. nosniff stops a browser deciding this stream is HTML after all,
         * which is the one way bytes in a log line could become markup. */
        'X-Content-Type-Options': 'nosniff',
        /* nginx buffers proxied responses by default, which would hold the
         * whole run back and deliver it in one lump at the end. */
        'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();
    /* A build -- and far more so a 90-minute studio session -- outlasts any
     * inactivity timeout worth having. */
    res.setTimeout?.(0);
}

/**
 * The keep-alive comment line, on an interval.
 *
 * A comment is valid SSE, ignored by EventSource, and enough to keep an idle
 * proxy from closing the connection during the quiet stretches of a long run.
 *
 * @returns {object} the interval handle, which the caller MUST clear on close
 *                   -- a closed browser tab otherwise leaks it for the
 *                   lifetime of the process.
 */
export function startHeartbeat(res, { heartbeatMs = DEFAULT_HEARTBEAT_MS, isFinished } = {}) {
    return setInterval(() => {
        if (!isFinished?.()) {
            res.write(': ping\n\n');
        }
    }, heartbeatMs);
}
