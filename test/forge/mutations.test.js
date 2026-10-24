/*
 * The twist list, and the refusals that keep a broken one off the queue.
 *
 * Two halves, and the first is the one that matters more. The SHIPPED file is
 * read here rather than a fixture, because a twist list that parses but reads
 * badly is not caught by anything else: every entry becomes a remix prompt,
 * and a remix prompt costs a real agent run and a real Docker build to find
 * out about. The fixtures then cover the refusals, which the shipped file by
 * definition never exercises.
 *
 * Note what is NOT asserted: that a twist makes a good game. Nothing on this
 * machine can know that -- it needs a Wii and a person. These assert only the
 * properties a wrong entry would break mechanically.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    MUTATIONS_JSON,
    MutationsError,
    loadMutations,
    parseMutations,
} from '../../forge/mutations.js';
import { slugify } from '../../forge/slug.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const SHIPPED = loadMutations({ repoRoot: REPO_ROOT });

/* A valid document, as the smallest thing that passes. Every refusal test
 * below breaks exactly one property of this. */
function doc(mutations) {
    return JSON.stringify({ version: 1, mutations });
}

const ONE = [{ id: 'twice-as-fast', label: 'Twice as fast', instruction: 'everything moves twice as fast' }];

/* ---- the shipped file ---- */

test('the shipped list loads and holds the twenty the prompt asked for', () => {
    assert.ok(SHIPPED.length >= 20, `expected at least 20 twists, got ${SHIPPED.length}`);
});

test('every shipped id is unique', () => {
    const ids = SHIPPED.map((m) => m.id);
    assert.equal(new Set(ids).size, ids.length);
});

test('every shipped entry has all three fields, non-empty', () => {
    for (const m of SHIPPED) {
        for (const field of ['id', 'label', 'instruction']) {
            assert.equal(typeof m[field], 'string', `${m.id}.${field}`);
            assert.notEqual(m[field].trim(), '', `${m.id}.${field}`);
        }
    }
});

test('every shipped instruction survives slugify with something left', () => {
    /* An instruction of pure punctuation would throw SlugError deep inside
     * prepare, after the queue had already accepted the job. */
    for (const m of SHIPPED) {
        assert.ok(slugify(m.instruction).length > 0, m.id);
    }
});

test('every shipped instruction is short enough to leave room for a parent', () => {
    /*
     * The composed prompt is "<parent tag> but <instruction>" and slugify caps
     * at SLUG_MAX=40 at a word boundary. An instruction long enough to fill
     * that alone would truncate the distinguishing words off every twist and
     * collapse them into one slug, which the picker would then skip as taken.
     * 46 characters leaves room for a two-word tag plus " but ".
     */
    for (const m of SHIPPED) {
        assert.ok(
            m.instruction.length <= 46,
            `${m.id}: instruction is ${m.instruction.length} characters`,
        );
    }
});

test('the shipped file is the one the loader names', () => {
    const onDisk = readFileSync(join(REPO_ROOT, MUTATIONS_JSON), 'utf8');
    assert.deepEqual(parseMutations(onDisk), SHIPPED);
    /* A file people will `cat`, same rule as game.json. */
    assert.ok(onDisk.endsWith('\n'));
});

/* ---- refusals ---- */

test('a document that is not JSON is refused by name', () => {
    assert.throws(() => parseMutations('{nope'), (error) => {
        assert.ok(error instanceof MutationsError);
        assert.match(error.message, /not valid JSON/);
        return true;
    });
});

test('an array at the top level is refused', () => {
    assert.throws(() => parseMutations('[]'), MutationsError);
});

test('null at the top level is refused', () => {
    assert.throws(() => parseMutations('null'), MutationsError);
});

test('a version this loader does not know is refused', () => {
    assert.throws(
        () => parseMutations(JSON.stringify({ version: 2, mutations: ONE })),
        /version must be 1/,
    );
});

test('a missing version is refused rather than assumed', () => {
    assert.throws(() => parseMutations(JSON.stringify({ mutations: ONE })), /version must be 1/);
});

test('an empty list is refused', () => {
    /* Not merely useless: "Surprise me" would have nothing to pick and the
     * only symptom would be a button that does nothing. */
    assert.throws(() => parseMutations(doc([])), /non-empty array/);
});

test('mutations that are not an array are refused', () => {
    assert.throws(
        () => parseMutations(JSON.stringify({ version: 1, mutations: {} })),
        /non-empty array/,
    );
});

test('an entry that is not an object is refused, with its index', () => {
    assert.throws(() => parseMutations(doc(['twice as fast'])), /mutations\[0\] must be an object/);
});

for (const field of ['id', 'label', 'instruction']) {
    test(`a missing ${field} is refused, naming the field and the index`, () => {
        const broken = { ...ONE[0] };
        delete broken[field];
        assert.throws(
            () => parseMutations(doc([ONE[0], broken])),
            new RegExp(`mutations\\[1\\]: ${field} must be a non-empty string`),
        );
    });

    test(`a blank ${field} is refused`, () => {
        assert.throws(
            () => parseMutations(doc([{ ...ONE[0], [field]: '   ' }])),
            new RegExp(`${field} must be a non-empty string`),
        );
    });
}

test('an id that is not slug-shaped is refused', () => {
    for (const id of ['Twice As Fast', 'twice_as_fast', 'twice--as--fast', '-leading', 'trailing-']) {
        assert.throws(
            () => parseMutations(doc([{ ...ONE[0], id }])),
            /id must be lowercase words joined by hyphens/,
            id,
        );
    }
});

test('a duplicate id is refused', () => {
    /* The error nobody can see by reading one entry, and the one that makes a
     * test addressing a twist by id silently check the wrong twist. */
    assert.throws(
        () => parseMutations(doc([ONE[0], { ...ONE[0], label: 'Different label' }])),
        /duplicate id "twice-as-fast"/,
    );
});

/* ---- loading ---- */

test('loadMutations reads the path it says it reads', () => {
    const asked = [];
    const list = loadMutations({
        repoRoot: '/somewhere',
        readFile: (path) => {
            asked.push(path);
            return doc(ONE);
        },
    });
    assert.deepEqual(asked, [join('/somewhere', MUTATIONS_JSON)]);
    assert.deepEqual(list, ONE);
});

test('a missing file is an error, not an empty list', () => {
    assert.throws(() => loadMutations({ repoRoot: join(REPO_ROOT, 'no-such-dir') }), /no such file/);
});
