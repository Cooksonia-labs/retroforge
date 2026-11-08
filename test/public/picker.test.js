/*
 * picker.test.js -- the console picker cannot drift from the target list.
 *
 * ---------------------------------------------------------------------------
 * THE BUG THIS EXISTS TO PREVENT, WHICH REALLY HAPPENED
 *
 * public/index.html used to name every console as a literal <option>. Three
 * targets were added across Prompts 29, 30 and 39, and each time the list in
 * the HTML had to be remembered separately from TARGETS in
 * forge/game-json.js -- the list POST /api/forge validates against.
 *
 * Forget it and the failure is silent and one-directional: the new console is
 * accepted by the API, recorded in game.json, built by build.sh, and
 * impossible to choose in the browser. Nothing goes red, because nothing
 * compares the two.
 *
 * public/order.test.js documents the identical bug in the gallery's template
 * filter -- "a fourth template would have been forgeable and unfindable" --
 * and it was fixed the identical way: build the options from the data.
 *
 * WHY THIS IS A SOURCE SCAN RATHER THAN A DOM TEST. There is no DOM in this
 * suite; every other test in test/public/ exercises plain functions, and
 * forge.js runs side effects at import (it fills the picker, binds listeners
 * and fetches). Standing up a document stub to import it would test the stub
 * as much as the code. What actually needs guarding is the SHAPE -- that the
 * HTML holds no list to go stale, and that the fill really runs -- and that is
 * exactly what a scan can see.
 * ---------------------------------------------------------------------------
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { TARGETS, installNote } from '../../public/install.js';
import { STUDIO_STARTERS, parseCatalog } from '../../forge/catalog.js';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const html = readFileSync(join(ROOT, 'public', 'index.html'), 'utf8');
const forgeJs = readFileSync(join(ROOT, 'public', 'forge.js'), 'utf8');

test('index.html holds no console list to go stale', () => {
    const select = html.match(/<select id="target"[\s\S]*?<\/select>/);
    assert.ok(select, 'no <select id="target"> in public/index.html');

    const options = select[0].match(/<option\b/g) ?? [];

    /*
     * ONE, and it is the no-script fallback -- what a screen reader announces
     * before the module runs and what somebody with JavaScript off sees.
     *
     * More than one means a list has been written back into the markup, which
     * is the state this test exists to catch. Zero means the fallback was
     * removed, which leaves the control empty for anyone the module does not
     * reach.
     */
    assert.equal(options.length, 1,
        `<select id="target"> has ${options.length} hard-coded <option>s; it should `
        + 'have exactly one (the no-script fallback) and be filled from TARGETS '
        + 'by forge.js');
});

test('forge.js fills the picker from TARGETS, and really calls it', () => {
    /*
     * Two things, because either alone is passable while broken: a
     * fillTargets() that iterates the right list and is never invoked leaves
     * the fallback showing, and a call to a function that hard-codes its own
     * list is the original bug wearing a function name.
     */
    assert.match(forgeJs, /function fillTargets\s*\(/,
        'forge.js has no fillTargets()');
    assert.match(forgeJs, /TARGETS\.map\(/,
        'fillTargets() does not map over TARGETS, so it is not built from the list');
    assert.match(forgeJs, /^fillTargets\(\);$/m,
        'fillTargets() is defined but never called at module scope');
    assert.match(forgeJs, /from '\.\/install\.js'/,
        'forge.js does not import from install.js, so TARGETS is not the shared list');
});

test('every target has a picker label, and it says more than its name', () => {
    /*
     * The option text carries the hardware constraint, not just the console's
     * name: somebody choosing a console should know before they wait twenty
     * minutes that a PlayStation will not run this on a stock machine. So
     * pickerLabel has to be richer than label -- if it were just the name,
     * the picker would have lost information the old hard-coded markup had.
     */
    for (const target of TARGETS) {
        const note = installNote(target);

        assert.ok(note.pickerLabel.length > note.label.length,
            `${target}.pickerLabel is no richer than its label`);

        /*
         * The shape is "<console> — <what it takes>", so the separator is what
         * says the constraint is there at all.
         *
         * Checked instead of `pickerLabel.includes(label)`, which is what this
         * assertion said first and was wrong: ps1's label is "PlayStation 1"
         * while its picker text says "PlayStation — disc image, emulator or
         * modded console". Naming the console family rather than the model is
         * deliberate in a dropdown, and the test had no business insisting
         * otherwise.
         */
        assert.match(note.pickerLabel, /\u2014/,
            `${target}.pickerLabel has no "name — constraint" separator, so it `
            + 'is probably just the console name');
    }
});

test('the nine consoles are the nine the picker will show', () => {
    /*
     * A canary on the count. It is not that nine is correct forever -- it is
     * that a tenth target should arrive with a deliberate edit here, rather
     * than slipping in and leaving somebody to wonder why the dropdown looks
     * different. The list is spelled out so a diff shows which one changed.
     *
     * `genesis`, `n64`, `nds` and `dreamcast` all arrived in Prompt 40 and
     * this is that deliberate edit, four times.
     */
    assert.deepEqual(TARGETS, [
        'wii', 'gc', 'ps1', 'gba', 'psp', 'genesis', 'n64', 'nds', 'dreamcast',
    ]);
});

/* ---- the TEMPLATE picker, which nothing pinned before Prompt 34 ---- */

test('the template picker lists the forge templates and NO studio starter', () => {
    /*
     * THE GAP THIS CLOSES. index.html's comment beside the CONSOLE picker
     * describes this exact bug and says it was fixed by making that one
     * data-driven -- "five literal <option>s here meant a new console was
     * forgeable through the API and unselectable in the UI, with nothing going
     * red". The template picker sitting immediately above it was never
     * converted and was never pinned, so the same bug was available in the
     * other direction.
     *
     * Prompt 34 is where that direction matters. `stealth-3d` is a Studio
     * starter -- a project the plan describes in months -- and offering it in
     * a dropdown next to "pong but the paddles are sharks" would land it on
     * somebody expecting a sixty-second forge. forge/catalog.js refuses it by
     * name, and this is what stops the markup contradicting that.
     *
     * Checked against the CATALOG rather than a list written here, so the
     * assertion cannot drift from the thing it describes.
     */
    const select = html.match(/<select id="template"[\s\S]*?<\/select>/);
    assert.ok(select, 'no <select id="template"> in public/index.html');

    const values = [...select[0].matchAll(/<option value="([^"]*)"/g)]
        .map((m) => m[1])
        .filter((v) => v !== '');

    const catalog = parseCatalog(
        readFileSync(join(ROOT, 'templates', 'README.md'), 'utf8'),
    );

    assert.deepEqual(
        [...values].sort(), [...catalog.names].sort(),
        'the template picker and the catalog disagree about what is forgeable',
    );

    for (const starter of STUDIO_STARTERS) {
        assert.ok(
            !values.includes(starter),
            `${starter} is a Studio starter and must not be offered in the forge `
            + 'picker -- it is a long project, not a one-run reskin',
        );
    }

    /* The anti-vacuity half: the picker is not empty, so the deepEqual above
     * is comparing real lists. */
    assert.ok(values.length >= 2, `the picker offers only ${values.length} templates`);

    /* And the no-script fallback is still there, the same property the console
     * picker's test asserts. */
    assert.match(select[0], /<option value=""/,
        'the template picker lost its "let the forge choose" fallback');
});
