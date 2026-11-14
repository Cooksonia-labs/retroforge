/*
 * server/byok.js -- two providers in one key store.
 *
 * Prompt 37 stored ONE key per account, Anthropic's, with its sealed fields at
 * the top level of the record. Prompt 44 needs two, so the record gained a
 * `keys` map and the version went to 2. `test/server/byok.test.js` still holds
 * every guarantee Prompt 37 established; this file holds what changed.
 *
 * THREE THINGS CARRY THE WEIGHT, and each is a way to lose somebody's money
 * silently rather than loudly:
 *
 *   1. **A v1 record still loads.** Anybody who added a key between Prompt 37
 *      and now has one on disk. A migration that reported "you have no key"
 *      would send them to re-paste a credential that is sitting right there --
 *      and in the meantime every run would go on the HOUSE key, billing the
 *      operator for runs the user was meant to pay for, with nothing logged.
 *   2. **Saving one key does not delete the other.** Same failure, arrived at
 *      from the other direction: rotating an Anthropic key must not take an
 *      OpenAI key with it.
 *   3. **A key cannot be moved between provider slots.** The AAD binds the
 *      provider, so an Anthropic key dropped into the `openai` slot does not
 *      decrypt. Without that it WOULD -- and would then be sent to OpenAI as a
 *      Bearer token, which comes back as a confusing 401 from the wrong
 *      vendor rather than as "you have no key".
 *
 * No express, no network: `verify` is injected, as Prompt 37 established.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    ByokError,
    DEFAULT_KEY_PROVIDER,
    KEY_PROVIDERS,
    createByokStore,
    requireKeyProvider,
} from '../../server/byok.js';
import { PROVIDER_NAMES } from '../../forge/providers/index.js';

const ALICE = 'github:583231';
const BOB = 'github:9999';
const A_KEY = 'sk-ant-api03-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaAB12';
const O_KEY = 'sk-proj-oooooooooooooooooooooooooooooooCD34';
const KEY = randomBytes(32);

const ok = async () => ({ ok: true });

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-byok2-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

const store = (dir, verify = ok) => createByokStore({
    dir, key: KEY, verify, now: () => new Date('2026-11-14T10:00:00Z'),
});

const recordIn = (dir) => {
    const [file] = readdirSync(dir);
    return { file: join(dir, file), json: JSON.parse(readFileSync(join(dir, file), 'utf8')) };
};

/* ---------------------------------------------------------- the name set */

test('the store\'s provider list matches forge\'s, name for name', () => {
    /*
     * A deliberate copy across the server/forge line, like TARGETS and SCOPES.
     * The copy decides how early a mistake is caught, never what is allowed --
     * so the two lists are compared rather than trusted. A provider the page
     * can store a key for and the forge cannot run is the drift that matters.
     */
    assert.deepEqual([...KEY_PROVIDERS], [...PROVIDER_NAMES]);
    assert.ok(Object.isFrozen(KEY_PROVIDERS));
    assert.equal(DEFAULT_KEY_PROVIDER, 'anthropic');
    assert.ok(KEY_PROVIDERS.includes(DEFAULT_KEY_PROVIDER));
});

test('an unknown provider is refused, naming the set', () => {
    for (const bad of ['Anthropic', 'gemini', 'openai ', '']) {
        assert.throws(() => requireKeyProvider(bad), (error) => {
            assert.ok(error instanceof ByokError);
            assert.match(error.message, /is not a provider keys can be stored for/);
            assert.match(error.message, /anthropic, openai/);
            return true;
        }, JSON.stringify(bad));
    }
    /* Absent means the default -- "nobody said" has an answer. */
    assert.equal(requireKeyProvider(undefined), 'anthropic');
    assert.equal(requireKeyProvider(null), 'anthropic');
});

/* ------------------------------------------------------- two keys, one file */

test('both keys live in one record, and each reads back as itself', async () => {
    const dir = scratch();
    const keys = store(dir);

    await keys.save(ALICE, A_KEY, { provider: 'anthropic' });
    await keys.save(ALICE, O_KEY, { provider: 'openai' });

    /* One file, not two: one account, one record. */
    assert.equal(readdirSync(dir).length, 1);

    assert.equal(keys.load(ALICE, { provider: 'anthropic' }), A_KEY);
    assert.equal(keys.load(ALICE, { provider: 'openai' }), O_KEY);
    /* The default is still Anthropic, so every Prompt 37 call site is
     * unchanged. */
    assert.equal(keys.load(ALICE), A_KEY);

    const { json } = recordIn(dir);
    assert.equal(json.v, 2);
    assert.deepEqual(Object.keys(json.keys).sort(), ['anthropic', 'openai']);
    /* The plaintext is nowhere in the file. */
    const raw = readFileSync(recordIn(dir).file, 'utf8');
    assert.ok(!raw.includes(A_KEY));
    assert.ok(!raw.includes(O_KEY));
    assert.ok(!raw.includes('sk-ant'));
    assert.ok(!raw.includes('sk-proj'));
});

test('SAVING ONE KEY DOES NOT DELETE THE OTHER', async () => {
    /*
     * The read-modify-write. A fresh record per save would silently drop the
     * other provider's key, and the next run would fall back to the house key
     * -- the operator's bill, with nothing said.
     */
    const dir = scratch();
    const keys = store(dir);

    await keys.save(ALICE, A_KEY, { provider: 'anthropic' });
    await keys.save(ALICE, O_KEY, { provider: 'openai' });
    /* Rotate the Anthropic one. */
    const rotated = 'sk-ant-api03-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbZZ99';
    await keys.save(ALICE, rotated, { provider: 'anthropic' });

    assert.equal(keys.load(ALICE, { provider: 'anthropic' }), rotated);
    assert.equal(keys.load(ALICE, { provider: 'openai' }), O_KEY,
        'rotating one key deleted the other');
});

test('forgetting one key leaves the other, and the file', async () => {
    const dir = scratch();
    const keys = store(dir);
    await keys.save(ALICE, A_KEY, { provider: 'anthropic' });
    await keys.save(ALICE, O_KEY, { provider: 'openai' });

    assert.equal(keys.forget(ALICE, { provider: 'anthropic' }), true);
    assert.equal(keys.load(ALICE, { provider: 'anthropic' }), null);
    assert.equal(keys.load(ALICE, { provider: 'openai' }), O_KEY,
        'removing one key removed the other');
    assert.equal(readdirSync(dir).length, 1, 'the record was deleted with a key still in it');

    /* And when the last one goes, so does the file -- no empty records left
     * behind to be read as "a key that will not decrypt". */
    assert.equal(keys.forget(ALICE, { provider: 'openai' }), true);
    assert.equal(readdirSync(dir).length, 0);

    /* Forgetting what is not there is false, not an error. */
    assert.equal(keys.forget(ALICE, { provider: 'openai' }), false);
});

test('forgetting a provider that has no key says so without touching the other', async () => {
    const dir = scratch();
    const keys = store(dir);
    await keys.save(ALICE, A_KEY, { provider: 'anthropic' });

    assert.equal(keys.forget(ALICE, { provider: 'openai' }), false);
    assert.equal(keys.load(ALICE, { provider: 'anthropic' }), A_KEY);
});

/* ------------------------------------------------- the v1 migration */

test('A v1 RECORD FROM PROMPT 37 STILL LOADS, as the Anthropic key', async () => {
    /*
     * Written in v1's exact shape -- flat, AAD = owner alone -- the way Prompt
     * 37's save() wrote it, because that is what is on disk for anybody who
     * added a key before today.
     */
    const dir = scratch();
    const keys = store(dir);

    /* Build a genuine v1 record with the real cipher, so this is a migration
     * test and not a test of a hand-made blob. */
    const { createCipheriv } = await import('node:crypto');
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', KEY, iv, { authTagLength: 16 });
    cipher.setAAD(Buffer.from(ALICE, 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(A_KEY, 'utf8'), cipher.final()]);

    const { createHash } = await import('node:crypto');
    const file = join(dir, `${createHash('sha256').update(ALICE).digest('hex')}.json`);
    writeFileSync(file, `${JSON.stringify({
        v: 1,
        owner: ALICE,
        iv: iv.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
        ciphertext: ciphertext.toString('base64'),
        hint: 'AB12',
        addedAt: '2026-11-13T00:00:00Z',
    }, null, 2)}\n`);

    /* It loads, as Anthropic's -- the only provider v1 could hold. */
    assert.equal(keys.load(ALICE), A_KEY);
    assert.equal(keys.load(ALICE, { provider: 'anthropic' }), A_KEY);

    /* And it describes as present, with its hint and date intact, so the page
     * does not tell the user to add a key they already have. */
    const described = keys.describe(ALICE);
    assert.equal(described.byok, true);
    assert.equal(described.broken, false);
    assert.equal(described.keyHint, 'AB12');
    assert.equal(described.addedAt, '2026-11-13T00:00:00Z');

    /* A v1 record holds no OpenAI key, and says so rather than throwing. */
    assert.equal(keys.load(ALICE, { provider: 'openai' }), null);
    assert.equal(keys.describe(ALICE, { provider: 'openai' }).byok, false);
});

test('adding an OpenAI key to a v1 record UPGRADES it and keeps both', async () => {
    const dir = scratch();
    const keys = store(dir);

    /* A v1 record, written by the real v1 cipher as above. */
    const { createCipheriv, createHash } = await import('node:crypto');
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', KEY, iv, { authTagLength: 16 });
    cipher.setAAD(Buffer.from(ALICE, 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(A_KEY, 'utf8'), cipher.final()]);
    const file = join(dir, `${createHash('sha256').update(ALICE).digest('hex')}.json`);
    writeFileSync(file, `${JSON.stringify({
        v: 1, owner: ALICE,
        iv: iv.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
        ciphertext: ciphertext.toString('base64'),
        hint: 'AB12', addedAt: '2026-11-13T00:00:00Z',
    }, null, 2)}\n`);

    const before = JSON.parse(readFileSync(file, 'utf8'));
    await keys.save(ALICE, O_KEY, { provider: 'openai' });

    const { json } = recordIn(dir);
    assert.equal(json.v, 2, 'the record was not upgraded');
    assert.equal(keys.load(ALICE, { provider: 'openai' }), O_KEY);
    /* THE ANTHROPIC KEY SURVIVED THE UPGRADE. */
    assert.equal(keys.load(ALICE, { provider: 'anthropic' }), A_KEY,
        'the v1 key was lost when the record was upgraded');
    /* Its label came with it, so the page does not forget which key this is. */
    assert.equal(json.keys.anthropic.hint, 'AB12');
    assert.equal(json.keys.anthropic.addedAt, '2026-11-13T00:00:00Z');

    /*
     * AND IT WAS RE-SEALED, not carried across byte for byte. That is the
     * whole point of the upgrade: a v1 blob is bound to the owner ALONE, and
     * an AAD lives inside the GCM tag, so a verbatim carry would stay openable
     * the v1 way forever -- leaving exactly the accounts that predate this
     * commit permanently unable to tell an Anthropic key from an OpenAI one.
     */
    assert.notEqual(json.keys.anthropic.ciphertext, before.ciphertext,
        'the v1 blob was carried verbatim instead of being re-sealed');
    assert.equal(json.keys.anthropic.aadV, undefined,
        'the re-sealed slot still claims the v1 AAD');

    /* Proof rather than inference: the migrated blob is now provider-bound,
     * so the same move that the previous test refuses is refused here too. */
    writeFileSync(file, JSON.stringify({
        ...json,
        keys: { ...json.keys, openai: { ...json.keys.anthropic } },
    }));
    assert.throws(() => keys.load(ALICE, { provider: 'openai' }),
        /failed to decrypt/,
        'a migrated key can still be moved between provider slots');
});

test('a v1 key that will NOT open is kept, not quietly dropped', async () => {
    /*
     * The other half of the upgrade. Re-sealing needs the plaintext, so a v1
     * blob that does not decrypt -- a wrong RETROFORGE_TOKEN_KEY, a corrupted
     * file -- cannot be re-sealed. It is carried across with its marker
     * instead of being discarded, because "broken, remove it and add it again"
     * is a true sentence the user can act on, and "you have no key" is not.
     *
     * And because the usual cause is the WRONG KEY IN THE ENVIRONMENT, which
     * is recoverable by putting the right one back -- dropping the blob would
     * turn a fixable operator mistake into a deletion that is not.
     */
    const dir = scratch();
    const keys = store(dir);
    const { createHash } = await import('node:crypto');
    const file = join(dir, `${createHash('sha256').update(ALICE).digest('hex')}.json`);

    /* A v1 record whose ciphertext will never authenticate. */
    writeFileSync(file, `${JSON.stringify({
        v: 1,
        owner: ALICE,
        iv: randomBytes(12).toString('base64'),
        tag: randomBytes(16).toString('base64'),
        ciphertext: randomBytes(48).toString('base64'),
        hint: 'AB12',
        addedAt: '2026-11-13T00:00:00Z',
    }, null, 2)}\n`);

    /* Adding the OTHER provider's key still works -- a broken Anthropic key
     * must not lock somebody out of storing an OpenAI one. */
    await keys.save(ALICE, O_KEY, { provider: 'openai' });
    assert.equal(keys.load(ALICE, { provider: 'openai' }), O_KEY);

    const { json } = recordIn(dir);
    assert.ok(json.keys.anthropic, 'the unreadable key was dropped');
    assert.equal(json.keys.anthropic.aadV, 1,
        'the carried blob lost the marker saying how it was sealed');
    assert.equal(json.keys.anthropic.hint, 'AB12');

    /* And it still reports as broken rather than absent, which is the
     * sentence that gets the user to the fix. */
    const described = keys.describe(ALICE, { provider: 'anthropic' });
    assert.equal(described.broken, true);
    assert.equal(described.byok, false);
    assert.match(described.error, /failed to decrypt/);
    /* The healthy slot beside it is unaffected. */
    assert.equal(keys.describe(ALICE, { provider: 'openai' }).byok, true);
});

/* --------------------------------------- the provider is bound in the AAD */

test('A KEY CANNOT BE MOVED BETWEEN PROVIDER SLOTS', async () => {
    /*
     * Without the provider in the AAD this decrypts perfectly, and the
     * Anthropic key is then sent to OpenAI as a Bearer token. That is the
     * "wrong-vendor credential is worse than none" failure: the key is REAL,
     * so the refusal arrives as a baffling 401 from a vendor the user never
     * gave a key to, rather than as "you have no OpenAI key".
     */
    const dir = scratch();
    const keys = store(dir);
    await keys.save(ALICE, A_KEY, { provider: 'anthropic' });

    const { file, json } = recordIn(dir);
    /* The same sealed bytes, filed under the other provider. */
    writeFileSync(file, JSON.stringify({
        ...json,
        keys: { ...json.keys, openai: { ...json.keys.anthropic } },
    }));

    assert.throws(() => keys.load(ALICE, { provider: 'openai' }), (error) => {
        assert.ok(error instanceof ByokError);
        assert.match(error.message, /failed to decrypt/);
        /* The message names the provider, so the user is not told their
         * Anthropic key is broken when it is fine. */
        assert.match(error.message, /openai/);
        return true;
    });

    /* And the real slot still works, so this is the AAD refusing a move and
     * not the record being broken. */
    assert.equal(keys.load(ALICE, { provider: 'anthropic' }), A_KEY);
});

test('one user\'s key still cannot be read as another\'s, per provider', async () => {
    const dir = scratch();
    const keys = store(dir);
    await keys.save(ALICE, O_KEY, { provider: 'openai' });

    const { json } = recordIn(dir);
    const { createHash } = await import('node:crypto');
    const bobFile = join(dir, `${createHash('sha256').update(BOB).digest('hex')}.json`);
    writeFileSync(bobFile, JSON.stringify({ ...json, owner: BOB }));

    assert.throws(() => keys.load(BOB, { provider: 'openai' }), /failed to decrypt/);
});

/* ------------------------------------------------------------ describeAll */

test('describeAll answers for EVERY provider, present or not', async () => {
    /*
     * Keyed off KEY_PROVIDERS rather than off what is in the record, so a
     * provider with no key is present-and-false rather than missing. A page
     * iterating this cannot silently omit a key form -- which would read as
     * "this provider is not supported".
     */
    const dir = scratch();
    const keys = store(dir);
    await keys.save(ALICE, A_KEY, { provider: 'anthropic' });

    const all = keys.describeAll(ALICE);
    assert.deepEqual(Object.keys(all).sort(), [...KEY_PROVIDERS].sort());
    assert.equal(all.anthropic.byok, true);
    assert.equal(all.anthropic.keyHint, 'AB12');
    assert.equal(all.openai.byok, false);
    assert.equal(all.openai.broken, false);

    /* Nothing in it is the key. */
    assert.ok(!JSON.stringify(all).includes(A_KEY));
    assert.ok(!JSON.stringify(all).includes('sk-ant'));

    /* An account with no keys at all still answers for both. */
    const none = keys.describeAll(BOB);
    assert.deepEqual(Object.keys(none).sort(), [...KEY_PROVIDERS].sort());
    assert.ok(KEY_PROVIDERS.every((name) => none[name].byok === false));
});

test('a broken slot is reported as broken for ITS provider only', async () => {
    const dir = scratch();
    const keys = store(dir);
    await keys.save(ALICE, A_KEY, { provider: 'anthropic' });
    await keys.save(ALICE, O_KEY, { provider: 'openai' });

    const { file, json } = recordIn(dir);
    const bytes = Buffer.from(json.keys.openai.ciphertext, 'base64');
    bytes[0] ^= 0xff;
    writeFileSync(file, JSON.stringify({
        ...json,
        keys: {
            ...json.keys,
            openai: { ...json.keys.openai, ciphertext: bytes.toString('base64') },
        },
    }));

    const all = keys.describeAll(ALICE);
    assert.equal(all.openai.broken, true, 'a tampered key read as healthy');
    /* The other provider is untouched -- "broken" must not be contagious, or
     * one bad slot reads as "all your keys are gone". */
    assert.equal(all.anthropic.byok, true);
    assert.equal(all.anthropic.broken, false);
});

/* ------------------------------------------------------- verify per provider */

test('the verifier is told WHICH provider it is checking', async () => {
    /*
     * One store, two vendors: the check has to go to the right one. A verifier
     * that always asked Anthropic would reject every OpenAI key with 401 and
     * the user would be told their perfectly good key was wrong.
     */
    const dir = scratch();
    const asked = [];
    const keys = createByokStore({
        dir,
        key: KEY,
        verify: async (apiKey, options) => {
            asked.push({ apiKey, provider: options?.provider });
            return { ok: true };
        },
    });

    await keys.save(ALICE, A_KEY, { provider: 'anthropic' });
    await keys.save(ALICE, O_KEY, { provider: 'openai' });

    assert.deepEqual(asked.map((call) => call.provider), ['anthropic', 'openai']);
    assert.deepEqual(asked.map((call) => call.apiKey), [A_KEY, O_KEY]);
});

test('a key the verifier rejects is never written, for either provider', async () => {
    const dir = scratch();
    const keys = createByokStore({
        dir, key: KEY, verify: async () => ({ ok: false, message: 'that key is no good' }),
    });

    for (const provider of KEY_PROVIDERS) {
        await assert.rejects(() => keys.save(ALICE, A_KEY, { provider }),
            /that key is no good/, provider);
    }
    assert.deepEqual(readdirSync(dir), [], 'a rejected key reached the disk');
});

test('a rejected key does not disturb one already stored', async () => {
    /*
     * The read-modify-write happens AFTER the verify, so a bad paste cannot
     * cost somebody the key they already had.
     */
    const dir = scratch();
    let allow = true;
    const keys = createByokStore({
        dir,
        key: KEY,
        verify: async () => (allow ? { ok: true } : { ok: false, message: 'nope' }),
    });

    await keys.save(ALICE, A_KEY, { provider: 'anthropic' });
    allow = false;
    await assert.rejects(() => keys.save(ALICE, 'sk-bad', { provider: 'openai' }), /nope/);

    assert.equal(keys.load(ALICE, { provider: 'anthropic' }), A_KEY,
        'a rejected save damaged the stored key');
    assert.equal(keys.load(ALICE, { provider: 'openai' }), null);
});
