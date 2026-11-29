/*
 * download.js -- the only place this package writes to somebody's disk.
 *
 * Every other tool here spends the owner's quota or changes a record on the
 * server. This one takes a path FROM A MODEL and creates a file at it, which
 * is a different kind of power and gets a different kind of care.
 *
 * TWO INDEPENDENT RULES, because each catches what the other cannot:
 *
 *   1. THE NAME IS MATCHED THEN REBUILT. cli/new.js's packageFileName and
 *      the idiom server/games.js and server/files.js both use. The server
 *      is not an attacker; this still removes a whole class, because the
 *      filename arrives inside a JSON field and a `download` of
 *      "/downloads/../../../.ssh/authorized_keys" must write nothing.
 *
 *   2. THE DESTINATION MUST BE INSIDE AN ALLOWED ROOT, and the check is
 *      made against the REAL path of the parent directory, not the one that
 *      was typed. `resolve()` alone is satisfied by `./out` when `./out` is
 *      a symlink to `/`, and a containment check that a symlink defeats is
 *      a containment check that reports success. The parent is realpath'd
 *      when it exists, and the nearest existing ancestor when it does not.
 *
 * AND IT NEVER OVERWRITES BY DEFAULT. A model retrying a tool call -- which
 * is the normal response to any ambiguous result -- must not be able to
 * destroy a file by repeating itself. `overwrite: true` is the person's
 * decision to make, so it is a parameter rather than a heuristic.
 *
 * THE ROOTS COME FROM THE CLIENT WHEN IT OFFERS THEM. MCP has a `roots`
 * capability: the host tells the server which directories the user approved.
 * When it is advertised, those are the bounds. When it is not, the bound is
 * the process's own working directory -- which, for a server the client
 * spawned, is the project the person is sitting in.
 */

import { createWriteStream, existsSync, mkdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';

import { McpServerError } from './errors.js';

/** cli/new.js's PACKAGE_NAME, and for its reasons. */
const PACKAGE_NAME = /^[a-z0-9][a-z0-9.-]{0,79}$/;

/**
 * The filename to write a download to, or null if it is not one of ours.
 *
 * @param {string} url the `download` field of a game record
 * @param {string} slug the game it is supposed to belong to
 */
export function packageFileName(url, slug) {
    if (typeof url !== 'string' || url === '') {
        return null;
    }
    /* Only the last segment, and only if it survives the pattern. A leading
     * directory, a query string or an absolute URL all reduce to this. */
    const name = basename(url.split('?')[0].split('#')[0]);
    if (!PACKAGE_NAME.test(name)) {
        return null;
    }
    /* And it must belong to the game that was asked for, so a mis-routed
     * response cannot overwrite a different game's package. */
    if (typeof slug === 'string' && slug !== '' && !name.startsWith(slug)) {
        return null;
    }
    return name;
}

/**
 * The deepest ancestor of `path` that exists.
 *
 * Needed because realpath throws on a path that is not there yet, and the
 * normal case is writing into a directory this call is about to create.
 * Walking up until something exists gives a real path to anchor against.
 */
function nearestExisting(path) {
    let at = path;
    for (;;) {
        if (existsSync(at)) {
            return at;
        }
        const up = dirname(at);
        if (up === at) {
            /* Reached the filesystem root without finding anything, which
             * on a real system does not happen -- but a loop with no exit
             * is worse than a branch that never runs. */
            return at;
        }
        at = up;
    }
}

/** Is `child` inside `root`, both already real and absolute? */
function within(child, root) {
    return child === root || child.startsWith(root.endsWith(sep) ? root : root + sep);
}

/**
 * Where a package is allowed to land, or a refusal naming why not.
 *
 * Pure apart from reading the filesystem: it creates nothing. The caller
 * makes the directory, so a refused destination leaves no trace.
 *
 * @param {{dest?: string|null, filename: string, cwd?: string,
 *          roots?: string[]}} options
 * @returns {string} an absolute path to write
 */
export function resolveDest({
    dest = null,
    filename,
    cwd = process.cwd(),
    roots = null,
}) {
    if (typeof filename !== 'string' || filename === '' || basename(filename) !== filename) {
        throw new McpServerError(
            `"${filename}" is not a package file name, so there is nothing safe `
            + 'to write. Nothing was downloaded.',
        );
    }

    /*
     * The bounds. A client that advertised roots has told us what the user
     * approved and that list is authoritative; otherwise the working
     * directory is the only thing this process can claim consent for.
     */
    const bounds = (Array.isArray(roots) && roots.length > 0 ? roots : [cwd])
        .map((root) => realpathSync(nearestExisting(resolve(root))));

    const asked = dest === null || dest === ''
        ? join(cwd, filename)
        : resolve(cwd, dest);

    /*
     * A destination that is an existing DIRECTORY means "put it in here",
     * which is what somebody passing `dest: "./downloads"` means and what
     * every other download tool does.
     */
    const target = existsSync(asked) && statSync(asked).isDirectory()
        ? join(asked, filename)
        : asked;

    const parent = dirname(target);
    const realParent = realpathSync(nearestExisting(parent));

    if (!bounds.some((root) => within(realParent, root))) {
        throw new McpServerError(
            `"${dest ?? filename}" resolves to ${target}, which is outside `
            + `${bounds.length === 1 ? 'the working directory' : 'every directory this client approved'} `
            + `(${bounds.join(', ')}). Pass a dest inside it, or download it `
            + 'yourself from the URL in the game record.',
        );
    }

    /*
     * The final segment is checked separately. `dest: "./sub/../../evil.zip"`
     * is caught by the parent check above, but `dest: "out/"` with a
     * filename that somehow escaped rebuilding would not be -- and the two
     * assertions together are cheaper than reasoning about whether one
     * implies the other.
     */
    if (basename(target) !== basename(target).replace(/[/\\]/g, '')) {
        throw new McpServerError(`"${target}" is not a file path this will write.`);
    }

    return target;
}

/**
 * Streams a response body to a file.
 *
 * Streamed rather than buffered because a PSP package is a megabyte today
 * and a disc image is hundreds, and `await pipeTo` resolving is the only
 * honest "it finished" -- the next thing anybody does with this file is
 * unzip it. cli/new.js's fetchPackage, with the overwrite guard added:
 * there, the person chose the output directory; here a model did.
 */
export async function writeStream({ response, target, overwrite = false }) {
    if (existsSync(target) && overwrite !== true) {
        throw new McpServerError(
            `${target} already exists and nothing was written. Pass `
            + 'overwrite: true to replace it, or a different dest.',
        );
    }

    mkdirSync(dirname(target), { recursive: true });

    const file = createWriteStream(target);
    await response.body.pipeTo(new WritableStream({
        write(chunk) {
            return new Promise((done, failed) => {
                file.write(chunk, (error) => (error ? failed(error) : done()));
            });
        },
        close() {
            return new Promise((done) => file.end(done));
        },
        abort(reason) {
            file.destroy(reason);
        },
    }));

    return { path: target, bytes: statSync(target).size };
}

/** An absolute path from a `file://` root URI, or null for anything else. */
export function rootToPath(uri) {
    if (typeof uri !== 'string' || !uri.startsWith('file://')) {
        return null;
    }
    try {
        const path = decodeURIComponent(new URL(uri).pathname);
        return isAbsolute(path) ? path : null;
    } catch {
        return null;
    }
}
