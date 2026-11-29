/*
 * byok.test.js -- the store, with no express and no network.
 *
 * Everything here runs on CI's no-install push: server/byok.js imports node
 * builtins and server/secret-file.js, and the one outbound request goes
 * through an injected `verify`. The route tests, which do need express, are
 * in byok-routes.test.js beside this.
 *
 * The assertions worth reading first are the ones about what must NOT
 * happen: a rejected key must leave nothing on disk, a record must not
 * decrypt under another owner's name, and a truncated authentication tag
 * must be refused rather than verified leniently.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

import {
    ByokError, KEY_ENV, VERIFY_MODEL,
    createByokStore, hintFor, parseTokenKey, verifyAnthropicKey,
} from '../../server/byok.js';

const ALICE = 'github:583231';
const BOB = 'github:999999';
const A_KEY = 'sk-ant-api03-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaAB12';

const KEY = randomBytes(32);
const ok = async () => ({ ok: true });

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-byok-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return join(dir, 'keys');
}

const store = (overrides = {}) => createByokStore({
    dir: scratch(), key: KEY, verify: ok, now: () => new Date('2026-11-13T18:00:00Z'),
    ...overrides,
});

/* ------------------------------------------------------------ the key env */

test('an unset RETROFORGE_TOKEN_KEY is null, not an error', () => {
    /* Not configured is a normal state: the gallery serves, forging works on
     * the house key, and storing one is simply unavailable. */
    for (const raw of [undefined, null, '', '   ']) {
        assert.equal(parseTokenKey(raw), null);
    }
});

test('a MALFORMED key throws rather than reading as unset', () => {
    /* A typo must not round down to "not configured", or the operator goes
     * looking for a variable they already set. */
    for (const raw of ['abc', 'z'.repeat(64), '0'.repeat(63), '0'.repeat(65)]) {
        assert.throws(() => parseTokenKey(raw), ByokError, raw.slice(0, 8));
    }
    assert.throws(() => parseTokenKey('abc'), new RegExp(KEY_ENV));
});

test('a well-formed key is 32 bytes', () => {
    const key = parseTokenKey('ab'.repeat(32));
    assert.ok(Buffer.isBuffer(key));
    assert.equal(key.length, 32);
});

/* ---------------------------------------------------------------- the hint */

test('the hint is the LAST four characters, never the prefix', () => {
    /*
     * `sk-ant-api03-` is the same for everybody, so a prefix would add length
     * without adding information -- and a longer-looking hint invites
     * treating it as sensitive.
     */
    assert.equal(hintFor(A_KEY), 'AB12');
    assert.equal(hintFor(A_KEY).length, 4);
    assert.equal(A_KEY.startsWith(hintFor(A_KEY)), false);
    assert.equal(hintFor('ab'), null);
    assert.equal(hintFor(null), null);
});

/* ------------------------------------------------------------- verify first */

test('a key Anthropic rejects is never written to disk', async () => {
    /*
     * The ordering is the whole mechanism. A store-then-check would leave a
     * rejected key for the next forge to pick up, and that run would be
     * recorded as `byok` while the agent had no working credential at all.
     */
    const dir = scratch();
    const keys = createByokStore({
        dir,
        key: KEY,
        verify: async () => ({ ok: false, status: 401, message: 'Anthropic rejected that key.' }),
    });

    await assert.rejects(() => keys.save(ALICE, A_KEY), ByokError);
    assert.deepEqual(keys.describe(ALICE), { byok: false, broken: false });
    assert.throws(() => readdirSync(dir), /ENOENT/,
        'the directory should not even have been created');
});

test('the verifier is handed the key, once', async () => {
    const seen = [];
    const keys = store({ verify: async (value) => { seen.push(value); return { ok: true }; } });
    await keys.save(ALICE, `  ${A_KEY}  `);
    assert.deepEqual(seen, [A_KEY], 'trimmed, and checked exactly once');
});

/* ----------------------------------------------------------- round tripping */

test('a stored key comes back, and the record on disk does not contain it', async () => {
    const dir = scratch();
    const keys = createByokStore({ dir, key: KEY, verify: ok });
    await keys.save(ALICE, A_KEY);

    assert.equal(keys.load(ALICE), A_KEY);

    const [file] = readdirSync(dir);
    const raw = readFileSync(join(dir, file), 'utf8');
    assert.equal(raw.includes(A_KEY), false, 'the key is in the file in the clear');
    assert.equal(raw.includes('sk-ant'), false, 'even the prefix is encrypted');
    /* The metadata that is deliberately NOT encrypted, so describe() can
     * answer without decrypting anything. */
    assert.match(raw, /"hint": "AB12"/);
    assert.match(raw, /"addedAt"/);
});

test('the record is written 0600, in a 0700 directory', async () => {
    const dir = scratch();
    const keys = createByokStore({ dir, key: KEY, verify: ok });
    await keys.save(ALICE, A_KEY);

    const [file] = readdirSync(dir);
    assert.equal(statSync(join(dir, file)).mode & 0o777, 0o600);
    assert.equal(statSync(dir).mode & 0o777, 0o700);
});

test('the filename is a hash, so a listing names nobody', async () => {
    const dir = scratch();
    const keys = createByokStore({ dir, key: KEY, verify: ok });
    await keys.save(ALICE, A_KEY);

    const [file] = readdirSync(dir);
    assert.match(file, /^[0-9a-f]{64}\.json$/);
    assert.equal(file.includes('583231'), false);
});

test('describe never returns the key', async () => {
    const keys = store();
    await keys.save(ALICE, A_KEY);
    const described = keys.describe(ALICE);

    assert.deepEqual(described, {
        byok: true, broken: false, keyHint: 'AB12', addedAt: '2026-11-13T18:00:00.000Z',
    });
    assert.equal(JSON.stringify(described).includes('sk-ant'), false);
});

test('an account with no key describes as having none', () => {
    assert.deepEqual(store().describe(BOB), { byok: false, broken: false });
    assert.equal(store().load(BOB), null);
});

test('PUT is idempotent: storing twice leaves one key, the second one', async () => {
    const dir = scratch();
    const keys = createByokStore({ dir, key: KEY, verify: ok });
    await keys.save(ALICE, A_KEY);
    await keys.save(ALICE, 'sk-ant-api03-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbZZ99');

    assert.equal(readdirSync(dir).length, 1, 'rotating must not leave two');
    assert.equal(keys.describe(ALICE).keyHint, 'ZZ99');
});

test('forget removes it, and says whether there was one', async () => {
    const keys = store();
    assert.equal(keys.forget(ALICE), false, 'nothing to remove yet');
    await keys.save(ALICE, A_KEY);
    assert.equal(keys.forget(ALICE), true);
    assert.equal(keys.load(ALICE), null);
    assert.equal(keys.forget(ALICE), false);
});

/* ------------------------------------------------------------ the AAD, etc */

test("one user's record cannot be read as another user's", async () => {
    /*
     * The owner is bound in as AAD. Without it, anybody who could write to
     * state/keys/ could copy Alice's file over Bob's filename and Bob's next
     * forge would run -- and bill -- on Alice's key.
     */
    const dir = scratch();
    const keys = createByokStore({ dir, key: KEY, verify: ok });
    await keys.save(ALICE, A_KEY);

    const [aliceFile] = readdirSync(dir);
    const record = JSON.parse(readFileSync(join(dir, aliceFile), 'utf8'));
    /* File it under Bob's name, leaving the ciphertext untouched. */
    const bobKeys = createByokStore({ dir, key: KEY, verify: ok });
    await bobKeys.save(BOB, 'sk-ant-api03-cccccccccccccccccccccccccccccccccccccc0000');
    const bobFile = readdirSync(dir).find((name) => name !== aliceFile);
    writeFileSync(join(dir, bobFile), JSON.stringify({ ...record, owner: BOB }));

    /* Alice's sealed bytes, filed under Bob. The owner is the AAD, so this
     * cannot open -- which is the point of binding it in. */
    assert.throws(() => bobKeys.load(BOB), /failed to decrypt/);
});

test('a TRUNCATED authentication tag is refused, not verified leniently', async () => {
    /*
     * Node accepts a 4-, 8- or 12-to-16-byte GCM tag and verifies whatever
     * length it is given, so a short tag passes a check exponentially weaker
     * than it looks -- four bytes is a one-in-four-billion forgery, which a
     * loop reaches. Found by semgrep's gcm-no-tag-length while this file was
     * being written; server/github-tokens.js had the same gap.
     */
    const dir = scratch();
    const keys = createByokStore({ dir, key: KEY, verify: ok });
    await keys.save(ALICE, A_KEY);

    const [file] = readdirSync(dir);
    const record = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    /*
     * Tampered inside `keys.anthropic`, which is where a v2 record keeps it.
     * Prompt 44 moved the sealed fields down one level, and the first version
     * of that change left this test mutating a top-level `tag` nothing reads
     * any more -- so it PASSED while verifying nothing at all.
     */
    const slot = record.keys.anthropic;
    const short = Buffer.from(slot.tag, 'base64').subarray(0, 4);
    writeFileSync(join(dir, file), JSON.stringify({
        ...record,
        keys: { ...record.keys, anthropic: { ...slot, tag: short.toString('base64') } },
    }));

    assert.throws(() => keys.load(ALICE), /4 bytes, not 16/);
});

test('a tampered ciphertext throws rather than reading as "no key"', async () => {
    /*
     * The distinction github-tokens.js insists on. Returning null here would
     * silently put the run back on the HOUSE key -- billing the operator for
     * a run the user was meant to pay for, and reporting nothing.
     */
    const dir = scratch();
    const keys = createByokStore({ dir, key: KEY, verify: ok });
    await keys.save(ALICE, A_KEY);

    const [file] = readdirSync(dir);
    const record = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    const slot = record.keys.anthropic;
    const bytes = Buffer.from(slot.ciphertext, 'base64');
    bytes[0] ^= 0xff;
    writeFileSync(join(dir, file), JSON.stringify({
        ...record,
        keys: {
            ...record.keys,
            anthropic: { ...slot, ciphertext: bytes.toString('base64') },
        },
    }));

    assert.throws(() => keys.load(ALICE), /failed to decrypt/);
    assert.equal(keys.describe(ALICE).broken, true, 'and it is reported as broken, not absent');
});

test('a record from a future version is refused rather than misparsed', async () => {
    const dir = scratch();
    const keys = createByokStore({ dir, key: KEY, verify: ok });
    await keys.save(ALICE, A_KEY);
    const [file] = readdirSync(dir);
    const record = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    /* v3, because Prompt 44 made v2 the current version. A test asserting
     * that the version it happens to be on is "the future" stops testing
     * anything the moment the version moves. */
    writeFileSync(join(dir, file), JSON.stringify({ ...record, v: 3 }));

    assert.throws(() => keys.load(ALICE), /version 3, not 1 or 2/);
});

test('the store refuses to be built without a real key', () => {
    assert.throws(() => createByokStore({ dir: scratch(), key: 'not a buffer' }), ByokError);
    assert.throws(() => createByokStore({ dir: scratch(), key: randomBytes(16) }), ByokError);
    assert.throws(() => createByokStore({ dir: '', key: KEY }), ByokError);
});

test('an empty key is refused before anything is verified', async () => {
    let called = false;
    const keys = store({ verify: async () => { called = true; return { ok: true }; } });
    for (const bad of ['', '   ', null, undefined, 42]) {
        await assert.rejects(() => keys.save(ALICE, bad), ByokError);
    }
    assert.equal(called, false);
});

/* ------------------------------------------------------- the verifier itself */

test('the verifier sends an Anthropic request with the repo\'s cheapest model', async () => {
    let request = null;
    await verifyAnthropicKey(A_KEY, {
        fetchImpl: async (url, init) => {
            request = { url, init };
            return { ok: true, status: 200 };
        },
    });

    assert.equal(request.url, 'https://api.anthropic.com/v1/messages');
    assert.equal(request.init.method, 'POST');
    assert.equal(request.init.headers['x-api-key'], A_KEY);
    assert.equal(request.init.headers['anthropic-version'], '2023-06-01');
    const body = JSON.parse(request.init.body);
    assert.equal(body.model, VERIFY_MODEL);
    assert.equal(body.max_tokens, 1, 'checking a key must not cost the user a real call');
});

test('401 and 403 mean the key; everything else means Anthropic', async () => {
    /*
     * The distinction matters because the remedies are opposite. Telling
     * somebody to replace a working credential because Anthropic returned a
     * 429 is a worse failure than making them try again.
     */
    const answer = async (status) => verifyAnthropicKey(A_KEY, {
        fetchImpl: async () => ({ ok: false, status }),
    });

    for (const status of [401, 403]) {
        const verdict = await answer(status);
        assert.equal(verdict.ok, false);
        assert.match(verdict.message, /rejected that key/);
    }
    for (const status of [429, 500, 503]) {
        const verdict = await answer(status);
        assert.equal(verdict.ok, false);
        assert.match(verdict.message, /their end rather than with the key/);
    }
});

test('a 400 blames THIS server, because that is what a 400 means', async () => {
    /*
     * The first version of this asserted the opposite -- that a 400 meant a
     * key from another provider -- and a live probe disproved it. Measured
     * against the real API: sk-proj-..., not-a-key-at-all and a wrong
     * sk-ant-... key ALL answer 401. A 400 is the request body being refused,
     * which here means this file's pinned model, so the message must not send
     * somebody to rotate a working credential.
     */
    const verdict = await verifyAnthropicKey('sk-proj-something', {
        fetchImpl: async () => ({ ok: false, status: 400 }),
    });
    assert.equal(verdict.ok, false);
    assert.match(verdict.message, /problem here rather than with the key/);
    assert.match(verdict.message, new RegExp(VERIFY_MODEL));
    assert.equal(/different provider/.test(verdict.message), false);
});

test('a wrong-VENDOR key is a 401 in practice, and gets the key sentence', async () => {
    /* Where the wrong-vendor case actually lands, so the pair documents the
     * real behaviour rather than the expected one. */
    const verdict = await verifyAnthropicKey('sk-proj-something', {
        fetchImpl: async () => ({ ok: false, status: 401 }),
    });
    assert.match(verdict.message, /rejected that key/);
});

test('an unreachable Anthropic is reported as such, and stores nothing', async () => {
    const verdict = await verifyAnthropicKey(A_KEY, {
        fetchImpl: async () => { throw new Error('getaddrinfo ENOTFOUND'); },
    });
    assert.equal(verdict.ok, false);
    assert.equal(verdict.status, 0);
    assert.match(verdict.message, /Nothing was stored/);
});

test('a 200 is the only thing that counts as working', async () => {
    const verdict = await verifyAnthropicKey(A_KEY, {
        fetchImpl: async () => ({ ok: true, status: 200 }),
    });
    assert.deepEqual(verdict, { ok: true });
});
