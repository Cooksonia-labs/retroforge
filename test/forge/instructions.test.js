/*
 * What the forge agent is told.
 *
 * The conduct rules are extracted from the REAL CLAUDE.md, not a fixture,
 * because the failure being guarded against is somebody renaming a heading in
 * CLAUDE.md and the agent quietly receiving a THE RULES section with nothing
 * under it. A fixture would keep passing through exactly that change.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { catalogColumnMarkdown, parseCatalog, templateByName } from '../../forge/catalog.js';
import {
    CONDUCT_SECTIONS,
    INSTRUCTIONS_MAX_BYTES,
    InstructionsError,
    buildInstructions,
    buildRepairInstructions,
    extractSections,
} from '../../forge/instructions.js';
import { pickTemplate } from '../../forge/match.js';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const read = (rel) => readFileSync(`${REPO}${rel}`, 'utf8');

const CLAUDE_MD = read('CLAUDE.md');
const CUSTOMIZING = read('templates/CUSTOMIZING.md');
const catalog = parseCatalog(read('templates/README.md'));
const conduct = extractSections(CLAUDE_MD);

const DONE_WHEN = 'pong but the paddles are sharks';

function instructionsFor(prompt = DONE_WHEN, override = null) {
    const pick = pickTemplate(prompt, catalog, { override });
    return {
        pick,
        text: buildInstructions({
            prompt,
            slug: 'a-slug',
            title: 'A TITLE',
            templateName: pick.name,
            catalogColumn: catalogColumnMarkdown(templateByName(catalog, pick.name)),
            customizing: CUSTOMIZING,
            conduct,
            pick,
        }),
    };
}

test('the conduct rules come out of the real CLAUDE.md with content in them', () => {
    assert.ok(conduct.lead.length > 200, `the lead is only ${conduct.lead.length} characters`);
    assert.equal(conduct.sections.length, CONDUCT_SECTIONS.length);

    for (const section of conduct.sections) {
        assert.ok(section.body.length > 100,
            `"${section.heading}" is only ${section.body.length} characters`);
        assert.ok(section.body.split('\n').length > 3,
            `"${section.heading}" has no real body`);
    }
});

test('the lead carries the console-neutrality rule', () => {
    /* The product is console-neutral and the Wii is only the first target. An
     * agent that did not know would name the game after the console. */
    assert.match(conduct.lead, /console-neutral/);
    /* Matched across a line break: CLAUDE.md is hard-wrapped at ~78 columns, so
     * "Wii Forge" is split by a newline in the source. Asserting the literal
     * phrase would make this test about the wrap width. */
    assert.match(conduct.lead, /Name nothing "Wii\s+Forge\."/);
    assert.match(conduct.lead, /treats the Wii as the product/);
});

test('"Language rules" includes its TypeScript subsection', () => {
    /*
     * The `###` subsection is the half that matters most, and a section parser
     * that stopped at the next heading of any level would drop it silently --
     * leaving the agent told to use "plain JavaScript" with no statement that
     * TypeScript is banned.
     */
    const languages = conduct.sections.find((s) => s.heading === 'Language rules');
    assert.ok(languages, 'no Language rules section');
    assert.match(languages.body, /STRICTLY BANNED/);
    assert.match(languages.body, /tsconfig\.json/);
});

test('"Hard rules" carries the ones a game generator can actually break', () => {
    const hard = conduct.sections.find((s) => s.heading === 'Hard rules');
    assert.match(hard.body, /Original content only/);
    assert.match(hard.body, /Never code against a libogc/);
    assert.match(hard.body, /Never assume a C type's width/);
});

test('no section bleeds into the next', () => {
    for (const section of conduct.sections) {
        /* Past its own heading line, there must be no further `## ` heading. */
        const body = section.body.slice(section.body.indexOf('\n'));
        assert.ok(!body.includes('\n## '),
            `"${section.heading}" ran on into another section`);
    }
});

test('a renamed or missing heading throws rather than yielding an empty rule set', () => {
    assert.throws(() => extractSections(CLAUDE_MD, ['Rules That Do Not Exist']), InstructionsError);
    assert.throws(() => extractSections('', CONDUCT_SECTIONS), InstructionsError);
    /* A heading with nothing under it is the same failure wearing a disguise. */
    assert.throws(
        () => extractSections('Lead text.\n\n---\n\n## Hard rules\n\n## Something else\n',
            ['Hard rules']),
        InstructionsError,
    );
    /* No lead paragraphs at all. */
    assert.throws(() => extractSections('---\n\n## Hard rules\n\na\nb\nc\n', ['Hard rules']),
        InstructionsError);
});

test('a well-formed minimal CLAUDE.md parses, so those throws are not vacuous', () => {
    const minimal = [
        'The mission paragraph.',
        '',
        '---',
        '',
        '## Hard rules',
        '',
        '- one',
        '- two',
        '- three',
        '',
        '## Something else',
        '',
        'ignored',
        '',
    ].join('\n');
    const parsed = extractSections(minimal, ['Hard rules']);
    assert.equal(parsed.lead, 'The mission paragraph.');
    assert.match(parsed.sections[0].body, /- three/);
    assert.ok(!parsed.sections[0].body.includes('ignored'));
});

test('the prompt reaches the agent verbatim', () => {
    /* It is the only description of the game there is, so nothing may
     * paraphrase, truncate or normalise it on the way through. */
    for (const prompt of [
        DONE_WHEN,
        'a game about "quotes" & <angles>',
        'MiXeD CaSe aNd   spacing',
    ]) {
        const { text } = instructionsFor(prompt);
        assert.ok(text.includes(prompt), `"${prompt}" did not survive`);
    }
});

test('the instructions carry the chosen template\'s catalog column and nothing else\'s', () => {
    const { text } = instructionsFor(DONE_WHEN, 'platformer');
    assert.ok(text.includes('Cavern Run'), 'no working title');
    assert.ok(text.includes('GRAVITY'), 'no measured constants');
    for (const other of ['Star Sweeper', 'Scrap Runner']) {
        assert.ok(!text.includes(other), `leaked ${other} into a platformer run`);
    }
});

test('CUSTOMIZING.md is inlined, with its paths explained', () => {
    const { text } = instructionsFor();
    assert.ok(text.includes('Rename the game'), 'CUSTOMIZING.md is not inlined');
    assert.ok(text.includes('Change the difficulty curve'), 'only part of it was inlined');

    /*
     * CUSTOMIZING.md is written from the repository root, so every path in it
     * reads `templates/<t>/source/...`. The agent works in games/<slug>/, where
     * that path does not exist -- so the translation has to be stated or the
     * agent hunts for files that are not there.
     */
    assert.match(text, /Translate its paths/);
    assert.match(text, /it means `source\/config\.h`/);
    assert.match(text, /\.\.\/\.\.\/templates\/common/);
});

test('an unearned pick warns the agent that the template may be wrong', () => {
    const { pick, text } = instructionsFor(DONE_WHEN);
    assert.equal(pick.earned, false, 'the premise: the done-when prompt matches nothing');
    assert.match(text, /no keyword matched/);
    assert.match(text, /starting point, not a/);
});

test('an earned pick does not carry that warning', () => {
    /* Or the warning is boilerplate and tells the agent nothing. */
    const { pick, text } = instructionsFor('point at the screen and shoot waves of targets');
    assert.equal(pick.earned, true);
    assert.ok(!text.includes('starting point, not a'),
        'the unmatched warning appeared on a real match');
});

test('the per-run message keeps the two enforced constraints and defers the rest', () => {
    /*
     * The standing rules moved to forge/system-prompt.md in Prompt 17. What
     * stays here is the pair that is actually ENFORCED by forge rather than
     * merely asked for -- the scope guard aborts the run, and the no-build rule
     * is enforced by the agent having no Bash.
     */
    const { text } = instructionsFor();
    assert.match(text, /Edit only files in this directory/);
    assert.match(text, /Do not run a build/);
    assert.match(text, /Do not edit it/, 'the Makefile is off limits');

    /*
     * The moved rules must not be restated in the hand-authored constraints
     * section. Scoped to that section rather than the whole message, because
     * the message also inlines CLAUDE.md's "Hard rules" verbatim -- Prompt 16
     * requires that, and it is extracted live from CLAUDE.md on every run, so
     * it cannot drift from its source the way a second hand-written copy
     * would. The overlap it creates on the integer-width rule is deliberate:
     * that one cost a real bug in Prompt 12 and is worth saying twice.
     */
    const constraints = text.slice(text.indexOf('## Constraints for this run'));
    for (const moved of [
        /Never invent a libogc/,
        /under 500 lines/,
        /assume a C type's width/,
        /Original content only/,
    ]) {
        assert.ok(!moved.test(constraints),
            `${moved} is duplicated from the system prompt`);
    }

    /* But it must say they exist, or the message reads as the whole of the
     * agent's instructions when it is half of them. */
    assert.match(text, /system prompt/i);
    assert.match(text, /REAL-GAME BAR/);
});

test('the per-run message requires description.md', () => {
    /* Asked for in both places on purpose: it is the last thing the agent does,
     * so it is the first thing a truncated invocation skips. */
    const { text } = instructionsFor();
    assert.match(text, /description\.md/);
    assert.match(text, /player-facing/i);
    assert.match(text, /fails\*\* without it/);
});

test('the repair instructions carry the compiler output', () => {
    const buildLog = 'main.c:142:5: error: expected \';\' before \'}\' token\nmake: *** Error 1';
    const text = buildRepairInstructions({
        prompt: DONE_WHEN,
        slug: 'a-slug',
        buildLog,
        attempt: 1,
        maxAttempts: 3,
        conduct,
    });

    assert.ok(text.includes(buildLog.trim()), 'the log did not reach the agent');
    assert.match(text, /repair attempt 1 of 3/);
    assert.match(text, /Read the first error, not the last/);
    assert.match(text, /smallest change that compiles/);
    /* The original goal has to come along, or a repair can "fix" the build by
     * undoing the game. */
    assert.ok(text.includes(DONE_WHEN));
    assert.match(text, /Keep the game whole/);
    assert.ok(!text.includes('This is the last one'), 'attempt 1 is not the last');
});

test('the final repair attempt says so', () => {
    const text = buildRepairInstructions({
        prompt: DONE_WHEN,
        slug: 'a-slug',
        buildLog: 'error',
        attempt: 3,
        maxAttempts: 3,
        conduct,
    });
    assert.match(text, /This is the last one/);
    assert.match(text, /the person gets no game/);
});

test('an empty build log is explained rather than left blank', () => {
    /* A build killed by a timeout produces nothing, and a bare empty fence
     * would read to the agent as "the compiler was happy". */
    const text = buildRepairInstructions({
        prompt: DONE_WHEN,
        slug: 'a-slug',
        buildLog: '   \n  \n',
        attempt: 2,
        maxAttempts: 3,
        conduct,
    });
    assert.match(text, /killed by a timeout/);
});

test('both instruction kinds stay well under the argv ceiling', () => {
    const { text } = instructionsFor();
    const bytes = Buffer.byteLength(text, 'utf8');
    assert.ok(bytes < INSTRUCTIONS_MAX_BYTES, `${bytes} >= ${INSTRUCTIONS_MAX_BYTES}`);
    /* They are passed as one argv entry, and ARG_MAX on this machine is 1 MiB.
     * The real number is around 23 KB; this catches an order-of-magnitude
     * change, not a paragraph. */
    assert.ok(bytes < 100_000, `the instructions have grown to ${bytes} bytes`);
});

test('an over-long build log is refused rather than failing later as E2BIG', () => {
    assert.throws(
        () => buildRepairInstructions({
            prompt: DONE_WHEN,
            slug: 'a-slug',
            buildLog: 'x'.repeat(INSTRUCTIONS_MAX_BYTES + 1),
            attempt: 1,
            maxAttempts: 3,
            conduct,
        }),
        InstructionsError,
    );
});

test('the lead sent to every forge agent carries no platform tooling', () => {
    /*
     * extractSections forwards the lead paragraphs of CLAUDE.md -- everything
     * above the first `---` -- into the instructions of EVERY forge run, and
     * forge/instructions.js is explicit about why the set is narrow: "padding
     * the prompt with rules that cannot apply makes the ones that do easier to
     * miss".
     *
     * Prompts 32 and 33 both broke that by accident. Documenting GitHub token
     * encryption and a PSn00bSDK marker table in the lead put them in front of
     * every agent writing a Wii game, who can act on none of it and is charged
     * for all of it -- the lead reached 8,368 bytes before this was noticed,
     * and it was only noticed because one of those sentences happened to
     * collide with an assertion in run.test.js. Nothing was watching the size
     * or the subject.
     *
     * So: the lead is about the PRODUCT and the CONSOLES. Anything that is
     * about operating the toolchain belongs below the rule, where this file
     * will not forward it.
     */
    const { lead } = extractSections(read('CLAUDE.md'));

    for (const [what, pattern] of [
        ['token encryption', /AES-256-GCM|RETROFORGE_TOKEN_KEY/],
        ['the agent-branch rule', /DESCRIBE_CHANGE|agent\/<task>/],
        ['the toolchain marker table', /psn00bsdk_add_executable|gamecube_rules/],
        ['GitHub API endpoints', /applications\/\{client_id\}|findPullByHead/],
    ]) {
        assert.ok(
            !pattern.test(lead),
            `${what} is in CLAUDE.md's lead, so it is sent to every forge agent. `
            + 'Move it below the first --- rule.',
        );
    }

    /*
     * And a ceiling, because the subject check only catches the mistakes it
     * knows the shape of. 6 KB is comfortably above the lead's real content
     * (the mission, the five consoles, the rules that bind what gets written)
     * and well below where it had drifted.
     */
    assert.ok(
        lead.length < 6000,
        `CLAUDE.md's lead is ${lead.length} bytes and goes into every forge `
        + 'prompt. Something that is not the mission has been added to it.',
    );

    /* Not vacuous: the lead must still contain the things it is FOR. */
    assert.match(lead, /console-neutral/);
    assert.match(lead, /Retro Forge/);
});
