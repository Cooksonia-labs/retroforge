/*
 * byok-openai.test.js -- checking an OpenAI key before storing it.
 *
 * NO NETWORK AND NO KEY. `fetchImpl` is injected, the same arrangement
 * test/server/byok.test.js uses for the Anthropic check, so every status this
 * verifier discriminates can be exercised without a credential.
 *
 * The real API was probed once, with no valid key, to establish that the
 * mapping asserted here matches the thing it models -- the measurements and
 * their date are recorded in server/byok.js beside the 401 branch. That is the
 * division of labour: the live probe proves the STATUS CODES are real, these
 * tests prove the function does the right thing with them.
 *
 * What is at stake in each direction:
 *
 *   - Calling a WORKING key bad sends somebody to rotate a credential that
 *     was fine, and the next one will be refused the same way.
 *   - Calling a BAD key good stores it, and the user finds out twenty minutes
 *     into a build that failed for reasons the page never mentioned.
 *
 * So an outage must never read as "your key is bad", and a refusal must never
 * read as an outage.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

import {
    FORGE_OPENAI_MODEL,
    OPENAI_MODELS_URL,
    VERIFIERS,
    createByokStore,
    verifyKey,
    verifyOpenaiKey,
} from '../../server/byok.js';
import { MODELS, PROVIDER_NAMES } from '../../forge/providers/index.js';

const KEY = 'sk-proj-the-users-own-openai-key-CD34';

/** A fetch that records what it was asked and answers how it was told. */
function fakeFetch(reply) {
    const calls = [];
    const fetchImpl = async (url, options) => {
        calls.push({ url, options });
        if (reply instanceof Error) {
            throw reply;
        }
        return reply;
    };
    return { fetchImpl, calls };
}

/** A Response-shaped object, without needing a real one. */
const answer = (status, body = { object: 'list', data: [] }) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
        if (body instanceof Error) {
            throw body;
        }
        return body;
    },
});

const listing = (...ids) => ({
    object: 'list',
    data: ids.map((id) => ({ id, object: 'model', owned_by: 'openai' })),
});

/* ------------------------------------------------- the request it makes */

test('it asks for a LISTING, which spends nothing', () => {
    /*
     * The one real asymmetry with the Anthropic check, and it is in the
     * user's favour: that API has no free authenticated endpoint, so it has
     * to spend a token. This one does not.
     *
     * GET and no body, asserted because a POST to this URL would be a
     * different thing entirely, and because the 400 branch's claim -- "the
     * request this server used" -- rests on there being no body to get wrong.
     */
    const { fetchImpl, calls } = fakeFetch(answer(200, listing(FORGE_OPENAI_MODEL)));
    return verifyOpenaiKey(KEY, { fetchImpl }).then((verdict) => {
        assert.deepEqual(verdict, { ok: true });
        assert.equal(calls.length, 1);
        assert.equal(calls[0].url, OPENAI_MODELS_URL);
        assert.equal(calls[0].options.method, 'GET');
        assert.equal(calls[0].options.body, undefined);
        assert.equal(calls[0].options.headers.authorization, `Bearer ${KEY}`);
    });
});

test('the key goes in a header, never in the URL', () => {
    /* A query parameter would land in OpenAI's access logs and in any proxy
     * between here and there. The same reasoning server/metering.js gives for
     * keeping it out of argv. */
    const { fetchImpl, calls } = fakeFetch(answer(200, listing(FORGE_OPENAI_MODEL)));
    return verifyOpenaiKey(KEY, { fetchImpl }).then(() => {
        assert.equal(calls[0].url.includes(KEY), false);
        assert.equal(calls[0].url.includes('sk-'), false);
    });
});

/* ------------------------------------------------------ the verdicts */

test('401 and 403 are the KEY being no good', async () => {
    for (const status of [401, 403]) {
        const { fetchImpl } = fakeFetch(answer(status));
        const verdict = await verifyOpenaiKey(KEY, { fetchImpl });
        assert.equal(verdict.ok, false, String(status));
        assert.equal(verdict.status, status);
        assert.match(verdict.message, /OpenAI rejected that key/);
        /* It points at the page where the key is managed -- a refusal with no
         * next step is half an answer. */
        assert.match(verdict.message, /platform\.openai\.com\/api-keys/);
    }
});

test('a 500 is OPENAI being unavailable, and says so', async () => {
    /*
     * The direction that matters. "Your key is bad" about a working key sends
     * somebody to revoke and re-paste a credential, discover it is refused
     * again, and conclude the product is broken.
     */
    for (const status of [429, 500, 502, 503]) {
        const { fetchImpl } = fakeFetch(answer(status));
        const verdict = await verifyOpenaiKey(KEY, { fetchImpl });
        assert.equal(verdict.ok, false, String(status));
        assert.match(verdict.message, /a problem at their end rather than with the key/);
        assert.match(verdict.message, /Nothing was stored/);
        assert.equal(/rejected that key/.test(verdict.message), false,
            `${status} was reported as the key being bad`);
    }
});

test('a 400 is THIS SERVER being wrong, not the key', async () => {
    /*
     * Inherited wholesale from the Anthropic check, whose first draft said the
     * opposite and was corrected by measurement: every bad key shape answers
     * 401, so a 400 cannot be the key. Here the request has no body at all,
     * which makes a 400 nearly impossible -- and if one ever arrives, blaming
     * the key would send somebody to rotate a good credential.
     */
    const { fetchImpl } = fakeFetch(answer(400));
    const verdict = await verifyOpenaiKey(KEY, { fetchImpl });
    assert.equal(verdict.ok, false);
    assert.match(verdict.message, /a problem here rather than with the key/);
    assert.equal(/rejected that key/.test(verdict.message), false);
});

test('a socket error is not a verdict about the key either', async () => {
    const { fetchImpl } = fakeFetch(new Error('getaddrinfo ENOTFOUND api.openai.com'));
    const verdict = await verifyOpenaiKey(KEY, { fetchImpl });
    assert.equal(verdict.ok, false);
    assert.equal(verdict.status, 0);
    assert.match(verdict.message, /could not be reached/);
    assert.match(verdict.message, /ENOTFOUND/);
    assert.match(verdict.message, /Nothing was stored/);
});

test('it NEVER forwards OpenAI\'s own message, which contains part of the key', async () => {
    /*
     * Measured: OpenAI's 401 body reads
     *
     *     Incorrect API key provided: sk-proj-*****************-all
     *
     * -- a masked but partial credential. Forwarding the vendor's text, which
     * is the obvious way to write this function, would put that into an HTTP
     * response and from there into anything that logs responses. So every
     * branch writes its own sentence.
     */
    const leaky = {
        ok: false,
        status: 401,
        json: async () => ({
            error: { message: `Incorrect API key provided: ${KEY}` },
        }),
    };
    const { fetchImpl } = fakeFetch(leaky);
    const verdict = await verifyOpenaiKey(KEY, { fetchImpl });
    assert.equal(JSON.stringify(verdict).includes(KEY), false,
        'the key came back in the verdict');
    assert.equal(JSON.stringify(verdict).includes('sk-proj'), false);
});

/* ------------------------------------------- the model note, and its silence */

test('a key that cannot see the forge model is STORED, with a note', async () => {
    /*
     * Not a refusal, and that is the judgement call in this function. The key
     * is valid; what is wrong is the project's model access, or the model.
     * Refusing the save would lock every OpenAI user out of the product on the
     * day OpenAI retires a model -- the trap the Anthropic check's 400 branch
     * exists because of.
     */
    const { fetchImpl } = fakeFetch(answer(200, listing('gpt-4o', 'o3-mini')));
    const verdict = await verifyOpenaiKey(KEY, { fetchImpl });

    assert.equal(verdict.ok, true, 'a valid key was refused over a model');
    assert.match(verdict.note, new RegExp(FORGE_OPENAI_MODEL.replace('.', '\\.')));
    /* It names both causes, because this code cannot tell them apart. */
    assert.match(verdict.note, /no access to it, or the model has been retired/);
});

test('no note when the model IS there', async () => {
    const { fetchImpl } = fakeFetch(answer(200, listing('gpt-4o', FORGE_OPENAI_MODEL)));
    const verdict = await verifyOpenaiKey(KEY, { fetchImpl });
    assert.deepEqual(verdict, { ok: true }, 'a spurious note on a healthy key');
    assert.equal(Object.hasOwn(verdict, 'note'), false);
});

test('A BODY IT CANNOT READ PRODUCES SILENCE, not a warning', async () => {
    /*
     * The whole design of modelNote. "Your key cannot see gpt-6.1-sol" sends
     * somebody into their OpenAI project settings, so it must never be
     * produced by a response this code failed to understand. Absence of
     * evidence read as absence of the model is the mistake, and it is the
     * mistake a "found nothing" result always invites.
     */
    const unreadable = [
        ['json() throws', answer(200, new Error('Unexpected end of JSON input'))],
        ['no data array', answer(200, { object: 'list' })],
        ['data is not an array', answer(200, { object: 'list', data: 'gpt-6.1-sol' })],
        ['data is null', answer(200, { object: 'list', data: null })],
        ['an empty body', answer(200, {})],
        ['entries with no id', answer(200, { data: [{ object: 'model' }] })],
    ];
    for (const [label, reply] of unreadable) {
        const { fetchImpl } = fakeFetch(reply);
        const verdict = await verifyOpenaiKey(KEY, { fetchImpl });
        assert.equal(verdict.ok, true, label);
        if (label === 'entries with no id') {
            /* This one IS readable -- a list with no matching id -- so it
             * legitimately notes. Kept in the table as the control that
             * proves the others are silent for the right reason. */
            assert.ok(verdict.note, label);
        } else {
            assert.equal(Object.hasOwn(verdict, 'note'), false,
                `${label}: an unreadable body produced a warning about the model`);
        }
    }
});

test('A TRUNCATED LISTING produces silence too', async () => {
    /*
     * `has_more` means the model could be on a page this never asked for. A
     * count or a membership test read off a capped list is a confident wrong
     * answer -- the cursor-pagination trap, and the reason this checks the
     * flag rather than trusting the array it was handed.
     */
    const { fetchImpl } = fakeFetch(answer(200, {
        object: 'list', has_more: true, data: [{ id: 'gpt-4o' }],
    }));
    const verdict = await verifyOpenaiKey(KEY, { fetchImpl });
    assert.equal(verdict.ok, true);
    assert.equal(Object.hasOwn(verdict, 'note'), false,
        'absence was inferred from a truncated list');

    /* has_more: false is a complete list and DOES answer -- the positive
     * control, without which the guard above could be an unconditional
     * silence. */
    const complete = fakeFetch(answer(200, {
        object: 'list', has_more: false, data: [{ id: 'gpt-4o' }],
    }));
    const noted = await verifyOpenaiKey(KEY, { fetchImpl: complete.fetchImpl });
    assert.ok(noted.note, 'a complete listing never produced a note');
});

test('with no model to check, the note is skipped entirely', async () => {
    /* `model: null` is how a caller says "just the credential". It must not
     * become a note about a model called "null". */
    const { fetchImpl } = fakeFetch(answer(200, listing('gpt-4o')));
    const verdict = await verifyOpenaiKey(KEY, { fetchImpl, model: null });
    assert.deepEqual(verdict, { ok: true });
});

/* ------------------------------------------------- the model map, unduplicated */

test('THE MODEL THIS CHECKS FOR IS THE MODEL A FORGE ASKS FOR', () => {
    /*
     * server/ and forge/ are separate halves and neither imports the other's
     * model map, so FORGE_OPENAI_MODEL is a copy of MODELS.openai.default --
     * the same bargain VERIFY_MODEL strikes with forge/exec.js's
     * DEFAULT_GATE_MODEL. The difference is that THIS copy is checked.
     *
     * Drift here is not loud. The verify would confirm a key can see model A
     * while every build asked for model B, so a key with access to exactly
     * one of them would store cleanly and fail on first use -- with the page
     * reporting a healthy key.
     */
    assert.equal(FORGE_OPENAI_MODEL, MODELS.openai.default);
    assert.ok(FORGE_OPENAI_MODEL, 'an empty model id would make the note vacuous');
});

/* ------------------------------------------------------ dispatch by provider */

test('verifyKey sends each key to its OWN vendor', async () => {
    /*
     * The quiet bug this commit fixes. Prompt 37's store defaulted to
     * `verifyAnthropicKey` because Anthropic was the only provider; an OpenAI
     * key saved through that default would have been offered to
     * api.anthropic.com, come back 401 -- measured: every bad shape does --
     * and been reported as "Anthropic rejected that key", about a key the user
     * never gave Anthropic.
     */
    assert.deepEqual(Object.keys(VERIFIERS).sort(), [...PROVIDER_NAMES].sort());

    const asked = [];
    const fetchImpl = async (url) => {
        asked.push(url);
        return answer(200, listing(FORGE_OPENAI_MODEL));
    };
    await verifyKey(KEY, { provider: 'openai', fetchImpl });
    await verifyKey('sk-ant-api03-whatever', { provider: 'anthropic', fetchImpl });

    assert.equal(asked.length, 2);
    assert.match(asked[0], /api\.openai\.com/);
    assert.match(asked[1], /api\.anthropic\.com/);
});

test('every provider that can store a key has a verifier', () => {
    /*
     * The inventory, not the uses. A provider added to KEY_PROVIDERS with no
     * entry here would store a key UNCHECKED -- which is the one thing this
     * whole module exists to prevent, arriving by omission.
     */
    for (const name of PROVIDER_NAMES) {
        assert.equal(typeof VERIFIERS[name], 'function', `${name} has no verifier`);
    }
    /* Closed, not open: a name nobody wired up is a refusal naming the set,
     * never a key stored with no check. */
    assert.ok(Object.isFrozen(VERIFIERS));
    return assert.rejects(
        () => verifyKey(KEY, { provider: 'gemini', fetchImpl: async () => answer(200) }),
        /is not a provider keys can be stored for/,
    );
});

/* ------------------------------------------- the note reaches the caller */

test('the store FORWARDS a note, and still stores the key', async () => {
    /*
     * A note that stopped at the store would be a sentence nobody reads. The
     * route turns this into the 201 body, so "stored, but it cannot see the
     * model" has to survive the trip.
     */
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-byok-note-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));

    const keys = createByokStore({
        dir,
        key: randomBytes(32),
        verify: async () => ({ ok: true, note: 'it cannot see `gpt-6.1-sol`' }),
    });
    const stored = await keys.save('github:1', KEY, { provider: 'openai' });

    assert.equal(stored.byok, true);
    assert.equal(stored.provider, 'openai');
    assert.match(stored.note, /cannot see/);
    assert.equal(readdirSync(dir).length, 1, 'the key was not stored');
    /* And the note never carries the key. */
    assert.equal(JSON.stringify(stored).includes(KEY), false);
});

test('THE STORE\'S DEFAULT VERIFIER SENDS EACH KEY TO ITS OWN VENDOR', async () => {
    /*
     * Driven through `createByokStore` with NO `verify` injected, which is how
     * server/index.js builds it -- and which was the one path nothing covered,
     * because every other test here injects a stub. The bug lived exactly
     * there: Prompt 37's default was `verifyAnthropicKey`, so an OpenAI key
     * would have been offered to api.anthropic.com, refused 401, and reported
     * as "Anthropic rejected that key" about a key the user never gave
     * Anthropic.
     *
     * A mutation putting that default back survived every other test in this
     * file, which is why this one exists.
     */
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-byok-default-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));

    const asked = [];
    const keys = createByokStore({
        dir,
        key: randomBytes(32),
        fetchImpl: async (url) => {
            asked.push(url);
            return answer(200, listing(FORGE_OPENAI_MODEL));
        },
    });

    await keys.save('github:1', KEY, { provider: 'openai' });
    assert.equal(asked.length, 1);
    assert.match(asked[0], /api\.openai\.com/,
        'the default verifier asked the wrong vendor about an OpenAI key');

    await keys.save('github:1', 'sk-ant-api03-an-anthropic-one', { provider: 'anthropic' });
    assert.match(asked[1], /api\.anthropic\.com/);
});

test('an ordinary success has NO note field at all', async () => {
    /* Absent rather than null, so a page can test for it without rendering an
     * empty warning box on every healthy key. */
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-byok-nonote-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));

    const keys = createByokStore({
        dir, key: randomBytes(32), verify: async () => ({ ok: true }),
    });
    const stored = await keys.save('github:1', KEY, { provider: 'openai' });
    assert.equal(Object.hasOwn(stored, 'note'), false);
});
