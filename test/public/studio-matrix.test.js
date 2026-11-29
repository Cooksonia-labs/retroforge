/*
 * The Studio build matrix, and the project strip beside it.
 *
 * THE POINT OF THESE TESTS IS MOSTLY WHAT THE PANEL REFUSES TO CLAIM. The
 * brief's "target x last build x status" has no per-repository data source --
 * studio-matrix.js's header lists the four measurements that establish that --
 * so the risk here is not a wrong number, it is a CONFIDENT number over
 * nothing. A console nobody has ever built must read as untouched and must not
 * read as failed; a project whose toolchain cannot be determined must say so
 * with its reason attached.
 *
 * The project strip is driven by the REAL detectToolchain against REAL
 * directories in this repository, including the one that refuses -- which is
 * this repository's own root, and therefore the state somebody actually sees.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import { detectToolchain, TARGETS as DETECT_TARGETS } from '../../forge/toolchain-detect.js';
import { TARGETS, installNote } from '../../public/install.js';
import { matrixRows, projectBuild } from '../../public/studio-matrix.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

function game({ slug, target, status = 'ok', createdAt = '2026-11-01T00:00:00.000Z', title = null }) {
    return { slug, target, status, createdAt, title, download: null };
}

const rowsFor = (games) => matrixRows(games, { targets: TARGETS });
const rowOf = (games, target) => rowsFor(games).find((row) => row.target === target);

/* ------------------------------------------------------------- shape ---- */

test('there is exactly one row per console, in the picker\'s order', () => {
    const rows = rowsFor([]);

    assert.equal(rows.length, TARGETS.length);
    assert.deepEqual(rows.map((row) => row.target), TARGETS);
});

test('every row is labelled from install.js, never from a string written here', () => {
    /*
     * picker.test.js pins install.js's pickerLabel to the hardware constraint
     * ("Wii -- SD card, Homebrew Channel"), so reusing it means the matrix
     * cannot disagree with the console picker on the home page. A label
     * spelled here would be a second vocabulary that drifts.
     */
    for (const row of rowsFor([])) {
        assert.equal(row.label, installNote(row.target).pickerLabel);
        assert.ok(row.label.length > 0);
    }
});

/* ------------------------------------------------- the untouched state ---- */

test('a console nobody has built reads as untouched, NOT as failed', () => {
    /*
     * The whole reason this panel is shaped the way it is. Eight of the nine
     * rows are this state on a fresh instance, and painting them red -- or
     * green -- would be the panel's one chance to lie at scale.
     */
    const row = rowOf([], 'dreamcast');

    assert.equal(row.built, false);
    assert.equal(row.words, 'Never built here');
    assert.equal(row.chip, 'badge mute', 'grey, not coral and not green');
    assert.equal(row.status, null);
    assert.equal(row.count, 0);
    assert.notEqual(row.chip, 'state failed');
});

test('one built console does not make the other eight look built', () => {
    const rows = rowsFor([game({ slug: 'a-game', target: 'gba' })]);
    const built = rows.filter((row) => row.built);

    assert.equal(built.length, 1);
    assert.equal(built[0].target, 'gba');
    assert.equal(rows.filter((row) => row.chip === 'badge mute').length, TARGETS.length - 1);
});

/* ---------------------------------------------------------- last build ---- */

test('the newest build of a console is the one reported', () => {
    const row = rowOf([
        game({ slug: 'old', target: 'wii', createdAt: '2026-01-01T00:00:00.000Z' }),
        game({ slug: 'new', target: 'wii', createdAt: '2026-11-07T00:00:00.000Z' }),
        game({ slug: 'mid', target: 'wii', createdAt: '2026-06-01T00:00:00.000Z' }),
    ], 'wii');

    assert.equal(row.slug, 'new');
    assert.equal(row.count, 3, 'and it says how many there are');
});

test('a build with no date sorts LAST, so the oldest thing on disk cannot claim to be newest', () => {
    /*
     * A missing createdAt means a game older than the record format. Sorting
     * null first would let it be reported as the last build of its console --
     * which is exactly backwards, and silently so.
     */
    const row = rowOf([
        game({ slug: 'undated', target: 'ps1', createdAt: null }),
        game({ slug: 'dated', target: 'ps1', createdAt: '2026-02-02T00:00:00.000Z' }),
    ], 'ps1');

    assert.equal(row.slug, 'dated');
});

test('a console with only an undated build still reports it rather than reading as untouched', () => {
    const row = rowOf([game({ slug: 'ancient', target: 'gc', createdAt: null })], 'gc');

    assert.equal(row.built, true);
    assert.equal(row.slug, 'ancient');
    assert.equal(row.when, '', 'no date means no "when", not a fabricated one');
});

/* --------------------------------------------------------------- chips ---- */

test('the status chip reuses app.js\'s vocabulary for all seven states', () => {
    /*
     * server/games.js has seven statuses and every one can appear. Mapping
     * them here would be a second vocabulary; stateWords/stateKind are
     * imported so the matrix and the gallery always agree.
     */
    const expected = {
        ok: 'state ok',
        failed: 'state failed',
        building: 'state',
        queued: 'state',
        interrupted: 'state',
        'no-record': 'state',
        unreadable: 'state',
    };

    for (const [status, chip] of Object.entries(expected)) {
        const row = rowOf([game({ slug: `s-${status}`, target: 'n64', status })], 'n64');
        assert.equal(row.chip, chip, `${status} should be ${chip}`);
        assert.ok(row.words.length > 0, `${status} needs words`);
        assert.notEqual(row.words, 'Never built here', `${status} is a build, not an absence`);
    }
});

test('a failed build is not dressed up as a ready one', () => {
    const row = rowOf([game({ slug: 'broke', target: 'psp', status: 'failed' })], 'psp');

    assert.equal(row.chip, 'state failed');
    assert.notEqual(row.chip, 'state ok');
});

/* ----------------------------------------------- the project strip ------- */

test('this repository\'s own root REFUSES, and the strip says why and what it looked for', () => {
    /*
     * Not an edge case: Retro Forge's root makefile is a host test harness,
     * so detectToolchain refuses on it, and CLAUDE.md predicts exactly this.
     * On the machine this was written on it is the state most often on
     * screen, which is why it is designed first.
     */
    const strip = projectBuild(detectToolchain(ROOT));

    assert.equal(strip.known, false);
    assert.equal(strip.target, null);
    assert.ok(strip.reason.length > 0, 'a refusal without a reason is a dead end');
    assert.ok(strip.looked.length > 0, 'and it must say what it looked for');
    /* The markers it lists are sentences, not console names -- so this is
     * "nothing recognised", not "two consoles and no declaration". */
    assert.equal(strip.ambiguous, false);
});

test('a real single-console project is identified, with the evidence that identified it', () => {
    const strip = projectBuild(detectToolchain(`${ROOT}templates-gba/top-down`));

    assert.equal(strip.known, true);
    assert.equal(strip.target, 'gba');
    assert.equal(strip.label, installNote('gba').pickerLabel);
    assert.ok(strip.file, 'which file answered');
    assert.ok(strip.marker, 'and what in it answered');
});

test('a declaration and a marker are told apart', () => {
    /*
     * RETROFORGE_TARGET is read BEFORE the markers, so these are different
     * facts: one is the project stating its console, the other is us
     * inferring it from a rules file. Our own templates declare, so the real
     * one below is the declared case.
     */
    const declared = projectBuild(detectToolchain(`${ROOT}templates/top-down`));
    assert.equal(declared.known, true);
    assert.equal(declared.declared, true);

    const inferred = projectBuild({
        ok: true, target: 'gba', marker: 'include $(DEVKITARM)/gba_rules',
        file: 'Makefile', declared: false,
    });
    assert.equal(inferred.declared, false);
});

test('two consoles and no declaration reads as ambiguous, not as unrecognised', () => {
    /*
     * The two refusals need different sentences: this one is fixed by adding
     * `RETROFORGE_TARGET ?= x`, the other by nothing the user can do. The
     * `looked` list is what distinguishes them -- bare console names here,
     * marker sentences there.
     */
    const strip = projectBuild({
        ok: false,
        reason: 'Found markers for both wii and gc, and no RETROFORGE_TARGET declaration.',
        looked: ['wii', 'gc'],
    });

    assert.equal(strip.known, false);
    assert.equal(strip.ambiguous, true);
});

test('no clone yet is a normal state with a true sentence', () => {
    const strip = projectBuild(null);

    assert.equal(strip.known, false);
    assert.match(strip.reason, /No clone yet/);
    assert.deepEqual(strip.looked, []);
});

/* ------------------------------------------- the cross-language pin ------ */

test('install.js and toolchain-detect.js agree on the nine consoles', () => {
    /*
     * TWO INDEPENDENT LISTS, AND THIS IS THE FIRST CODE THAT DEPENDS ON THEM
     * AGREEING. The matrix renders a row per install.js target and marks the
     * one detectToolchain answered; a console present in one list and not the
     * other means either a detectable target with no row, or a row that can
     * never be matched. install.js's list is pinned by picker.test.js's
     * nine-console canary and detect's by nothing, so this is the only thing
     * holding the two together.
     *
     * Order matters too: the matrix renders in install.js's order, and a
     * reordering would be a silent UI change nobody asked for.
     */
    assert.deepEqual([...TARGETS], [...DETECT_TARGETS]);
});
