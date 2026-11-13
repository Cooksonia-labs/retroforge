/*
 * mcp/catalog.js -- the four lists it copies, and the templates it cannot.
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
 * TEMPLATES IS PINNED AGAINST THE FILESYSTEM, because there is no list to
 * import. There is no /api/templates route; public/index.html hardcodes
 * three options in markup; the real catalog is a markdown table that only
 * the forge child process parses. The template DIRECTORIES are the nearest
 * thing to a source of truth, so that is what this compares against -- and
 * it is the check that would have caught stealth-3d, which arrived in
 * Prompt 34 and is in no dropdown anywhere.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

import {
    DEFAULT_SERVER,
    EVERY_TARGET_TEMPLATE,
    SCOPES,
    SLUG_PATTERN,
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
import { PAT_SCOPES } from '../../server/pat.js';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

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

/* ------------------------------------------ templates, against the trees */

test('every template named here has a directory, and none is missed', () => {
    /*
     * Both directions. A name with no tree is a template this would offer
     * and the forge could not use; a tree with no name is a template
     * nobody is told about, which is how stealth-3d could have been
     * missed -- it is in no dropdown on the website to this day.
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

    assert.ok(onDisk.length >= 2,
        `only found ${onDisk.length} template directories -- the scan is broken`);
    assert.deepEqual(TEMPLATES.map((template) => template.name).sort(), onDisk);
});

test('the one template on every console is the one every sibling tree has', () => {
    /*
     * templates-ps1/ and its six siblings each hold exactly one template.
     * If a second ever lands in one of them, `wiiOnly` stops describing
     * reality and list_templates starts lying about what a Dreamcast can
     * run -- so this reads the trees rather than trusting the flag.
     */
    const siblings = readdirSync(REPO_ROOT)
        .filter((name) => /^templates-[a-z0-9]+$/.test(name))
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
