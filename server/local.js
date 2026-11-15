/*
 * local.js -- the scaffold a `forge new --local` run is handed.
 *
 * Prompt 44's third mode runs the agent on the user's own machine, so the
 * client needs the two things it cannot work out for itself: the PROMPT forge
 * would have given the agent, and the FILES forge would have put in front of
 * it. Both live here, and both are read from the same places a server-side
 * forge reads them -- `prepareFromTemplate` picks the template, copies it and
 * renames it, exactly as `POST /api/forge` does.
 *
 * THE SERVER IS THE SOURCE OF TRUTH FOR PROMPTS, AND IT HAS TO BE. `cli/`
 * imports Node builtins and its own siblings only -- enforced by a source scan
 * in test/cli/imports.test.js, because the published package has to run on a
 * machine with nothing but Node -- so it cannot read forge/instructions.js. A
 * copy of the prompt in the client would be a second prompt, drifting from the
 * first, and the drift would show up as "the local mode writes worse games"
 * with nothing to point at.
 *
 * NOTHING IS WRITTEN INTO THE REPO. A local run must not leave a
 * half-finished `games/<slug>` behind on the server for work happening on
 * somebody else's computer: `prepareFromTemplate` takes a `gamesRoot`, this
 * passes it a temp tree, reads the files back out and deletes it.
 *
 * AND THE SHARED ENGINE TRAVELS WITH THE GAME, which is the part a reader
 * would not predict. The instructions tell the agent to read
 * `../../templates/common/` "for every signature you use", and CLAUDE.md makes
 * that a hard rule: "Never code against a libogc/GRRLIB/SDK API from memory
 * ... An invented function signature that happens to compile is worse than one
 * that does not." An agent on a laptop with no checkout has nothing to read,
 * so the headers come down with the scaffold. They are also what the upload
 * needs to COMPILE -- see server/manifest.js on why the project is named
 * rather than flattened.
 */

import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix, sep } from 'node:path';

import { TARGETS, TARGET_DEFAULT } from '../forge/game-json.js';

/** Thrown for a request this cannot scaffold. */
export class LocalError extends Error {
    constructor(message, { status = 400 } = {}) {
        super(message);
        this.status = status;
    }
}

/**
 * The consoles whose shared layer is found at `../common`.
 *
 * READ OFF THE MAKEFILES, not decided here. The devkitPPC trees say
 *
 *     COMMON := $(firstword $(wildcard ../common ../../templates/common))
 *
 * and every other tree says
 *
 *     SHARED := $(firstword $(wildcard ../../templates ../templates))
 *     COMMON := $(SHARED)/common
 *
 * so the two groups want the engine in two different places relative to the
 * game. test/server/local.test.js greps the Makefiles and fails if this list
 * stops matching them -- the list decides how early a mistake is caught, never
 * what is true.
 */
export const SIBLING_COMMON_TARGETS = Object.freeze(['wii', 'gc']);

/**
 * Where the shared sources go, relative to the directory HOLDING the game.
 *
 * The non-devkitPPC trees need two things rather than one, and the second is
 * easy to miss: their own `source/` is console-specific, and the actual game
 * logic is staged at build time out of `$(SHARED)/top-down/source`. A payload
 * with only `templates/common` would scaffold, hand the agent the engine
 * headers, and then fail the build on files nobody mentioned.
 *
 * @param {string} target
 * @returns {Array<{from: string, to: string}>} repo-relative source, payload path
 */
export function sharedFilesFor(target) {
    if (SIBLING_COMMON_TARGETS.includes(target)) {
        return [{ from: join('templates', 'common'), to: 'common' }];
    }
    return [
        { from: join('templates', 'common'), to: join('templates', 'common') },
        {
            /* `top-down` is hard-coded in those Makefiles' staging loop, not
             * derived from the game's own template, so it is hard-coded here
             * too rather than guessed from `pick.name`. */
            from: join('templates', 'top-down', 'source'),
            to: join('templates', 'top-down', 'source'),
        },
    ];
}

/** Every file under a directory, as payload-relative paths. */
function filesUnder(root, prefix, { skip = () => false } = {}) {
    const found = [];
    const walk = (at, rel) => {
        for (const entry of readdirSync(at, { withFileTypes: true }).sort(
            (a, b) => a.name.localeCompare(b.name),
        )) {
            const full = join(at, entry.name);
            const next = rel === '' ? entry.name : `${rel}/${entry.name}`;
            if (skip(next, entry)) {
                continue;
            }
            if (entry.isDirectory()) {
                walk(full, next);
            } else if (entry.isFile()) {
                found.push({
                    /*
                     * POSIX separators, always. This is a wire format, and the
                     * server may be a different platform from the client --
                     * server/manifest.js's `safePath` refuses a backslash for
                     * exactly that reason, so emitting one here would make a
                     * payload the upload route rejects.
                     */
                    path: prefix === '' ? next : posix.join(prefix, next),
                    base64: readFileSync(full).toString('base64'),
                    ...(statSync(full).mode & 0o100 ? { mode: 0o755 } : {}),
                });
            }
            /* Anything else -- a symlink, a socket -- is not source and is
             * left out rather than followed. */
        }
    };
    walk(root, '');
    return found;
}

/*
 * What never travels. `build/` is objects from somebody else's machine and
 * `dist/` is artefacts; both would be uploaded back and compiled over. The
 * same four names server/manifest.js refuses, so a payload this builds can
 * always be uploaded by the route that receives it.
 */
const SKIP = new Set(['build', 'dist', '.git', 'node_modules']);

/**
 * A target this can scaffold, or a refusal naming the set.
 *
 * Absent is the default, matching `POST /api/forge`. An unknown value is
 * refused rather than defaulted: a misspelled console would hand somebody the
 * wrong template tree and the mistake would not surface until the build.
 */
export function requireLocalTarget(target) {
    if (target === undefined || target === null || target === '') {
        return TARGET_DEFAULT;
    }
    if (typeof target !== 'string' || !TARGETS.includes(target)) {
        throw new LocalError(
            `"${target}" is not a console this builds for. Valid: ${TARGETS.join(', ')}.`,
        );
    }
    return target;
}

/**
 * Everything a local run needs, as one JSON-able object.
 *
 * `prepare` is injected so this can be driven without the real template trees;
 * `scratchRoot` so a test can see what was written and that it was removed.
 *
 * @param {{prompt: string, repoRoot: string, target?: string|null,
 *          template?: string|null, prepare: Function, deps: object,
 *          scratchRoot?: string}} input
 */
export function scaffoldForLocal({
    prompt,
    repoRoot,
    target = null,
    template = null,
    prepare,
    deps,
    scratchRoot = tmpdir(),
}) {
    if (typeof prompt !== 'string' || prompt.trim() === '') {
        throw new LocalError('a prompt is required: {"prompt": "a lone diver ..."}');
    }
    const console_ = requireLocalTarget(target);

    const scratch = mkdtempSync(join(scratchRoot, 'retroforge-local-'));
    try {
        const prepared = prepare({
            prompt,
            repoRoot,
            options: { target: console_, template },
            deps,
            /* Silent. `prepareFromTemplate` narrates to a terminal, and this
             * is a request handler -- the narration goes to the client as
             * fields instead. */
            say: () => {},
            gamesRoot: scratch,
        });

        const gameFiles = filesUnder(prepared.gameDir, prepared.slug, {
            skip: (rel) => SKIP.has(rel.split('/')[0]),
        });
        if (gameFiles.length === 0) {
            throw new LocalError(
                'the template produced no files, which is a bug on this server '
                + 'rather than a problem with the request.',
                { status: 500 },
            );
        }

        const shared = [];
        for (const { from, to } of sharedFilesFor(console_)) {
            const at = join(repoRoot, from);
            if (!existsSync(at)) {
                throw new LocalError(
                    `this server cannot hand out a ${console_} scaffold: ${from} `
                    + 'is missing from its checkout.',
                    { status: 500 },
                );
            }
            shared.push(...filesUnder(at, to.split(sep).join('/'), {
                skip: (rel) => SKIP.has(rel.split('/')[0]),
            }));
        }

        return {
            slug: prepared.slug,
            title: prepared.title,
            target: console_,
            template: prepared.template,
            /*
             * The directory the client creates and the agent works in, and the
             * one it names back in the upload's `project`. Equal to the slug
             * today; sent explicitly because the upload route reads it as a
             * path and the client should not have to know they are the same.
             */
            project: prepared.slug,
            instructions: prepared.instructions,
            /*
             * THE SAME BYTES THE SERVER'S OWN AGENT GETS, read from disk here
             * rather than described. forge/exec.js passes this file by PATH and
             * logs its sha256; a local run cannot be handed a path, so it is
             * handed the content and the same sha256 to compare.
             */
            systemPrompt: readFileSync(
                join(repoRoot, 'forge', 'system-prompt.md'), 'utf8',
            ),
            systemPromptSha256: prepared.systemPrompt?.sha256 ?? null,
            files: [...gameFiles, ...shared],
        };
    } finally {
        /* The scratch tree is this server's, and it is gone whatever happened
         * -- including when the template copy threw half way. */
        rmSync(scratch, { recursive: true, force: true });
    }
}
