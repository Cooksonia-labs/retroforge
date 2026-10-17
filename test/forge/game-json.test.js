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
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    GAME_JSON_KEYS,
    GameJsonError,
    STATUS_FAILED,
    STATUS_OK,
    listGames,
    readGameJson,
    writeGameJson,
} from '../../forge/game-json.js';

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

test('the record has exactly the seven specified keys, in order', () => {
    /*
     * The shape is specified, so it matches the specification rather than
     * helpfully adding things. Cost and tokens are Prompt 28's; a failure
     * reason stays in forge-log.md. Two prompts' worth of schema in one file,
     * with nothing saying which fields may be relied on, is how a format stops
     * being a format.
     */
    const dir = scratch();
    writeGameJson({ dir, ...SAMPLE });
    const raw = readFileSync(join(dir, 'game.json'), 'utf8');

    assert.deepEqual(Object.keys(JSON.parse(raw)), GAME_JSON_KEYS);
    assert.deepEqual(GAME_JSON_KEYS,
        ['slug', 'title', 'prompt', 'template', 'parent', 'createdAt', 'status']);
    assert.ok(raw.endsWith('\n'), 'it is a file people cat; it needs a trailing newline');
});

test('extra fields are dropped rather than written', () => {
    /* So a caller cannot quietly extend the format by passing more. */
    const dir = scratch();
    writeGameJson({ dir, ...SAMPLE, costUsd: 9.99, sessionId: 'abc' });
    const parsed = JSON.parse(readFileSync(join(dir, 'game.json'), 'utf8'));
    assert.deepEqual(Object.keys(parsed), GAME_JSON_KEYS);
    assert.ok(!('costUsd' in parsed));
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
