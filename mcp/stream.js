/*
 * stream.js -- reading a build log out of an SSE stream and then LETTING GO.
 *
 * WHY THIS FILE EXISTS AT ALL, since polling would be simpler: there is no
 * plain-GET endpoint for a BUILD's log. A forge has one --
 * `GET /api/games/:slug/log?tail=N` -- and `get_build_log` uses it for
 * games. A build has only `GET /api/build/:id` (state, no lines) and
 * `GET /api/build/:id/stream` (lines, SSE). Returning "state: running" with
 * no output for a tool whose name is get_build_log would be answering a
 * different question than the one asked.
 *
 * THE STREAM REPLAYS FROM BYTE ZERO ON EVERY CONNECTION, which is what
 * makes this work. server/stream.js has no Last-Event-ID and no resume
 * bookkeeping, so a fresh connection hands over the whole log so far and
 * then goes quiet apart from a `: ping` comment every fifteen seconds. So a
 * drain is: connect, read until it goes quiet or says `done`, disconnect.
 *
 * AND THEN IT MUST ACTUALLY DISCONNECT. This is the one place this package
 * differs from cli/sse.js rather than copying it, and the difference is the
 * whole point of the file. That module ends with `reader.releaseLock()`,
 * which is right for a CLI: the command is finishing and the process is
 * about to exit. Releasing a lock does NOT close a connection. Here the
 * process keeps running and serves more calls, so a drain that only
 * released would leave a socket open per call -- and server/stream.js
 * refuses the 51st with a 503, so a long session would stop being able to
 * read logs at all. `cancel()` is what closes it, it is in a `finally`, and
 * test/mcp/stream.test.js proves the drain returns against a server that
 * never stops sending.
 *
 * EVERY WAIT IS BOUNDED AND EVERY TIMER IS CLEARED. A tool call blocks the
 * client's turn, so an unbounded read would hang the conversation; and a
 * timer left pending keeps the event loop alive, which turns a passing test
 * suite into one that never exits.
 *
 * THE PARSER IS A COPY OF cli/sse.js's, for mcp/catalog.js's reason: a
 * different package cannot import it. It is forty lines of a format that is
 * frozen, and test/mcp/stream.test.js runs the same framing cases.
 */

/** How long a quiet stream is given before the backlog is called drained. */
export const IDLE_MS = 750;

/** The hard ceiling on one drain, however chatty the build is. */
export const DEADLINE_MS = 10_000;

/** Lines kept. A twenty-minute compile is longer than any useful answer. */
export const MAX_LINES = 500;

const TIMED_OUT = Symbol('timed out');

/**
 * One SSE record into `{event, data}`. cli/sse.js's parseRecord.
 *
 * Returns null for a record with no `data:` line, so a lone `: ping`
 * comment is not mistaken for an event with empty data.
 */
export function parseRecord(block) {
    let event = 'message';
    const data = [];
    let sawData = false;

    for (const rawLine of block.split('\n')) {
        const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
        if (line === '' || line.startsWith(':')) {
            continue;
        }
        const colon = line.indexOf(':');
        const field = colon === -1 ? line : line.slice(0, colon);
        /* One optional leading space is stripped, per the spec -- and
         * `data:  two spaces` must keep the second, so this is a slice. */
        let value = colon === -1 ? '' : line.slice(colon + 1);
        if (value.startsWith(' ')) {
            value = value.slice(1);
        }

        if (field === 'event') {
            event = value;
        } else if (field === 'data') {
            data.push(value);
            sawData = true;
        }
    }

    if (!sawData) {
        return null;
    }
    return { event, data: data.join('\n') };
}

/** Where the next record ends, and how long its separator is. */
function nextBreak(buffer) {
    const crlf = buffer.indexOf('\r\n\r\n');
    const lf = buffer.indexOf('\n\n');
    if (crlf === -1 && lf === -1) {
        return null;
    }
    if (crlf !== -1 && (lf === -1 || crlf < lf)) {
        return { at: crlf, length: 4 };
    }
    return { at: lf, length: 2 };
}

/** A read that cannot wait forever, and cannot leave a timer behind. */
async function readWithin(reader, ms) {
    let timer = null;
    try {
        return await Promise.race([
            reader.read(),
            new Promise((resolve) => {
                timer = setTimeout(() => resolve(TIMED_OUT), ms);
            }),
        ]);
    } finally {
        if (timer !== null) {
            clearTimeout(timer);
        }
    }
}

/** `{...}` or null. A `log` line is raw text and never comes through here. */
function safeJson(text) {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

/**
 * Reads a build stream's backlog and disconnects.
 *
 * Only `status`, `restart` and `done` are JSON on this stream; a `log` is a
 * raw line of compiler output, and JSON.parse on it would throw on the
 * first brace a C error message happens to contain. public/forge.js names
 * the same trap. So nothing is parsed except by event name.
 *
 * @param {ReadableStream} body the `body` of an SSE response
 * @param {{idleMs?: number, deadlineMs?: number, maxLines?: number,
 *          now?: () => number}} options
 * @returns {Promise<{lines: string[], state: string|null, done: object|null,
 *                    error: string|null, truncated: boolean, stopped: string}>}
 */
export async function drain(body, {
    idleMs = IDLE_MS,
    deadlineMs = DEADLINE_MS,
    maxLines = MAX_LINES,
    now = () => Date.now(),
} = {}) {
    if (!body || typeof body.getReader !== 'function') {
        throw new TypeError('a readable stream body is required');
    }

    const started = now();
    const reader = body.getReader();
    const decoder = new TextDecoder('utf-8');

    const lines = [];
    let state = null;
    let done = null;
    let error = null;
    let truncated = false;
    let stopped = 'end';
    let buffer = '';

    const take = (record) => {
        if (record.event === 'log') {
            if (lines.length >= maxLines) {
                truncated = true;
                /* Kept as a window on the END of the log, which is where a
                 * failure is. Dropping the newest instead would hand back
                 * the configure step of a build that died in linking. */
                lines.shift();
            }
            lines.push(record.data);
            return false;
        }
        if (record.event === 'status') {
            state = safeJson(record.data)?.state ?? state;
            return false;
        }
        if (record.event === 'error') {
            error = record.data;
            return false;
        }
        if (record.event === 'done') {
            done = safeJson(record.data);
            state = done?.state ?? state;
            /* Terminal. Nothing further will be sent and waiting out the
             * idle timer after it would add most of a second to every call
             * made against a finished build. */
            stopped = 'done';
            return true;
        }
        return false;
    };

    try {
        for (;;) {
            if (now() - started >= deadlineMs) {
                stopped = 'deadline';
                break;
            }

            const chunk = await readWithin(reader, idleMs);
            if (chunk === TIMED_OUT) {
                /* Quiet. On this stream that means the backlog is handed
                 * over and the build has produced nothing since. */
                stopped = 'idle';
                break;
            }
            if (chunk.done) {
                stopped = 'end';
                break;
            }

            buffer += decoder.decode(chunk.value, { stream: true });

            let split = nextBreak(buffer);
            let finished = false;
            while (split !== null) {
                const record = parseRecord(buffer.slice(0, split.at));
                buffer = buffer.slice(split.at + split.length);
                if (record !== null && take(record)) {
                    finished = true;
                    break;
                }
                split = nextBreak(buffer);
            }
            if (finished) {
                break;
            }
        }

        /*
         * A final record with no trailing blank line, which is what a
         * server that closes immediately after its terminal event
         * produces. Dropping it would mean losing the `done` event -- the
         * one that says whether the build went green -- on a fast close.
         */
        if (stopped === 'end') {
            buffer += decoder.decode();
            if (buffer.trim() !== '') {
                const record = parseRecord(buffer);
                if (record !== null) {
                    take(record);
                }
            }
        }
    } finally {
        /*
         * cancel(), not releaseLock(). See the header: this is the line
         * that actually closes the socket, and without it one tool call per
         * build leaks a connection into a server that refuses the 51st.
         */
        try {
            await reader.cancel();
        } catch {
            /* Already closed by the server, or the body was never readable.
             * Either way there is nothing left to release. */
        }
    }

    return { lines, state, done, error, truncated, stopped };
}
