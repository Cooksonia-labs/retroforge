/*
 * Starting a studio session and watching it, end to end over HTTP.
 *
 * THE SESSION IS FAKED, THE REST IS REAL. A genuine `forge studio` run needs a
 * GitHub credential, spends about $14 and takes up to ninety minutes, so the
 * child process is injected -- but everything between it and the browser is
 * the shipping code: the real runner, the real SSE handler, the real
 * server/tail.js over a real file on disk, and a real HTTP request reading
 * real `event:` frames. What is stubbed is the thing that costs money; what is
 * asserted is the thing that could be wrong.
 *
 * The fake writes its log the way the worker does -- a line at a time, flushed
 * -- because a fake that wrote everything at once would pass a stream that
 * only worked at the end, which is the exact failure this feature exists to
 * avoid.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createApp, loadExpress } from '../../server/app.js';
import { LOCAL_OWNER } from '../../server/auth.js';
import { createSessionLog } from '../../forge/session-log.js';
import { createStudioRunner, sessionLogPathFor } from '../../server/studio-runner.js';
import { DEFAULT_STUDIO_IDLE_MS } from '../../server/studio-stream.js';

let expressAvailable = true;
try {
    await loadExpress();
} catch {
    expressAvailable = false;
}

const REPO = 'Linc138/demo-project';
const OWNER_DIR = LOCAL_OWNER.replace(/[^A-Za-z0-9._-]+/g, '-');
const PR = 'https://github.com/Linc138/demo-project/pull/9';

function scratch() {
    const root = mkdtempSync(join(tmpdir(), 'retroforge-sstream-'));
    test.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'games'), { recursive: true });
    mkdirSync(join(root, 'dist'), { recursive: true });
    const clone = join(root, 'workspace', OWNER_DIR, 'Linc138', 'demo-project');
    mkdirSync(join(clone, '.git'), { recursive: true });
    writeFileSync(join(clone, 'Makefile'), 'RETROFORGE_TARGET ?= gba\n');
    return { root, clone };
}

/*
 * A child that behaves like `forge/cli.js studio`: writes its live log a line
 * at a time, then exits with the documented contract -- 0 and the bare pull
 * request URL as the LAST line of stdout, or 1 for "changed nothing".
 */
/*
 * EVERY TIMER THIS FILE CREATES, so none outlives its test.
 *
 * The first version leaked them and the suite HUNG -- not on an assertion,
 * on teardown. A fake still ticking when `scratch()`'s rmSync hook deleted
 * its directory threw inside a timer callback, and a timer still pending kept
 * the process alive after every test had passed. --test-timeout cannot help:
 * the tests had already finished.
 */
const timers = new Set();
test.after(() => {
    for (const timer of timers) {
        clearInterval(timer);
        clearTimeout(timer);
    }
    timers.clear();
});

function fakeSpawn({ lines = ['- `read_file` -- PLAN.md'], exitCode = 0, stdout = PR, stderr = '', hold = false } = {}) {
    return ({ logPath }) => {
        const child = new EventEmitter();
        child.stdout = new EventEmitter();
        child.stderr = new EventEmitter();

        const log = createSessionLog({ path: logPath, startedAt: new Date().toISOString() });
        let i = 0;
        const tick = setInterval(() => {
            try {
                if (i < lines.length) {
                    log.note(lines[i]);
                    i += 1;
                    return;
                }
                /* `hold` keeps the slot occupied without ever finishing, which
                 * is what the one-at-a-time refusal needs to observe. */
                if (hold) {
                    return;
                }
                clearInterval(tick);
                timers.delete(tick);
                log.end(exitCode === 0 ? 'opened a pull request' : 'changed nothing');
                if (stdout) {
                    child.stdout.emit('data', `forge: working\n${stdout}\n`);
                }
                if (stderr) {
                    child.stderr.emit('data', `${stderr}\n`);
                }
                child.emit('close', exitCode);
            } catch {
                /* The scratch directory is gone: the test is over. Stop
                 * rather than throwing out of a timer. */
                clearInterval(tick);
                timers.delete(tick);
            }
        }, 15);
        timers.add(tick);

        return child;
    };
}

async function serve(root, runner) {
    /*
     * rateLimits: false because this file drives many studio sessions in a
     * row, and Prompt 55 put /api/studio/session behind the `studioAgent`
     * bucket. Without it the later tests get 429, the SSE stream never opens,
     * and readStream's abort looks like a hung server rather than a limiter
     * doing its job. createApp documents this switch as "only in tests"; the
     * production default stays on.
     */
    const app = await createApp({
        repoRoot: root, queue: stubQueue(), studioRunner: runner, rateLimits: false,
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => {
        /*
         * closeAllConnections FIRST, and it is not optional here. Node's
         * fetch keeps its sockets alive, so a test that only POSTs leaves one
         * open and `server.close()` -- which waits for every connection to
         * end -- never calls back. The suite then passes its assertions and
         * HANGS, with the test runner's own --test-timeout powerless because
         * the test already finished; what is stuck is the process.
         *
         * The tests that read a stream to its end happen to avoid it, which
         * is what made this look like a problem with the one test rather than
         * with the harness.
         */
        server.closeAllConnections?.();
        server.close(resolve);
    }));
    return `http://127.0.0.1:${server.address().port}`;
}

function stubQueue() {
    return {
        job: () => null, activeJobs: () => [], position: () => null,
        enqueue: () => { throw new Error('not used here'); },
    };
}

/** Reads an SSE response to its end and parses the frames out. */
async function readStream(url, { timeoutMs = 8000 } = {}) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    const events = [];
    try {
        const response = await fetch(url, { signal: abort.signal });
        if (response.status !== 200) {
            return { status: response.status, events, json: await response.json() };
        }
        let body = '';
        for await (const chunk of response.body) {
            body += Buffer.from(chunk).toString('utf8');
        }
        for (const frame of body.split('\n\n')) {
            const name = /^event: (.+)$/m.exec(frame);
            const data = /^data: ([\s\S]*)$/m.exec(frame);
            if (name) {
                events.push({ event: name[1], data: data?.[1] ?? '' });
            }
        }
        return { status: 200, events };
    } finally {
        clearTimeout(timer);
    }
}

const post = async (base, path, body) => {
    const response = await fetch(`${base}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
};

/* ------------------------------------------------------- end to end ------ */

test('a session is watchable while it runs and ends at a real pull request link', { skip: !expressAvailable }, async () => {
    /*
     * THE DONE-WHEN, as far as it can be reached without a credential. The
     * log lines arrive as `log` frames while the child is still running, and
     * the terminal `done` frame carries the URL -- which is why the URL rides
     * the event rather than making the page poll for it afterwards.
     */
    const { root } = scratch();
    const runner = createStudioRunner({
        repoRoot: root,
        spawnSession: fakeSpawn({
            lines: ['- `read_file` -- PLAN.md', '- `write_file` -- source/main.c', '- `done`'],
        }),
    });
    const base = await serve(root, runner);

    const started = await post(base, '/api/studio/session', { repo: REPO, milestone: 'M3' });
    assert.equal(started.status, 202);
    assert.equal(started.body.milestone, 'M3');

    const { events } = await readStream(`${base}/api/studio/stream?repo=${REPO}`);
    const logs = events.filter((e) => e.event === 'log').map((e) => e.data);
    const done = events.find((e) => e.event === 'done');

    assert.ok(logs.some((l) => l.includes('read_file')), logs.join(' | '));
    assert.ok(logs.some((l) => l.includes('write_file')), 'later lines arrived too');
    assert.ok(done, 'the stream must terminate with a done event');

    const payload = JSON.parse(done.data);
    assert.equal(payload.state, 'done');
    assert.equal(payload.changed, true);
    assert.equal(payload.pullRequest, PR, 'the pull request link is the point of the feature');
});

test('the log is streamed as it is written, not delivered in one lump at the end', { skip: !expressAvailable }, async () => {
    /*
     * The liveness claim at the HTTP layer. A `log` frame must arrive BEFORE
     * the `done` frame -- a stream that collected everything and flushed at
     * close would satisfy the test above and fail this one.
     */
    const { root } = scratch();
    const runner = createStudioRunner({
        repoRoot: root,
        spawnSession: fakeSpawn({ lines: ['- `read_file` -- one', '- `read_file` -- two'] }),
    });
    const base = await serve(root, runner);
    await post(base, '/api/studio/session', { repo: REPO });

    const { events } = await readStream(`${base}/api/studio/stream?repo=${REPO}`);
    const firstLog = events.findIndex((e) => e.event === 'log');
    const doneAt = events.findIndex((e) => e.event === 'done');

    assert.ok(firstLog !== -1, 'no log frames at all');
    assert.ok(firstLog < doneAt, 'every log line arrived at or after the end');
});

/* ------------------------------------------------------- the outcomes ---- */

test('exit 1 is "changed nothing", which is an outcome and not a failure', { skip: !expressAvailable }, async () => {
    /*
     * forge/cli.js's studio command exits 1 when the agent changed no files.
     * Reporting that as a crash would send somebody hunting for a bug in a
     * session that worked and correctly declined to open an empty pull
     * request.
     */
    const { root } = scratch();
    const runner = createStudioRunner({
        repoRoot: root,
        spawnSession: fakeSpawn({ exitCode: 1, stdout: '', stderr: 'nothing to change' }),
    });
    const base = await serve(root, runner);
    await post(base, '/api/studio/session', { repo: REPO });

    const { events } = await readStream(`${base}/api/studio/stream?repo=${REPO}`);
    const payload = JSON.parse(events.find((e) => e.event === 'done').data);

    assert.equal(payload.state, 'done', 'not failed');
    assert.equal(payload.changed, false);
    assert.equal(payload.pullRequest, null);
    assert.match(payload.error, /nothing to change/, 'and it says why');
});

test('exit 1 with NO log is a refusal that never ran, not "changed nothing"', { skip: !expressAvailable }, async () => {
    /*
     * MEASURED ON A REAL RUN, not imagined. forge/cli.js exits 1 both when
     * the agent changed no files AND when the command refuses before
     * starting -- no stored connection, no RETROFORGE_TOKEN_KEY, an
     * unresolvable milestone. On this machine a missing token key exits 1
     * with no live log, and the first version of the runner reported it as
     * "finished with no changes": somebody would read that as their agent
     * having run and found nothing to do, when it never ran at all.
     *
     * The live log is created only once the session reaches the worker, so
     * its absence is the signal. This fake writes none.
     */
    const { root } = scratch();
    const runner = createStudioRunner({
        repoRoot: root,
        spawnSession: () => {
            const child = new EventEmitter();
            child.stdout = new EventEmitter();
            child.stderr = new EventEmitter();
            const timer = setTimeout(() => {
                timers.delete(timer);
                child.stderr.emit('data', 'forge: RETROFORGE_TOKEN_KEY is not set\n');
                child.emit('close', 1);
            }, 20);
            timers.add(timer);
            return child;
        },
    });
    const base = await serve(root, runner);
    await post(base, '/api/studio/session', { repo: REPO });

    const { events } = await readStream(`${base}/api/studio/stream?repo=${REPO}`);
    const payload = JSON.parse(events.find((e) => e.event === 'done').data);

    assert.equal(payload.state, 'failed', 'a session that never started is not a clean finish');
    assert.notEqual(payload.changed, false, 'it did not "change nothing"; it never ran');
    assert.match(payload.error, /RETROFORGE_TOKEN_KEY/, 'and it names the real reason');
});

test('a crash is reported as failed, distinctly from changing nothing', { skip: !expressAvailable }, async () => {
    const { root } = scratch();
    const runner = createStudioRunner({
        repoRoot: root,
        spawnSession: fakeSpawn({ exitCode: 2, stdout: '', stderr: 'the clone could not be read' }),
    });
    const base = await serve(root, runner);
    await post(base, '/api/studio/session', { repo: REPO });

    const { events } = await readStream(`${base}/api/studio/stream?repo=${REPO}`);
    const payload = JSON.parse(events.find((e) => e.event === 'done').data);

    assert.equal(payload.state, 'failed');
    assert.match(payload.error, /could not be read/);
});

/* ------------------------------------------------------- one at a time --- */

test('a second session is refused BY NAME rather than silently queued', { skip: !expressAvailable }, async () => {
    /*
     * A milestone runs for up to ninety minutes against a $14 budget. Holding
     * somebody's click for that long without saying so is worse than
     * refusing, and 409 says "something else has the slot" rather than
     * "something is broken".
     */
    const { root } = scratch();
    const runner = createStudioRunner({
        repoRoot: root,
        spawnSession: fakeSpawn({ lines: ['- `read_file` -- slow'], hold: true }),
    });
    const base = await serve(root, runner);

    assert.equal((await post(base, '/api/studio/session', { repo: REPO })).status, 202);
    const second = await post(base, '/api/studio/session', { repo: REPO });

    assert.equal(second.status, 409);
    assert.match(second.body.error, /already running/);
});

/* ------------------------------------------------------------ the gate --- */

test('the idle timeout is the session timeout, not the build stream\'s sixty seconds', () => {
    /*
     * The single number that would break this feature rather than degrade it.
     * A studio agent can think for many minutes between tool calls inside a
     * 90-minute budget, so stream.js's 60s idle-end would cut the stream
     * mid-session, every session, and look exactly like a crash.
     */
    assert.ok(DEFAULT_STUDIO_IDLE_MS > 90 * 60 * 1000,
        `idle-end ${DEFAULT_STUDIO_IDLE_MS}ms must outlast a 90-minute session`);
});

test('the live log is a SIBLING of the clone, never inside it', () => {
    /*
     * CLAUDE.md's workspace rule: `commitAll` runs `git add --all`, so
     * anything written inside the checkout lands in a stranger's pull
     * request -- the description.md bug, one file over.
     */
    const path = sessionLogPathFor('/w/user/org/repo');

    assert.equal(path, '/w/user/org/repo.session-log.md');
    assert.ok(!path.startsWith('/w/user/org/repo/'), 'it must not be inside the clone');
});

test('starting a session on a name that is not a repository is refused', { skip: !expressAvailable }, async () => {
    const { root } = scratch();
    const base = await serve(root, createStudioRunner({ repoRoot: root, spawnSession: fakeSpawn() }));
    const outcome = await post(base, '/api/studio/session', { repo: '../../elsewhere' });

    assert.equal(outcome.status, 400);
    assert.ok(!outcome.body.error.includes(root), 'and it leaks no path');
});
