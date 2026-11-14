/*
 * forge-env.test.js -- which credential a forge child actually gets.
 *
 * NO EXPRESS AND NO PROCESS. server/metering.js owns forgeEnv, separately
 * from the spawn, for the reason queue.js exports forgeArgv separately: this
 * is the part that is easy to get silently wrong, and a test that had to
 * start a child to check it would not have been written.
 *
 * The failure being guarded against is the expensive kind of quiet. A BYOK
 * run whose key does not reach the child does not crash -- the Agent SDK
 * falls back to the operator's CLI login (forge/cli.js:49, "the SDK uses
 * your CLI login without it"), the run succeeds, and the record says `byok`
 * while the operator pays. Nothing fails, nothing logs, and the money moves.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { ANTHROPIC_ENV_VARS, forgeEnv } from '../../server/metering.js';

const HOUSE = {
    PATH: '/usr/bin',
    ANTHROPIC_API_KEY: 'sk-ant-the-house-key',
    FORGE_MAX_USD: '5',
};
const USER_KEY = 'sk-ant-api03-the-users-own-key';

test('a house run gets the server environment, untouched', () => {
    /*
     * The positive control, and it is the case that has to keep working:
     * forgeArgv's comment is that the server "adds no configuration of its
     * own on top of the CLI's", and that is still true of every run on the
     * house key. Identity, not equality -- a copy would be a behaviour
     * change nobody asked for.
     */
    assert.equal(forgeEnv({ apiKey: null, env: HOUSE }), HOUSE);
    assert.equal(forgeEnv({ env: HOUSE }), HOUSE);
});

test("a BYOK run gets the user's key", () => {
    const child = forgeEnv({ apiKey: USER_KEY, env: HOUSE });
    assert.equal(child.ANTHROPIC_API_KEY, USER_KEY);
});

test('a BYOK run carries NO other Anthropic credential', () => {
    /*
     * The assertion this file exists for. Setting ANTHROPIC_API_KEY is not
     * enough on its own: a user key Anthropic rejects could otherwise fall
     * through to whatever else is in the environment -- an OAuth token, a
     * redirected base URL -- and bill the operator for a run recorded as
     * belonging to somebody else.
     *
     * Enumerated from ANTHROPIC_ENV_VARS rather than listed again here, so a
     * variable added to that list is covered without a second edit, and the
     * list cannot silently shrink to nothing.
     */
    assert.ok(ANTHROPIC_ENV_VARS.length > 1, 'an empty list would make this vacuous');

    const polluted = Object.fromEntries(ANTHROPIC_ENV_VARS.map((name) => [name, `old-${name}`]));
    const child = forgeEnv({ apiKey: USER_KEY, env: { ...HOUSE, ...polluted } });

    for (const name of ANTHROPIC_ENV_VARS) {
        if (name === 'ANTHROPIC_API_KEY') {
            continue;
        }
        assert.equal(Object.hasOwn(child, name), false, `${name} reached the child`);
    }
    assert.equal(child.ANTHROPIC_API_KEY, USER_KEY, 'and the one that should is the user\'s');
});

test('the house key is GONE from a BYOK child, not merely shadowed', () => {
    /* Shadowing would be enough for the SDK and not enough for a reader: the
     * value is what matters, and `old-` prefixed leftovers under another name
     * are how a fallback happens. */
    const child = forgeEnv({ apiKey: USER_KEY, env: HOUSE });
    assert.equal(
        JSON.stringify(child).includes('sk-ant-the-house-key'), false,
        'the house key is still reachable somewhere in the child environment',
    );
});

test('everything that is NOT a credential survives', () => {
    /* The child still needs its PATH, its FORGE_* knobs and the rest of the
     * operator's configuration. Swapping a key must not be a way to lose
     * FORGE_HEADLESS, which is what the smoke test drives the pipeline with. */
    const child = forgeEnv({
        apiKey: USER_KEY,
        env: { ...HOUSE, FORGE_HEADLESS: '1', FORGE_CLAUDE_CMD: '/stub' },
    });
    assert.equal(child.PATH, '/usr/bin');
    assert.equal(child.FORGE_MAX_USD, '5');
    assert.equal(child.FORGE_HEADLESS, '1');
    assert.equal(child.FORGE_CLAUDE_CMD, '/stub');
});

test('the caller environment is never mutated', () => {
    /* process.env is the default argument. Deleting from it rather than from
     * a copy would strip the operator's own credential from the SERVER for
     * every run after the first BYOK one -- which would look like the house
     * key expiring. */
    const env = { ...HOUSE };
    forgeEnv({ apiKey: USER_KEY, env });
    assert.deepEqual(env, HOUSE);
});

test('an empty string is not a key', () => {
    /* Falsy, so it takes the house path rather than setting
     * ANTHROPIC_API_KEY='' -- which the SDK would read as a configured key
     * and refuse with, instead of falling back. */
    assert.equal(forgeEnv({ apiKey: '', env: HOUSE }), HOUSE);
});
