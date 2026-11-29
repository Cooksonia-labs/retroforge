/*
 * problems.js -- compiler output, as clickable file:line entries. No DOM.
 *
 * THE FORMAT IS COPIED FROM A REAL FAILED BUILD IN THIS REPOSITORY, not
 * guessed and not taken from gcc's documentation.
 * games/pong-but-the-paddles-are-sharks/forge-log.md:519 is where it came
 * from, and the tests parse that same file off disk rather than a transcribed
 * copy of it, so a fixture cannot drift from the thing it describes:
 *
 *   /work/games/pong-but-the-paddles-are-sharks/source/run.h:31:19: error:
 *       'MAX_ENEMY_SLOTS' undeclared here (not in a function); did you mean
 *       'MAX_SHARK_SLOTS'?
 *
 * THREE THINGS A GUESSED PARSER GETS WRONG, all of them load-bearing:
 *
 * 1. THE PATHS ARE ABSOLUTE CONTAINER PATHS. toolchain/build.sh mounts the
 *    repository at /work and builds `/work/games/<slug>`; a game OUTSIDE the
 *    repository gets a single mount at /game instead. Neither prefix exists
 *    on the reader's machine or in the file tree beside the panel, so both
 *    have to come off -- and `locate` then matches what is left against the
 *    listing by suffix, because `/work/games/x/source/main.c` and the tree's
 *    `source/main.c` are the same file under two names.
 *
 * 2. ERRORS CASCADE AND THE FIRST ONE IS THE REAL ONE. build.sh:45 says so in
 *    its own comment -- it keeps the LAST n lines, so "a long error cascade
 *    pushes the FIRST error, the one that actually caused it, off the top".
 *    So this parses the WHOLE text and never a tail, and `first` names the
 *    earliest error rather than the most recent. One undeclared constant in a
 *    header produced eight errors across two files in the log above; seven of
 *    them go away when the first is fixed.
 *
 * 3. `warning:` AND `note:` SHARE THE SHAPE. The real log has
 *    "note: each undeclared identifier is reported only once" on the line
 *    after an error, at the same file and column. Listing it as an error
 *    makes the count wrong and sends somebody to a line that is fine.
 *
 * DEDUPLICATED, because a forge log holds SEVERAL build attempts -- the log
 * above contains the same eight errors twice, from two runs -- and gcc itself
 * repeats a diagnostic once per translation unit that includes the header.
 * The same file, line, column and message is one problem however many times
 * it was printed, and first appearance decides the order.
 */

/*
 * Where the toolchain mounts things. Both are real and both are in
 * toolchain/build.sh: the repository at /work for a game inside it, and a
 * single /game mount for a game outside it -- which is what an extracted
 * source download is, so the second prefix is the one the done-when meets.
 */
const CONTAINER_PREFIXES = Object.freeze(['/work/', '/game/']);

/** gcc, clang and devkitPro all print `file:line:col: severity: message`. */
const DIAGNOSTIC = /^(.+?):(\d+):(?:(\d+):)?\s*(error|warning|note|fatal error):\s*(.*)$/;

/** The severities worth a row, in the order a reader cares about them. */
export const SEVERITIES = Object.freeze(['error', 'warning', 'note']);

/**
 * A container path as something the file tree can match.
 *
 * Only the PREFIX comes off, never a `games/<slug>/` component, and that is
 * deliberate: this module does not know which project it is looking at, and
 * guessing would quietly turn `games/other/source/main.c` into
 * `source/main.c`. `locate` does the matching, against a real listing.
 */
export function stripContainerPath(path) {
    const clean = String(path ?? '').trim();
    for (const prefix of CONTAINER_PREFIXES) {
        if (clean.startsWith(prefix)) {
            return clean.slice(prefix.length);
        }
    }
    return clean;
}

/**
 * Every diagnostic in a build log, in the order it was printed, deduplicated.
 *
 * @param {string} text the whole log. NEVER a tail -- see the header.
 * @returns {{problems: object[], errors: number, warnings: number,
 *            first: object|null}}
 */
export function parseProblems(text) {
    const lines = String(text ?? '').split('\n');
    const seen = new Set();
    const problems = [];

    for (const line of lines) {
        const match = DIAGNOSTIC.exec(line.trimEnd());
        if (!match) {
            continue;
        }
        const [, rawFile, rawLine, rawCol, rawSeverity, message] = match;

        /*
         * A path with no separator and no extension is almost always prose
         * that happens to contain a colon and a number -- "make: *** [all]
         * Error 2" does not match the severity group, but a line like
         * "step 3:1: error: ..." in a narration would. Requiring something
         * that looks like a filename keeps the panel free of the log's own
         * commentary.
         */
        const file = stripContainerPath(rawFile);
        if (!/\.[A-Za-z0-9]+$/.test(file) && !/\//.test(file)) {
            continue;
        }

        /* `fatal error` is an error; nothing else about it differs. */
        const severity = rawSeverity === 'fatal error' ? 'error' : rawSeverity;
        const problem = {
            file,
            line: Number(rawLine),
            /* null, not 0 -- some diagnostics carry no column and a 0 would
             * read as "the start of the line", which is a different claim. */
            col: rawCol === undefined ? null : Number(rawCol),
            severity,
            message: message.trim(),
        };

        const key = `${problem.file}:${problem.line}:${problem.col}:${problem.severity}:${problem.message}`;
        if (seen.has(key)) {
            continue;
        }
        seen.add(key);
        problems.push(problem);
    }

    const errors = problems.filter((p) => p.severity === 'error');
    return {
        problems,
        errors: errors.length,
        warnings: problems.filter((p) => p.severity === 'warning').length,
        /*
         * THE FIRST ERROR, WHICH IS THE ONE TO FIX. Not the first problem --
         * a warning above it is not what broke the build -- and not the last,
         * which is where a tail would have left the reader.
         */
        first: errors[0] ?? null,
    };
}

/**
 * The listing path a problem refers to, or null.
 *
 * MATCHED BY SUFFIX, because the compiler's path and the tree's path are the
 * same file under two names: `/work/games/x/source/main.c` against
 * `source/main.c`. Longest match wins, so a tree holding both `source/main.c`
 * and `tools/source/main.c` resolves the more specific one rather than
 * whichever happened to be listed first.
 *
 * @param {string} file a problem's `file`, already stripped
 * @param {string[]} paths the listing's paths
 * @returns {string|null}
 */
export function locate(file, paths) {
    const wanted = String(file ?? '');
    if (wanted === '' || !Array.isArray(paths)) {
        return null;
    }
    if (paths.includes(wanted)) {
        return wanted;
    }

    let best = null;
    for (const path of paths) {
        /* Anchored on a segment boundary: `main.c` must not match
         * `notmain.c`, which a bare endsWith would accept. */
        if (wanted === path || wanted.endsWith(`/${path}`) || path.endsWith(`/${wanted}`)) {
            if (best === null || path.length > best.length) {
                best = path;
            }
        }
    }
    return best;
}

/**
 * Problems grouped by the file they are in, in first-appearance order.
 *
 * Grouped rather than flat because a cascade is eight rows across two files,
 * and a flat list of eight makes that look like eight problems.
 */
export function byFile(problems, paths = null) {
    const groups = new Map();
    for (const problem of problems ?? []) {
        const at = paths ? (locate(problem.file, paths) ?? problem.file) : problem.file;
        if (!groups.has(at)) {
            groups.set(at, { file: at, inTree: paths ? locate(problem.file, paths) !== null : null, problems: [] });
        }
        groups.get(at).problems.push({ ...problem, at });
    }
    return [...groups.values()];
}
