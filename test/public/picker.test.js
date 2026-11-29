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
const gameHtml = readFileSync(join(ROOT, 'public', 'game.html'), 'utf8');
const gameJs = readFileSync(join(ROOT, 'public', 'game.js'), 'utf8');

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

/* ---------------------------------------------------------------------------
 * PICK ONE OR MORE (Prompt 46)
 *
 * A game is for the consoles its creator picks, so the control is a multiple
 * <select> and the form sends a list. Source scans for the same reason the
 * tests above are: forge.js fills the picker, binds listeners and fetches at
 * import, so standing up a document stub to load it would test the stub.
 *
 * The behaviour these pin was verified in a real browser against a real
 * server -- nine options, seven greyed with their reason when `platformer` is
 * chosen, the invalid picks dropped automatically, and the fallback to the Wii
 * when every pick is greyed. What a scan can hold is that the wiring stays.
 * ------------------------------------------------------------------------ */

test('the console picker takes more than one console', () => {
    const select = html.match(/<select id="target"[^>]*>/);
    assert.ok(select, 'no <select id="target"> in public/index.html');
    assert.match(select[0], /\bmultiple\b/,
        'the picker is single-select, so a game can only ever be for one console');
    /* The label has to say so too: a multiple <select> looks like a list box
     * and nothing announces that several can be chosen. */
    const labelled = html.match(/<select id="target"[\s\S]*?aria-label="([^"]*)"/);
    assert.ok(labelled, 'the picker has no aria-label');
    assert.match(labelled[1], /one or more|consoles/i,
        `the label says "${labelled[1]}", which does not say several can be picked`);
});

test('the form sends every console picked, not just the first', () => {
    /*
     * `els.target.value` on a multiple <select> is the FIRST selected option,
     * so a page that kept it would silently forge one console of three and
     * report success -- the server would have no way to know the others were
     * wanted. The helper exists so that mistake cannot be made by habit.
     */
    assert.match(forgeJs, /targets:\s*chosenTargets\(\)/,
        'POST /api/forge is not sent a targets list built from the selection');
    assert.doesNotMatch(forgeJs, /target:\s*els\.target\??\.value/,
        'the form still sends els.target.value, which is only the FIRST pick');
    assert.match(forgeJs, /function chosenTargets\s*\(/,
        'there is no chosenTargets() -- the selection is being read ad hoc');
    /*
     * Disabled options are greyed BECAUSE they cannot build; including one in
     * the submission would be the late failure the greying prevents.
     *
     * SCOPED TO chosenTargets()'s OWN BODY, which is the fix for a regex that
     * matched across it. `/selectedOptions[\s\S]{0,120}?!option.disabled/`
     * passed with the filter DELETED, because the next `!option.disabled` in
     * the file -- 60 lines down, in fillTargets -- was inside the window. A
     * pattern that can be satisfied by a different function is not a check on
     * this one.
     */
    const body = forgeJs.match(/function chosenTargets\s*\([\s\S]*?\n\}/);
    assert.ok(body, 'chosenTargets() could not be isolated to scan its body');
    assert.match(body[0], /!option\.disabled/,
        'chosenTargets() does not exclude greyed-out consoles, so a combination '
        + 'the picker greyed can still be submitted');
});

test('unsupported combinations are greyed with their reason, and re-greyed per template', () => {
    /*
     * Three things, because each alone is passable while broken: greying that
     * never runs again leaves yesterday's template's answer on screen; a
     * disabled option with no reason tells somebody nothing; and a reason
     * computed here rather than in install.js is a fifth copy of the matrix.
     */
    assert.match(forgeJs, /templateSupports\(/,
        'forge.js does not consult the template x console matrix');
    assert.match(forgeJs, /option\.disabled\s*=\s*!support\.ok/,
        'an unsupported console is not actually disabled');
    assert.match(forgeJs, /support\.reason/,
        'the greyed option does not carry the reason, so it just goes pale');
    assert.match(forgeJs, /els\.template\?\.addEventListener\('change'/,
        'the greying is never recomputed when the template changes');
});

/* ---------------------------------------------------------------------------
 * ONE ROW PER CONSOLE (Prompt 46)
 *
 * A game forged for three consoles has three packages, and the page has to
 * offer all three -- each with its own name, its own download and its own
 * install sentence, because four consoles share the button text "Download
 * ROM" and the label beside it is what tells them apart.
 *
 * Source scans, like the picker tests above and for the same reason. The
 * rendering itself was checked in a real browser against a real server: three
 * rows with three working download URLs, and a single-console game's page
 * unchanged. Two bugs were found THERE that no assertion here would have
 * caught -- the Wii's button drawn twice, and its install sentence stranded
 * under the PSP row -- which is why the last test below exists.
 * ------------------------------------------------------------------------ */

test('the game page has somewhere to put a row per console', () => {
    assert.match(gameHtml, /id="g-builds"/,
        'public/game.html has no container for the per-console rows');
    /* Hidden in the markup, so a single-console game -- which never fills it
     * -- shows nothing rather than an empty gap. */
    const container = gameHtml.match(/<div id="g-builds"[^>]*>/);
    assert.ok(container, 'g-builds is not a plain element in the markup');
    assert.match(container[0], /\bhidden\b/,
        'g-builds is visible by default, so every game gets an empty block');
});

test('the rows are built from the summary, as elements rather than markup', () => {
    assert.match(gameJs, /function showBuilds\s*\(/,
        'there is no showBuilds() -- the rows are being drawn ad hoc');
    assert.match(gameJs, /game\.builds/,
        'the rows are not read from the summary\'s builds array');
    /*
     * createElement + textContent, never a template string. Every value here
     * is server data and public/ bans innerHTML outright -- a title that
     * happened to contain a tag would become markup. no-html-sinks.test.js
     * scans for the sinks; this pins that the rows use the safe API.
     */
    assert.match(gameJs, /showBuilds[\s\S]*?createElement\('p'\)/,
        'the rows are not built with createElement');
    /* Each row needs the console's own label, button and sentence: the three
     * things that differ per console and that a shared button cannot say. */
    for (const field of ['label', 'button', 'note']) {
        assert.match(gameJs, new RegExp(`showBuilds[\\s\\S]*?note\\.${field}`),
            `a row does not carry the console's own ${field}`);
    }
});

test('a SINGLE-console game keeps the page it had before', () => {
    /*
     * The compatibility claim, and it is the reason the rows are additive
     * rather than a replacement: one console means one button and one
     * sentence, exactly as before Prompt 46. A table of one row would be
     * ceremony and would push the thing somebody came for below a heading.
     */
    assert.match(gameJs, /builds\.length\s*<\s*2/,
        'showBuilds does not bail out for a single-console game, so every game '
        + 'gets a one-row table');
});

test('the rows REPLACE the single button rather than doubling it', () => {
    /*
     * FOUND IN A BROWSER, NOT HERE. With the rows drawn, the page showed
     * "Download SD package" twice -- once as the primary button, again as the
     * Wii's row -- and left the Wii's install sentence stranded BELOW the PSP
     * row, where it read as advice about the PSP. Two buttons doing the same
     * thing and a sentence attached to the wrong console.
     *
     * Nothing in this file would have noticed: every assertion above was
     * about what the rows CONTAIN, and both bugs were about what was still on
     * the page beside them. That is the shape of thing a screenshot catches
     * and a scan does not, so the fix gets pinned explicitly.
     */
    assert.match(gameJs, /showBuilds[\s\S]*?\$\('g-dl'\)[\s\S]{0,80}?hidden\s*=\s*true/,
        'showBuilds does not hide the single download button, so the primary '
        + 'console gets two buttons');
    assert.match(gameJs, /showBuilds[\s\S]*?\$\('g-installnote'\)[\s\S]{0,80}?hidden\s*=\s*true/,
        'showBuilds does not hide the single install sentence, so it is left '
        + 'stranded under the LAST row and reads as advice about that console');
});
