/*
 * mcp/confirm.js -- the gate in front of the one tool strangers can see.
 *
 * EVERY CASE HERE IS ABOUT A DECISION, NOT A REQUEST, which is what keeps
 * this file fast and inert: decide() takes plain data and returns plain
 * data, so nothing below opens a socket, writes a file or needs a server.
 * That is the point of confirm.js being a module of its own. The property
 * worth proving is "the first call did not publish", and proving a negative
 * about side effects is much easier when the unit under test cannot have
 * any.
 *
 * The round trip -- that `publish_to_gallery` really does send no PATCH
 * before it is confirmed -- is proven separately in tools.test.js against
 * a recording fetch, and again end to end in e2e.test.js against a real
 * server. This file proves the rule; those two prove it is wired up.
 *
 * THE ASYMMETRY IS TESTED IN BOTH DIRECTIONS, because it is the part of
 * this design somebody would "simplify" into "always confirm". Widening
 * asks; narrowing does not. A test that only covered widening would pass
 * against a gate that asked every time, and a round trip in front of
 * somebody trying to un-publish a mistake is the failure that matters.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    AUDIENCE,
    confirmationPrompt,
    confirmationRequired,
    confirmationSchema,
    decide,
    needsConfirmation,
    reach,
} from '../../mcp/confirm.js';
import { VISIBILITY } from '../../mcp/catalog.js';

/* ----------------------------------------------------------- the ordering */

test('reach orders the three levels least public first', () => {
    assert.equal(reach('private'), 0);
    assert.equal(reach('unlisted'), 1);
    assert.equal(reach('public'), 2);
    /* Derived from VISIBILITY rather than written out, so this also pins
     * that array's ORDER -- which server/visibility.js shares and which a
     * well-meaning alphabetisation would silently invert. */
    assert.deepEqual(VISIBILITY, ['private', 'unlisted', 'public']);
});

test('an unknown level has no reach, rather than sorting as zero', () => {
    /* -1 and not 0: `indexOf` returning -1 must not read as "private", or
     * an unrecognised stored value would look like the safest one. */
    assert.equal(reach('secret'), -1);
    assert.equal(reach(undefined), -1);
});

/* ------------------------------------------------------- what needs asking */

test('every widening step needs confirmation', () => {
    const widenings = [
        ['private', 'unlisted'],
        ['private', 'public'],
        ['unlisted', 'public'],
    ];
    for (const [current, wanted] of widenings) {
        assert.equal(needsConfirmation({ current, wanted }), true,
            `${current} -> ${wanted} must ask`);
    }
});

test('every narrowing step does NOT need confirmation', () => {
    /*
     * The half that would be lost by "always confirm". public -> private is
     * the REMEDY for having published, and making somebody confirm twice to
     * undo a mistake is the wrong way round.
     */
    const narrowings = [
        ['public', 'unlisted'],
        ['public', 'private'],
        ['unlisted', 'private'],
    ];
    for (const [current, wanted] of narrowings) {
        assert.equal(needsConfirmation({ current, wanted }), false,
            `${current} -> ${wanted} must not ask`);
    }
});

test('no change needs no confirmation', () => {
    for (const level of VISIBILITY) {
        assert.equal(needsConfirmation({ current: level, wanted: level }), false, level);
    }
});

test('an unknown current level asks, rather than guessing which it is', () => {
    /*
     * server/visibility.js reads an ABSENT visibility field as public (a
     * legacy record) and an UNRECOGNISED one as private. Guessing which
     * applies in order to skip a confirmation is not a trade worth making,
     * so anything unrecognised asks.
     */
    for (const current of ['unknown', undefined, null, 'secret', '']) {
        assert.equal(needsConfirmation({ current, wanted: 'public' }), true, String(current));
    }
});

/* ------------------------------------------------------------- the verdict */

test('without confirmation, decide refuses to proceed and says what it would do', () => {
    const { verdict, detail } = decide({ slug: 'a-game', current: 'private', wanted: 'public' });

    assert.equal(verdict, 'confirm');
    assert.equal(detail.status, 'confirmation_required');
    assert.equal(detail.from, 'private');
    assert.equal(detail.to, 'public');
    assert.equal(detail.slug, 'a-game');
});

test('the replay arguments are exact, not a sentence describing them', () => {
    /*
     * The next thing that happens is a model building this object, and
     * "call it again with confirm set" is the kind of instruction that
     * becomes `{confirmed: true}` on a bad day -- which this tool would
     * then ignore, publishing nothing, forever.
     */
    const { detail } = decide({ slug: 'a-game', current: 'private', wanted: 'unlisted' });

    assert.deepEqual(detail.replay, {
        tool: 'publish_to_gallery',
        arguments: { slug: 'a-game', visibility: 'unlisted', confirm: true },
    });
});

test('with confirmation, decide proceeds', () => {
    const { verdict } = decide({
        slug: 'a-game', current: 'private', wanted: 'public', confirmed: true,
    });
    assert.equal(verdict, 'proceed');
});

test('ONLY a literal true confirms -- a truthy value does not', () => {
    /*
     * `confirmed === true`, not `if (confirmed)`. A model that sent
     * `confirm: "yes"`, `confirm: 1` or `confirm: "false"` must not
     * publish: every one of those is a string or number the model chose,
     * not a person agreeing. The last is the one that matters -- the
     * STRING "false" is truthy.
     */
    for (const sloppy of ['yes', 'true', 'false', 1, {}, []]) {
        const { verdict } = decide({
            slug: 'a-game', current: 'private', wanted: 'public', confirmed: sloppy,
        });
        assert.equal(verdict, 'confirm', `confirm: ${JSON.stringify(sloppy)} must not publish`);
    }
});

test('narrowing proceeds without confirmation, even unconfirmed', () => {
    const { verdict } = decide({ slug: 'a-game', current: 'public', wanted: 'private' });
    assert.equal(verdict, 'proceed');
});

test('asking for the level it already has is a no-op, not an error', () => {
    /* Reporting this as a failure would make a retry after a dropped
     * connection look like a problem. */
    const { verdict, detail } = decide({ slug: 'a-game', current: 'public', wanted: 'public' });
    assert.equal(verdict, 'unchanged');
    assert.equal(detail.visibility, 'public');
});

/* ------------------------------------------------------- what a person reads */

test('every level has an audience sentence, and they differ', () => {
    const sentences = VISIBILITY.map((level) => AUDIENCE[level]);
    for (const [index, sentence] of sentences.entries()) {
        assert.ok(typeof sentence === 'string' && sentence.length > 5,
            `${VISIBILITY[index]} has no audience sentence`);
    }
    assert.equal(new Set(sentences).size, VISIBILITY.length,
        'two levels describe the same audience, so the prompt cannot tell them apart');
});

test('the prompt names the game, both levels, and says nothing changed yet', () => {
    const text = confirmationPrompt({ slug: 'a-game', current: 'private', wanted: 'public' });

    assert.match(text, /a-game/);
    assert.match(text, /private/);
    assert.match(text, /public/);
    /* The load-bearing half. Without it a model may report to the person
     * that the game HAS been published and then ask whether that was ok. */
    assert.match(text, /Nothing has been changed yet/);
    assert.match(text, /confirm: true/);
});

test('the elicitation schema is one flat boolean, as the spec requires', () => {
    /*
     * Elicitation schemas are limited to flat objects of primitives. A
     * nested or multi-field form here would be rejected by the client --
     * and this is a confirm dialog, which should be one question.
     */
    const schema = confirmationSchema({ slug: 'a-game', current: 'private', wanted: 'public' });

    assert.equal(schema.type, 'object');
    assert.deepEqual(Object.keys(schema.properties), ['confirm']);
    assert.equal(schema.properties.confirm.type, 'boolean');
    assert.deepEqual(schema.required, ['confirm']);
    assert.match(schema.properties.confirm.title, /a-game/);
});

test('confirmationRequired names the audience it would create', () => {
    const detail = confirmationRequired({ slug: 'a-game', current: 'private', wanted: 'public' });
    assert.equal(detail.afterwards, AUDIENCE.public);
    assert.match(detail.afterwards, /gallery/);
});
