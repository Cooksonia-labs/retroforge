/*
 * confirm.js -- the gate in front of the one tool strangers can see.
 *
 * `publish_to_gallery` is the only tool here whose effect leaves the
 * machine it was called on. Everything else spends the owner's own quota or
 * writes a file in the owner's own directory; this one puts a game in front
 * of people. CLAUDE.md's rule for outward-facing actions is that they get
 * confirmed, and an agent calling a tool is exactly the case the rule was
 * written for -- the model decided, and the person may not have been asked.
 *
 * SO THE FIRST CALL NEVER WRITES. Without `confirm: true` the tool reads
 * the game's current visibility and returns a REQUIREMENT: what would
 * change, who would then be able to see it, and the exact arguments to
 * replay. No PATCH is sent. That is the whole mechanism and the reason it
 * lives in a file of its own, as pure functions over plain data -- the one
 * property worth proving is "it did not mutate", and proving that is much
 * easier when nothing in the module can.
 *
 * WIDENING IS GATED; NARROWING IS NOT, and the asymmetry is deliberate.
 * private -> public is the outward-facing direction and is the one that
 * cannot really be taken back, because anybody who looked has looked.
 * public -> private is the REMEDY for having done that, and putting a
 * confirmation round trip in front of somebody trying to undo a mistake
 * gets the incentives exactly backwards. The server asks for the `publish`
 * scope in both directions regardless; this is about the second question,
 * not the first.
 *
 * ELICITATION IS AN UPGRADE ON THIS, NOT A REPLACEMENT FOR IT. When the
 * client advertises the capability, mcp/server.js asks the person directly
 * instead of returning prose for the model to relay. The decision about
 * WHETHER to ask is still made here, and the returned requirement is still
 * what a client without elicitation gets -- which, since host support for
 * it is weeks old, is most of them.
 */

import { VISIBILITY } from './catalog.js';

/**
 * How far a level reaches. Higher sees more people.
 *
 * Derived from VISIBILITY's order rather than written out again, so the
 * two cannot disagree -- that array is already `['private', 'unlisted',
 * 'public']`, least public first, and server/visibility.js writes it the
 * same way round.
 */
export const reach = (level) => VISIBILITY.indexOf(level);

/** Who can find it, in the words the person needs to make the decision. */
export const AUDIENCE = {
    private: 'only you',
    unlisted: 'anybody with the link, but it is not listed in the gallery',
    public: 'anybody -- it is listed in the public gallery',
};

/**
 * Does moving from `current` to `wanted` need somebody to say yes?
 *
 * An unknown or absent `current` counts as needing it. server/visibility.js
 * reads a record with no `visibility` field as `public` for legacy reasons
 * and an unrecognised one as `private`, and guessing which of those applies
 * in order to skip a confirmation is not a trade worth making.
 */
export function needsConfirmation({ current, wanted }) {
    if (current === wanted) {
        return false;
    }
    const from = reach(current);
    const to = reach(wanted);
    if (from === -1 || to === -1) {
        return true;
    }
    return to > from;
}

/**
 * What a tool returns instead of publishing.
 *
 * `replay` carries the exact argument object rather than a sentence
 * describing it, because the next thing that happens is a model building
 * that object -- and "call it again with confirm set" is the kind of
 * instruction that gets turned into `{confirmed: true}` on a bad day.
 */
export function confirmationRequired({ slug, current, wanted }) {
    return {
        status: 'confirmation_required',
        action: 'publish_to_gallery',
        slug,
        from: current,
        to: wanted,
        afterwards: AUDIENCE[wanted] ?? `visibility "${wanted}"`,
        replay: { tool: 'publish_to_gallery', arguments: { slug, visibility: wanted, confirm: true } },
    };
}

/** The sentence a client without elicitation shows, and a model relays. */
export function confirmationPrompt({ slug, current, wanted }) {
    return `Publishing "${slug}" would change it from ${current} to ${wanted}, `
        + `after which it can be seen by ${AUDIENCE[wanted] ?? wanted}. `
        + 'Nothing has been changed yet. Ask the person whether to go ahead, and '
        + 'only if they say yes, call publish_to_gallery again with confirm: true.';
}

/**
 * The flat schema an elicitation form is built from.
 *
 * Deliberately one boolean. The spec limits these to flat objects of
 * primitives, and a confirm dialog that asked for anything more would be
 * a form somebody has to read twice before saying yes to.
 */
export function confirmationSchema({ slug, current, wanted }) {
    return {
        type: 'object',
        properties: {
            confirm: {
                type: 'boolean',
                title: `Publish "${slug}"?`,
                description: `${current} -> ${wanted}. Afterwards: `
                    + `${AUDIENCE[wanted] ?? wanted}.`,
            },
        },
        required: ['confirm'],
    };
}

/**
 * Decides what `publish_to_gallery` does, given everything it knows.
 *
 * Returns one of three verdicts and nothing else -- no side effects, no
 * network, no clock. The caller performs the PATCH only on `proceed`.
 *
 * @returns {{verdict: 'unchanged'|'confirm'|'proceed', detail?: object}}
 */
export function decide({ slug, current, wanted, confirmed = false }) {
    if (current === wanted) {
        /* Not an error. Asking for a state a thing is already in is a
         * no-op, and reporting it as a failure would make a retry after a
         * dropped connection look like a problem. */
        return { verdict: 'unchanged', detail: { slug, visibility: current } };
    }
    if (confirmed === true || !needsConfirmation({ current, wanted })) {
        return { verdict: 'proceed', detail: { slug, from: current, to: wanted } };
    }
    return { verdict: 'confirm', detail: confirmationRequired({ slug, current, wanted }) };
}
