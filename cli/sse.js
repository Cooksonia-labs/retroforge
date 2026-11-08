/*
 * sse.js -- reading `text/event-stream` with no EventSource and no dependency.
 *
 * public/forge.js gets `new EventSource(...)` for free; Node has no such
 * thing, and `eventsource` from npm is a dependency cli/ may not have. The
 * format is small enough to parse honestly: records separated by a blank
 * line, `field: value` lines inside, and that is all server/stream.js emits.
 *
 * THE TWO THINGS THAT GO WRONG, both of which this handles and neither of
 * which a quick split on "\n\n" does:
 *
 *   1. A RECORD STRADDLES A CHUNK. A compiler writes 400 lines in a burst and
 *      TCP hands them over in whatever pieces it likes, so a `data:` line can
 *      arrive in two reads. Everything is buffered until a blank line is
 *      seen.
 *   2. A CODEPOINT STRADDLES A CHUNK. TextDecoder with `{stream: true}` holds
 *      a partial multi-byte character rather than emitting U+FFFD -- the
 *      concern server/tail.js documents for the same reason on the way out.
 *      A game prompt can carry anything a person typed.
 *
 * AND THE TRAP public/forge.js NAMES, carried over because it is the same
 * stream: only `status`, `restart` and `done` are JSON. A `log` line is a RAW
 * line of compiler output, and JSON.parse on it would throw on the first
 * brace a C error message happens to contain. So nothing here parses
 * anything; the caller decides, per event name.
 */

/**
 * One SSE record into `{event, data}`.
 *
 * Pure, so the framing is testable without a socket. Defaults to the event
 * name `message`, which is what the spec says an unnamed event is -- not
 * null, because a caller switching on the name should not have to handle
 * both.
 *
 * Returns null for a record with no `data:` line at all: a lone comment
 * (`: ping`, which server/stream.js sends every fifteen seconds as a
 * heartbeat) is not an event and must not look like one with empty data.
 *
 * @param {string} block the text of one record, without its blank line
 * @returns {{event: string, data: string}|null}
 */
export function parseRecord(block) {
    let event = 'message';
    const data = [];
    let sawData = false;

    for (const rawLine of block.split('\n')) {
        const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
        if (line === '' || line.startsWith(':')) {
            /* A comment. Keep-alives arrive as these and are ignored. */
            continue;
        }
        const colon = line.indexOf(':');
        const field = colon === -1 ? line : line.slice(0, colon);
        /* One optional leading space after the colon is stripped, per the
         * spec -- and `data:  two spaces` must keep the second one, which is
         * why this is a slice and not a trim. */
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
        /* `id` and `retry` are ignored: server/stream.js sends neither, and
         * it has no Last-Event-ID support to resume with -- every connection
         * replays from byte zero, which is what makes a reconnect safe. */
    }

    if (!sawData) {
        return null;
    }
    /* Multiple data lines join with a newline, per the spec. */
    return { event, data: data.join('\n') };
}

/**
 * Every event on a `text/event-stream` body, in order.
 *
 * Takes the `body` off a fetch Response. Uses a reader rather than `for
 * await (const chunk of body)` because async iteration on a web stream is
 * newer than the Node 20 this package claims to support, and a getReader()
 * loop works everywhere.
 *
 * @param {ReadableStream} body
 * @returns {AsyncGenerator<{event: string, data: string}>}
 */
export async function* events(body) {
    if (!body || typeof body.getReader !== 'function') {
        throw new TypeError('a readable stream body is required');
    }
    const reader = body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    try {
        for (;;) {
            const { value, done } = await reader.read();
            if (done) {
                break;
            }
            buffer += decoder.decode(value, { stream: true });

            /*
             * Records end at a blank line. `\r\n\r\n` is accepted as well as
             * `\n\n` because the spec allows either and a proxy may rewrite
             * one into the other; Caddy sits in front of this in production.
             */
            let split = nextBreak(buffer);
            while (split !== null) {
                const record = parseRecord(buffer.slice(0, split.at));
                buffer = buffer.slice(split.at + split.length);
                if (record !== null) {
                    yield record;
                }
                split = nextBreak(buffer);
            }
        }

        /*
         * A final record with no trailing blank line, which is what a server
         * that closes immediately after its terminal event produces. Dropping
         * it would mean losing the `done` event -- the one that says whether
         * the forge went green -- on a fast close.
         */
        buffer += decoder.decode();
        if (buffer.trim() !== '') {
            const record = parseRecord(buffer);
            if (record !== null) {
                yield record;
            }
        }
    } finally {
        /* Releasing the lock lets the caller abandon a stream mid-build --
         * which is what Ctrl-C and a `done` event both do -- without leaving
         * the socket pinned. */
        try {
            reader.releaseLock();
        } catch {
            /* Already released by a cancel; nothing to do. */
        }
    }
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
