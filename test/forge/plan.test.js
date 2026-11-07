/*
 * Reading PLAN.md as data: milestone ids, acceptance, status, and the rewrite.
 *
 * THE CORPUS IS THE POINT OF THIS FILE. Prompt 33 fixed the plan's shape in a
 * PROMPT and asserted it nowhere against real output -- import.test.js checks
 * the instructions, not what a model wrote -- so every PLAN.md this parser
 * meets is model output, and exactly one has ever existed. The malformed cases
 * below are therefore not hypotheticals, they are the shapes a model or a human
 * editor plausibly produces, and each one asserts a NAMED error rather than a
 * crash or a silently wrong answer. A parser that threw "could not parse
 * PLAN.md" at all of them would send somebody to the wrong file.
 *
 * Every error assertion checks the message, not just the type. PlanError is the
 * type for all of them, so asserting the type alone would pass for the wrong
 * refusal -- which is the failure mode worth guarding here, because the useful
 * part of each message is the remedy it names.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
    PLAN_MAX_BYTES,
    PlanError,
    assertResumable,
    markMilestoneDone,
    markMilestoneStatus,
    milestoneById,
    nextOpenMilestone,
    parsePlan,
    planWarnings,
} from '../../forge/plan.js';

/* ---- the corpus ---- */

/*
 * The contract's shape, written with the EM DASH the contract actually uses
 * (U+2014). Spelled with an escape rather than pasted, so that an editor that
 * normalises dashes cannot quietly turn this fixture into the hyphen case below
 * and leave the em dash untested.
 */
const EM = '—';
const EN = '–';

const GOOD = `# Lamplight

## Goal

A courier crosses a lamplit depot without being seen.

## Milestones

### M1 ${EM} The depot stands up

The level loads and draws.

**Acceptance:** the DOL boots and the room is on screen.

### M2 ${EM} The courier moves

**Acceptance:** the stick moves the courier and walls stop it.

### M3 ${EM} One watchman

A patrol path and a vision cone.

**Acceptance:** walking into the cone is detected; walking behind a crate is not.

## Constraints

640x480, one framebuffer, 60 Hz.

## Open questions

Whether the meter should decay while crouched.
`;

/* ---- parsing the good case ---- */

test('the contract shape parses to addressable milestones', () => {
    const plan = parsePlan(GOOD);

    assert.equal(plan.title, 'Lamplight');
    assert.deepEqual(plan.milestones.map((m) => m.id), ['M1', 'M2', 'M3']);
    assert.deepEqual(plan.milestones.map((m) => m.n), [1, 2, 3]);
    assert.equal(plan.milestones[2].title, 'One watchman');
    assert.match(plan.goal, /crosses a lamplit depot/);
    assert.match(plan.constraints, /640x480/);
    assert.match(plan.openQuestions, /decay while crouched/);
});

test('each milestone carries its own acceptance line, not its neighbour\'s', () => {
    /*
     * The failure this catches is the off-by-one one: a parser that attached
     * the body to the wrong heading would still return three milestones with
     * three plausible acceptance lines, just shifted. Each line here names
     * something only its own milestone is about.
     */
    const plan = parsePlan(GOOD);
    assert.match(plan.milestones[0].acceptance, /the DOL boots/);
    assert.match(plan.milestones[1].acceptance, /the stick moves/);
    assert.match(plan.milestones[2].acceptance, /vision cone|into the cone/);
});

test('a plan with no Status lines reads as all work ahead of it', () => {
    /*
     * The important direction. Status is this file's invention, so every
     * PLAN.md written before it existed has none -- and must read as open, not
     * as finished.
     */
    const plan = parsePlan(GOOD);
    assert.deepEqual(plan.milestones.map((m) => m.done), [false, false, false]);
    assert.equal(nextOpenMilestone(plan).id, 'M1');
});

/* ---- the separator is not the requirement ---- */

for (const [label, heading] of [
    ['an em dash', `### M3 ${EM} One watchman`],
    ['an en dash', `### M3 ${EN} One watchman`],
    ['a hyphen', '### M3 - One watchman'],
    ['two hyphens', '### M3 -- One watchman'],
    ['a colon', '### M3: One watchman'],
    ['no separator at all', '### M3 One watchman'],
    ['extra spaces', '###   M3   --   One watchman'],
]) {
    test(`a milestone heading with ${label} still parses`, () => {
        const plan = parsePlan(`# P\n\n## Milestones\n\n${heading}\n\nBody.\n\n**Acceptance:** seen.\n`);
        assert.equal(plan.milestones.length, 1);
        assert.equal(plan.milestones[0].id, 'M3');
        assert.equal(plan.milestones[0].title, 'One watchman');
    });
}

test('a lower-case id on the command line finds the upper-case id in the file', () => {
    /* `--milestone m3`, `--milestone 3` and `--milestone #3` are all typed by
     * humans at a shell. Refusing them teaches nobody anything. */
    const plan = parsePlan(GOOD);
    for (const spelling of ['M3', 'm3', '3', '#3', ' M3 ']) {
        assert.equal(milestoneById(plan, spelling).id, 'M3', `${spelling} should find M3`);
    }
});

/* ---- the refusals, each by name ---- */

test('an empty plan says a plan is missing and how to get one', () => {
    assert.throws(() => parsePlan('   \n  \n'), (error) => {
        assert.ok(error instanceof PlanError);
        assert.match(error.message, /is empty/);
        assert.match(error.message, /forge import/);
        return true;
    });
});

test('a plan with no milestones names the heading shape it wanted', () => {
    const noMilestones = '# P\n\n## Goal\n\nSomething.\n\n## Constraints\n\nNone.\n';
    assert.throws(() => parsePlan(noMilestones), (error) => {
        assert.match(error.message, /no milestones/);
        assert.match(error.message, /### M1/);
        return true;
    });
});

test('milestones written with two hashes are named, with the fix', () => {
    /*
     * `## M1` instead of `### M1` is the most likely single typo in the whole
     * contract, and it is invisible when rendered: both are headings and both
     * look like a milestone to a reader.
     */
    const demoted = `# P\n\n## Milestones\n\n## M1 ${EM} First\n\nBody.\n\n## M2 ${EM} Second\n\nBody.\n`;
    assert.throws(() => parsePlan(demoted), (error) => {
        assert.match(error.message, /M1, M2/);
        assert.match(error.message, /three hashes/);
        return true;
    });
});

test('a stray two-hash milestone beside good ones is a warning, not a refusal', () => {
    /*
     * The other side of the test above, and the reason the throw is guarded on
     * "nothing parsed at all". A plan with three real milestones and one typo
     * is still a plan you can resume M1 of; refusing would be this program
     * being tidier than its user.
     */
    const mixed = `${GOOD}\n## M9 ${EM} Stray\n\nBody.\n`;
    const plan = parsePlan(mixed);
    assert.deepEqual(plan.milestones.map((m) => m.id), ['M1', 'M2', 'M3']);
    assert.ok(planWarnings(plan).some((w) => /two hashes/.test(w)));
});

test('a duplicate id is refused, because there is no one M3 to resume', () => {
    const duplicated = GOOD + `\n### M3 ${EM} One watchman, again\n\nBody.\n\n**Acceptance:** x.\n`;
    assert.throws(() => parsePlan(duplicated), (error) => {
        assert.match(error.message, /M3/);
        assert.match(error.message, /more than once/);
        return true;
    });
});

test('a milestone with no body refuses with the milestone named', () => {
    const plan = parsePlan(`# P\n\n## Milestones\n\n### M1 ${EM} Thin\n\n### M2 ${EM} Real\n\nBody.\n\n**Acceptance:** x.\n`);
    assert.throws(() => assertResumable(plan.milestones[0]), (error) => {
        assert.match(error.message, /^M1 /);
        assert.match(error.message, /empty milestone/);
        return true;
    });
    /* M2 is still workable. One thin milestone must not poison the plan. */
    assert.equal(assertResumable(plan.milestones[1]).id, 'M2');
});

test('a milestone with no acceptance line refuses, naming what to add', () => {
    const plan = parsePlan(`# P\n\n## Milestones\n\n### M1 ${EM} No bar\n\nSome work.\n`);
    assert.throws(() => assertResumable(plan.milestones[0]), (error) => {
        assert.match(error.message, /Acceptance/);
        assert.match(error.message, /when it is finished/);
        return true;
    });
});

test('an unknown milestone id lists the ids that exist', () => {
    /* The useful half of "there is no M7" is "there is M1, M2, M3". */
    const plan = parsePlan(GOOD);
    assert.throws(() => milestoneById(plan, 'M7'), (error) => {
        assert.match(error.message, /M7 is not in this plan/);
        assert.match(error.message, /M1, M2, M3/);
        return true;
    });
});

test('a non-id argument is refused with an example of an id', () => {
    const plan = parsePlan(GOOD);
    assert.throws(() => milestoneById(plan, 'the camera one'), (error) => {
        assert.match(error.message, /not a milestone id/);
        assert.match(error.message, /M1, M2, M3/);
        return true;
    });
});

test('a file far too large to be a plan is refused before it is parsed', () => {
    const huge = `# P\n\n## Milestones\n\n### M1 ${EM} x\n\n` + 'y'.repeat(PLAN_MAX_BYTES);
    assert.throws(() => parsePlan(huge, { source: 'some.iso' }), (error) => {
        assert.match(error.message, /some\.iso/);
        assert.match(error.message, /--plan path/);
        return true;
    });
});

test('the source name given reaches every message', () => {
    /*
     * --plan can point anywhere, so "PLAN.md is empty" would name a file the
     * operator never mentioned.
     */
    assert.throws(() => parsePlan('', { source: 'templates/stealth-3d/PLAN.md' }), (error) => {
        assert.match(error.message, /templates\/stealth-3d\/PLAN\.md/);
        return true;
    });
});

/* ---- warnings are not refusals ---- */

test('out-of-order and gappy ids parse, and are reported', () => {
    const scrambled = `# P\n\n## Milestones\n\n### M3 ${EM} Third\n\nB.\n\n**Acceptance:** a.\n\n### M1 ${EM} First\n\nB.\n\n**Acceptance:** a.\n\n### M6 ${EM} Sixth\n\nB.\n\n**Acceptance:** a.\n`;
    const plan = parsePlan(scrambled);
    assert.deepEqual(plan.milestones.map((m) => m.id), ['M3', 'M1', 'M6']);

    const warnings = planWarnings(plan);
    assert.ok(warnings.some((w) => /out of order/.test(w)), warnings.join(' | '));
    assert.ok(warnings.some((w) => /skips/.test(w)), warnings.join(' | '));

    /* And all three are still resumable, which is the point. */
    for (const m of plan.milestones) {
        assert.equal(assertResumable(m).id, m.id);
    }
});

test('a tidy plan produces no warnings at all', () => {
    /*
     * The control that stops every warning assertion above from being vacuous:
     * if planWarnings() returned something for everything, "it warned" would
     * prove nothing about the case under test.
     */
    assert.deepEqual(planWarnings(parsePlan(GOOD)), []);
});

/* ---- status and the rewrite ---- */

test('a Status line marks a milestone done and moves the next-open pointer', () => {
    const { markdown, changed } = markMilestoneDone(GOOD, 'M1');
    assert.equal(changed, true);

    const plan = parsePlan(markdown);
    assert.equal(plan.milestones[0].done, true);
    assert.equal(plan.milestones[1].done, false);
    assert.equal(nextOpenMilestone(plan).id, 'M2');
});

test('marking done twice is idempotent and adds no second Status line', () => {
    const once = markMilestoneDone(GOOD, 'M1').markdown;
    const twice = markMilestoneDone(once, 'M1');
    assert.equal(twice.changed, false);
    assert.equal(twice.markdown, once);
    assert.equal((once.match(/Status:/g) ?? []).length, 1);
});

test('an existing Status line is replaced, never duplicated', () => {
    const inProgress = GOOD.replace(
        '**Acceptance:** the DOL boots and the room is on screen.',
        '**Acceptance:** the DOL boots and the room is on screen.\n\n**Status:** in progress',
    );
    const { markdown } = markMilestoneDone(inProgress, 'M1');
    const plan = parsePlan(markdown);
    assert.equal(plan.milestones[0].done, true);
    assert.equal((markdown.match(/Status:/g) ?? []).length, 1);
});

test('the Status line lands next to Acceptance, inside its own milestone', () => {
    const { markdown } = markMilestoneDone(GOOD, 'M2');
    const lines = markdown.split('\n');
    const acceptance = lines.findIndex((l) => /the stick moves the courier/.test(l));
    assert.ok(acceptance > 0);
    assert.match(lines[acceptance + 1], /\*\*Status:\*\* done/);
    /* And it did not leak into M3. */
    assert.equal(parsePlan(markdown).milestones[2].done, false);
});

test('marking done is exactly one inserted line and no other edit', () => {
    /*
     * This edits somebody else's file and the result arrives in a pull request
     * they read. A rewrite that reflowed the document would bury the one line
     * that changed -- so the assertion is structural: delete the inserted line
     * from the result and the original must come back, character for
     * character. That catches a reflow, a dropped blank line and a changed
     * heading, none of which a "contains Status: done" check would notice.
     */
    const { markdown } = markMilestoneDone(GOOD, 'M3');
    const before = GOOD.split('\n');
    const after = markdown.split('\n');

    assert.equal(after.length, before.length + 1);

    const insertedAt = after.findIndex((line, i) => line !== before[i]);
    assert.ok(insertedAt >= 0, 'something should have changed');
    assert.match(after[insertedAt], /^\*\*Status:\*\* done$/);

    const withoutInsertion = [...after];
    withoutInsertion.splice(insertedAt, 1);
    assert.equal(withoutInsertion.join('\n'), GOOD);
});

test('a CRLF plan comes back as CRLF', () => {
    /*
     * Not cosmetic. Converting the line endings of a file edited on Windows
     * shows EVERY line as changed, which hides the one that did.
     */
    const crlf = GOOD.replace(/\n/g, '\r\n');
    const plan = parsePlan(crlf);
    assert.deepEqual(plan.milestones.map((m) => m.id), ['M1', 'M2', 'M3']);

    const { markdown } = markMilestoneDone(crlf, 'M1');
    assert.ok(markdown.includes('\r\n'), 'the CRLF endings should survive');
    assert.equal(/[^\r]\n/.test(markdown), false, 'no bare LF should have been introduced');
    assert.equal(parsePlan(markdown).milestones[0].done, true);
});

test('every milestone done leaves no next open one', () => {
    let markdown = GOOD;
    for (const id of ['M1', 'M2', 'M3']) {
        markdown = markMilestoneDone(markdown, id).markdown;
    }
    assert.equal(nextOpenMilestone(parsePlan(markdown)), null);
});

test('a milestone already done refuses to be resumed, and says how to reopen it', () => {
    const markdown = markMilestoneDone(GOOD, 'M2').markdown;
    const plan = parsePlan(markdown);
    assert.throws(() => assertResumable(plan.milestones[1]), (error) => {
        assert.match(error.message, /already marked done/);
        assert.match(error.message, /Status line/);
        return true;
    });
});

test('a milestone can be marked in progress, which is not done', () => {
    /*
     * The honest middle. A session that did three quarters of a milestone has
     * to be able to say so, and leaving the status ABSENT is not the
     * alternative -- absent means untouched, so a milestone somebody spent a
     * session and real money on would read as work nobody had started.
     */
    const { markdown, changed } = markMilestoneStatus(GOOD, 'M1', 'in progress');
    assert.equal(changed, true);

    const plan = parsePlan(markdown);
    assert.equal(plan.milestones[0].status, 'in progress');
    assert.equal(plan.milestones[0].done, false);
    assert.equal(nextOpenMilestone(plan).id, 'M1', 'in progress must stay the next open one');
});

test('a status can be revised, in either direction, without a second line', () => {
    const inProgress = markMilestoneStatus(GOOD, 'M2', 'in progress').markdown;
    const done = markMilestoneStatus(inProgress, 'M2', 'done').markdown;
    assert.equal(parsePlan(done).milestones[1].done, true);
    assert.equal((done.match(/Status:/g) ?? []).length, 1);

    /* And back, because a milestone that turned out not to be finished has to
     * be reopenable by the thing that closed it. */
    const reopened = markMilestoneStatus(done, 'M2', 'in progress').markdown;
    assert.equal(parsePlan(reopened).milestones[1].done, false);
    assert.equal((reopened.match(/Status:/g) ?? []).length, 1);
});

test('rewriting a status to the same value changes nothing', () => {
    const once = markMilestoneStatus(GOOD, 'M1', 'in progress').markdown;
    const again = markMilestoneStatus(once, 'M1', 'in progress');
    assert.equal(again.changed, false);
    assert.equal(again.markdown, once);
});

test('an empty status is refused rather than written as a blank line', () => {
    for (const bad of ['', '   ', null, 7]) {
        assert.throws(() => markMilestoneStatus(GOOD, 'M1', bad), (error) => {
            assert.match(error.message, /needs a word/);
            return true;
        }, `${JSON.stringify(bad)} should be refused`);
    }
});

/* ---- the acceptance is a PARAGRAPH, which the corpus above never tested ---- */

/*
 * EVERY ACCEPTANCE IN THE CORPUS ABOVE FITS ON ONE LINE, and that is why two
 * real bugs shipped past it.
 *
 * The corpus varies the separator, the heading level, the ordering, duplicate
 * ids, a missing acceptance, an empty body and CRLF -- and never varies
 * wrapping. Every document in this repository is hard-wrapped at about 79
 * columns, so a real acceptance is almost always several lines; the parser took
 * only the first, and `markMilestoneStatus` spliced `**Status:**` in after it.
 *
 * What that produced, on the plan this repository ships:
 *
 *     M1 -> "`./toolchain/build.sh templates/stealth-3d --target wii` and"
 *
 * an acceptance ending in the word "and" -- and a plan whose criterion read
 * "...recorded in the project / **Status:** done / memory as a hardware
 * finding...". `done()` asks an agent to judge that text and `forge` writes the
 * verdict where the next session believes it, so a fragment is a milestone
 * marked done against a criterion nobody stated.
 *
 * This block is the dimension that was missing. Several of these assertions
 * fail on the old code; `assert.doesNotMatch(.../\band$/)` is the cheapest one
 * that does.
 */

const WRAPPED = `# Lamplight

## Milestones

### M1 ${EM} The depot stands up

A room in GX.

**Acceptance:** \`./toolchain/build.sh\` and \`--target gc\` both produce a DOL
that passes \`scripts/check-dol.py\`, the two binaries differ, and
\`scripts/check-model-build.sh\` proves the meshes reach the binary.

### M2 ${EM} One watchman

A patrol.

**Acceptance:** the suite asserts the cone cannot see behind the watchman
or through a crate.

**Status:** done

More body after the status, which is legal and must not be swallowed.
`;

test('a hard-wrapped acceptance is read whole, not cut at the first line', () => {
    const plan = parsePlan(WRAPPED);
    const m1 = milestoneById(plan, 'M1');

    assert.match(m1.acceptance, /check-model-build\.sh. proves the meshes reach the binary\.$/);
    /* The symptom, pinned directly: the old parser's answer ended in "and". */
    assert.doesNotMatch(m1.acceptance, /\band$/);
    /* And joined with spaces rather than newlines -- the only consumer
     * interpolates it into a numbered rule, where a mid-clause line break
     * reads as the end of the rule. */
    assert.ok(!m1.acceptance.includes('\n'), 'the acceptance should be one line of text');
});

test('the acceptance paragraph stops at a blank line, a Status line and the next heading', () => {
    const plan = parsePlan(WRAPPED);
    const m2 = milestoneById(plan, 'M2');

    assert.match(m2.acceptance, /cannot see behind the watchman or through a crate\.$/);
    /* Three things it must NOT have eaten. */
    assert.doesNotMatch(m2.acceptance, /Status/);
    assert.doesNotMatch(m2.acceptance, /must not be swallowed/);
    assert.doesNotMatch(m2.acceptance, /M1|depot/);

    /* And the Status line that closed the paragraph was still READ -- the
     * closing line has to fall through to the status match, not be consumed. */
    assert.equal(m2.status, 'done');
    assert.equal(m2.done, true);
});

test('a status is inserted AFTER the whole paragraph, so the sentence survives', () => {
    const { markdown } = markMilestoneStatus(WRAPPED, 'M1', 'in progress');

    /* The sentence is intact: no line of the acceptance is followed by the
     * status line except its LAST one. */
    assert.match(
        markdown,
        /proves the meshes reach the binary\.\n\*\*Status:\*\* in progress/,
    );
    assert.doesNotMatch(markdown, /--target gc` both produce a DOL\n\*\*Status:/);

    /* And the acceptance reads the same after marking as before it, which is
     * the round trip the next session depends on. */
    const before = milestoneById(parsePlan(WRAPPED), 'M1').acceptance;
    const after = milestoneById(parsePlan(markdown), 'M1').acceptance;
    assert.equal(after, before);
});

test('an acceptance written as a list keeps every item', () => {
    const listed = `# P

## Milestones

### M1 ${EM} Thing

Body.

**Acceptance:** all three of these:
- the build is green
- the suite covers the cone
- a capture exists
`;
    const m1 = milestoneById(parsePlan(listed), 'M1');
    for (const part of ['the build is green', 'covers the cone', 'a capture exists']) {
        assert.ok(m1.acceptance.includes(part), `the acceptance lost "${part}"`);
    }
});

test('**Acceptance:** alone on its line takes the text beneath it', () => {
    const under = `# P

## Milestones

### M1 ${EM} Thing

Body.

**Acceptance:**
the DOL boots and the room is on screen.
`;
    assert.equal(
        milestoneById(parsePlan(under), 'M1').acceptance,
        'the DOL boots and the room is on screen.',
    );
});

/*
 * THE ARTEFACT, not a fixture. This is the assertion that would actually have
 * caught it: the plan this repository ships is hard-wrapped, so it triggered
 * the bug on every one of its five milestones while every fixture stayed
 * green. A plan file in the tree is a plan the parser has to read correctly.
 */
test('every acceptance in the shipped starter plan is a whole sentence', () => {
    const shipped = readFileSync(
        new URL('../../templates/stealth-3d/PLAN.md', import.meta.url),
        'utf8',
    );
    const plan = parsePlan(shipped, { source: 'templates/stealth-3d/PLAN.md' });
    assert.ok(plan.milestones.length >= 3, 'the shipped plan should have milestones');

    for (const m of plan.milestones) {
        assert.ok(m.acceptance, `${m.id} has no acceptance`);
        /* Ends like a sentence, and not on a conjunction or a comma -- which is
         * what a paragraph cut at column 79 looks like. */
        assert.match(m.acceptance, /[.!?]$/, `${m.id}'s acceptance does not end a sentence`);
        assert.doesNotMatch(
            m.acceptance, /\b(and|or|the|a|of|that|with|is|in|to)$/,
            `${m.id}'s acceptance ends on a dangling word, so it was truncated`,
        );
    }
});
