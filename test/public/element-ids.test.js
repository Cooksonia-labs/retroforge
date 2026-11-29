/*
 * Every element id the front end reaches for must exist in the markup.
 *
 * THIS GUARD EXISTS BECAUSE THE FAILURE IS SILENT. `$('g-cardplan')` on a
 * page with no such element returns null, and well-written code then does
 * nothing -- public/install-card-view.js's `wireInstallToCard` returns early
 * when its slot or panel is missing, which is correct behaviour and also
 * means a single typo makes the install-to-card button never appear, on a
 * page that otherwise works perfectly. No test would fail. Nothing would be
 * logged. The feature would simply not be there.
 *
 * That is the same shape as a button whose onClick calls nothing, and the
 * cure is the same: assert the wiring, not the intent.
 *
 * SCANNED BY DIRECTORY, NOT BY LIST, following
 * test/public/no-html-sinks.test.js -- a new page or module is covered the
 * moment it is written rather than when somebody remembers to add it here.
 * Both tallies are asserted to be non-trivial, because a scan that found
 * nothing would pass loudest of all.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const PUBLIC_DIR = fileURLToPath(new URL('../../public/', import.meta.url));

const filesWith = (extension) => readdirSync(PUBLIC_DIR)
    .filter((name) => name.endsWith(extension))
    .sort();

/** Every `id="..."` in every page. */
function declaredIds() {
    const ids = new Map();
    for (const file of filesWith('.html')) {
        const source = readFileSync(join(PUBLIC_DIR, file), 'utf8');
        for (const match of source.matchAll(/\bid="([^"]+)"/g)) {
            if (!ids.has(match[1])) {
                ids.set(match[1], []);
            }
            ids.get(match[1]).push(file);
        }
    }
    return ids;
}

/**
 * Every id a module looks up, as `{id, file}`.
 *
 * `$('x')` and `getElementById('x')` only -- a template literal or a variable
 * cannot be resolved by reading the source, and guessing at one would make
 * this test fail on correct code. Those are rare here; the common form is a
 * literal, and a literal is what a typo lands in.
 */
function referencedIds() {
    const refs = [];
    for (const file of filesWith('.js')) {
        const source = readFileSync(join(PUBLIC_DIR, file), 'utf8');
        for (const match of source.matchAll(
            /(?:\$|getElementById)\(\s*'([A-Za-z][\w-]*)'\s*\)/g)) {
            refs.push({ id: match[1], file });
        }
    }
    return refs;
}

test('the scan finds both sides, or it proves nothing', () => {
    const declared = declaredIds();
    const referenced = referencedIds();

    /*
     * A COUNT, read rather than assumed. If a refactor renamed `$` or moved
     * the pages, both loops would come back empty and every assertion below
     * would pass -- the exact failure a glob-driven gate has. These floors
     * are well under the real numbers (110 ids, 130 references when this was
     * written) so ordinary work does not trip them.
     */
    assert.ok(declared.size > 60, `only ${declared.size} ids found in the markup`);
    assert.ok(referenced.length > 60, `only ${referenced.length} id lookups found in JS`);
    assert.ok(filesWith('.html').length >= 3);
    assert.ok(filesWith('.js').length >= 8);
});

test('every id the JS looks up exists in the markup', () => {
    const declared = declaredIds();
    const missing = referencedIds().filter((ref) => !declared.has(ref.id));

    assert.deepEqual(missing, [],
        `these lookups can only ever return null:\n${missing
            .map((m) => `  ${m.file} -> #${m.id}`).join('\n')}`);
});

test('the install-to-card slots are wired on both surfaces', () => {
    /*
     * Named explicitly as well as caught by the sweep above, because these
     * four are the ones Prompt 45 adds and the whole feature is invisible
     * without them. The game page and the build-done card both offer it, and
     * a slot present on one page only is the half-wired state the sweep
     * cannot distinguish from a deliberate choice.
     */
    const declared = declaredIds();
    for (const [id, page] of [
        ['g-cardinstall', 'game.html'],
        ['g-cardplan', 'game.html'],
        ['cardinstall', 'index.html'],
        ['cardplan', 'index.html'],
    ]) {
        assert.ok(declared.has(id), `#${id} is missing from the markup entirely`);
        assert.ok(declared.get(id).includes(page),
            `#${id} is declared in ${declared.get(id).join(', ')}, not ${page}`);
    }
});

test('no id is declared twice on the same page', () => {
    /*
     * A duplicate id makes getElementById return the first one, which is a
     * coin toss about which element the code updates -- and it reads as a
     * working page until the wrong one moves.
     */
    const duplicates = [];
    for (const file of filesWith('.html')) {
        const source = readFileSync(join(PUBLIC_DIR, file), 'utf8');
        const seen = new Set();
        for (const match of source.matchAll(/\bid="([^"]+)"/g)) {
            if (seen.has(match[1])) {
                duplicates.push(`${file} declares #${match[1]} more than once`);
            }
            seen.add(match[1]);
        }
    }
    assert.deepEqual(duplicates, []);
});
