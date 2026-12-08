/*
 * failure.test.js -- public/failure.js turns forge's precise failure reason
 * into a headline, a next step and whether a retry is likely to help.
 *
 * Every rule is fed the REAL wording forge/log.js and the queue produce
 * (copied from a live run where possible), so a rule that only matched an
 * invented sentence would fail here rather than in front of a user.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { REASON_PREVIEW, explainFailure } from '../../public/failure.js';

test('a CLI that is not signed in is the site\'s problem, not the idea\'s', () => {
    const why = explainFailure({
        status: 'failed',
        reason: 'claude could not be run: Claude Code returned an error result: Not logged in · Please run /login',
    });
    assert.equal(why.kind, 'setup');
    assert.equal(why.retry, false);
    assert.match(why.headline, /isn't set up/);
});

test('a compiler failure says the code did not compile and offers a retry', () => {
    const why = explainFailure({ status: 'failed', reason: 'the build still failed after 3 repair attempts' });
    assert.equal(why.kind, 'compile');
    assert.equal(why.retry, true);
});

test('a timeout is a timeout', () => {
    assert.equal(explainFailure({ reason: 'the build ran past 60 minutes and was killed' }).kind, 'timeout');
});

test('running out of the free allowance is not described as a broken build', () => {
    assert.equal(explainFailure({ reason: 'free tier allowance used for today' }).kind, 'budget');
});

test('an interrupted run is said to be interrupted whatever the reason says', () => {
    const why = explainFailure({ status: 'interrupted', reason: 'error: whatever' });
    assert.equal(why.kind, 'interrupted');
    assert.equal(why.retry, true);
});

test('no reason at all still gives a sentence, never an empty card', () => {
    const why = explainFailure({ status: 'failed', reason: null });
    assert.equal(why.kind, 'unknown');
    assert.ok(why.headline.length > 0);
    assert.ok(why.detail.length > 0);
    assert.equal(why.raw, '');
});

test('a very long reason is cut to a preview and whitespace is collapsed', () => {
    const why = explainFailure({ reason: `odd\n\n${'x'.repeat(1000)}` });
    assert.ok(why.raw.length <= REASON_PREVIEW);
    assert.ok(!why.raw.includes('\n'));
});
