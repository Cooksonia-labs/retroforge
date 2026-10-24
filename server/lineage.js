/*
 * lineage.js -- how the SERVER reports ancestry and remix counts.
 *
 * Split out of games.js, which was over the repo's 500-line limit, on the
 * seam that was already there: games.js answers "what is in this directory",
 * and these two answer "how does this game relate to the others". The rules
 * below are about a RESPONSE SHAPE -- a `known` flag, a title, a count that
 * folds in jobs still running -- which is server knowledge, not something
 * forge/lineage.js's pure graph walk should carry.
 */

import { ancestry, childCounts, parentMap } from '../forge/lineage.js';

/*
 * How many games name each game as their parent.
 *
 * ONE RULE, SERVED FROM ONE PASS. There used to be two: this one, which
 * counted in-flight jobs, and a remixCountFor() that re-read every record and
 * did not -- so GET /api/games and GET /api/games/:slug reported different
 * numbers for the same game for as long as a remix was building. Whichever a
 * person happened to be looking at was the one that looked broken.
 *
 * DERIVED, even though Prompt 23 also stores it. The stored copy on the record
 * is what makes game.json self-describing to anyone who cats it, and every run
 * plus `forge recount` keeps it true -- but a cache that disagrees with the
 * thing it caches must not be the one on screen. Deriving costs nothing here:
 * these rows have already been read, and the detail endpoint needs the same
 * listing for its lineage walk anyway. test/server/games.test.js pins that the
 * two agree after a remix, so a stored number rotting is a red suite rather
 * than a wrong gallery.
 *
 * Two things it genuinely cannot see, both acceptable: a child whose own
 * record is unreadable reports `parent: null` and goes uncounted, and a
 * `parent` may name a directory that no longer exists, which simply counts
 * toward nothing.
 */
export function withRemixCounts(games) {
    const counts = childCounts(games);
    return games.map((game) => ({ ...game, remixCount: counts.get(game.slug) ?? 0 }));
}

/*
 * The chain above one game, nearest first, as rows a page can render.
 *
 * `known` is the whole reason this is not just a list of slugs. `parent` has
 * no referential integrity -- the directory it names can be deleted -- and a
 * client that linked to a missing one would offer a click that 404s. So the
 * walk reports what the records say and this marks which of it still exists;
 * the page links the known hops and shows the rest as plain text.
 *
 * `title` is null for a recordless or deleted game. The client falls back to
 * the slug, the same way it does everywhere else.
 */
export function lineageOf(slug, onDisk, extraPointers = []) {
    const pointers = parentMap(onDisk);
    for (const { slug: from, parent } of extraPointers) {
        /*
         * `!pointers.get(from)` rather than `!pointers.has(from)`: a game
         * being built right now IS in the on-disk listing, with a record of
         * null and therefore a parent of null, so a has() check would find the
         * key and keep the null. The useful pointer is the one from the job.
         */
        if (parent && !pointers.get(from)) {
            pointers.set(from, parent);
        }
    }
    const titles = new Map(onDisk.map((game) => [game.slug, game.record?.title ?? null]));

    return ancestry(slug, pointers).map((ancestor) => ({
        slug: ancestor,
        title: titles.get(ancestor) ?? null,
        known: titles.has(ancestor),
    }));
}
