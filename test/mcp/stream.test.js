/*
 * mcp/stream.js -- reading a build log out of SSE and then LETTING GO.
 *
 * THE TESTS THAT MATTER ARE THE ONES ABOUT STOPPING. The framing cases
 * below are a transcription of cli/sse.js's, which are already proven; what
 * is new in this module, and what could genuinely break a running server,
 * is that a drain against a stream which never ends must still return, must
 * cancel the connection, and must leave no timer behind.
 *
 * Each of those three is a different failure and none implies the others:
 *
 *   a drain that never returns   hangs the client's turn forever
 *   a drain that never cancels   leaks a socket per call, and
 *                                server/stream.js refuses the 51st with a
 *                                503 -- so a long session silently loses
 *                                the ability to read logs at all
 *   a timer left pending         keeps the event loop alive, which turns a
 *                                passing test suite into one that prints
 *                                its results and then never exits
 *
 * The last is why the endless-stream test asserts on `cancelled` rather
 * than just completing: a `node --test` run that hangs AFTER reporting
 * success is a failure that looks exactly like a pass in CI logs.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { drain, parseRecord } from '../../mcp/stream.js';

/** A body that yields the given chunks and then ends. */
function bodyOf(chunks) {
    const encoder = new TextEncoder();
    return new ReadableStream({
        start(controller) {
            for (const chunk of chunks) {
                controller.enqueue(encoder.encode(chunk));
            }
            controller.close();
        },
    });
}

/**
 * A body that never ends, and records whether it was cancelled.
 *
 * Deliberately produces nothing after the first burst: that is exactly
 * what server/stream.js does once it has replayed the backlog, apart from
 * a `: ping` comment every fifteen seconds.
 */
function endlessBody(first = '') {
    const state = { cancelled: false };
    const stream = new ReadableStream({
        start(controller) {
            if (first !== '') {
                controller.enqueue(new TextEncoder().encode(first));
            }
        },
        pull() {
            /* Never resolves. The reader waits; the drain's idle timer is
             * the only thing that can end this. */
            return new Promise(() => {});
        },
        cancel() {
            state.cancelled = true;
        },
    });
    return { stream, state };
}

/* ------------------------------------------------------------- the framing */

test('one record becomes an event, and a comment becomes nothing', () => {
    assert.deepEqual(parseRecord('event: log\ndata: cc main.c'),
        { event: 'log', data: 'cc main.c' });

    /* `: ping` is a heartbeat, not an event with empty data -- treating it
     * as one would put blank lines in every build log. */
    assert.equal(parseRecord(': ping'), null);
    assert.equal(parseRecord(''), null);
});

test('an unnamed event is `message`, per the spec', () => {
    assert.deepEqual(parseRecord('data: bare'), { event: 'message', data: 'bare' });
});

test('exactly one leading space is stripped after the colon', () => {
    /* `data:  two spaces` must keep the second. A trim would eat
     * indentation out of compiler output, which is how a nested error
     * message becomes unreadable. */
    assert.deepEqual(parseRecord('data:  two spaces'), { event: 'message', data: ' two spaces' });
    assert.deepEqual(parseRecord('data:no space'), { event: 'message', data: 'no space' });
});

test('multiple data lines join with a newline', () => {
    assert.deepEqual(parseRecord('event: log\ndata: one\ndata: two'),
        { event: 'log', data: 'one\ntwo' });
});

/* --------------------------------------------------------- draining a log */

test('a finished stream yields its lines and its done payload', async () => {
    const result = await drain(bodyOf([
        'event: log\ndata: cc main.c\n\n',
        'event: log\ndata: elf2dol game.elf\n\n',
        'event: done\ndata: {"id":"build_0","state":"done","artifacts":[]}\n\n',
    ]));

    assert.deepEqual(result.lines, ['cc main.c', 'elf2dol game.elf']);
    assert.equal(result.state, 'done');
    assert.equal(result.done.id, 'build_0');
    assert.equal(result.stopped, 'done');
});

test('a record split across chunks is still one record', () => {
    /*
     * A compiler writes 400 lines in a burst and TCP hands them over in
     * whatever pieces it likes, so a `data:` line can arrive in two reads.
     * A quick split on "\n\n" gets this wrong.
     */
    return drain(bodyOf(['event: log\nda', 'ta: cc ma', 'in.c\n\n'])).then((result) => {
        assert.deepEqual(result.lines, ['cc main.c']);
    });
});

test('a multi-byte character split across chunks is not mangled', async () => {
    /* A game prompt can carry anything a person typed, and the log quotes
     * it verbatim. TextDecoder with {stream: true} holds the partial
     * codepoint rather than emitting U+FFFD. */
    const bytes = new TextEncoder().encode('event: log\ndata: café\n\n');
    const result = await drain(bodyOf([]) && new ReadableStream({
        start(controller) {
            controller.enqueue(bytes.slice(0, 20));
            controller.enqueue(bytes.slice(20));
            controller.close();
        },
    }));

    assert.deepEqual(result.lines, ['café']);
});

test('a final record with no trailing blank line is not dropped', async () => {
    /*
     * What a server that closes immediately after its terminal event
     * produces. Losing it would mean losing the `done` event -- the one
     * that says whether the build went green -- on a fast close.
     */
    const result = await drain(bodyOf(['event: done\ndata: {"state":"failed"}']));

    assert.equal(result.state, 'failed');
    assert.equal(result.done.state, 'failed');
});

test('a status event updates the state without being a line', async () => {
    const result = await drain(bodyOf([
        'event: status\ndata: {"id":"build_0","state":"running","position":0}\n\n',
        'event: log\ndata: configuring\n\n',
    ]));

    assert.equal(result.state, 'running');
    assert.deepEqual(result.lines, ['configuring'],
        'a status event must not appear as a log line');
});

test('a log line that looks like JSON is NOT parsed', async () => {
    /*
     * The trap public/forge.js names. Only status/restart/done are JSON; a
     * `log` is raw compiler output, and a C error message containing a
     * brace would throw if this file parsed everything.
     */
    const result = await drain(bodyOf([
        'event: log\ndata: error: expected `}` before `{` token\n\n',
    ]));

    assert.deepEqual(result.lines, ['error: expected `}` before `{` token']);
});

/* -------------------------------------------------------------- stopping */

test('an endless stream still returns, and the connection is CANCELLED', async () => {
    /*
     * THE TEST THIS FILE EXISTS FOR. server/stream.js replays the backlog
     * and then stays open, sending a comment every fifteen seconds -- so
     * every successful call ends up here, not at a closed stream. Without
     * the idle timeout this never returns; without the cancel it returns
     * and leaks the socket.
     */
    const { stream, state } = endlessBody('event: log\ndata: cc main.c\n\n');

    const result = await drain(stream, { idleMs: 40, deadlineMs: 2000 });

    assert.deepEqual(result.lines, ['cc main.c']);
    assert.equal(result.stopped, 'idle');
    assert.equal(state.cancelled, true,
        'the body must be cancelled -- releasing a lock does not close a '
        + 'connection, and server/stream.js refuses the 51st');
});

test('a stream that says nothing at all returns empty rather than hanging', async () => {
    const { stream, state } = endlessBody();

    const result = await drain(stream, { idleMs: 40, deadlineMs: 2000 });

    assert.deepEqual(result.lines, []);
    assert.equal(result.stopped, 'idle');
    assert.equal(state.cancelled, true);
});

test('the deadline bounds a stream that keeps talking forever', async () => {
    /*
     * The idle timer cannot end a chatty stream -- a build that logs
     * continuously never goes quiet. The deadline is the second bound and
     * it is the one that keeps a tool call from running until the client
     * gives up.
     */
    const state = { cancelled: false };
    const encoder = new TextEncoder();
    const chatty = new ReadableStream({
        pull(controller) {
            controller.enqueue(encoder.encode('event: log\ndata: still going\n\n'));
        },
        cancel() {
            state.cancelled = true;
        },
    });

    const started = Date.now();
    const result = await drain(chatty, { idleMs: 1000, deadlineMs: 150, maxLines: 10_000 });
    const took = Date.now() - started;

    assert.equal(result.stopped, 'deadline');
    assert.ok(state.cancelled, 'a deadline stop must cancel too');
    assert.ok(took < 1000,
        `took ${took}ms -- the deadline did not bound it, the idle timer did`);
    assert.ok(result.lines.length > 0, 'it should have collected something first');
});

test('the line cap keeps the END of a log, which is where a failure is', async () => {
    /*
     * Dropping the newest instead would hand back the configure step of a
     * build that died in linking -- the half nobody needs.
     */
    const chunks = [];
    for (let index = 0; index < 20; index += 1) {
        chunks.push(`event: log\ndata: line ${index}\n\n`);
    }

    const result = await drain(bodyOf(chunks), { maxLines: 5 });

    assert.equal(result.lines.length, 5);
    assert.deepEqual(result.lines, ['line 15', 'line 16', 'line 17', 'line 18', 'line 19']);
    assert.equal(result.truncated, true);
});

test('a body that is not a stream is a programming error, not a refusal', async () => {
    /* A TypeError, because nothing a server or a model can do produces
     * this -- only a bug in the caller. */
    await assert.rejects(() => drain(null), TypeError);
    await assert.rejects(() => drain({}), TypeError);
});
