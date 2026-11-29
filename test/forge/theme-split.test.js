/*
 * theme.h -- the one copy of the constants every console shares.
 *
 * Prompt 46 moved 56 constants out of eight config.h files into
 * templates/top-down/source/theme.h, because a game is for the consoles its
 * creator picked and the agent's reskin -- a title and a palette -- has to
 * reach every one of them. Before the split a wii+gba game could have shipped
 * the real game for the Wii and the untouched template for the GBA.
 *
 * WHAT A COMPILER ALREADY PROVES, so that this file does not repeat it: that
 * each tree's build resolves theme.h and that the resulting numbers are the
 * console's own. Every tree's source/config_check.c static-asserts its own
 * values through the shared headers, and the root Makefile's seven staged
 * groups compile the whole inherited suite against each config.h on the host.
 *
 * WHAT NO COMPILER CAN SEE, which is why this file exists:
 *
 *   - A SECOND theme.h, in a tree's own source/. It would compile perfectly
 *     and win silently, because C searches the including file's own directory
 *     before any -I -- so that console would quietly keep its own title and
 *     palette while every other one followed the shared file. Measured on the
 *     Mega Drive, where the `source/*.h` glob stages such a file OVER the
 *     shared one; that tree's Makefile now refuses it, and this test is the
 *     same rule for the seven trees whose Makefiles cannot see it at all.
 *
 *   - A portable constant left behind in a config.h. An identical
 *     redefinition is legal C and silent, so eight copies of COL_PLAYER would
 *     compile exactly as well as one -- and drift apart the first time
 *     somebody edited the file in front of them.
 *
 *   - A NEW TREE that forgets to stage it. The ninth console's config.h would
 *     include a file its build never copies, which does fail loudly -- but it
 *     fails in a container an hour into a CI run, not here.
 *
 *   - THE CATALOG ROW, which is the one with teeth. forge/catalog.js hands
 *     templates/README.md's rows to EVERY forge agent verbatim through
 *     catalogColumnMarkdown, so the row that says where a reskin goes is an
 *     instruction, not documentation. Pointing it at config.h after the move
 *     would tell every agent to edit the wrong file, and nothing would fail:
 *     the game would compile, package and ship with the template's title.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

import { TEMPLATE_ROOTS_ALL, templateRootFor, TARGETS } from '../../forge/game-json.js';
import { parseCatalog, templateByName } from '../../forge/catalog.js';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SHARED = 'templates/top-down/source';
const THEME = join(REPO_ROOT, SHARED, 'theme.h');

const read = (p) => readFileSync(p, 'utf8');
const defines = (text) =>
    [...text.matchAll(/^#define\s+([A-Z][A-Z0-9_]*)/gm)].map((m) => m[1]);

/** The portable names, read from theme.h itself rather than written out here. */
const portable = () => defines(read(THEME)).filter((n) => n !== 'TOP_DOWN_THEME_H');

/**
 * Every tree that carries a top-down config.h, keyed off TEMPLATE_ROOTS_ALL so
 * a tenth console cannot be added to the product and missed here.
 */
const trees = () => TEMPLATE_ROOTS_ALL
    .map((root) => ({ root, config: join(REPO_ROOT, root, 'top-down', 'source', 'config.h') }))
    .filter((t) => existsSync(t.config));

test('theme.h exists and is the portable half, not a second config.h', () => {
    assert.ok(existsSync(THEME), `${SHARED}/theme.h is missing`);
    const text = read(THEME);

    /* The cycle. config.h includes theme.h; the reverse would be found by
     * every compiler in a different and confusing way. */
    assert.doesNotMatch(text, /#\s*include\s+"config\.h"/,
        'theme.h includes config.h -- the dependency runs one way');

    /* No console dependency at all, which is what lets `make test` check the
     * arena, the stage curve and the input maths on a laptop. A <> include
     * here would also break the GBA and Mega Drive builds, whose SDKs this
     * file is compiled ahead of. */
    assert.doesNotMatch(text, /^#\s*include\s*</m,
        'theme.h has a system/SDK include -- it must stay console-free');

    assert.ok(portable().length >= 40,
        `theme.h defines only ${portable().length} constants; the split moved 56, `
        + 'so a number this low means the file has been gutted and every tree '
        + 'is quietly back to its own copies');
});

test('no tree carries a SECOND theme.h, which would win silently', () => {
    /*
     * The failure this catches has no other symptom. A quoted #include
     * resolves against the including file's own directory first, so a
     * theme.h beside a tree's config.h beats the staged shared one -- that
     * console keeps its own title and palette and still builds, packages and
     * passes every gate in the repo.
     */
    let checked = 0;
    for (const root of TEMPLATE_ROOTS_ALL) {
        const dir = join(REPO_ROOT, root, 'top-down', 'source');
        if (!existsSync(dir)) {
            continue;
        }
        checked += 1;
        const own = readdirSync(dir).filter((f) => f === 'theme.h');
        if (root === 'templates') {
            assert.deepEqual(own, ['theme.h'],
                'templates/top-down/source IS where the shared theme.h lives');
            continue;
        }
        assert.deepEqual(own, [],
            `${root}/top-down/source/theme.h exists. It would shadow the shared `
            + 'one for this console only, silently -- the own-directory include '
            + 'rule searches it before any -I. Delete it and let the staging win.');
    }
    assert.ok(checked >= 8, `only looked at ${checked} trees, which is fewer than ship`);
});

test('every top-down config.h includes theme.h and redefines none of it', () => {
    const names = new Set(portable());
    const seen = [];

    for (const { root, config } of trees()) {
        const text = read(config);
        seen.push(root);

        assert.match(text, /^#\s*include\s+"theme\.h"/m,
            `${root}/top-down/source/config.h does not include theme.h, so the `
            + 'shared sources compiled against it cannot see the title, the '
            + 'scores or any colour');

        const clash = defines(text).filter((n) => names.has(n));
        assert.deepEqual(clash, [],
            `${root}/top-down/source/config.h redefines ${clash.join(', ')}. An `
            + 'identical redefinition is legal C and silent, so this compiles '
            + 'and then drifts the first time one copy is edited.');
    }

    assert.ok(seen.length >= 8,
        `only ${seen.length} trees checked (${seen.join(', ')}) -- a parse that found `
        + 'no config.h files passes every assertion above');
});

/**
 * The header-only staging list a build file declares, as a list of names.
 *
 * PARSED RATHER THAN GREPPED, and that is not fastidiousness. The first
 * version of this asserted a regex over the whole file, and
 * `RF_SHARED_HEADER_ONLY[^)]*theme` matched the PROSE in CMakeLists.txt's own
 * comment -- "when RF_SHARED_HEADER_ONLY was added for theme.h" -- because
 * `[^)]*` crosses newlines. Emptying the real list did not fail the test. A
 * check satisfied by a comment about the thing it checks is worth nothing.
 */
function stagedHeaderNames(text) {
    const make = text.match(/^\s*STAGE_HDR(?:_ONLY)?\s*:?=([^\n]*)$/m);
    if (make) {
        return make[1].trim().split(/\s+/).filter(Boolean);
    }
    const cmake = text.match(/^\s*set\s*\(\s*RF_SHARED_HEADER_ONLY\b([^)]*)\)/m);
    if (cmake) {
        return cmake[1].trim().split(/\s+/).filter(Boolean);
    }
    return null;
}

test('every tree that includes theme.h also STAGES it', () => {
    /*
     * The tenth-console check. Six trees name it in a header-only staging list
     * in their Makefile; the PS1 names it in RF_SHARED_HEADER_ONLY in
     * CMakeLists.txt; templates/ needs no staging at all because theme.h is
     * its own sibling. A tree that includes it and does not stage it DOES
     * fail -- but in a container, minutes in, rather than here.
     */
    let staged = 0;
    for (const { root } of trees()) {
        if (root === 'templates') {
            continue;
        }
        const dir = join(REPO_ROOT, root, 'top-down');
        const buildFiles = ['Makefile', 'CMakeLists.txt']
            .map((f) => join(dir, f))
            .filter((f) => existsSync(f));
        assert.ok(buildFiles.length > 0, `${root}/top-down has no Makefile or CMakeLists.txt`);

        const names = stagedHeaderNames(buildFiles.map(read).join('\n'));
        assert.ok(names,
            `${root}/top-down's build file declares no header-only staging list. `
            + 'Expected STAGE_HDR / STAGE_HDR_ONLY in a Makefile or '
            + 'RF_SHARED_HEADER_ONLY in CMakeLists.txt.');
        assert.ok(names.includes('theme'),
            `${root}/top-down stages headers [${names.join(', ')}] -- theme is not `
            + 'among them, so its config.h includes a file the build never copies.');
        staged += 1;
    }
    assert.equal(staged, TEMPLATE_ROOTS_ALL.length - 1,
        `${staged} trees stage theme.h; expected one per non-Wii tree`);
});

test('the CATALOG ROW sends a reskin to theme.h, because the agent reads it', () => {
    /*
     * This is the assertion with teeth. catalogColumnMarkdown puts these rows
     * in every forge agent's prompt verbatim, so "Reskin: colours & title"
     * naming config.h would be a standing instruction to edit the wrong file
     * -- and the result compiles, packages and ships under the creator's slug
     * with the template's own title. forge/run.js's unchanged-template guard
     * would not catch it either, because the agent would have changed other
     * files.
     */
    const catalog = parseCatalog(read(join(REPO_ROOT, 'templates', 'README.md')));
    const row = templateByName(catalog, 'top-down').rows
        .find((r) => r.label.startsWith('Reskin: colours'));
    assert.ok(row, 'top-down has no "Reskin: colours & title" row');
    assert.match(row.value, /theme\.h/,
        `the row says "${row.value}" -- it must name theme.h, or every agent is `
        + 'told to put the title and palette in a file only one console reads');

    /* And the constants section, which is handed over for RETUNING: two of the
     * five it lists moved, so an agent told to find them in config.h would not. */
    const section = templateByName(catalog, 'top-down').constants;
    assert.ok(section, 'top-down has no measured-ranges section');
    for (const name of ['PICKUP_SPAWN_FRAMES', 'STICK_DEADZONE']) {
        assert.ok(portable().includes(name),
            `${name} is not in theme.h, so this test is pinned to a stale premise`);
    }
    assert.match(section, /theme\.h/,
        'the top-down ranges section names only config.h, but PICKUP_SPAWN_FRAMES '
        + 'and STICK_DEADZONE are in theme.h -- an agent sent to retune them '
        + 'would not find them');
});

test('the other two templates are NOT given a theme.h they do not have', () => {
    /*
     * The reverse control. pointer-shooter and platformer are Wii/GameCube
     * only and keep everything in config.h, so a sweep that "helpfully" added
     * the include to every template would break them -- and a test that only
     * ever asserts presence would not notice.
     */
    let checked = 0;
    for (const name of ['pointer-shooter', 'platformer']) {
        const config = join(REPO_ROOT, 'templates', name, 'source', 'config.h');
        if (!existsSync(config)) {
            continue;
        }
        checked += 1;
        assert.doesNotMatch(read(config), /#\s*include\s+"theme\.h"/,
            `templates/${name}/source/config.h includes theme.h, but top-down's `
            + 'theme.h is top-down\'s -- its GAME_TITLE and stage curve mean '
            + 'nothing here');
        assert.ok(defines(read(config)).includes('GAME_TITLE'),
            `templates/${name} has no GAME_TITLE of its own any more`);
    }
    assert.equal(checked, 2, `checked ${checked} of the two Wii-only templates`);
});

test('every target resolves to a tree that has the split', () => {
    /* Keyed off TARGETS rather than the directory listing, so a console that
     * ships without its config.h being split fails here. */
    for (const target of TARGETS) {
        const config = join(REPO_ROOT, templateRootFor(target), 'top-down', 'source', 'config.h');
        assert.ok(existsSync(config), `${target} resolves to a tree with no top-down config.h`);
        assert.match(read(config), /^#\s*include\s+"theme\.h"/m,
            `${target}'s tree (${templateRootFor(target)}) does not include theme.h`);
    }
    assert.ok(TARGETS.length >= 9, `only ${TARGETS.length} targets, so this proves little`);
});
