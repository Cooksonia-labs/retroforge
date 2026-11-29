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

import {
    ANTHROPIC_ENV_VARS, OPENAI_ENV_VARS, PROVIDER_ENV, forgeEnv,
} from '../../server/metering.js';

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
    const child = forgeEnv({ apiKey: USER_KEY, provider: 'anthropic', env: HOUSE });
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
    const child = forgeEnv({ apiKey: USER_KEY, provider: 'anthropic', env: { ...HOUSE, ...polluted } });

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
    const child = forgeEnv({ apiKey: USER_KEY, provider: 'anthropic', env: HOUSE });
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
        provider: 'anthropic',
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
    forgeEnv({ apiKey: USER_KEY, provider: 'anthropic', env });
    assert.deepEqual(env, HOUSE);
});

test('an empty string is not a key', () => {
    /* Falsy, so it takes the house path rather than setting
     * ANTHROPIC_API_KEY='' -- which the SDK would read as a configured key
     * and refuse with, instead of falling back. */
    assert.equal(forgeEnv({ apiKey: '', provider: 'anthropic', env: HOUSE }), HOUSE);
});

/* ------------------------------------------- two vendors (Prompt 44) */

const OPENAI_HOUSE = {
    PATH: '/usr/bin',
    ANTHROPIC_API_KEY: 'sk-ant-the-house-key',
    OPENAI_API_KEY: 'sk-proj-the-house-openai-key',
    FORGE_PROVIDER: 'anthropic',
    FORGE_OPENAI_BASE: 'https://the-operators-gateway.example',
};
const USER_OPENAI_KEY = 'sk-proj-the-users-own-openai-key';

test('A RUN ON AN OPENAI KEY SEES NO ANTHROPIC CREDENTIAL AT ALL', () => {
    /*
     * The two-vendor version of the assertion this file exists for, and the
     * failure is the same shape and the same money. A child holding the user's
     * OPENAI_API_KEY *and* the operator's ANTHROPIC_API_KEY has two
     * credentials and a choice -- and `FORGE_PROVIDER` makes it. Left as the
     * operator set it, the build would run on Claude on the operator's key,
     * succeed, and be recorded as `byok`.
     */
    const child = forgeEnv({
        apiKey: USER_OPENAI_KEY, provider: 'openai', env: OPENAI_HOUSE,
    });

    assert.equal(child.OPENAI_API_KEY, USER_OPENAI_KEY);
    for (const name of ANTHROPIC_ENV_VARS) {
        assert.equal(Object.hasOwn(child, name), false, `${name} reached the child`);
    }
    assert.equal(
        JSON.stringify(child).includes('sk-ant-the-house-key'), false,
        'the house Anthropic key is still reachable in an OpenAI child',
    );
});

test('and the mirror: an ANTHROPIC run sees no OpenAI credential', () => {
    /* The same hole in the other direction. It is cheaper -- forge would
     * simply not read OPENAI_API_KEY while running Claude -- but a credential
     * in an environment that has no use for it is a credential in a log,
     * a crash dump and a `ps -E` away from being somebody else's. */
    const child = forgeEnv({
        apiKey: USER_KEY, provider: 'anthropic', env: OPENAI_HOUSE,
    });

    assert.equal(child.ANTHROPIC_API_KEY, USER_KEY);
    for (const name of OPENAI_ENV_VARS) {
        assert.equal(Object.hasOwn(child, name), false, `${name} reached the child`);
    }
});

test('FORGE_PROVIDER IS SET, not inherited', () => {
    /*
     * Clearing the other vendor is only half the job. With the operator's
     * `FORGE_PROVIDER=anthropic` left in place and a user's OpenAI key, the
     * child would run forge's Anthropic path -- which rides the CLI login,
     * which is the operator's -- and the user's key would sit in the
     * environment unused while the operator paid.
     */
    const child = forgeEnv({
        apiKey: USER_OPENAI_KEY, provider: 'openai', env: OPENAI_HOUSE,
    });
    assert.equal(child.FORGE_PROVIDER, 'openai');

    /* And in the other direction, where the operator's default is the one
     * that would be wrong. */
    const anthropicChild = forgeEnv({
        apiKey: USER_KEY,
        provider: 'anthropic',
        env: { ...OPENAI_HOUSE, FORGE_PROVIDER: 'openai' },
    });
    assert.equal(anthropicChild.FORGE_PROVIDER, 'anthropic');
});

test("the operator's endpoint override does not redirect a USER'S key", () => {
    /*
     * `FORGE_OPENAI_BASE` points forge's OpenAI loop somewhere else. On a
     * house run that is the operator's business. On a BYOK run it would send
     * the USER'S credential to a host the user never chose, while the page
     * says "their key, our server, their bill" with the vendor named.
     * ANTHROPIC_BASE_URL is cleared for exactly this reason and has been
     * since Prompt 37; this follows that precedent rather than inventing a
     * looser rule for the second vendor.
     */
    const child = forgeEnv({
        apiKey: USER_OPENAI_KEY, provider: 'openai', env: OPENAI_HOUSE,
    });
    assert.equal(Object.hasOwn(child, 'FORGE_OPENAI_BASE'), false);

    /* A LIMIT is not a credential and survives: an operator's ceiling on
     * turns should hold however the run is paid for. */
    const limited = forgeEnv({
        apiKey: USER_OPENAI_KEY,
        provider: 'openai',
        env: { ...OPENAI_HOUSE, FORGE_OPENAI_MAX_TURNS: '12' },
    });
    assert.equal(limited.FORGE_OPENAI_MAX_TURNS, '12');
});

test('A KEY WITH NO PROVIDER NAMED IS REFUSED, not guessed', () => {
    /*
     * The two ways of papering over a missing provider are both worse than a
     * throw: defaulting to Anthropic hands `api.anthropic.com` an OpenAI key,
     * which comes back as a baffling 401 about a vendor the user never gave a
     * key to; reading FORGE_PROVIDER lets the server's own config decide whose
     * vendor a user's credential is offered to.
     *
     * A house run is NOT affected -- no key, no provider needed -- so this
     * cannot break the path that has always worked.
     */
    assert.throws(() => forgeEnv({ apiKey: USER_KEY, env: HOUSE }),
        /needs the provider a key belongs to/);
    assert.throws(() => forgeEnv({ apiKey: USER_KEY, provider: null, env: HOUSE }),
        /needs the provider a key belongs to/);
    assert.throws(() => forgeEnv({ apiKey: USER_KEY, provider: 'gemini', env: HOUSE }),
        /is not a provider a key can be run on/);
    /* And the refusal names the set, so the caller is not left guessing. */
    assert.throws(() => forgeEnv({ apiKey: USER_KEY, provider: 'Anthropic', env: HOUSE }),
        /anthropic, openai/);
});

test('every provider has a key variable and a list to clear', () => {
    /*
     * The inventory, not the uses. A provider added to PROVIDER_ENV with no
     * `clears` list would silently pass the OTHER vendor's credentials
     * through -- the exact failure above, arriving by omission rather than by
     * a bug in forgeEnv.
     */
    for (const [name, spec] of Object.entries(PROVIDER_ENV)) {
        assert.ok(spec.keyVar, `${name} has no key variable`);
        assert.ok(Array.isArray(spec.clears) && spec.clears.length > 0,
            `${name} clears nothing`);
        assert.ok(spec.clears.includes(spec.keyVar),
            `${name} does not clear its own key variable, so a stale one survives`);
    }
    /* Not vacuous: a PROVIDER_ENV that had lost an entry would pass the loop
     * above by having nothing to iterate. */
    assert.deepEqual(Object.keys(PROVIDER_ENV).sort(), ['anthropic', 'openai']);
});
