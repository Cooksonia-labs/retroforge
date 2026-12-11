/*
 * Who may see which game -- the rule itself, with no HTTP in the way.
 *
 * The route-level proof is in quotas.test.js, which drives two real signed-in
 * users against a real app over every surface. This file is the rule those
 * surfaces all ask, tested exhaustively because it is cheap to do here and
 * because a table of nine combinations is the clearest statement of what
 * three levels actually mean.
 *
 * THE TABLE IS WRITTEN OUT BY HAND rather than generated from the predicates,
 * for the same reason game-json.test.js spells out its key list twice: a
 * table derived from the code under test passes whatever the code happens to
 * do. One side of this has to be somebody's intent.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    DEFAULT_VISIBILITY,
    LEGACY_VISIBILITY,
    VISIBILITY,
    canChange,
    canList,
    canReach,
    isVisibility,
    ownership,
} from '../../server/visibility.js';

const ALICE = 'test:alice';
const BOB = 'test:bob';

/*
 * owner x level x viewer -> may reach, may list.
 *
 * Nine rows for an owned game plus the unowned and stranger cases. Read it as
 * the specification: "gallery lists public games only; unlisted works by
 * link; private is owner-only".
 */
const TABLE = [
    //  level        viewer    reach   list
    ['public', ALICE, true, true],
    ['public', BOB, true, true],
    ['public', null, true, true],

    ['unlisted', ALICE, true, true],
    /* The two rows that are the entire definition of `unlisted`: reachable by
     * anyone holding the link, listed for nobody but its owner. If these two
     * ever agree, one of the two predicates has been deleted. */
    ['unlisted', BOB, true, false],
    ['unlisted', null, true, false],

    ['private', ALICE, true, true],
    ['private', BOB, false, false],
    ['private', null, false, false],
];

test('the three levels mean what the prompt says they mean', () => {
    for (const [visibility, viewer, reach, list] of TABLE) {
        const game = { owner: ALICE, visibility };
        const where = `${visibility} seen by ${viewer ?? 'a stranger'}`;
        assert.equal(canReach(game, viewer), reach, `canReach: ${where}`);
        assert.equal(canList(game, viewer), list, `canList: ${where}`);
    }
});

test('reach and list disagree for exactly one level', () => {
    /*
     * The guard against the collapse this module is shaped to prevent. If
     * somebody "simplifies" the two predicates into one, every level agrees
     * and this fails -- which is the only automatic warning that `unlisted`
     * has stopped existing as a distinct thing.
     */
    const disagree = VISIBILITY.filter((visibility) => VISIBILITY.length && [BOB, null].some(
        (viewer) => canReach({ owner: ALICE, visibility }, viewer)
            !== canList({ owner: ALICE, visibility }, viewer),
    ));
    assert.deepEqual(disagree, ['unlisted']);
});

test('only the owner may change a visibility', () => {
    for (const visibility of VISIBILITY) {
        assert.equal(canChange({ owner: ALICE, visibility }, ALICE), true, visibility);
        assert.equal(canChange({ owner: ALICE, visibility }, BOB), false, visibility);
        assert.equal(canChange({ owner: ALICE, visibility }, null), false, visibility);
    }
});

test('an unowned game is readable by everyone and changeable by nobody', () => {
    /*
     * games/pong-but-the-paddles-are-sharks was exactly this (it left the
     * repository in December 2026, and a fresh clone used to hold only it): no game.json, so nothing to hold an owner,
     * and nothing a reconcile will invent for it. It is in version control and
     * readable by anyone who clones, so public is the truth -- and with no
     * owner there is nobody the change check could match.
     */
    const unowned = ownership({ record: null, job: null });
    assert.deepEqual(unowned, { owner: null, visibility: LEGACY_VISIBILITY });
    assert.equal(canReach(unowned, null), true);
    assert.equal(canList(unowned, null), true);
    assert.equal(canChange(unowned, ALICE), false);
    assert.equal(canChange(unowned, null), false);
});

test('a record from before Prompt 26 reads as public, not as private', () => {
    /* The eight-key record every game on a developer's machine already has.
     * Defaulting it to private would retroactively hide work somebody did. */
    const legacy = ownership({
        record: {
            slug: 'a-lone-diver', title: 'LONE DIVER', prompt: 'a lone diver',
            template: 'top-down', parent: null, createdAt: '2026-10-18T02:11:29.683Z',
            status: 'ok', remixCount: 0,
        },
    });
    assert.deepEqual(legacy, { owner: null, visibility: 'public' });
});

test('the forge-time default and the legacy reading are different values', () => {
    /*
     * Not a tautology -- it is the one assertion standing between these two
     * constants being "tidied up" into one. They answer different questions:
     * what a new forge chooses, and what an old record means. Collapsing them
     * either hides every existing game or makes every new one public.
     *
     * And it is now an assertion about the constant PRODUCTION reads.
     * server/create.js briefly had its own DEFAULT_FORGE_VISIBILITY, which
     * meant this test guarded a value nothing consulted -- two constants for
     * one decision, which is the exact fault the test was written to prevent.
     * create.js imports this one.
     */
    assert.equal(DEFAULT_VISIBILITY, 'private');
    assert.equal(LEGACY_VISIBILITY, 'public');
    assert.notEqual(DEFAULT_VISIBILITY, LEGACY_VISIBILITY);
});

test('the job stands in while a build has no record yet', () => {
    /*
     * The twenty-minute window. game.json is written LAST, so during a build
     * the only thing that knows a game is private is the job -- and reading
     * only the record here would make it legacy-public for exactly as long as
     * somebody was watching it being made.
     */
    const building = ownership({
        record: null,
        job: { owner: ALICE, visibility: 'private' },
    });
    assert.deepEqual(building, { owner: ALICE, visibility: 'private' });
    assert.equal(canReach(building, BOB), false);
    assert.equal(canList(building, BOB), false);
    assert.equal(canReach(building, ALICE), true);
});

test('the record wins over the job once it exists', () => {
    /* Both present is the moment after forge writes the record and before the
     * job settles. The record is the durable answer. */
    const both = ownership({
        record: { owner: ALICE, visibility: 'public' },
        job: { owner: BOB, visibility: 'private' },
    });
    assert.deepEqual(both, { owner: ALICE, visibility: 'public' });
});

test('a visibility nobody can interpret is treated as private', () => {
    /*
     * A hand-edited `visibility: "friends"`. This is a READ path and must not
     * throw -- the gallery is how somebody finds out a record is broken -- and
     * of the two ways to be wrong about a value that cannot be interpreted,
     * showing it to nobody is the one that does not leak. The write paths
     * refuse it loudly instead; see queue.test.js and game-json.test.js.
     */
    for (const bad of ['friends', 'PUBLIC', '', 7, true, {}, []]) {
        const odd = ownership({ record: { owner: ALICE, visibility: bad } });
        assert.equal(odd.visibility, 'private', JSON.stringify(bad));
        assert.equal(canReach(odd, BOB), false, JSON.stringify(bad));
    }
});

test('an empty owner is no owner, not an owner called nothing', () => {
    /* Otherwise a viewer whose id was somehow empty would match it. */
    for (const bad of ['', 7, true, null, undefined]) {
        assert.equal(ownership({ record: { owner: bad, visibility: 'private' } }).owner, null);
    }
    assert.equal(canReach({ owner: null, visibility: 'private' }, ''), false);
});

test('isVisibility accepts the three and nothing else', () => {
    for (const level of VISIBILITY) {
        assert.equal(isVisibility(level), true, level);
    }
    for (const bad of ['Private', 'PUBLIC', 'friends', '', null, 0, {}]) {
        assert.equal(isVisibility(bad), false, JSON.stringify(bad));
    }
});

test('the rule composes over rows of every origin, which is what the listing does', () => {
    /*
     * `ownership()` then `canList()` is literally what listGameSummaries does
     * to each row, so this is the listing's filter with the HTTP taken away.
     *
     * It replaces a `visibleTo()` helper that did the same composition and
     * that nothing in production ever called -- games.js filters flat,
     * already-normalised summary rows, so the helper's shape never fitted.
     * A convenience wrapper whose only caller is its own test is a thing to
     * delete, not a thing to keep green.
     */
    const rows = [
        { slug: 'a-public', record: { owner: ALICE, visibility: 'public' } },
        { slug: 'a-unlisted', record: { owner: ALICE, visibility: 'unlisted' } },
        { slug: 'a-private', record: { owner: ALICE, visibility: 'private' } },
        { slug: 'b-private', record: { owner: BOB, visibility: 'private' } },
        { slug: 'legacy', record: null },
        { slug: 'building-for-b', record: null, job: { owner: BOB, visibility: 'private' } },
    ];
    const listedTo = (viewer) => rows
        .filter((row) => canList(ownership(row), viewer))
        .map((row) => row.slug);

    assert.deepEqual(listedTo(ALICE), ['a-public', 'a-unlisted', 'a-private', 'legacy']);
    assert.deepEqual(listedTo(BOB), ['a-public', 'b-private', 'legacy', 'building-for-b']);
    assert.deepEqual(listedTo(null), ['a-public', 'legacy']);
});
