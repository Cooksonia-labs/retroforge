/*
 * Picking a random game and a random twist, and refusing to pretend when
 * there is nothing to pick.
 *
 * The randomness is INJECTED throughout. A picker tested through Math.random
 * can only be asserted to return "something", which is the shape of test that
 * passes whatever the function does; with the rolls handed in, these assert
 * which pairing comes out of which roll.
 *
 * The sharpest test here is the slug-distinctness measurement at the bottom.
 * It is a property of the twist list and the composition together, so neither
 * can be changed without it noticing -- and what it protects against is
 * invisible otherwise: truncation at 40 characters silently collapsing two
 * twists onto one directory name, which the picker then skips as taken.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    SurpriseError,
    eligible,
    noSurpriseReason,
    parentTag,
    pickSurprise,
    surprisePrompt,
} from '../../forge/surprise.js';
import { loadMutations } from '../../forge/mutations.js';
import { SLUG_MAX, slugify } from '../../forge/slug.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MUTATIONS = loadMutations({ repoRoot: REPO_ROOT });

function game(slug, record = {}) {
    return {
        slug,
        error: null,
        record: {
            slug,
            title: slugify(slug).replace(/-/g, ' ').toUpperCase().slice(0, 20),
            prompt: slug.replace(/-/g, ' '),
            template: 'top-down',
            parent: null,
            createdAt: '2026-10-20T12:00:00.000Z',
            status: 'ok',
            remixCount: 0,
            ...record,
        },
    };
}

/* Rolls handed out in order, then zeros. Shuffling consumes one per swap, so a
 * test that wants a specific outcome supplies a specific sequence. */
function rolls(...values) {
    let i = 0;
    return () => (i < values.length ? values[i++] : 0);
}

const TWIST = { id: 'tiny', label: 'Tiny', instruction: 'everything is half the size' };

/* ---- eligible ---- */

test('a game with no record cannot be remixed', () => {
    /* The committed pong game is exactly this, so it is not hypothetical: a
     * fresh checkout has an EMPTY eligible set. */
    assert.deepEqual(eligible([{ slug: 'pong', record: null, error: null }]), []);
});

test('a game with an unreadable record cannot be remixed', () => {
    assert.deepEqual(eligible([{ slug: 'broken', record: null, error: 'unreadable: bad' }]), []);
});

test('a game whose record names no template cannot be remixed', () => {
    /* A remix inherits the template rather than re-matching, so there would be
     * nothing to inherit. */
    assert.deepEqual(eligible([game('a', { template: null })]), []);
});

test('a FAILED game can be remixed', () => {
    /* Remixing one is a reasonable way to try to fix it, and the remix route
     * deliberately does not check status either. */
    assert.equal(eligible([game('a', { status: 'failed' })]).length, 1);
});

/* ---- the prompt ---- */

test('the tag drops stopwords rather than taking the first two words', () => {
    /* "a lone" would be a useless handle. deriveTitle does this work already;
     * the point of reusing it is not inventing a second rule. */
    assert.equal(parentTag(game('a-lone-diver-dodges-drifting-jellyfish')), 'lone diver');
});

test('the tag falls back to the slug when the title is unusable', () => {
    assert.equal(parentTag({ slug: 'scrap-runner', record: { title: '???' } }), 'scrap runner');
    assert.equal(parentTag({ slug: 'scrap-runner', record: { title: '' } }), 'scrap runner');
    assert.equal(parentTag({ slug: 'scrap-runner', record: null }), 'scrap runner');
});

test('a game whose slug and title are both unusable is refused by name', () => {
    assert.throws(
        () => parentTag({ slug: '???', record: { title: '???' } }),
        SurpriseError,
    );
});

test('the twist comes first, so the slug never collapses onto the parent', () => {
    /*
     * The trap this exists for: parent-name-first, capped at 40 characters at
     * a word boundary, truncates back to the parent's own slug and trips
     * prepare.js's self-parent refusal.
     */
    const parent = game('a-lone-diver-dodges-drifting-jellyfish');
    const wrongWayRound = slugify(`${parent.record.prompt} but ${TWIST.instruction}`);
    assert.equal(wrongWayRound, parent.slug, 'this is the failure being avoided');

    const prompt = surprisePrompt(parent, TWIST);
    assert.equal(prompt, 'lone diver but everything is half the size');
    assert.notEqual(slugify(prompt), parent.slug);
});

test('the composed prompt reads as a request, not as an id', () => {
    /* It is handed to the agent verbatim under "What is being asked for". */
    assert.equal(surprisePrompt(game('scrap-runner'), MUTATIONS[0]),
        `scrap runner but ${MUTATIONS[0].instruction}`);
});

/* ---- picking ---- */

test('a pick returns the game, the twist, the prompt and the slug it will use', () => {
    const picked = pickSurprise({
        games: [game('scrap-runner')],
        mutations: [TWIST],
        random: rolls(),
    });
    assert.equal(picked.game.slug, 'scrap-runner');
    assert.equal(picked.mutation.id, 'tiny');
    assert.equal(picked.prompt, 'scrap runner but everything is half the size');
    assert.equal(picked.slug, slugify(picked.prompt));
});

test('a pairing that has already been made is skipped, not returned', () => {
    /*
     * The queue answers 409 for an existing directory, so returning a taken
     * pairing would turn "Surprise me" into a button that fails half the time
     * once a few twists had been used.
     */
    const taken = slugify(surprisePrompt(game('scrap-runner'), TWIST));
    const picked = pickSurprise({
        games: [game('scrap-runner')],
        mutations: [TWIST, { id: 'fast', label: 'Fast', instruction: 'everything moves twice as fast' }],
        existingSlugs: [taken],
        random: rolls(),
    });
    assert.equal(picked.mutation.id, 'fast');
});

test('every pairing taken returns null rather than a doomed job', () => {
    const games = [game('scrap-runner'), game('star-sweeper')];
    const all = games.flatMap((g) => MUTATIONS.map((m) => slugify(surprisePrompt(g, m))));

    assert.equal(pickSurprise({ games, mutations: MUTATIONS, existingSlugs: all }), null);
});

test('no eligible games returns null', () => {
    assert.equal(
        pickSurprise({ games: [{ slug: 'pong', record: null }], mutations: MUTATIONS }),
        null,
    );
});

test('no games at all returns null', () => {
    assert.equal(pickSurprise({ games: [], mutations: MUTATIONS }), null);
});

test('an empty twist list returns null rather than undefined', () => {
    assert.equal(pickSurprise({ games: [game('a')], mutations: [] }), null);
});

test('the roll actually chooses -- two different rolls give two different pairings', () => {
    /*
     * Without this, a picker that ignored `random` entirely and always
     * returned pairs[0] would pass every other test in this file.
     */
    const games = [game('scrap-runner'), game('star-sweeper'), game('cavern-run')];
    const seen = new Set();
    for (let seed = 0; seed < 40; seed += 1) {
        /* A cheap deterministic generator: distinct, reproducible, and not
         * Math.random, so the set below is the same on every machine. */
        let x = seed + 1;
        const picked = pickSurprise({
            games,
            mutations: MUTATIONS,
            random: () => {
                x = (x * 1103515245 + 12345) % 2147483648;
                return x / 2147483648;
            },
        });
        seen.add(`${picked.game.slug}|${picked.mutation.id}`);
    }
    assert.ok(seen.size > 10, `expected variety across 40 rolls, got ${seen.size}`);
});

test('it never picks a game it cannot remix, however the dice fall', () => {
    const games = [
        { slug: 'pong', record: null, error: null },
        { slug: 'broken', record: null, error: 'unreadable: bad' },
        game('scrap-runner'),
    ];
    for (let seed = 0; seed < 30; seed += 1) {
        let x = seed + 1;
        const picked = pickSurprise({
            games,
            mutations: MUTATIONS,
            random: () => {
                x = (x * 1103515245 + 12345) % 2147483648;
                return x / 2147483648;
            },
        });
        assert.equal(picked.game.slug, 'scrap-runner');
    }
});

/* ---- the measurement that protects the twist list ---- */

test('every twist gives a distinct slug for a given parent, and none is its parent', () => {
    /*
     * This is the guard the whole composition exists for. Two twists that
     * truncate to one slug are not an error anywhere -- the picker skips the
     * second as "already made" -- so the symptom is a twist that can never be
     * rolled, which nothing else would ever report.
     *
     * The parents include the awkward shapes: a slug at the length cap, a
     * one-word slug, and the committed game's own name.
     */
    const parents = [
        'a-lone-diver-dodges-drifting-jellyfish',
        'forge-smoke-test-deliberate-failure',
        'give-the-smoke-test-two-extra-lanes',
        'jump-over-spikes-and-pits-to-stomp-a',
        'pong-but-the-paddles-are-sharks',
        'forge-parity-check-one-game-two-paths',
        'maze',
    ];

    for (const slug of parents) {
        const parent = game(slug);
        const slugs = MUTATIONS.map((m) => slugify(surprisePrompt(parent, m)));

        assert.equal(
            new Set(slugs).size,
            MUTATIONS.length,
            `${slug}: ${MUTATIONS.length - new Set(slugs).size} twist(s) collapsed onto another`,
        );
        for (const made of slugs) {
            assert.notEqual(made, slug, `${slug}: a twist slugified back to its own parent`);
            assert.ok(made.length <= SLUG_MAX);
        }
    }
});

/* ---- the sentences ---- */

test('an empty gallery and an unremixable one get different sentences', () => {
    /* Both look like a button that does nothing, and they need completely
     * different things done about them. */
    assert.match(noSurpriseReason([]), /no games yet/i);
    assert.match(noSurpriseReason([{ slug: 'pong', record: null }]), /before forge kept a record/i);
    assert.notEqual(noSurpriseReason([]), noSurpriseReason([{ slug: 'pong', record: null }]));
});

test('a gallery where everything has been tried says so', () => {
    assert.match(noSurpriseReason([game('a')]), /already been tried/i);
});
