/*
 * server/secret-file.js -- does the 0600 actually hold?
 *
 * This module exists for one claim, so the tests are about that claim and not
 * about whether a write works. Every assertion reads the MODE BACK OFF DISK
 * with statSync rather than trusting the argument that was passed in: the
 * failure this file guards against is an openSync whose mode was silently
 * ignored, which no amount of inspecting the call can detect.
 *
 * The load-bearing case is "a target that already exists" (see the `wx` test
 * below). A store rewrites a record every time it saves, so the second write
 * is the common one, not the exceptional one -- and it is the one where the
 * old implementation could have inherited a looser mode.
 *
 * No express, no dependency: this runs on bare Node, which is what CI runs.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    chmodSync,
    existsSync,
    mkdirSync,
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
    SECRET_DIR_MODE,
    SECRET_FILE_MODE,
    ensureSecretDir,
    writeSecretFile,
} from '../../server/secret-file.js';

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-secret-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

/** The permission bits, without the file-type bits statSync also carries. */
const modeOf = (path) => statSync(path).mode & 0o777;

test('the constants are owner-only, which is the whole point of the module', () => {
    assert.equal(SECRET_FILE_MODE, 0o600);
    assert.equal(SECRET_DIR_MODE, 0o700);
});

test('a written secret holds its bytes and is readable by nobody else', () => {
    const dir = scratch();
    const target = join(dir, 'token.json');

    writeSecretFile(target, '{"token":"rf_pat_example"}\n');

    assert.equal(readFileSync(target, 'utf8'), '{"token":"rf_pat_example"}\n');
    assert.equal(modeOf(target), 0o600);
});

test('nothing is left behind: the temp file is renamed, not copied', () => {
    const dir = scratch();
    writeSecretFile(join(dir, 'token.json'), 'one');

    assert.deepEqual(readdirSync(dir), ['token.json']);
});

/*
 * THE CASE THE MODE ARGUMENT USED TO BE IGNORED FOR.
 *
 * openSync(path, 'w', mode) applies the mode only on CREATE, so writing
 * through a temp file that already existed opened that inode and kept its
 * permissions. Here the TARGET is deliberately world-readable first: after
 * the write it must be 0600, because the inode that ends up under that name
 * is the fresh temp file's and not the old one.
 */
test('overwriting a world-readable file leaves it owner-only, not world-readable', () => {
    const dir = scratch();
    const target = join(dir, 'token.json');
    writeFileSync(target, 'old');
    chmodSync(target, 0o644);
    assert.equal(modeOf(target), 0o644, 'the fixture itself must start loose');

    writeSecretFile(target, 'new');

    assert.equal(readFileSync(target, 'utf8'), 'new');
    assert.equal(modeOf(target), 0o600);
});

test('a stale temp file cannot be written into -- the name carries randomness', () => {
    const dir = scratch();
    const target = join(dir, 'token.json');

    /*
     * The old name was `<target>.<pid>.tmp`, which a crashed process holding
     * the same pid could have left behind at any mode. Planting that exact
     * name must not affect this write at all, and the stale file must still
     * be sitting there afterwards -- proving the write went somewhere else.
     */
    const stale = `${target}.${process.pid}.tmp`;
    writeFileSync(stale, 'left over by something that died');
    chmodSync(stale, 0o666);

    writeSecretFile(target, 'fresh');

    assert.equal(modeOf(target), 0o600);
    assert.equal(readFileSync(target, 'utf8'), 'fresh');
    assert.equal(readFileSync(stale, 'utf8'), 'left over by something that died');
});

test('two writes in a row produce one file, not a pile of temp files', () => {
    const dir = scratch();
    const target = join(dir, 'token.json');

    writeSecretFile(target, 'one');
    writeSecretFile(target, 'two');
    writeSecretFile(target, 'three');

    assert.deepEqual(readdirSync(dir), ['token.json']);
    assert.equal(readFileSync(target, 'utf8'), 'three');
});

test('a write into a directory that does not exist throws rather than half-succeeding', () => {
    const dir = scratch();
    const target = join(dir, 'nope', 'token.json');

    assert.throws(() => writeSecretFile(target, 'x'), /ENOENT/);
    assert.equal(existsSync(join(dir, 'nope')), false);
});

test('a failed write leaves no temp file behind', (t) => {
    const dir = scratch();
    const locked = join(dir, 'locked');
    mkdirSync(locked);
    chmodSync(locked, 0o500);

    let threw = false;
    try {
        writeSecretFile(join(locked, 'token.json'), 'x');
    } catch {
        threw = true;
    }
    /* Restored inline rather than in an after hook: scratch()'s own hook
     * removes the tree, it was registered first, so it runs first -- and a
     * chmod afterwards would be a chmod on nothing. */
    chmodSync(locked, 0o700);

    if (!threw) {
        /*
         * root ignores the mode bits, so the write cannot be made to fail
         * here. Skipped rather than passed, for the reason game-json.test.js
         * gives for the same situation: a green tick would claim this machine
         * checked something it had no way to check.
         */
        t.skip('this user can write into a read-only directory (running as root?)');
        return;
    }
    assert.deepEqual(readdirSync(locked), []);
});

test('ensureSecretDir creates every level owner-only, and is idempotent', () => {
    const dir = scratch();
    const leaf = join(dir, 'state', 'tokens');

    ensureSecretDir(leaf);
    assert.equal(modeOf(leaf), 0o700);
    assert.equal(modeOf(join(dir, 'state')), 0o700,
        'the intermediate level is created by this call too and must not be loose');

    /* Called again on every save, so it must not throw on an existing dir. */
    ensureSecretDir(leaf);
    assert.equal(modeOf(leaf), 0o700);
});
