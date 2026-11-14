/*
 * source-tab.js -- the Source tab's DOM half.
 *
 * ITS OWN FILE BECAUSE game.js IS 447 LINES and the repo's limit is 500. The
 * split also follows what logview.js/docsview.js established: every decision
 * is made in source-view.js, which is pure and tested, and everything here is
 * putting the answer on the page. If a question needs an assertion, it belongs
 * in the other file.
 *
 * NOTHING HERE ASSIGNS MARKUP. public/app.js's rule -- "nothing is ever
 * assigned to innerHTML" -- is load-bearing on this page above all others: a
 * gallery game's source is a stranger's bytes, and some of it was written by a
 * model from a stranger's prompt. Every string goes through textContent or
 * createElement, and test/public/no-html-sinks.test.js is what keeps that
 * true. highlight.js is used ONLY as `highlightElement(el)` on an element
 * whose text was set with textContent: it escapes the text it is handed, and
 * that escaping is the whole safety argument. `highlight(code).value` returns
 * an HTML STRING, and assigning it is both the sink and a test failure.
 *
 * LAZY, AND DELIBERATELY SO. Nothing is fetched until the tab is first
 * selected. The listing is small but the files are not -- 400 KB across
 * forty-four of them -- and most visitors to a game page want to play it.
 */

import { api, toast } from './app.js';
import { humanBytes, sourceView } from './source-view.js';

const $ = (id) => document.getElementById(id);

/** Set the tab strip's state. aria-selected is the only source of truth. */
function selectTab(tabs, panes, wanted) {
    tabs.forEach((tab, index) => {
        const on = tab === wanted;
        tab.setAttribute('aria-selected', on ? 'true' : 'false');
        /*
         * One tab in the page's tab order, not both. A tablist is ONE stop
         * and the arrow keys move within it -- tabbing through every tab is
         * the thing roving tabindex exists to prevent.
         */
        tab.tabIndex = on ? 0 : -1;
        panes[index].hidden = !on;
    });
}

/**
 * Wires the tab strip and, on first selection, loads the source.
 *
 * @param {{slug: string, apiBase?: string}} input
 */
export function mountSourceTab({ slug, apiBase = '/api' }) {
    const about = $('tab-about');
    const source = $('tab-source');
    const panes = [$('pane-about'), $('pane-source')];
    if (!about || !source || panes.some((pane) => !pane)) {
        return;
    }
    const tabs = [about, source];

    let loaded = false;
    const show = (wanted) => {
        selectTab(tabs, panes, wanted);
        if (wanted === source && !loaded) {
            loaded = true;
            load({ slug, apiBase }).catch((error) => {
                /* Reset so a failed first open can be retried by clicking
                 * away and back, rather than leaving a permanently empty tab
                 * with a message and no way out. */
                loaded = false;
                const status = $('src-status');
                status.hidden = false;
                status.textContent = error.message;
            });
        }
    };

    tabs.forEach((tab) => tab.addEventListener('click', () => show(tab)));

    /* Left/Right/Home/End, which is what a tablist is expected to do. */
    tabs.forEach((tab, index) => {
        tab.addEventListener('keydown', (event) => {
            const moves = {
                ArrowLeft: index - 1,
                ArrowRight: index + 1,
                Home: 0,
                End: tabs.length - 1,
            };
            if (!Object.hasOwn(moves, event.key)) {
                return;
            }
            event.preventDefault();
            const next = tabs[(moves[event.key] + tabs.length) % tabs.length];
            show(next);
            next.focus();
        });
    });

    /*
     * `#source` in the address opens the tab directly, so the CLI and the docs
     * can link somebody straight at the code rather than at a page plus an
     * instruction to click something.
     */
    if (location.hash === '#source') {
        show(source);
    }
}

async function load({ slug, apiBase }) {
    const status = $('src-status');
    const listing = await api(`${apiBase}/games/${encodeURIComponent(slug)}/source`);
    const view = sourceView(listing?.files ?? []);

    $('src-dl').href = listing?.download
        ?? `${apiBase}/games/${encodeURIComponent(slug)}/source.zip`;

    if (view.empty) {
        status.hidden = false;
        status.textContent = 'This game has no source on disk.';
        return;
    }

    status.hidden = true;
    const summary = $('src-summary');
    summary.hidden = false;
    /*
     * BOTH NUMBERS, NAMED. A reader told "44 files" goes looking for what
     * makes this game different and opens sprite.c, which is the same file in
     * every game on the site. Saying which half is which up front is the
     * difference between a file list and an explanation.
     */
    summary.textContent = view.shared > 0
        ? `${view.own} files written for this game, plus ${view.shared} from the shared `
          + `engine it compiles against (${listing.engine}). ${humanBytes(view.bytes)} in total.`
        : `${view.own} files, ${humanBytes(view.bytes)} in total.`;
    if (view.truncated) {
        summary.textContent += ' The listing was capped, so some files are not shown.';
    }

    $('src-box').hidden = false;
    const buttons = renderTree(view, (path) => openFile({ slug, apiBase, path, view }));

    const first = view.first;
    if (first) {
        await openFile({ slug, apiBase, path: first, view, buttons });
    }
    return buttons;
}

/** The tree, as rows. Returns the per-path buttons so selection can move. */
function renderTree(view, onPick) {
    const tree = $('src-tree');
    tree.textContent = '';
    const buttons = new Map();

    for (const row of view.rows) {
        if (row.dir) {
            const label = document.createElement('span');
            label.className = 'dir';
            label.style.paddingLeft = `${10 + row.depth * 12}px`;
            label.textContent = `${row.name}/`;
            tree.append(label);
            continue;
        }

        const button = document.createElement('button');
        button.type = 'button';
        /* The path on the element, so the selection can be moved without the
         * caller having kept the map -- collectButtons() reads this. */
        button.dataset.path = row.path;
        button.style.paddingLeft = `${10 + row.depth * 12}px`;
        button.setAttribute('aria-current', 'false');
        if (row.shared) {
            button.classList.add('shared');
        }

        const name = document.createElement('span');
        name.textContent = row.name;
        button.append(name);

        if (row.shared) {
            /* The label, not a colour alone -- a colour is not a sentence and
             * is invisible to anyone who cannot see it. */
            const tag = document.createElement('span');
            tag.className = 'tag';
            tag.textContent = 'ENGINE';
            button.append(tag);
            button.title = 'From the shared engine: the same file in every game';
        }

        button.addEventListener('click', () => onPick(row.path));
        buttons.set(row.path, button);
        tree.append(button);
    }
    return buttons;
}

/** Fetch one file and show it, highlighted if its grammar is loaded. */
async function openFile({ slug, apiBase, path, view, buttons }) {
    const rows = new Map(view.rows.map((row) => [row.path, row]));
    const row = rows.get(path);
    const url = `${apiBase}/games/${encodeURIComponent(slug)}`
        + `/source/${path.split('/').map(encodeURIComponent).join('/')}`;

    const marks = buttons ?? collectButtons();
    for (const [key, button] of marks) {
        button.setAttribute('aria-current', key === path ? 'true' : 'false');
    }

    $('src-path').textContent = path;
    $('src-raw').href = url;
    const meta = $('src-meta');

    let text;
    try {
        const response = await fetch(url);
        if (!response.ok) {
            throw new Error(`The forge answered ${response.status}.`);
        }
        text = await response.text();
    } catch (error) {
        meta.textContent = '';
        $('src-code').textContent = `Could not read ${path}: ${error.message}`;
        toast(`Could not read ${path}`);
        return;
    }

    const lines = text === '' ? 0 : text.split('\n').length;
    meta.textContent = [
        row?.shared ? 'shared engine' : "this game's",
        `${lines} lines`,
        humanBytes(row?.bytes ?? null),
    ].filter(Boolean).join(' · ');

    const code = $('src-code');
    /*
     * textContent FIRST, then highlightElement on the element. This is the
     * safe order and the only one used: highlight.js escapes the text it
     * finds, so the bytes can never be parsed as markup.
     */
    code.textContent = text;
    code.className = '';
    /*
     * REMOVED, NOT JUST THE CLASS. highlight.js 11 stamps
     * `data-highlighted="yes"` on an element it has processed and then
     * REFUSES to touch it again -- so clearing the class was not enough and
     * every file after the first rendered as plain text. Nothing threw and
     * the console said nothing at the default level; the only symptom was
     * that config.h was coloured and the next file was not.
     */
    code.removeAttribute('data-highlighted');

    const language = row?.language ?? null;
    if (language && window.hljs) {
        /* The class is how highlight.js is told which grammar to use;
         * source-view.js guarantees the name is one game.html loaded. */
        code.classList.add(`language-${language}`);
        try {
            window.hljs.highlightElement(code);
        } catch {
            /* A grammar that failed to load leaves plain text, which is
             * readable. Not worth a toast over -- the file is still there. */
        }
    }
}

/** The buttons already in the tree, when a caller did not keep them. */
function collectButtons() {
    const found = new Map();
    for (const button of $('src-tree').querySelectorAll('button')) {
        found.set(button.dataset.path ?? '', button);
    }
    return found;
}
