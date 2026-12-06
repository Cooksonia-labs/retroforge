/*
 * `hardwareTested` -- the one field in game.json that is a claim about the
 * physical world, and the two ways it can be destroyed without a sound.
 *
 * Prompt 43 stamps a game with {device, date} once a person has run it on a
 * real console and walked the six-point checklist, and the gallery turns that
 * into a "Hardware verified" badge. Every other field in the record describes
 * something a machine did and can be re-derived from a log. This one cannot:
 * it is a fact about an evening, a television and a flashcart, witnessed once.
 * So a badge shown for a game whose stamp is empty, or whose stamp was wiped
 * by an unrelated write, is a FALSE CLAIM ABOUT HARDWARE rather than a
 * cosmetic bug -- and both failures are invisible from the outside.
 *
 * Hence two tests that are not round trips.
 *
 * 1. THE NESTED KEYS. `JSON.stringify(record, replacer, 2)` with an ARRAY
 *    replacer filters by key name at EVERY depth, so a list naming only
 *    `hardwareTested` serialises a stamp as `{}` -- and readGameJson hands
 *    back a truthy object, so the badge renders anyway. The negative control
 *    below reproduces that exact serialisation deliberately, because a test
 *    asserting only that the real write works would look identical if the
 *    replacer had stopped filtering altogether.
 *
 * 2. THE REWRITE PATHS. writeGameJson is called on EXISTING records by
 *    forge/lineage.js (bumping remixCount when a game is remixed) and by
 *    server/app.js (changing visibility when a user publishes), both by
 *    spreading the old record. A stamp survives those only because the
 *    parameter defaults to the spread value. Get that wrong and publishing
 *    your own game silently un-verifies it -- a badge that vanishes, with
 *    nothing logged and no test failing. Asserted against the real call
 *    shapes rather than a paraphrase of them.
 *
 * The refusals are here too, on the `status`/`visibility` model: a malformed
 * stamp is refused at the write rather than rendered.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    GAME_JSON_KEYS,
    GAME_JSON_NESTED_KEYS,
    GAME_JSON_REPLACER,
    GameJsonError,
    STATUS_OK,
    readGameJson,
    writeGameJson,
} from '../../forge/game-json.js';

const scratch = () => mkdtempSync(join(tmpdir(), 'rf-hw-'));

const SAMPLE = {
    slug: 'shark-pong',
    title: 'SHARK PONG',
    prompt: 'pong but the paddles are sharks',
    template: 'top-down',
    parent: null,
    createdAt: new Date(Date.UTC(2026, 9, 17, 9, 30, 0)),
    status: STATUS_OK,
};

const STAMP = { device: 'Wii RVL-001, softmodded', date: '2026-12-04' };

test('an unstamped game says so, rather than leaving the field out', () => {
    const dir = scratch();
    writeGameJson({ dir, ...SAMPLE });
    const { record } = readGameJson(dir);

    assert.equal(record.hardwareTested, null);
    assert.ok(
        'hardwareTested' in record,
        'absent and null must not be the same thing here: a reader who cats the file '
        + 'should see that this game has not been tested, not have to infer it',
    );
});

test('a stamp round-trips with its device and date intact', () => {
    const dir = scratch();
    writeGameJson({ dir, ...SAMPLE, hardwareTested: STAMP });

    // Read the BYTES, not just the parsed object -- the failure mode is a
    // field that serialises empty, which only the file can show.
    const raw = readFileSync(join(dir, 'game.json'), 'utf8');
    assert.match(raw, /"device": "Wii RVL-001, softmodded"/);
    assert.match(raw, /"date": "2026-12-04"/);

    const { record } = readGameJson(dir);
    assert.deepEqual(record.hardwareTested, STAMP);
});

test('WITHOUT the nested keys the stamp serialises EMPTY -- the control', () => {
    /*
     * The negative control, and the reason the test above means anything.
     * This reproduces the bug the separate replacer exists to prevent, using
     * stringify directly with a list that names only the top-level field.
     *
     * If this ever stops producing `{}` -- because stringify changed, or
     * because someone "simplified" the replacer back to one list -- then the
     * positive test above is passing for a reason that no longer holds, and
     * this is the test that says so.
     */
    const stamped = { ...SAMPLE, createdAt: 'x', hardwareTested: STAMP };

    const withoutNested = JSON.parse(JSON.stringify(stamped, GAME_JSON_KEYS, 2));
    assert.deepEqual(
        withoutNested.hardwareTested,
        {},
        'GAME_JSON_KEYS alone must still drop the nested names -- if it does not, '
        + 'the array replacer has stopped filtering recursively and the separate '
        + 'GAME_JSON_REPLACER is no longer what makes the real write correct',
    );

    const withNested = JSON.parse(JSON.stringify(stamped, GAME_JSON_REPLACER, 2));
    assert.deepEqual(withNested.hardwareTested, STAMP);

    // And the two lists differ by exactly the nested names, nothing else.
    assert.deepEqual(
        GAME_JSON_REPLACER.filter((k) => !GAME_JSON_KEYS.includes(k)),
        GAME_JSON_NESTED_KEYS,
    );
});

test('a stamp SURVIVES a remixCount bump -- forge/lineage.js\'s call shape', () => {
    /*
     * lineage.js does `writeGameJson({ dir: game.dir, ...game.record, remixCount: want })`.
     * Spelled out here in that shape on purpose: the thing under test is that
     * the spread carries the stamp through, so paraphrasing the call would
     * test something else.
     */
    const dir = scratch();
    writeGameJson({ dir, ...SAMPLE, hardwareTested: STAMP });
    const { record } = readGameJson(dir);

    writeGameJson({ dir, ...record, remixCount: 3 });

    const { record: after } = readGameJson(dir);
    assert.equal(after.remixCount, 3);
    assert.deepEqual(
        after.hardwareTested,
        STAMP,
        'remixing a game must not un-verify it: the badge would vanish with nothing '
        + 'logged and no other test failing',
    );
});

test('a stamp SURVIVES a visibility change -- server/app.js\'s call shape', () => {
    // `writeGameJson({ dir, ...record, visibility: asked })`. Publishing your
    // own game is the likeliest moment for this to be destroyed.
    const dir = scratch();
    writeGameJson({ dir, ...SAMPLE, hardwareTested: STAMP });
    const { record } = readGameJson(dir);

    writeGameJson({ dir, ...record, visibility: 'public' });

    const { record: after } = readGameJson(dir);
    assert.equal(after.visibility, 'public');
    assert.deepEqual(after.hardwareTested, STAMP);
});

test('a malformed stamp is refused at the write, not rendered', () => {
    const dir = scratch();
    const bad = [
        ['a string', 'Wii'],
        ['an array', [{ device: 'Wii', date: '2026-12-04' }]],
        ['no device', { date: '2026-12-04' }],
        ['an empty device', { device: '   ', date: '2026-12-04' }],
        ['no date', { device: 'Wii' }],
        ['a date that is not one', { device: 'Wii', date: 'last tuesday' }],
        ['an extra key', { device: 'Wii', date: '2026-12-04', notes: 'looked fine' }],
    ];

    for (const [why, hardwareTested] of bad) {
        assert.throws(
            () => writeGameJson({ dir, ...SAMPLE, hardwareTested }),
            GameJsonError,
            `a stamp with ${why} should be refused`,
        );
    }

    /*
     * The extra-key refusal is the least obvious and the most useful: the
     * recursive replacer would DROP an unlisted nested name silently, so a
     * caller who recorded `notes` would be told nothing and would find it
     * gone. Refusing is how they learn the field is not part of the record.
     */
});

test('a stamp written by hand into the file is still read', () => {
    /*
     * Tolerant read, strict write -- the rule the rest of this record follows.
     * A deployed instance may hold records this version never wrote, and the
     * gallery must not crash on one; the refusals above guard what WE write.
     */
    const dir = scratch();
    writeGameJson({ dir, ...SAMPLE });
    const path = join(dir, 'game.json');
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    parsed.hardwareTested = { device: 'GameCube DOL-001 + SD Gecko', date: '2026-11-30' };
    writeFileSync(path, `${JSON.stringify(parsed, null, 2)}\n`);

    const { record, error } = readGameJson(dir);
    assert.equal(error, null);
    assert.equal(record.hardwareTested.device, 'GameCube DOL-001 + SD Gecko');
});
