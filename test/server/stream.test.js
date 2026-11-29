/*
 * The SSE stream, end to end over a real socket.
 *
 * The line-framing edge cases live in tail.test.js; what is tested here is
 * the part only a live connection can show:
 *
 *   - A job that has been accepted but has no log yet does NOT 404. There is
 *     a window between POST and forge creating the file, and a stream that
 *     refused during it would make every fast client think the slug was
 *     wrong.
 *   - The whole log is replayed, so a curl attaching late still sees the
 *     build from the beginning.
 *   - The stream ENDS. A client that is never told the run is over has to
 *     guess, and the obvious thing to guess on -- "## Result:" in the log --
 *     is wrong twice: `forge review` appends after it, and a killed run
 *     never writes one.
 *   - It ends on a KILLED run too, reporting `interrupted` rather than
 *     hanging, which is the case Prompt 21 is really about.
 *
 * Intervals are driven down to milliseconds so none of this sleeps for long.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createApp, loadExpress } from '../../server/app.js';

let expressAvailable = true;
try {
    await loadExpress();
} catch {
    expressAvailable = false;
}

const FAST = { pollMs: 10, heartbeatMs: 20, idleEndMs: 150 };


function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-stream-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(join(dir, 'games'), { recursive: true });
    mkdirSync(join(dir, 'dist'), { recursive: true });
    return dir;
}

/* A queue whose job state the test sets by hand. */
function stubQueue(job = null) {
    return {
        current: job,
        job(slug) {
            return this.current && this.current.slug === slug ? this.current : null;
        },
        activeJobs() {
            return this.current ? [this.current] : [];
        },
        position: () => null,
        enqueue: () => {
            throw new Error('not used here');
        },
    };
}

async function serve(repoRoot, queue, streamOptions = FAST) {
    const app = await createApp({ repoRoot, queue, streamOptions });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    return `http://127.0.0.1:${server.address().port}`;
}

/*
 * Reads the stream to its end and parses the events out. Returns once the
 * server closes the connection, which is itself the thing most of these
 * tests are asserting.
 */
async function readStream(url, { timeoutMs = 5000, onOpen = null } = {}) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    let body = '';
    try {
        const response = await fetch(url, { signal: abort.signal });
        /* The response headers are in, so the server has accepted the stream
         * and its poller is now running. A caller that has to act WHILE the
         * stream is open needs to time from here, not from the call -- see the
         * restart test. */
        if (onOpen) {
            onOpen();
        }
        if (response.status !== 200) {
            return { status: response.status, json: await response.json(), events: [] };
        }
        body = await response.text();
    } catch (cause) {
        if (cause.name !== 'AbortError') {
            throw cause;
        }
        return { status: 200, timedOut: true, events: [] };
    } finally {
        clearTimeout(timer);
    }

    return { status: 200, events: parseEvents(body), headers: null };
}

/* One parser, two readers. Extracted when openStream below needed it, rather
 * than copied -- two SSE parsers is two chances for one to drift. */
function parseEvents(body) {
    return body.split('\n\n')
        .map((block) => block.trim())
        .filter((block) => block.length > 0 && !block.startsWith(':'))
        .map((block) => {
            const event = /^event: (.+)$/m.exec(block)?.[1] ?? 'message';
            const data = block.split('\n')
                .filter((line) => line.startsWith('data: '))
                .map((line) => line.slice(6))
                .join('\n');
            return { event, data };
        });
}

/*
 * The same, but readable WHILE it is open -- for the tests that have to act
 * at a point in the middle of a stream.
 *
 * `readStream` above awaits `response.text()`, which buffers to close, so a
 * test that needs to write something only after the stream has read the
 * ORIGINAL log had nothing to wait on and slept for a guess instead. That is
 * what made the restart test flaky: under the full suite's parallel load the
 * guess was sometimes wrong, the rewrite landed before the first read, no
 * signature was ever established, and the failure read as broken restart
 * detection rather than as a clock.
 *
 * So this one drains `response.body` chunk by chunk into `seen`, which the
 * caller can poll. Same parsing, same return shape, available as a promise.
 */
function openStream(url, { timeoutMs = 10_000 } = {}) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    const live = { seen: '' };

    live.finished = (async () => {
        try {
            const response = await fetch(url, { signal: abort.signal });
            if (response.status !== 200) {
                return { status: response.status, json: await response.json(), events: [] };
            }
            const decoder = new TextDecoder();
            for await (const chunk of response.body) {
                live.seen += decoder.decode(chunk, { stream: true });
            }
            return { status: 200, events: parseEvents(live.seen) };
        } catch (cause) {
            if (cause.name !== 'AbortError') {
                throw cause;
            }
            return { status: 200, timedOut: true, events: parseEvents(live.seen) };
        } finally {
            clearTimeout(timer);
        }
    })();

    return live;
}

/**
 * Waits for something to become true, rather than for a length of time.
 *
 * The whole point of the two functions above it. A sleep encodes a guess
 * about how fast the machine is; this encodes the condition the next line
 * actually depends on, and says which condition failed when it gives up.
 */
async function until(what, condition, { timeoutMs = 5000 } = {}) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (condition()) {
            return;
        }
        /* eslint-disable-next-line no-await-in-loop -- polling is the point */
        await new Promise((resolve) => { setTimeout(resolve, 5); });
    }
    throw new Error(`timed out waiting for ${what}`);
}

const logLines = (events) => events.filter((e) => e.event === 'log').map((e) => e.data);
const lastOf = (events, name) => events.filter((e) => e.event === name).at(-1);

function writeLog(repoRoot, slug, text) {
    const dir = join(repoRoot, 'games', slug);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'forge-log.md'), text);
    return join(dir, 'forge-log.md');
}

function writeRecord(repoRoot, slug, status) {
    writeFileSync(join(repoRoot, 'games', slug, 'game.json'), `${JSON.stringify({
        slug, title: slug.toUpperCase(), prompt: slug, template: 'top-down',
        parent: null, createdAt: '2026-10-18T00:00:00.000Z', status,
    }, null, 2)}\n`);
}

test('a slug nobody has heard of is a 404', { skip: !expressAvailable }, async () => {
    const base = await serve(scratch(), stubQueue());
    const result = await readStream(`${base}/api/forge/never-forged/stream`);
    assert.equal(result.status, 404);
    assert.equal(result.json.error, 'no such game');
});

test('a queued job with no log yet is streamed, not refused', { skip: !expressAvailable }, async () => {
    /*
     * forge creates the log after scaffolding (run.js:154), so between the
     * POST and the first byte there is a real window with a job and no file.
     * 404ing there would make every fast client think it got the slug wrong.
     */
    const repoRoot = scratch();
    const queue = stubQueue({ slug: 'queued-game', state: 'queued', position: 2 });
    const base = await serve(repoRoot, queue);

    const response = await fetch(`${base}/api/forge/queued-game/stream`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/event-stream/);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('cache-control'), 'no-cache, no-transform');

    /* It is open and waiting. Read one event, then let go. */
    const reader = response.body.getReader();
    const { value } = await reader.read();
    const first = Buffer.from(value).toString('utf8');
    assert.match(first, /event: status/);
    assert.match(first, /"state":"queued"/);
    assert.match(first, /"position":2/);
    await reader.cancel();
});

test('the whole log is replayed and the stream closes when the job is done', { skip: !expressAvailable }, async () => {
    const repoRoot = scratch();
    writeLog(repoRoot, 'finished-game',
        '# Forge log: finished-game\n\n- **Started:** 2026-10-18T02:11:29Z\n\n---\n\n## Result: FORGED\n');
    writeRecord(repoRoot, 'finished-game', 'ok');
    writeFileSync(join(repoRoot, 'dist', 'finished-game-sd.zip'), 'zip');

    const queue = stubQueue({ slug: 'finished-game', state: 'done', position: null });
    const base = await serve(repoRoot, queue);

    const { events } = await readStream(`${base}/api/forge/finished-game/stream`);

    assert.deepEqual(logLines(events), [
        '# Forge log: finished-game',
        '',
        '- **Started:** 2026-10-18T02:11:29Z',
        '',
        '---',
        '',
        '## Result: FORGED',
    ]);

    const done = lastOf(events, 'done');
    assert.ok(done, 'the stream never said it was over');
    assert.deepEqual(JSON.parse(done.data), {
        slug: 'finished-game',
        status: 'ok',
        download: '/downloads/finished-game-sd.zip',
    });
});

test('lines written while the stream is open arrive, then it ends', { skip: !expressAvailable }, async () => {
    const repoRoot = scratch();
    const path = writeLog(repoRoot, 'live-game', 'first line\n');
    const queue = stubQueue({ slug: 'live-game', state: 'running', position: 0 });
    const base = await serve(repoRoot, queue);

    const pending = readStream(`${base}/api/forge/live-game/stream`);

    /* Append after the stream is already attached, then finish the run the
     * way forge does: record last. */
    await new Promise((resolve) => setTimeout(resolve, 50));
    appendFileSync(path, 'second line\n');
    await new Promise((resolve) => setTimeout(resolve, 50));
    appendFileSync(path, 'third line\n');
    writeRecord(repoRoot, 'live-game', 'ok');
    queue.current = { slug: 'live-game', state: 'done', position: null };

    const { events } = await pending;
    assert.deepEqual(logLines(events), ['first line', 'second line', 'third line']);
    assert.equal(JSON.parse(lastOf(events, 'done').data).status, 'ok');
});

test('a killed run ends the stream and reports interrupted', { skip: !expressAvailable }, async () => {
    /*
     * THE CASE PROMPT 21 IS ABOUT. The server was stopped mid-build: there
     * is a log, it never reached its end marker, and there is no record.
     * The stream must not hang, and must not call it a build failure.
     */
    const repoRoot = scratch();
    writeLog(repoRoot, 'killed-game', '# Forge log: killed-game\n\n## 1. agent-sdk -- initial\n');
    const base = await serve(repoRoot, stubQueue());

    const { events } = await readStream(`${base}/api/forge/killed-game/stream`);

    assert.deepEqual(logLines(events), [
        '# Forge log: killed-game', '', '## 1. agent-sdk -- initial',
    ]);
    const done = JSON.parse(lastOf(events, 'done').data);
    assert.equal(done.status, 'interrupted');
    assert.equal(done.download, null);
});

test('a re-forge over the same slug is announced as a restart', { skip: !expressAvailable }, async () => {
    /* Splicing two runs into one stream would read as a single incoherent
     * build, so the client is told the log it was showing is gone. */
    const repoRoot = scratch();
    const header = (stamp) => '# Forge log: redone-game\n'
        + `\n- **Started:** ${stamp}\n`;
    const path = writeLog(repoRoot, 'redone-game', `${header('2026-10-18T02:11:29Z')}old line\n`);
    const queue = stubQueue({ slug: 'redone-game', state: 'running', position: 0 });
    const base = await serve(repoRoot, queue);

    /*
     * NO SLEEPS. Each step waits for the condition the NEXT step depends on,
     * which is what makes this deterministic -- the two 60ms guesses it used
     * to make were the whole flake: under load the rewrite could land before
     * the stream had read the original log, so there was no signature to
     * compare against and no restart to announce.
     */
    const pending = openStream(`${base}/api/forge/redone-game/stream`);
    await until('the original log to reach the client',
        () => pending.seen.includes('old line'));

    writeFileSync(path, `${header('2026-10-18T09:00:00Z')}brand new line\n`);
    await until('the rewritten log to reach the client',
        () => pending.seen.includes('brand new line'));

    writeRecord(repoRoot, 'redone-game', 'ok');
    queue.current = { slug: 'redone-game', state: 'done', position: null };

    const { events } = await pending.finished;
    assert.ok(events.some((e) => e.event === 'restart'), 'the restart went unannounced');
    const lines = logLines(events);
    assert.ok(lines.includes('old line'));
    assert.ok(lines.includes('brand new line'));
    /* The new header was re-sent, rather than the stream carrying on from
     * the middle of the new file. */
    assert.ok(lines.includes('- **Started:** 2026-10-18T09:00:00Z'));
});

test('a log line cannot forge an SSE event of its own', { skip: !expressAvailable }, async () => {
    /*
     * The prompt is echoed verbatim into the log header, so a line arriving
     * here can contain anything somebody typed into the forge box. A bare
     * carriage return is the one character that would end the data field
     * early and let the rest be read as a new event.
     */
    const repoRoot = scratch();
    writeLog(repoRoot, 'sneaky-game',
        '- **Prompt:** `a game\rdata: injected\revent: done`\n');
    writeRecord(repoRoot, 'sneaky-game', 'ok');
    const base = await serve(repoRoot, stubQueue());

    const { events } = await readStream(`${base}/api/forge/sneaky-game/stream`);

    assert.deepEqual(logLines(events),
        ['- **Prompt:** `a gamedata: injectedevent: done`']);
    /* Exactly one terminal event, and it is the server's own. */
    assert.equal(events.filter((e) => e.event === 'done').length, 1);
    assert.equal(JSON.parse(lastOf(events, 'done').data).slug, 'sneaky-game');
});
