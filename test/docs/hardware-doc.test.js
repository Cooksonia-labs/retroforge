/*
 * docs/HARDWARE.md is held against public/install.js, so a document telling
 * somebody what to BUY cannot contradict the button they clicked.
 *
 * WHY THIS SHAPE. install.js is the one copy the whole front end reads, and
 * its `needs` string per console is already the authoritative answer to "what
 * must I own". HARDWARE.md repeats those strings in its table. Two copies of
 * one fact with nothing between them is how a console gets added to the
 * product and left out of the buying guide, or worse, how a `needs` string is
 * corrected on the website while the document keeps telling people to buy the
 * wrong adapter.
 *
 * This is the same arrangement Prompt 45 used for `cardLayout`, which is held
 * against the packager's own `zip_root`: the sentence on screen and the code
 * that produces it had separate sources, and nothing would have noticed them
 * drifting.
 *
 * THE COVERAGE HALF IS THE DONE-WHEN. Prompt 43's acceptance clause is that
 * HARDWARE.md "covers every active target", so the list of targets comes from
 * forge/game-json.js's TARGETS rather than from a list written out here --
 * a tenth console must fail this test on the day it is registered, not on the
 * day somebody remembers the buying guide exists.
 *
 * WHAT IT DELIBERATELY DOES NOT CHECK: the prices. They are ballpark bands
 * with no authoritative source in the repository, the document says in those
 * words that none was checked against a live listing, and a test asserting a
 * number nobody verified would lend it a credibility it has not got.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { TARGETS } from '../../forge/game-json.js';
import { CHECKLIST } from '../../forge/hardware-verify.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const doc = readFileSync(join(repoRoot, 'docs/HARDWARE.md'), 'utf8');
const installSource = readFileSync(join(repoRoot, 'public/install.js'), 'utf8');

/*
 * The `needs` string per target, read out of install.js's source rather than
 * imported. install.js is browser code with no export this test can call
 * without a DOM, and the alternative -- hard-coding the nine strings here --
 * would make this file a THIRD copy of the thing it exists to stop
 * duplicating.
 *
 * Adjacent string literals are joined, because install.js wraps its longer
 * copy across lines with `'...' + '...'` and the document holds the joined
 * sentence.
 */
function stringFieldFrom(block, name) {
    /*
     * MATCH THE LITERALS, NOT "EVERYTHING UNTIL THE NEXT FIELD" -- the first
     * version of this did the latter and swallowed a 300-character block
     * comment that sits between `wii`'s `needs` and the field after it, so the
     * string it compared against the document was the copy plus an essay
     * about the console picker. It failed loudly, which is the right
     * direction, but it would equally have failed to NOTICE a drift if the
     * document happened to contain the prefix.
     *
     * A value here is one or more single-quoted literals joined by `+`, which
     * is how install.js wraps its longer copy. So: consume literals and `+`
     * separators and stop.
     */
    const at = new RegExp(String.raw`^ {8}${name}:\s*`, 'm').exec(block);
    if (!at) return null;

    const LITERAL = /^'((?:\\.|[^'\\])*)'/;
    const JOIN = /^\s*\+\s*/;
    let rest = block.slice(at.index + at[0].length);
    const parts = [];

    for (;;) {
        const literal = LITERAL.exec(rest);
        if (!literal) break;
        parts.push(literal[1]);
        rest = rest.slice(literal[0].length);
        const join = JOIN.exec(rest);
        if (!join) break;
        rest = rest.slice(join[0].length);
    }

    if (parts.length === 0) return null;
    return parts.join('').replace(/\\'/g, "'").replace(/\s+/g, ' ').trim();
}

function needsFor(target) {
    const block = new RegExp(String.raw`^    ${target}: \{(.*?)^    \},`, 'ms').exec(installSource);
    if (!block) return null;
    return stringFieldFrom(block[1], 'needs');
}

test('install.js still yields a needs string for every target', () => {
    /*
     * The guard that keeps every assertion below from being vacuous. If the
     * regexes above stop matching -- install.js reformatted, the field
     * renamed -- `needsFor` returns null for everything, every `includes`
     * check would be skipped, and this file would report success while
     * checking nothing.
     */
    const missing = TARGETS.filter((t) => !needsFor(t));
    assert.deepEqual(
        missing,
        [],
        `could not read a needs string out of public/install.js for: ${missing.join(', ')}`
        + ' -- the parser in this test has broken, so its assertions prove nothing',
    );
    assert.ok(TARGETS.length >= 9, `expected at least 9 targets, got ${TARGETS.length}`);
});

test('HARDWARE.md covers every active target -- Prompt 43\'s done-when', () => {
    /*
     * Keyed on install.js's own LABEL for each console, since that is the name
     * a reader of the website would search the document for.
     */
    const labelFor = (target) => {
        const block = new RegExp(String.raw`^    ${target}: \{(.*?)^    \},`, 'ms')
            .exec(installSource);
        return block ? stringFieldFrom(block[1], 'label') : null;
    };

    const uncovered = TARGETS.filter((t) => {
        const label = labelFor(t);
        return !label || !doc.includes(label);
    });

    assert.deepEqual(
        uncovered,
        [],
        `docs/HARDWARE.md does not mention: ${uncovered.join(', ')}. Prompt 43's`
        + ' acceptance clause is that it covers every active target, so a new console'
        + ' needs a row in its table.',
    );
});

test('the "what you need" column matches install.js word for word', () => {
    const drifted = [];
    for (const target of TARGETS) {
        const needs = needsFor(target);
        if (!doc.includes(needs)) drifted.push({ target, needs });
    }

    assert.deepEqual(
        drifted,
        [],
        'these needs strings are in public/install.js but not in docs/HARDWARE.md:\n'
        + drifted.map(({ target, needs }) => `  ${target}: ${needs}`).join('\n')
        + '\nThe document and the shipped copy must say the same thing -- somebody is'
        + ' spending money on the strength of whichever one they read.',
    );
});

test('the document states that nothing has been hardware-verified yet', () => {
    /*
     * The honesty clause, asserted because it is the first thing a cheerful
     * edit would remove. HARDWARE.md describes a process for proving games on
     * real consoles in a repository where that has never happened, so a reader
     * must not be able to mistake it for a report of successful tests.
     *
     * Matched on the claim rather than an exact sentence, so the prose can be
     * rewritten without breaking the test -- but it cannot be dropped.
     */
    assert.match(
        doc,
        /has ever run on a real console/i,
        'HARDWARE.md must keep saying that nothing built here has run on real hardware',
    );
    assert.match(
        doc,
        /No price in this document was checked against a live listing/i,
        'the cost bands are unverified estimates and the document must keep saying so',
    );
});

test('the six checklist points come from the MODULE, in its order', () => {
    /*
     * HELD AGAINST forge/hardware-verify.js's CHECKLIST rather than against
     * six regexes written out here, which is what the first version of this
     * test did.
     *
     * The command and the document print the same six points, so they are two
     * copies of one fact -- and a hard-coded list in the test would have been
     * a THIRD, with nothing tying any of them together. Editing the checklist
     * would then leave the document stale and this test green, which is the
     * exact failure mode `needs` and `cardLayout` already have guards for.
     *
     * The module is the source. The document is the derived copy. Numbering is
     * asserted too, because the order is mildly load-bearing -- you cannot
     * power off a console that never booted -- and a reordered document would
     * teach somebody to run the soak before the thing that crashes.
     */
    assert.equal(CHECKLIST.length, 6, 'the checklist should be six points');

    CHECKLIST.forEach((point, i) => {
        const numbered = new RegExp(
            String.raw`^${i + 1}\.\s+\*\*${point.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
            'm',
        );
        assert.match(
            doc,
            numbered,
            `docs/HARDWARE.md should list "${point.title}" as point ${i + 1}. `
            + 'The module forge/hardware-verify.js is the source of this list; '
            + 'update the document to match it.',
        );
    });
});
