/*
 * game.js -- one game: what it is, how to play it, and how to make your own
 * version of it.
 */

import {
    api, displayTitle, drawShot, initChrome, postJson, remixWords,
    stateKind, stateWords, templateWords, toast,
} from './app.js';
import { namesTheOriginal } from './order.js';
import { qrElement } from './qr.js';

initChrome();

const $ = (id) => document.getElementById(id);
const slug = new URLSearchParams(location.search).get('slug') ?? '';

function notFound(message) {
    $('g-title').textContent = 'No such game';
    $('g-desc').textContent = message;
    $('remixForm').hidden = true;
    $('g-remixnote').hidden = true;
    $('g-figure').hidden = true;
}

/*
 * A real screenshot if one exists, otherwise the drawn placeholder.
 *
 * `screenshots` is empty for every game today -- Dolphin never starts the
 * emulated machine on the machine that builds these -- so in practice this
 * always draws. It is written this way round so that the day a frame is
 * captured it simply appears.
 */
function showPicture(game) {
    const [first] = game.screenshots ?? [];
    if (!first) {
        drawShot($('g-shot'), game);
        return;
    }
    const img = document.createElement('img');
    img.src = first;
    img.alt = `A screenshot of ${displayTitle(game)}`;
    img.loading = 'lazy';
    /* If the file vanishes between the listing and the request, fall back
     * rather than showing a broken image. */
    img.addEventListener('error', () => {
        img.replaceWith($('g-shot'));
        drawShot($('g-shot'), game);
    });
    $('g-shot').replaceWith(img);
}

/*
 * Where this game came from -- the WHOLE chain, not just its parent.
 *
 * The server sends `lineage` nearest-first with a `known` flag per hop,
 * because `parent` has no referential integrity: the directory it names can
 * have been deleted. A hop that no longer exists is shown as plain text, so
 * the page never offers a click that 404s -- and it is still shown, because
 * the record genuinely names it and hiding it would be a tidier lie.
 *
 * Rendering every hop is what makes ancestry clickable END TO END: each link
 * lands on a page that draws its own chain, so you can walk to the original
 * from anywhere in the tree.
 */
function showLineage(game) {
    /* Fall back to the single `parent` field if an older server answered
     * without the chain. One hop beats none. */
    const chain = game.lineage
        ?? (game.parent ? [{ slug: game.parent, title: null, known: true }] : []);
    if (chain.length === 0) {
        return;
    }

    const lineage = $('g-lineage');
    lineage.replaceChildren();
    lineage.hidden = false;
    lineage.append('Remixed from ');

    chain.forEach((hop, index) => {
        if (index > 0) {
            /* A plain arrow rather than a nested sentence: the chain can be
             * four deep and "a version of a version of" stops parsing. */
            lineage.append(' ← ');
        }
        const name = hop.title ?? hop.slug;
        if (hop.known) {
            const link = document.createElement('a');
            link.href = `game.html?slug=${encodeURIComponent(hop.slug)}`;
            link.textContent = name;
            lineage.append(link);
        } else {
            const gone = document.createElement('span');
            gone.textContent = name;
            gone.title = 'This game is no longer here.';
            lineage.append(gone, ' (gone)');
        }
    });

    /* The predicate lives in order.js so it can be tested -- see the comment
     * there for why a copy rule gets that treatment. */
    if (namesTheOriginal(chain)) {
        const original = document.createElement('span');
        original.textContent = ' — the last one is the original.';
        lineage.append(original);
    }
}

/*
 * A QR code for this page, so a phone can be pointed at a laptop screen.
 *
 * `location.href` rather than a rebuilt URL: whatever address this page is
 * actually being read at is the one worth encoding, which on a LAN is the host
 * someone's phone can reach and on localhost is honestly useless -- hence the
 * URL printed underneath as text, which is both the accessible equivalent and
 * the thing you copy when scanning your own screen is pointless.
 */
function showQr(game) {
    const figure = document.createElement('figure');
    figure.className = 'qr';

    const holder = document.createElement('div');
    holder.style.width = '120px';
    holder.style.height = '120px';
    /* qrElement, not qrSvg: real nodes via createElementNS, so public/'s rule
     * that nothing is ever assigned to innerHTML holds here too. */
    holder.append(qrElement(location.href, {
        label: `QR code linking to this page for ${displayTitle(game)}`,
    }));
    figure.append(holder);

    const caption = document.createElement('figcaption');
    /* textContent, so a slug with an ampersand in it cannot become markup. */
    caption.textContent = location.href;
    figure.append(caption);

    $('g-qr').replaceChildren(figure);
    $('g-qr').hidden = false;
}

function render(game) {
    document.title = `${displayTitle(game)} — Retro Forge`;
    $('g-title').textContent = displayTitle(game);
    showPicture(game);

    const state = $('g-state');
    state.replaceChildren();
    const chip = document.createElement('span');
    chip.className = `state ${stateKind(game.status)}`.trim();
    chip.textContent = stateWords(game.status);
    state.append(chip);
    if (game.remixCount > 0) {
        const count = document.createElement('span');
        count.className = 'note';
        count.style.marginLeft = '10px';
        count.textContent = `${remixWords(game.remixCount)} made from this one`;
        state.append(count);
    }

    showLineage(game);

    /*
     * description.md is rendered as ordinary flowing text, NOT pre-wrap: the
     * files on disk are inconsistently wrapped -- one hard-wrapped at about
     * 76 columns, another not at all -- so honouring their newlines would
     * break one of them mid-sentence on every screen width.
     */
    $('g-desc').textContent = game.description
        ?? game.longDescription
        ?? 'This one has no description. The games that did not finish building never got one.';

    $('g-template').textContent = game.template ? templateWords(game.template) : 'Not recorded';
    $('g-controls').textContent = game.controls ?? 'Not recorded for this game.';
    $('g-prompt').textContent = game.prompt ? `“${game.prompt}”` : 'Not recorded';

    if (game.download) {
        const dl = $('g-dl');
        dl.hidden = false;
        dl.href = game.download;
        dl.setAttribute('download', '');
    } else {
        const no = $('g-nodl');
        no.hidden = false;
        no.textContent = game.status === 'ok'
            ? 'The package for this one is missing. Make your own version below to get a fresh copy.'
            : `There is nothing to download — this game ${stateWords(game.status).toLowerCase()}.`;
    }

    showQr(game);

    /* A game with no record cannot be remixed: forge needs to know which
     * template it came from. Say so instead of offering a box that fails. */
    if (!game.template) {
        $('remixForm').hidden = true;
        $('g-remixnote').textContent =
            'This game was made before we kept notes, so the forge cannot tell what to build '
            + 'your version from. Make a new game from its description instead.';
    }
}

$('remixForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = $('remix-prompt');
    const button = $('remix-go');
    const status = $('remix-status');
    const prompt = input.value.trim();

    if (!prompt) {
        toast('Say what to change — "twice as fast" is enough.');
        input.focus();
        return;
    }

    button.disabled = true;
    status.hidden = false;
    status.textContent = 'Asking the forge…';

    try {
        const body = await postJson(`/api/games/${encodeURIComponent(slug)}/remix`, { prompt });
        /* Straight to the home page, which is where the build is watched --
         * one build theatre, not two. */
        location.href = `index.html?watch=${encodeURIComponent(body.slug)}`;
    } catch (error) {
        button.disabled = false;
        status.textContent = error.message;
        toast(error.message);
        input.focus();
    }
});

(async () => {
    if (!slug) {
        notFound('No game was named in the address.');
        return;
    }
    try {
        render(await api(`/api/games/${encodeURIComponent(slug)}`));
    } catch (error) {
        notFound(error.message);
    }
})();
