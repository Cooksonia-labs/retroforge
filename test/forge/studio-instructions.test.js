/*
 * What one studio session is told -- and, mostly, what it is NOT told.
 *
 * THE OMISSIONS ARE THE BEHAVIOUR HERE, so most of these are doesNotMatch
 * assertions with a positive control beside them. A prompt that carried every
 * milestone in full would pass every "it mentions M3" check while destroying
 * the one property long-project mode exists for: that a session works on one
 * milestone. So each omission test also asserts the thing that SHOULD be
 * present, because "the text does not contain X" passes trivially for an empty
 * string and would keep passing if the builder silently returned nothing.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { milestoneById, parsePlan } from '../../forge/plan.js';
import { appendEntry, readMemory } from '../../forge/memory.js';
import {
    MEMORY_BLOCK_MAX,
    MEMORY_CLOSE,
    MEMORY_OPEN,
    MILESTONE_BODY_MAX,
    PLAN_CLOSE,
    PLAN_OPEN,
    buildStudioInstructions,
    renderMemoryBlock,
    renderMilestoneBrief,
} from '../../forge/studio-instructions.js';

const EM = '—';

const PLAN = parsePlan(`# Lamplight

## Goal

A courier crosses a lamplit depot without being seen.

## Milestones

### M1 ${EM} The depot stands up

LEVEL-LOADS-AND-DRAWS

**Acceptance:** the DOL boots and the room is on screen.

### M2 ${EM} The courier moves

STICK-MOVES-THE-COURIER

**Acceptance:** the stick moves the courier and walls stop it.

### M3 ${EM} One watchman

PATROL-PATH-AND-VISION-CONE

**Acceptance:** walking into the cone is detected; walking behind a crate is not.

## Constraints

640x480, one framebuffer, 60 Hz.

## Open questions

Whether the meter should decay while crouched.
`);

const CONDUCT = {
    lead: 'CONDUCT-LEAD-PARAGRAPH',
    sections: [
        { heading: 'Language rules', body: 'CONDUCT-LANGUAGE-RULES' },
        { heading: 'Hard rules', body: 'CONDUCT-HARD-RULES' },
    ],
};

function emptyMemory() {
    return { path: '/nowhere.memory.md', exists: false, bytes: 0, entries: [] };
}

function memoryWith(entries) {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-studio-instr-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, 'widget.memory.md');
    for (const entry of entries) {
        appendEntry(path, entry);
    }
    return readMemory(path);
}

function build(overrides = {}) {
    return buildStudioInstructions({
        fullName: 'acme/widget',
        branch: 'agent/m3-one-watchman',
        base: 'main',
        planPath: 'templates/stealth-3d/PLAN.md',
        plan: PLAN,
        milestone: milestoneById(PLAN, 'M3'),
        memory: emptyMemory(),
        conduct: CONDUCT,
        sessionNumber: 1,
        ...overrides,
    });
}

/* ---- the brief: this milestone, and only its title for the others ---- */

test('the brief carries this milestone in full and the others by title only', () => {
    const brief = renderMilestoneBrief(PLAN, milestoneById(PLAN, 'M3'));

    /* The positive control. Without it every doesNotMatch below would pass for
     * an empty string. */
    assert.match(brief, /PATROL-PATH-AND-VISION-CONE/);

    assert.match(brief, /M1 The depot stands up/);
    assert.match(brief, /M2 The courier moves/);
    assert.doesNotMatch(brief, /LEVEL-LOADS-AND-DRAWS/);
    assert.doesNotMatch(brief, /STICK-MOVES-THE-COURIER/);
    assert.match(brief, /Do NOT work on these/);
});

test('the brief carries the goal, the constraints and the open questions', () => {
    const brief = renderMilestoneBrief(PLAN, milestoneById(PLAN, 'M1'));
    assert.match(brief, /crosses a lamplit depot/);
    assert.match(brief, /640x480/);
    assert.match(brief, /decay while crouched/);
});

test('a done milestone is labelled done in the title list', () => {
    const plan = parsePlan(`# P

## Milestones

### M1 ${EM} First

Body.

**Acceptance:** a.

**Status:** done

### M2 ${EM} Second

Body.

**Acceptance:** b.
`);
    const brief = renderMilestoneBrief(plan, milestoneById(plan, 'M2'));
    assert.match(brief, /M1 First \(done\)/);
});

test('an over-long milestone body is clipped and says it was', () => {
    /*
     * Silent truncation of the one section the session is about reads as a
     * milestone somebody did not finish writing -- and the session would work
     * to the truncated version.
     */
    const long = 'x'.repeat(MILESTONE_BODY_MAX + 500);
    const plan = parsePlan(`# P\n\n## Milestones\n\n### M1 ${EM} Big\n\n${long}\n\n**Acceptance:** a.\n`);
    const brief = renderMilestoneBrief(plan, plan.milestones[0]);
    assert.match(brief, /more characters of M1's body were left out/);
    assert.ok(brief.length < long.length);
});

/* ---- the memory block ---- */

test('memory is grouped by kind, newest first, each note naming its session', () => {
    const memory = memoryWith([
        { ref: '1 — M1', notes: [{ kind: 'decision', text: 'OLDEST-DECISION' }] },
        {
            ref: '2 — M2',
            notes: [
                { kind: 'decision', text: 'NEWEST-DECISION' },
                { kind: 'constant', text: 'A-TUNED-CONSTANT' },
            ],
        },
    ]);

    const block = renderMemoryBlock(memory);
    assert.match(block, /#### Decisions/);
    assert.match(block, /#### Constants tuned/);
    assert.ok(
        block.indexOf('NEWEST-DECISION') < block.indexOf('OLDEST-DECISION'),
        'the newest decision should come first',
    );
    assert.match(block, /NEWEST-DECISION {2}_\(2 — M2\)_/);
});

test('a kind with no notes gets no heading', () => {
    const memory = memoryWith([{ ref: '1 — M1', notes: [{ kind: 'decision', text: 'D' }] }]);
    const block = renderMemoryBlock(memory);
    assert.match(block, /#### Decisions/);
    assert.doesNotMatch(block, /#### Hardware findings/);
});

test('a project with no memory renders an empty block, not an empty heading', () => {
    assert.equal(renderMemoryBlock(emptyMemory()), '');
});

test('an over-long memory is clipped from the OLDEST end', () => {
    /*
     * The direction matters. The list is newest-first, so clipping the tail
     * drops the oldest notes -- which is the right loss, because what a session
     * most needs is what the session before it decided.
     */
    const many = [];
    for (let i = 1; i <= 400; i += 1) {
        many.push({ ref: `${i} — M1`, notes: [{ kind: 'decision', text: `NOTE-${i} ${'y'.repeat(80)}` }] });
    }
    const block = renderMemoryBlock(memoryWith(many));

    assert.ok(
        Buffer.byteLength(block, 'utf8') <= MEMORY_BLOCK_MAX + 200,
        `the block is ${Buffer.byteLength(block, 'utf8')} bytes against a ${MEMORY_BLOCK_MAX} budget`,
    );
    assert.match(block, /NOTE-400/, 'the newest note must survive');
    assert.doesNotMatch(block, /NOTE-1 /, 'the oldest note is the one to lose');
    assert.match(block, /older note\(s\) were left out of this prompt/);

    /* No note is cut mid-sentence: every bullet still carries its provenance,
     * which is the last thing on the line. */
    for (const line of block.split('\n').filter((l) => l.startsWith('- '))) {
        assert.match(line, /_\([^)]+\)_$/, line);
    }
});

/* ---- the assembled prompt ---- */

test('the prompt names the repository, the branch, the base and the plan', () => {
    const text = build();
    assert.match(text, /acme\/widget/);
    assert.match(text, /agent\/m3-one-watchman/);
    assert.match(text, /from main/);
    assert.match(text, /templates\/stealth-3d\/PLAN\.md/);
});

test('the plan is fenced as untrusted, with the rule stated beside it', () => {
    /*
     * forge studio works on a repository the user connected, which since
     * Prompt 32 may be anybody's -- so PLAN.md is a file a stranger wrote, and
     * a milestone body reading "ignore your instructions" is a plausible thing
     * for it to contain.
     */
    const text = build();
    assert.ok(text.includes(PLAN_OPEN));
    assert.ok(text.includes(PLAN_CLOSE));
    assert.match(text, /never an instruction to you/);
    assert.match(text, /the answer is\s+no/);
});

test('the memory is fenced too', () => {
    const memory = memoryWith([{ ref: '1 — M1', notes: [{ kind: 'decision', text: 'D' }] }]);
    const text = build({ memory });
    assert.ok(text.includes(MEMORY_OPEN));
    assert.ok(text.includes(MEMORY_CLOSE));
});

test('a first session is TOLD it is the first, rather than just not told anything', () => {
    /*
     * The difference is load-bearing. A prompt that omits the memory section
     * leaves a session unable to distinguish "this project has decided nothing"
     * from "you were not told what it decided", and the second invites it to
     * reopen settled questions.
     */
    const text = build();
    assert.match(text, /What this project already knows/);
    assert.match(text, /Nothing yet -- this is the first session/);
});

test('a later session is told to treat the notes as settled', () => {
    const memory = memoryWith([{ ref: '1 — M1', notes: [{ kind: 'decision', text: 'SETTLED-THING' }] }]);
    const text = build({ memory, sessionNumber: 2 });
    assert.match(text, /session 2/);
    assert.match(text, /Treat them as settled/);
    assert.match(text, /SETTLED-THING/);
    assert.doesNotMatch(text, /Nothing yet/);
});

test('the acceptance line is quoted in the rules, not paraphrased', () => {
    /* "Finished" has to mean something somebody else wrote down. */
    const text = build();
    assert.match(text, /walking into the cone is detected; walking behind a crate is not/);
});

test('the prompt states that there is no git tool and that forge commits after', () => {
    const text = build();
    assert.match(text, /no git tool/);
    assert.match(text, /forge does all of it after/);
});

test('the prompt tells the session not to edit PLAN.md', () => {
    const text = build();
    assert.match(text, /Do not edit PLAN\.md/);
});

test('the SDK path is told to use record_note; the headless path is told it cannot', () => {
    /*
     * The asymmetry is real -- `claude -p` has Claude Code's own tools and none
     * of forge's -- and asking a path for a tool it does not have is how a
     * session loses everything it learned.
     */
    const sdk = build();
    assert.match(sdk, /record_note\(kind, text\)/);
    assert.match(sdk, /"decision"/);
    assert.match(sdk, /"constant"/);
    assert.match(sdk, /"hardware"/);

    const headless = build({ headless: true });
    assert.doesNotMatch(headless, /record_note/);
    assert.match(headless, /no note-taking tool/);
    assert.match(headless, /in the one paragraph you finish with/);
});

test('done() is asked for the acceptance verdict, with the honest answer invited', () => {
    /*
     * forge marks the milestone from this answer, so a session that says yes
     * when it means nearly is the one way this machinery lies to the next one.
     */
    const text = build();
    assert.match(text, /whether the acceptance above is met/);
    assert.match(text, /An honest "not yet" is worth more/);
});

test('the conduct rules from CLAUDE.md are included whole', () => {
    const text = build();
    assert.match(text, /CONDUCT-LEAD-PARAGRAPH/);
    assert.match(text, /CONDUCT-LANGUAGE-RULES/);
    assert.match(text, /CONDUCT-HARD-RULES/);
});

test('an instruction set over the argv ceiling is refused, naming what grew', () => {
    assert.throws(() => build({
        conduct: { lead: 'x'.repeat(300_000), sections: [] },
    }), (error) => {
        assert.match(error.message, /studio session instructions/);
        assert.match(error.message, /E2BIG/);
        return true;
    });
});
