/*
 * gallery.js -- everything made here, filterable and sortable.
 *
 * Filtering and sorting happen in the browser over one `/api/games` call.
 * There are six games; adding query parameters and a second round trip would
 * be machinery for a list that fits on a screen, and Prompt 23 is the prompt
 * that revisits sorting properly.
 */

import { api, initChrome, makeCard, toast } from './app.js';

initChrome();

const grid = document.getElementById('grid');
const empty = document.getElementById('empty');
const byTemplate = document.getElementById('f-template');
const bySort = document.getElementById('f-sort');

let games = [];

function render() {
    const want = byTemplate.value;
    const order = bySort.value;

    const shown = games
        .filter((game) => !want || game.template === want)
        .sort((a, b) => (order === 'remixed'
            /* Ties fall back to newest, so the order is stable rather than
             * whatever the filter happened to produce. */
            ? (b.remixCount - a.remixCount) || newestFirst(a, b)
            : newestFirst(a, b)));

    grid.replaceChildren(...shown.map(makeCard));
    empty.hidden = shown.length > 0;
    if (shown.length === 0) {
        empty.textContent = want
            ? 'No games of that kind yet. '
            : 'Nothing here yet. ';
        const link = document.createElement('a');
        link.href = 'index.html';
        link.textContent = want ? 'Make one.' : 'Make the first one.';
        empty.append(link);
    }
}

/* A game with no record has no date. It sorts last rather than first, which
 * is what `listGames` already does on the server -- matching it here keeps
 * the two orders from disagreeing. */
function newestFirst(a, b) {
    if (!a.createdAt && !b.createdAt) return a.slug.localeCompare(b.slug);
    if (!a.createdAt) return 1;
    if (!b.createdAt) return -1;
    return b.createdAt.localeCompare(a.createdAt);
}

byTemplate.addEventListener('change', render);
bySort.addEventListener('change', render);

(async () => {
    try {
        ({ games } = await api('/api/games'));
    } catch (error) {
        toast(error.message);
        empty.hidden = false;
        empty.textContent = error.message;
        return;
    }
    render();
})();
