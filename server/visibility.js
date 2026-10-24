/*
 * visibility.js -- who may see which game, and nothing else.
 *
 * THE one rule, in one module, for the same reason childCounts() is "THE one
 * counting rule": there were once two remix counts that disagreed about the
 * same game, and whichever a person happened to be looking at was the one that
 * looked broken. A disagreement between two visibility checks is worse than a
 * wrong number -- it is a private game on somebody else's screen -- so every
 * surface asks these functions rather than re-deriving the rule from the three
 * level names.
 *
 * TWO PREDICATES, NOT ONE, because "can this appear in the gallery" and "can
 * this be opened by its slug" are genuinely different questions and `unlisted`
 * exists precisely to answer them differently. Collapsing them into one
 * `canSee` is the bug this file is shaped to prevent: it would either leak
 * unlisted games into the listing or make a shared link 404.
 *
 * WHAT A MISSING FIELD MEANS. An absent `visibility` reads as "public" and an
 * absent `owner` as unowned -- see docs and the plan for why, but the short
 * version is that the only game in a fresh clone has no game.json at all and
 * cannot be given one, it is readable by anyone who runs `git clone` today,
 * and calling it private would be a fiction about a file in version control.
 * "Private by default" is a rule about what a NEW forge chooses, and that
 * default lives at the forge-time seam, not here.
 */

/** The three levels, in increasing order of exposure. */
export const VISIBILITY = ['private', 'unlisted', 'public'];

/**
 * What a new forge gets when the caller does not choose.
 *
 * The prompt's words are "chosen at forge time, PRIVATE BY DEFAULT", so this
 * is the forge-time default and deliberately NOT what a record missing the
 * field reads as.
 */
export const DEFAULT_VISIBILITY = 'private';

/**
 * What a record written before this field existed reads as.
 *
 * Distinct from DEFAULT_VISIBILITY on purpose: one is a choice being made, the
 * other is a fact about data that already exists and is already world-readable.
 * Conflating them would retroactively hide every game anyone has already
 * forged, and would make the gallery's only committed game vanish -- the first
 * time any code here removed a game from the listing, against list.js's stated
 * purpose that "the listing is how somebody finds out something is broken".
 */
export const LEGACY_VISIBILITY = 'public';

export function isVisibility(value) {
    return typeof value === 'string' && VISIBILITY.includes(value);
}

/**
 * A row's owner and visibility, whatever kind of row it is.
 *
 * THE RECORD FIRST, THEN THE JOB -- the same precedence gameSummary() uses and
 * for the same reason. game.json is written LAST, so for the whole of a build
 * (up to twenty minutes) the directory exists and the record does not. Reading
 * only the record there would report a private game as unowned, which this
 * file's rules would then read as legacy-public: the game would be world-
 * readable for exactly as long as somebody was watching it being made.
 *
 * Callers normalise first so that whether a row came from a record, a summary
 * or a queued job is the caller's problem and not the rules'.
 *
 * @param {{record?: object|null, job?: object|null}} row
 * @returns {{owner: string|null, visibility: string}}
 */
export function ownership({ record = null, job = null } = {}) {
    const owner = record?.owner ?? job?.owner ?? null;
    const claimed = record?.visibility ?? job?.visibility ?? null;
    return {
        owner: typeof owner === 'string' && owner !== '' ? owner : null,
        /*
         * An unrecognised level is treated as private rather than refused.
         * This is a read path -- a hand-edited `visibility: "friends"` must
         * not take down the gallery -- and of the two ways to be wrong about
         * a value nobody can interpret, showing it to nobody is the safe one.
         * The write paths refuse it loudly; see queue.js and game-json.js.
         */
        visibility: isVisibility(claimed)
            ? claimed
            : (claimed === null ? LEGACY_VISIBILITY : 'private'),
    };
}

/**
 * May this viewer open this game by its slug?
 *
 * `unlisted` is yes here and no in canList: that pair IS the definition of
 * unlisted, and it is why there are two functions.
 *
 * @param {{owner: string|null, visibility: string}} game normalised by ownership()
 * @param {string|null} viewer the signed-in user's id, or null for a stranger
 */
export function canReach(game, viewer) {
    const { owner, visibility } = game;
    if (visibility === 'public' || visibility === 'unlisted') {
        return true;
    }
    /* private. An unowned private game is reachable by nobody, which is
     * unrepresentable today -- nothing writes one -- but is the right answer
     * if a record is ever hand-edited into that state. */
    return owner !== null && viewer !== null && owner === viewer;
}

/**
 * May this game appear in a listing?
 *
 * Public, or mine. "The gallery lists public games only" is about not leaking
 * other people's games; read as excluding my own private games too it would
 * leave a user no way to reach a game they just made, which is not a product.
 * So: strangers see public, and you additionally see yours.
 */
export function canList(game, viewer) {
    const { owner, visibility } = game;
    if (visibility === 'public') {
        return true;
    }
    return owner !== null && viewer !== null && owner === viewer;
}

/**
 * May this viewer change this game's visibility?
 *
 * Owner only, and an unowned game can therefore never be changed. That is the
 * correct answer for the one committed game: it has no record to hold the
 * field and is public by construction.
 */
export function canChange(game, viewer) {
    const { owner } = game;
    return owner !== null && viewer !== null && owner === viewer;
}

/**
 * Filter rows for a listing.
 *
 * Takes rows that still carry `record`/`job` so the normalisation happens here
 * rather than at four call sites that could each get it subtly different.
 *
 * @param {Array<{record?: object|null, job?: object|null}>} rows
 * @param {string|null} viewer
 */
export function visibleTo(rows, viewer) {
    return rows.filter((row) => canList(ownership(row), viewer));
}
