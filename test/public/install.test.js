/*
 * install.test.js -- the per-console install copy.
 *
 * THIS FILE EXISTS BECAUSE NOTHING ELSE CAN CATCH A LYING SENTENCE. A wrong
 * install note compiles, lints, typechecks and passes every other test in the
 * repo; it fails only when somebody follows it and their console does not do
 * what the page said. So the assertions here are about the CONTENT of the
 * copy, not just its shape.
 *
 * The sharpest of them is the one that forbids "Homebrew Channel" in the
 * GameCube note. That console has no Homebrew Channel -- it is a Wii thing --
 * and the single most likely way this file goes wrong in future is somebody
 * copying the Wii note as a starting point and editing only half of it.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

import {
    DEFAULT_TARGET, TARGETS, consoleLabel, installNote, normaliseTarget, templateSupports,
} from '../../public/install.js';
import { TARGET_DEFAULT, TARGETS as FORGE_TARGETS } from '../../forge/game-json.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

test('the browser copy of the target list matches forge/game-json.js', () => {
    /*
     * public/ cannot import from forge/, so the list is in two files. That is
     * the same bargain forge/game-json.js already strikes with
     * server/visibility.js, and it is only safe with this assertion: a third
     * console added to one list and not the other would give the picker an
     * option with no install note, or an install note nothing can select.
     */
    assert.deepEqual(TARGETS, FORGE_TARGETS);
    assert.equal(DEFAULT_TARGET, TARGET_DEFAULT);
});

test('every target has complete copy', () => {
    /* No empty strings: each of these goes straight into textContent, and a
     * blank install note is a download with no instructions. */
    for (const target of TARGETS) {
        const note = installNote(target);
        for (const field of [
            'label', 'note', 'button', 'needs', 'pickerLabel', 'medium', 'cardLayout',
        ]) {
            assert.equal(typeof note[field], 'string', `${target}.${field}`);
            assert.ok(note[field].trim().length > 0, `${target}.${field} is empty`);
        }
        /* A boolean, not a string -- `toCard: 'false'` would be truthy and
         * would offer a card install for a disc. */
        assert.equal(typeof note.toCard, 'boolean', `${target}.toCard`);
    }
});

/*
 * THE COPY IS CHECKED AGAINST THE PACKAGER, because nothing else would.
 *
 * `cardLayout` tells the player where the files will land, and the install
 * writes wherever the PACKAGE says -- its first path component already is the
 * on-card layout, because package-sd.sh zips from inside its staging
 * directory. So the sentence and the behaviour have two separate sources and
 * no gate between them: typecheck, lint and every test here would stay green
 * while the screen named a folder the archive does not contain.
 *
 * This reads the roots back out of package-sd.sh and holds the copy to them.
 */
function packagerRoots() {
    const src = readFileSync(
        fileURLToPath(new URL('../../scripts/package-sd.sh', import.meta.url)), 'utf8');
    const arms = [...src.matchAll(/\[\[ "\$target" == ([a-z0-9]+) \]\]/g)]
        .map((m) => ({ target: m[1], at: m.index }));
    const roots = [...src.matchAll(/^\s*zip_root="?([^"\n]+)"?\s*$/gm)]
        .map((m) => ({ value: m[1], at: m.index }));
    const rootAfter = (pos) => roots.find((r) => r.at > pos)?.value ?? null;

    /* The `else` arm is the default for every target with no arm of its own --
     * `gc` is one, which is why this cannot just read the explicit branches. */
    const fallback = rootAfter(src.lastIndexOf('\nelse\n'));
    const explicit = Object.fromEntries(arms.map((a) => [a.target, rootAfter(a.at)]));

    return Object.fromEntries(TARGETS.map((target) => {
        const raw = explicit[target] ?? fallback;
        return [target, raw === '$game_name' ? '<game>' : raw];
    }));
}

test('the on-card layout copy matches what package-sd.sh actually writes', () => {
    const roots = packagerRoots();

    /* The parse itself has to be sound, or this test passes by finding
     * nothing. These three are the ones that differ, read from the
     * packager's own usage text. */
    assert.equal(roots.wii, 'apps');
    assert.equal(roots.psp, 'PSP');
    assert.equal(roots.gc, '<game>');
    assert.equal(Object.keys(roots).length, TARGETS.length);
    for (const target of TARGETS) {
        assert.ok(roots[target], `no zip_root was parsed for ${target}`);
    }

    for (const target of TARGETS) {
        const note = installNote(target);
        if (!note.toCard) {
            continue;
        }
        assert.ok(note.cardLayout.startsWith(roots[target]),
            `${target} says "${note.cardLayout}" but the package root is `
            + `"${roots[target]}"`);
    }
});

test('the two disc targets offer no card install, and say why', () => {
    /*
     * Absent rather than present-and-refusing. A PlayStation has no card slot
     * and a Dreamcast boots from the CD, so "install to card" is the wrong
     * question there -- and the copy has to explain that, because the button
     * simply not being there is otherwise indistinguishable from a bug.
     */
    const discTargets = TARGETS.filter((t) => !installNote(t).toCard);
    assert.deepEqual(discTargets, ['ps1', 'dreamcast']);

    for (const target of discTargets) {
        const note = installNote(target);
        assert.equal(note.medium, 'disc');
        assert.match(note.cardLayout, /not files for a card/);
    }
    /* And the control: every other console does offer it, with a real
     * medium. A list that had quietly become all-false would pass the loop
     * above and ship a product with no install button anywhere. */
    for (const target of TARGETS.filter((t) => installNote(t).toCard)) {
        assert.notEqual(installNote(target).medium, 'disc', target);
        assert.doesNotMatch(installNote(target).cardLayout, /not files for a card/, target);
    }
    assert.equal(TARGETS.length - discTargets.length, 7);
});

test('the GameCube note never mentions the Homebrew Channel', () => {
    /*
     * The assertion this file is for. The Homebrew Channel is a Wii
     * application; a GameCube has no such thing and no SD slot either, so
     * telling its owner to open it names something that does not exist on
     * their console.
     */
    const gc = installNote('gc');
    for (const field of ['note', 'needs', 'button']) {
        assert.doesNotMatch(gc[field], /homebrew channel/i,
            `gc.${field} promises a Wii application on a GameCube`);
        assert.doesNotMatch(gc[field], /\bWii\b/,
            `gc.${field} mentions the wrong console`);
    }
});

test('the GameCube note names the two things somebody has to go and find', () => {
    /*
     * Positive control for the test above: forbidding the wrong words would be
     * satisfied by copy that says nothing at all. A GameCube cannot load this
     * without an adapter and a loader, and the player has no way to guess
     * either name.
     */
    const gc = installNote('gc');
    assert.match(gc.note, /SD Gecko/, 'the adapter the card goes into');
    assert.match(gc.note, /Swiss/, 'the loader that reads the .dol');
});

test('the Wii note still says what it always said', () => {
    /* The GameCube arriving must not quietly reword the console that works. */
    const wii = installNote('wii');
    assert.equal(wii.note, 'Unzip onto an SD card and open the Homebrew Channel.');
    assert.match(wii.needs, /softmod/);
});

test('no two consoles share a sentence', () => {
    /*
     * A real failure mode rather than a style rule: if two notes were equal,
     * every assertion above about a console's wording would still pass as long
     * as the shared sentence happened to avoid the forbidden words, and the
     * page would be giving one console's instructions for another.
     *
     * EVERY PAIR, derived from TARGETS, where this used to name wii and gc.
     * A hard-coded pair stops testing the moment a third console arrives --
     * and three did. The copy for a new target is most likely to be wrong by
     * being a copy, so the check has to grow with the list.
     */
    for (let i = 0; i < TARGETS.length; i++) {
        for (let j = i + 1; j < TARGETS.length; j++) {
            const [a, b] = [TARGETS[i], TARGETS[j]];
            for (const field of ['note', 'needs', 'label', 'pickerLabel']) {
                assert.notEqual(installNote(a)[field], installNote(b)[field],
                    `${a} and ${b} share a ${field}`);
            }
        }
    }
});

test('the handhelds say what they actually need, and the others do not', () => {
    /*
     * The same shape as the GameCube and PlayStation assertions above: each
     * console's one hardware condition has to be IN its own copy and OUT of
     * everybody else's.
     *
     * A GBA cannot be softmodded, so a flashcart is not a convenience -- it is
     * the only route onto the console, and the note has to say so. A PSP needs
     * custom firmware, which is the one thing standing between "drag the
     * folder on" and a game that silently never appears.
     *
     * THE FLASHCART CONDITION IS SHARED WITH THE MEGA DRIVE, THE NINTENDO 64
     * AND THE NINTENDO DS as of Prompt 40, and that is the one reverse guard
     * below that had to be widened rather than left alone. A cartridge console
     * has the same dead end as a GBA: no writable storage, no loader, no
     * softmod. Widening it is a deliberate edit, once per console; the guard
     * still refuses the four that genuinely do not need one.
     *
     * MATCHED AS /flashcar[dt]/, WHICH IS NOT PEDANTRY. A DS loader is called
     * a flashCARD and the other three take a flashCART, and the first version
     * of this guard matched only "flashcart" -- so the DS's note passed the
     * reverse assertion by ACCIDENT, on a spelling difference, while saying
     * exactly the thing the guard exists to find. A near miss that passes is
     * worse than one that fails.
     */
    const gba = installNote('gba');
    assert.match(gba.note, /flashcart/i, 'the GBA note does not mention a flashcart');
    assert.doesNotMatch(gba.button, /SD/i, 'a .gba ROM is not an SD package');

    const psp = installNote('psp');
    assert.match(psp.note, /custom firmware/i,
        'the PSP note does not say custom firmware is required');
    assert.match(psp.note, /PSP\/GAME/,
        'the PSP note does not say where on the stick the folder goes');

    const genesis = installNote('genesis');
    assert.match(genesis.note, /flashcart/i,
        'the Mega Drive note does not mention a flashcart');
    assert.doesNotMatch(genesis.button, /SD/i, 'a .gen ROM is not an SD package');

    /*
     * And the good news, which is this console's alone and the reason its note
     * is longer than the others'. Every other non-Wii entry ends on a
     * limitation; a Mega Drive with a flashcart just runs. A note that stopped
     * at "needs a flashcart" would read as the same dead end as the GBA's and
     * would be underselling the one target where real hardware is easy.
     */
    assert.match(genesis.note, /full speed|nothing to install/i,
        'the Mega Drive note does not say that it then simply runs');

    const n64 = installNote('n64');
    assert.match(n64.note, /flashcar[dt]/i,
        'the Nintendo 64 note does not mention a flashcart');
    assert.doesNotMatch(n64.button, /SD/i, 'a .z64 ROM is not an SD package');
    assert.match(n64.note, /full speed|nothing to install/i,
        'the Nintendo 64 note does not say that it then simply runs');

    const nds = installNote('nds');
    assert.match(nds.note, /flashcar[dt]/i,
        'the Nintendo DS note does not mention a flashcard');
    assert.doesNotMatch(nds.button, /SD/i, 'a .nds ROM is not an SD package');
    /*
     * And the thing that is TRUE OF THIS CONSOLE AND NO OTHER: its real
     * hardware is the easy case. Every other cartridge target's note ends on
     * a dead end; a DS flashcard is cheaper than the console and needs no
     * softmod, so a note that merely said "needs a flashcard" would read as
     * the same bad news and would be underselling the one target where
     * playing on hardware is genuinely easy.
     */
    assert.match(nds.note, /cheapest|simply runs|no softmod/i,
        'the Nintendo DS note does not say that its hardware is the easy case');

    /*
     * And the Dreamcast, which is the ONE console whose hardware story has no
     * "but" at all -- a stock machine boots a burned CD-R. So it must NOT say
     * flashcart (it needs none) and must not be in the cartridge list below,
     * and it must say what it does need instead.
     */
    const dreamcast = installNote('dreamcast');
    assert.match(dreamcast.note, /CD-R/,
        'the Dreamcast note does not mention the burned disc it actually needs');
    assert.match(dreamcast.note, /no modchip|no softmod|stock/i,
        'the Dreamcast note does not say a STOCK console boots it, which is '
        + 'the only reason this target is interesting');
    assert.match(dreamcast.needs, /CD-R|burner/i,
        'needs does not name the blank disc and the burner');

    /* And the reverse guard: nobody else inherited those conditions. */
    const cartridges = ['gba', 'genesis', 'n64', 'nds'];
    for (const other of TARGETS.filter((t) => !cartridges.includes(t))) {
        assert.doesNotMatch(installNote(other).note, /flashcar[dt]/i, other);
    }
    for (const other of TARGETS.filter((t) => t !== 'psp')) {
        assert.doesNotMatch(installNote(other).note, /custom firmware/i, other);
    }
});

test('anything that is not a target reads as the default', () => {
    /*
     * installNote feeds textContent, so returning undefined would put the
     * literal word "undefined" on the page -- or throw inside a render and
     * leave the card half-built. A targetless record is a Wii game, so that
     * is what an unknown value reads as.
     */
    for (const bad of [null, undefined, '', 'gamecube', 'GC', 'PS1', 'psx', 7, {}]) {
        assert.equal(normaliseTarget(bad), DEFAULT_TARGET, JSON.stringify(bad));
        assert.equal(installNote(bad), installNote(DEFAULT_TARGET), JSON.stringify(bad));
    }
});

test('the PS1 note is honest about a stock console', () => {
    /*
     * THE ONE PIECE OF COPY IN THIS REPO THAT HAS TO CARRY A WARNING.
     *
     * A Wii or GameCube package runs on hardware the owner already has, once
     * they softmod it or buy an adapter. A PS1 disc image does not: the drive
     * looks for a wobble groove that a CD burner cannot write, so a burned
     * disc does not boot on a stock console at all. Prompt 30 asks for that
     * to be labelled everywhere, and "everywhere" starts here because this
     * module is what the home page, the game page and the download button all
     * read from.
     *
     * Asserted as "says modchip or ODE" and "does not promise a stock
     * console" rather than as an exact sentence, so the wording can be
     * improved without the test becoming a transcription of it.
     */
    const ps1 = installNote('ps1');

    assert.match(ps1.note, /modchip|ODE/i, ps1.note);
    assert.match(ps1.note, /cannot boot|can't boot/i, ps1.note);
    assert.match(ps1.note, /emulator/i, ps1.note);
    assert.match(ps1.needs, /emulator|modded/i, ps1.needs);

    /* And it must NOT call a disc image an SD package -- the artifact is a
     * .bin/.cue, and the other two consoles' button label would be a lie. */
    assert.doesNotMatch(ps1.button, /SD/i, ps1.button);
    assert.match(ps1.button, /disc/i, ps1.button);

    /* The Wii and GameCube notes must not have picked up the warning, which
     * would be the opposite failure: telling a Wii owner their console cannot
     * boot what they just downloaded. */
    for (const other of ['wii', 'gc']) {
        assert.doesNotMatch(installNote(other).note, /modchip|ODE/i, other);
    }
});

test('the Nintendo 64 note names the one emulator that works', () => {
    /*
     * THE SECOND PIECE OF COPY HERE THAT HAS TO CARRY A WARNING, and the first
     * whose warning is about an EMULATOR rather than about hardware.
     *
     * Every other console on the list runs in roughly any emulator, so naming
     * one is a helpful example and nothing more. On this one it is load
     * bearing: scripts/check-n64-boot.sh records, with citations into both
     * source trees, that mupen64plus cannot run a ROM built here at all. It
     * decides when the console's RDRAM holds garbage by recognising
     * Nintendo's boot code, libdragon's open-source replacement writes the
     * same registers in a different order, and the emulator then corrupts
     * memory for the entire run.
     *
     * mupen64plus is the most widely packaged N64 emulator there is. A user
     * who reached for it would see a black screen and conclude the game was
     * broken, so the note has to steer them and has to say why.
     *
     * Asserted as "names ares" and "warns about mupen64plus" rather than as
     * an exact sentence, so the wording can be improved without this test
     * becoming a transcription of it -- the same call the PS1 test above
     * makes.
     */
    const n64 = installNote('n64');
    assert.match(n64.note, /\bares\b/i,
        'the Nintendo 64 note does not name ares, the emulator that runs this');
    assert.match(n64.note, /mupen64plus/i,
        'the Nintendo 64 note does not warn that mupen64plus will not run it');
    assert.match(n64.needs, /\bares\b/i,
        'needs says "an emulator" in the abstract; on this console it has to '
        + 'name the one that works');

    /*
     * And the reverse guard, in the shape the flashcart one above established:
     * no other console's copy may carry an emulator-specific warning, because
     * no other console needs one and an inherited line would be noise.
     */
    for (const other of TARGETS.filter((t) => t !== 'n64')) {
        assert.doesNotMatch(installNote(other).note, /mupen64plus/i, other);
    }

    /*
     * AND THE NINTENDO DS IS THE CONTROL FOR THAT WHOLE TEST, which is worth
     * one assertion rather than being left implicit. It is the other console
     * added in the same prompt, it is also emulated by more than one program,
     * and DeSmuME and melonDS both run homebrew with no copyrighted boot ROM
     * -- so it has nothing to warn about, and its note naming an emulator is
     * an EXAMPLE where the N64's is a requirement. If a future edit copied
     * the N64's warning across out of symmetry, this is what would catch it.
     */
    const nds = installNote('nds');
    assert.match(nds.note, /melonDS|DeSmuME/i,
        'the Nintendo DS note does not name an emulator at all');
    assert.doesNotMatch(nds.note, /will not run|black screen/i,
        'the Nintendo DS note carries an emulator warning it does not need');
});

/* ---------------------------------------------------------------------------
 * THE TEMPLATE x CONSOLE MATRIX (Prompt 46)
 *
 * The picker greys combinations that do not exist, with the reason in the
 * label, BEFORE anything is forged -- requirement 2's "never fails late". The
 * matrix behind that is a fourth copy of a fact, for the same reason TARGETS
 * above is a second: this is browser code and cannot import from forge/ or
 * server/. So the copies are pinned against each other rather than trusted.
 * ------------------------------------------------------------------------ */

test('the matrix agrees with templates/SUPPORT.md, cell for cell', () => {
    /*
     * SUPPORT.md is generated by scripts/gen-support.py from the trees on
     * disk, so it is the authority; this file is what the BROWSER reads. A
     * template that gains or loses a tree must not leave the picker greying
     * something that works, or offering something that does not -- which is a
     * forge that fails twenty minutes in, which is the whole thing requirement
     * 2 exists to prevent.
     */
    const support = join(ROOT, 'templates', 'SUPPORT.md');
    assert.ok(existsSync(support), 'templates/SUPPORT.md is missing');

    const rows = readFileSync(support, 'utf8').split('\n')
        .filter((line) => line.trim().startsWith('|'));
    const cells = (line) => line.split('|').slice(1, -1).map((cell) => cell.trim());
    const header = rows.find((line) => /^\|\s*Template\s*\|/.test(line));
    assert.ok(header, 'SUPPORT.md has no "| Template |" header row');
    const consoles = cells(header).slice(1).map((cell) => cell.replace(/`/g, ''));

    let checked = 0;
    for (const line of rows) {
        if (line === header || /^\|\s*-+/.test(line)) {
            continue;
        }
        const parsed = cells(line);
        const name = parsed[0].replace(/`/g, '');
        if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) {
            continue;
        }
        for (const [index, target] of consoles.entries()) {
            const inMatrix = parsed[index + 1] === 'yes';
            const { ok } = templateSupports(name, target);
            assert.equal(ok, inMatrix,
                `${name} x ${target}: install.js says ${ok ? 'yes' : 'no'} and `
                + `SUPPORT.md says ${inMatrix ? 'yes' : 'no'} -- the picker would `
                + `${ok ? 'offer a combination that cannot build' : 'grey out one that can'}`);
            checked += 1;
        }
    }
    /* The silent-zero floor: a parse that found no rows passes everything. */
    assert.ok(checked >= TARGETS.length * 2,
        `only compared ${checked} cells, which looks exactly like a matrix that `
        + 'agrees with everything');
});

test('a refusal names what is missing AND where it does exist', () => {
    /*
     * The reason is the product here, not the boolean. "Not supported" greys a
     * control and tells somebody nothing; naming the template and the consoles
     * that DO have it is what lets them pick something else instead of
     * wondering whether the site is broken.
     */
    const refused = templateSupports('platformer', 'gba');
    assert.equal(refused.ok, false);
    assert.match(refused.reason, /platformer/, 'the reason does not name the template');
    assert.match(refused.reason, /Wii and GameCube/,
        'the reason does not say where it DOES exist, so there is nothing to do about it');
});

test('"let the forge choose" greys nothing, and an unknown template is the server\'s to refuse', () => {
    /*
     * Two cases that must NOT be greyed, and both would be easy to get wrong
     * by treating the matrix as a closed world.
     *
     * An empty template means the forge matches the prompt against the catalog
     * of the tree it is building for, so whatever it picks exists there --
     * greying anything would refuse combinations that work.
     *
     * An unknown name is a stale page against a newer server. Allowed through
     * so the SERVER refuses it with its own sentence, which is better than
     * this file guessing -- and so a template added server-side is not
     * unreachable until someone remembers to edit the browser's copy.
     */
    for (const target of TARGETS) {
        assert.equal(templateSupports('', target).ok, true, `auto-pick x ${target}`);
        assert.equal(templateSupports('a-template-from-the-future', target).ok, true,
            `unknown template x ${target}`);
    }
});
