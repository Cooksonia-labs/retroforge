/*
 * studio-clone.js -- finding, jailing and reading inside one user's clone.
 *
 * SPLIT OUT OF studio.js when Prompt 47 added file reading and writing and
 * pushed it to 536 lines, over the repo's ~500 guideline. The seam is the one
 * that was already there: everything here answers "which directory is this,
 * and is this path inside it", and nothing here knows about HTTP.
 *
 * THE JAIL IS THE REASON TO KEEP THESE TOGETHER. `resolveInside`
 * canonicalises through symlinks, so a link planted inside a clone pointing
 * at /etc cannot be followed -- and `refuseOutside` exists because
 * resolveInside names ABSOLUTE SERVER PATHS in its message, which must never
 * reach a client. Routes that resolved a path two different ways would be how
 * a traversal reaches the writing half only, so both file routes go through
 * `studioFile` and get the same treatment by construction.
 *
 * Moved verbatim apart from the exports.
 */

import { join } from 'node:path';

import { resolveInside } from '../forge/jail.js';
import { cloneDirFor } from '../forge/repo-task.js';

export class StudioRequestError extends Error {}

/*
 * A refusal that is about the REPOSITORY rather than the request: HEAD is
 * detached, or on the default branch, or on a branch that is not `agent/*`.
 *
 * Its own class because it is its own HTTP answer -- 409 with BRANCH_REFUSED,
 * not 400 with BAD_REQUEST. The client sent a perfectly good request and the
 * state on disk forbids it, which is a different thing to tell a user and
 * sometimes a fixable one.
 */
export class StudioBranchError extends Error {}

/*
 * The biggest file the editor will open or accept. Two megabytes is far above
 * any source file and far below anything that would hold the process, which
 * reads and writes synchronously like every other file route in this server.
 */
export const MAX_FILE_BYTES = 2 * 1024 * 1024;

/*
 * A jail refusal, with the server's filesystem left out of it.
 *
 * resolveInside names both resolved paths in its message, which is exactly
 * right for an agent tool -- the agent is inside the sandbox and the absolute
 * path is the most useful thing it can be told. It is wrong HERE: these
 * responses go to a browser, and handing any signed-in user the instance's
 * directory layout is a disclosure the panel gets nothing from. Caught live,
 * by reading what a traversal attempt actually returned rather than only its
 * status code.
 *
 * The offending INPUT is still named, because a refusal nobody can act on is
 * a dead end -- it is the one part of the message the caller already knows.
 */
export function refuseOutside(what, input) {
    return new StudioRequestError(
        `${what} "${input}" is outside this project`,
    );
}

/**
 * The clone directory for a request, or a refusal naming what was wrong.
 *
 * `cloneDirFor` throws for a name that is not `owner/repo`, for an owner id
 * with no usable characters, and for `.`/`..` components -- all of which are
 * client mistakes rather than server faults, so they become 400s carrying the
 * message rather than a 500 carrying nothing.
 */
export function cloneFor({ repoRoot, owner, repo }) {
    if (typeof repo !== 'string' || repo.trim() === '') {
        throw new StudioRequestError('name a repository as ?repo=owner/name');
    }
    try {
        return cloneDirFor({
            workspaceRoot: join(repoRoot, 'workspace'),
            owner,
            fullName: repo.trim(),
        });
    } catch (cause) {
        /*
         * cloneDirFor's own refusals are about the NAME ("...is not a
         * repository name of the form owner/repo") and are safe to forward.
         * Its last step is a resolveInside, though, which names absolute
         * paths -- reachable via a symlink planted under workspace/ -- so
         * anything mentioning the root is replaced rather than forwarded.
         */
        const message = String(cause.message ?? '');
        throw message.includes(repoRoot)
            ? refuseOutside('the repository', String(repo).trim())
            : new StudioRequestError(message);
    }
}

/**
 * The clone, the resolved file and the path as asked -- for both file routes.
 *
 * ONE FUNCTION SO THE TWO ROUTES CANNOT DISAGREE. A read that jails one way
 * and a write that jails another is how a traversal reaches the writing half
 * only, which is the half that matters. `from` lets PUT take its parameters
 * from the body while GET takes them from the query; everything after that is
 * identical by construction rather than by review.
 */
export function studioFile({ repoRoot, who, req, from = null }) {
    const source = from ?? req.query;
    const dir = cloneFor({ repoRoot, owner: who, repo: source?.repo });
    const asked = typeof source?.path === 'string' ? source.path.trim() : '';
    if (asked === '') {
        throw new StudioRequestError('name a file as path=');
    }
    let file;
    try {
        /* The enforcement, and the same call the listing and plan routes
         * make: it canonicalises through symlinks, so a link planted inside
         * the clone pointing at /etc cannot be followed. */
        file = resolveInside(dir, asked, { what: 'the file path' });
    } catch (cause) {
        /* The .git refusal (forge/jail.js) names no server path, so it can
         * say what it is rather than "outside this project". */
        if (String(cause?.message ?? '').includes('inside a .git directory')) {
            throw new StudioRequestError(
                `"${asked}" is inside the repository's .git directory, which Studio does not open or save`,
            );
        }
        /* Rewritten rather than forwarded -- resolveInside names absolute
         * server paths in its message. */
        throw refuseOutside('the file path', asked);
    }
    return { dir, file, wanted: asked };
}
