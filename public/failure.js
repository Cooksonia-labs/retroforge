/*
 * failure.js -- why a build failed, in plain words.
 *
 * PURE, like install-card.js: no DOM, so node --test covers every branch.
 *
 * The forge log already ends with a precise reason -- forge/log.js writes
 * "- **Why it failed:** <reason>" into the result block, and the server now
 * lifts that line into `failureReason` on the game detail. The reason is
 * written for an engineer ("claude could not be run: Claude Code returned an
 * error result: Not logged in"). This turns it into one headline a player can
 * understand, one sentence of what to do next, and whether trying again is
 * likely to help.
 *
 * The reason is a string somebody else's process wrote, so callers put it on
 * the page with textContent only -- nothing here builds markup.
 */

/** Longest stretch of the raw reason shown under the headline. */
export const REASON_PREVIEW = 220;

const RULES = [
    {
        kind: 'setup',
        test: /not logged in|please run \/login|api[_ ]?key|anthropic_api_key|openai_api_key|unauthori[sz]ed|\b401\b|authentication|could not be run|spawn .*ENOENT|command not found/i,
        headline: "This site isn't set up to make games right now.",
        detail: "The AI that writes the code couldn't start. That's on the site, not on your idea — try again later.",
        retry: false,
    },
    {
        kind: 'budget',
        test: /spend|budget|max[_ ]?usd|free tier|allowance|quota|monthly cap/i,
        headline: 'Out of free builds for now.',
        detail: 'The free allowance ran out. It resets soon, or you can use your own AI key from your account page.',
        retry: false,
    },
    {
        kind: 'timeout',
        test: /timed? ?out|timeout|took longer|exceeded|SIGTERM|SIGKILL|killed/i,
        headline: 'It took too long, so it was stopped.',
        detail: 'Busy moments can do this. Trying again usually finishes in about ten minutes.',
        retry: true,
    },
    {
        kind: 'content',
        test: /original content|content gate|trademark|not allowed|refused the prompt/i,
        headline: "That idea uses something we can't make.",
        detail: 'Games here must use original characters and names. Reword it without existing games, films or brands.',
        retry: false,
    },
    {
        kind: 'compile',
        test: /compil|build (still )?failed|make: \*\*\*|\berror:|repair attempts?|did not build/i,
        headline: "The code didn't compile.",
        detail: 'This usually means the idea asked for more than this kind of game can do. A simpler version often works.',
        retry: true,
    },
    {
        kind: 'unfinished',
        test: /description\.md|did not finish|no description/i,
        headline: "The AI didn't finish the game.",
        detail: 'It stopped before writing everything the game needs. Trying again usually works.',
        retry: true,
    },
];

/**
 * @param {{status?: string|null, reason?: string|null}} failure
 * @returns {{kind: string, headline: string, detail: string, retry: boolean, raw: string}}
 */
export function explainFailure({ status = 'failed', reason = null } = {}) {
    const raw = typeof reason === 'string' ? reason.replace(/\s+/g, ' ').trim() : '';
    const preview = raw.length > REASON_PREVIEW ? `${raw.slice(0, REASON_PREVIEW - 1)}…` : raw;

    if (status === 'interrupted') {
        return {
            kind: 'interrupted',
            headline: 'The build stopped before it finished.',
            detail: 'Nothing was lost. Start it again, or open its page to see how far it got.',
            retry: true,
            raw: preview,
        };
    }

    for (const rule of RULES) {
        if (raw && rule.test.test(raw)) {
            return { kind: rule.kind, headline: rule.headline, detail: rule.detail, retry: rule.retry, raw: preview };
        }
    }

    return {
        kind: 'unknown',
        headline: 'Something went wrong during the build.',
        detail: raw
            ? 'Open its page to read the full log, or try again with a simpler idea.'
            : 'The build stopped without saying why. Open its page to read the log, or try again.',
        retry: true,
        raw: preview,
    };
}
