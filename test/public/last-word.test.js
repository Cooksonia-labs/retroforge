/*
 * "insert it and turn the console on." -- on every path, in those words.
 *
 * Prompt 45 asks for one sentence at the end of every install route. The point
 * is not the sentence; it is that there is exactly ONE of it. Five surfaces
 * that nearly agree is worse than five that agree, because somebody who sees
 * two of them learns that the wording means nothing -- and then stops reading
 * the one place it matters.
 *
 * public/ and cli/ cannot import each other, so the constant is duplicated.
 * This file is what makes that safe, three ways:
 *
 *   1. The VALUE is pinned, in both copies.
 *   2. The two FILES are compared byte for byte, modulo the single line where
 *      each names the other -- so a reword in one place fails here rather
 *      than shipping as a disagreement.
 *   3. Every surface is asserted BEHAVIOURALLY -- the function is called and
 *      its last line checked -- rather than by grepping for the constant's
 *      name. A module can import it and never print it.
 *
 * And the inventory is keyed off a LIST OF SURFACES, so a sixth installer
 * with no last word fails immediately instead of being a path nobody checks.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { INSERT_AND_TURN_ON as WEB } from '../../public/last-word.js';
import { INSERT_AND_TURN_ON as CLI } from '../../cli/last-word.js';
import { TARGETS, installNote } from '../../public/install.js';
import { fallbackSteps, successLines } from '../../public/install-card.js';
import { burnInstructions } from '../../cli/burn.js';
import { burnSteps } from '../../public/burn-steps.js';

const SENTENCE = 'insert it and turn the console on.';

const read = (relative) => readFileSync(
    fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

/* ------------------------------------------------------------- the value */

test('the sentence is exactly what the prompt asks for', () => {
    assert.equal(WEB, SENTENCE);
    assert.equal(CLI, SENTENCE);
    /* Lower case, one full stop, no trailing space: it is appended to other
     * sentences and shown on its own, and both have to read right. */
    assert.equal(WEB, WEB.trim());
    assert.ok(WEB.endsWith('.'));
    assert.equal(WEB.split('.').length - 1, 1);
});

test('the two copies are the same string, not merely similar', () => {
    assert.equal(WEB, CLI);
    /* Compared as code points, so a curly apostrophe or a non-breaking space
     * slipped into one of them is caught -- the class of difference that is
     * invisible on screen and in a diff. */
    assert.deepEqual([...WEB].map((c) => c.codePointAt(0)),
        [...CLI].map((c) => c.codePointAt(0)));
    /* Pure ASCII, so no locale or font can render the two differently. */
    assert.ok([...WEB].every((c) => c.codePointAt(0) < 128));
});

/* -------------------------------------------------------------- the files */

test('the two modules are byte-identical except where each names the other', () => {
    /*
     * A whole-file comparison rather than just the constant, because the
     * REASONING is what keeps the next person from quietly rewording one
     * copy. The only legitimate difference is the line where each points at
     * its twin, so that line is the only one allowed to differ -- and it is
     * checked to be about exactly that.
     */
    const web = read('../../public/last-word.js').split('\n');
    const cli = read('../../cli/last-word.js').split('\n');
    assert.equal(web.length, cli.length, 'the two copies have drifted in length');

    const differing = web
        .map((line, i) => (line === cli[i] ? null : { i, web: line, cli: cli[i] }))
        .filter(Boolean);

    assert.equal(differing.length, 1,
        `${differing.length} lines differ, expected exactly the twin-naming one:\n${
            differing.map((d) => `  ${d.i}:\n    web: ${d.web}\n    cli: ${d.cli}`).join('\n')}`);
    /* And that one line is each file naming the other, not a reworded
     * sentence that happens to sit on one line. */
    assert.match(differing[0].web, /cli\/last-word\.js is the other copy/);
    assert.match(differing[0].cli, /public\/last-word\.js is the other copy/);
});

/* ---------------------------------------------------- every surface, called */

/*
 * THE INVENTORY. Each entry is a surface that ends a route, and the last
 * non-empty line of what it produces must be the sentence.
 *
 * Behavioural on purpose: `grep INSERT_AND_TURN_ON` over the modules would
 * pass for a module that imports it and never prints it, which is the shape of
 * an unwired feature.
 */
const SURFACES = [
    {
        name: 'web: the card install succeeded',
        lines: () => successLines({ files: 4, bytes: 4058 }, { target: 'wii' }),
    },
    {
        name: 'web: the zip fallback steps',
        lines: () => fallbackSteps('wii'),
    },
    {
        name: 'cli: the printed burn instructions',
        lines: () => burnInstructions('linux', {
            image: '/dist/g.iso',
            verified: { sectors: 28, bytes: 57344, volumeId: 'G', files: [{ name: '1ST_READ.BIN' }] },
        }),
    },
    {
        name: 'web: the burn command on a disc target\'s page',
        lines: () => burnSteps('demo-dreamcast.iso'),
    },
    {
        name: 'cli: burn instructions on a platform with no known command',
        lines: () => burnInstructions('sunos', {
            image: '/dist/g.iso',
            verified: { sectors: 28, bytes: 57344, volumeId: 'G', files: [{ name: '1ST_READ.BIN' }] },
        }),
    },
];

test('every surface that ends a route ends on the sentence', () => {
    for (const surface of SURFACES) {
        const lines = surface.lines();
        const last = [...lines].reverse().find((line) => line.trim() !== '');
        assert.ok(last, `${surface.name} produced nothing`);
        assert.ok(last.trim().endsWith(SENTENCE),
            `${surface.name} ends on "${last.trim()}"`);
    }
    /* The list is not allowed to quietly shrink to nothing. */
    assert.ok(SURFACES.length >= 5);
});

test('every console\'s fallback steps end on it, not just the Wii\'s', () => {
    /*
     * Nine consoles, and the two disc targets take a DIFFERENT branch of
     * fallbackSteps -- so testing one console would leave the other branch
     * unchecked, which is where a missing last word would actually hide.
     */
    for (const target of TARGETS) {
        const steps = fallbackSteps(target);
        assert.equal(steps[steps.length - 1], SENTENCE, target);
    }
    /* Both branches really were exercised. */
    assert.ok(TARGETS.some((t) => installNote(t).toCard));
    assert.ok(TARGETS.some((t) => !installNote(t).toCard));
});

test('the sentence survives being appended to a longer line', () => {
    /* `forge burn` writes "Burned. <sentence>" and the burn instructions
     * write "With one: <sentence>", so it has to read correctly mid-line as
     * well as alone. That is why it is lower case with its own full stop. */
    assert.equal(`Burned. ${CLI}`, 'Burned. insert it and turn the console on.');
    assert.equal(`With one: ${CLI}`, 'With one: insert it and turn the console on.');
});

/* ------------------------------------------- the modules that must carry it */

/*
 * A source-level inventory BESIDE the behavioural one, not instead of it.
 *
 * This catches the opposite failure: a new installer module that ends a route
 * and never imports the constant at all, which no behavioural test can see
 * because there is nothing to call. Keyed off a list of the modules that end
 * a route, so adding a seventh installer means adding a row here.
 */
test('every module that ends a route uses the shared constant', () => {
    const owners = [
        '../../cli/install.js',
        '../../cli/burn.js',
        '../../public/install-card.js',
        '../../public/burn-steps.js',
    ];
    for (const relative of owners) {
        const source = read(relative);
        assert.match(source, /INSERT_AND_TURN_ON/, `${relative} does not use it`);
        /* Imported, not re-typed. A literal copy of the sentence in one of
         * these files is the duplication this whole file exists to prevent. */
        assert.match(source, /from '\.\/last-word\.js'/, `${relative} does not import it`);
        assert.ok(!source.includes(`'${SENTENCE}'`),
            `${relative} has the sentence written out instead of imported`);
    }
});

test('nothing outside the two constant files writes the sentence literally', () => {
    /*
     * The inverse sweep, over the directories that ship. A literal copy
     * anywhere else is a fifth surface that will not be updated with the
     * other four -- and it would pass every test above, because those only
     * check the places that do it properly.
     */
    const offenders = [];
    for (const dir of ['../../public/', '../../cli/']) {
        const base = fileURLToPath(new URL(dir, import.meta.url));
        for (const name of readdirSync(base)) {
            if (!name.endsWith('.js') || name === 'last-word.js') {
                continue;
            }
            if (readFileSync(`${base}${name}`, 'utf8').includes(`'${SENTENCE}'`)) {
                offenders.push(`${dir}${name}`);
            }
        }
    }
    assert.deepEqual(offenders, []);
});
