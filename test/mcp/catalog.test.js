/*
 * mcp/catalog.js -- the five lists it copies, and the one it must not.
 *
 * THE LOAD-BEARING TESTS ARE THE AGREEMENT ONES, and they are here for the
 * reason test/cli/args.test.js gives: a hand-copied list in this repo has
 * gone stale before. mcp/ may import neither forge/game-json.js nor
 * cli/args.js -- it is a separate npm package and its tarball holds neither
 * -- so TARGETS, VISIBILITY and SCOPES are written out a THIRD time. A test
 * is not published, so it can import all three sides and compare them,
 * which is what turns a copy into a pinned duplicate.
 *
 * Note which direction the risk runs. These lists cannot widen what the
 * server allows: server/create.js, server/queue.js and server/build.js all
 * validate independently, so a stale list here only means a mistake is
 * caught one layer later with the server's own sentence. What it WOULD
 * cost is a tenth console that forge_game refuses locally and the website
 * accepts, which is the kind of bug somebody reports as "the MCP server is
 * broken" rather than "a list is out of date".
 *
 * TEMPLATES IS PINNED AGAINST THE PARSED CATALOG, and the first version of
 * this file got that wrong in a way worth recording. There is no
 * /api/templates route and public/index.html hardcodes its options in
 * markup, so the template DIRECTORIES looked like the nearest thing to a
 * source of truth -- and comparing against them passes with `stealth-3d`
 * in the list, because the directory is right there under templates/.
 *
 * It is a Studio STARTER, not a forge template: forge/catalog.js keeps it
 * out of the catalog deliberately, because pickTemplate() scores catalog
 * prose against a prompt and "a stealth game about my cat" must not land a
 * months-long 3D engine project. So the real source of truth is
 * forge/catalog.js's parseCatalog, and the directory listing is used only
 * for the completeness check that file's own rule states: a directory
 * under templates/ is either a forge template WITH a catalog column, or a
 * declared starter WITHOUT one.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

import {
    DEFAULT_SERVER,
    EVERY_TARGET_TEMPLATE,
    SCOPES,
    SLUG_PATTERN,
    STUDIO_STARTERS,
    TARGETS,
    TARGET_DEFAULT,
    TEMPLATES,
    VISIBILITY,
    VISIBILITY_DEFAULT,
    isFullName,
    isTarget,
    isVisibility,
} from '../../mcp/catalog.js';
import { SCOPES as CLI_SCOPES, TARGETS as CLI_TARGETS, VISIBILITY as CLI_VISIBILITY } from '../../cli/args.js';
import { TARGETS as SERVER_TARGETS, VISIBILITY_LEVELS } from '../../forge/game-json.js';
import { STUDIO_STARTERS as FORGE_STUDIO_STARTERS, parseCatalog } from '../../forge/catalog.js';
import { PAT_SCOPES } from '../../server/pat.js';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** The catalog the forge agent actually picks from. */
const readCatalog = (path) => parseCatalog(readFileSync(path, 'utf8'));

/* ------------------------------------------- the copies agree with both */

test('the console list matches the server, console for console and in order', () => {
    assert.deepEqual(TARGETS, [...SERVER_TARGETS]);
});

test('the console list also matches the CLI, so all three copies agree', () => {
    /*
     * Asserted separately from the server comparison rather than relying on
     * transitivity, because the failure messages say different things: one
     * means "a console was added", the other means "two clients disagree",
     * and those send somebody to different files.
     */
    assert.deepEqual(TARGETS, [...CLI_TARGETS]);
});

test('the visibility list matches the server and the CLI', () => {
    assert.deepEqual(VISIBILITY, [...VISIBILITY_LEVELS]);
    assert.deepEqual(VISIBILITY, [...CLI_VISIBILITY]);
});

test('the scope list matches the server and the CLI', () => {
    assert.deepEqual(SCOPES, [...PAT_SCOPES]);
    assert.deepEqual(SCOPES, [...CLI_SCOPES]);
});

test('the defaults are the ones the server actually applies', () => {
    /* server/create.js defaults an absent target to wii and an absent
     * visibility to private. Spelled out rather than imported: these are
     * what the tool DESCRIPTIONS promise, and a description that disagreed
     * with the server would mislead a model with no way to find out. */
    assert.equal(TARGET_DEFAULT, 'wii');
    assert.ok(isTarget(TARGET_DEFAULT));
    assert.equal(VISIBILITY_DEFAULT, 'private');
    assert.ok(isVisibility(VISIBILITY_DEFAULT));
});

test('the default server is the one `npm start` puts up', () => {
    assert.equal(DEFAULT_SERVER, 'http://127.0.0.1:3000');
});

/* ------------------------------- templates, against the catalog and trees */

test('the forgeable templates are the CATALOG\'s, not the directory listing', () => {
    /*
     * THE SOURCE OF TRUTH IS forge/catalog.js, AND GETTING THAT WRONG IS
     * WHAT THIS TEST CAUGHT. Its first version compared this list against
     * the directories under templates/ -- which passes with `stealth-3d`
     * in it, because the directory is right there.
     *
     * It is a Studio STARTER: a months-long project for `forge studio`,
     * deliberately kept out of the catalog because pickTemplate() scores
     * catalog prose against a prompt and "a stealth game about my cat"
     * must not land one. forge/catalog.js refuses `--template stealth-3d`
     * by name. Offering it through an MCP tool would be worse than through
     * the CLI, because a model has no other way to find out.
     *
     * So the comparison is against the parsed catalog, and the directory
     * listing is used only to check that every directory is accounted for
     * as one thing or the other -- which is forge/catalog.js's own stated
     * rule: "a directory under templates/ is either a forge template WITH
     * a catalog column, or a declared starter WITHOUT one".
     */
    const catalog = readCatalog(join(REPO_ROOT, 'templates', 'README.md'));
    const forgeable = catalog.templates.map((template) => template.name).sort();

    assert.ok(forgeable.length >= 3,
        `the catalog parsed ${forgeable.length} templates -- the scan is broken`);
    assert.deepEqual(TEMPLATES.map((template) => template.name).sort(), forgeable);
});

test('the studio starters match, so an absence is explained rather than silent', () => {
    assert.deepEqual([...STUDIO_STARTERS], [...FORGE_STUDIO_STARTERS]);
    /* And they are NOT offered as templates, which is the whole point. */
    for (const starter of STUDIO_STARTERS) {
        assert.equal(TEMPLATES.some((template) => template.name === starter), false,
            `${starter} is a Studio starter and must not be forgeable`);
    }
});

test('every directory under templates/ is accounted for, one way or the other', () => {
    /*
     * forge/catalog.js's rule, mirrored: an UNDECLARED directory with no
     * catalog column is still a failure. That is what catches a fourth
     * template landing in templates/ and nobody telling this package.
     */
    const onDisk = readdirSync(join(REPO_ROOT, 'templates'))
        .filter((name) => {
            if (name === 'common') {
                /* Shared engine sources, not a game template. */
                return false;
            }
            return statSync(join(REPO_ROOT, 'templates', name)).isDirectory();
        })
        .sort();

    assert.ok(onDisk.length >= 3,
        `only found ${onDisk.length} template directories -- the scan is broken`);

    const known = [...TEMPLATES.map((template) => template.name), ...STUDIO_STARTERS].sort();
    assert.deepEqual(onDisk, known,
        'a directory under templates/ must be either a forge template this '
        + 'offers or a declared starter this names');
});

test('the one template on every console is the one every sibling tree has', () => {
    /*
     * templates-ps1/ and its six siblings each hold exactly one template.
     * If a second ever lands in one of them, `wiiOnly` stops describing
     * reality and list_templates starts lying about what a Dreamcast can
     * run -- so this reads the trees rather than trusting the flag.
     */
    // templates-godot/ is not a console tree: its Godot templates build for the
    // web and desktops, never for a console, so it is not a sibling here.
    const siblings = readdirSync(REPO_ROOT)
        .filter((name) => /^templates-[a-z0-9]+$/.test(name) && name !== 'templates-godot')
        .sort();

    assert.ok(siblings.length >= 5,
        `only found ${siblings.length} sibling template trees -- the scan is broken`);

    for (const tree of siblings) {
        const held = readdirSync(join(REPO_ROOT, tree))
            .filter((name) => statSync(join(REPO_ROOT, tree, name)).isDirectory())
            .sort();
        assert.deepEqual(held, [EVERY_TARGET_TEMPLATE],
            `${tree} holds ${held.join(', ')}, so "${EVERY_TARGET_TEMPLATE} is `
            + 'the only one off the Wii" is no longer true and catalog.js\'s '
            + 'wiiOnly flags are wrong');
    }
});

test('exactly one template is offered on every console, and it is that one', () => {
    const everywhere = TEMPLATES.filter((template) => !template.wiiOnly);
    assert.deepEqual(everywhere.map((template) => template.name), [EVERY_TARGET_TEMPLATE]);
});

test('list_templates AGREES WITH templates/SUPPORT.md, cell for cell', () => {
    /*
     * TWO MATRICES NOW EXIST AND THEY MUST NOT DISAGREE.
     *
     * Prompt 46 generates templates/SUPPORT.md, the template x console matrix
     * the picker greys combinations from. mcp/catalog.js has carried its own
     * answer since Prompt 38 -- the `wiiOnly` flag -- and that one is NOT a
     * duplicate to be deleted: this package is published on its own and
     * installed by strangers, so it has no repo to read a markdown file out
     * of, and list_templates answers offline by design.
     *
     * So the duplication stays and the DRIFT is what gets caught. A reader of
     * the matrix and a caller of the tool must not be told different things
     * about what a Dreamcast can run.
     *
     * Read as a table rather than through gen-support.py, because what matters
     * is what the committed FILE says -- that is what the picker reads.
     */
    const support = join(REPO_ROOT, 'templates', 'SUPPORT.md');
    if (!existsSync(support)) {
        assert.fail('templates/SUPPORT.md is missing -- run scripts/gen-support.py');
    }
    const rows = readFileSync(support, 'utf8').split('\n')
        .filter((line) => line.trim().startsWith('|'));
    const cells = (line) => line.split('|').slice(1, -1).map((cell) => cell.trim());
    const header = rows.find((line) => /^\|\s*Template\s*\|/.test(line));
    assert.ok(header, 'SUPPORT.md has no "| Template |" header');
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
        const tool = TEMPLATES.find((template) => template.name === name);
        assert.ok(tool, `SUPPORT.md has a row for "${name}" and list_templates does not`);

        const offered = tool.wiiOnly ? ['wii', 'gc'] : [...TARGETS];
        for (const [index, target] of consoles.entries()) {
            const inMatrix = parsed[index + 1] === 'yes';
            assert.equal(offered.includes(target), inMatrix,
                `${name} x ${target}: list_templates says `
                + `${offered.includes(target) ? 'yes' : 'no'} and SUPPORT.md says `
                + `${inMatrix ? 'yes' : 'no'}`);
            checked += 1;
        }
    }
    /* The silent-zero floor: a parse that found no rows passes everything. */
    assert.ok(checked >= TARGETS.length * 2,
        `only compared ${checked} cells, which looks exactly like a matrix that `
        + 'agrees with everything');
});

test('every template says what the player does', () => {
    /* The field a model actually chooses on. An empty one would make
     * list_templates a list of names, which is what the website already
     * is and is not worth a tool call. */
    for (const template of TEMPLATES) {
        assert.ok(template.plays.length > 20,
            `${template.name}: "${template.plays}" does not describe play`);
    }
});

/* ------------------------------------------------------------- patterns */

test('the slug pattern matches the server\'s, including what it refuses', () => {
    for (const good of ['a-game-about-sharks', 'x', 'a1', 'a-b-c-d']) {
        assert.ok(SLUG_PATTERN.test(good), good);
    }
    /*
     * The refusals are the point: this pattern is what makes a slug safe to
     * interpolate into a URL path, so `..` and `/` must not survive it. A
     * looser `[a-z0-9-]+` would accept the first two of these.
     */
    for (const bad of ['-leading', 'trailing-', 'double--hyphen', '..', 'a/b', 'A-GAME', '']) {
        assert.equal(SLUG_PATTERN.test(bad), false, bad);
    }
});

test('isFullName matches the server\'s, and refuses the traversal cases', () => {
    for (const good of ['owner/name', 'a-b.c/d_e', 'x/y']) {
        assert.ok(isFullName(good), good);
    }
    for (const bad of ['owner', 'owner/name/extra', '../etc', 'a/..', '../..', '/name', 'owner/', '']) {
        assert.equal(isFullName(bad), false, bad);
    }
    /* Not a string at all, which is what arrives when a model omits it. */
    for (const bad of [null, undefined, 42, {}]) {
        assert.equal(isFullName(bad), false, String(bad));
    }
});
