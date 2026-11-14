/*
 * source-view.test.js -- the Source tab's decisions, without a browser.
 *
 * Pure, so it runs on CI's no-install push like the rest of test/public.
 *
 * THE TWO THINGS WORTH GETTING WRONG HERE ARE BOTH SILENT. A language name
 * highlight.js has not registered renders as plain text with a console warning
 * nobody reads -- so the test that matters is not "config.h is C" but "no path
 * ever asks for a language the page did not load". And the engine flag is a
 * join across treeView, which synthesises directory rows and carries no field
 * of ours: lose it and every file reads as the game's own, which is a sentence
 * about somebody's game that is false for twenty-six of its forty-four files.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    LANGUAGES, humanBytes, languageFor, sourceView,
} from '../../public/source-view.js';

const REPO = fileURLToPath(new URL('../../', import.meta.url));

/** The listing shape the server sends. */
const LISTING = [
    { path: 'Makefile', shared: false, bytes: 2048 },
    { path: 'meta.xml', shared: false, bytes: 300 },
    { path: 'source/config.h', shared: false, bytes: 1200 },
    { path: 'source/main.c', shared: false, bytes: 4000 },
    { path: 'source/sprite.c', shared: true, bytes: 5000 },
    { path: 'source/game_state.h', shared: true, bytes: 900 },
];

/* ------------------------------------------------------------ languages */

test('the four languages the page loads are the four it can name', () => {
    /*
     * The guard against the silent failure. highlight.js's core bundle ships
     * NO grammars -- each is a separate pinned script -- so a path mapped to
     * an unregistered name produces an element with a `language-` class that
     * renders as plain text. Enumerated from LANGUAGES rather than listed
     * again, and asserted non-empty so an emptied list cannot make it vacuous.
     */
    assert.ok(LANGUAGES.length > 0);
    const everyPath = [
        'Makefile', 'meta.xml', 'README.md', 'source/main.c', 'source/config.h',
        'source/sprite.obj', 'CMakeLists.txt', 'CMakePresets.json',
        'source/boot.s', 'notes.txt', '.gitignore', 'weird', 'a.unknown',
    ];
    for (const path of everyPath) {
        const language = languageFor(path);
        if (language !== null) {
            assert.ok(LANGUAGES.includes(language),
                `${path} asks for "${language}", which game.html does not load`);
        }
    }
});

test('EVERY file the server can actually serve maps to a loaded language or null', () => {
    /*
     * KEYED OFF THE REAL TREE, not off a list in this file. A hand-written
     * list of extensions is a second copy of server/source.js's allowlist and
     * drifts from it the first time one changes -- and a path that asks for an
     * unloaded grammar is exactly what that drift looks like.
     */
    const seen = new Set();
    const walk = (dir, depth = 0) => {
        if (depth > 4) {
            return;
        }
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            if (['build', 'dist', '.git', 'node_modules'].includes(entry.name)) {
                continue;
            }
            const at = join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(at, depth + 1);
            } else {
                seen.add(entry.name);
            }
        }
    };
    walk(join(REPO, 'templates', 'common'));
    walk(join(REPO, 'templates', 'top-down'));
    walk(join(REPO, 'games'));

    assert.ok(seen.size > 20, `expected a real tree, saw ${seen.size} names`);
    for (const name of seen) {
        const language = languageFor(name);
        assert.ok(language === null || LANGUAGES.includes(language),
            `${name} asks for "${language}"`);
    }
    /* And the control: the tree really does contain the two that matter, so a
     * languageFor that returned null for everything would fail here. */
    assert.equal(languageFor('config.h'), 'c');
    assert.equal(languageFor('Makefile'), 'makefile');
});

test('a dotfile is not treated as an extension', () => {
    /* `.gitignore` is all extension and no name; splitting on the last dot
     * would ask for `language-gitignore`. */
    assert.equal(languageFor('.gitignore'), null);
    assert.equal(languageFor('.c'), null);
});

test('C, headers, XML, Markdown and the Makefile each get their grammar', () => {
    assert.equal(languageFor('source/main.c'), 'c');
    assert.equal(languageFor('source/config.h'), 'c');
    assert.equal(languageFor('meta.xml'), 'xml');
    assert.equal(languageFor('README.md'), 'markdown');
    assert.equal(languageFor('Makefile'), 'makefile');
    /* Case-insensitive on the extension, because a model wrote these names. */
    assert.equal(languageFor('MAIN.C'), 'c');
});

test('CMake files are plain text rather than a grammar nobody loaded', () => {
    /* They exist in templates-ps1 and `cmake.min.js` is not pinned. Plain is
     * the honest answer; naming `cmake` would warn in the console and render
     * identically. */
    assert.equal(languageFor('CMakeLists.txt'), null);
    assert.equal(languageFor('CMakePresets.json'), null);
});

/* ---------------------------------------------------------------- the view */

test('the engine flag survives the tree, and directories get none', () => {
    /*
     * THE JOIN THIS FILE EXISTS FOR. treeView synthesises `source/` from the
     * paths beneath it and carries only path/name/depth/dir/bytes -- so the
     * flag has to be put back afterwards, keyed on path. Lose it and all
     * forty-four files read as the game's own.
     *
     * A directory gets null rather than false: `source/` holds both kinds, so
     * either answer would be wrong about half its contents.
     */
    const view = sourceView(LISTING);
    const byPath = new Map(view.rows.map((row) => [row.path, row]));

    assert.equal(byPath.get('source/sprite.c').shared, true);
    assert.equal(byPath.get('source/game_state.h').shared, true);
    assert.equal(byPath.get('source/main.c').shared, false);
    assert.equal(byPath.get('Makefile').shared, false);
    assert.equal(byPath.get('source').dir, true);
    assert.equal(byPath.get('source').shared, null);
});

test('the counts separate rows from files, and own from shared', () => {
    /* `total` counts the directory row the tree renders; `files` counts files.
     * Conflating them turns "6 files" into "7". */
    const view = sourceView(LISTING);
    assert.equal(view.files, 6);
    assert.equal(view.total, 7, 'six files plus the synthesised source/');
    assert.equal(view.own, 4);
    assert.equal(view.shared, 2);
    assert.equal(view.bytes, 2048 + 300 + 1200 + 4000 + 5000 + 900);
    assert.equal(view.empty, false);
});

test('config.h opens first, by name', () => {
    /*
     * The product decision, asserted because it is the one thing a reader
     * notices immediately. It is the file whose constants somebody wants to
     * change, and the prompt's own walkthrough edits it.
     */
    assert.equal(sourceView(LISTING).first, 'source/config.h');
});

test('with no config.h it falls back to main.c, then to the game -- never the engine', () => {
    const noConfig = LISTING.filter((file) => file.path !== 'source/config.h');
    assert.equal(sourceView(noConfig).first, 'source/main.c');

    const neither = [
        { path: 'source/sprite.c', shared: true, bytes: 1 },
        { path: 'source/arena.c', shared: false, bytes: 1 },
    ];
    assert.equal(sourceView(neither).first, 'source/arena.c',
        'the engine is identical in every game and says nothing about this one');
});

test('an all-engine listing still opens something rather than nothing', () => {
    /* Not a real state, but "no own files" must not mean a blank viewer. */
    const view = sourceView([{ path: 'source/sprite.c', shared: true, bytes: 1 }]);
    assert.equal(view.first, 'source/sprite.c');
    assert.equal(view.own, 0);
});

test('an empty or malformed listing is empty, not a crash', () => {
    for (const input of [[], null, undefined, 'nonsense', [{}], [{ path: '' }]]) {
        const view = sourceView(input);
        assert.equal(view.empty, true, JSON.stringify(input));
        assert.equal(view.first, null);
        assert.deepEqual(view.rows, []);
    }
});

test('truncation is passed through rather than swallowed', () => {
    /* A capped tree that does not say so reads as a complete game with files
     * missing, which invites a conclusion about what it does not contain. */
    assert.equal(sourceView(LISTING, { truncated: true }).truncated, true);
    assert.equal(sourceView(LISTING).truncated, false);
});

test('every row carries a language decided once, here', () => {
    /* So game.js never has to decide, and a file whose grammar is not loaded
     * is already null by the time the DOM sees it. */
    const view = sourceView(LISTING);
    const byPath = new Map(view.rows.map((row) => [row.path, row]));
    assert.equal(byPath.get('source/config.h').language, 'c');
    assert.equal(byPath.get('meta.xml').language, 'xml');
    assert.equal(byPath.get('Makefile').language, 'makefile');
    assert.equal(byPath.get('source').language, null, 'a directory has none');
});

/* ------------------------------------------------------------------ bytes */

test('sizes read as sizes', () => {
    assert.equal(humanBytes(0), '0 B');
    assert.equal(humanBytes(900), '900 B');
    assert.equal(humanBytes(1024), '1.0 kB');
    assert.equal(humanBytes(1536), '1.5 kB');
    assert.equal(humanBytes(129254), '126.2 kB');
});

test('a missing or nonsense size renders as nothing, not NaN', () => {
    for (const bad of [null, undefined, -1, 'x', {}]) {
        assert.equal(humanBytes(bad), '', JSON.stringify(bad));
    }
});

/* ------------------------------------------- the page really loads these */

test('game.html loads a grammar for every language this file names', () => {
    /*
     * THE OTHER HALF OF THE SILENT FAILURE, and the direction that actually
     * breaks: the tests above prove nothing is named that is not loaded, by
     * reading LANGUAGES. This reads the PAGE. If someone removes a script tag,
     * every assertion above still passes and the file renders grey.
     */
    const html = readFileSync(join(REPO, 'public', 'game.html'), 'utf8');
    for (const language of LANGUAGES) {
        assert.match(html, new RegExp(`languages/${language}\\.min\\.js`),
            `game.html does not load the ${language} grammar`);
    }
    /* And the core, without which none of them register. */
    assert.match(html, /highlight\.min\.js/);
});
