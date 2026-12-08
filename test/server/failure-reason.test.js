/*
 * failure-reason.test.js -- the review fixes on the server side.
 *
 *  - readFailureReason lifts forge/log.js's "Why it failed" line.
 *  - a job that failed before forge made a directory is FAILED, not queued
 *    forever (pendingStatus).
 *
 * The handoff shipped this as match-and-failure.test.js with a fourth case
 * for GET /api/match. That route is deliberately NOT in the repository --
 * 11f02d3 removed it because nothing calls it and test/server/v1.test.js's
 * parity check fails on a route that is mounted and undeclared -- so the
 * case went with it and the file is named for what it actually covers.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FORGE_LOG, pendingStatus, readFailureReason, readGameDetail } from '../../server/games.js';

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'quovel-fix-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

test('pendingStatus: only a live job is queued or building', () => {
    assert.equal(pendingStatus('queued'), 'queued');
    assert.equal(pendingStatus('running'), 'building');
    assert.equal(pendingStatus('failed'), 'failed');
    assert.equal(pendingStatus('done'), 'failed');
});

test('a failed job with no directory reads as failed, with a reason', () => {
    const repoRoot = scratch();
    mkdirSync(join(repoRoot, 'games'), { recursive: true });
    const detail = readGameDetail({
        repoRoot,
        slug: 'never-scaffolded',
        job: { slug: 'never-scaffolded', state: 'failed', target: 'wii' },
    });
    assert.equal(detail.status, 'failed');
    assert.match(detail.failureReason, /stopped before it wrote a log/);
});

test('readFailureReason returns the LAST "Why it failed" line, or null', () => {
    const dir = scratch();
    assert.equal(readFailureReason(dir), null);

    writeFileSync(join(dir, FORGE_LOG), [
        '# Forge log',
        '- **Why it failed:** an earlier attempt that was retried',
        'lots of transcript',
        '## Result: FAILED',
        '- **Why it failed:** claude could not be run: Not logged in',
        '',
    ].join('\n'));
    assert.equal(readFailureReason(dir), 'claude could not be run: Not logged in');

    writeFileSync(join(dir, FORGE_LOG), '# Forge log\n## Result: OK\n');
    assert.equal(readFailureReason(dir), null);
});
