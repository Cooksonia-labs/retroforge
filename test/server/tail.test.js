/*
 * Tailing a file somebody else is still appending to.
 *
 * Every case here is one where the naive version is silently wrong rather
 * than loudly broken, which is why they are unit tests over an explicit
 * cursor rather than an end-to-end "does the stream work" check:
 *
 *   - A read boundary lands mid-line. Emitting the fragment as a line puts a
 *     broken line in the browser and then a second broken one after it.
 *   - A read boundary lands mid-codepoint. The real logs are full of "--",
 *     curly quotes and pound signs; toString() on each half emits two
 *     replacement characters and the character is gone for good.
 *   - The file is truncated. log.start() does writeFileSync(path, '') so a
 *     --force re-run gets a fresh log (log.js:45-48). Reading on from the old
 *     offset streams the middle of the new run as if it continued the old.
 *   - The file does not exist yet. That is the normal state of a job that has
 *     been accepted but has not scaffolded, and it is not an error.
 *
 * The tail owns no timer -- the test drives it by calling read() -- so none
 * of this depends on sleeping and hoping.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createTail } from '../../server/tail.js';

function scratchFile() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-tail-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return join(dir, 'forge-log.md');
}

test('a file that does not exist yet is not an error', () => {
    const tail = createTail({ path: scratchFile() });
    const first = tail.read();

    assert.equal(first.exists, false);
    assert.deepEqual(first.lines, []);
    assert.equal(first.restarted, false);
    /* And reading again is still fine -- a queued job may sit here for a
     * while before forge creates anything. */
    assert.equal(tail.read().exists, false);
});

test('a file that appears later is picked up from its first byte', () => {
    const path = scratchFile();
    const tail = createTail({ path });
    tail.read();

    writeFileSync(path, '# Forge log: shark-pong\n- **Started:** now\n');
    const second = tail.read();

    assert.equal(second.exists, true);
    assert.deepEqual(second.lines, ['# Forge log: shark-pong', '- **Started:** now']);
});

test('only whole lines are emitted, and a split line is joined across reads', () => {
    const path = scratchFile();
    writeFileSync(path, 'first line\nsecond li');
    const tail = createTail({ path });

    assert.deepEqual(tail.read().lines, ['first line'],
        'the unterminated tail must not be emitted as a line');

    appendFileSync(path, 'ne\nthird line\n');
    assert.deepEqual(tail.read().lines, ['second line', 'third line']);
});

test('a blank line is preserved, because the log is markdown', () => {
    /* forge/log.js writes "\n---\n" between steps and leading blank lines
     * before headings. Dropping them turns the rendered log into a wall. */
    const path = scratchFile();
    writeFileSync(path, 'a\n\n---\n\n## 1. agent-sdk -- initial\n');
    const tail = createTail({ path });

    assert.deepEqual(tail.read().lines, ['a', '', '---', '', '## 1. agent-sdk -- initial']);
});

test('a multi-byte character split across two reads survives', () => {
    /*
     * THE ONE THAT LOSES DATA SILENTLY. The em dash forge writes in every
     * "--" heading is three bytes in UTF-8. Split it down the middle, decode
     * each half with toString(), and you get two replacement characters and
     * no way back.
     */
    const path = scratchFile();
    const text = 'cost — $11.5885\n';
    const bytes = Buffer.from(text, 'utf8');

    /* Cut inside the em dash: find it, then split one byte in. */
    const dashAt = bytes.indexOf(Buffer.from('—', 'utf8'));
    assert.ok(dashAt > 0, 'fixture is wrong: no em dash');

    writeFileSync(path, bytes.subarray(0, dashAt + 1));
    const tail = createTail({ path });
    assert.deepEqual(tail.read().lines, [], 'half a character is not a line');

    appendFileSync(path, bytes.subarray(dashAt + 1));
    assert.deepEqual(tail.read().lines, ['cost — $11.5885']);
});

test('a truncated file is reported as a restart and re-read from the top', () => {
    const path = scratchFile();
    writeFileSync(path, '# Forge log: x\n- **Started:** 2026-10-18T02:11:29Z\nold line one\nold line two\n');
    const tail = createTail({ path });
    assert.equal(tail.read().lines.length, 4);

    /* What log.start() does. */
    writeFileSync(path, '');
    writeFileSync(path, '# Forge log: x\n- **Started:** 2026-10-18T09:00:00Z\nnew line\n');

    const after = tail.read();
    assert.equal(after.restarted, true, 'the caller has to know the log it was showing is gone');
    assert.deepEqual(after.lines,
        ['# Forge log: x', '- **Started:** 2026-10-18T09:00:00Z', 'new line']);
});

test('a rewrite that is already longer than the old offset is still a restart', () => {
    /*
     * THE CASE A SIZE CHECK ALONE MISSES, and the reason the header is
     * fingerprinted. A --force re-run truncates to zero and can be past the
     * old offset again before the next poll; the size then looks like
     * ordinary growth, and reading on from the old offset emits the middle of
     * the new log as if it continued the old one. The start timestamp in the
     * header is what tells the two runs apart.
     */
    const path = scratchFile();
    /* The real header shape, at its real length -- log.js:49-51 writes the
     * slug line, a blank, then the timestamp. The fingerprint only covers
     * files long enough to have one, and a toy two-line fixture would sit
     * under that threshold and quietly test nothing. */
    const header = (stamp) => '# Forge log: a-lone-diver-dodges-drifting-jellyfish\n'
        + `\n- **Started:** ${stamp}\n`;
    assert.ok(Buffer.byteLength(header('2026-10-18T02:11:29Z')) > 64,
        'fixture is too short to reach the fingerprint');

    writeFileSync(path, `${header('2026-10-18T02:11:29Z')}old\n`);
    const tail = createTail({ path });
    assert.equal(tail.read().lines.length, 4);

    /* Rewritten in one go, and longer than before -- the size never dips
     * below the old offset from the tail's point of view. */
    writeFileSync(path, `${header('2026-10-18T09:00:00Z')}`
        + 'new one\nnew two\nnew three\nnew four\nnew five\n');

    const after = tail.read();
    assert.equal(after.restarted, true);
    assert.equal(after.lines[0], '# Forge log: a-lone-diver-dodges-drifting-jellyfish',
        'it continued mid-file instead of starting over');
    assert.equal(after.lines[2], '- **Started:** 2026-10-18T09:00:00Z');
    assert.equal(after.lines.length, 8);
});

test('a rewrite with a byte-identical header is caught by the size alone', () => {
    /*
     * The case the fingerprint CANNOT see, which is why the size check is
     * kept as well as it rather than instead of it: re-forge the same slug
     * inside the same second and log.js writes the same header bytes, so the
     * two runs are indistinguishable by their first 256 bytes. What gives it
     * away is that the file is now shorter than how far we had already read.
     *
     * Deleting the `shrank` check leaves every other test in this file green.
     */
    const path = scratchFile();
    const header = '# Forge log: a-lone-diver-dodges-drifting-jellyfish\n'
        + '\n- **Started:** 2026-10-18T02:11:29Z\n';

    /*
     * The second run has to be a byte-for-byte PREFIX of the first, or the
     * fingerprint spots it and this stops testing the size check at all.
     * Identical repeated lines are the simplest way to build that.
     */
    writeFileSync(path, header + 'step\n'.repeat(500));
    const tail = createTail({ path });
    assert.equal(tail.read().lines.length, 503);

    writeFileSync(path, header + 'step\n'.repeat(100));

    const after = tail.read();
    assert.equal(after.restarted, true, 'a shorter file was read as if it had grown');
    assert.equal(after.lines.length, 103);
    assert.equal(after.lines[0], '# Forge log: a-lone-diver-dodges-drifting-jellyfish');
    assert.equal(after.lines.at(-1), 'step');
});

test('an unchanged file reports no lines and does not re-emit', () => {
    const path = scratchFile();
    writeFileSync(path, 'only line\n');
    const tail = createTail({ path });

    assert.deepEqual(tail.read().lines, ['only line']);
    assert.deepEqual(tail.read().lines, [], 'the same line came out twice');
    assert.deepEqual(tail.read().lines, []);
});

test('drain returns the final unterminated line, once', () => {
    /*
     * forge's own writes all end in a newline, so this only has something to
     * return when the process died mid-line -- which is exactly the case a
     * server that can be killed has to handle.
     */
    const path = scratchFile();
    writeFileSync(path, 'finished line\nhalf a li');
    const tail = createTail({ path });

    assert.deepEqual(tail.read().lines, ['finished line']);
    assert.deepEqual(tail.drain(), ['half a li']);
    assert.deepEqual(tail.drain(), [], 'drain must not repeat itself');
});

test('drain returns nothing when the file ended cleanly', () => {
    const path = scratchFile();
    writeFileSync(path, 'a\nb\n');
    const tail = createTail({ path });

    assert.deepEqual(tail.read().lines, ['a', 'b']);
    assert.deepEqual(tail.drain(), []);
});

test('a burst larger than one read is delivered across successive reads', () => {
    /*
     * The real shape: each agent invocation dumps ~22 KB of instructions in
     * one <details> block. Nothing may be dropped at the read ceiling, and
     * the line that straddles it must not be split.
     */
    const path = scratchFile();
    const lines = Array.from({ length: 5000 }, (_, i) => `line ${i}`);
    writeFileSync(path, `${lines.join('\n')}\n`);

    const tail = createTail({ path });
    const seen = [];
    for (let i = 0; i < 50; i += 1) {
        const { lines: batch } = tail.read();
        if (batch.length === 0) {
            break;
        }
        seen.push(...batch);
    }

    assert.deepEqual(seen, lines, 'the burst did not survive being read in pieces');
});
