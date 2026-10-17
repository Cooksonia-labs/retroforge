/*
 * match.js -- choosing a template from a sentence.
 *
 * Prompt 16 says "pick by keyword match against templates/README.md for now",
 * and the "for now" is doing real work: this is a word-overlap count, not an
 * understanding of the prompt. What matters here is that it is HONEST about
 * when it has not actually matched anything.
 *
 * Its crudeness is real and measurable: the stemmer only strips a trailing
 * "s", so "running and jumping" does not match the catalog's "Run and jump"
 * and scores zero. That is a known weakness, not a hidden one -- an unmatched
 * prompt says so loudly rather than pretending.
 *
 * It usually has not. The done-when prompt for this very prompt --
 * "pong but the paddles are sharks" -- shares no word with the catalog:
 *
 *     $ grep -inE 'pong|paddle|shark|bat|bounce' templates/README.md
 *     (nothing)
 *
 * so all three templates score zero and the pick is arbitrary. The alternative
 * -- adding "paddle" and "bounce" to a keyword list until the done-when passes
 * -- would make this file pass its own test by construction and tell the person
 * reading the output nothing. Instead a zero score returns DEFAULT_TEMPLATE and
 * says so, in stdout and in forge-log.md, so the arbitrariness is visible at
 * the moment it happens.
 */

import { templateByName } from './catalog.js';

/*
 * Where an unmatched prompt goes. top-down because it is the most general of
 * the three shapes: free two-axis movement inside a bounded arena, entities
 * that carry a velocity and collide, a quota to clear and a boss -- the least
 * committed starting point for a game nobody has described in catalog terms.
 * (For "pong" specifically it is also the closest: a thing you move and things
 * that move at you.)
 */
export const DEFAULT_TEMPLATE = 'top-down';

/*
 * Words too common to carry a signal. Scoring against them would make every
 * prompt match every template a little, which is indistinguishable from
 * matching none of them -- except that it hides behind a non-zero number.
 */
const STOPWORDS = new Set([
    'a', 'about', 'all', 'an', 'and', 'any', 'are', 'as', 'at', 'be', 'been',
    'but', 'by', 'can', 'do', 'for', 'from', 'game', 'games', 'get', 'go',
    'has', 'have', 'i', 'if', 'in', 'into', 'is', 'it', 'its', 'just', 'like',
    'make', 'me', 'more', 'my', 'need', 'no', 'not', 'of', 'on', 'one', 'or',
    'out', 'over', 'play', 'so', 'some', 'that', 'the', 'their', 'them',
    'then', 'there', 'they', 'this', 'to', 'up', 'use', 'very', 'want', 'was',
    'we', 'what', 'when', 'where', 'which', 'while', 'who', 'will', 'with',
    'you', 'your',
]);

/*
 * Crude, and deliberately so: "paddles" and "paddle" should be the same word,
 * and nothing more clever than that is worth carrying in a matcher that exists
 * to be replaced. Note what it does NOT do: "-ing" and "-ed" are untouched, so
 * "jumping" never matches "jump". Words of three letters or fewer keep their
 * 's' so that "its" does not become "it".
 */
function stem(word) {
    if (word.length > 3 && word.endsWith('ies')) {
        return `${word.slice(0, -3)}y`;
    }
    if (word.length > 4 && (word.endsWith('ses') || word.endsWith('shes'))) {
        return word.slice(0, -2);
    }
    if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) {
        return word.slice(0, -1);
    }
    return word;
}

function tokenise(text) {
    return String(text)
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length > 1 && !STOPWORDS.has(w))
        .map(stem);
}

/**
 * @param {string} prompt the user's sentence
 * @param {{names: string[], templates: Array<object>}} catalog from parseCatalog
 * @param {{override?: string|null}} [options] a --template name, if given
 * @returns {{
 *   name: string,
 *   scores: Array<{name: string, score: number, matched: string[]}>,
 *   earned: boolean,
 *   reason: string,
 * }}
 */
export function pickTemplate(prompt, catalog, options = {}) {
    const override = options.override ?? null;

    if (override) {
        /* Throws when the name is unknown rather than falling back: somebody who
         * typed --template meant that one. */
        templateByName(catalog, override);
        return {
            name: override,
            scores: [],
            earned: true,
            reason: `chosen by --template ${override}; no keyword matching was run`,
        };
    }

    const wanted = new Set(tokenise(prompt));

    const scores = catalog.templates.map((template) => {
        const have = new Set(tokenise(template.prose));
        const matched = [...wanted].filter((w) => have.has(w)).sort();
        return { name: template.name, score: matched.length, matched };
    });

    const best = Math.max(...scores.map((s) => s.score));
    const tied = scores.filter((s) => s.score === best);
    const summary = scores.map((s) => `${s.name}=${s.score}`).join(' ');

    /*
     * The common case, and the one worth being loud about. Nothing in the
     * prompt appears in the catalog, so this is a default and not a match.
     */
    if (best === 0) {
        return {
            name: DEFAULT_TEMPLATE,
            scores,
            earned: false,
            reason:
                `no catalog keyword matched (${summary}), so this is the default ` +
                `template and NOT a match: ${DEFAULT_TEMPLATE}. Pass --template to ` +
                'choose deliberately.',
        };
    }

    if (tied.length === 1) {
        return {
            name: tied[0].name,
            scores,
            earned: true,
            reason:
                `matched ${tied[0].matched.join(', ')} (${summary})`,
        };
    }

    /*
     * A tie is broken towards the default when the default is in it, and
     * otherwise by catalog order -- both arbitrary, so both are stated. What
     * matters is that the same prompt always resolves the same way.
     */
    const winner = tied.find((s) => s.name === DEFAULT_TEMPLATE) ?? tied[0];
    return {
        name: winner.name,
        scores,
        earned: true,
        reason:
            `${tied.length} templates tied on ${best} keyword(s) (${summary}); ` +
            `broke the tie towards ${winner.name}` +
            `${winner.name === DEFAULT_TEMPLATE ? ' as the default' : ' by catalog order'}`,
    };
}
