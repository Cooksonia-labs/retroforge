/*
 * The "Hardware verified" badge -- the only claim on a gallery card about the
 * physical world, so the only one that can be a lie about hardware.
 *
 * `hardwareBadge` is pure, which is what makes this testable with no DOM: the
 * decision is "should this appear, and saying what", and the node-building
 * around it in makeCard is view. Same split as install-card.js /
 * install-card-view.js.
 *
 * THE CASE THAT MATTERS IS THE EMPTY OBJECT. forge/game-json.js records how a
 * stamp can serialise as a truthy `{}` -- `JSON.stringify`'s array replacer
 * filters nested names at every depth, so a list naming only `hardwareTested`
 * drops the device and the date -- and `readGameJson` hands that back as an
 * object. The schema work on this branch stops that happening at the write.
 * This is the second guard, at the render, because the two failures are
 * independent: a deployed instance can hold a record written by an older
 * version, and the front end must not turn it into a badge.
 *
 * A badge that says "verified on something, at some point" is worse than no
 * badge, because a reader cannot tell it from a real one.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { hardwareBadge } from '../../public/app.js';

test('a complete stamp renders, naming the machine and the date', () => {
    const badge = hardwareBadge({ device: 'Wii RVL-001, softmodded', date: '2026-12-05' });
    assert.equal(badge.text, 'Hardware verified');
    /*
     * The title is the checkable half: hovering the badge has to say WHICH
     * machine and WHEN, or the claim cannot be audited from the page.
     */
    assert.equal(badge.title, 'Ran on Wii RVL-001, softmodded on 2026-12-05');
});

test('an unstamped game gets NO badge', () => {
    assert.equal(hardwareBadge(null), null);
    assert.equal(hardwareBadge(undefined), null);
});

test('an EMPTY stamp gets no badge -- the serialisation trap', () => {
    /*
     * What a record written with the wrong replacer looks like on read. The
     * object is truthy, so `if (game.hardwareTested)` would render the badge
     * for a game whose device and date no longer exist.
     */
    assert.equal(hardwareBadge({}), null);
});

test('a HALF stamp gets no badge either, in both directions', () => {
    assert.equal(hardwareBadge({ device: 'a Wii' }), null, 'no date');
    assert.equal(hardwareBadge({ date: '2026-12-05' }), null, 'no device');
    /* Blank and whitespace-only are the same as absent: a badge cannot say
     * which machine if the string is spaces. */
    assert.equal(hardwareBadge({ device: '', date: '2026-12-05' }), null);
    assert.equal(hardwareBadge({ device: '   ', date: '2026-12-05' }), null);
    assert.equal(hardwareBadge({ device: 'a Wii', date: '  ' }), null);
});

test('a stamp of the wrong SHAPE gets no badge rather than throwing', () => {
    /*
     * Tolerant read, which is the rule for anything coming off the wire: a
     * deployed instance's record is not this version's, and a gallery that
     * throws on one row renders none of them. Every one of these must come
     * back null rather than crash.
     */
    for (const junk of ['yes', 42, true, [], [{ device: 'a Wii', date: '2026-12-05' }]]) {
        assert.equal(hardwareBadge(junk), null, `${JSON.stringify(junk)} should not render`);
    }
    /* Non-string fields, which JSON can carry. */
    assert.equal(hardwareBadge({ device: 1, date: 2 }), null);
    assert.equal(hardwareBadge({ device: { name: 'a Wii' }, date: '2026-12-05' }), null);
});

test('the device is used as given -- it is somebody\'s own words', () => {
    /*
     * No normalising, no title-casing, no truncation. The operator typed what
     * machine it was and that string is the evidence; a front end that tidied
     * it would be editing a report.
     */
    const odd = 'PSP-1000 (6.61 PRO-C2), composite out to a CRT';
    assert.equal(hardwareBadge({ device: odd, date: '2026-11-30' }).title, `Ran on ${odd} on 2026-11-30`);
});
