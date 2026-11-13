/*
 * codes.test.js -- the error contract, tested where it is cheapest.
 *
 * NO EXPRESS HERE, ON PURPOSE. CI runs `make test` with no `npm install`, so
 * the 171 route tests in this directory carry `{skip: !expressAvailable}` and
 * prove nothing on a push. `fail`, `isApiCode`, `QueueError` and
 * `ManifestError` are all plain functions over plain objects, so every
 * assertion below runs on every push -- which matters more for this file than
 * for most, because a code that is wrong is wrong for every client at once
 * and there is no sentence to read that would reveal it.
 *
 * The `res` double is four lines rather than a library for the same reason.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    ALL_CODES, API_CODES, CodeError, DEVICE_CODES, PAT_CODES, SCOPE_REQUIRED,
    fail, isApiCode,
} from '../../server/codes.js';
import { QueueError } from '../../server/queue.js';
import { ManifestError } from '../../server/manifest.js';

/** The smallest thing `fail` can write to. */
function capture() {
    const sent = { status: null, body: null };
    const res = {
        status(code) { sent.status = code; return res; },
        json(body) { sent.body = body; return res; },
    };
    return { res, sent };
}

/* --------------------------------------------------------------- the list */

test('every code is a unique, lower-case, snake_case string', () => {
    assert.ok(ALL_CODES.length > 0, 'an empty registry would make every guard below vacuous');
    for (const code of ALL_CODES) {
        assert.match(code, /^[a-z][a-z0-9_]*$/, `${code} is not snake_case`);
    }
    assert.equal(new Set(ALL_CODES).size, ALL_CODES.length,
        'two maps spelling the same code is the drift this registry exists to prevent');
});

test('the registry is the union of the four maps, not a fifth copy of them', () => {
    /*
     * The point of this one: `cli/api.js` imports six PAT/device codes BY
     * VALUE to pick its exit code. If codes.js restated them instead of
     * re-exporting, one could be corrected and the other left, and nothing
     * would fail -- both files would still parse and both strings would still
     * look like codes.
     */
    const expected = [
        ...Object.values(PAT_CODES),
        SCOPE_REQUIRED,
        ...Object.values(DEVICE_CODES),
        ...Object.values(API_CODES),
    ].sort();
    assert.deepEqual([...ALL_CODES], expected);
});

test('the two codes RFC 8628 names are spelled its way, not ours', () => {
    /* A CLI written against the standard should work against this server.
     * See server/device.js's header. */
    assert.equal(DEVICE_CODES.PENDING, 'authorization_pending');
    assert.equal(DEVICE_CODES.SLOW_DOWN, 'slow_down');
});

test('there is no catch-all code', () => {
    /* A refusal that cannot be named is a refusal nobody can handle, and a
     * generic code would absorb every future case that deserved its own. */
    for (const banned of ['unknown', 'other', 'error', 'unknown_error', 'failed']) {
        assert.equal(ALL_CODES.includes(banned), false, `${banned} is a catch-all`);
    }
});

test('isApiCode refuses anything that is not a code this server issues', () => {
    assert.equal(isApiCode(API_CODES.NOT_FOUND), true);
    assert.equal(isApiCode(PAT_CODES.REVOKED), true);
    for (const bad of [undefined, null, '', 'nope', 404, {}, ['not_found'], Symbol('x')]) {
        assert.equal(isApiCode(bad), false, `${String(bad)} should not be a code`);
    }
});

/* --------------------------------------------------------------- fail() */

test('fail writes {error, code} and keeps the extras', () => {
    const { res, sent } = capture();
    fail(res, 404, 'no such game', { slug: 'scrap-runner', code: API_CODES.NOT_FOUND });

    assert.equal(sent.status, 404);
    assert.deepEqual(sent.body, {
        error: 'no such game', slug: 'scrap-runner', code: 'not_found',
    });
});

test('fail THROWS rather than sending a body with no code', () => {
    /*
     * The whole mechanism. If this defaulted, a route added later would ship
     * a code-less refusal to a public API and nothing would say so -- which
     * is the failure `.env.example` describes for the token key: "it would
     * appear to work".
     */
    const { res, sent } = capture();
    assert.throws(() => fail(res, 404, 'no such game'), CodeError);
    assert.equal(sent.status, null, 'nothing may be sent when the code is missing');
    assert.equal(sent.body, null);
});

test('fail THROWS on a code that is not in the registry', () => {
    const { res } = capture();
    /* A typo is the realistic case -- `not_fuond` -- and it is exactly as bad
     * as no code at all, because a client branching on it never matches. */
    assert.throws(() => fail(res, 404, 'no such game', { code: 'not_fuond' }),
        /not_fuond/);
});

test('the throw names the status and the sentence, so the site is findable', () => {
    const { res } = capture();
    assert.throws(() => fail(res, 503, 'the queue is full'), (cause) => {
        assert.match(cause.message, /503/);
        assert.match(cause.message, /the queue is full/);
        return true;
    });
});

/* ------------------------------------------------- the two error classes */

test('a 409 QueueError defaults to slug_taken, because that is all a 409 is here', () => {
    const collision = new QueueError('"x" already exists', { status: 409, slug: 'x' });
    assert.equal(collision.code, API_CODES.SLUG_TAKEN);
    assert.equal(isApiCode(collision.code), true);
});

test('a QueueError that is NOT a 409 must name its code, and throws if it does not', () => {
    /*
     * The guard that found a real gap the moment it was written: three
     * existing tests constructed synthetic 400/503 refusals with no code, and
     * each would have shipped `slug_taken` on a status that has nothing to do
     * with a slug. A plausible-but-wrong code is worse than none, because a
     * client branches on it.
     */
    for (const status of [400, 403, 429, 500, 503]) {
        assert.throws(
            () => new QueueError('something', { status }),
            /must name a code/,
            `a ${status} must not inherit the 409 default`,
        );
    }
    /* And the way through is to say what it is. */
    const full = new QueueError('full', { status: 503, code: API_CODES.QUEUE_FULL });
    assert.equal(full.code, 'queue_full');
});

test('ManifestError derives its code from its status, which is honest for two values', () => {
    assert.equal(new ManifestError('bad shape').code, API_CODES.BAD_REQUEST);
    assert.equal(new ManifestError('bad shape', { status: 400 }).code, API_CODES.BAD_REQUEST);
    assert.equal(new ManifestError('too big', { status: 413 }).code, API_CODES.BODY_TOO_LARGE);
    /* Overridable, so the derivation never becomes a ceiling. */
    assert.equal(
        new ManifestError('x', { status: 400, code: API_CODES.UNSUPPORTED_MEDIA }).code,
        'unsupported_media',
    );
});

test('both error classes carry a code the registry recognises', () => {
    /* Belt and braces: `fail` validates, but these two reach it through
     * `cause.code` pass-throughs in create.js and build.js, so a class that
     * invented its own string would blow up at the response rather than here. */
    assert.equal(isApiCode(new QueueError('x').code), true);
    assert.equal(isApiCode(new ManifestError('x').code), true);
    assert.equal(isApiCode(new ManifestError('x', { status: 413 }).code), true);
});
