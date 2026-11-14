/*
 * install-card-view.js -- the DOM half of "Install to card".
 *
 * public/install-card.js holds the logic: the plan, the conflict scan, the
 * writing and every sentence. This file turns those into nodes, which is the
 * split public/qr.js and public/device-view.js already use here -- it is what
 * lets the plan, the refusals and the copy be tested under `node --test` with
 * no browser at all, and it keeps the one file that touches the document
 * small enough to read in a sitting.
 *
 * Nothing is ever assigned to innerHTML. test/public/no-html-sinks.test.js
 * scans every file in this directory via readdirSync, so this one is covered
 * by that rule automatically rather than by being remembered.
 *
 * `doc = globalThis.document` rather than a bare `document` throughout: a
 * default parameter is evaluated on ENTRY, before any guard can return, so a
 * bare reference throws outside a browser even for a call that was about to
 * bail. Identical in a browser; the difference is that a test can call it.
 */

import { installNote } from './install.js';
import { burnSteps, imageNameFrom } from './burn-steps.js';
import {
    fallbackSteps,
    runInstall,
    supportsDirectoryPicker,
} from './install-card.js';


/**
 * The button, built as nodes.
 *
 * Returns null where the browser cannot write -- absent rather than present
 * and disabled, because a disabled button with no explanation is a worse
 * answer than the download that is already sitting next to it. The caller
 * shows `fallbackSteps` in that case.
 */
export function installButton({
    target,
    doc = globalThis.document,
    win = globalThis,
    onClick,
} = {}) {
    if (!supportsDirectoryPicker(win)) {
        return null;
    }
    const note = installNote(target);
    if (!note.toCard) {
        return null;
    }
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'btn quiet';
    /* textContent, never markup -- public/app.js's rule, enforced by
     * test/public/no-html-sinks.test.js over every file in this directory. */
    button.textContent = `Install to ${note.medium}`;
    button.setAttribute('title', `Write the game straight onto your ${note.medium}`);
    if (onClick) {
        button.addEventListener('click', onClick);
    }
    return button;
}

/**
 * A panel of lines, as nodes.
 *
 * A static region rather than a modal, following public/app.js: this repo has
 * no modal and says why. Each line is its own paragraph so a screen reader
 * gets the breaks.
 */
export function linesPanel(lines, { doc = globalThis.document, className = 'install-plan' } = {}) {
    const box = doc.createElement('div');
    box.className = className;
    for (const line of lines) {
        const p = doc.createElement('p');
        p.textContent = line;
        box.append(p);
    }
    return box;
}

/**
 * The plan, plus the second click.
 *
 * Returns the node AND a promise that settles when the user answers, so the
 * two-click rule lives in one tested place rather than being reassembled in
 * each page that offers the button. `Write` is the primary action here and
 * only here -- by this point the folder has been chosen and the files named,
 * which is the only moment a card write is an informed yes.
 *
 * Escape cancels, matching public/app.js's dismissible regions. There is no
 * modal in this repo and this does not add one.
 */
export function confirmRegion(lines, { doc = globalThis.document, medium = 'card' } = {}) {
    const box = linesPanel(lines, { doc, className: 'install-plan' });

    const actions = doc.createElement('p');
    const yes = doc.createElement('button');
    yes.type = 'button';
    yes.className = 'btn';
    yes.textContent = `Write to the ${medium}`;
    const no = doc.createElement('button');
    no.type = 'button';
    no.className = 'btn quiet';
    no.textContent = 'Cancel';
    actions.append(yes, no);
    box.append(actions);

    let settle = () => {};
    const answered = new Promise((resolve) => { settle = resolve; });
    const finish = (value) => {
        yes.disabled = true;
        no.disabled = true;
        settle(value);
    };
    yes.addEventListener('click', () => finish(true));
    no.addEventListener('click', () => finish(false));
    box.addEventListener('keydown', (event) => {
        if (event?.key === 'Escape') {
            finish(false);
        }
    });

    return { node: box, answered, yes, no };
}

/**
 * Joins the flow to a page: a slot for the button and a panel for the words.
 *
 * ONE COPY FOR BOTH SURFACES. The game page and the build-done card offer the
 * same thing, and Prompt 45 asks for it in both places -- two copies of this
 * would be two places for the fallback to be forgotten, which is the branch
 * most visitors actually take.
 *
 * The fetch is injected so the module stays testable with no network. The
 * package is fetched HERE rather than inside runInstall for the same reason:
 * runInstall takes bytes.
 */
export function wireInstallToCard({
    /* `globalThis.document` rather than a bare `document`, here and in the
     * three builders above: a default parameter is evaluated on ENTRY, before
     * the guard below can return, so a bare reference throws a ReferenceError
     * outside a browser even for a call that was about to bail. Identical in
     * a browser; the difference is that a test can call this at all. */
    slot,
    panel,
    target,
    downloadUrl,
    /* The disc image's URL, for a disc target's burn command. Separate from
     * downloadUrl, which is the card package. */
    discUrl = null,
    doc = globalThis.document,
    win = globalThis,
    fetchImpl = (...args) => win.fetch(...args),
} = {}) {
    if (!slot || !panel) {
        return null;
    }
    const note = installNote(target);
    /* A card target needs a package to install; a disc target needs only its
     * image URL, and the two arrive in different fields. */
    if (note.toCard && !downloadUrl) {
        return null;
    }

    const show = (lines) => {
        panel.hidden = false;
        panel.replaceChildren(linesPanel(lines, { doc }));
    };

    /*
     * THE FALLBACK IS THE BRANCH MOST PEOPLE GET, so it is written first.
     * Where the browser cannot write to a directory the button is absent --
     * not disabled, which would be a dead control with no explanation -- and
     * the per-console steps appear instead. For a disc target there is no
     * card step at all and the note beside the download already says so.
     */
    if (!note.toCard) {
        /*
         * A DISC TARGET SHOWS THE BURN COMMAND, which is the last clause of
         * Prompt 45: `forge burn` prints the exact one command, and "the web
         * shows the same". Before this the page said "burn it following the
         * included README" -- a redirection to a file inside a zip the reader
         * has not opened. public/burn-steps.js holds the commands and is
         * pinned against cli/burn.js's, byte for byte.
         *
         * Only when there is really an image: a game with no disc built yet
         * gets no command for a file it does not have.
         */
        const image = imageNameFrom(discUrl);
        if (image) {
            show(burnSteps(image));
        }
        return null;
    }
    if (!supportsDirectoryPicker(win)) {
        show(fallbackSteps(target));
        return null;
    }

    const button = installButton({ target, doc, win });
    if (!button) {
        return null;
    }
    button.addEventListener('click', async () => {
        button.disabled = true;
        try {
            const response = await fetchImpl(downloadUrl);
            if (!response.ok) {
                throw new Error(`the package would not download (${response.status})`);
            }
            const bytes = new Uint8Array(await response.arrayBuffer());
            await runInstall({
                archiveBytes: bytes,
                target,
                win,
                onDone: show,
                onError: (message) => show([message]),
                confirm: async (plan, lines) => {
                    const region = confirmRegion(lines, { doc, medium: note.medium });
                    panel.hidden = false;
                    panel.replaceChildren(region.node);
                    return region.answered;
                },
            });
        } catch (error) {
            show([error?.message ?? String(error)]);
        } finally {
            button.disabled = false;
        }
    });
    slot.replaceChildren(button);
    return button;
}
