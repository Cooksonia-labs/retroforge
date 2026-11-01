/*
 * The encrypted token store: that it round-trips, that it REFUSES, and that a
 * record cannot be moved between users.
 *
 * The round trip is the least interesting assertion here. A wrapper that
 * generates an IV, encrypts, and then never checks the auth tag on the way
 * back passes a round-trip test perfectly -- so most of this file is
 * mutations. Three bytes get flipped (ciphertext, tag, IV) and each must
 * produce a THROW, not a null and not a plausible-looking string.
 *
 * The cross-owner test is the one that would be easiest to leave out and the
 * one guarding the worst outcome: without the owner bound in as additional
 * authenticated data, anybody who can write to state/connections/ could file
 * user A's valid record under user B's hashed filename, and B's next task
 * would run against A's private repositories with A's token. The ciphertext is
 * entirely valid. Only the AAD notices.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
    copyFileSync, mkdtempSync, readFileSync, statSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    KEY_ENV, TokenStoreError, createTokenStore, parseTokenKey,
} from '../../server/github-tokens.js';

const KEY_HEX = 'a'.repeat(64);
const OWNER = 'github:1234';
/* Shaped like a real GitHub token so the "not on disk in the clear" assertion
 * is testing a realistic string, but obviously not one. */
const TOKEN = 'gho_fakepretendtokenvalue0123456';

const freshStore = () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'rf-tokens-')), 'connections');
    return { dir, store: createTokenStore({ dir, key: parseTokenKey(KEY_HEX) }) };
};

const recordPath = (dir, owner) => join(
    dir, `${createHash('sha256').update(owner).digest('hex')}.json`,
);

test('parseTokenKey: absent is "not configured", wrong is an error', () => {
    /* The distinction matters. A typo'd key rounded down to "unavailable"
     * sends the operator looking for a missing variable they already set. */
    assert.equal(parseTokenKey(undefined), null);
    assert.equal(parseTokenKey(''), null);
    assert.equal(parseTokenKey('   '), null);

    assert.throws(() => parseTokenKey('abc'), TokenStoreError);
    assert.throws(() => parseTokenKey('a'.repeat(63)), TokenStoreError);
    assert.throws(() => parseTokenKey('a'.repeat(65)), TokenStoreError);
    /* 64 characters but not hex. */
    assert.throws(() => parseTokenKey('z'.repeat(64)), TokenStoreError);

    const key = parseTokenKey(KEY_HEX);
    assert.ok(Buffer.isBuffer(key));
    assert.equal(key.length, 32);
});

test('parseTokenKey names the variable and how to generate one', () => {
    /* The error is the only documentation an operator sees at 2am. */
    assert.throws(() => parseTokenKey('abc'), (error) => {
        assert.match(error.message, new RegExp(KEY_ENV));
        assert.match(error.message, /randomBytes\(32\)/);
        return true;
    });
});

test('createTokenStore refuses a key that is not 32 bytes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rf-tokens-'));
    assert.throws(() => createTokenStore({ dir, key: Buffer.alloc(16) }), TokenStoreError);
    assert.throws(() => createTokenStore({ dir, key: KEY_HEX }), TokenStoreError);
    assert.throws(() => createTokenStore({ dir: '', key: parseTokenKey(KEY_HEX) }), TokenStoreError);
});

test('a token round-trips, with its metadata', () => {
    const { store } = freshStore();

    assert.equal(store.load(OWNER), null);
    assert.equal(store.connection(OWNER).connected, false);

    store.save(OWNER, TOKEN, { login: 'octocat', scope: 'repo', repo: 'octocat/hello' });

    const got = store.load(OWNER);
    assert.equal(got.token, TOKEN);
    assert.equal(got.login, 'octocat');
    assert.equal(got.scope, 'repo');
    assert.equal(got.repo, 'octocat/hello');
    assert.ok(got.connectedAt);
});

test('the record is a hashed filename, mode 0600, with no plaintext token', () => {
    const { dir, store } = freshStore();
    store.save(OWNER, TOKEN, { login: 'octocat' });

    const file = recordPath(dir, OWNER);
    /* The owner id must not be the filename: it carries a colon, and a
     * directory listing would otherwise enumerate every account using this
     * instance. */
    assert.ok(!file.includes('1234'));
    assert.ok(!file.includes(':'));

    assert.equal(statSync(file).mode & 0o777, 0o600);

    const onDisk = readFileSync(file, 'utf8');
    assert.ok(!onDisk.includes(TOKEN), 'the token must not be on disk in the clear');
});

test('connection() exposes everything except the token', () => {
    const { store } = freshStore();
    store.save(OWNER, TOKEN, { login: 'octocat', scope: 'repo' });

    const conn = store.connection(OWNER);
    assert.equal(conn.connected, true);
    assert.equal(conn.login, 'octocat');
    assert.equal(conn.scope, 'repo');
    /* Not merely absent from the type -- absent from the serialised value, so
     * a route that spreads this into a response cannot leak it. */
    assert.ok(!('token' in conn));
    assert.ok(!JSON.stringify(conn).includes(TOKEN));
});

test('each of the three mutations makes load() THROW, not return', () => {
    const { dir, store } = freshStore();
    store.save(OWNER, TOKEN);

    const file = recordPath(dir, OWNER);
    const record = JSON.parse(readFileSync(file, 'utf8'));
    const flip = (b64) => {
        const bytes = Buffer.from(b64, 'base64');
        bytes[0] ^= 0xff;
        return bytes.toString('base64');
    };

    for (const [what, mutated] of [
        ['ciphertext', { ...record, ciphertext: flip(record.ciphertext) }],
        ['auth tag', { ...record, tag: flip(record.tag) }],
        ['IV', { ...record, iv: flip(record.iv) }],
    ]) {
        writeFileSync(file, JSON.stringify(mutated));
        assert.throws(
            () => store.load(OWNER),
            TokenStoreError,
            `a flipped ${what} byte must not decrypt`,
        );
    }
});

test('an unreadable or wrong-version record throws rather than reading as absent', () => {
    const { dir, store } = freshStore();
    store.save(OWNER, TOKEN);
    const file = recordPath(dir, OWNER);
    const record = JSON.parse(readFileSync(file, 'utf8'));

    writeFileSync(file, JSON.stringify({ ...record, v: 99 }));
    assert.throws(() => store.load(OWNER), TokenStoreError);

    writeFileSync(file, 'not json at all');
    assert.throws(() => store.load(OWNER), TokenStoreError);

    /* "No connection" and "a connection that will not decrypt" must stay
     * distinguishable: collapsing them to null would send the user round the
     * connect flow and silently discard the tampering signal. */
    store.forget(OWNER);
    assert.equal(store.load(OWNER), null);
});

test('a valid record filed under another owner does not decrypt', () => {
    const { dir, store } = freshStore();
    const victim = 'github:9999';
    store.save(OWNER, TOKEN, { login: 'octocat' });

    copyFileSync(recordPath(dir, OWNER), recordPath(dir, victim));

    assert.throws(
        () => store.load(victim),
        TokenStoreError,
        'the owner is additional authenticated data; a moved record must fail',
    );
    /* And the move did not damage the original. */
    assert.equal(store.load(OWNER).token, TOKEN);
});

test('connection() reports a broken record instead of throwing into a page', () => {
    const { dir, store } = freshStore();
    store.save(OWNER, TOKEN);
    const file = recordPath(dir, OWNER);
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), v: 99 }));

    const conn = store.connection(OWNER);
    assert.equal(conn.connected, false);
    assert.equal(conn.broken, true);
    assert.ok(conn.error);
});

test('save refuses an empty token; forget reports what it did', () => {
    const { store } = freshStore();

    assert.throws(() => store.save(OWNER, ''), TokenStoreError);
    assert.throws(() => store.save(OWNER, null), TokenStoreError);
    assert.throws(() => store.save('', TOKEN), TokenStoreError);

    store.save(OWNER, TOKEN);
    assert.equal(store.forget(OWNER), true);
    assert.equal(store.forget(OWNER), false);
    assert.equal(store.load(OWNER), null);
});

test('two owners get independent records', () => {
    const { store } = freshStore();
    store.save('github:1', 'gho_one', { login: 'one' });
    store.save('github:2', 'gho_two', { login: 'two' });

    assert.equal(store.load('github:1').token, 'gho_one');
    assert.equal(store.load('github:2').token, 'gho_two');

    store.forget('github:1');
    assert.equal(store.load('github:1'), null);
    assert.equal(store.load('github:2').token, 'gho_two');
});
