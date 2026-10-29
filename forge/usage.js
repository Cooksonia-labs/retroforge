/*
 * usage.js -- how many tokens an agent reply cost, as one number.
 *
 * ITS OWN MODULE BECAUSE BOTH AGENT PATHS MUST READ IT THE SAME WAY, and
 * sdk-result.js already says why that matters: the mapping between the two
 * paths "IS the interface... run.js reads one object and must not be able to
 * tell which path produced it. A field that silently reads `undefined` here
 * would log every run as having cost nothing and taken no turns." Cost got
 * that right by having the same expression typed out twice. Tokens get it
 * right by having the expression once.
 *
 * MEASURED, NOT ASSUMED. I expected tokens to be available only through the
 * Agent SDK, whose sdk.d.ts declares `usage` and `modelUsage` on the terminal
 * result, and to be absent from `claude -p --output-format json` -- which
 * would have meant a field populated on one path and null on the other, and a
 * parity test that had to null it out the way it nulls out createdAt. So I
 * ran the headless path and read the reply:
 *
 *     $ claude -p --output-format json 'Reply with exactly: ok'
 *     total_cost_usd: 0.38935000000000003
 *     num_turns: 1
 *     usage: {"input_tokens": 2, "cache_creation_input_tokens": 38924,
 *             "cache_read_input_tokens": 0, "output_tokens": 4, ...}
 *
 * Both paths emit it, in the same shape. So there is no asymmetry to paper
 * over, parity holds for free, and this module reads one field name on both.
 *
 * WHY THE CACHE BUCKETS ARE IN THE TOTAL, and this is the whole reason this
 * file has a comment rather than being a one-line sum. In the reply above,
 * `input_tokens + output_tokens` is SIX, for a call that cost $0.39. The
 * 38,924 cache-creation tokens are the forge system prompt being written to
 * the cache, and they are the overwhelming majority of what was billed.
 * A "tokens" number that omitted them would be off by four orders of
 * magnitude and would read, to anyone comparing it against the cost beside
 * it, as a bug in the cost.
 */

/*
 * The four buckets an Anthropic reply reports, and every one of them is
 * billed. Named here rather than inline so a fifth bucket is one edit, and so
 * that the list is reviewable against the API's own documentation.
 */
export const TOKEN_FIELDS = [
    'input_tokens',
    'output_tokens',
    'cache_read_input_tokens',
    'cache_creation_input_tokens',
];

/**
 * Total tokens billed for one agent reply, or null.
 *
 * NULL RATHER THAN ZERO when there is nothing to read, for the same reason
 * `costUsd` is null rather than zero on an unparseable reply: zero is a
 * measurement and null is the absence of one. A run whose reply could not be
 * parsed did not use no tokens -- nobody knows what it used, and summing it
 * into a monthly total as zero would quietly under-report.
 *
 * Partial is still a number. If a future reply carries three of the four
 * buckets, the three are summed rather than discarded: an incomplete count is
 * closer to the truth than no count, and the alternative is a null the moment
 * the API adds or removes a field.
 *
 * @param {object|null|undefined} usage the reply's `usage` object
 * @returns {number|null}
 */
export function totalTokens(usage) {
    if (usage === null || typeof usage !== 'object' || Array.isArray(usage)) {
        return null;
    }
    let total = 0;
    let found = false;
    for (const field of TOKEN_FIELDS) {
        const value = usage[field];
        /*
         * Integers only. `cache_creation` is an OBJECT in the real reply
         * (`{ephemeral_1h_input_tokens: 38924, ...}`) and `server_tool_use` is
         * another -- so a loose `Number(value)` over everything in `usage`
         * would produce NaN and poison the total. Reading named fields and
         * checking each one is what keeps that impossible.
         */
        if (Number.isInteger(value) && value >= 0) {
            total += value;
            found = true;
        }
    }
    return found ? total : null;
}
