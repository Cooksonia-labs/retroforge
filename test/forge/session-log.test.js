/*
 * The live session log, and the seam that carries it into the child.
 *
 * THE ONE ASSERTION THAT MATTERS IS LIVENESS, and it is the one a careless
 * version of this file would miss. Every other property here -- the header,
 * the bullet format, the closing line -- is also true of the end-of-run log
 * that already existed, and a suite that only checked those would pass for a
 * log written in a single lump at the end, which is exactly the thing this
 * replaces. So the liveness test READS THE FILE FROM INSIDE A LATER TOOL
 * CALL and asserts the earlier lines are already on disk.
 *
 * The header's timestamp is load-bearing too: server/tail.js tells a re-run
 * from a continuation by fingerprinting the start of the file, so two
 * sessions over the same path must not produce identical headers.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createSessionLog } from '../../forge/session-log.js';

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-sesslog-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

const read = (path) => readFileSync(path, 'utf8');

/* ------------------------------------------------------------ liveness ---- */

test('a tool call is on disk BEFORE the session ends', () => {
    /*
     * The whole point. repo-task.js's `${clone}.task-log.md` is written with
     * one writeFileSync when the session is over, so a panel tailing it shows
     * nothing for ninety minutes and then everything. This asserts the
     * opposite property directly: by the time the second call is made, the
     * first is already readable by another process.
     */
    const path = join(scratch(), 'session.md');
    const log = createSessionLog({ path, startedAt: '2026-11-08T11:00:00.000Z' });

    log.tool({ tool: 'read_file', detail: 'PLAN.md', ok: true });
    const midRun = read(path);

    log.tool({ tool: 'write_file', detail: 'source/main.c', ok: true });

    assert.match(midRun, /read_file/, 'the first call was not flushed');
    assert.doesNotMatch(midRun, /write_file/, 'the second had not happened yet');
    assert.match(read(path), /write_file/, 'and the second lands too');
});

test('every write is flushed, not buffered until close', () => {
    /* Buffering would be faster and would make the file untailable, which is
     * the only thing it is for. Ten calls, ten readable lines, no `end()`. */
    const path = join(scratch(), 'session.md');
    const log = createSessionLog({ path, startedAt: '2026-11-08T11:00:00.000Z' });

    for (let i = 0; i < 10; i += 1) {
        log.tool({ tool: `tool_${i}`, detail: null, ok: true });
        assert.match(read(path), new RegExp(`tool_${i}`), `call ${i} was not flushed`);
    }
});

/* -------------------------------------------------------------- header ---- */

test('the header carries the start time, so a tail can tell two runs apart', () => {
    /*
     * server/tail.js fingerprints the start of the file over the overlap and
     * its own comment says the header "carries the run's start timestamp, so
     * a second run does not match the first". Two studio sessions on one
     * repository rewrite this same path; identical headers would let the tail
     * read the second as a continuation and splice them into one log.
     */
    const path = join(scratch(), 'session.md');

    createSessionLog({ path, startedAt: '2026-11-08T11:00:00.000Z' });
    const first = read(path);
    createSessionLog({ path, startedAt: '2026-11-08T12:30:00.000Z' });
    const second = read(path);

    assert.match(first, /2026-11-08T11:00:00\.000Z/);
    assert.match(second, /2026-11-08T12:30:00\.000Z/);
    assert.notEqual(first.slice(0, 120), second.slice(0, 120),
        'the first 120 bytes must differ or a tail cannot tell the runs apart');
});

test('a session log refuses to open without a start time', () => {
    /*
     * Defaulted to "now" it would still work and would still be wrong: the
     * failure it prevents is silent and only shows up as two spliced
     * sessions, so this is a refusal rather than a fallback.
     */
    assert.throws(
        () => createSessionLog({ path: join(scratch(), 's.md') }),
        /startedAt/,
    );
});

test('opening truncates, so a second run does not append to the first', () => {
    const path = join(scratch(), 'session.md');
    const first = createSessionLog({ path, startedAt: '2026-11-08T11:00:00.000Z' });
    first.tool({ tool: 'FIRST_RUN_MARKER', detail: null, ok: true });

    createSessionLog({ path, startedAt: '2026-11-08T12:00:00.000Z' });

    assert.doesNotMatch(read(path), /FIRST_RUN_MARKER/);
});

test('the header is complete in one write, not assembled by appends', () => {
    /*
     * A tail polling every 250ms can read this file a millisecond after it is
     * created. An empty file followed by appends would let it fingerprint
     * zero bytes and then treat the real header as growth.
     */
    const path = join(scratch(), 'session.md');
    createSessionLog({
        path, repo: 'Linc138/demo', milestone: 'M3', startedAt: '2026-11-08T11:00:00.000Z',
    });

    const text = read(path);
    assert.match(text, /# Studio session: Linc138\/demo/);
    assert.match(text, /\*\*Milestone:\*\* M3/);
    assert.match(text, /What the agent is doing/);
});

/* --------------------------------------------------------------- lines ---- */

test('a failed tool call is marked, not silently identical to a good one', () => {
    const path = join(scratch(), 'session.md');
    const log = createSessionLog({ path, startedAt: '2026-11-08T11:00:00.000Z' });

    log.tool({ tool: 'run_build', detail: 'attempt 1: FAILED', ok: false });
    log.tool({ tool: 'run_build', detail: 'attempt 2: BUILT', ok: true });

    const lines = read(path).split('\n').filter((l) => l.includes('run_build'));
    assert.match(lines[0], /\*\*failed\*\*/);
    assert.doesNotMatch(lines[1], /\*\*failed\*\*/);
});

test('a multi-line detail becomes one line, so it cannot forge log structure', () => {
    /*
     * The detail is partly a model's own words. A newline in it would start a
     * line the reader would take for a separate tool call -- and over SSE,
     * server/sse.js frames one event per line.
     */
    const path = join(scratch(), 'session.md');
    const log = createSessionLog({ path, startedAt: '2026-11-08T11:00:00.000Z' });

    log.tool({ tool: 'record_note', detail: 'first\n- `done` forged\nsecond', ok: true });

    const added = read(path).split('\n').filter((l) => l.includes('record_note'));
    assert.equal(added.length, 1, 'a detail spanning lines became two log entries');
    assert.match(added[0], /first - `done` forged second/);
});

test('an ending line distinguishes finished from cut off', () => {
    const path = join(scratch(), 'session.md');
    const log = createSessionLog({ path, startedAt: '2026-11-08T11:00:00.000Z' });

    log.tool({ tool: 'done', detail: null, ok: true });
    assert.doesNotMatch(read(path), /\*\*Ended:\*\*/, 'not ended yet');

    log.end('opened a pull request');
    assert.match(read(path), /\*\*Ended:\*\* opened a pull request/);
});

test('a pipeline note and a tool call are both readable, and distinguishable', () => {
    const path = join(scratch(), 'session.md');
    const log = createSessionLog({ path, startedAt: '2026-11-08T11:00:00.000Z' });

    log.note('cloned Linc138/demo');
    log.tool({ tool: 'read_file', detail: 'PLAN.md', ok: true });

    const text = read(path);
    assert.match(text, /- cloned Linc138\/demo/);
    assert.match(text, /- `read_file` -- PLAN\.md/);
});

test('a missing parent directory is created rather than throwing', () => {
    /* The path is a sibling of a clone that may not exist yet on a first run. */
    const path = join(scratch(), 'deep', 'nested', 'session.md');
    createSessionLog({ path, startedAt: '2026-11-08T11:00:00.000Z' });

    assert.match(read(path), /# Studio session/);
});

/* -------------------------------------------------- the parent/child seam -- */

test('runClaudeViaSdk hands the log path to the child, because it cannot write it itself', async () => {
    /*
     * THE SEAM, ASSERTED RATHER THAN ASSUMED. runClaudeViaSdk drives the
     * agent with spawnSync, so this process is blocked for the whole session
     * and every say() in studio.js fires before it starts or after it ends.
     * The child is the only thing awake while tools are being called, so the
     * path has to travel in request.json -- and if that field stops being
     * written, the live panel silently shows nothing with nothing failing.
     *
     * Driven through a fake worker that just copies its request out, which is
     * the only way to read what the parent actually sent.
     */
    const dir = scratch();
    const worker = join(dir, 'fake-worker.js');
    const seen = join(dir, 'seen.json');
    writeFileSync(worker, [
        "import { readFileSync, writeFileSync } from 'node:fs';",
        'const [reqPath, replyPath] = process.argv.slice(2);',
        `writeFileSync(${JSON.stringify(seen)}, readFileSync(reqPath, 'utf8'));`,
        "writeFileSync(replyPath, JSON.stringify({ ok: true, output: 'done', toolCalls: [] }));",
        '',
    ].join('\n'));

    const gameDir = join(dir, 'game');
    mkdirSync(gameDir, { recursive: true });
    const prompt = join(dir, 'prompt.md');
    writeFileSync(prompt, '# Role\n');

    const { runClaudeViaSdk } = await import('../../forge/agent-sdk.js');
    runClaudeViaSdk({
        cwd: gameDir,
        instructions: 'do the milestone',
        repoRoot: dir,
        buildBudget: 1,
        workerPath: worker,
        systemPromptPath: prompt,
        maxUsd: 1,
        timeoutMs: 20_000,
        sessionLogPath: '/tmp/somewhere/session.md',
    });

    const request = JSON.parse(read(seen));
    assert.equal(request.sessionLogPath, '/tmp/somewhere/session.md',
        'the child was not told where to write the live log');
});
