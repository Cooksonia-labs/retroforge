/*
 * gallery.js -- everything made here, filterable, sortable, and linkable.
 *
 * Filtering and sorting happen in the browser over one `/api/games` call. The
 * list fits on a screen, so query parameters and a second round trip would be
 * machinery for nothing -- but the VIEW is now in the URL, which is a
 * different thing from paging on the server: a sorted, filtered gallery is a
 * link somebody can send, and reloading it does not throw the view away.
 *
 * The judgement lives in order.js, which has no DOM in it and is tested.
 * What is left here is appending cards and wiring three controls.
 */

import { api, initChrome, makeCard, postJson, templateWords, toast } from './app.js';
import {
    DEFAULT_SORT, filterGames, readView, sortGames, templatesOf, viewQuery,
} from './order.js';

initChrome();

const grid = document.getElementById('grid');
const empty = document.getElementById('empty');
const byTemplate = document.getElementById('f-template');
const bySort = document.getElementById('f-sort');
const surprise = document.getElementById('surprise');
const surpriseNote = document.getElementById('surprise-note');

let games = [];

/*
 * The template filter's options come from the games, not from a hard-coded
 * list. gallery.html used to name the three templates as literal <option>s,
 * which meant a fourth would be forgeable and unfindable -- and a kind of game
 * nobody has made yet was still offered as a choice that leads to an empty
 * grid.
 */
function fillTemplates(selected) {
    const options = [['', 'All kinds'], ...templatesOf(games).map((name) => [name, templateWords(name)])];
    byTemplate.replaceChildren(...options.map(([value, text]) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = text;
        option.selected = value === selected;
        return option;
    }));
}

function render({ remember = true } = {}) {
    const view = { sort: bySort.value, template: byTemplate.value };
    const shown = sortGames(filterGames(games, view.template), view.sort);

    grid.replaceChildren(...shown.map(makeCard));
    empty.hidden = shown.length > 0;
    if (shown.length === 0) {
        empty.textContent = view.template
            ? 'No games of that kind yet. '
            : 'Nothing here yet. ';
        const link = document.createElement('a');
        link.href = 'index.html';
        link.textContent = view.template ? 'Make one.' : 'Make the first one.';
        empty.append(link);
    }

    if (remember) {
        /*
         * replaceState, not pushState: changing the sort is not somewhere you
         * navigated TO, and filling the back button with eight views of one
         * page makes leaving the gallery take eight presses.
         */
        history.replaceState(null, '', `gallery.html${viewQuery(view)}`);
    }
}

/*
 * A random game, a random twist, and straight to the build theatre.
 *
 * The pairing is shown in words before anything streams, because a button
 * that silently starts a twenty-minute build is a button nobody presses
 * twice. Everything the server refuses comes back as a sentence; the two
 * no-pick cases say different things, and both are worth reading, so they go
 * next to the button rather than into a toast that disappears.
 */
async function rollSurprise() {
    surprise.disabled = true;
    surpriseNote.hidden = false;
    surpriseNote.textContent = 'Picking a game and a twist…';

    try {
        const body = await postJson('/api/surprise', {});
        const name = body.parentTitle ?? body.parent;
        surpriseNote.textContent = `Making ${name} — ${body.mutation.label.toLowerCase()}…`;
        /* The home page is where a build is watched. One build theatre, not
         * two -- the same hand-off the remix box on a game page uses. */
        location.href = `index.html?watch=${encodeURIComponent(body.slug)}`;
    } catch (error) {
        surprise.disabled = false;
        surpriseNote.textContent = error.message;
        toast(error.message);
    }
}

byTemplate.addEventListener('change', () => render());
bySort.addEventListener('change', () => render());
surprise.addEventListener('click', rollSurprise);

(async () => {
    try {
        ({ games } = await api('/api/games'));
    } catch (error) {
        toast(error.message);
        empty.hidden = false;
        empty.textContent = error.message;
        return;
    }

    /* The URL decides the first view, and it is read AFTER the games arrive:
     * a template filter is only honoured if some game actually has it, so a
     * stale bookmark shows the gallery rather than an empty grid. */
    const view = readView(location.search, games);
    fillTemplates(view.template);
    bySort.value = view.sort;

    /* remember: false, so landing on a plain gallery.html does not
     * immediately rewrite the address bar with a query it did not ask for. */
    render({ remember: view.sort !== DEFAULT_SORT || view.template !== '' });
})();
