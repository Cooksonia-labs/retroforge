/*
 * server/pat.js -- minting, verifying and revoking a terminal's credential.
 *
 * Every assertion about what is at rest READS THE BYTES BACK OFF DISK rather
 * than inspecting the value `mint` returned. The claim this module makes is
 * "the token appears nowhere in the record", and a writer is exactly the
 * wrong thing to ask about whether it wrote something.
 *
 * No express here, and nothing lazy to import: this runs unskipped on bare
 * Node with no node_modules, which is what CI actually runs. The HTTP surface
 * over the top of it is tested in pat-routes.test.js, which does skip there --
 * so every fact that matters is pinned twice, once in each half.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    PAT_CODES,
    PAT_ID_CHARS,
    PAT_PREFIX,
    PAT_SCOPES,
    PatError,
    createPatStore,
    hasScope,
    looksLikePat,
    parseScopes,
} from '../../server/pat.js';

const ALICE = 'test:alice';
const BOB = 'test:bob';

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-pat-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return join(dir, 'tokens');
}

/** A store whose clock the test owns. */
function storeAt(dir, isoNow = '2026-11-08T09:00:00.000Z') {
    let when = new Date(isoNow);
    return {
        store: createPatStore({ dir, now: () => when }),
        travel: (seconds) => { when = new Date(when.getTime() + seconds * 1000); },
    };
}

const recordFiles = (dir) => readdirSync(dir).filter((n) => n.endsWith('.json'));
const readAll = (dir) => recordFiles(dir)
    .map((name) => readFileSync(join(dir, name), 'utf8'))
    .join('\n');

/* ------------------------------------------------------------------ scopes */

test('the scope list is the three Prompt 36 names, and it is frozen', () => {
    assert.deepEqual([...PAT_SCOPES], ['forge', 'build', 'publish']);
    assert.ok(Object.isFrozen(PAT_SCOPES));
});

test('an unknown scope is refused BY NAME, not dropped', () => {
    /* The realistic mistake is a misspelling, and a silently dropped scope
     * mints a token that looks granted and is not. */
    assert.throws(() => parseScopes(['forge', 'publsh']), (error) => {
        assert.ok(error instanceof PatError);
        assert.match(error.message, /"publsh"/);
        assert.match(error.message, /forge, build, publish/);
        return true;
    });
});

test('scopes must be an array, and an empty one is refused', () => {
    for (const bad of [undefined, null, 'forge', 7, {}]) {
        assert.throws(() => parseScopes(bad), /scopes must be an array/,
            JSON.stringify(bad));
    }
    assert.throws(() => parseScopes([]), /at least one scope/);
});

test('granted scopes come back in a canonical order, so two tokens compare equal', () => {
    assert.deepEqual(parseScopes(['publish', 'forge']), ['forge', 'publish']);
    assert.deepEqual(parseScopes(['forge', 'publish']), ['forge', 'publish']);
    /* A duplicate is a caller being sloppy, not a second grant. */
    assert.deepEqual(parseScopes(['build', 'build']), ['build']);
});

test('hasScope answers for a missing list rather than throwing on one', () => {
    assert.equal(hasScope(['forge'], 'forge'), true);
    assert.equal(hasScope(['forge'], 'publish'), false);
    assert.equal(hasScope(undefined, 'forge'), false);
    assert.equal(hasScope(null, 'forge'), false);
});

/* ------------------------------------------------------------------- shape */

test('a token is recognised by shape before anything touches the filesystem', () => {
    const { store } = storeAt(scratch());
    const { token } = store.mint(ALICE, { scopes: ['forge'] });

    assert.ok(looksLikePat(token));
    assert.ok(token.startsWith(PAT_PREFIX), token);

    for (const bad of [
        '',
        'rf_pat_',
        'rf_pat_short',
        `${PAT_PREFIX}${'a'.repeat(42)}`,
        `${PAT_PREFIX}${'a'.repeat(44)}`,
        `${PAT_PREFIX}${'a'.repeat(42)}+`,
        `ghp_${'a'.repeat(43)}`,
        token.slice(0, -1),
        `${token} `,
        null,
        undefined,
        42,
    ]) {
        assert.equal(looksLikePat(bad), false, JSON.stringify(bad));
    }
});

/*
 * THE LOAD-BEARING ASSERTION OF THIS FILE.
 *
 * Not "the record has no `token` key" -- a writer could store it under any
 * name, or inside a nested object, or base64'd. The whole file is searched
 * for the literal secret and for its own halves, because a partial leak is
 * still a leak.
 */
test('the token itself appears NOWHERE on disk -- only its hash does', () => {
    const dir = scratch();
    const { store } = storeAt(dir);
    const { token } = store.mint(ALICE, { scopes: ['forge', 'build'], label: 'laptop' });

    const onDisk = readAll(dir);
    const secret = token.slice(PAT_PREFIX.length);

    assert.ok(onDisk.length > 0, 'nothing was written at all');
    assert.equal(onDisk.includes(token), false, 'the whole token is on disk');
    assert.equal(onDisk.includes(secret), false, 'the secret half is on disk');
    assert.equal(
        onDisk.includes(Buffer.from(token).toString('base64')), false,
        'the token is on disk base64-encoded',
    );
    /* And the thing that IS there is the hash, so the test cannot be green
     * because nothing meaningful was written. */
    assert.ok(onDisk.includes(createHash('sha256').update(token).digest('hex')));
});

test('the record is named by the hash, so a listing names neither tokens nor owners', () => {
    const dir = scratch();
    const { store } = storeAt(dir);
    const { token } = store.mint(ALICE, { scopes: ['forge'] });

    const hash = createHash('sha256').update(token).digest('hex');
    assert.deepEqual(recordFiles(dir), [`${hash}.json`]);
    assert.equal(recordFiles(dir)[0].includes('alice'), false);
});

test('records are owner-only and so is their directory', () => {
    const dir = scratch();
    const { store } = storeAt(dir);
    store.mint(ALICE, { scopes: ['forge'] });

    assert.equal(statSync(dir).mode & 0o777, 0o700);
    assert.equal(statSync(join(dir, recordFiles(dir)[0])).mode & 0o777, 0o600);
});

/* ------------------------------------------------------------- mint/verify */

test('a minted token verifies as its owner with the scopes it was granted', () => {
    const { store } = storeAt(scratch());
    const { token, record } = store.mint(ALICE, {
        scopes: ['publish', 'forge'],
        label: 'laptop',
    });

    assert.deepEqual(store.verify(token), {
        ok: true,
        owner: ALICE,
        scopes: ['forge', 'publish'],
        id: record.id,
    });
    assert.equal(record.id.length, PAT_ID_CHARS);
    assert.equal(record.label, 'laptop');
    assert.equal(record.expiresAt, null);
    assert.equal(record.revokedAt, null);
    /* The record handed back to a caller must not carry the token either. */
    assert.equal(JSON.stringify(record).includes(token), false);
});

test('two mints produce two different tokens and two different records', () => {
    const dir = scratch();
    const { store } = storeAt(dir);
    const first = store.mint(ALICE, { scopes: ['forge'] });
    const second = store.mint(ALICE, { scopes: ['forge'] });

    assert.notEqual(first.token, second.token);
    assert.notEqual(first.record.id, second.record.id);
    assert.equal(recordFiles(dir).length, 2);
});

test('minting refuses an empty owner and a nonsense lifetime', () => {
    const { store } = storeAt(scratch());
    assert.throws(() => store.mint('', { scopes: ['forge'] }), /owner id is required/);
    assert.throws(() => store.mint(null, { scopes: ['forge'] }), /owner id is required/);
    for (const ttl of [0, -1, 1.5, 'an hour']) {
        assert.throws(
            () => store.mint(ALICE, { scopes: ['forge'], ttlS: ttl }),
            /lifetime must be a positive whole number/,
            JSON.stringify(ttl),
        );
    }
});

test('a malformed bearer value is malformed, not unknown -- they are different facts', () => {
    const { store } = storeAt(scratch());
    assert.deepEqual(store.verify('not-a-token'),
        { ok: false, code: PAT_CODES.MALFORMED });
    assert.deepEqual(store.verify(undefined),
        { ok: false, code: PAT_CODES.MALFORMED });
    /* Well-formed and never minted. */
    assert.deepEqual(store.verify(`${PAT_PREFIX}${'A'.repeat(43)}`),
        { ok: false, code: PAT_CODES.UNKNOWN });
});

test('verifying against a store whose directory does not exist answers, never throws', () => {
    const { store } = storeAt(scratch());
    assert.deepEqual(store.verify(`${PAT_PREFIX}${'B'.repeat(43)}`),
        { ok: false, code: PAT_CODES.UNKNOWN });
    assert.deepEqual(store.list(ALICE), []);
    assert.equal(store.revoke(`${PAT_PREFIX}${'B'.repeat(43)}`), null);
});

test('an expired token is expired, and it is the clock that decides', () => {
    const dir = scratch();
    const { store, travel } = storeAt(dir);
    const { token } = store.mint(ALICE, { scopes: ['forge'], ttlS: 3600 });

    assert.equal(store.verify(token).ok, true, 'it must work before it expires');
    travel(3599);
    assert.equal(store.verify(token).ok, true, 'one second short of expiry');
    travel(2);
    assert.deepEqual(store.verify(token), { ok: false, code: PAT_CODES.EXPIRED });
});

test('a tampered record is reported as unreadable, not rounded down to unknown', () => {
    const dir = scratch();
    const { store } = storeAt(dir);
    const { token } = store.mint(ALICE, { scopes: ['forge'] });

    writeFileSync(join(dir, recordFiles(dir)[0]), '{ not json');
    assert.deepEqual(store.verify(token), { ok: false, code: PAT_CODES.UNREADABLE });

    /* A record from a shape this code cannot read is the same class of fact. */
    writeFileSync(join(dir, recordFiles(dir)[0]), JSON.stringify({ v: 99, owner: ALICE }));
    assert.deepEqual(store.verify(token), { ok: false, code: PAT_CODES.UNREADABLE });
});

/* ------------------------------------------------------------------ revoke */

test('a revoked token fails as REVOKED, which is what `forge logout` earns you', () => {
    const dir = scratch();
    const { store } = storeAt(dir);
    const { token, record } = store.mint(ALICE, { scopes: ['forge'] });
    assert.equal(store.verify(token).ok, true);

    const tombstone = store.revoke(token);

    assert.equal(tombstone.id, record.id);
    assert.equal(typeof tombstone.revokedAt, 'string');
    assert.deepEqual(store.verify(token), { ok: false, code: PAT_CODES.REVOKED });
    /* A tombstone, so the error can say "revoked" rather than "unknown". The
     * file is still there and still contains no token. */
    assert.equal(recordFiles(dir).length, 1);
    assert.equal(readAll(dir).includes(token), false);
});

test('revoking twice says the same thing both times', () => {
    const { store } = storeAt(scratch());
    const { token } = store.mint(ALICE, { scopes: ['forge'] });

    const first = store.revoke(token);
    const second = store.revoke(token);
    assert.equal(second.revokedAt, first.revokedAt,
        'the second revoke must not re-stamp the time');
    assert.deepEqual(store.verify(token), { ok: false, code: PAT_CODES.REVOKED });
});

test('revoking one token leaves the owner others alone', () => {
    const { store } = storeAt(scratch());
    const keep = store.mint(ALICE, { scopes: ['forge'] });
    const drop = store.mint(ALICE, { scopes: ['forge'] });

    store.revoke(drop.token);

    assert.equal(store.verify(drop.token).ok, false);
    assert.equal(store.verify(keep.token).ok, true,
        'the other terminal must still work');
});

test('revoke-by-id is OWNER-SCOPED: an id from a listing is not a weapon', () => {
    const { store } = storeAt(scratch());
    const mine = store.mint(ALICE, { scopes: ['forge'] });
    const theirs = store.mint(BOB, { scopes: ['forge'] });

    /* Bob's id is visible to Bob and would be guessable from a leaked
     * listing; Alice must not be able to cancel his terminal with it. */
    assert.equal(store.revokeById(ALICE, theirs.record.id), null);
    assert.equal(store.verify(theirs.token).ok, true, "Bob's token still works");

    /* And the positive control, or the test would pass by refusing
     * everything. */
    assert.ok(store.revokeById(ALICE, mine.record.id));
    assert.deepEqual(store.verify(mine.token), { ok: false, code: PAT_CODES.REVOKED });
});

test('revoke-by-id refuses an id that is not one, without throwing', () => {
    const { store } = storeAt(scratch());
    store.mint(ALICE, { scopes: ['forge'] });

    for (const bad of ['', null, undefined, 'ffffffffffff', '../../etc/passwd']) {
        assert.equal(store.revokeById(ALICE, bad), null, JSON.stringify(bad));
    }
});

/* -------------------------------------------------------------------- list */

test('a listing shows only this owner, newest first, and never a token', () => {
    const dir = scratch();
    const { store, travel } = storeAt(dir);
    const older = store.mint(ALICE, { scopes: ['forge'], label: 'desktop' });
    travel(60);
    const newer = store.mint(ALICE, { scopes: ['build'], label: 'laptop' });
    const bobs = store.mint(BOB, { scopes: ['forge'] });

    const rows = store.list(ALICE);

    assert.deepEqual(rows.map((row) => row.id), [newer.record.id, older.record.id]);
    assert.deepEqual(rows.map((row) => row.label), ['laptop', 'desktop']);
    assert.equal(rows.some((row) => row.id === bobs.record.id), false);
    for (const row of rows) {
        assert.equal(Object.hasOwn(row, 'hash'), false,
            'a listing must not hand out the hash either');
        assert.equal(JSON.stringify(row).includes(older.token), false);
        assert.equal(JSON.stringify(row).includes(newer.token), false);
    }
});

test('a revoked token still appears in a listing, labelled as revoked', () => {
    const { store } = storeAt(scratch());
    const { token, record } = store.mint(ALICE, { scopes: ['forge'] });
    store.revoke(token);

    const [row] = store.list(ALICE);
    assert.equal(row.id, record.id);
    assert.equal(typeof row.revokedAt, 'string');
});

/* ----------------------------------------------------------------- pruning */

test('a tombstone is pruned once it ages out, and a live token never is', () => {
    const dir = scratch();
    const { store, travel } = storeAt(dir);
    const live = store.mint(ALICE, { scopes: ['forge'] });
    const dead = store.mint(ALICE, { scopes: ['forge'] });
    store.revoke(dead.token);

    assert.equal(store.prune(), 0, 'a fresh tombstone is still useful');
    assert.equal(recordFiles(dir).length, 2);

    travel(30 * 24 * 60 * 60 + 1);

    assert.equal(store.prune(), 1);
    assert.equal(recordFiles(dir).length, 1);
    assert.equal(store.verify(live.token).ok, true, 'the live token survived');
    /* Past the window, "revoked" and "unknown" are the same useful answer. */
    assert.deepEqual(store.verify(dead.token), { ok: false, code: PAT_CODES.UNKNOWN });
});

test('pruning leaves a record it cannot parse ALONE rather than deleting it', () => {
    const dir = scratch();
    const { store, travel } = storeAt(dir);
    const { token } = store.mint(ALICE, { scopes: ['forge'] });
    store.revoke(token);
    writeFileSync(join(dir, recordFiles(dir)[0]), 'not json at all');

    travel(30 * 24 * 60 * 60 + 1);

    assert.equal(store.prune(), 0);
    assert.equal(recordFiles(dir).length, 1,
        'a parse failure must not become data loss');
    assert.deepEqual(store.verify(token), { ok: false, code: PAT_CODES.UNREADABLE });
});

test('a mint prunes, so the directory is bounded without a timer', () => {
    const dir = scratch();
    const { store, travel } = storeAt(dir);
    const { token } = store.mint(ALICE, { scopes: ['forge'] });
    store.revoke(token);
    travel(30 * 24 * 60 * 60 + 1);

    store.mint(ALICE, { scopes: ['forge'] });

    assert.equal(recordFiles(dir).length, 1, 'the aged tombstone went with the mint');
});

test('a file that is not a record is ignored rather than read', () => {
    const dir = scratch();
    const { store } = storeAt(dir);
    const { token } = store.mint(ALICE, { scopes: ['forge'] });
    writeFileSync(join(dir, 'README'), 'somebody poked around in here\n');

    assert.equal(store.verify(token).ok, true);
    assert.equal(store.list(ALICE).length, 1);
    assert.equal(store.prune(), 0);
});
