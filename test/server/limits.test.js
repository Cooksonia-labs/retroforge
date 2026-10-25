/*
 * server/limits.json, and the loader that refuses to misread it.
 *
 * Every way of being wrong about a limits file ends with the limits NOT
 * APPLYING -- a typo'd key quietly leaves its limit at whatever the code's
 * fallback was, and nothing looks broken until the bill arrives. So the
 * refusals are the feature, and this suite is mostly refusals.
 *
 * The shipped file is tested too, not just the parser. A loader that cannot
 * read what ships is a loader nobody finds out about until `npm start`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

import {
    LIMITS_JSON,
    LIMIT_FIELDS,
    LimitsError,
    loadLimits,
    parseLimits,
} from '../../server/limits.js';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

const GOOD = {
    version: 1,
    forgeRunsPerUserPerDay: 5,
    maxStoredGamesPerUser: 20,
    maxQueued: 20,
    maxBuildMinutesPerRun: 60,
    monthlySpendCapUsdCents: 5000,
};

const text = (value) => JSON.stringify(value);

test('the file that ships is the file the loader names, and it loads', () => {
    /*
     * Pinned the way mutations.test.js pins its own: a loader pointing at a
     * path nothing writes, or a shipped file the loader refuses, are both
     * silent until the server starts.
     */
    assert.equal(LIMITS_JSON, join('server', 'limits.json'));

    const limits = loadLimits({ repoRoot: REPO_ROOT });
    assert.deepEqual(Object.keys(limits).sort(), [...LIMIT_FIELDS].sort());
    for (const field of LIMIT_FIELDS) {
        assert.ok(Number.isInteger(limits[field]) && limits[field] > 0, field);
    }
});

test('all five limits are named, and the list drives the parse', () => {
    /* Written out by hand, because comparing LIMIT_FIELDS against itself
     * would pass whatever anybody changed it to. */
    assert.deepEqual(LIMIT_FIELDS, [
        'forgeRunsPerUserPerDay',
        'maxStoredGamesPerUser',
        'maxQueued',
        'maxBuildMinutesPerRun',
        'monthlySpendCapUsdCents',
    ]);
});

test('the spend cap is in CENTS, so a dollars-and-cents value is refused', () => {
    /*
     * The reason the field is named the way it is. requirePositiveInteger is
     * the only validator in this file, and loosening it so money could be
     * held as a float would be the wrong trade twice -- it is the guard that
     * makes the file trustworthy, and floats are the wrong type for money.
     *
     * So the obvious-looking value is refused, by name, and the message says
     * what shape it wanted.
     */
    assert.throws(
        () => parseLimits(text({ ...GOOD, monthlySpendCapUsdCents: 12.50 })),
        /monthlySpendCapUsdCents must be a positive integer/,
    );
    assert.equal(parseLimits(text({ ...GOOD, monthlySpendCapUsdCents: 1250 }))
        .monthlySpendCapUsdCents, 1250);
});

test('a missing limit is refused rather than defaulted', () => {
    for (const field of LIMIT_FIELDS) {
        const { [field]: _dropped, ...without } = GOOD;
        assert.throws(
            () => parseLimits(text(without)),
            (error) => error instanceof LimitsError && new RegExp(field).test(error.message),
            field,
        );
    }
});

test('an unknown limit is refused, because a misspelled one never applies', () => {
    /*
     * THE refusal this loader exists for. `maxQueue` instead of `maxQueued`
     * parses perfectly, reads as nothing, and leaves the queue uncapped --
     * and an operator who edited the file would have every reason to believe
     * they had capped it.
     */
    const typo = { ...GOOD, maxQueue: 5 };
    assert.throws(
        () => parseLimits(text(typo)),
        (error) => error instanceof LimitsError
            && /unknown limit "maxQueue"/.test(error.message)
            /* The message has to name the real ones, or it says what is wrong
             * without saying what is right. */
            && /forgeRunsPerUserPerDay/.test(error.message),
    );

    /* Plural reads correctly too, which matters for a sentence an operator
     * reads at 2am. */
    assert.throws(
        () => parseLimits(text({ ...GOOD, aa: 1, bb: 2 })),
        /unknown limits "aa", "bb"/,
    );
});

test('zero is refused rather than meaning "use the default"', () => {
    /*
     * forge/exec.js's numberOr() treats 0 and negatives as "fall back", which
     * is a fair reading of an env var and a terrible one here: a limits file
     * exists to limit, and a limit of nothing is far more likely to be a
     * mistake than an intention. Deliberately NOT copied.
     */
    for (const field of LIMIT_FIELDS) {
        for (const bad of [0, -1, -0.5]) {
            assert.throws(
                () => parseLimits(text({ ...GOOD, [field]: bad })),
                /must be a positive integer/,
                `${field}=${bad}`,
            );
        }
    }
});

test('a limit that is not a whole number is refused', () => {
    for (const bad of ['5', 5.5, null, true, [], {}, NaN, Infinity]) {
        assert.throws(
            () => parseLimits(text({ ...GOOD, maxQueued: bad })),
            /maxQueued must be a positive integer/,
            JSON.stringify(bad) ?? String(bad),
        );
    }
    /* And the valid end still goes through, so the guard is not passing by
     * refusing everything. */
    assert.equal(parseLimits(text({ ...GOOD, maxQueued: 1 })).maxQueued, 1);
});

test('a missing version is refused rather than assumed', () => {
    const { version: _v, ...without } = GOOD;
    assert.throws(() => parseLimits(text(without)), /version must be 1/);
    assert.throws(() => parseLimits(text({ ...GOOD, version: 2 })), /version must be 1/);
    assert.throws(() => parseLimits(text({ ...GOOD, version: '1' })), /version must be 1/);
});

test('a document that is not an object of limits is refused by shape', () => {
    assert.throws(() => parseLimits('not json at all'), /is not valid JSON/);
    assert.throws(() => parseLimits('[]'), /must be a JSON object/);
    assert.throws(() => parseLimits('null'), /must be a JSON object/);
    assert.throws(() => parseLimits('7'), /must be a JSON object/);
});

test('every refusal names the source, so a message says which file', () => {
    assert.throws(() => parseLimits('{}', 'config/elsewhere.json'),
        /config\/elsewhere\.json/);
});

test('an absent file is an error, not an unlimited server', () => {
    /*
     * The one default this module refuses to have. Falling back to built-in
     * numbers would mean a checkout with no limits.json runs with whatever
     * the code happened to say -- and the failure mode of a LIMITS file is
     * always "the limits are not there".
     */
    const empty = mkdtempSync(join(tmpdir(), 'retroforge-limits-'));
    test.after(() => rmSync(empty, { recursive: true, force: true }));
    mkdirSync(join(empty, 'server'), { recursive: true });

    assert.throws(
        () => loadLimits({ repoRoot: empty }),
        (error) => error instanceof LimitsError
            && /no such file/.test(error.message)
            && /restore server\/limits\.json/.test(error.message),
    );
});

test('readFile is injectable, so a refusal needs no filesystem', () => {
    /* The same seam mutations.js has, for the same reason. */
    assert.throws(
        () => loadLimits({ repoRoot: '/nowhere', readFile: () => '{"version": 9}' }),
        /version must be 1/,
    );
    assert.equal(
        loadLimits({ repoRoot: '/nowhere', readFile: () => text(GOOD) }).maxQueued,
        20,
    );
});

test('the loader reads from the repoRoot it is given, not from this checkout', () => {
    /* Otherwise every test in the suite would be asserting against the
     * shipped file no matter what it wrote. */
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-limits-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(join(dir, 'server'), { recursive: true });
    writeFileSync(join(dir, 'server', 'limits.json'), text({ ...GOOD, maxQueued: 3 }));

    assert.equal(loadLimits({ repoRoot: dir }).maxQueued, 3);
});
