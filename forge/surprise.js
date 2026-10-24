/*
 * surprise.js -- a random game, a random twist, and the two traps in between.
 *
 * TRAP ONE: NOT EVERY GAME CAN BE REMIXED. `forge remix` refuses a parent with
 * no game.json, an unreadable one, or one that does not say which template it
 * came from -- a remix inherits the template rather than re-matching, so
 * without it there is nothing to inherit. In a fresh checkout the only
 * committed game is exactly that recordless case, so the eligible set is
 * routinely EMPTY. "Surprise me" has to say so in plain words rather than
 * enqueue a job that the queue then refuses.
 *
 * TRAP TWO: SLUGS ARE DETERMINISTIC AND NOBODY DISAMBIGUATES THEM. slugify()
 * is a pure function of the prompt, capped at 40 characters at a word
 * boundary, and the queue answers 409 if the directory already exists. So the
 * same (game, twist) pairing can only ever be made once -- which is correct,
 * and means the picker has to KNOW which pairings are already taken instead of
 * rolling dice and hoping. It also means the composed prompt must not start
 * with the parent's own name: capped at 40 characters, "a lone diver dodges
 * drifting jellyfish but ..." truncates straight back to the parent's slug and
 * trips prepare.js's self-parent refusal.
 *
 * Hence: the twist first, a two-word tag from the parent second. Measured
 * across eight parent slugs and twenty twists, that gives 20/20 distinct
 * slugs per parent and none equal to its parent. test/forge/surprise.test.js
 * re-measures it, so shortening a twist cannot quietly break it.
 */

import { deriveTitle, slugify } from './slug.js';

export class SurpriseError extends Error {}

/* Two words is enough to tell two parents apart and short enough to leave the
 * twist its 40 characters. More would start eating the twist. */
const TAG_WORDS = 2;

/**
 * The games a remix could actually be made from.
 *
 * Mirrors prepare.js's refusals rather than restating them loosely: a record,
 * readable, naming a template. Status is deliberately NOT checked -- a failed
 * game is remixable, and remixing one is a reasonable way to try to fix it.
 *
 * @param {Array<{slug: string, record: object|null, error?: string|null}>} games
 */
export function eligible(games) {
    return games.filter((game) => !game.error && game.record && game.record.template);
}

/*
 * A short, recognisable handle for the parent.
 *
 * deriveTitle does the work that matters -- it drops stopwords, so
 * "a lone diver dodges drifting jellyfish" gives "lone diver" rather than
 * "a lone". It throws on a prompt with no letters or digits in it, which a
 * hand-edited title can be, so the slug is the fallback: that one is always
 * [a-z0-9-] and non-empty, because a directory name is what it is.
 */
export function parentTag(game) {
    for (const source of [game.record?.title, game.slug]) {
        if (typeof source !== 'string' || source.trim() === '') {
            continue;
        }
        try {
            return deriveTitle(source).toLowerCase().split(' ').slice(0, TAG_WORDS).join(' ');
        } catch {
            /* Try the next source rather than giving up on the game. */
        }
    }
    throw new SurpriseError(`cannot make a name out of "${game.slug}"`);
}

/**
 * The prompt a surprise remix is forged from.
 *
 * It is one string because that is all the remix path takes, and it has to do
 * two jobs at once: read as a request to the agent, and slugify to a directory
 * name nobody has used. "lone diver but everything is half the size" does
 * both.
 */
export function surprisePrompt(game, mutation) {
    return `${parentTag(game)} but ${mutation.instruction}`;
}

/*
 * Fisher-Yates, with the randomness handed in.
 *
 * Injected rather than Math.random so a test can assert WHICH pairing comes
 * out of a given roll. A picker tested only through Math.random can be
 * asserted to return "something", which is the shape of test that passes
 * whatever the function does.
 */
function shuffled(items, random) {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i -= 1) {
        const j = Math.floor(random() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

/**
 * One random game, one random twist, skipping what has already been made.
 *
 * @param {{games: Array<object>, mutations: Array<object>,
 *          existingSlugs?: Iterable<string>, random?: () => number}} input
 * @returns {{game: object, mutation: object, prompt: string, slug: string}|null}
 *   null when there is no pairing left -- which the caller must turn into a
 *   sentence, because "every twist has been tried on every game" and "there
 *   are no games" are different things to be told.
 */
export function pickSurprise({ games, mutations, existingSlugs = [], random = Math.random }) {
    const candidates = eligible(games);
    if (candidates.length === 0 || mutations.length === 0) {
        return null;
    }

    const taken = new Set(existingSlugs);
    const pairs = [];
    for (const game of candidates) {
        for (const mutation of mutations) {
            pairs.push({ game, mutation });
        }
    }

    for (const { game, mutation } of shuffled(pairs, random)) {
        let prompt;
        let slug;
        try {
            prompt = surprisePrompt(game, mutation);
            slug = slugify(prompt);
        } catch {
            /* An unusable parent name or a twist that slugifies to nothing.
             * Skip the pairing rather than failing the whole roll -- there are
             * nineteen other twists and the next one probably works. */
            continue;
        }

        /* Already made, or it would claim its own parent's directory. Both are
         * refusals further down the pipeline; finding them here costs a string
         * compare instead of a 409 the person has to interpret. */
        if (taken.has(slug) || slug === game.slug) {
            continue;
        }
        return { game, mutation, prompt, slug };
    }

    return null;
}

/**
 * Why there was nothing to pick, in words a person can act on.
 *
 * Two outcomes look identical from the outside -- the button does nothing --
 * and they need completely different things done about them.
 */
export function noSurpriseReason(games, { total = null } = {}) {
    if (eligible(games).length === 0) {
        /*
         * THREE REASONS, NOT TWO, SINCE PROMPT 26. `games` is now the games
         * this caller may roll over, and `total` is how many exist. When the
         * caller can see none of several, the old second branch would tell
         * them their games "were made before forge kept a record" -- a
         * confident, checkable lie about somebody else's library. The
         * function's whole purpose is that outcomes which look identical from
         * the outside get different things said about them, and "there is
         * nothing here for you" is a third such outcome.
         */
        if (games.length === 0 && Number.isFinite(total) && total > 0) {
            return 'The games here belong to other people and are not public, so there '
                + 'is nothing to remix yet. Make one of your own and surprise me with that.';
        }
        return games.length === 0
            ? 'There are no games yet. Make one first and then it can be remixed.'
            : 'None of the games here can be remixed yet -- they were made before '
              + 'forge kept a record of which template they came from. Make a new '
              + 'one and surprise me with that.';
    }
    return 'Every twist has already been tried on every game. Write your own change '
        + 'on a game page instead.';
}
