/*
 * games/<slug>/game.json -- the record of a run.
 *
 * The done-when asks for it to be "accurate for success AND failure cases", so
 * the failure half carries the weight here. It is written from a `finally`
 * rather than at each exit, and the way to show that actually holds is to drive
 * SEVERAL different failures and check each one left a record -- one lucky
 * path proves nothing about the other nine.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync,
    readSync, readdirSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    GAME_JSON_KEYS,
    GameJsonError,
    STATUS_FAILED,
    STATUS_OK,
    VISIBILITY_LEVELS,
    listGames,
    readGameJson,
    writeGameJson,
} from '../../forge/game-json.js';
import { VISIBILITY } from '../../server/visibility.js';

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-gamejson-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

const SAMPLE = {
    slug: 'shark-pong',
    title: 'SHARK PONG',
    prompt: 'pong but the paddles are sharks',
    template: 'top-down',
    parent: null,
    createdAt: new Date(Date.UTC(2026, 9, 17, 9, 30, 0)),
    status: STATUS_OK,
};

test('the record has exactly the fifteen specified keys, in order', () => {
    /*
     * The shape is specified, so it matches the specification rather than
     * helpfully adding things. A failure reason stays in forge-log.md. Two
     * prompts' worth of schema in one file, with nothing saying which fields
     * may be relied on, is how a format stops being a format.
     *
     * `remixCount` joined in Prompt 23, which asks for the count to be
     * maintained on the parent. `owner` and `visibility` joined in Prompt 26,
     * `costUsd` and `tokens` in Prompt 28 -- which this file's header had been
     * reserving them for since Prompt 18 -- and `target` in Prompt 29, beside
     * `template`, because the two answer the same kind of question about a
     * game. Prompts 28 and 29 ran in parallel and added to opposite ends of
     * the list, which is why the merged order is template/targets first and
     * costUsd/tokens last. `keySource` joined in Prompt 37 and goes last of
     * all, beside the two it governs: it is the field that says whether
     * `costUsd` is the operator's bill or the user's, and so whether this run
     * counts against the free tier's day or the instance's month.
     *
     * STILL THIRTEEN AFTER PROMPT 46: `targets` replaced `target` in place
     * rather than joining it. A game is for the consoles its creator picked,
     * and keeping the scalar alongside the list would be two copies of one
     * fact -- which is the thing forge/lineage.js makes unrepresentable
     * rather than merely discouraged.
     *
     * FIFTEEN AFTER PROMPT 43, which added `hardwareTested` -- and the count
     * was RECOUNTED from the list rather than incremented, because a number
     * in a test's name is the easiest thing in a suite to get one away from
     * the truth. `GAME_JSON_KEYS.length` is 15; GAME_JSON_REPLACER's is 17,
     * and the difference is the point of the next paragraph.
     *
     * THIS ASSERTION IS WHY THE REPLACER IS A SEPARATE CONSTANT. It requires
     * GAME_JSON_KEYS to BE the record's top-level keys, so the list reads as
     * the format's specification. `hardwareTested` is the first field holding
     * an object, and stringify's array replacer filters nested names too --
     * so the obvious move, adding `device` and `date` here, would have made
     * this list 17 entries against a 15-key record and required rewriting
     * both of these assertions to accommodate it. Bending a test to fit an
     * implementation is how a specification stops specifying;
     * forge/game-json.js grew GAME_JSON_REPLACER instead.
     *
     * The literal list is spelled out a second time on purpose: comparing
     * GAME_JSON_KEYS against itself would pass whatever anyone changed it to,
     * so one side of this has to be written out by hand.
     */
    const dir = scratch();
    writeGameJson({ dir, ...SAMPLE });
    const raw = readFileSync(join(dir, 'game.json'), 'utf8');

    assert.deepEqual(Object.keys(JSON.parse(raw)), GAME_JSON_KEYS);
    assert.deepEqual(GAME_JSON_KEYS,
        ['slug', 'title', 'prompt', 'template', 'targets', 'parent', 'createdAt',
            'status', 'remixCount', 'owner', 'visibility', 'costUsd', 'tokens',
            'keySource', 'hardwareTested']);
    assert.ok(raw.endsWith('\n'), 'it is a file people cat; it needs a trailing newline');
});

test('forge-smoke.sh\'s hand-written key pin has not gone stale again', () => {
    /*
     * A FOURTH COPY OF THE SCHEMA, and it stays hand-written on purpose. Its
     * own comment makes the argument and the argument is right: a pin that
     * reads GAME_JSON_KEYS agrees with whatever anybody changed it to, which
     * is not a pin.
     *
     * What was wrong is that nothing could SEE it drift. That stage is
     * macOS-only and opt-in behind SMOKE_DEEP=1, so its list has gone stale
     * three times -- seven keys after Prompt 23 added remixCount, eleven after
     * costUsd and tokens arrived, and then wrong in a NAME as well as a count
     * once Prompt 46 replaced `target` with `targets` and Prompt 44 added
     * `keySource`. Each time it was discovered by somebody finally running the
     * stage, prompts later; its own comment predicted the second one exactly
     * and did not prevent the third.
     *
     * So the independent copy keeps doing its job and this -- which runs in CI
     * on every push -- is what makes its drift visible in under a minute. The
     * names are parsed out of the shell script rather than restated here,
     * because restating them would make this the FIFTH copy.
     */
    const smoke = readFileSync(new URL('../../scripts/forge-smoke.sh', import.meta.url), 'utf8');

    const block = /^want = \[([\s\S]*?)\]$/m.exec(smoke);
    assert.ok(block,
        'the `want = [...]` key list is gone from scripts/forge-smoke.sh -- if the '
        + 'pin was deliberately removed, delete this test in the same change rather '
        + 'than leaving it unable to find what it guards');

    const pinned = [...block[1].matchAll(/"([a-zA-Z]+)"/g)].map((m) => m[1]);
    assert.ok(pinned.length > 3,
        `parsed ${pinned.length} names out of the pin -- the scan is broken, which `
        + 'looks exactly like a script with no pin');
    assert.deepEqual(pinned, GAME_JSON_KEYS);
});

test('forge and the server agree on what the three visibility levels are', () => {
    /*
     * The list is duplicated because forge/ must not import from server/, so
     * this is the only thing standing between the two copies and a drift that
     * would let the CLI write a level the server reads as private.
     */
    assert.deepEqual(VISIBILITY_LEVELS, VISIBILITY);
});

test('owner and visibility are written as null rather than omitted', () => {
    /*
     * Self-describing to somebody who cats the file: "owner": null says this
     * game has no owner, where a missing key leaves them guessing whether the
     * field exists at all. Readers must treat the two the same.
     */
    const dir = scratch();
    writeGameJson({ dir, ...SAMPLE });
    const { record } = readGameJson(dir);
    assert.equal(record.owner, null);
    assert.equal(record.visibility, null);
});

test('a visibility that is not one of the three is refused', () => {
    const dir = scratch();
    for (const bad of ['friends', 'PUBLIC', 'Private', '', 'unlist', 0, true, {}]) {
        assert.throws(
            () => writeGameJson({ dir, ...SAMPLE, visibility: bad }),
            /visibility must be one of private, unlisted, public/,
            JSON.stringify(bad),
        );
    }
    /* And every level that IS valid goes through, so the guard cannot be
     * passing by refusing everything. */
    for (const level of VISIBILITY_LEVELS) {
        writeGameJson({ dir, ...SAMPLE, visibility: level });
        assert.equal(readGameJson(dir).record.visibility, level);
    }
});

test('an owner that is not a name is refused', () => {
    const dir = scratch();
    for (const bad of ['', '   ', 7, true, {}, []]) {
        assert.throws(
            () => writeGameJson({ dir, ...SAMPLE, owner: bad }),
            /owner must be a non-empty string or absent/,
            JSON.stringify(bad),
        );
    }
    writeGameJson({ dir, ...SAMPLE, owner: 'github:583231' });
    assert.equal(readGameJson(dir).record.owner, 'github:583231');
});

test('remixCount defaults to zero rather than being absent', () => {
    /* Every caller that predates Prompt 23 omits it, and a missing key would
     * make the gallery fall back to the derived count forever. */
    const dir = scratch();
    writeGameJson({ dir, ...SAMPLE });
    assert.equal(readGameJson(dir).record.remixCount, 0);
});

test('a remixCount that is not a count is refused', () => {
    const dir = scratch();
    for (const bad of ['2', 2.5, -1, null, NaN, Infinity]) {
        assert.throws(
            () => writeGameJson({ dir, ...SAMPLE, remixCount: bad }),
            /remixCount must be a non-negative integer/,
            JSON.stringify(bad),
        );
    }
    /* And the valid end of the range still goes through. */
    writeGameJson({ dir, ...SAMPLE, remixCount: 7 });
    assert.equal(readGameJson(dir).record.remixCount, 7);
});

test('extra fields are dropped rather than written', () => {
    /*
     * So a caller cannot quietly extend the format by passing more.
     *
     * This used `costUsd` as its example of a rejected field, which Prompt 28
     * turned into a real one -- so the example moved rather than the rule.
     * `sessionId` and `durationMs` are the two most plausible next requests:
     * both are in the agent's reply, both are in forge-log.md already, and
     * neither is in the specified shape.
     */
    const dir = scratch();
    writeGameJson({ dir, ...SAMPLE, sessionId: 'abc', durationMs: 7, model: 'opus' });
    const parsed = JSON.parse(readFileSync(join(dir, 'game.json'), 'utf8'));
    assert.deepEqual(Object.keys(parsed), GAME_JSON_KEYS);
    for (const absent of ['sessionId', 'durationMs', 'model']) {
        assert.ok(!(absent in parsed), absent);
    }
});

test('cost and tokens are written as null rather than omitted', () => {
    /* Self-describing to somebody who cats the file, same as owner and
     * visibility: "costUsd": null says this run's spend was not measured. */
    const dir = scratch();
    writeGameJson({ dir, ...SAMPLE });
    const { record } = readGameJson(dir);
    assert.equal(record.costUsd, null);
    assert.equal(record.tokens, null);
});

test('a cost or a token count that is not one is refused', () => {
    const dir = scratch();
    for (const bad of ['0.42', -1, NaN, Infinity, true, {}, []]) {
        assert.throws(
            () => writeGameJson({ dir, ...SAMPLE, costUsd: bad }),
            /costUsd must be a non-negative number/,
            `costUsd=${JSON.stringify(bad)}`,
        );
    }
    for (const bad of ['7', 1.5, -3, NaN, Infinity, true, {}, []]) {
        assert.throws(
            () => writeGameJson({ dir, ...SAMPLE, tokens: bad }),
            /tokens must be a non-negative integer/,
            `tokens=${JSON.stringify(bad)}`,
        );
    }

    /*
     * And the valid ends go through, so neither guard is passing by refusing
     * everything. A FRACTIONAL cost is the point -- dollars come back from
     * the API as fractions and rounding them would lose money a monthly
     * total needs -- while tokens are whole.
     */
    writeGameJson({ dir, ...SAMPLE, costUsd: 0.38935000000000003, tokens: 38930 });
    const { record } = readGameJson(dir);
    assert.equal(record.costUsd, 0.38935000000000003);
    assert.equal(record.tokens, 38930);
    /* Zero is a legitimate measurement -- a cached reply really can cost
     * nothing -- and must not be confused with "not measured". */
    writeGameJson({ dir, ...SAMPLE, costUsd: 0, tokens: 0 });
    assert.equal(readGameJson(dir).record.costUsd, 0);
    assert.equal(readGameJson(dir).record.tokens, 0);
});

test('createdAt is stored as an ISO string whether given a Date or a string', () => {
    const a = scratch();
    const b = scratch();
    writeGameJson({ dir: a, ...SAMPLE });
    writeGameJson({ dir: b, ...SAMPLE, createdAt: '2026-10-17T09:30:00.000Z' });
    assert.equal(readGameJson(a).record.createdAt, '2026-10-17T09:30:00.000Z');
    assert.equal(readGameJson(b).record.createdAt, '2026-10-17T09:30:00.000Z');
});

test('a status outside the two allowed values is refused', () => {
    /* `forge list` reads this field to decide what to tell somebody; a third
     * value would render as neither ok nor failed. */
    const dir = scratch();
    for (const status of ['maybe', 'OK', '', null, undefined]) {
        assert.throws(() => writeGameJson({ dir, ...SAMPLE, status }), GameJsonError,
            `status ${JSON.stringify(status)} should be refused`);
    }
});

test('writing into a directory that does not exist is refused', () => {
    /*
     * Not created. This is only called once a run has a game directory, so
     * being asked to write into a missing one means the failure happened
     * BEFORE there was a game -- and inventing a folder to mark it failed would
     * put a game in `forge list` that nobody asked for and that contains
     * nothing.
     */
    assert.throws(
        () => writeGameJson({ dir: join(scratch(), 'nope'), ...SAMPLE }),
        GameJsonError,
    );
});

test('a game with no record reads as no record, not as an error', () => {
    /* Games forged before Prompt 18 have none, and that is a fact about them
     * rather than a fault. */
    const { record, error } = readGameJson(scratch());
    assert.equal(record, null);
    assert.equal(error, null);
});

test('an unreadable record is reported, not thrown', () => {
    /*
     * One corrupt file must not take down `forge list` for every other game --
     * the listing is how you find out something is wrong, so it has to survive
     * something being wrong.
     */
    for (const bad of ['{not json', '', '[]', 'null', '"a string"']) {
        const dir = scratch();
        writeFileSync(join(dir, 'game.json'), bad);
        const { record, error } = readGameJson(dir);
        assert.equal(record, null, `${JSON.stringify(bad)} should not parse to a record`);
        assert.ok(error, `${JSON.stringify(bad)} should report an error`);
    }
});

test('listGames returns nothing for a checkout that has never forged', () => {
    /* Not an error either. */
    assert.deepEqual(listGames(scratch()), []);
});

test('listGames sorts newest first and puts recordless games last', () => {
    const root = scratch();
    const games = join(root, 'games');

    const make = (slug, createdAt, status = STATUS_OK) => {
        const dir = join(games, slug);
        mkdirSync(dir, { recursive: true });
        if (createdAt) {
            writeGameJson({ dir, ...SAMPLE, slug, createdAt, status });
        }
        return dir;
    };

    make('oldest', '2026-01-01T00:00:00.000Z');
    make('newest', '2026-12-31T00:00:00.000Z');
    make('middle', '2026-06-15T00:00:00.000Z', STATUS_FAILED);
    make('legacy-b', null);
    make('legacy-a', null);

    const listed = listGames(root).map((g) => g.slug);
    assert.deepEqual(listed, ['newest', 'middle', 'oldest', 'legacy-a', 'legacy-b'],
        'newest first, then the recordless ones alphabetically');
});

test('listGames ignores files and dotfiles in games/', () => {
    const root = scratch();
    const games = join(root, 'games');
    mkdirSync(join(games, '.DS_Store_dir'), { recursive: true });
    writeFileSync(join(games, 'README.md'), '# not a game\n');
    mkdirSync(join(games, 'real'), { recursive: true });

    assert.deepEqual(listGames(root).map((g) => g.slug), ['real']);
});

test('a record survives a round trip through the reader', () => {
    const dir = scratch();
    const written = writeGameJson({ dir, ...SAMPLE, parent: 'some-parent' });
    assert.deepEqual(readGameJson(dir).record, written);
    assert.equal(written.parent, 'some-parent');
    assert.ok(existsSync(join(dir, 'game.json')));
});

/*
 * ---------------------------------------------------------------------------
 * The write is atomic -- Prompt 21.
 *
 * Prompt 21 runs forge from a long-lived server, so "killed in the middle of
 * a run" stops being a freak event and becomes the normal way the process
 * ends. This file is written LAST and is what says whether a game finished,
 * so the one state it must never be observable in is half-written.
 * ---------------------------------------------------------------------------
 */

test('a second write replaces the file rather than rewriting it in place', () => {
    /*
     * THE GUARANTEE, stated as something observable without racing a signal.
     *
     * writeFileSync truncates the target and then fills it. A kill between
     * those two steps leaves game.json existing and holding half a record --
     * which readGameJson reports as `unreadable`, i.e. "something corrupted
     * this game", when the truth is "the write was interrupted".
     *
     * Hold an open descriptor on the old file across the second write. A
     * rename repoints the NAME at a new inode, so the held descriptor still
     * reads the first record. An in-place write truncates the very inode that
     * descriptor is on, so it would read the second -- and that truncation is
     * the same mechanism that makes a half-written record possible. Reverting
     * writeAtomically() to a plain writeFileSync fails exactly this line.
     */
    const dir = scratch();
    writeGameJson({ dir, ...SAMPLE, title: 'FIRST' });

    const fd = openSync(join(dir, 'game.json'), 'r');
    try {
        writeGameJson({ dir, ...SAMPLE, title: 'SECOND' });

        const buffer = Buffer.alloc(4096);
        /* Position 0 explicitly, so this does not depend on where the
         * descriptor's cursor happens to be. */
        const bytes = readSync(fd, buffer, 0, buffer.length, 0);
        const throughTheOldHandle = JSON.parse(buffer.subarray(0, bytes).toString('utf8'));

        assert.equal(throughTheOldHandle.title, 'FIRST',
            'the old descriptor saw the new bytes, so the target was written in place');
    } finally {
        closeSync(fd);
    }

    /* And the name now resolves to the new record, which is the point of
     * doing it this way rather than refusing to overwrite at all. */
    assert.equal(readGameJson(dir).record.title, 'SECOND');
});

test('a successful write leaves no staging file behind', () => {
    /* A `.game.json.<pid>.tmp` that outlived its rename would be invisible to
     * `ls` and would accumulate one per run, forever. */
    const dir = scratch();
    writeGameJson({ dir, ...SAMPLE });
    assert.deepEqual(readdirSync(dir), ['game.json']);
});

test('a write that cannot complete leaves the previous record untouched', (t) => {
    /*
     * The failure path has to be as careful as the success path: a crash
     * during the staging write must not take the LAST good record with it,
     * and must not leave litter for the next run to trip over.
     */
    const dir = scratch();
    writeGameJson({ dir, ...SAMPLE, title: 'KEPT' });

    /* Deny the directory, so creating the staging file is impossible. */
    chmodSync(dir, 0o555);
    let threw = false;
    try {
        writeGameJson({ dir, ...SAMPLE, title: 'LOST' });
    } catch {
        threw = true;
    } finally {
        chmodSync(dir, 0o755);
    }

    if (!threw) {
        /*
         * root ignores the mode bits, so the write cannot be made to fail
         * here. Skipped rather than passed: a green tick would claim this
         * machine checked something it had no way to check.
         */
        t.skip('this user can write into a read-only directory (running as root?)');
        return;
    }

    assert.equal(readGameJson(dir).record.title, 'KEPT',
        'a failed write destroyed the record that was already there');
    assert.deepEqual(readdirSync(dir), ['game.json'],
        'a failed write left its staging file behind');
});
