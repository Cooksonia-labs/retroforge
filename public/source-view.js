/*
 * source-view.js -- a game's source listing, as rows to render and a language
 * to highlight with. No DOM.
 *
 * The pure/DOM split public/logview.js and public/docsview.js established:
 * everything decidable from the server's answer is decided here and tested,
 * and game.js does nothing but put the result on the page. The tree shape
 * itself is studio-tree.js's `treeView`, reused rather than reimplemented --
 * a second file tree would be a second thing to fix when sorting is wrong.
 *
 * WHAT THIS ADDS TO treeView IS THE ENGINE DISTINCTION. The listing holds two
 * kinds of file -- the game's own, and the shared engine it compiles against
 * -- and a reader needs to be told which is which. Not for decoration: the
 * engine half is the same twenty-six files in every game on the site, so
 * somebody reading `sprite.c` looking for "what makes THIS game different" is
 * reading the wrong file. `treeView` deliberately carries only path, name,
 * depth, dir and bytes, so the flag is joined back on afterwards.
 *
 * ONE TREE, NOT TWO, and that is a decision rather than an accident. The
 * engine files are flattened into `source/` in the download, so two separate
 * trees would show two `source/` directories that are one directory on disk --
 * a picture of something that does not exist. One tree with the engine rows
 * marked is what you actually get when you extract the zip.
 */

import { treeView } from './studio-tree.js';

/*
 * The highlight.js languages game.html loads, and nothing else may be named.
 *
 * ONLY FOUR, AND THEY ARE THE ONES THAT EXIST. Counted across every template
 * tree and the committed game: 101 `.c`, 94 `.h`, 20 `.md`, 12 `Makefile`,
 * 7 `.xml`. Those four cover every file a reader can open.
 *
 * The list is short because game.html pins a script for each one, not because
 * highlight.js is short of grammars -- asked on a live page, its cdnjs build
 * registers 36. Naming a fifth here without pinning its script would work
 * today and silently stop working whenever upstream revises what its "common"
 * bundle contains: the element gets a `language-` class nothing registered and
 * renders as plain text. Returning null is that same outcome, said honestly
 * and without depending on somebody else's packaging.
 */
export const LANGUAGES = Object.freeze(['c', 'makefile', 'xml', 'markdown']);

/** Exact filenames, checked before extensions -- `Makefile` has none. */
const BY_NAME = Object.freeze({
    Makefile: 'makefile',
    'CMakeLists.txt': null,
    'CMakePresets.json': null,
});

const BY_EXTENSION = Object.freeze({
    '.c': 'c',
    '.h': 'c',
    /*
     * No .cpp or .hpp exists in any tree today, and `cpp.min.js` is therefore
     * not loaded. Mapped to `c` rather than to null so that if one ever
     * appears it reads as code instead of going grey -- C's grammar gets the
     * keywords, strings and comments right and misses classes and templates,
     * which is a better wrong answer than no highlighting.
     */
    '.cpp': 'c',
    '.hpp': 'c',
    '.xml': 'xml',
    '.md': 'markdown',
});

/**
 * The highlight.js language for a path, or null to leave it as plain text.
 *
 * @param {string} path a listing path, e.g. `source/config.h`
 * @returns {string|null} a name from LANGUAGES, or null
 */
export function languageFor(path) {
    const name = String(path ?? '').split('/').pop() ?? '';
    if (Object.hasOwn(BY_NAME, name)) {
        return BY_NAME[name];
    }
    const cut = name.lastIndexOf('.');
    /*
     * `cut < 1` rather than `=== -1`: a dotfile like `.gitignore` is all
     * extension and no name, and treating it as one would ask for a
     * `language-gitignore` that does not exist.
     */
    if (cut < 1) {
        return null;
    }
    return BY_EXTENSION[name.slice(cut).toLowerCase()] ?? null;
}

/** 1,234 bytes as `1.2 kB`. Plain `12 B` under a kilobyte. */
export function humanBytes(bytes) {
    /*
     * `typeof`, not `Number(bytes)`, and a test is why: `Number(null)` is 0,
     * so a directory row -- which treeView gives `bytes: null` -- rendered as
     * a confident "0 B". That is a claim about a file, and a wrong one. Nothing
     * here is ever a numeric string; the listing sends numbers.
     */
    if (typeof bytes !== 'number') {
        return '';
    }
    const n = bytes;
    if (!Number.isFinite(n) || n < 0) {
        return '';
    }
    if (n < 1024) {
        return `${n} B`;
    }
    return `${(n / 1024).toFixed(1)} kB`;
}

/**
 * The rows the Source tab renders.
 *
 * @param {Array<{path: string, shared?: boolean, bytes?: number}>} files
 *        the listing, exactly as `GET /api/v1/games/:slug/source` gave it.
 * @param {{truncated?: boolean}} meta
 * @returns {{rows: object[], total: number, files: number, own: number,
 *            shared: number, bytes: number, empty: boolean,
 *            truncated: boolean, first: string|null}}
 */
export function sourceView(files, { truncated = false } = {}) {
    const list = Array.isArray(files) ? files : [];

    /*
     * Keyed by path so the flag survives treeView, which synthesises the
     * directory rows and carries no field of ours through. A directory gets
     * no flag at all rather than a guessed one: `source/` holds both kinds.
     */
    const sharedByPath = new Map();
    for (const file of list) {
        const path = String(file?.path ?? '').replace(/^\/+|\/+$/g, '');
        if (path !== '') {
            sharedByPath.set(path, file?.shared === true);
        }
    }

    const view = treeView(
        [...sharedByPath.keys()].map((path) => ({
            path,
            bytes: list.find((file) => file?.path === path)?.bytes ?? null,
        })),
        { truncated },
    );

    const rows = view.rows.map((row) => ({
        ...row,
        shared: row.dir ? null : (sharedByPath.get(row.path) ?? false),
        language: row.dir ? null : languageFor(row.path),
    }));

    const fileRows = rows.filter((row) => !row.dir);
    return {
        rows,
        /* `total` counts rows including directories, which is what the tree
         * renders; `files` counts files, which is what a reader is told. Two
         * names because conflating them makes "44 files" read as 51. */
        total: rows.length,
        files: fileRows.length,
        own: fileRows.filter((row) => row.shared === false).length,
        shared: fileRows.filter((row) => row.shared === true).length,
        bytes: fileRows.reduce((sum, row) => sum + (Number(row.bytes) || 0), 0),
        empty: fileRows.length === 0,
        truncated: view.truncated,
        /*
         * Which file to open before the reader has clicked anything.
         *
         * `source/config.h` FIRST, BY NAME, and the reason is the product
         * rather than a preference: it is the file whose constants a person
         * actually wants to change, and the prompt's own walkthrough edits it.
         * Falling back to main.c, then to the first file of the game's own
         * half -- never the engine, which is identical in every game and tells
         * a reader nothing about the one they opened.
         */
        first: pickFirst(fileRows),
    };
}

function pickFirst(fileRows) {
    const own = fileRows.filter((row) => row.shared === false);
    const byName = (name) => own.find((row) => row.path === name);
    const preferred = byName('source/config.h') ?? byName('source/main.c');
    if (preferred) {
        return preferred.path;
    }
    return own[0]?.path ?? fileRows[0]?.path ?? null;
}
