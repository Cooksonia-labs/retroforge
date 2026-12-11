/*
 * build-project.js -- compile a directory that is already on this machine.
 *
 * POST /api/v1/build/project {slug} or {repo}. One route, two kinds of
 * project: a forged game in `games/<slug>/`, and a connected repository's
 * clone under `workspace/`. Both are directories the server already has, and
 * both compile through the SAME leg -- `node forge/cli.js import <dir>` --
 * which is what server/build-jobs.js's `buildArgv` has always produced for
 * the upload path.
 *
 * WHY NOT POST /api/build/repo, WHICH ALREADY EXISTS AND LOOKS RIGHT. Finding
 * this out is the most valuable thing in the prompt's exploration, because
 * that route would have LOOKED like it worked.
 *
 * It takes the `owner/repo` leg, which runs `prepareClone`. On a clone that
 * already exists, prepareClone does `checkout --detach origin/<default>`,
 * `reset --hard` and `clean -fdx` -- and forge/import.js passes it no ref and
 * no branch option. So a Build button wired there would, in one request:
 *
 *   - DESTROY the uncommitted edit (`clean -fdx`), and
 *   - compile `origin/<default>` rather than the user's `agent/*` work, which
 *     is unpushed and no longer checked out.
 *
 * It would report success and build the wrong code. That is the worst
 * available failure: the user watches a green build and plays the version
 * they did not write.
 *
 * The path leg neither clones nor resets; it builds the tree as it sits. So
 * Save-then-Build is coherent -- what compiles is what is on disk and on
 * screen -- and there is no second build mechanism, no second queue and no
 * second verdict. `/api/build/repo` keeps doing what it is for: building a
 * repository from its remote, where resetting is correct.
 *
 * OWNERSHIP, NOT REACHABILITY, AND THE TWO DIFFER HERE ON PURPOSE. The Source
 * tab is readable for any game a caller can open, including a gallery game
 * they do not own -- that is the view-and-remix licence. Building is not:
 * `build.sh` writes `dist/<slug>/`, which IS the owner's download, so a
 * stranger rebuilding your game would replace the artefact people are
 * fetching. Reading is a licence question; writing over somebody's package is
 * not.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { TARGETS, readGameJson } from '../forge/game-json.js';
import { gameDir, isValidSlug } from './games.js';
import { outputDir } from './build-jobs.js';
import { canChange, canReach, ownership } from './visibility.js';
import { cloneFor } from './studio-clone.js';
import { API_CODES } from './codes.js';
import { registerStudioAskRoute } from './studio-ask.js';

/**
 * Registers POST /api/build/project.
 *
 * Called from registerBuildRoutes rather than from createApp, because
 * `remember` is a closure over that function's reclamation list and the one
 * thing this route must not do is invent a second one.
 */
export function registerProjectBuildRoute({
    app, repoRoot, auth, queue, fail, jsonBody,
    spawnBuild, remember, newBuildId, logFor, buildVerdict, linkFor, apiBase,
}) {
    app.post('/api/build/project', ...(jsonBody ? [jsonBody] : []), (req, res) => {
        const who = auth.requireUser(req, res, { scope: 'build' });
        if (!who) {
            return;
        }

        const { slug = null, repo = null, target = null } = req.body ?? {};
        if ((slug === null) === (repo === null)) {
            /*
             * Exactly one. Both is ambiguous about which directory to
             * compile and neither is a request with no subject; answering
             * either by picking a default would build something the caller
             * did not name.
             */
            fail(res, 400,
                'name exactly one project: {slug} for a forged game, or '
                + '{repo: "owner/name"} for a connected repository.',
                { code: API_CODES.BAD_REQUEST });
            return;
        }
        if (target !== null && target !== undefined && !TARGETS.includes(target)) {
            fail(res, 400, `target must be one of ${TARGETS.join(', ')}`,
                { code: API_CODES.BAD_REQUEST });
            return;
        }

        const resolved = slug === null
            ? resolveClone({ repoRoot, who, repo, res, fail })
            : resolveGame({ repoRoot, who, slug, queue, res, fail });
        if (!resolved) {
            return;
        }

        const id = newBuildId();
        const log = logFor(repoRoot, who, id);

        try {
            const { position } = queue.enqueueBuild({
                id,
                owner: who,
                target: target ?? null,
                /*
                 * Where build.sh will put the output, which it derives from
                 * the directory's BASENAME. Passed in rather than guessed at
                 * read time: `artifactsAt` is what the done event and the
                 * artefact route both resolve against.
                 */
                artifactsAt: resolved.clone ? outputDir(repoRoot, id) : join(repoRoot, 'dist', resolved.name),
                spawn: () => spawnBuild({
                    repoRoot,
                    dir: resolved.dir,
                    target: target ?? null,
                    log,
                    /* A clone's name is the repository's, which is not unique
                     * across users; see outEnv in server/build-jobs.js. */
                    outName: resolved.clone ? id : null,
                }),
                decide: buildVerdict,
            });

            /*
             * SAFE DESPITE RECLAIMING DIRECTORIES, and worth saying because
             * the opposite would be catastrophic. `remember` deletes by BUILD
             * ID -- workspace/builds/<owner>/<id>, its log, and dist/<id> --
             * none of which is this project. A game's source and a user's
             * clone are never reachable from an id, so no amount of churn
             * reclaims them. The repo leg relies on the same property; a test
             * asserts it rather than leaving it to this paragraph.
             */
            remember({ owner: who, id });

            res.status(201).json({
                id,
                position,
                /* Echoed back so a client can tell which of the two it got. */
                slug: slug ?? null,
                repo: repo ?? null,
                target: target ?? null,
                stream: linkFor(apiBase(req), `/api/build/${id}/stream`),
                build: linkFor(apiBase(req), `/api/build/${id}`),
            });
        } catch (cause) {
            fail(res, cause.status ?? 500, cause.message,
                { code: cause.code ?? API_CODES.SERVER_ERROR });
        }
    });
}

/** A forged game this caller owns. Answers and returns null when it is not. */
function resolveGame({ repoRoot, who, slug, queue, res, fail }) {
    if (typeof slug !== 'string' || !isValidSlug(slug)) {
        fail(res, 404, 'no such game', { code: API_CODES.NOT_FOUND });
        return null;
    }
    const dir = gameDir(repoRoot, slug);
    const { record } = readGameJson(dir);
    const own = ownership({ record, job: queue.job(slug) });

    /* The same two-step every owner-gated game route uses: 404 for a game
     * this caller cannot see at all, 403 for one they can see and do not own.
     * Its existence is only a secret from the first group. */
    if (!existsSync(dir) || !canReach(own, who)) {
        fail(res, 404, 'no such game', { code: API_CODES.NOT_FOUND });
        return null;
    }
    if (!canChange(own, who)) {
        fail(res, 403, own.owner === null
            /*
             * The game committed to this repository is exactly this: forged
             * before games recorded an owner, so nobody owns it and no
             * reconcile will invent one. Said plainly, because "that is not
             * your game" is misleading when the truth is that it is nobody's.
             */
            ? `"${slug}" has no owner -- it was forged before games recorded one, `
              + 'so it cannot be rebuilt from here. Forge it again to own it.'
            : 'That is not your game.', { slug, code: API_CODES.NOT_YOURS });
        return null;
    }
    return { dir, name: slug };
}

/** This caller's clone of a connected repository. */
function resolveClone({ repoRoot, who, repo, res, fail }) {
    let dir;
    try {
        /* The same lookup Studio uses, so "which directory is owner/name?" has
         * one answer. It refuses a name that is not `owner/repo` and rewrites
         * any refusal that would name an absolute server path. */
        dir = cloneFor({ repoRoot, owner: who, repo });
    } catch (cause) {
        fail(res, 400, String(cause.message ?? cause), { code: API_CODES.BAD_REQUEST });
        return null;
    }
    if (!existsSync(dir)) {
        /*
         * 400 rather than 404: the repository may well exist on GitHub and
         * this instance simply has no clone of it yet. Telling somebody "no
         * such repository" when the answer is "start a session first" sends
         * them to look in the wrong place.
         */
        fail(res, 400,
            `there is no clone of ${repo} on this server yet. Start a Studio `
            + 'session for it first, or build from the repository with '
            + '/api/v1/build/repo.',
            { code: API_CODES.BAD_REQUEST });
        return null;
    }
    return { dir, name: String(repo).split('/')[1], clone: true };
}

/**
 * Both in-place routes: build a project, and ask the agent about one.
 *
 * ONE ENTRY POINT so server/build.js has one call rather than two. They
 * belong together because they are the same shape -- a spawned process with
 * a build id, riding the build queue, writing one log, watched on one stream
 * -- and differ only in which child runs.
 */
export function registerInPlaceRoutes(deps) {
    registerProjectBuildRoute(deps);
    registerStudioAskRoute(deps);
}
