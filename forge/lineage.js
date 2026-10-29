/*
 * lineage.js -- walking the `parent` pointers, and keeping remixCount honest.
 *
 * `parent` in game.json is a single upward pointer by slug, with NO
 * referential integrity: it may name a directory that was deleted, and
 * nothing stops two records pointing at each other. So every walk in here is
 * written against a hostile graph rather than a tree -- a cycle guard and a
 * depth cap, not because a person would build one, but because a person
 * editing two files by hand can.
 *
 * WHY remixCount IS RECOMPUTED AND NEVER INCREMENTED. The prompt asks for the
 * number to live on the parent's record, which means there are now two
 * representations of one fact: the children's `parent` fields, and the
 * parent's `remixCount`. Two copies of a fact drift. An `++` at the one place
 * a remix is created looks sufficient and is not -- it misses a game copied in
 * by hand, a directory deleted, a failed run, an interrupted one, and a
 * records-repaired-by-editor. So the only write in this file recomputes the
 * whole number from the `parent` fields, which makes the stored copy a cache
 * of a derivation rather than a counter with its own history. Drift is then
 * not a bug to be found later; it is unrepresentable.
 *
 * The derivation stays authoritative, and the server does not merely fall back
 * to it -- it uses it ALWAYS. The stored copy is what makes game.json
 * self-describing to somebody who cats it, and `forge recount` plus every run
 * keeps it true, but a cache must never be the thing on screen when it
 * disagrees with what it caches. So a tree forged before this field existed
 * reports the truth immediately, with no migration, and a hand-stale number
 * cannot reach a page. test/server/games.test.js pins that the two agree after
 * a reconcile, which turns rot into a red suite rather than a wrong gallery.
 */

import {
    STATUS_FAILED,
    STATUS_OK,
    TARGETS,
    VISIBILITY_LEVELS,
    listGames as listGamesOnDisk,
    writeGameJson as write,
} from './game-json.js';

/*
 * 32, and the cap matters more than the number.
 *
 * A legitimate chain is a handful of hops -- somebody remixing a remix of a
 * remix. 32 is far past anything a person builds and far short of anything
 * that hangs. The cycle guard below already stops a loop; this stops the other
 * shape, a chain long enough that walking it is the slow part of a request.
 */
export const MAX_ANCESTRY_DEPTH = 32;

/**
 * The ancestors of one game, nearest first.
 *
 * `parentBySlug` maps a slug to the slug it names as its parent (or null).
 * Only the pointers are needed, so this never touches a filesystem and never
 * needs a record -- which is what lets the server and the tests share it.
 *
 * A parent that is not a key of the map is still RETURNED, as the last
 * element, and the walk stops there. That game genuinely names it, so leaving
 * it out would be a nicer-looking lie; the caller knows which slugs exist and
 * can render a missing one as text rather than a link.
 *
 * @returns {string[]} ancestor slugs, nearest first; empty for a game with no
 *   parent, an unknown game, or one that names itself.
 */
export function ancestry(slug, parentBySlug, { maxDepth = MAX_ANCESTRY_DEPTH } = {}) {
    const chain = [];
    const seen = new Set([slug]);
    let current = slug;

    while (chain.length < maxDepth) {
        const parent = parentBySlug.get(current);
        if (!parent) {
            break;
        }
        /* A cycle, or a record naming itself. Both are reachable by editing
         * two files, and both would otherwise spin to the depth cap and
         * render the same two games forever. */
        if (seen.has(parent)) {
            break;
        }

        chain.push(parent);
        seen.add(parent);

        /* Named but unknown: nothing to read a further parent from. */
        if (!parentBySlug.has(parent)) {
            break;
        }
        current = parent;
    }

    return chain;
}

/**
 * How many games name each game as their parent.
 *
 * THE one counting rule. There used to be two -- one that counted in-flight
 * jobs and one that did not -- and they disagreed about the same game while a
 * remix was building. Callers normalise to `{slug, parent}` first so that
 * whether a row came from a record, a summary or a queued job is the caller's
 * problem and not this function's.
 *
 * @param {Array<{slug: string, parent: string|null}>} games
 * @returns {Map<string, number>} only games that have at least one child
 */
export function childCounts(games) {
    const counts = new Map();
    for (const game of games) {
        if (game.parent) {
            counts.set(game.parent, (counts.get(game.parent) ?? 0) + 1);
        }
    }
    return counts;
}

/** `listGames()` rows reduced to the two fields childCounts wants. */
export function parentPairs(games) {
    return games.map((game) => ({ slug: game.slug, parent: game.record?.parent ?? null }));
}

/** The same rows as a slug -> parent map, for ancestry(). */
export function parentMap(games) {
    return new Map(parentPairs(games).map(({ slug, parent }) => [slug, parent]));
}

/*
 * Why a record can be correct and still not be writable: `status`, plus
 * `visibility` and `owner` (Prompt 26), `target` (Prompt 29) and `costUsd` and
 * `tokens` (Prompt 28) are the fields writeGameJson VALIDATES,
 * and it throws on anything it does not recognise. A record hand-edited to
 * `status: "building"` or `visibility: "friends"` would therefore turn a
 * bookkeeping pass into a crash -- and this pass runs from the `finally` in
 * run.js, where a throw REPLACES whatever error was already propagating, so
 * the crash would hide the compiler output somebody actually needed. Skipped
 * and reported instead.
 *
 * THIS LIST MUST NAME EVERY FIELD writeGameJson REFUSES. A validated field
 * missing from here is not a missing feature, it is a crash waiting for
 * somebody to edit a file by hand.
 */
function whyNotWritable(game) {
    if (game.error) {
        return `its game.json is ${game.error}`;
    }
    if (!game.record) {
        return 'it has no game.json to store a count in';
    }
    if (game.record.status !== STATUS_OK && game.record.status !== STATUS_FAILED) {
        return `its status is ${JSON.stringify(game.record.status)}, which game.json cannot hold`;
    }
    const { visibility, owner } = game.record;
    if (visibility !== null && visibility !== undefined
        && !VISIBILITY_LEVELS.includes(visibility)) {
        return `its visibility is ${JSON.stringify(visibility)}, `
            + 'which game.json cannot hold';
    }
    if (owner !== null && owner !== undefined
        && (typeof owner !== 'string' || owner.trim() === '')) {
        return `its owner is ${JSON.stringify(owner)}, which game.json cannot hold`;
    }
    /*
     * `target` arrived in Prompt 29 and has to be here for the reason the
     * comment above gives. Note the test is NOT the `!== null && !== undefined`
     * shape its neighbours use: writeGameJson applies its default for an ABSENT
     * target only -- a parameter default does not fire for an explicit null --
     * so `"target": null` in a hand-edited file is a refusal, and this has to
     * agree with it exactly or the crash it exists to prevent comes back.
     *
     * That asymmetry is the whole difference between the two kinds of field
     * here. A game can genuinely have no owner, no visibility and no measured
     * cost; it cannot have no console.
     */
    const { target } = game.record;
    if (target !== undefined && !TARGETS.includes(target)) {
        return `its target is ${JSON.stringify(target)}, which game.json cannot hold`;
    }
    const { costUsd, tokens } = game.record;
    if (costUsd !== null && costUsd !== undefined
        && !(typeof costUsd === 'number' && Number.isFinite(costUsd) && costUsd >= 0)) {
        return `its costUsd is ${JSON.stringify(costUsd)}, which game.json cannot hold`;
    }
    if (tokens !== null && tokens !== undefined
        && !(Number.isInteger(tokens) && tokens >= 0)) {
        return `its tokens is ${JSON.stringify(tokens)}, which game.json cannot hold`;
    }
    return null;
}

/**
 * Recompute every stored remixCount from the `parent` fields and write back
 * the ones that are wrong.
 *
 * Writes only what changed. A no-op pass touches no file at all, which is what
 * makes it safe to run at the end of every remix: the atomic write is a
 * rename, and renaming every record on every run would churn mtimes the server
 * has no reason to see move.
 *
 * @returns {{written: Array<{slug: string, from: number|undefined, to: number}>,
 *            skipped: Array<{slug: string, why: string}>}}
 */
export function reconcileRemixCounts({ repoRoot, deps = {} }) {
    const listGames = deps.listGames ?? listGamesOnDisk;
    const writeGameJson = deps.writeGameJson ?? write;

    const games = listGames(repoRoot);
    const counts = childCounts(parentPairs(games));

    const written = [];
    const skipped = [];

    for (const game of games) {
        const want = counts.get(game.slug) ?? 0;
        const have = game.record?.remixCount;
        if (have === want) {
            continue;
        }

        const why = whyNotWritable(game);
        if (why) {
            /* Only worth reporting when the number it cannot store is not
             * zero. Every recordless game "has" zero already, and a listing
             * full of complaints about games with no remixes would bury the
             * one that matters. */
            if (want !== 0) {
                skipped.push({ slug: game.slug, why });
            }
            continue;
        }

        writeGameJson({ dir: game.dir, ...game.record, remixCount: want });
        written.push({ slug: game.slug, from: have, to: want });
    }

    return { written, skipped };
}

/**
 * reconcileRemixCounts, narrated, and unable to throw.
 *
 * Both properties are for one caller: the `finally` in run.js that writes the
 * record. A throw in a `finally` REPLACES whatever error was already
 * propagating, so a full disk during a bookkeeping pass would hide the
 * compiler error that actually mattered and send the reader after the wrong
 * thing. Its own failure is reported and dropped -- the same rule, and the
 * same reason, as recordGameJson next to it.
 *
 * It lives here rather than in run.js because run.js is at the repo's
 * 500-line limit and because what to SAY about a reconcile is knowledge about
 * reconciling, not about the pipeline.
 */
export function reconcileAndReport({ repoRoot, deps = {}, say }) {
    try {
        const reconcile = deps.reconcileRemixCounts ?? reconcileRemixCounts;
        const { written, skipped } = reconcile({ repoRoot, deps });

        for (const { slug, why } of skipped) {
            say(`forge: WARNING -- cannot record a remix count for "${slug}": ${why}`);
        }
        /* Only the parents, and only when a number actually moved: a line per
         * child being set to zero is noise on every single run. */
        const bumped = written.filter((entry) => entry.to > 0);
        if (bumped.length > 0) {
            const detail = bumped.map((entry) => `${entry.slug} -> ${entry.to}`).join(', ');
            say(`forge: remix count updated -- ${detail}`);
        }
        return { written, skipped };
    } catch (cause) {
        say(`forge: WARNING -- could not reconcile remix counts: ${cause.message}`);
        return { written: [], skipped: [] };
    }
}
