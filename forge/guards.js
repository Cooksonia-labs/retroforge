/*
 * guards.js -- the two path helpers every phase needs, in one place.
 *
 * Both were duplicated once run.js was split, which is how a helper starts
 * drifting: two copies of repoRelative() that disagree about trailing slashes
 * would make the "did the agent edit anything outside its directory" check
 * quietly wrong in one phase and right in the other.
 */

import { relative } from 'node:path';

/* game-json.js imports nothing from this file, so this is not circular. */
import { TEMPLATE_ROOTS_ALL } from './game-json.js';

/**
 * A path as `git status --porcelain` would print it: repo-relative, forward
 * slashes. Comparisons against git output depend on both.
 */
export function repoRelative(repoRoot, path) {
    return relative(repoRoot, path).split('\\').join('/');
}

/*
 * The only directory outside its own that the agent can write to.
 *
 * Its writable set is exactly `cwd` plus whatever `--add-dir` grants, and forge
 * grants one thing: templates/, so the agent can read the shared engine's
 * headers. It has no Bash and no other added directory, so it cannot touch
 * forge/, test/, docs/ or anything else -- whatever happens to those during a
 * run, it was not the agent.
 */
/*
 * Both template trees since Prompt 30, derived from forge/game-json.js rather
 * than written out, so a fourth console cannot add a tree and be missed here.
 *
 * Missing templates-ps1 would NOT have produced a false positive -- it would
 * have produced a silent false NEGATIVE, which is worse: an agent editing the
 * shared PS1 engine mid-run would have gone unnoticed, and that engine is
 * compiled into every PS1 game in the repo.
 */
export const AGENT_WRITABLE_DIRS = [...TEMPLATE_ROOTS_ALL];

/**
 * Paths the agent plausibly changed that are outside its own game directory.
 *
 * Narrowed to AGENT_WRITABLE_DIRS, and that narrowing is the point. The first
 * version compared the WHOLE repository against a baseline taken at run start,
 * which aborted a live run after eighteen minutes and blamed the agent for
 * eight files in forge/ -- edited by me, in another terminal, while the run was
 * in flight. On this machine parallel sessions are normal (CLAUDE.md says so),
 * and a forge run takes twenty minutes, so a repo-wide comparison is a
 * guaranteed false positive rather than a guard.
 *
 * Scoping it loses nothing: a path the agent could not have written is not
 * evidence about the agent. What remains -- a change under templates/ -- is
 * exactly the thing worth stopping, because the shared engine is compiled into
 * every game in the repo.
 *
 * Still baselined against the state at run start, so a templates/ change that
 * was already uncommitted before the run does not read as the agent's either.
 *
 * Returns null when either snapshot is unavailable: "cannot tell" has to stay
 * distinguishable from "nothing changed", or the guard reports green after it
 * has stopped being able to look.
 *
 * @param {{
 *   before: string[]|null, after: string[]|null, gameDirRelative: string,
 *   writableDirs?: string[],
 * }} input
 * @returns {string[]|null}
 */
export function changesOutside({
    before, after, gameDirRelative, writableDirs = AGENT_WRITABLE_DIRS,
}) {
    if (before === null || after === null) {
        return null;
    }
    const baseline = new Set(before);
    const reachable = (path) =>
        writableDirs.some((dir) => path === dir || path.startsWith(`${dir}/`));

    return after.filter(
        (path) => reachable(path)
            && !path.startsWith(`${gameDirRelative}/`)
            && !baseline.has(path),
    );
}
