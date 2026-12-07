/*
 * game.js -- one game: what it is, how to play it, and how to make your own
 * version of it.
 */

import { explainFailure } from './failure.js';
import {
    api, displayTitle, drawShot, hardwareBadge, initChrome, postJson, remixWords,
    stateKind, stateWords, templateWords, toast,
} from './app.js';
import { installNote } from './install.js';
import { wireInstallToCard } from './install-card-view.js';
import { renderLog } from './logview.js';
import { namesTheOriginal } from './order.js';
import { qrElement } from './qr.js';
import { mountSourceTab } from './source-tab.js';

initChrome();

const $ = (id) => document.getElementById(id);
const slug = new URLSearchParams(location.search).get('slug') ?? '';

/* Enough to carry a compiler error and the verdict around it, without
 * pasting a 900-line transcript into a page nobody asked to read. */
const LOG_TAIL = 60;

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
 * Whether this game has been run on a real console, in the facts list.
 *
 * WHY THE DETAIL PAGE AND NOT JUST THE GALLERY. The gallery card carries a
 * "Hardware verified" badge, and `makeCard` is what the gallery and the forge
 * page both build -- so a stamped game announces itself in two places and then
 * said nothing at all on the one page devoted to it. Somebody following a
 * direct link to a game, which is what the QR code below exists to produce,
 * saw no evidence either way.
 *
 * THE DECISION IS `hardwareBadge`'s, imported rather than repeated. It holds
 * two guards -- a stamp can serialise as a truthy, EMPTY `{}` -- and a second
 * copy of that reasoning here would be the thing that drifts.
 *
 * SAID AS TEXT RATHER THAN AS A HOVER, and it is the badge's OWN sentence.
 * Putting the machine and the date in a `title` is right for a card in a grid
 * and wrong for the page you opened to read the details: a claim about
 * hardware should be checkable without a pointing device. Rendering
 * `badge.title` rather than reformatting `hardwareTested` keeps the card's
 * hover text and this row as one string from one source -- the first draft of
 * this read `.device` straight off the record, which `hardwareBadge` TRIMS, so
 * a device stored with stray spaces would have been shown two ways.
 *
 * AND THE UNSTAMPED CASE IS STATED, not left blank. Every other row here says
 * "Not recorded" rather than rendering nothing, and an empty hardware row is
 * worse than most: a reader cannot tell "never tested" from "this page forgot
 * to say". CLAUDE.md's launch rule turns on nobody mistaking the first for a
 * pass.
 */
function showHardware(game) {
    const row = $('g-hardware');
    const badge = hardwareBadge(game.hardwareTested);
    row.textContent = badge ? badge.title : 'Not tested on real hardware yet.';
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

/*
 * The states that leave a log worth reading.
 *
 * Not just `failed`. `interrupted` is a run that was killed -- forge writes
 * game.json LAST, so there is no record but there IS a log, and it is the only
 * evidence of how far it got. `unreadable` means the record is corrupt, where
 * the log is again the only thing left. All three rendered the same bland
 * "There is nothing to download" line before this.
 */
const FAILED_STATES = new Set(['failed', 'interrupted', 'unreadable']);

/* What each of the three actually means, in plain words. */
const FAIL_WHY = {
    failed: 'The build did not succeed. The end of the log is below — the compiler '
        + 'error is usually the last red line.',
    interrupted: 'This run stopped before it finished, so it never recorded an '
        + 'outcome. Nothing was damaged; the log shows how far it got.',
    unreadable: "This game's notes are damaged, so the forge cannot tell what "
        + 'happened. The log is below.',
};

/*
 * The failure panel: why, the end of the log, and a way forward.
 *
 * WHY "TRY A FIX" IS A REMIX AND NOT A RE-RUN. Re-running this slug needs
 * --force, which does `rmSync` on the game directory and truncates
 * forge-log.md -- it would delete the very log this panel is showing. The
 * queue refuses it on purpose too: "an anonymous POST must not be able to do
 * that" (server/queue.js). A remix makes a NEW game from this one, destroys
 * nothing, and Prompt 23's lineage already draws the relationship.
 */
/*
 * The gaps the AI filled (choices.md, lifted by the server). Shown so the
 * person can see what was decided on their behalf and ask for a change in the
 * remix box right below. Text only: these are lines a model wrote.
 */
/* The Godot web build, when there is one: play it without installing anything. */
function showBrowserPlay(url) {
    const box = $('g-play-box');
    if (!url) {
        box.hidden = true;
        return;
    }
    $('g-play').src = url;
    $('g-play-full').href = url;
    box.hidden = false;
}

function showDesktop(downloads) {
    const list = $('g-desktop');
    list.replaceChildren();
    const items = Array.isArray(downloads) ? downloads : [];
    for (const item of items) {
        const a = document.createElement('a');
        a.className = 'btn';
        a.href = item.url;
        a.download = '';
        const mb = Math.max(1, Math.round((item.bytes ?? 0) / 1e6));
        a.textContent = `Download for ${item.label} (${mb} MB)`;
        list.append(a, ' ');
    }
    $('g-desktop-box').hidden = items.length === 0;
}

function showChoices(choices) {
    const list = $('g-choices');
    list.replaceChildren();
    const items = Array.isArray(choices) ? choices : [];
    for (const choice of items) {
        const li = document.createElement('li');
        li.textContent = choice;
        list.append(li);
    }
    $('g-choices-box').hidden = items.length === 0;
}

async function showFailure(game) {
    const panel = $('g-failed');
    panel.hidden = false;
    /* Plain words first, from the reason forge wrote at the end of the log;
     * the generic sentence for this status when there is no reason to read. */
    const why = explainFailure({ status: game.status, reason: game.failureReason ?? null });
    $('g-failwhy').textContent = game.failureReason
        ? `${why.headline} ${why.detail}`
        : FAIL_WHY[game.status] ?? FAIL_WHY.failed;

    $('g-retrynote').textContent = game.template
        ? 'Makes a new game from this one with the error pointed out. This one is left alone.'
        : '';

    /* A game with no template cannot be remixed at all -- forge would not know
     * what to build from. Say so rather than offering a button that fails. */
    if (!game.template) {
        $('g-retry').hidden = true;
        $('g-retrynote').textContent =
            'This one cannot be retried automatically — it does not record which '
            + 'template it came from. Describe it again on the home page instead.';
    }

    if (game.hasLog === false) {
        $('g-logmore').hidden = false;
        $('g-logmore').textContent = 'This run left no log at all.';
        return;
    }

    try {
        const { lines, total, truncated } = await api(
            `/api/games/${encodeURIComponent(slug)}/log?tail=${LOG_TAIL}`,
        );
        if (lines.length === 0) {
            $('g-logmore').hidden = false;
            $('g-logmore').textContent = 'The log for this run is empty.';
            return;
        }
        renderLog($('g-log'), lines);
        if (truncated) {
            /* Said out loud. A panel quietly showing the last 40 of 900 lines
             * is lying by omission. */
            $('g-logmore').hidden = false;
            $('g-logmore').textContent =
                `Showing the last ${lines.length} of ${total} lines.`;
        }
    } catch (error) {
        $('g-logmore').hidden = false;
        $('g-logmore').textContent = error.message;
    }
}

/* ------------------------------------------------------------------ */
/* Who can see it                                                      */
/* ------------------------------------------------------------------ */

const VIS_WORDS = {
    private: 'Only you',
    unlisted: 'Anyone with the link',
    public: 'Everyone — it is in the gallery',
};

/*
 * The level, and the toggle for whoever owns it.
 *
 * `mine` comes from the server, which is the only thing that knows -- an
 * owner id never reaches a client. And the toggle being hidden here is
 * cosmetic: every refusal is the server's, so a page that showed the control
 * to the wrong person would be ugly rather than unsafe. PATCH answers 403.
 */
function renderVisibility(game) {
    const level = game.visibility ?? 'public';
    $('g-seen').textContent = VIS_WORDS[level] ?? level;

    const row = $('g-visrow');
    if (!game.mine) {
        row.hidden = true;
        return;
    }
    row.hidden = false;

    const select = $('g-vis');
    const status = $('g-visstatus');
    select.value = level;

    select.onchange = async () => {
        const wanted = select.value;
        select.disabled = true;
        status.textContent = 'Saving…';
        try {
            const body = await api(`/api/games/${encodeURIComponent(game.slug)}/visibility`, {
                method: 'PATCH',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ visibility: wanted }),
            });
            /* Read back what the SERVER stored rather than what was asked
             * for. They agree today; if they ever stop, the page should show
             * the truth rather than the request. */
            select.value = body.visibility;
            $('g-seen').textContent = VIS_WORDS[body.visibility] ?? body.visibility;
            status.textContent = 'Saved.';
        } catch (error) {
            /* Put the select back to what it was, so the page is not left
             * claiming a level that was never stored. */
            select.value = level;
            status.textContent = error.message;
        } finally {
            select.disabled = false;
        }
    };
}

/**
 * One row per console, for a game forged for more than one.
 *
 * BUILT WITH createElement AND textContent, never a template string: every
 * value here is server data and public/ bans innerHTML outright
 * (test/public/no-html-sinks.test.js scans for it). A title that happened to
 * contain a tag would be markup rather than text.
 *
 * SKIPPED ENTIRELY FOR ONE CONSOLE, so a single-target game's page is
 * byte-for-byte what it was before Prompt 46 -- one button, one sentence. A
 * table of one row would be ceremony, and would push the thing somebody came
 * for below a heading.
 *
 * @param {{builds?: Array<{target: string, download: string|null}>}} game
 */
function showBuilds(game) {
    const host = $('g-builds');
    const builds = Array.isArray(game.builds) ? game.builds : [];
    if (!host || builds.length < 2) {
        return;
    }
    host.hidden = false;
    host.replaceChildren();

    /*
     * THE SINGLE BUTTON AND ITS SENTENCE GO AWAY, and that is not tidying.
     *
     * Seen in a browser rather than reasoned about: with the rows drawn, the
     * page showed "Download SD package" twice -- once as the primary button
     * and again as the Wii's row -- and then left the Wii's install sentence
     * stranded BELOW the PSP row, where it read as advice about the PSP. Two
     * buttons that do the same thing and a sentence attached to the wrong
     * console, neither of which any assertion here would have noticed.
     *
     * Hidden rather than never-rendered because render() fills them before
     * this runs, and because a single-console game -- which never reaches
     * this function -- must keep them exactly as they were.
     */
    const primary = $('g-dl');
    if (primary) { primary.hidden = true; }
    const primaryNote = $('g-installnote');
    if (primaryNote) { primaryNote.hidden = true; }

    for (const build of builds) {
        const note = installNote(build.target);
        const row = document.createElement('p');
        row.className = 'visrow';

        const label = document.createElement('strong');
        label.textContent = note.label;
        row.append(label, document.createTextNode(' '));

        if (build.download) {
            const link = document.createElement('a');
            link.className = 'btn';
            link.href = build.download;
            link.setAttribute('download', '');
            /* The console's name is already beside it, which is what
             * disambiguates four consoles whose button all says "Download
             * ROM". */
            link.textContent = note.button;
            row.append(link);
        } else {
            /*
             * NAMED AS MISSING rather than left out. A game is "ok" only when
             * every console passed, so a row with no download on an ok game
             * means the package went missing after the fact -- and a row that
             * silently vanished would make the page quietly describe fewer
             * consoles than the creator picked.
             */
            const absent = document.createElement('span');
            absent.className = 'note';
            absent.textContent = 'no package for this console yet';
            row.append(absent);
        }

        const how = document.createElement('span');
        how.className = 'note';
        how.textContent = ` ${note.note}`;
        row.append(how);

        host.append(row);
    }
}

function render(game) {
    /* Looked up once: the console decides the Console row, the download
     * button's label and the install sentence, and all three have to agree.
     *
     * The PRIMARY console since Prompt 46 -- a game can be for several, and
     * showBuilds() draws a row each. This one still decides the single
     * button above those rows, because an install sentence is per console by
     * nature and there is no wording that covers three. */
    const note = installNote(game.target);

    document.title = `${displayTitle(game)} — Quovel`;
    $('g-title').textContent = displayTitle(game);
    /*
     * EVERY console in the Console row, because that row is the answer to
     * "what does this run on" and naming one of three is wrong twice over --
     * once by omission and once because somebody with the other two consoles
     * would conclude the game is not for them.
     */
    const consoles = Array.isArray(game.targets) && game.targets.length > 0
        ? game.targets
        : [game.target];
    /* A Godot game runs on a computer, not a console: its downloads are the
     * Windows, Mac and Linux buttons showDesktop() draws. */
    $('g-console').textContent = game.platform === 'desktop'
        ? 'Windows, Mac and Linux'
        : consoles.map((one) => installNote(one).label).join(', ');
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
    showChoices(game.choices);
    showBrowserPlay(game.browserPlay);
    showDesktop(game.desktopDownloads);
    $('g-desc').textContent = game.description
        ?? game.longDescription
        ?? 'This one has no description. The games that did not finish building never got one.';

    $('g-template').textContent = game.template ? templateWords(game.template) : 'Not recorded';
    $('g-controls').textContent = game.controls ?? 'Not recorded for this game.';
    $('g-prompt').textContent = game.prompt ? `“${game.prompt}”` : 'Not recorded';
    showHardware(game);
    renderVisibility(game);

    /*
     * The disc is offered only when the server found the file, never derived
     * from status: a finished game has an SD zip but almost certainly no
     * disc, and a button that 404s is worse than no button. Its caveat is
     * revealed with it rather than standing alone, which would be a warning
     * about a download the page is not offering.
     */
    if (game.discDownload) {
        const disc = $('g-disc');
        disc.hidden = false;
        disc.href = game.discDownload;
        disc.setAttribute('download', '');
        $('g-discnote').hidden = false;
    }

    if (game.download) {
        const dl = $('g-dl');
        dl.hidden = false;
        dl.href = game.download;
        dl.setAttribute('download', '');
        dl.textContent = note.button;

        /* Beside the button rather than on /about, because this is the moment
         * somebody has the zip and needs to know where it goes -- and the
         * five consoles answer that differently enough that a single sentence
         * would be wrong for four of them. An SD card into a Wii, an SD Gecko
         * into a GameCube, a memory stick for the PSP, a flashcart or an
         * emulator for the GBA, and for the PlayStation no card at all. */
        const how = $('g-installnote');
        how.hidden = false;
        how.textContent = note.note;

        /* The install-to-card button, beside the download. One copy of this
         * wiring serves this page and the build-done card -- see
         * public/install-card.js. */
        wireInstallToCard({
            slot: $('g-cardinstall'),
            panel: $('g-cardplan'),
            target: game.target,
            downloadUrl: game.download,
            discUrl: game.discDownload,
        });
        showBuilds(game);
    } else {
        const no = $('g-nodl');
        no.hidden = false;
        no.textContent = game.status === 'ok'
            ? 'The package for this one is missing. Make your own version below to get a fresh copy.'
            : game.status === 'no-record'
                ? 'There is nothing to download — this game has no build record.'
                : `There is nothing to download — this game ${stateWords(game.status).toLowerCase()}.`;
    }

    if (FAILED_STATES.has(game.status)) {
        showFailure(game);
    }

    showQr(game);

    /* A game with no record cannot be remixed: forge needs to know which
     * template it came from. Say so instead of offering a box that fails. */
    if (!game.template) {
        $('remixForm').hidden = true;
        $('g-remixnote').textContent =
            'This game has no build record, so the forge cannot tell what to build '
            + 'your version from. Make a new game from its description instead.';
    }
}

/*
 * "Try a fix" -- a remix of this game with the failure pointed out.
 *
 * Goes through the SAME route the remix box uses, and hands off to the home
 * page exactly as the remix box and Surprise me do: one build theatre, not
 * three.
 */
$('g-retry').addEventListener('click', async () => {
    const button = $('g-retry');
    const status = $('g-retrystatus');
    button.disabled = true;
    status.hidden = false;
    status.textContent = 'Asking the forge for a fix\u2026';

    try {
        const body = await postJson(`/api/games/${encodeURIComponent(slug)}/remix`, {
            prompt: 'fix the build error and keep everything else the same',
        });
        location.href = `index.html?watch=${encodeURIComponent(body.slug)}`;
    } catch (error) {
        button.disabled = false;
        status.textContent = error.message;
        toast(error.message);
    }
});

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
    /*
     * The tab strip is wired BEFORE the game is fetched, and not inside the
     * try: a game whose record fails to load should still let somebody read
     * the code. The Source tab fetches nothing until it is first selected, so
     * mounting it early costs one listener and no request.
     */
    mountSourceTab({ slug });
    try {
        render(await api(`/api/games/${encodeURIComponent(slug)}`));
    } catch (error) {
        notFound(error.message);
    }
})();
