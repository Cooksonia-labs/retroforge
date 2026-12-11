/*
 * forge.js -- the home page: type an idea, watch it get built.
 *
 * The one piece of real-time UI in the product, and the one place motion is
 * allowed: the stage pills and the log pane move because something is
 * actually happening. Nothing else on the site animates.
 */

import {
    api, initChrome, makeCard, postJson, toast,
} from './app.js';
import { wireInstallToCard } from './install-card-view.js';
import { DEFAULT_TARGET, TARGETS, installNote, templateSupports } from './install.js';
import { appendLogLine } from './logview.js';
import { explainFailure } from './failure.js';
import { loadMe } from './auth.js';

initChrome();

/*
 * A server with no toolchain (QUOVEL_BUILDS=off, e.g. on Railway) says so in
 * GET /api/me. Say it here, before somebody types a prompt and waits for a
 * 501 -- and keep the rest of the page, because the gallery still works.
 * `=== false` on purpose: an older server that does not send the field can
 * still build.
 */
loadMe().then((me) => {
    if (me.buildsAvailable !== false) {
        return;
    }
    els.go.disabled = true;
    els.prompt.disabled = true;
    const note = document.createElement('p');
    note.className = 'meta';
    note.id = 'builds-off';
    note.setAttribute('role', 'status');
    note.textContent = 'This server cannot build new games. You can still play and '
        + 'download every game in the gallery.';
    els.prompt.closest('section')?.querySelector('.lede')?.after(note);
});

/*
 * The stages, and how a log line is recognised as reaching one.
 *
 * These are matched against lines forge REALLY prints -- `forge: ` progress
 * lines and the log's own headings -- rather than invented. If forge's
 * wording changes the bar simply stops advancing; it never claims a stage
 * that did not happen.
 */
const STAGES = [
    { name: 'waiting in line', match: null },
    { name: 'writing the game code', match: /^(forge: (claude|agent-sdk)|## \d+\. (claude|agent-sdk))/ },
    { name: 'compiling for the console', match: /^(forge: toolchain\/build\.sh|## \d+\. toolchain\/build\.sh)/ },
    { name: 'checking it starts', match: /^(forge: scripts\/(preview|make-icon)\.sh|forge: description\.md)/ },
    { name: 'packing your download', match: /^(forge: scripts\/package-sd\.sh|## \d+\. scripts\/package-sd\.sh)/ },
];

const $ = (id) => document.getElementById(id);

const els = {
    form: $('forgeForm'),
    prompt: $('prompt'),
    template: $('template'),
    visibility: $('visibility'),
    /*
     * `target`, not `console`. index.html already has id="console" on the
     * build log div, and getElementById returns the FIRST match in document
     * order -- so a picker called "console" would take over this very map's
     * `console` handle below and appendLogLine would write build output into a
     * dropdown. It matches the field name the rest of the stack uses anyway.
     */
    target: $('target'),
    go: $('go'),
    theater: $('theater'),
    title: $('theater-title'),
    stages: $('stages'),
    console: $('console'),
    donecard: $('donecard'),
    failcard: $('failcard'),
};

let watching = null;
/*
 * The console the run in flight is for. Kept because the success card's
 * install sentence depends on it and the `done` event carries only the status
 * and the download URL -- and because the SELECT may have been changed since
 * the request was sent, so reading it back at the end could describe a
 * different console than the one that was built.
 */
let watchingTarget = DEFAULT_TARGET;
/* Every console this run is for, so the theatre can say "building for three
 * consoles" rather than naming one of them and being wrong about the rest. */
let watchingTargets = [DEFAULT_TARGET];

/* ------------------------------------------------------------------ */
/* The three steps                                                     */
/* ------------------------------------------------------------------ */

/*
 * ONE FORM, THREE SCREENS. Step 1 is the sentence, step 2 is where it runs,
 * step 3 is the build. They are sections of the same <form> rather than three
 * pages so a reload never loses the sentence and the submit handler below is
 * the only thing that talks to the server.
 */
const steps = [$('step1'), $('step2'), els.theater];
const stepMarks = [$('s1'), $('s2'), $('s3')];

function goStep(n, { failed = false } = {}) {
    steps.forEach((section, i) => {
        if (i < 2) { section.hidden = i !== n - 1; }
    });
    els.theater.classList.toggle('on', n === 3);
    stepMarks.forEach((mark, i) => {
        mark.classList.toggle('now', i === n - 1 && !failed);
        mark.classList.toggle('done', i < n - 1);
        mark.classList.toggle('bad', failed && i === n - 1);
    });
    $('recentBlock').hidden = n !== 1;
    window.scrollTo({ top: 0 });
}

/* ------------------------------------------------------------------ */
/* The build theatre                                                   */
/* ------------------------------------------------------------------ */

function resetTheatre(heading) {
    goStep(3);
    els.title.textContent = heading;
    $('theater-sub').hidden = false;
    els.donecard.classList.remove('on');
    els.failcard.classList.remove('on');
    els.console.replaceChildren();
    els.stages.replaceChildren();
    for (const stage of STAGES) {
        const pill = document.createElement('span');
        pill.className = 'stage';
        pill.textContent = stage.name;
        els.stages.append(pill);
    }
    markStage(0);
}

let reached = 0;

/**
 * Light the stage pills.
 *
 * `mode` matters: a pill must never be `now` and `done` at once, which is
 * what a "the last stage counts as finished" special case produced -- two
 * different colours fighting over one element at the exact moment somebody
 * looks at it to see whether their game is ready.
 *
 * @param {number} index
 * @param {'running'|'complete'|'failed'} mode
 */
function markStage(index, mode = 'running') {
    reached = Math.max(reached, index);
    [...els.stages.children].forEach((pill, i) => {
        const past = i < reached;
        pill.classList.toggle('done', mode === 'complete' || past);
        pill.classList.toggle('now', mode === 'running' && i === reached);
        pill.classList.toggle('fail', mode === 'failed' && i === reached);
    });
}

/*
 * One line of the build log, plus the stage it implies.
 *
 * The rendering moved to logview.js in Prompt 24, because the game page shows
 * the tail of a failed build and two implementations would colour the same
 * compiler error two different ways. What stays here is the half that is only
 * meaningful live: advancing the stage pills.
 */
function logLine(text) {
    appendLogLine(els.console, text);

    for (let i = STAGES.length - 1; i > 0; i -= 1) {
        if (STAGES[i].match?.test(text)) {
            markStage(i);
            return;
        }
    }
}

/**
 * Follow a build to its end.
 *
 * TWO TRAPS, both of which fail quietly:
 *
 * 1. `event: error` from the server and EventSource's own transport `error`
 *    arrive at the SAME handler. They are told apart by whether there is
 *    data: a dropped connection has none. Treating both as "the build broke"
 *    would report a failure every time a laptop lid closed.
 *
 * 2. Only `status`, `restart` and `done` are JSON. A `log` event's data is a
 *    raw line, so parsing everything the same way breaks on the first line
 *    of C that contains a brace.
 */
function watch(slug) {
    watching?.close();
    const source = new EventSource(`/api/forge/${encodeURIComponent(slug)}/stream`);
    watching = source;

    source.addEventListener('log', (event) => logLine(event.data));

    source.addEventListener('status', (event) => {
        const { state, position } = JSON.parse(event.data);
        if (state === 'queued') {
            els.title.textContent = position > 0
                ? `Waiting — ${position} ${position === 1 ? 'game' : 'games'} ahead of yours`
                : 'Waiting to start';
        } else if (state === 'running') {
            els.title.textContent = 'Building your game…';
            markStage(Math.max(reached, 1));
        }
    });

    source.addEventListener('restart', () => {
        els.console.replaceChildren();
        logLine('— this game is being forged again; starting over —');
    });

    source.addEventListener('done', (event) => {
        const { status, download } = JSON.parse(event.data);
        source.close();
        watching = null;
        els.go.disabled = false;
        els.prompt.disabled = false;
        finish(slug, status, download);
    });

    source.addEventListener('error', (event) => {
        /* Trap 1. No data means the connection dropped, not the build. */
        if (typeof event.data === 'string') {
            logLine(event.data);
            return;
        }
        if (source.readyState === EventSource.CLOSED) {
            els.title.textContent = 'Lost contact with the forge';
            toast('Lost contact with the forge. Reload the page to pick the build back up.');
            els.go.disabled = false;
            els.prompt.disabled = false;
        }
    });
}

function showReason(why) {
    $('failhead').textContent = why.headline;
    $('failwhy').textContent = why.raw ? `${why.detail} (${why.raw})` : why.detail;
    $('failRetry').textContent = why.retry ? 'try again' : 'start over';
}

function finish(slug, status, download) {
    const gameUrl = `game.html?slug=${encodeURIComponent(slug)}`;

    if (status === 'ok' && download) {
        markStage(STAGES.length - 1, 'complete');
        els.title.textContent = 'Your game is ready.';
        $('theater-sub').textContent = "It's private until you share it from its page.";
        $('dl').href = download;
        $('dl').setAttribute('download', '');
        $('openGame').href = gameUrl;
        const note = installNote(watchingTarget);
        $('dl').textContent = note.button;
        $('zipname').textContent = note.note;

        /*
         * THE CONSOLE COMES FROM `watchingTarget`, NOT FROM THE DONE EVENT.
         * server/stream.js's `done` payload carries slug, status and
         * download and NO target -- so reading it from the event would make
         * every freshly forged game offer the Wii's layout. `watchingTarget`
         * is set from the start response, which does carry it.
         */
        wireInstallToCard({
            slot: $('cardinstall'),
            panel: $('cardplan'),
            target: watchingTarget,
            downloadUrl: download,
        });
        /*
         * ONE CONSOLE'S SENTENCE, AND A POINTER TO THE REST when there are
         * more. This card has one download button and one install note, and
         * an install note is per console by nature -- a Wii wants the Homebrew
         * Channel and a GBA wants a flashcart, so there is no sentence that
         * covers three. The game page draws a row per console; saying so is
         * better than silently describing one of three as though it were all
         * of them.
         */
        $('zipname').textContent = watchingTargets.length > 1
            ? `${note.note} Built for ${watchingTargets.length} consoles — `
                + 'open the game page for the other downloads.'
            : note.note;
        els.donecard.classList.add('on');
        loadGames();
        return;
    }

    markStage(reached, 'failed');
    goStep(3, { failed: true });
    els.title.textContent = "We couldn't finish your game.";
    $('theater-sub').textContent = "Nothing was lost. Here's what happened, in plain words.";
    $('failOpen').href = gameUrl;
    showReason(explainFailure({ status }));
    /* The precise reason is in the game's log; the detail endpoint lifts it
     * out as `failureReason`. Fetched rather than streamed so a page that
     * reconnects later shows the same answer. */
    api(`/api/games/${encodeURIComponent(slug)}`)
        .then((game) => showReason(explainFailure({ status, reason: game?.failureReason ?? null })))
        .catch(() => { /* the generic sentence already shown stands */ });
    els.failcard.classList.add('on');
    loadGames();
}

/* ------------------------------------------------------------------ */
/* Starting one                                                        */
/* ------------------------------------------------------------------ */

/*
 * The "Runs on:" line follows the picker.
 *
 * Not decoration: the three consoles need different hardware, and somebody
 * choosing GameCube should see the SD Gecko named before they spend twenty
 * minutes forging rather than after. public/install.js holds the wording.
 *
 * It matters most for the PlayStation, added in Prompt 30, because that is the
 * one whose answer is "not on the console you own unless you have modified
 * it". Reading `needs` straight out of install.js is what keeps this line and
 * the install note from ever disagreeing -- there is one copy of the sentence.
 */
function showRunsOn() {
    const line = $('runs-on');
    if (!line || !els.target) {
        return;
    }
    /*
     * EVERY console picked, because this line is the answer to "what am I
     * about to get". Naming one of three would be the same wrong-machine
     * problem the single-console version was written to avoid, one level up.
     *
     * The HARDWARE requirement is only spelled out for a single pick: three
     * consoles' `needs` clauses in one sentence is unreadable, and the picker
     * options carry each one already.
     */
    const picked = chosenTargets();
    const labels = picked.map((one) => installNote(one).label);
    line.textContent = picked.length === 1
        ? `Runs on: ${labels[0]} — needs ${installNote(picked[0]).needs}. `
            + 'Free, nothing to install, and you can change who sees it later.'
        : `Runs on: ${labels.join(', ')} — one forge, ${picked.length} packages, `
            + 'each with its own install note on the game page. Free, and you '
            + 'can change who sees it later.';
}

/*
 * The console picker's options come from TARGETS, not from index.html.
 *
 * index.html used to name every console as a literal <option>. A sixth would
 * have been accepted by POST /api/forge -- which validates against the same
 * list this reads -- and impossible to choose in the browser, and no test
 * would have noticed. public/order.test.js documents the identical bug in the
 * gallery's template filter, which was fixed the identical way.
 *
 * The selected value is preserved across a refill so this can be called more
 * than once without resetting somebody's choice.
 */
function chosenTargets() {
    if (!els.target) { return [DEFAULT_TARGET]; }
    const picked = [...els.target.selectedOptions]
        .filter((option) => !option.disabled)
        .map((option) => option.value);
    /*
     * The default when NOTHING is selected, which a multiple <select> allows
     * and a single one does not. Falling back here rather than refusing keeps
     * the button honest: somebody who never touched the picker gets the Wii,
     * exactly as before Prompt 46.
     */
    return picked.length > 0 ? picked : [DEFAULT_TARGET];
}

function fillTargets() {
    if (!els.target) { return; }

    /*
     * PRESERVED ACROSS A REFILL, which matters now that this runs again on
     * every template change. Reading `.value` would keep only the first of
     * several -- a single <select>'s idea of "the selection" -- and silently
     * drop the rest of somebody's picks the moment they chose a template.
     */
    const chosen = new Set(
        els.target.options.length > 0 ? chosenTargets() : [DEFAULT_TARGET],
    );
    const template = els.template?.value ?? '';

    els.target.replaceChildren(...TARGETS.map((target) => {
        const option = document.createElement('option');
        option.value = target;

        /*
         * GREYED WITH THE REASON IN THE LABEL, before anything is forged --
         * requirement 2's "never fails late". A `disabled` option cannot be
         * picked by mouse or keyboard, and its text says WHY rather than just
         * going pale: "not supported" tells somebody nothing, and naming what
         * is missing lets them choose something else instead of wondering
         * whether the site is broken.
         */
        const support = templateSupports(template, target);
        option.textContent = support.ok
            ? installNote(target).pickerLabel
            : `${installNote(target).label} — ${support.reason}`;
        option.disabled = !support.ok;
        if (!support.ok) {
            option.title = support.reason;
        }
        /* An unsupported console cannot stay selected through a template
         * change, or the form would submit a combination the server refuses
         * -- which is the late failure this greying exists to prevent. */
        option.selected = support.ok && chosen.has(target);
        return option;
    }));

    /*
     * EVERY PICK GREYED OUT IS POSSIBLE -- choose `platformer` with only the
     * GBA selected -- so the default comes back rather than leaving the form
     * with nothing selected and the button refusing on submit.
     */
    if (els.target.selectedOptions.length === 0) {
        const fallback = [...els.target.options].find((option) => !option.disabled);
        if (fallback) { fallback.selected = true; }
    }
}

/*
 * The visible console picker: one checkbox per <option>, built from the
 * <select> above rather than from TARGETS directly, so the select stays the
 * single source of truth (and what submit reads) and the greying, reasons and
 * fallback logic in fillTargets() apply here unchanged. The select itself is
 * hidden once this runs; without JavaScript it is still there.
 */
const POPULAR = ['wii', 'nds', 'psp'];
let showingAll = false;

function drawPicks() {
    const box = $('targetPicks');
    if (!box || !els.target) { return; }
    els.target.hidden = true;
    /* Popular consoles first, in POPULAR's order; the rest as TARGETS has them. */
    const rank = (value) => (POPULAR.includes(value) ? POPULAR.indexOf(value) : POPULAR.length);
    const ordered = [...els.target.options].sort((a, b) => rank(a.value) - rank(b.value));
    box.replaceChildren(...ordered.map((option) => {
        const id = `pick-${option.value}`;
        const note = installNote(option.value);
        const label = document.createElement('label');
        label.className = 'pick';
        label.htmlFor = id;
        if (option.disabled) { label.classList.add('off'); label.title = option.title; }
        /* Three popular consoles first; the rest behind "show all". A console
         * somebody already picked is never hidden. */
        label.hidden = !showingAll && !POPULAR.includes(option.value) && !option.selected;
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.id = id;
        input.value = option.value;
        input.checked = option.selected;
        input.disabled = option.disabled;
        input.addEventListener('change', () => {
            option.selected = input.checked;
            if (els.target.selectedOptions.length === 0) {
                /* Never leave nothing picked: keep this one on. */
                option.selected = true;
                input.checked = true;
            }
            showRunsOn();
        });
        const text = document.createElement('span');
        const b = document.createElement('b');
        b.textContent = note.label;
        const small = document.createElement('small');
        small.textContent = option.disabled
            ? option.title || option.textContent
            : `Needs ${note.needs}.`;
        text.append(b, small);
        const tag = document.createElement('em');
        tag.textContent = note.medium;
        label.append(input, text, tag);
        return label;
    }));
    $('pickLegend').textContent = showingAll
        ? `all ${TARGETS.length} consoles — pick one or more`
        : 'most popular — pick one or more';
    $('showAll').textContent = showingAll ? 'show fewer' : `show all ${TARGETS.length} consoles`;
}


fillTargets();
drawPicks();
els.target?.addEventListener('change', showRunsOn);
/* The matrix is per TEMPLATE, so the greying has to be recomputed whenever
 * that changes -- not only at load. */
els.template?.addEventListener('change', () => { fillTargets(); drawPicks(); showRunsOn(); });
showRunsOn();

els.form.addEventListener('submit', async (event) => {
    event.preventDefault();
    /* The same guard as next1's, because a submit can arrive without ever
     * passing through it -- the button lives in step 2, which story mode
     * never reaches, but the form is one form. */
    if ($('modeStory').checked) {
        toast('Story mode plans a campaign — copy the command below to run it.');
        return;
    }
    const prompt = els.prompt.value.trim();
    if (!prompt) {
        toast('Describe a game first — even four words will do.');
        els.prompt.focus();
        return;
    }

    els.go.disabled = true;
    els.prompt.disabled = true;
    reached = 0;
    resetTheatre('Asking the forge…');

    try {
        const body = await postJson('/api/forge', {
            prompt,
            template: els.template.value || null,
            /*
             * Sent explicitly even though the server defaults to the same
             * thing. The select says "Private" and the request has to mean
             * it: a page that showed a choice it did not transmit would be
             * lying about something somebody cared enough to set.
             */
            visibility: els.visibility?.value || 'private',
            /* Same rule, and the stakes are the install instructions: a page
             * that showed "GameCube" and forged a Wii game would hand over a
             * binary for the wrong machine.
             *
             * EVERY console picked, as a list. Sending only the first would
             * build one of three and report success -- the server would have
             * no way to know the others were wanted. */
            targets: chosenTargets(),
        });
        /* The server's echo rather than the select, so the card describes
         * what was actually enqueued. The PRIMARY of the list for the install
         * note, which is per console and cannot describe three at once; the
         * game page is where every console gets its own row. */
        watchingTargets = body.targets ?? (body.target ? [body.target] : [DEFAULT_TARGET]);
        [watchingTarget] = watchingTargets;
        watch(body.slug);
    } catch (error) {
        goStep(2);
        els.go.disabled = false;
        els.prompt.disabled = false;
        /*
         * The server's own sentence, which already says what to do next --
         * "Change the wording to forge a different game", "try again
         * shortly". Replacing it with a generic apology would throw away the
         * only useful part.
         */
        toast(error.message);
    }
});

/* ------------------------------------------------------------------ */
/* Moving between steps                                                */
/* ------------------------------------------------------------------ */

function updateCount() {
    $('count').textContent = `${els.prompt.value.length}/120`;
}
els.prompt.addEventListener('input', updateCount);
updateCount();

/*
 * Say which kind of game this will be, as far as the page can honestly know.
 *
 * THIS USED TO ASK GET /api/match, AND THAT ROUTE IS NOT IN THE REPOSITORY.
 * 11f02d3 left it out on purpose -- nothing called it, and
 * test/server/v1.test.js's parity check fails on a route that is mounted and
 * undeclared. The fetch survived here because its catch fell back to this
 * exact sentence, so a visitor saw the right words while every entry into
 * step 2 fired a 404 at a server that has no such endpoint. A catch that
 * hides a dead call is worse than no catch: the browser console was the only
 * place it showed.
 *
 * So the page now says only what it can prove. An explicit pick is echoed
 * back; "Let the forge choose" says the forge will choose, which is what
 * happens. Guessing the template here would mean reimplementing forge's
 * keyword matcher in the front end, and two copies would disagree -- which
 * is the thing the route existed to prevent.
 */
function describeKind() {
    const note = $('kindNote');
    note.textContent = els.template.value
        ? `You picked: ${els.template.selectedOptions[0].textContent}.`
        : "We'll pick the kind that fits your idea best.";
}
els.template.addEventListener('change', describeKind);

$('next1').addEventListener('click', () => {
    /*
     * Story mode shares this form and this one prompt field, and step 1's
     * Enter key routes here -- so without this a campaign premise would walk
     * into the console picker and queue a ONE-GAME build. Read the radio
     * rather than a module flag: this fires on user input, and the radio is
     * the thing the user actually set.
     */
    if ($('modeStory').checked) {
        toast('Story mode plans a campaign — copy the command below to run it.');
        return;
    }
    const prompt = els.prompt.value.trim();
    if (!prompt) {
        toast('Describe a game first — even four words will do.');
        els.prompt.focus();
        return;
    }
    $('ideaEcho').textContent = prompt;
    goStep(2);
    describeKind();
    $('h1-console').focus?.();
});
/* Enter in the sentence means "next", not "build with defaults". */
els.prompt.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
        event.preventDefault();
        $('next1').click();
    }
});
for (const id of ['back1', 'back2']) {
    $(id).addEventListener('click', () => { goStep(1); els.prompt.focus(); });
}
$('showAll').addEventListener('click', () => {
    showingAll = !showingAll;
    drawPicks();
});

/* ------------------------------------------------------------------ */
/* Something to try                                                    */
/* ------------------------------------------------------------------ */

/*
 * Three ideas, one per template, that fill the box when pressed.
 *
 * The done-when is a first-time visitor forging something with nothing
 * explained to them, and the hardest part of that is the blank field: people
 * who have never seen the output do not know what a good prompt looks like.
 * Pressing one types it in rather than forging immediately -- it is a
 * starting point to edit, not a decision taken on their behalf.
 */
const IDEAS = [
    'pong but the paddles are sharks',
    'jump between floating islands and stomp a storm cloud',
    'a lone diver dodges drifting jellyfish',
];

function offerIdeas() {
    const tries = $('tries');
    if (!tries) {
        return;
    }
    const label = document.createElement('span');
    label.className = 'meta';
    label.style.margin = '0 4px 0 0';
    label.textContent = 'try:';
    tries.append(label);

    for (const idea of IDEAS) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'chip';
        chip.textContent = idea;
        chip.addEventListener('click', () => {
            els.prompt.value = idea;
            updateCount();
            els.prompt.focus();
        });
        tries.append(chip);
    }
}

offerIdeas();

/* ------------------------------------------------------------------ */
/* What is already here                                                */
/* ------------------------------------------------------------------ */

function firstRun() {
    const grid = $('homegrid');
    grid.replaceChildren();
    const box = document.createElement('p');
    box.className = 'empty';
    box.append('Nothing made yet. Yours could be the first. ');
    const link = document.createElement('a');
    link.href = '#prompt';
    link.textContent = 'Describe a game above.';
    box.append(link);
    grid.append(box);
}

async function loadGames() {
    let games = [];
    try {
        ({ games } = await api('/api/games'));
    } catch (error) {
        toast(error.message);
        return;
    }
    if (games.length === 0) {
        firstRun();
        return;
    }
    const grid = $('homegrid');
    grid.replaceChildren();
    for (const game of games.slice(0, 6)) {
        grid.append(makeCard(game));
    }
}

loadGames();

/*
 * Arriving from a remix on a game page: index.html?watch=<slug>.
 *
 * The build theatre lives here and only here, so "make your own version"
 * sends you to the page that can show it rather than growing a second copy
 * of the same machinery on game.html.
 */
const watchSlug = new URLSearchParams(location.search).get('watch');
if (watchSlug) {
    reached = 0;
    resetTheatre('Making your version…');
    els.go.disabled = true;
    els.prompt.disabled = true;
    watch(watchSlug);
    /* Drop the parameter so a reload does not re-attach to a finished
     * build, which would replay the whole log as if it were new. */
    history.replaceState(null, '', 'index.html');
}

/* ------------------------------------------------------------------ */
/* Story mode: a long game, planned as a campaign of missions          */
/* ------------------------------------------------------------------ */

/*
 * The preview is GET /api/story/shape -- forge/story.js's own arithmetic, so
 * this page and the planner can never disagree about what "five hours" means.
 * Planning itself is an agent run the server does not queue yet, so the page
 * says so and hands over the exact command instead of a button that pretends.
 *
 * BACK ON THE WIZARD IT WAS DRAFTED AGAINST. Prompt 49 wrote this block for a
 * three-step form, then adapted it down to a one-deck hero form because main
 * had replaced the wizard; its comment on main says so. Prompt 48 restores the
 * wizard, so the controls it hides are the step-1 ones again: the gateway to
 * the console picker (#gameRow, which carries #next1), the retry chips, and
 * step 2's runs-on line. A story is a browser-and-desktop game, so it has no
 * business in step 2 at all.
 */
const LEDE_GAME = $('promptLabel').textContent;
let shapeToken = 0;

function storyHours() {
    return Number(document.querySelector('input[name="hours"]:checked')?.value ?? 5);
}

function storyTemplate() {
    return document.querySelector('input[name="storyTemplate"]:checked')?.value ?? 'cinematic';
}

/* Where a story of each kind actually plays. The cinematic one does NOT run in
 * a browser, and saying so here is the only place a reader finds that out. */
const STORY_WHERE = {
    cinematic: 'A cinematic story is told in cutscenes with realistic people and downloads for Windows, Mac and Linux; it is too heavy for a browser.',
    stealth: 'A stylised story plays in the browser and downloads for Windows, Mac and Linux. It has radio lines, not cutscenes.',
};

/* Single-quote for a shell, so a premise with an apostrophe still pastes. */
function shellQuote(text) {
    return `'${String(text).replace(/'/g, `'\\''`)}'`;
}

function storySlug(text) {
    const full = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    /* Cut at a word boundary, so the folder is not named "...-spy-expos". */
    const cut = full.length <= 32 ? full : full.slice(0, 33).replace(/-[^-]*$/, '');
    return cut || 'my-story';
}

const STORY_EXAMPLE = 'a harbour pilot turned spy exposes the man selling the port';

function drawStoryCommand() {
    const premise = els.prompt.value.trim() || STORY_EXAMPLE;
    $('storyCmd').textContent = `node forge/story-cli.js plan --hours ${storyHours()} --template ${storyTemplate()} \\\n`
        + `  --premise ${shellQuote(premise)} \\\n  --out games/${storySlug(premise)}`;
    $('storyWhere').textContent = STORY_WHERE[storyTemplate()] ?? '';
}

async function drawStory() {
    drawStoryCommand();
    const token = (shapeToken += 1);
    const box = $('storyPlan');
    try {
        const shape = await api(`/api/story/shape?hours=${storyHours()}&template=${encodeURIComponent(storyTemplate())}`);
        if (token !== shapeToken) { return; }
        box.replaceChildren();
        const head = document.createElement('p');
        head.className = 'storyhead';
        head.textContent = `${shape.summary}.`;
        box.append(head);
        for (const act of shape.acts) {
            const block = document.createElement('div');
            block.className = 'storyact';
            const name = document.createElement('b');
            name.textContent = act.from === act.to
                ? `${act.name} · mission ${act.from}`
                : `${act.name} · missions ${act.from}–${act.to}`;
            const list = document.createElement('ol');
            list.start = act.from;
            for (const s of shape.schedule.filter((x) => x.act === act.n)) {
                const li = document.createElement('li');
                li.textContent = s.introduces ? `new: ${s.introduces}` : 'everything so far, harder';
                list.append(li);
            }
            block.append(name, list);
            box.append(block);
        }
    } catch {
        if (token === shapeToken) {
            box.textContent = 'The story planner could not be reached. Try again in a moment.';
        }
    }
}

function setMode(story) {
    $('storybox').hidden = !story;
    /* #gameRow carries #next1, the way into the console picker and a one-game
     * build, so hiding it is what stops that being offered for a campaign. */
    $('gameRow').hidden = story;
    $('runs-on').hidden = story;
    $('tries').hidden = story;
    $('promptLabel').textContent = story ? 'Your story, in a sentence or two' : LEDE_GAME;
    els.prompt.maxLength = story ? 500 : 120;
    els.prompt.placeholder = story ? STORY_EXAMPLE : 'a lighthouse keeper fends off sea monsters';
    if (story) { drawStory(); }
}

$('modeGame').addEventListener('change', () => setMode(false));
$('modeStory').addEventListener('change', () => setMode(true));
for (const radio of document.querySelectorAll('input[name="hours"], input[name="storyTemplate"]')) {
    radio.addEventListener('change', drawStory);
}
els.prompt.addEventListener('input', () => {
    if ($('modeStory').checked) { drawStoryCommand(); }
});
$('storyCopy').addEventListener('click', async () => {
    try {
        await navigator.clipboard.writeText($('storyCmd').textContent);
        toast('Copied. Run it in the folder that holds the Quovel code.');
    } catch {
        toast('Select the command and copy it by hand.');
    }
});
