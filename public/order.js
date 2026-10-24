/*
 * order.js -- sorting and filtering the gallery, as pure functions.
 *
 * Pulled out of gallery.js so it can be tested. These three functions are the
 * only part of the gallery with any judgement in them -- the rest is appending
 * cards -- and they are exactly the part where a wrong answer is invisible:
 * a comparator that returns the wrong sign still produces a full, plausible,
 * wrongly-ordered grid.
 *
 * No DOM here, so `node --test` imports it directly. That is a hard
 * constraint rather than a preference: CI has no install step and CLAUDE.md
 * forbids adding a framework, so there is no jsdom to lean on.
 */

/** The two orders the gallery offers. */
export const SORTS = ['new', 'remixed'];

export const DEFAULT_SORT = 'new';

/*
 * A game with no record has no date. It sorts LAST rather than first, which is
 * what forge/game-json.js's listGames already does on the server -- matching
 * it here is what keeps the two orders from disagreeing, which would look
 * like the page reordering itself on reload.
 */
export function newestFirst(a, b) {
    if (!a.createdAt && !b.createdAt) {
        return a.slug.localeCompare(b.slug);
    }
    if (!a.createdAt) return 1;
    if (!b.createdAt) return -1;
    return b.createdAt.localeCompare(a.createdAt);
}

/**
 * The games in the chosen order. Does not mutate its input.
 *
 * `remixed` falls back to newestFirst on a tie rather than leaving equal
 * counts in whatever order the filter produced -- with most counts at zero
 * that fallback is doing almost all of the work, and without it the grid
 * reshuffles between renders for no visible reason.
 */
export function sortGames(games, mode = DEFAULT_SORT) {
    const order = SORTS.includes(mode) ? mode : DEFAULT_SORT;
    return [...games].sort((a, b) => (order === 'remixed'
        ? ((b.remixCount ?? 0) - (a.remixCount ?? 0)) || newestFirst(a, b)
        : newestFirst(a, b)));
}

/** Only one kind of game, or all of them when `template` is empty. */
export function filterGames(games, template) {
    if (!template) {
        return [...games];
    }
    return games.filter((game) => game.template === template);
}

/**
 * The templates actually present, sorted, with the recordless games ignored.
 *
 * Derived from the games rather than hard-coded, which is the point: the
 * filter used to list pointer-shooter, platformer and top-down as three
 * literal <option>s in gallery.html, so a fourth template would have been
 * forgeable and unfindable, and a gallery containing none of a listed kind
 * still offered it as a choice that leads to an empty grid.
 */
export function templatesOf(games) {
    const found = new Set();
    for (const game of games) {
        if (game.template) {
            found.add(game.template);
        }
    }
    return [...found].sort();
}

/**
 * Whether a lineage trail may call its last hop "the original".
 *
 * It lives in this module, with the other pure view predicates, for one
 * reason: it is a rule about COPY, and a wrong sentence is the one defect
 * nothing else here can catch. Typecheck, lint and every other test stay
 * green while the page says "a-game-that-was-deleted (gone) — the last one is
 * the original", which calls a game nobody can open the original. Left inline
 * in game.js it would have been untestable, because game.js calls
 * initChrome() at import and so cannot be loaded without a DOM.
 *
 * One hop needs no note -- "remixed from X" already says X is where it came
 * from -- and a chain whose far end is gone has no visible original to name.
 */
export function namesTheOriginal(chain) {
    return chain.length > 1 && chain[chain.length - 1].known === true;
}

/**
 * The sort and filter a URL asks for, ignoring anything it should not honour.
 *
 * A template that no game has is dropped rather than applied: a stale
 * bookmark should show the gallery, not an empty grid filtered by something
 * that is gone.
 */
export function readView(search, games) {
    const params = new URLSearchParams(search);
    const sort = params.get('sort');
    const template = params.get('template');
    const available = templatesOf(games);

    return {
        sort: SORTS.includes(sort) ? sort : DEFAULT_SORT,
        template: template && available.includes(template) ? template : '',
    };
}

/**
 * The query string for a view -- '' when it is the default.
 *
 * Empty rather than `?sort=new`, so the plain gallery URL stays plain and
 * every view has exactly one address.
 */
export function viewQuery({ sort, template }) {
    const params = new URLSearchParams();
    if (sort && sort !== DEFAULT_SORT) {
        params.set('sort', sort);
    }
    if (template) {
        params.set('template', template);
    }
    const query = params.toString();
    return query === '' ? '' : `?${query}`;
}
