/*
 * The gallery's sort, filter and URL state.
 *
 * These are the only part of the gallery with judgement in them, and the part
 * where being wrong is invisible: a comparator that returns the wrong sign
 * still produces a full, plausible, wrongly-ordered grid, and nobody looking
 * at six games can tell "most remixed" from "newest" by eye.
 *
 * The fixtures deliberately include the awkward rows the real gallery has --
 * a recordless game with no date and no template, games with equal counts,
 * and a count of zero -- because those are the cases the fallbacks exist for
 * and a fixture of three tidy games would exercise none of them.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    DEFAULT_SORT,
    SORTS,
    filterGames,
    namesTheOriginal,
    newestFirst,
    readView,
    sortGames,
    templatesOf,
    viewQuery,
} from '../../public/order.js';

function game(slug, { createdAt = null, remixCount = 0, template = 'top-down' } = {}) {
    return { slug, createdAt, remixCount, template };
}

/* Shapes taken from the real gallery: two dated games, a popular one, a tie,
 * and the committed recordless game that has neither date nor template. */
const GAMES = [
    game('alpha', { createdAt: '2026-10-01T00:00:00.000Z', remixCount: 0 }),
    game('bravo', { createdAt: '2026-10-05T00:00:00.000Z', remixCount: 3, template: 'platformer' }),
    game('charlie', { createdAt: '2026-10-03T00:00:00.000Z', remixCount: 1 }),
    game('delta', { createdAt: '2026-10-04T00:00:00.000Z', remixCount: 1, template: 'pointer-shooter' }),
    game('pong', { createdAt: null, remixCount: 0, template: null }),
];

/* ---- newestFirst ---- */

test('newest first means newest first', () => {
    assert.ok(newestFirst(
        game('a', { createdAt: '2026-10-05T00:00:00.000Z' }),
        game('b', { createdAt: '2026-10-01T00:00:00.000Z' }),
    ) < 0);
});

test('a game with no date sorts last, whichever side it is on', () => {
    /* forge/game-json.js's listGames does this on the server. Matching it is
     * what stops the page reordering itself on reload. */
    const dated = game('a', { createdAt: '2026-10-05T00:00:00.000Z' });
    const undated = game('z', { createdAt: null });
    assert.ok(newestFirst(dated, undated) < 0);
    assert.ok(newestFirst(undated, dated) > 0);
});

test('two undated games fall back to their slugs, not to chance', () => {
    assert.ok(newestFirst(game('a'), game('b')) < 0);
    assert.ok(newestFirst(game('b'), game('a')) > 0);
    assert.equal(newestFirst(game('a'), game('a')), 0);
});

/* ---- sortGames ---- */

test('the default order is newest first', () => {
    assert.deepEqual(
        sortGames(GAMES).map((g) => g.slug),
        ['bravo', 'delta', 'charlie', 'alpha', 'pong'],
    );
});

test('most remixed puts the popular one first and keeps ties stable', () => {
    /*
     * charlie and delta both have one remix. Without the newest-first
     * fallback their relative order is whatever the previous filter left
     * behind, and the grid reshuffles between renders for no visible reason.
     */
    assert.deepEqual(
        sortGames(GAMES, 'remixed').map((g) => g.slug),
        ['bravo', 'delta', 'charlie', 'alpha', 'pong'],
    );

    const reversed = sortGames([...GAMES].reverse(), 'remixed').map((g) => g.slug);
    assert.deepEqual(reversed, ['bravo', 'delta', 'charlie', 'alpha', 'pong'],
        'the same games in a different input order must give the same output');
});

test('the two orders genuinely differ on some input', () => {
    /*
     * Without this, sortGames could ignore `mode` entirely and every other
     * assertion in this file would still pass -- the fixture above happens to
     * agree between the two orders.
     */
    const games = [
        game('old-and-popular', { createdAt: '2026-01-01T00:00:00.000Z', remixCount: 9 }),
        game('new-and-ignored', { createdAt: '2026-10-10T00:00:00.000Z', remixCount: 0 }),
    ];
    assert.deepEqual(sortGames(games, 'new').map((g) => g.slug),
        ['new-and-ignored', 'old-and-popular']);
    assert.deepEqual(sortGames(games, 'remixed').map((g) => g.slug),
        ['old-and-popular', 'new-and-ignored']);
});

test('a missing remixCount counts as zero rather than sorting wildly', () => {
    const games = [{ slug: 'a', createdAt: null }, game('b', { remixCount: 1 })];
    assert.deepEqual(sortGames(games, 'remixed').map((g) => g.slug), ['b', 'a']);
});

test('an unknown sort falls back to the default instead of throwing', () => {
    /* It can arrive from a URL, so it is untrusted input. */
    assert.deepEqual(sortGames(GAMES, 'popularity').map((g) => g.slug),
        sortGames(GAMES, DEFAULT_SORT).map((g) => g.slug));
});

test('sorting does not mutate its input', () => {
    const before = GAMES.map((g) => g.slug);
    sortGames(GAMES, 'remixed');
    assert.deepEqual(GAMES.map((g) => g.slug), before);
});

test('both advertised sorts are accepted', () => {
    for (const mode of SORTS) {
        assert.equal(sortGames(GAMES, mode).length, GAMES.length, mode);
    }
});

/* ---- filterGames ---- */

test('an empty filter shows everything', () => {
    assert.equal(filterGames(GAMES, '').length, GAMES.length);
    assert.equal(filterGames(GAMES, null).length, GAMES.length);
});

test('a filter narrows to one kind', () => {
    assert.deepEqual(filterGames(GAMES, 'platformer').map((g) => g.slug), ['bravo']);
    assert.deepEqual(
        filterGames(GAMES, 'top-down').map((g) => g.slug),
        ['alpha', 'charlie'],
    );
});

test('a recordless game is in no kind, so no filter shows it', () => {
    for (const template of templatesOf(GAMES)) {
        assert.ok(!filterGames(GAMES, template).some((g) => g.slug === 'pong'), template);
    }
    assert.ok(filterGames(GAMES, '').some((g) => g.slug === 'pong'));
});

test('filtering does not mutate its input', () => {
    const before = GAMES.map((g) => g.slug);
    filterGames(GAMES, 'platformer');
    assert.deepEqual(GAMES.map((g) => g.slug), before);
});

/* ---- templatesOf ---- */

test('the kinds offered are the kinds that exist, sorted', () => {
    /*
     * The filter used to name three templates as literal <option>s in
     * gallery.html. A fourth template would have been forgeable and
     * unfindable, and a kind nobody had made was still offered as a choice
     * that leads to an empty grid.
     */
    assert.deepEqual(templatesOf(GAMES), ['platformer', 'pointer-shooter', 'top-down']);
});

test('no games means no kinds, not a hard-coded three', () => {
    assert.deepEqual(templatesOf([]), []);
    assert.deepEqual(templatesOf([game('pong', { template: null })]), []);
});

test('a template nobody has is simply absent', () => {
    const only = [game('a', { template: 'platformer' })];
    assert.deepEqual(templatesOf(only), ['platformer']);
});

/* ---- the URL ---- */

test('a bare gallery URL is the default view', () => {
    assert.deepEqual(readView('', GAMES), { sort: DEFAULT_SORT, template: '' });
    assert.deepEqual(readView('?', GAMES), { sort: DEFAULT_SORT, template: '' });
});

test('a URL round-trips through readView and viewQuery', () => {
    for (const view of [
        { sort: 'new', template: '' },
        { sort: 'remixed', template: '' },
        { sort: 'new', template: 'platformer' },
        { sort: 'remixed', template: 'top-down' },
    ]) {
        const query = viewQuery(view);
        assert.deepEqual(readView(query, GAMES), view, query || '(empty)');
    }
});

test('the default view has no query at all', () => {
    /* So the plain gallery URL stays plain and every view has one address. */
    assert.equal(viewQuery({ sort: 'new', template: '' }), '');
    assert.equal(viewQuery({ sort: DEFAULT_SORT, template: '' }), '');
});

test('a non-default view has a query', () => {
    assert.equal(viewQuery({ sort: 'remixed', template: '' }), '?sort=remixed');
    assert.equal(viewQuery({ sort: 'new', template: 'platformer' }), '?template=platformer');
    assert.equal(
        viewQuery({ sort: 'remixed', template: 'top-down' }),
        '?sort=remixed&template=top-down',
    );
});

test('a sort the gallery does not offer is ignored', () => {
    assert.equal(readView('?sort=alphabetical', GAMES).sort, DEFAULT_SORT);
    assert.equal(readView('?sort=', GAMES).sort, DEFAULT_SORT);
});

test('a template no game has is dropped rather than applied', () => {
    /*
     * A stale bookmark should show the gallery, not an empty grid filtered by
     * a kind that is gone -- which reads as a broken page rather than as an
     * out-of-date link.
     */
    assert.equal(readView('?template=side-scroller', GAMES).template, '');
    assert.equal(readView('?template=platformer', []).template, '');
    assert.equal(readView('?template=platformer', GAMES).template, 'platformer');
});

test('a URL cannot smuggle anything but a sort and a template', () => {
    const view = readView('?sort=remixed&template=platformer&evil=<script>', GAMES);
    assert.deepEqual(Object.keys(view).sort(), ['sort', 'template']);
    assert.equal(view.sort, 'remixed');
    assert.equal(view.template, 'platformer');
});

/* ---- the lineage sentence ---- */

const hop = (slug, known = true) => ({ slug, title: slug.toUpperCase(), known });

test('a single hop does not get an "original" note', () => {
    /* "Remixed from X" already says X is where it came from. */
    assert.equal(namesTheOriginal([hop('parent')]), false);
});

test('an empty chain does not get one either', () => {
    assert.equal(namesTheOriginal([]), false);
});

test('a chain ending in a game that still exists names the original', () => {
    assert.equal(namesTheOriginal([hop('middle'), hop('original')]), true);
});

test('a chain ending in a deleted game does NOT name an original', () => {
    /*
     * The copy bug this was extracted for. Rendering it anyway produced
     * "a-game-that-was-deleted (gone) — the last one is the original", which
     * calls a game nobody can open the original. Nothing else in this repo
     * catches a sentence that is merely untrue: the typecheck, the lint and
     * every other test stay green.
     */
    assert.equal(namesTheOriginal([hop('middle'), hop('deleted', false)]), false);
    assert.equal(namesTheOriginal([hop('deleted', false)]), false);
});

test('only the LAST hop decides it, not any earlier gap', () => {
    /* A missing middle is possible: the walk stops at an unknown hop, so this
     * shape would have to be constructed -- but the rule is about the far end
     * and should say so rather than about "any gone hop". */
    assert.equal(namesTheOriginal([hop('gone', false), hop('original')]), true);
});

test('a hop whose known flag is missing is not treated as known', () => {
    /* Defaulting an absent flag to true would make an older server's reply
     * name an original it never claimed existed. */
    assert.equal(namesTheOriginal([hop('a'), { slug: 'b', title: null }]), false);
});
