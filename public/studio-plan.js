/*
 * studio-plan.js -- a parsed PLAN.md turned into rows and a total, with no DOM.
 *
 * A SIBLING MODULE for the reason studio-view.js is one: studio.js resolves
 * its elements with document.getElementById at module scope, so importing it
 * under `node --test` throws before the first assertion, and this repo is not
 * allowed a jsdom devDependency. More than style, it is the only way this
 * logic is covered AT ALL -- the express-gated server tests skip in CI, which
 * has no `npm install`, so a pure module is the only kind of test the gate
 * actually executes.
 *
 * THE INPUT IS forge/plan.js's OWN PARSE, not markdown. The plan contract has
 * four refusals and five warnings and an em dash nobody types, and a second
 * parser in the front end would drift from it the first time the contract
 * moved. The server parses; this decides what the panel says.
 *
 * ABSENT STATUS MEANS UNTOUCHED, WHICH IS NOT THE SAME AS FAILED. That is the
 * load-bearing direction in forge/plan.js and in CLAUDE.md, and it is why
 * there are four states here rather than two: `done`, `in progress`, "not
 * started", and -- the one that is easy to forget -- a status string this
 * front end does not recognise. The parser accepts ANY string as a status, so
 * a future value, or a model writing something of its own, must be shown
 * VERBATIM rather than coerced into one of ours. Coercing it would report a
 * state the file does not claim.
 */

/* `done` and `in progress` are forge/studio.js's two exported constants. They
 * are spelled here rather than imported because public/ never imports from
 * forge/ -- the front end is served as static files and has no bundler, so a
 * `../forge/` import would be a 404 in a browser. The cross-language pin that
 * keeps these honest is the job of a test, not of a shared import. */
export const STATE_DONE = 'done';
export const STATE_IN_PROGRESS = 'in progress';

/**
 * One milestone, as the panel needs it.
 *
 * `chip` is a class string from app.css rather than a colour: `.state` on its
 * own is already the amber in-progress chip, `.state.ok` is the green done
 * one, and `.badge.mute` is the grey "nothing has happened here yet". Naming
 * classes keeps the light theme working for free, since every one of those
 * reads its colour from a token that both themes define.
 */
function milestoneRow(milestone, { activeId }) {
    const raw = typeof milestone.status === 'string' ? milestone.status.trim() : '';
    const status = raw.toLowerCase();

    let state = 'notStarted';
    let chip = 'badge mute';
    let label = 'Not started';

    if (milestone.done || status === STATE_DONE) {
        state = 'done';
        chip = 'state ok';
        label = 'Done';
    } else if (status === STATE_IN_PROGRESS) {
        state = 'inProgress';
        chip = 'state';
        label = 'In progress';
    } else if (raw !== '') {
        /* Verbatim, and amber: something has been written here, so it is not
         * untouched, and we will not pretend to know which of ours it is. */
        state = 'other';
        chip = 'state';
        label = raw;
    }

    const body = milestone.body ?? '';

    return {
        id: milestone.id,
        n: milestone.n,
        title: milestone.title ?? '',
        body,
        /*
         * The body WITHOUT its acceptance paragraph.
         *
         * forge/plan.js's `body` is the whole milestone section and therefore
         * INCLUDES the `**Acceptance:**` block that `acceptance` also carries
         * -- so a panel rendering both shows that paragraph twice, the second
         * time with its literal `**` markers still attached. Caught by looking
         * at the rendered page rather than at the parse: both fields are
         * individually correct and the duplication only exists on screen.
         *
         * `body` is kept as well, because stripping is this consumer's
         * decision and not a correction to the parser.
         */
        prose: stripAcceptance(body),
        /* null, not '', so a caller can tell "no acceptance line" -- which
         * planWarnings() reports -- from an empty one. */
        acceptance: milestone.acceptance ?? null,
        state,
        chip,
        label,
        /*
         * Exactly one row starts expanded: the one a session would resume.
         * Opening all of them buries the plan in prose, and opening none makes
         * a click-to-expand list look like a list of headings with nothing in
         * it. `activeId` comes from nextOpenMilestone's rule -- the first that
         * is not done -- which is the same milestone `forge studio` would pick
         * with no --milestone flag, so the page agrees with the command.
         */
        expanded: milestone.id === activeId,
    };
}

/**
 * The whole panel: rows, the progress total, and the milestone a session
 * would resume.
 *
 * @param {object|null} plan `parsePlan()`'s answer, or null when there is no
 *                           plan to read yet -- which is a normal state, not
 *                           an error: a repository gets a PLAN.md when
 *                           somebody writes one.
 * @param {string[]} warnings `planWarnings()`'s answer. Passed through rather
 *                            than recomputed; they are advisory and the panel
 *                            shows them without blocking on them.
 * @returns {{title: string|null, goal: string, rows: object[],
 *            progress: object, activeId: string|null, warnings: string[],
 *            empty: boolean}}
 */
export function planView(plan, { warnings = [] } = {}) {
    const milestones = Array.isArray(plan?.milestones) ? plan.milestones : [];

    if (milestones.length === 0) {
        return {
            title: plan?.title ?? null,
            goal: plan?.goal ?? '',
            rows: [],
            progress: progressOf([]),
            activeId: null,
            warnings,
            empty: true,
        };
    }

    /* The first not-done milestone, which is nextOpenMilestone's rule. Note it
     * is NOT "the first with no status": a milestone marked `in progress` is
     * the one being worked on and is exactly what a session resumes. */
    const active = milestones.find((m) => !(m.done || statusIs(m, STATE_DONE))) ?? null;
    const activeId = active?.id ?? null;
    const rows = milestones.map((m) => milestoneRow(m, { activeId }));

    return {
        title: plan?.title ?? null,
        goal: plan?.goal ?? '',
        rows,
        progress: progressOf(rows),
        activeId,
        warnings,
        empty: false,
    };
}

/*
 * Everything before the `**Acceptance:**` line, and everything before a
 * `**Status:**` line too.
 *
 * Both are bold fields the parser lifts out separately and the panel renders
 * in their own places, so leaving either in the prose shows it twice. The
 * pattern is forge/plan.js's own -- optional bold markers, case-insensitive --
 * because matching only `**Acceptance:**` would miss the plain `Acceptance:`
 * the parser also accepts, and a plan written that way would duplicate while
 * one written the documented way did not.
 */
const FIELD_LINE = /^[ \t]*(?:\*\*)?(?:Acceptance|Status):/im;

export function stripAcceptance(body) {
    const text = String(body ?? '');
    const match = FIELD_LINE.exec(text);
    return (match ? text.slice(0, match.index) : text).trim();
}

function statusIs(milestone, want) {
    return typeof milestone.status === 'string'
        && milestone.status.trim().toLowerCase() === want;
}

/**
 * The numbers beside the bar.
 *
 * ONE BAR, THREE STATES, AND NO HALF-COUNTING. `<progress>` carries a single
 * value, so `in progress` cannot be a fraction of a done milestone without
 * inventing a weight nothing measures. The bar counts what is FINISHED and
 * the sentence beside it names the rest -- which is also the honest reading of
 * a plan, since an in-progress milestone has delivered nothing yet.
 */
export function progressOf(rows) {
    const total = rows.length;
    const done = rows.filter((row) => row.state === 'done').length;
    const inProgress = rows.filter((row) => row.state === 'inProgress' || row.state === 'other')
        .length;

    /* Rounded for display only; `value`/`max` on the element stay integers so
     * the bar itself never disagrees with the sentence. */
    const percent = total === 0 ? 0 : Math.round((done / total) * 100);

    let label = `${done} of ${total} done`;
    if (total === 0) {
        label = 'no milestones yet';
    } else if (inProgress > 0) {
        label += `, ${inProgress} in progress`;
    }

    return { done, total, inProgress, percent, label };
}
