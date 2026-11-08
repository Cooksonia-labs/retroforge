/*
 * public/device-view.js -- the words and typing rules of the approval page.
 *
 * public/device.js resolves elements at import time and so cannot be imported
 * here; this is the half that touches no DOM, which is the split Prompt 33's
 * audit arrived at for studio.js. jsdom is not allowed in this repo and these
 * functions return strings, so they need none.
 *
 * The load-bearing test is the one about an UNRECOGNISED scope. A page whose
 * whole job is to list what is being handed over must not silently drop a
 * line, because a missing line reads as a permission not granted.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    codeLooksComplete,
    expiryWords,
    grantLines,
    scopeWords,
    tidyCode,
} from '../../public/device-view.js';
import { PAT_SCOPES } from '../../server/pat.js';

test('every scope the server can issue is explained in a person\'s words', () => {
    /*
     * Driven off PAT_SCOPES rather than a list written out here, so a fourth
     * scope added to the server fails THIS test rather than quietly reaching
     * the page as a fallback sentence. The repo has been bitten by a
     * hand-written table going stale -- see forge-smoke.sh's game.json key
     * list -- and this is the version that cannot.
     */
    for (const scope of PAT_SCOPES) {
        const words = scopeWords(scope);
        assert.ok(words.length > 15, `${scope}: "${words}"`);
        assert.doesNotMatch(words, /does not recognise/,
            `${scope} has no sentence of its own, so the page falls back`);
        assert.doesNotMatch(words, new RegExp(`^${scope}$`),
            `${scope}: naming the scope back is not explaining it`);
    }
});

test('an unrecognised scope is NAMED, never dropped', () => {
    const words = scopeWords('administer-everything');
    assert.match(words, /administer-everything/);
    assert.deepEqual(grantLines(['forge', 'wat']).length, 2,
        'two scopes asked for must be two lines on the page');
});

test('grantLines is total: nonsense in, an empty list out, never a crash', () => {
    for (const bad of [undefined, null, 'forge', 42, {}]) {
        assert.deepEqual(grantLines(bad), [], JSON.stringify(bad));
    }
    assert.deepEqual(grantLines([]), []);
});

test('a code is tidied into XXXX-XXXX however it was pasted', () => {
    for (const typed of ['k7mt9qfx', 'K7MT-9QFX', 'k7mt 9qfx', '  K7MT--9QFX  ']) {
        assert.equal(tidyCode(typed), 'K7MT-9QFX', typed);
    }
    /* Partial input is not hyphenated early; the hyphen appears at five. */
    assert.equal(tidyCode('k'), 'K');
    assert.equal(tidyCode('k7mt'), 'K7MT');
    assert.equal(tidyCode('k7mt9'), 'K7MT-9');
    /* And overlong input is clipped rather than wrapped onto a third group. */
    assert.equal(tidyCode('K7MT9QFXZZZZ'), 'K7MT-9QFX');
});

test('tidyCode KEEPS characters the alphabet excludes, rather than eating them', () => {
    /*
     * Deliberate: silently dropping an O or a 0 would turn a mistyped code
     * into a differently-wrong one that looks right, and the server is the
     * thing that knows which characters are real. It says "that code is not
     * one this server is waiting for", which is the truth.
     */
    assert.equal(tidyCode('K0MT9QFX'), 'K0MT-9QFX');
    assert.equal(tidyCode('OIL09QFX'), 'OIL0-9QFX');
});

test('tidyCode is total', () => {
    for (const bad of [undefined, null, 42, {}]) {
        assert.equal(tidyCode(bad), '', JSON.stringify(bad));
    }
    assert.equal(tidyCode('----'), '');
});

test('a code is complete at eight characters and not before', () => {
    assert.equal(codeLooksComplete('K7MT-9QFX'), true);
    assert.equal(codeLooksComplete('k7mt9qfx'), true);
    assert.equal(codeLooksComplete('K7MT-9QF'), false);
    assert.equal(codeLooksComplete(''), false);
    assert.equal(codeLooksComplete(undefined), false);
});

test('expiry is rounded DOWN, and nine seconds is not "a minute"', () => {
    assert.equal(expiryWords(600), 'it expires in 10 minutes');
    assert.equal(expiryWords(119), 'it expires in 1 minute');
    assert.equal(expiryWords(60), 'it expires in 1 minute');
    assert.equal(expiryWords(59), 'it expires in less than a minute');
    assert.equal(expiryWords(9), 'it expires in less than a minute');
    assert.equal(expiryWords(0), 'it has expired');
    assert.equal(expiryWords(-5), 'it has expired');
    assert.equal(expiryWords(undefined), 'it has expired');
});
