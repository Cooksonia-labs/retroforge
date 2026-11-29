/*
 * The multi-target game layout -- one tree per console, one copy of the game.
 *
 * Prompt 46 lets a creator pick several consoles, and a template's build file
 * hard-REFUSES a foreign one rather than falling back: templates/top-down's
 * Makefile is `$(error RETROFORGE_TARGET must be wii or gc, got ...)`. One
 * directory cannot hold two of those, so a multi-target game is several
 * directories -- and the question that matters is what is NOT duplicated
 * between them.
 *
 *   games/<slug>/            the PRIMARY tree, where a single-target game has
 *                            always been. Its source/ holds the gameplay.
 *   games/<slug>/<tree>/     one per further tree, staging from ../source
 *
 * WHY PER TREE AND NOT PER TARGET: wii and gc share templates/top-down
 * entirely -- one Makefile, one config.h behind `#ifdef GEKKO`, one main.c --
 * so a directory each would have given them two copies of every file the agent
 * edits, and an agent that reskinned the HUD in one would have shipped a
 * GameCube build that looked different from the Wii build of the same game.
 *
 * WHAT THESE TESTS ARE FOR, given that a build either works or does not: the
 * failures here all produce a game that builds, packages and ships, and is
 * wrong in a way nothing downstream can see.
 *
 *   - a second copy of stages.c, which drifts into one console playing a
 *     different game from the other
 *   - a tree whose rename was skipped, shipping the template's title on one
 *     console and the game's on the rest -- forge/run.js calls exactly this
 *     "the dangerous success"
 *   - a console that cannot be scaffolded AT ALL, which is what six of the
 *     nine actually were until this file was written: applyRename's `else`
 *     branch assumed the PlayStation and read an iso.xml the GBA, PSP, Mega
 *     Drive, N64, DS and Dreamcast trees do not have. Their TEMPLATES build,
 *     because smoke.sh builds templates; nothing had ever forged one.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { basename, join } from 'node:path';

import { prepareFromTemplate } from '../../forge/prepare.js';
import {
    TARGETS, TEMPLATE_ROOTS_ALL, gameTreeDir, gameTrees, templateRootFor,
} from '../../forge/game-json.js';
import { sharedLayerFor } from '../../forge/scaffold.js';

const REPO = fileURLToPath(new URL('../../', import.meta.url));

/* The real templates, a throwaway games/. mkdtemp because several sessions run
 * in this checkout at once. */
function fakeRepo() {
    const root = mkdtempSync(join(tmpdir(), 'retroforge-layout-'));
    test.after(() => rmSync(root, { recursive: true, force: true }));
    for (const tree of TEMPLATE_ROOTS_ALL) {
        cpSync(join(REPO, tree), join(root, tree), {
            recursive: true,
            filter: (src) => !basename(src).startsWith('.'),
        });
    }
    cpSync(join(REPO, 'CLAUDE.md'), join(root, 'CLAUDE.md'));
    return root;
}

const deps = (root) => ({
    readFile: (p) => readFileSync(p, 'utf8'),
    gitStatusPaths: () => [],
    now: () => new Date('2026-11-14T08:00:00.000Z'),
});

function forge(root, targets, prompt = 'a game about scrap collecting robots') {
    return prepareFromTemplate({
        prompt,
        repoRoot: root,
        options: { targets, template: 'top-down', force: true },
        deps: deps(root),
        say: () => {},
    });
}

test('gameTrees de-duplicates wii and gc into ONE tree, in TARGETS order', () => {
    /*
     * The de-duplication IS the no-drift guarantee, so it is asserted directly
     * rather than inferred from a directory listing: if these two ever came
     * back as two trees, every file the agent edits would exist twice.
     */
    assert.deepEqual(gameTrees(['wii', 'gc']), [{ dir: 'ppc', targets: ['wii', 'gc'] }]);
    assert.deepEqual(gameTrees(['gc']), [{ dir: 'ppc', targets: ['gc'] }]);

    /* Order comes from TARGETS, not from the caller, so the primary tree -- and
     * therefore the game's root -- cannot depend on how the picker was clicked. */
    assert.deepEqual(gameTrees(['psp', 'gba', 'wii']).map((t) => t.dir), ['ppc', 'gba', 'psp']);
    assert.deepEqual(gameTrees(['wii', 'gba', 'psp']).map((t) => t.dir), ['ppc', 'gba', 'psp']);
});

test('every target maps to a tree directory, and only wii/gc share one', () => {
    const byDir = new Map();
    for (const target of TARGETS) {
        const dir = gameTreeDir(target);
        assert.match(dir, /^[a-z0-9]+$/, `${target} -> "${dir}" is not a plain directory name`);
        byDir.set(dir, [...(byDir.get(dir) ?? []), target]);
    }
    /* `ppc` names the TOOLCHAIN, not a console: `wii` would be a lie in a
     * GameCube-only game and `wii-gc` a lie in both single-console cases. */
    assert.deepEqual(byDir.get('ppc'), ['wii', 'gc']);
    for (const [dir, members] of byDir) {
        if (dir === 'ppc') {
            continue;
        }
        assert.equal(members.length, 1,
            `${dir} serves ${members.join(', ')} -- only the devkitPPC tree is shared`);
    }
    assert.equal(byDir.size, TEMPLATE_ROOTS_ALL.length,
        'a tree directory went missing, or two trees collapsed into one name');
});

test('EVERY console can be scaffolded on its own', () => {
    /*
     * The regression this file was written for. Six of the nine could not be:
     * applyRename fell through to the PlayStation's branch and opened an
     * iso.xml that is not in those trees, so `forge --target gba` died in
     * prepare with ENOENT. Keyed off TARGETS so a tenth console is covered the
     * day it is added.
     */
    const root = fakeRepo();
    for (const target of TARGETS) {
        const prepared = forge(root, [target], `probe ${target}`);
        assert.deepEqual(prepared.targets, [target]);
        assert.equal(prepared.target, target, 'the primary target is targets[0]');
        const dir = join(root, 'games', prepared.slug);
        assert.ok(existsSync(dir), `${target} produced no game directory`);
    }
});

test('a single-target game is laid out exactly as it was before Prompt 46', () => {
    /*
     * The compatibility claim this whole design rests on, asserted rather than
     * assumed: the primary tree IS the game directory, so nothing the agent is
     * told and no doc that says `source/config.h` had to change. If this fails,
     * every one of those is suddenly wrong.
     */
    const root = fakeRepo();
    const prepared = forge(root, ['wii'], 'a single console game');
    const dir = join(root, 'games', prepared.slug);

    for (const rel of ['Makefile', 'meta.xml', 'source/config.h', 'source/main.c',
        'source/arena.c', 'source/stages.c', 'source/theme.h']) {
        assert.ok(existsSync(join(dir, rel)), `${rel} is not at the game root`);
    }
    /* And no tree subdirectory at all: one console needs no second tree, and an
     * empty one would be a claim that something was fanned out. */
    const subdirs = readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && e.name !== 'source' && e.name !== 'data');
    assert.deepEqual(subdirs.map((e) => e.name), [],
        'a single-target game grew a tree subdirectory');
});

test('a multi-target game holds exactly ONE copy of the gameplay', () => {
    const root = fakeRepo();
    const prepared = forge(root, ['wii', 'gba', 'psp']);
    const dir = join(root, 'games', prepared.slug);
    const shared = sharedLayerFor('top-down');
    assert.ok(shared.length > 0, 'top-down has no shared layer, so this proves nothing');

    /* The one copy, at the game root, where the primary tree compiles it. */
    for (const name of shared) {
        assert.ok(existsSync(join(dir, 'source', name)),
            `${name} is missing from the game root's source/`);
    }

    /* And NOWHERE else. This is the assertion that stops the drift: a second
     * copy compiles perfectly and ships one console a different game. */
    for (const tree of ['gba', 'psp']) {
        for (const name of shared) {
            assert.equal(existsSync(join(dir, tree, 'source', name)), false,
                `${tree}/source/${name} is a SECOND copy of a file the agent edits`);
        }
        /* The console layer, which genuinely is per-console, must still be there
         * -- otherwise "no duplicates" would be satisfied by an empty tree. */
        assert.ok(existsSync(join(dir, tree, 'source', 'config.h')),
            `${tree} has no config.h, so the tree was not copied at all`);
    }
});

test('the TITLE is one string, and every tree is renamed', () => {
    /*
     * "The dangerous success", asserted at the source level: before Prompt 46
     * a wii+gba game's GBA build read the template's theme.h, so it shipped
     * SCRAP RUNNER while the Wii shipped the game's own title -- and it
     * compiled, packaged, and looked fine.
     */
    const root = fakeRepo();
    const prepared = forge(root, ['wii', 'gba', 'psp']);
    const dir = join(root, 'games', prepared.slug);

    const theme = readFileSync(join(dir, 'source', 'theme.h'), 'utf8');
    const title = theme.match(/^#define\s+GAME_TITLE\s+"([^"]*)"/m);
    assert.ok(title, 'the game root has no GAME_TITLE');
    assert.equal(title[1], prepared.title);

    const template = readFileSync(
        join(root, 'templates', 'top-down', 'source', 'theme.h'), 'utf8');
    const templateTitle = template.match(/^#define\s+GAME_TITLE\s+"([^"]*)"/m)[1];
    assert.notEqual(title[1], templateTitle,
        'the game kept the template\'s title, so this test cannot tell them apart');

    /* Each extra tree's Makefile TARGET is renamed too -- that is what keeps
     * build.sh off its lone-artifact fallback path. */
    for (const tree of ['gba', 'psp']) {
        const makefile = readFileSync(join(dir, tree, 'Makefile'), 'utf8');
        assert.match(makefile, new RegExp(`^TARGET\\s*:=\\s*${prepared.slug}$`, 'm'),
            `${tree}/Makefile TARGET was not renamed`);
    }
});

test('only the devkitPPC tree HOLDS the gameplay, and it is always primary', () => {
    /*
     * THE INVARIANT THAT MAKES THE EXTRA TREES' DENY LIST BELT-AND-BRACES, and
     * it is asserted here because a mutation proved the deny list cannot
     * currently fail: removing `denyNames` from the extra-tree copy changes
     * nothing, since no other tree HAS arena.c to copy -- they all stage it.
     *
     * So the real protection is this pair of facts, and they are what would
     * break first:
     *
     *   1. templates/ is the only tree holding the gameplay files, because it
     *      is simultaneously the canonical copy and the devkitPPC layer.
     *   2. templates/ is always a game's PRIMARY tree, because gameTrees()
     *      orders by TARGETS and `wii` is first in it.
     *
     * Reorder TARGETS so a handheld comes first and `ppc` becomes an EXTRA
     * tree -- then the deny list stops being decoration and starts being the
     * only thing preventing two copies of stages.c. This test fails at that
     * moment and says so, which is the point of writing it instead of deleting
     * a guard that happens not to be reachable today.
     */
    const shared = sharedLayerFor('top-down');
    for (const tree of TEMPLATE_ROOTS_ALL) {
        const dir = join(REPO, tree, 'top-down', 'source');
        const present = shared.filter((name) => existsSync(join(dir, name)));
        if (tree === 'templates') {
            assert.deepEqual(present.sort(), [...shared].sort(),
                'the devkitPPC tree is the canonical home and must hold them all');
            continue;
        }
        assert.deepEqual(present, [],
            `${tree}/top-down/source holds ${present.join(', ')} -- those are staged, `
            + 'not owned, so a copy here is a second copy');
    }

    assert.equal(gameTrees([...TARGETS])[0].dir, 'ppc',
        'the devkitPPC tree is no longer a game\'s primary tree, so the gameplay '
        + 'files would be copied into an EXTRA tree -- the deny list in '
        + 'scaffoldTargets is now load-bearing rather than defensive, and '
        + 'templates/top-down/Makefile needs the deeper COMMON candidate it '
        + 'currently keeps only as insurance');
});

test('the shared layer matches what the trees actually STAGE', () => {
    /*
     * Two independent sources agreeing. sharedLayerFor() is a list in JS; each
     * tree's Makefile has its own STAGE_TD. A file staged by the Makefiles but
     * missing from the JS list would be copied into every tree AND staged --
     * two copies, silently -- so they are compared rather than trusted.
     */
    const shared = sharedLayerFor('top-down');
    const basenames = shared
        .filter((name) => name.endsWith('.c'))
        .map((name) => name.replace(/\.c$/, ''))
        .sort();

    let checked = 0;
    for (const tree of TEMPLATE_ROOTS_ALL) {
        if (tree === 'templates') {
            continue;  /* the canonical home; it stages nothing */
        }
        const makefile = join(REPO, tree, 'top-down', 'Makefile');
        const cmake = join(REPO, tree, 'top-down', 'CMakeLists.txt');
        let declared = null;
        if (existsSync(makefile)) {
            const text = readFileSync(makefile, 'utf8');
            const m = text.match(/^STAGE_(?:TD|BASE)\s*:?=([^\n]*)$/m);
            declared = m ? m[1].trim().split(/\s+/).filter(Boolean) : null;
        } else if (existsSync(cmake)) {
            const m = readFileSync(cmake, 'utf8')
                .match(/^\s*set\s*\(\s*RF_SHARED_BASENAMES\b([^)]*)\)/m);
            declared = m ? m[1].trim().split(/\s+/).filter(Boolean) : null;
        }
        assert.ok(declared, `${tree}/top-down declares no staged-basename list`);
        assert.deepEqual([...declared].sort(), basenames,
            `${tree} stages [${declared.join(' ')}] but the shared layer is `
            + `[${basenames.join(' ')}] -- a file in one and not the other is `
            + 'either two copies or a missing one');
        checked += 1;
    }
    assert.equal(checked, TEMPLATE_ROOTS_ALL.length - 1,
        `only ${checked} trees compared, which is fewer than ship`);
});

test('a template that lives in ONE tree gets no shared layer', () => {
    /*
     * The reverse control, and it caught a real bug. The first draft treated
     * top-down's file list as "the" shared layer, so forging `platformer` --
     * whose gameplay is levels.c, physics.c and boss.c, with no theme.h at all
     * -- failed outright. A template in one tree has nothing to share FROM.
     */
    for (const name of ['platformer', 'pointer-shooter']) {
        assert.deepEqual(sharedLayerFor(name), [],
            `${name} was given a shared layer it has no second tree for`);
        const trees = TEMPLATE_ROOTS_ALL
            .filter((tree) => existsSync(join(REPO, tree, name)));
        assert.deepEqual(trees, ['templates'],
            `${name} now lives in ${trees.join(', ')} -- it needs a shared layer entry`);
    }

    /* And the positive half: top-down IS in several trees and does have one. */
    const topDownTrees = TEMPLATE_ROOTS_ALL
        .filter((tree) => existsSync(join(REPO, tree, 'top-down')));
    assert.ok(topDownTrees.length > 1, 'top-down is in one tree, so the split is moot');
    assert.ok(sharedLayerFor('top-down').length > 0);
});

test('a remix inherits every console, and an override is validated', () => {
    /* Requirement 4. The parent's whole list, not just its primary. */
    const root = fakeRepo();
    const parent = forge(root, ['wii', 'gba', 'psp'], 'the parent game');
    assert.deepEqual(parent.targets, ['wii', 'gba', 'psp']);

    /* prepareFromParent needs the parent's record on disk, which run.js writes;
     * the inheritance itself is targetsOf(record), covered in game-json's
     * tests. What is asserted here is that a bad override is refused BY NAME
     * rather than becoming a directory. */
    assert.throws(
        () => forge(root, ['wii', 'nintendo-64'], 'a typo for a console'),
        /nintendo-64/,
        'an unknown console was accepted into the layout',
    );
    assert.throws(
        () => forge(root, [], 'no consoles at all'),
        /at least one|empty/i,
        'a game for no consoles was accepted',
    );
});

test('templateRootFor and gameTreeDir agree about every target', () => {
    /* The two derive from one map; this is the silent-zero floor plus a check
     * that neither grew a target the other does not know. */
    assert.ok(TARGETS.length >= 9, `only ${TARGETS.length} targets`);
    for (const target of TARGETS) {
        const root = templateRootFor(target);
        assert.ok(TEMPLATE_ROOTS_ALL.includes(root), `${target} -> unknown tree ${root}`);
        assert.ok(existsSync(join(REPO, root, 'top-down')),
            `${target}'s tree ${root} has no top-down template`);
        assert.ok(gameTreeDir(target), `${target} has no tree directory`);
    }
});
