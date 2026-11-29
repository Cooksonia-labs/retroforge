/*
 * cli/sse.js -- reading text/event-stream without an EventSource.
 *
 * The framing is where this goes wrong, and it goes wrong only under
 * conditions a happy-path test never produces: a record split across two TCP
 * reads, a multi-byte character split across two reads, a heartbeat comment
 * arriving on its own, and a server that closes immediately after its
 * terminal event. All four are driven here by handing the parser chunk
 * boundaries chosen to be awkward.
 *
 * No network and no express: a ReadableStream is built from an array, so this
 * runs unskipped on bare Node.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { events, parseRecord } from '../../cli/sse.js';

/** A body that hands over exactly these chunks, in this order. */
function streamOf(chunks) {
    const encoder = new TextEncoder();
    const queue = chunks.map((chunk) => (
        typeof chunk === 'string' ? encoder.encode(chunk) : chunk
    ));
    let at = 0;
    return new ReadableStream({
        pull(controller) {
            if (at >= queue.length) {
                controller.close();
                return;
            }
            controller.enqueue(queue[at]);
            at += 1;
        },
    });
}

const collect = async (chunks) => {
    const seen = [];
    for await (const record of events(streamOf(chunks))) {
        seen.push(record);
    }
    return seen;
};

/* ------------------------------------------------------------ parseRecord */

test('a named event with data comes through as both', () => {
    assert.deepEqual(parseRecord('event: log\ndata: cc main.c'),
        { event: 'log', data: 'cc main.c' });
});

test('one leading space after the colon is stripped and no more', () => {
    /* `data:  indented` has to keep its second space: compiler output is
     * column-aligned and eating one would misreport a caret position. */
    assert.deepEqual(parseRecord('event: log\ndata:   indented'),
        { event: 'log', data: '  indented' });
    assert.deepEqual(parseRecord('event: log\ndata:no space at all'),
        { event: 'log', data: 'no space at all' });
});

test('multiple data lines join with a newline, per the spec', () => {
    assert.deepEqual(parseRecord('event: done\ndata: {"a":1,\ndata: "b":2}'),
        { event: 'done', data: '{"a":1,\n"b":2}' });
});

test('an unnamed event is `message`, not null', () => {
    assert.deepEqual(parseRecord('data: hello'), { event: 'message', data: 'hello' });
});

test('a record with no data line at all is NOT an event', () => {
    /*
     * server/stream.js sends `: ping` every fifteen seconds. Returning
     * `{event: 'message', data: ''}` for one would make a heartbeat
     * indistinguishable from an empty log line, and `forge new` prints log
     * lines.
     */
    assert.equal(parseRecord(': ping'), null);
    assert.equal(parseRecord('event: log'), null);
    assert.equal(parseRecord(''), null);
    assert.equal(parseRecord('id: 7\nretry: 1000'), null);
});

test('id and retry are ignored rather than mistaken for data', () => {
    assert.deepEqual(parseRecord('id: 7\nevent: log\ndata: x\nretry: 50'),
        { event: 'log', data: 'x' });
});

test('an empty data line is data -- a blank log line is a real log line', () => {
    assert.deepEqual(parseRecord('event: log\ndata: '), { event: 'log', data: '' });
});

/* ------------------------------------------------------------- the stream */

test('events arrive in order, with heartbeats dropped', async () => {
    const seen = await collect([
        ': ping\n\n',
        'event: status\ndata: {"state":"queued"}\n\n',
        'event: log\ndata: cc main.c\n\n',
        ': ping\n\n',
        'event: done\ndata: {"status":"ok"}\n\n',
    ]);
    assert.deepEqual(seen, [
        { event: 'status', data: '{"state":"queued"}' },
        { event: 'log', data: 'cc main.c' },
        { event: 'done', data: '{"status":"ok"}' },
    ]);
});

/*
 * THE TWO CHUNK-BOUNDARY CASES, which are the reason this module exists
 * rather than a split on "\n\n".
 */
test('a record split across reads is reassembled', async () => {
    const whole = 'event: log\ndata: a very long line of compiler output\n\n';
    for (let cut = 1; cut < whole.length; cut += 1) {
        const seen = await collect([whole.slice(0, cut), whole.slice(cut)]);
        assert.deepEqual(seen,
            [{ event: 'log', data: 'a very long line of compiler output' }],
            `split at ${cut}`);
    }
});

test('a multi-byte character split across reads is not corrupted', async () => {
    /*
     * A prompt can carry anything a person typed. Without
     * `decode(..., {stream: true})` the first half of a UTF-8 sequence
     * becomes U+FFFD and the log quietly shows a replacement character --
     * the concern server/tail.js documents on the way out.
     */
    const bytes = new TextEncoder().encode('event: log\ndata: café — ok\n\n');
    for (let cut = 1; cut < bytes.length; cut += 1) {
        const seen = await collect([bytes.slice(0, cut), bytes.slice(cut)]);
        assert.deepEqual(seen, [{ event: 'log', data: 'café — ok' }], `split at ${cut}`);
    }
});

test('several records in one chunk all come through', async () => {
    const seen = await collect([
        'event: log\ndata: one\n\nevent: log\ndata: two\n\nevent: log\ndata: three\n\n',
    ]);
    assert.deepEqual(seen.map((r) => r.data), ['one', 'two', 'three']);
});

test('CRLF framing is accepted, because a proxy may rewrite it', async () => {
    const seen = await collect([
        'event: log\r\ndata: one\r\n\r\nevent: done\r\ndata: {"status":"ok"}\r\n\r\n',
    ]);
    assert.deepEqual(seen, [
        { event: 'log', data: 'one' },
        { event: 'done', data: '{"status":"ok"}' },
    ]);
});

/*
 * THE ONE THAT WOULD LOSE THE ANSWER.
 */
test('a final record with NO trailing blank line still arrives', async () => {
    /*
     * A server that closes straight after its terminal event produces
     * exactly this, and `done` is the event that says whether the forge went
     * green. Dropping it would make every fast-closing run report "the
     * stream ended before the forge did".
     */
    const seen = await collect([
        'event: log\ndata: one\n\n',
        'event: done\ndata: {"status":"ok","download":"/downloads/x-sd.zip"}',
    ]);
    assert.deepEqual(seen.map((r) => r.event), ['log', 'done']);
    assert.match(seen[1].data, /x-sd\.zip/);
});

test('trailing whitespace after the last record is not an event', async () => {
    const seen = await collect(['event: log\ndata: one\n\n', '\n\n   \n']);
    assert.deepEqual(seen.map((r) => r.data), ['one']);
});

test('an empty stream yields nothing and does not hang', async () => {
    assert.deepEqual(await collect([]), []);
    assert.deepEqual(await collect(['']), []);
});

test('a body that is not a stream is refused by name', async () => {
    for (const bad of [null, undefined, 'text', {}]) {
        await assert.rejects(async () => {
            for await (const unused of events(bad)) {
                void unused;
            }
        }, /readable stream body is required/, JSON.stringify(bad));
    }
});

test('abandoning the stream early releases the reader', async () => {
    /*
     * Which is what Ctrl-C and a `done` event both do. A generator left
     * holding a lock pins the socket, and the next command on the same
     * client would block.
     */
    const body = streamOf([
        'event: log\ndata: one\n\n',
        'event: log\ndata: two\n\n',
    ]);
    for await (const record of events(body)) {
        assert.equal(record.data, 'one');
        break;
    }
    /* If the lock were still held this would throw. */
    assert.doesNotThrow(() => body.getReader().releaseLock());
});
