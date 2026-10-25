/*
 * Counting the tokens an agent reply billed.
 *
 * The fixtures here are REAL. The `usage` object in the first test was copied
 * out of an actual `claude -p --output-format json` reply, which is also what
 * settled the design question: I expected token counts to exist only on the
 * Agent SDK path and had planned a nullable field and a parity-test exemption
 * for the asymmetry. Both paths emit it, identically, so neither was needed.
 *
 * It is worth keeping the real shape rather than a tidy two-field fixture,
 * because the real shape is what makes the naive implementation wrong: two of
 * `usage`'s members are OBJECTS, and the numbers that dominate the bill are
 * not the ones anybody would reach for first.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { TOKEN_FIELDS, totalTokens } from '../../forge/usage.js';

/*
 * Verbatim from a real reply to the prompt "Reply with exactly: ok", which
 * cost $0.38935. Note `cache_creation` and `server_tool_use` are objects, and
 * `service_tier` is a string.
 */
const REAL = {
    input_tokens: 2,
    cache_creation_input_tokens: 38924,
    cache_read_input_tokens: 0,
    output_tokens: 4,
    server_tool_use: { web_search_requests: 0, web_fetch_requests: 0 },
    service_tier: 'standard',
    cache_creation: { ephemeral_1h_input_tokens: 38924, ephemeral_5m_input_tokens: 0 },
};

test('the total is every billed bucket, cache included', () => {
    /*
     * 38,930 rather than 6. THIS is the test that matters: `input_tokens +
     * output_tokens` is six, for a call that cost thirty-nine cents, because
     * the 38,924 cache-creation tokens are the forge system prompt being
     * written to the cache and are almost the entire bill.
     *
     * A number that omitted them would be wrong by four orders of magnitude
     * and would read, next to the cost in the same record, as a bug in the
     * cost rather than in the tokens.
     */
    assert.equal(totalTokens(REAL), 38930);
    assert.equal(REAL.input_tokens + REAL.output_tokens, 6, 'the naive sum, for contrast');
});

test('an object member cannot poison the total', () => {
    /*
     * `cache_creation` and `server_tool_use` are objects in every real reply.
     * An implementation that summed the VALUES of `usage` rather than named
     * fields would produce NaN here -- and NaN propagates, so one bad reply
     * would make a monthly total NaN for the whole month.
     */
    assert.equal(Number.isFinite(totalTokens(REAL)), true);
    assert.equal(Number.isNaN(totalTokens(REAL)), false);
});

test('the four named buckets are the ones summed, and they are named', () => {
    /* Written out by hand, because comparing TOKEN_FIELDS against itself would
     * pass whatever anyone changed it to. */
    assert.deepEqual(TOKEN_FIELDS, [
        'input_tokens',
        'output_tokens',
        'cache_read_input_tokens',
        'cache_creation_input_tokens',
    ]);

    /* And each one genuinely contributes, so none is decoration. */
    for (const field of TOKEN_FIELDS) {
        assert.equal(totalTokens({ [field]: 11 }), 11, field);
    }
});

test('nothing to read is null, not zero', () => {
    /*
     * The distinction a spend total depends on. A reply that could not be
     * parsed did not use no tokens -- nobody knows what it used -- and
     * counting it as zero would quietly under-report. Same reason `costUsd`
     * is null on an unparseable reply rather than 0.
     */
    for (const nothing of [undefined, null, {}, [], 'usage', 7, true]) {
        assert.equal(totalTokens(nothing), null, JSON.stringify(nothing) ?? String(nothing));
    }
    /* An object whose only members are the non-numeric ones is also nothing. */
    assert.equal(totalTokens({ service_tier: 'standard', cache_creation: {} }), null);
});

test('zero is a measurement and survives as one', () => {
    /* A fully cached reply really can bill nothing, and that is a different
     * fact from "not measured". */
    assert.equal(totalTokens({ input_tokens: 0, output_tokens: 0 }), 0);
});

test('a partial reply is counted rather than discarded', () => {
    /*
     * If the API drops or renames a bucket, three of four is closer to the
     * truth than null -- and the alternative is a field that silently becomes
     * null the next time the shape changes.
     */
    assert.equal(totalTokens({ input_tokens: 10, output_tokens: 5 }), 15);
});

test('a bucket that is not a whole count is skipped, not coerced', () => {
    /* A string "10" would sum by coercion and a float is not a token. Each is
     * skipped on its own, so a neighbouring good value still counts. */
    assert.equal(totalTokens({ input_tokens: '10', output_tokens: 5 }), 5);
    assert.equal(totalTokens({ input_tokens: 1.5, output_tokens: 5 }), 5);
    assert.equal(totalTokens({ input_tokens: -3, output_tokens: 5 }), 5);
    assert.equal(totalTokens({ input_tokens: '10' }), null, 'nothing readable at all');
});
