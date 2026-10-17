/*
 * Picking a template from a sentence.
 *
 * The point of this file is the first test: three prompts, each written in one
 * template's own catalog vocabulary, must each pick THAT template. Without
 * those, a pickTemplate() that returned DEFAULT_TEMPLATE unconditionally would
 * pass every other assertion here -- including the done-when case, which
 * expects exactly that answer. The discriminating cases are what make the rest
 * mean anything.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { CatalogError, parseCatalog } from '../../forge/catalog.js';
import { DEFAULT_TEMPLATE, pickTemplate } from '../../forge/match.js';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const catalog = parseCatalog(readFileSync(`${REPO}templates/README.md`, 'utf8'));

const DONE_WHEN = 'pong but the paddles are sharks';

test('a prompt in a template\'s own vocabulary picks that template', () => {
    const cases = [
        ['point at the screen and shoot escalating waves of targets', 'pointer-shooter'],
        ['run and jump through caverns of coins and spikes then stomp a boss', 'platformer'],
        ['collect scrap in an arena while homing enemies close in', 'top-down'],
    ];

    for (const [prompt, expected] of cases) {
        const result = pickTemplate(prompt, catalog);
        assert.equal(result.name, expected, `"${prompt}" -> ${result.name}: ${result.reason}`);
        assert.equal(result.earned, true, 'a real match must be reported as earned');
        const winner = result.scores.find((s) => s.name === expected);
        assert.ok(winner.score > 0, 'the winner must have matched something');
        for (const other of result.scores.filter((s) => s.name !== expected)) {
            assert.ok(other.score < winner.score,
                `${other.name} scored ${other.score} against ${winner.score}`);
        }
    }

    /* All three answers must be distinct, or the above could pass with a
     * scorer that happens to favour one template for any input. */
    const picked = cases.map(([prompt]) => pickTemplate(prompt, catalog).name);
    assert.equal(new Set(picked).size, 3, `expected three different templates, got ${picked}`);
});

test('the done-when prompt matches nothing and says so', () => {
    /*
     * "pong but the paddles are sharks" shares no word with the catalog:
     *
     *   $ grep -inE 'pong|paddle|shark|bat|bounce' templates/README.md
     *   (nothing)
     *
     * so this is a default, not a match, and the result has to carry that
     * distinction rather than looking like a decision.
     */
    const result = pickTemplate(DONE_WHEN, catalog);

    assert.equal(result.name, DEFAULT_TEMPLATE);
    assert.equal(result.earned, false, 'an unmatched pick must not claim to be earned');
    assert.deepEqual(result.scores.map((s) => s.score), [0, 0, 0],
        'the premise of this test is that nothing matches');
    assert.match(result.reason, /no catalog keyword matched/);
    assert.match(result.reason, /NOT a match/);
    /* The scores belong in the reason, so forge-log.md records what was
     * considered and not merely what was chosen. */
    for (const name of catalog.names) {
        assert.ok(result.reason.includes(`${name}=0`), `reason should show ${name}=0`);
    }
});

test('stopwords alone never earn a match', () => {
    /* Every one of these shares "the", "a", "and", "in" with the catalog. If
     * those counted, every prompt would score and the zero-score branch above
     * would be unreachable. */
    for (const prompt of ['the', 'a game', 'and then the game in a game', 'i want to play']) {
        const result = pickTemplate(prompt, catalog);
        assert.equal(result.earned, false, `"${prompt}" should not be an earned match`);
        assert.equal(result.name, DEFAULT_TEMPLATE);
    }
});

test('plurals match their singular', () => {
    /* "targets" in the prompt against "targets" in the catalog is easy; the
     * stemmer exists for "a game with one target" and "shoot the targets". */
    const singular = pickTemplate('a crosshair aimed at one target', catalog);
    const plural = pickTemplate('a crosshair aimed at many targets', catalog);
    assert.equal(singular.name, 'pointer-shooter');
    assert.equal(plural.name, 'pointer-shooter');
    assert.ok(singular.scores.find((s) => s.name === 'pointer-shooter').matched.includes('target'));
    assert.ok(plural.scores.find((s) => s.name === 'pointer-shooter').matched.includes('target'));
});

test('matching is deterministic', () => {
    /* The same prompt must always land in the same directory; a run that
     * picked differently on a Tuesday would scatter near-duplicate games. */
    const once = pickTemplate(DONE_WHEN, catalog);
    const twice = pickTemplate(DONE_WHEN, catalog);
    assert.deepEqual(once, twice);
});

test('a tie resolves the same way every time and says it was a tie', () => {
    /* Built as a fixture because the real catalog does not happen to produce a
     * tie, and a tie-break nobody has exercised is a coin flip in waiting. */
    const tied = parseCatalog([
        '| | **alpha** | **beta** |',
        '|---|---|---|',
        '| **Working title** | A | B |',
        '| **Pitch** | sharks swim here | sharks swim here |',
        '| **Controls** | A shoots | B shoots |',
        '',
    ].join('\n'));

    const result = pickTemplate('sharks', tied);
    assert.equal(result.earned, true, 'it did match -- on one keyword, twice');
    assert.match(result.reason, /tied/);
    assert.equal(result.name, pickTemplate('sharks', tied).name, 'deterministic');
    assert.equal(result.name, 'alpha', 'neither is the default, so catalog order wins');
});

test('--template overrides matching entirely', () => {
    const result = pickTemplate('point at the screen and shoot targets', catalog, {
        override: 'platformer',
    });
    assert.equal(result.name, 'platformer', 'the override beats a strong keyword match');
    assert.equal(result.earned, true);
    assert.match(result.reason, /--template/);
});

test('an unknown --template is refused, not silently defaulted', () => {
    /* Somebody who typed a name meant that one; quietly forging a different
     * template would be the worst possible response. */
    assert.throws(() => pickTemplate(DONE_WHEN, catalog, { override: 'pong' }), CatalogError);
});
