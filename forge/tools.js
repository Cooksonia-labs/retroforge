/*
 * tools.js -- the six tools the Agent SDK path gives the agent, and nothing
 * else.
 *
 * read_file / write_file / list_files / request_art / run_build /
 * done(description)
 *
 * Plain functions over an explicit context object, with no reference to the
 * SDK at all: that is what lets the jail, the build cap and the done protocol
 * be tested without installing a 105-package dependency or holding a
 * credential. agent-sdk.js wraps these in zod schemas and hands them to the
 * SDK; everything interesting happens here.
 *
 * TWO ASYMMETRIES, BOTH DELIBERATE:
 *
 * 1. read_file sees more than write_file writes. Writes and listings are
 *    jailed to the game directory; reads also permit a read-only allowlist
 *    holding templates/common. That is not a loosening -- it is what makes a
 *    strict jail possible at all. The system prompt tells the agent to read
 *    ../../templates/common/*.h rather than invent a libogc signature, and
 *    CLAUDE.md:77-80 calls an invented signature worse than one that does not
 *    compile. A literal game-folder read jail would force exactly that.
 *    Compare the headless path, where --add-dir grants WRITE access to all of
 *    templates/ and the guard is a post-hoc git diff.
 *
 * 2. run_build is capped. The headless path spends its repair budget as
 *    separate invocations that forge counts; here the agent calls the build
 *    itself, so nothing stops it looping forever unless the tool stops it.
 *    The cap matches the headless budget so the two paths get the same number
 *    of compiles.
 */

import { readFileSync, readdirSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

import { JailError, resolveInside } from './jail.js';

/* Not listed and not readable as source: build output is noise that would
 * crowd out the game, and a 1.5 MB .dol read into context is pure waste.
 * .png is here for the same reason -- generated sprite art is binary, and
 * request_art already tells the agent the filename and the C symbol, so
 * there is nothing a listing would add. */
const SKIP_IN_LISTING = new Set(['build', 'node_modules', '.git']);
const SKIP_EXTENSIONS = [
    '.dol', '.elf', '.map', '.o', '.d', '.png',
    /* Console binaries, for the same reason as the rest of this list: reading
     * a 150 KB EBOOT into the agent's context buys nothing and costs a chunk
     * of its budget. Compared case-insensitively below, because PSPSDK's
     * output is EBOOT.PBP and PARAM.SFO in capitals.
     *
     * Kept in step with scaffold.js's DENY_EXTENSIONS by hand -- the two lists
     * answer different questions (what may be COPIED into a game, and what the
     * agent may READ) and happen to hold the same answers. A 220 KB Nintendo
     * DS cartridge is the newest entry in both.
     *
     * '.elf' is deliberately ABSENT, and that is a difference from
     * scaffold.js's otherwise-identical list: this one is about what the
     * AGENT may read, and every console here produces an intermediate .elf
     * that is already far too large to be worth reading. It is excluded by
     * SKIP_NAMES' build-directory rules instead, so a Dreamcast game's .elf
     * -- which IS its deliverable -- is not banned outright. */
    '.gba', '.pbp', '.prx', '.bin', '.cue', '.sfo', '.gen', '.z64', '.nds',
];

/* A listing is for orienting, not for dumping a repository. */
const MAX_LISTED = 200;
/* Enough for any file in a template; a .dol would be refused by extension
 * anyway, but a malformed read should not be able to blow out the context. */
const MAX_READ_BYTES = 512 * 1024;

const ok = (text) => ({ content: [{ type: 'text', text }] });
const fail = (text) => ({ content: [{ type: 'text', text }], isError: true });

/**
 * Builds the six tool handlers over one run's context.
 *
 * @param {{
 *   gameDir: string,
 *   readRoots?: string[],
 *   runBuild: () => {ok: boolean, output: string},
 *   buildBudget: number,
 *   record?: (call: {tool: string, detail: string, ok: boolean}) => void,
 *   art?: {generate: Function}|null,
 * }} context
 */
/*
 * What `done` means, per pipeline.
 *
 * THE DEFAULT IS THE GAME, and the repo task overrides it because both halves
 * of this are wrong for somebody else's repository:
 *
 *   `file` is written INSIDE the agent's write root. On a forge that root is
 *   games/<slug>/ and description.md belongs there. On a repository task the
 *   root is a CLONE -- so a successful done() would drop a description.md into
 *   a stranger's project, and forge/repo-task.js runs `git add --all`, which
 *   would then commit it into their pull request. Caught on a live run only
 *   because the stub's description was too short to pass the word count.
 *
 *   `minWords` and `hint` ask for "one paragraph of player-facing prose ...
 *   describing the game as it is now", which is not a sentence anybody can
 *   write about a change to a build script.
 */
export const DESCRIBE_GAME = {
    file: 'description.md',
    minWords: 15,
    hint: 'done needs `description`: one paragraph of player-facing prose, three to '
        + 'six sentences, describing the game as it is now. Write it and call done '
        + 'again.',
};

export const DESCRIBE_CHANGE = {
    /* Nothing written into the checkout. The description travels in the reply
     * and reaches the pull request body from there. */
    file: null,
    minWords: 5,
    hint: 'done needs `description`: a sentence or two saying what you changed and '
        + 'why, for the pull request. Write it and call done again.',
};

export function createTools({
    gameDir, readRoots = [], runBuild, buildBudget, record = () => {},
    describe = DESCRIBE_GAME,
    /*
     * The art engine, from forge/art.js. Optional: without it request_art
     * refuses with a sentence the agent can act on, rather than the tool
     * silently not existing. A tool that is absent on some runs and present
     * on others is the worst of both -- the agent cannot tell which it is in.
     */
    art = null,
}) {
    /* What the agent has actually done, so the runner can tell a session that
     * finished from one that stopped talking. */
    const state = { builds: 0, lastBuildOk: false, done: false, description: null,
        writes: 0, art: [] };

    const note = (tool, detail, succeeded) => {
        record({ tool, detail, ok: succeeded });
        return succeeded;
    };

    /* Every handler funnels through here so a JailError becomes a tool error
     * the agent can read and retry, never an exception that kills the run. */
    const guarded = (tool, fn) => async (args) => {
        try {
            return await fn(args ?? {});
        } catch (error) {
            if (error instanceof JailError) {
                note(tool, `refused: ${error.message}`, false);
                return fail(error.message);
            }
            note(tool, `failed: ${error.message}`, false);
            return fail(`${tool} failed: ${error.message}`);
        }
    };

    const handlers = {
        read_file: guarded('read_file', ({ path }) => {
            const resolved = resolveInside([gameDir, ...readRoots], path, { what: 'read_file path' });
            const info = statSync(resolved);
            if (info.isDirectory()) {
                return fail(`${path} is a directory -- use list_files for that`);
            }
            if (info.size > MAX_READ_BYTES) {
                return fail(`${path} is ${info.size} bytes, over the ${MAX_READ_BYTES} limit`);
            }
            note('read_file', path, true);
            return ok(readFileSync(resolved, 'utf8'));
        }),

        write_file: guarded('write_file', ({ path, content }) => {
            /* gameDir ONLY -- readRoots are deliberately not passed here. */
            const resolved = resolveInside(gameDir, path, { what: 'write_file path' });
            if (typeof content !== 'string') {
                return fail('write_file needs `content` as a string');
            }
            mkdirSync(dirname(resolved), { recursive: true });
            writeFileSync(resolved, content);
            state.writes += 1;
            note('write_file', `${path} (${Buffer.byteLength(content, 'utf8')} bytes)`, true);
            return ok(`wrote ${relative(gameDir, resolved)}`);
        }),

        list_files: guarded('list_files', ({ path = '.' }) => {
            const resolved = resolveInside(gameDir, path, { what: 'list_files path' });
            const found = [];
            const walk = (dir) => {
                for (const entry of readdirSync(dir, { withFileTypes: true })) {
                    if (found.length >= MAX_LISTED) return;
                    if (entry.name.startsWith('.') || SKIP_IN_LISTING.has(entry.name)) continue;
                    const full = join(dir, entry.name);
                    if (entry.isDirectory()) {
                        walk(full);
                    } else if (!SKIP_EXTENSIONS.some((ext) => entry.name.toLowerCase().endsWith(ext))) {
                        found.push(relative(gameDir, full));
                    }
                }
            };
            walk(resolved);
            note('list_files', `${path} -> ${found.length} files`, true);
            if (found.length === 0) {
                return ok('(no files)');
            }
            /*
             * A truncated listing SAYS it was truncated. A silent cap reads as
             * "that is the whole game", and the agent would then confidently
             * conclude a file does not exist because it fell off the end.
             */
            const truncated = found.length >= MAX_LISTED
                ? `\n\n(listing stopped at ${MAX_LISTED} files -- there are more. ` +
                  'Call list_files with a subdirectory to see them.)'
                : '';
            return ok(found.sort().join('\n') + truncated);
        }),

        request_art: guarded('request_art', ({ name, kind, width, height, description }) => {
            if (art === null) {
                /*
                 * Recorded, not just returned. An unrecorded refusal is
                 * invisible: a wiring bug that left `art` null made every
                 * request_art call vanish from the log's tool table, so a
                 * whole end-to-end run looked like the agent had simply
                 * never asked for art.
                 */
                note('request_art', 'refused: no art engine configured', false);
                return fail(
                    'Art generation is not available in this run. Draw with the GRRLIB '
                    + 'primitives instead -- GRRLIB_Rectangle and GRRLIB_Circle, the way '
                    + 'every template already does.',
                );
            }

            /*
             * The agent never touches image bytes. It says what it wants in
             * words and is told the C symbol to use -- which is also the only
             * part it could get wrong, since data/<name>.png becomes
             * <name>_png through bin2s and nothing warns you if you guess.
             */
            const made = art.generate({
                gameDir,
                name,
                kind: kind ?? 'creature',
                width: width ?? 32,
                height: height ?? 32,
                description: description ?? '',
            });
            state.art.push(made.path);

            note('request_art',
                `${name} (${made.provider}${made.fellBack ? ', fell back' : ''})`, true);

            const fallbackNote = made.fellBack
                ? `\n\nNote: ${made.provider} was used because the configured provider could `
                  + `not produce it (${made.reason}). The sprite is usable; it just is not `
                  + 'from the image service.'
                : '';

            return ok(
                `Wrote data/${name}.png (${made.provider}, ${width ?? 32}x${height ?? 32}).\n\n`
                + 'To draw it:\n'
                + `  #include "${made.header}"\n`
                + '  #include "art.h"\n'
                + `  GRRLIB_texImg *tex = art_load_png(${made.symbol}, ${width ?? 32}, ${height ?? 32});\n`
                + '  sprite_draw_texture(&thing, tex);   /* each frame */\n'
                + '  art_free(tex);                      /* once, at the end */\n\n'
                + 'Load it ONCE before the frame loop -- decoding allocates, and there is no '
                + 'malloc in the frame loop on this hardware. art_load_png returns NULL if the '
                + 'texture will not draw, so keep the primitive drawing as a fallback.'
                + fallbackNote,
            );
        }),

        run_build: guarded('run_build', () => {
            if (state.builds >= buildBudget) {
                /*
                 * Refused rather than silently allowed. Without a cap the
                 * agent can compile forever; with a silent one it would never
                 * learn why the tool stopped working.
                 */
                note('run_build', `refused: budget of ${buildBudget} spent`, false);
                return fail(
                    `You have used all ${buildBudget} builds for this session. No more are ` +
                    'available. Fix what you can from the output you already have, write ' +
                    'description.md, and call done -- or remove the feature that will not ' +
                    'compile and leave the game working without it.',
                );
            }
            state.builds += 1;
            const result = runBuild();
            state.lastBuildOk = result.ok === true;
            note('run_build', `attempt ${state.builds}: ${result.ok ? 'BUILT' : 'FAILED'}`, result.ok);
            return ok(
                `${result.ok ? 'BUILD SUCCEEDED' : 'BUILD FAILED'} ` +
                `(build ${state.builds} of ${buildBudget})\n\n${result.output}`,
            );
        }),

        done: guarded('done', ({ description }) => {
            /*
             * The terminator, and the reason description.md stops being a
             * hope. On the headless path the agent is asked twice for it and a
             * truncated invocation still skips it -- which is what happened on
             * a live run. Here it is the argument of the call that ends the
             * session, so there is no path to finishing without one.
             *
             * What it ASKS FOR and whether it writes a FILE both come from
             * `describe` -- see DESCRIBE_GAME and DESCRIBE_CHANGE above.
             */
            if (typeof description !== 'string'
                || description.trim().split(/\s+/).length < describe.minWords) {
                note('done', 'refused: description too short', false);
                return fail(describe.hint);
            }
            if (describe.file) {
                writeFileSync(join(gameDir, describe.file), `${description.trim()}\n`);
            }
            state.description = description.trim();
            state.done = true;
            note('done', `${state.description.split(/\s+/).length} words`, true);
            return ok(describe.file
                ? `${describe.file} written. The run is finished; stop here.`
                : 'Recorded. The task is finished; stop here.');
        }),
    };

    return { handlers, state };
}

/*
 * The tool names, in one place, so the handler keys and the SDK allowlist
 * cannot drift apart. Getting the allowlist wrong does not error -- the tool
 * is simply never callable and nobody is told why.
 */
export const TOOL_NAMES = [
    'read_file', 'write_file', 'list_files', 'request_art', 'run_build', 'done',
];

export const TOOL_DESCRIPTIONS = {
    read_file:
        'Read a UTF-8 text file. Paths are relative to the game directory. You may also read '
        + 'the shared engine headers under ../../templates/common/ -- do that rather than '
        + 'guessing at a libogc, GRRLIB or asndlib signature.',
    write_file:
        'Write a UTF-8 text file, creating or replacing it whole. Paths are relative to the '
        + 'game directory and nothing outside it can be written. There is no partial-edit '
        + 'tool: read the file, change what you need, write the whole file back.',
    list_files:
        'List the text files in the game directory, or in one subdirectory of it. Build output '
        + 'is omitted.',
    request_art:
        'Generate a sprite image for the game. Say what you want in words; you get back a PNG '
        + 'in data/ and the C symbol to draw it with. `name` is a short lower-case identifier '
        + '(it becomes both the filename and a C symbol), `kind` is one of creature, ship, '
        + 'hazard, prop or tile, and `width`/`height` must be 8, 16, 32 or 64 -- textures must '
        + 'be power-of-two or they may draw as nothing at all. Prefer this over hand-drawing a '
        + 'character out of rectangles, but keep primitive drawing for bars, HUD and effects.',
    run_build:
        'Compile the game in the toolchain container and return the compiler output. Use this '
        + 'to check your work before finishing. The number of builds per session is limited, so '
        + 'do not call it after every small edit.',
    done:
        'Finish the run. Pass `description`: one paragraph of player-facing prose, three to six '
        + 'sentences, describing the game as it is now. This writes description.md and ends the '
        + 'session, so call it exactly once, last, after the game builds.',
};
