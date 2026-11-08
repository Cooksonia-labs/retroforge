/*
 * The Studio milestone panel, over forge/plan.js's real parse.
 *
 * THE PRIMARY FIXTURE IS THE REAL FILE. templates/stealth-3d/PLAN.md is on
 * main, is the plan `forge studio` actually resumes, and is parsed here by the
 * real parsePlan rather than by a hand-written approximation of it. A string
 * fixture would let the panel and the contract drift apart silently, which is
 * exactly how a "the plan says 2 of 5" assertion keeps passing after the plan
 * stops saying that. The synthetic cases below exist only for the states the
 * real file does not currently contain.
 *
 * AND IT IS KEYED OFF THE FILE, NOT OFF A COPIED NUMBER. The counts are
 * derived from the parse in the test itself, so adding a milestone to that
 * plan cannot leave a test asserting a stale total while claiming to cover it.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parsePlan, planWarnings } from '../../forge/plan.js';
import { STATUS_DONE, STATUS_IN_PROGRESS } from '../../forge/studio.js';
import { planView, progressOf, STATE_DONE, STATE_IN_PROGRESS } from '../../public/studio-plan.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const REAL_PLAN = join(ROOT, 'templates', 'stealth-3d', 'PLAN.md');

/* The em dash is written as a constant rather than pasted, the same reason
 * test/forge/plan.test.js does it: an editor that normalises dashes would
 * otherwise defang the case silently. */
const EM = '—';

function planOf(markdown) {
    const parsed = parsePlan(markdown);
    return planView(parsed, { warnings: planWarnings(parsed) });
}

function milestone({ id, title, body = 'Some work.', acceptance = 'It passes.', status = null }) {
    const lines = [`### ${id} ${EM} ${title}`, '', body, '', `**Acceptance:** ${acceptance}`];
    if (status !== null) {
        lines.push('', `**Status:** ${status}`);
    }
    return lines.join('\n');
}

function synthetic(...bodies) {
    return ['# A project', '', '## Goal', '', 'To be a project.', '', '## Milestones', '',
        ...bodies, '', '## Constraints', '', '- One.', ''].join('\n');
}

/* ------------------------------------------------------- the real plan ---- */

test('the plan the studio actually resumes reads as rows with a total', () => {
    const parsed = parsePlan(readFileSync(REAL_PLAN, 'utf8'));
    const view = planView(parsed, { warnings: planWarnings(parsed) });

    assert.equal(view.title, 'Lamplight');
    assert.ok(view.goal.length > 0, 'the goal section should carry prose');
    assert.equal(view.empty, false);

    /* Derived from the file, never copied: the whole point of reading the real
     * plan is that this cannot go stale. */
    assert.equal(view.rows.length, parsed.milestones.length);
    assert.equal(
        view.progress.done,
        parsed.milestones.filter((m) => m.done).length,
    );
    assert.equal(view.progress.total, parsed.milestones.length);
});

test('that plan has milestones in BOTH states, or this suite is proving less than it looks', () => {
    /*
     * The control for the test above. If stealth-3d/PLAN.md were all-done or
     * all-untouched, every assertion here would still pass while covering one
     * state -- which is the failure mode of a fixture nobody re-reads. This
     * fails loudly when the file stops being a mixed case, so whoever marks
     * the last milestone done gets told to add a synthetic row instead.
     */
    const view = planOf(readFileSync(REAL_PLAN, 'utf8'));
    const states = new Set(view.rows.map((row) => row.state));

    assert.ok(states.has('done'), `expected a done milestone, saw ${[...states].join(', ')}`);
    assert.ok(
        states.has('notStarted'),
        `expected an untouched milestone, saw ${[...states].join(', ')}`,
    );
});

test('the row a session would resume is the one that starts expanded', () => {
    const view = planOf(readFileSync(REAL_PLAN, 'utf8'));
    const expanded = view.rows.filter((row) => row.expanded);

    assert.equal(expanded.length, 1, 'exactly one row opens, or the panel is unreadable');
    assert.equal(expanded[0].id, view.activeId);
    /* nextOpenMilestone's rule: the first that is not done. */
    assert.equal(expanded[0].id, view.rows.find((row) => row.state !== 'done').id);
});

/* ------------------------------------------------------------- states ---- */

test('an absent Status reads as not started, never as failed', () => {
    /*
     * The direction forge/plan.js and CLAUDE.md both insist on. Reading a
     * missing status as a failure would paint an untouched plan red and
     * invite somebody to "fix" work that was never begun.
     */
    const view = planOf(synthetic(milestone({ id: 'M1', title: 'Untouched' })));
    const [row] = view.rows;

    assert.equal(row.state, 'notStarted');
    assert.equal(row.label, 'Not started');
    assert.equal(row.chip, 'badge mute', 'grey, not red');
});

test('in progress is the amber chip the brief asks for, and done is not', () => {
    const view = planOf(synthetic(
        milestone({ id: 'M1', title: 'Finished', status: STATUS_DONE }),
        milestone({ id: 'M2', title: 'Underway', status: STATUS_IN_PROGRESS }),
    ));

    /* `.state` with no modifier is already app.css's amber chip; `.state.ok`
     * is the green one. Asserting the CLASS rather than a colour is what keeps
     * the light theme correct without a second assertion. */
    assert.equal(view.rows[1].chip, 'state');
    assert.equal(view.rows[1].label, 'In progress');
    assert.equal(view.rows[0].chip, 'state ok');
    assert.equal(view.rows[0].label, 'Done');
});

test('a status this front end does not know is shown VERBATIM, not coerced', () => {
    /*
     * forge/plan.js accepts any string as a status, so a value added later --
     * or one a model wrote itself -- must not be flattened into ours. Showing
     * "blocked" as "In progress" would report a state the file does not claim,
     * and showing it as "Not started" would be worse still.
     */
    const view = planOf(synthetic(
        milestone({ id: 'M1', title: 'Stuck', status: 'blocked on hardware' }),
    ));
    const [row] = view.rows;

    assert.equal(row.state, 'other');
    assert.equal(row.label, 'blocked on hardware');
    assert.notEqual(row.state, 'notStarted', 'something was written here');
});

test('Status is matched case- and whitespace-insensitively, like the parser', () => {
    const view = planOf(synthetic(
        milestone({ id: 'M1', title: 'Shouty', status: '  DONE  ' }),
        milestone({ id: 'M2', title: 'Mixed', status: 'In Progress' }),
    ));

    assert.equal(view.rows[0].state, 'done');
    assert.equal(view.rows[1].state, 'inProgress');
});

test('the prose does not repeat the acceptance paragraph', () => {
    /*
     * FOUND ON THE RENDERED PAGE, NOT IN THE PARSE. forge/plan.js's `body` is
     * the whole milestone section and so INCLUDES the `**Acceptance:**` block
     * that `acceptance` also carries. Both fields are individually correct;
     * the duplication exists only once something renders both, and it showed
     * up as the paragraph appearing twice with its literal `**` still on it.
     */
    const view = planOf(synthetic(
        milestone({ id: 'M1', title: 'A', body: 'UNIQUE-PROSE here.', acceptance: 'UNIQUE-ACC holds.' }),
    ));
    const [row] = view.rows;

    assert.match(row.prose, /UNIQUE-PROSE/, 'the prose survives');
    assert.doesNotMatch(row.prose, /UNIQUE-ACC/, 'the acceptance does not appear twice');
    assert.doesNotMatch(row.prose, /\*\*Acceptance/, 'nor its bold marker');
    assert.match(row.acceptance, /UNIQUE-ACC/, 'and it is still available on its own');
});

test('a Status line with NO acceptance above it is still kept out of the prose', () => {
    /*
     * THE ORDER OF THE FIXTURE IS THE WHOLE TEST, and the first version got
     * it wrong. With an `**Acceptance:**` line present, the strip cuts there
     * and the Status line goes with it -- so the `Status` half of the pattern
     * is never exercised and deleting it changed nothing. A mutation proved
     * that: the suite stayed green with `Status` removed from the regex.
     *
     * A milestone with a Status and no Acceptance is the only input that
     * reaches it. forge/plan.js only WARNS about a missing acceptance line
     * rather than refusing, so this is a plan that really can arrive.
     */
    const view = planOf(synthetic([
        '### M1 — A', '', 'UNIQUE-PROSE.', '', '**Status:** done', '',
    ].join('\n')));

    assert.match(view.rows[0].prose, /UNIQUE-PROSE/);
    assert.doesNotMatch(view.rows[0].prose, /Status/, 'the chip renders it; the prose must not');
    assert.equal(view.rows[0].state, 'done', 'and it is still read as the status');
});

test('a plain "Acceptance:" with no bold markers is stripped as well', () => {
    /* forge/plan.js accepts the unbolded form, so matching only the bold one
     * would duplicate for a plan written that way while a documented one
     * looked fine -- the kind of difference nobody tests for. */
    const view = planOf(synthetic([
        '### M1 — A', '', 'UNIQUE-PROSE.', '', 'Acceptance: UNIQUE-ACC holds.', '',
    ].join('\n')));

    assert.doesNotMatch(view.rows[0].prose, /UNIQUE-ACC/);
    assert.match(view.rows[0].prose, /UNIQUE-PROSE/);
});

test('a milestone with no acceptance keeps its whole body as prose', () => {
    const view = planOf(synthetic([
        '### M1 — A', '', 'JUST-PROSE and nothing else.', '',
    ].join('\n')));

    assert.match(view.rows[0].prose, /JUST-PROSE/);
    assert.equal(view.rows[0].acceptance, null);
});

test('each row carries its own acceptance, and null when there is none', () => {
    const view = planOf(synthetic(
        milestone({ id: 'M1', title: 'With', acceptance: 'MARKER-ONE holds.' }),
        milestone({ id: 'M2', title: 'Also', acceptance: 'MARKER-TWO holds.' }),
    ));

    assert.match(view.rows[0].acceptance, /MARKER-ONE/);
    assert.match(view.rows[1].acceptance, /MARKER-TWO/);
    assert.doesNotMatch(view.rows[0].acceptance, /MARKER-TWO/, 'not its neighbour\'s');
});

/* ----------------------------------------------------------- progress ---- */

test('the bar counts what is finished and the sentence names the rest', () => {
    const view = planOf(synthetic(
        milestone({ id: 'M1', title: 'A', status: STATUS_DONE }),
        milestone({ id: 'M2', title: 'B', status: STATUS_DONE }),
        milestone({ id: 'M3', title: 'C', status: STATUS_IN_PROGRESS }),
        milestone({ id: 'M4', title: 'D' }),
        milestone({ id: 'M5', title: 'E' }),
    ));

    assert.deepEqual(view.progress, {
        done: 2, total: 5, inProgress: 1, percent: 40,
        label: '2 of 5 done, 1 in progress',
    });
});

test('an in-progress milestone is never counted as a fraction of a done one', () => {
    /*
     * `<progress>` has one value. Weighting a part-done milestone would put a
     * number on screen that nothing measured, and the bar would disagree with
     * the sentence beside it.
     */
    const view = planOf(synthetic(
        milestone({ id: 'M1', title: 'A', status: STATUS_IN_PROGRESS }),
        milestone({ id: 'M2', title: 'B' }),
    ));

    assert.equal(view.progress.done, 0);
    assert.equal(view.progress.percent, 0);
    assert.match(view.progress.label, /0 of 2 done, 1 in progress/);
});

test('no milestones is an empty state with a true sentence, not a divide by zero', () => {
    assert.deepEqual(progressOf([]), {
        done: 0, total: 0, inProgress: 0, percent: 0, label: 'no milestones yet',
    });
});

test('no plan at all is empty rather than an error', () => {
    /* A repository gets a PLAN.md when somebody writes one. Until then the
     * panel has nothing to say and saying it is not a failure. */
    const view = planView(null);

    assert.equal(view.empty, true);
    assert.deepEqual(view.rows, []);
    assert.equal(view.activeId, null);
    assert.equal(view.title, null);
});

test('planWarnings are carried through rather than swallowed', () => {
    /* Advisory, not blocking: a plan with two milestones still renders. The
     * panel shows what the parser warned about so a malformed plan is visibly
     * malformed instead of quietly half-read. */
    const markdown = synthetic(
        milestone({ id: 'M1', title: 'A' }),
        milestone({ id: 'M2', title: 'B' }),
    );
    const view = planOf(markdown);

    assert.ok(view.warnings.length > 0, 'two milestones is a documented warning');
    assert.equal(view.rows.length, 2, 'and it still renders');
});

/* --------------------------------------------- the cross-language pin ---- */

test('the two status strings spelled here are forge/studio.js\'s own', () => {
    /*
     * public/ cannot import from forge/ -- it is served as static files with
     * no bundler, so `../forge/studio.js` would be a 404 in a browser. The
     * strings are therefore spelled twice, which is exactly the shape that
     * drifts: `in progress` becoming `in-progress` on one side only would
     * leave every in-progress milestone rendering as "Not started", with
     * nothing failing.
     *
     * This test can import both, so it is where the two are held together.
     */
    assert.equal(STATE_DONE, STATUS_DONE);
    assert.equal(STATE_IN_PROGRESS, STATUS_IN_PROGRESS);
});
