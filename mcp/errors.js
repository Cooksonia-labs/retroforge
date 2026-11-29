/*
 * errors.js -- what this server says when it stops, and what a tool returns
 * when it refuses.
 *
 * TWO FAILURE SURFACES, AND THEY ARE NOT THE SAME ONE.
 *
 *   STARTUP fails like a CLI. No token, an unreadable config, a server URL
 *   that is not a URL -- there is no MCP session yet to report into, so it
 *   is one line on stderr and an exit code, exactly as cli/errors.js does
 *   it. The codes are cli/errors.js's deliberately: a wrapper script that
 *   already branches on 2 for "run `forge login`" should not need a second
 *   table because the program wrapping the API changed.
 *
 *   A TOOL fails like a tool. The session is up, the client is waiting, and
 *   throwing would turn a thing the model could recover from into a
 *   protocol error. So a refusal is a RESULT -- `isError: true` with a
 *   sentence naming the next step. tool-design's rule: the hint is what
 *   turns a dead end into a next step, so `no such game` on its own is not
 *   good enough and every refusal here names something to call or run.
 *
 * STDERR, NEVER STDOUT. Under the stdio transport stdout IS the JSON-RPC
 * wire, so a stray `console.log` anywhere in this package corrupts the
 * stream and the client disconnects with a parse error that names none of
 * this. `note()` exists so there is an obvious right way to say something.
 *
 * THE TOKEN IS REDACTED FROM EVERYTHING THIS FILE SHAPES, which matters
 * more here than it does in cli/api.js: a tool result is transcript, and a
 * transcript is pasted into issues, logged by the host and sometimes sent
 * back to a model provider.
 */

export const EXIT_OK = 0;
export const EXIT_FAILED = 1;
export const EXIT_NOT_CONNECTED = 2;

/** How this program names itself in a log line. */
export const PROGRAM = 'forge-mcp';

/**
 * Replaces anything shaped like one of our tokens with a marker.
 *
 * Pattern-based rather than "the token we are holding", so it also catches
 * one echoed back by a confused server or quoted inside a nested error.
 * cli/api.js carries the same regex for the same reason.
 */
export function redact(text) {
    return String(text).replace(/rf_pat_[A-Za-z0-9_-]+/g, 'rf_pat_[redacted]');
}

export class McpServerError extends Error {
    /**
     * @param {string} message one line, no stack, aimed at a person
     * @param {{exitCode?: number, code?: string|null}} options
     */
    constructor(message, { exitCode = EXIT_FAILED, code = null } = {}) {
        super(redact(message));
        this.name = 'McpServerError';
        this.exitCode = exitCode;
        /* The server's machine-readable code, when there was one. */
        this.code = code;
    }
}

/** Not connected, or not any more. Exit 2, so a script can branch on it. */
export const notConnected = (message, code = null) => new McpServerError(message, {
    exitCode: EXIT_NOT_CONNECTED,
    code,
});

/** How a startup failure is printed. cli/errors.js's shape, this program's name. */
export function formatError(error) {
    const code = error?.code ? ` (${error.code})` : '';
    return `${PROGRAM}: ${redact(error?.message ?? String(error))}${code}\n`;
}

/**
 * Anything this package wants to say to a human while it is running.
 *
 * Always stderr. See the header: stdout is the wire.
 */
export function note(message, { stderr = process.stderr } = {}) {
    stderr.write(`${PROGRAM}: ${redact(message)}\n`);
}

/**
 * A successful tool result.
 *
 * Both halves on purpose. `content[0].text` is what every client reads and
 * what the model sees; `structuredContent` is the same data typed, for the
 * clients that use it. The SDK only validates `structuredContent` when a
 * tool declares an `outputSchema`, and these tools deliberately declare
 * none -- a second set of schemas to keep in step with the first buys
 * validation of data we just built ourselves, and gets the whole call
 * rejected when they drift.
 *
 * @param {object} data the structured payload
 * @param {string} [text] prose to lead with; the JSON follows it
 */
export function ok(data, text = null) {
    const body = JSON.stringify(data, null, 2);
    return {
        content: [{ type: 'text', text: redact(text ? `${text}\n\n${body}` : body) }],
        structuredContent: data,
    };
}

/**
 * A refusal.
 *
 * `isError: true` rather than a throw, so the model gets the sentence and
 * can act on it. The sentence must say what to do next -- see the header.
 *
 * @param {string} message one line naming the problem AND the remedy
 * @param {object} [data] anything structured worth carrying alongside
 */
export function refuse(message, data = null) {
    const text = redact(message);
    return {
        isError: true,
        content: [{ type: 'text', text }],
        ...(data ? { structuredContent: { error: text, ...data } } : {}),
    };
}
