/*
 * jail.js -- keeping the agent's file tools inside the directories they are
 * allowed to touch.
 *
 * This is the security boundary of the Agent SDK path, and it is the reason
 * that path is worth having. On the `claude -p` path the agent gets Claude
 * Code's built-in Read/Write/Edit plus `--add-dir templates`, which grants it
 * WRITE access to the shared engine; "stay in your own directory" is then
 * enforced after the fact by diffing `git status`. Here the check happens
 * before the write, inside forge's own tool implementations, and
 * templates/ is read-only by construction.
 *
 * THE CHECK MUST CANONICALISE, NOT JUST NORMALISE. `path.resolve` defeats
 * `..` and absolute paths, and that is where it is tempting to stop. It does
 * not defeat a symlink inside the root that points out of it -- the resolved
 * string looks fine and the write lands somewhere else entirely. So the real
 * path is resolved through symlinks.
 *
 * The wrinkle that makes it fiddly: `realpathSync` throws on a path that does
 * not exist, which is the NORMAL case for a tool creating a new file. So the
 * nearest existing ancestor is canonicalised and the remainder re-joined onto
 * it -- the ancestor is where a symlink could hide, and it is the part that
 * exists to be resolved.
 */

import { realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';

export class JailError extends Error {}

/*
 * Canonicalises as much of `target` as exists. Walks up to the nearest
 * existing ancestor, resolves THAT through symlinks, then re-joins the parts
 * that do not exist yet.
 */
function canonicalise(target) {
    const missing = [];
    let current = resolve(target);

    for (;;) {
        try {
            return join(realpathSync(current), ...missing.reverse());
        } catch (error) {
            if (error.code !== 'ENOENT') {
                throw error;
            }
            const parent = dirname(current);
            if (parent === current) {
                /* Walked to the filesystem root without finding anything that
                 * exists. Nothing to resolve; the lexical form is all there
                 * is. */
                return resolve(target);
            }
            missing.push(current.slice(parent.length + 1));
            current = parent;
        }
    }
}

/*
 * Compared with a trailing separator so a sibling whose name merely STARTS
 * with the root's name does not pass: without it, `games/foo-evil` reads as
 * inside `games/foo`, which is a real escape and an easy one to ship.
 */
function isInside(root, candidate) {
    return candidate === root || candidate.startsWith(root.endsWith(sep) ? root : root + sep);
}

/**
 * Resolves a tool-supplied path against one or more permitted roots.
 *
 * @param {string|string[]} roots absolute directory (or directories) allowed
 * @param {string} requested the path the AGENT asked for -- untrusted
 * @param {{what?: string}} [options] label for the error message
 * @returns {string} the canonical absolute path, guaranteed inside a root
 * @throws {JailError} when it resolves outside every root
 */
export function resolveInside(roots, requested, { what = 'that path' } = {}) {
    const list = (Array.isArray(roots) ? roots : [roots]).map(canonicalise);

    if (typeof requested !== 'string' || requested.trim() === '') {
        throw new JailError(`${what} is empty -- give a path relative to the game directory`);
    }

    /*
     * An absolute request is resolved as given and then checked, rather than
     * refused outright: the tool descriptions ask for relative paths, but an
     * absolute path that genuinely lands inside the game directory is not an
     * escape attempt and refusing it would just cost a turn. What matters is
     * where it ends up, not how it was spelled.
     */
    const base = list[0];
    const candidate = canonicalise(isAbsolute(requested) ? requested : join(base, requested));

    const root = list.find((r) => isInside(r, candidate));
    if (root === undefined) {
        throw new JailError(
            `${what} resolves to ${candidate}, which is outside the ` +
            `${list.length === 1 ? 'directory' : 'directories'} this tool may touch ` +
            `(${list.join(', ')}). Paths are relative to the game directory, and ` +
            'nothing above it can be reached.',
        );
    }
    if (insideGitDir(root, candidate)) {
        throw new JailError(
            `${what} is inside a .git directory. That holds the repository's own ` +
            'configuration and history, which nothing here may read or write -- ' +
            'only the files of the project itself.',
        );
    }
    return candidate;
}

/*
 * THE .git RULE, AND WHY IT IS HERE RATHER THAN IN EACH ROUTE.
 *
 * Found in the December 2026 security review, as remote code execution.
 * Studio's PUT /api/studio/file jailed its path to the clone, and .git/config
 * is inside the clone -- so a signed-in stranger could write
 * `[core] fsmonitor = "<any command>"` into it, and the commitAll that runs
 * straight after every save is a git command, which runs that command. On the
 * compose deployment the server holds the Docker socket: root on the host.
 * The agent's write_file had the same hole, reachable by a prompt injected
 * into a repository it was asked to work on.
 *
 * Every caller of resolveInside is a path an agent or a user named, and none
 * has a reason to reach a repository's own metadata -- so the rule lives in
 * the one function they all share, and a new caller gets it for nothing.
 *
 * Checked on the CANONICAL path, after symlinks: a committed symlink
 * `notes -> .git/config` canonicalises into .git and is caught. Any segment,
 * so a nested repository's .git is caught too. Case-insensitive, because on
 * macOS's default filesystem `.GIT/config` IS `.git/config`.
 */
function insideGitDir(root, candidate) {
    const rest = candidate === root ? '' : candidate.slice(root.length);
    return rest.split(/[\\/]+/).some((part) => part.toLowerCase() === '.git');
}
