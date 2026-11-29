/*
 * source.js -- a game's C, readable and downloadable by anyone who can open it.
 *
 * CLAUDE.md's mission has said this since Prompt 1: "the generated source is
 * ALWAYS visible, editable and rebuildable by the user; never a black box."
 * Until this prompt the only thing a game page offered was a zip of
 * BINARIES, so the C it compiled was reachable nowhere.
 *
 * THE DIRECTORY IS NOT THE PROGRAM, and that is the one fact that shapes
 * this file. A game's own directory holds its Makefile, its meta.xml and
 * eighteen files under `source/` -- but its Makefile also compiles
 * twenty-six more out of `templates/common`:
 *
 *     COMMON   := $(firstword $(wildcard ../common ../../templates/common))
 *     SOURCES  := source $(COMMON)
 *     INCLUDES := $(COMMON) source
 *
 * In the repository `../../templates/common` resolves. Anywhere else neither
 * alternative does, which is the standalone-clone trap CLAUDE.md records for
 * `wii-starter`: "`build.sh`'s in-repo mount is what resolves them; a
 * standalone clone does not compile." So a listing of the game directory
 * alone shows a `main.c` calling `text_draw`, `hiscore_mount` and
 * `sprite_blit` with no definitions anywhere in the tree, and a download of
 * it is a tree that cannot build.
 *
 * SO THE SHARED ENGINE IS SERVED AS PART OF THE SOURCE, flattened into
 * `source/`, and the layout is derived from that Makefile rather than
 * chosen:
 *
 *   - as a SIBLING `common/` it compiles locally and breaks the moment
 *     `forge build` uploads it, because an upload lands flattened in
 *     `workspace/builds/<id>/` where both alternatives point outside the
 *     tree. Prompt 47 asks for `forge build` to round-trip this, so that
 *     layout would make the promise false while looking right.
 *   - INSIDE `source/`, `COMMON` matches nothing, `SOURCES` collapses to
 *     `source`, `INCLUDES` to `source`, and all forty-four files compile
 *     with NOBODY'S MAKEFILE REWRITTEN. Their Makefile is theirs.
 *
 * Entries carry `shared: true` so a reader can see which half is the engine;
 * that is a label on one path space, not a second path space, because the
 * file route has to be unambiguous.
 *
 * REACHABILITY IS server/games.js's `mayReach`, NOT A NEW RULE. The same
 * function `/downloads/:file`, the preview and the log already use, so source
 * is visible to exactly the people who can already open the page -- which is
 * what the prompt means by "including gallery games you don't own (their
 * license: view + remix)". A private game answers the same 404 as one that
 * does not exist.
 *
 * AND THE PATHS ARE REBUILT, NEVER PASSED THROUGH. `safePath` from
 * server/manifest.js is the function, and the discipline is server/files.js's,
 * quoted there: "None of the client's bytes reach the filesystem... so '../'
 * cannot survive the round trip even in principle."
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { gameDir, isValidSlug } from './games.js';
import { safePath } from './manifest.js';
import { API_CODES, fail } from './codes.js';
import { apiBase } from './v1.js';
import { zipSync } from './zip.js';

/** Where the shared engine lives, relative to the repo root. */
export const ENGINE_DIR = join('templates', 'common');

/*
 * What counts as source, by extension.
 *
 * AN ALLOWLIST, so the answer to "what is in here" cannot be surprised by a
 * file somebody drops in a game directory. `game.json` and `forge-log.md`
 * are deliberately absent: both have their own routes, the log is up to 500
 * lines of whatever a stranger typed into the prompt box, and neither is
 * source. `icon.png` and every build artefact are absent because they are
 * output -- and `.gitignore` already treats them that way.
 */
const SOURCE_NAMES = Object.freeze(['Makefile', 'CMakeLists.txt', 'CMakePresets.json']);
const SOURCE_EXTENSIONS = Object.freeze([
    '.c', '.h', '.cpp', '.hpp', '.s', '.xml', '.cnf', '.md', '.obj',
]);

/*
 * Forge's OWN files, which live in a game directory and are not its source.
 *
 * THE FIRST VERSION OF THIS FILE SAID THEY WERE EXCLUDED AND THEY WERE NOT.
 * The header claimed "`game.json` and `forge-log.md` are deliberately
 * absent"; the allowlist above carried `.md` for a project's README and
 * `.json` for CMakePresets, so both walked straight in -- 47 files where 45
 * were meant. Printing the listing is what caught it, which is the argument
 * for running the thing rather than reading it.
 *
 * It matters beyond tidiness for one of them: `forge-log.md` is up to 500
 * lines of whatever a stranger typed into the prompt box plus the whole
 * instruction payload, and it already has a route of its own with a tail
 * limit and the existence-oracle reasoning attached. Shipping it inside a
 * source zip would route around all of that.
 *
 * `.json` left the extension list entirely rather than being denied here --
 * `CMakePresets.json` is the only JSON a project has and it is named above,
 * so an extension that admits every future `.json` and then takes one back
 * is two rules where one will do.
 */
const FORGE_OWN_FILES = Object.freeze(['game.json', 'forge-log.md', 'description.md']);

/*
 * Directories never walked, whatever is in them.
 *
 * `build` and the staging trees are output; `preview` is screenshots, which
 * have their own route. safePath refuses `build` and `dist` at any depth
 * anyway -- this is the walk's own list so the listing never offers a path
 * the file route would then refuse, which would read as a broken link.
 */
const SKIP_DIRS = Object.freeze(['build', 'dist', 'preview', '.git', 'node_modules']);

/** How deep and how many, so a hand-made directory cannot produce a huge listing. */
const MAX_FILES = 500;
const MAX_DEPTH = 8;

/*
 * The most one file may be, and the most a whole archive may be.
 *
 * A game directory is written by an agent and is not, in general, trusted to
 * be sensible: the largest real source file here is a 12 KB `config.h`, and
 * nothing legitimate in a C tree approaches these. Without a ceiling,
 * `readFileSync` on a hand-made 500 MB file is the whole server's memory for
 * one request. Named rather than inlined because the refusal quotes them.
 */
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = 16 * 1024 * 1024;

/** Is this a file a reader of the source wants to see? */
export function isSourceFile(name) {
    if (FORGE_OWN_FILES.includes(name)) {
        return false;
    }
    if (SOURCE_NAMES.includes(name)) {
        return true;
    }
    const dot = name.lastIndexOf('.');
    return dot > 0 && SOURCE_EXTENSIONS.includes(name.slice(dot));
}

/**
 * Every source file under a directory, as repository-relative-ish paths.
 *
 * Returns `/`-separated paths regardless of the host, because they become
 * both URL segments and zip entry names and both of those are `/` by
 * definition. Symlinks are not followed and not listed -- `listArtifacts`
 * takes the same line, in its own words: "Anything else -- a symlink, a
 * socket -- is not an artefact and is left alone rather than followed."
 */
function walk(root, { prefix = '', depth = 0 } = {}) {
    if (depth > MAX_DEPTH || !existsSync(root)) {
        return [];
    }
    const found = [];
    let names;
    try {
        names = readdirSync(root, { withFileTypes: true });
    } catch {
        /* A directory that cannot be read is not an error here: the listing
         * is how somebody finds out a game is in a strange state, and
         * throwing would make the whole page a 500 over one bad folder. */
        return [];
    }
    for (const entry of names.sort((a, b) => a.name.localeCompare(b.name))) {
        if (entry.isSymbolicLink()) {
            continue;
        }
        if (entry.isDirectory()) {
            if (SKIP_DIRS.includes(entry.name)) {
                continue;
            }
            found.push(...walk(join(root, entry.name), {
                prefix: `${prefix}${entry.name}/`, depth: depth + 1,
            }));
            continue;
        }
        if (!entry.isFile() || !isSourceFile(entry.name)) {
            continue;
        }
        found.push({ path: `${prefix}${entry.name}`, at: join(root, entry.name) });
    }
    return found;
}

export class SourceError extends Error {}

/**
 * The whole compilable tree for one game: its own files plus the engine.
 *
 * @param {{repoRoot: string, slug: string}} input
 * @returns {Array<{path: string, at: string, shared: boolean, bytes: number}>}
 *   `path` is where the file sits in the download; `at` is where it is on
 *   disk; `shared` marks the engine half.
 */
export function collectSource({ repoRoot, slug }) {
    const dir = gameDir(repoRoot, slug);
    if (!existsSync(dir)) {
        return [];
    }

    const own = walk(dir).map((file) => ({ ...file, shared: false }));
    const engine = walk(join(repoRoot, ENGINE_DIR))
        /* Flattened into `source/`, which is what makes the tree
         * self-contained -- see the header. */
        .map((file) => ({ ...file, path: `source/${file.path}`, shared: true }));

    const byPath = new Map();
    for (const file of [...own, ...engine]) {
        if (byPath.has(file.path)) {
            /*
             * REFUSED, LOUDLY. Today the two sets do not overlap -- eighteen
             * game files and twenty-six engine files, no shared name -- and
             * if that ever changes, silently serving one of them would hand
             * somebody a tree that compiles differently from the one the
             * server built. The zip writer refuses a duplicate name for the
             * same reason; this catches it earlier and says which file.
             */
            throw new SourceError(
                `${slug}: ${file.path} is both the game's and the shared engine's. `
                + 'The download would be ambiguous, so it is refused rather than guessed.',
            );
        }
        byPath.set(file.path, file);
    }

    const files = [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path));
    return files.slice(0, MAX_FILES).map((file) => {
        let bytes = 0;
        try {
            bytes = statSync(file.at).size;
        } catch {
            /* Vanished between the walk and the stat. Reported as zero rather
             * than dropped, so the listing and the tree agree. */
        }
        return { path: file.path, at: file.at, shared: file.shared, bytes };
    });
}

/**
 * The three routes.
 *
 * `fail` and `mayReach` are passed in rather than imported for the reason
 * every other registrar takes them: server/app.js builds one of each and
 * hands the same one to every surface, so two routes cannot disagree about
 * who may read a game.
 */
export function registerSourceRoutes({ repoRoot, app, mayReach, fail: failWith = fail }) {
    /** The one gate, and the one 404 shape. */
    function reach(req, res) {
        const { slug } = req.params;
        if (!isValidSlug(slug) || !mayReach(slug, req)) {
            /*
             * The same body a nonexistent game gets, deliberately. The log
             * route states the rule (server/app.js): a distinguishable
             * refusal is an existence oracle, and the slug is derived from
             * the prompt so guessing is cheap.
             */
            failWith(res, 404, 'no such game', { code: API_CODES.NOT_FOUND });
            return null;
        }
        return slug;
    }

    /* GET /api/games/:slug/source -- the tree. */
    app.get('/api/games/:slug/source', (req, res) => {
        const slug = reach(req, res);
        if (!slug) {
            return;
        }
        let files;
        try {
            files = collectSource({ repoRoot, slug });
        } catch (cause) {
            if (cause instanceof SourceError) {
                failWith(res, 500, cause.message, { code: API_CODES.SERVER_ERROR });
                return;
            }
            throw cause;
        }
        if (files.length === 0) {
            /*
             * 404 RATHER THAN AN EMPTY LIST, and the test that found this is
             * the one asserting the three routes agree.
             *
             * `mayReach` answers "may this caller see this game", not "does
             * it exist" -- a game with no record is reachable by the legacy
             * rule -- so a nonexistent slug reached here and got 200 with
             * `files: []`, while source.zip and source/<path> both 404'd. An
             * empty listing also reads as "this game has no source", which is
             * a different and wrong thing to tell someone.
             */
            failWith(res, 404, 'no such game', { code: API_CODES.NOT_FOUND });
            return;
        }
        res.json({
            slug,
            files: files.map(({ path, shared, bytes }) => ({ path, shared, bytes })),
            /* Named so a reader knows the engine is part of what they get,
             * rather than wondering why there are two kinds of file. */
            engine: ENGINE_DIR,
            download: `${apiBase(req)}/games/${slug}/source.zip`,
        });
    });

    /*
     * GET /api/games/:slug/source.zip -- the whole tree, buildable.
     *
     * BEFORE the per-file route, because Express matches in order and
     * `source.zip` would otherwise be read as the `*splat` of
     * `/source/...`. It would not match -- the splat needs the `/` -- but the
     * ordering is stated rather than relied upon.
     */
    app.get('/api/games/:slug/source.zip', (req, res) => {
        const slug = reach(req, res);
        if (!slug) {
            return;
        }
        let files;
        try {
            files = collectSource({ repoRoot, slug });
        } catch (cause) {
            if (cause instanceof SourceError) {
                failWith(res, 500, cause.message, { code: API_CODES.SERVER_ERROR });
                return;
            }
            throw cause;
        }
        if (files.length === 0) {
            failWith(res, 404, `"${slug}" has no source to download.`,
                { code: API_CODES.NOT_FOUND });
            return;
        }

        const total = files.reduce((sum, file) => sum + file.bytes, 0);
        if (total > MAX_ARCHIVE_BYTES) {
            failWith(res, 413,
                `"${slug}" has ${total} bytes of source, over the `
                + `${MAX_ARCHIVE_BYTES}-byte limit for one download.`,
                { code: API_CODES.BODY_TOO_LARGE });
            return;
        }

        const archive = zipSync(files.map((file) => ({
            /* Inside a directory named for the game, so extracting it
             * somewhere does not scatter forty-four files into the user's
             * downloads folder -- and so `forge build <dir>/<slug>` has a
             * directory to be given. */
            path: `${slug}/${file.path}`,
            bytes: readFileSync(file.at),
        })));

        /*
         * semgrep flags this `send` as `direct-response-write`, and the rule
         * is about HTML. These are zip bytes under `application/zip` with an
         * `attachment` disposition: there is no markup, nothing is
         * interpolated into a document, and a browser cannot sniff a zip into
         * something it renders. Left as a comment rather than a suppression
         * so the next reader sees the reasoning rather than a silenced rule.
         */
        res.type('application/zip')
            .setHeader('Content-Disposition', `attachment; filename="${slug}-source.zip"`);
        res.send(archive);
    });

    /* GET /api/games/:slug/source/<path> -- one file, as text. */
    app.get('/api/games/:slug/source/*splat', (req, res) => {
        const slug = reach(req, res);
        if (!slug) {
            return;
        }
        const asked = Array.isArray(req.params.splat)
            ? req.params.splat.join('/')
            : String(req.params.splat ?? '');
        const wanted = safePath(asked);
        if (wanted === null) {
            failWith(res, 404, 'no such file', { code: API_CODES.NOT_FOUND });
            return;
        }

        /*
         * MATCHED AGAINST THE LISTING, not resolved against a root.
         *
         * The engine half lives outside the game directory, so there is no
         * single root to confine `sendFile` to -- and inventing one by
         * branching on the path would be a second place where "is this
         * inside?" is decided. Instead the listing is the authority: a path
         * is served only if the walk produced it, and the bytes come from the
         * absolute path the walk recorded. A path the walk never offered is a
         * 404 whatever it looks like.
         */
        let files;
        try {
            files = collectSource({ repoRoot, slug });
        } catch (cause) {
            if (cause instanceof SourceError) {
                failWith(res, 500, cause.message, { code: API_CODES.SERVER_ERROR });
                return;
            }
            throw cause;
        }
        const normalised = wanted.split(/[/\\]/).join('/');
        const file = files.find((candidate) => candidate.path === normalised);
        if (!file) {
            failWith(res, 404, 'no such file', { code: API_CODES.NOT_FOUND });
            return;
        }

        if (file.bytes > MAX_FILE_BYTES) {
            failWith(res, 413,
                `${file.path} is ${file.bytes} bytes, over the `
                + `${MAX_FILE_BYTES}-byte limit for one file.`,
                { code: API_CODES.BODY_TOO_LARGE });
            return;
        }

        /*
         * text/plain WITH A CHARSET and `nosniff`, not the file's "real"
         * type -- and this is the security-relevant line in the file.
         *
         * A game's source is attacker-controlled: anyone can forge a game,
         * and a `.c` file may contain `<script>`. Served as `text/html` it
         * would run on this origin; served as `text/plain` with no `nosniff`
         * a browser may still sniff it into markup. With both, it is text,
         * which is what a reader and a highlighter want anyway.
         *
         * semgrep flags this `send` as `direct-response-write`. That rule is
         * about interpolating input into HTML; nothing here renders a
         * document, and the two headers above are precisely the mitigation
         * for serving untrusted bytes. The comment stays rather than a
         * suppression, because the next person to see the warning should
         * find the argument and not a silenced rule.
         */
        res.type('text/plain; charset=utf-8')
            .setHeader('X-Content-Type-Options', 'nosniff');
        res.send(readFileSync(file.at, 'utf8'));
    });
}
