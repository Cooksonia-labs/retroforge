/*
 * cli/zip.js -- reading a package archive with no dependency.
 *
 * The fixture is a REAL zip, produced by the real `zip` command and frozen as
 * base64 in test/fixtures/zip/ — see that file's header for why it is
 * committed rather than built at test time or taken from `dist/` (which is
 * gitignored, so a test leaning on it passes here and finds nothing on a
 * clean clone).
 *
 * It carries BOTH compression methods on purpose. An archive with only one
 * leaves half of readFile() unexercised, and "stored" is the branch that
 * looks too simple to get wrong.
 *
 * THE REFUSALS ARE THE INTERESTING PART, because every one of them is a way
 * to write a short file onto somebody's SD card and hand them a console that
 * does nothing with no explanation. So a truncated archive, a lying length
 * and an unreadable method are each refused by name, and the positive control
 * is the whole fixture extracting byte-for-byte.
 *
 * No network, no express, no dependency: unskipped on bare Node, which is
 * what CI runs.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

import {
    METHOD_DEFLATE,
    METHOD_STORED,
    ZipError,
    readEntries,
    readFile,
    totalSize,
} from '../../cli/zip.js';

/** The committed fixture, decoded. Comment lines are stripped. */
function fixture() {
    const text = readFileSync(
        fileURLToPath(new URL('../fixtures/zip/package-wii.zip.base64', import.meta.url)),
        'utf8',
    );
    const b64 = text.split('\n').filter((line) => line && !line.startsWith('#')).join('');
    return Buffer.from(b64, 'base64');
}

/* The fixture's contents, written out rather than derived from the reader --
 * a table the reader is checked against cannot be produced by the reader. */
const EXPECTED = [
    { path: 'apps/', size: 0, isDirectory: true },
    { path: 'apps/demo-game/', size: 0, isDirectory: true },
    { path: 'apps/demo-game/boot.dol', size: 9, isDirectory: false },
    { path: 'apps/demo-game/icon.png', size: 8, isDirectory: false },
    { path: 'apps/demo-game/pad.txt', size: 4000, isDirectory: false },
    { path: 'apps/demo-game/meta.xml', size: 41, isDirectory: false },
];

/* ------------------------------------------------------------- the fixture */

test('the fixture is a real archive of the shape package-sd.sh writes', () => {
    const buf = fixture();
    assert.equal(buf.length, 1087, 'the committed base64 decoded to the wrong length');
    /* `PK\003\004` — a local file header, so this is genuinely a zip. */
    assert.deepEqual([...buf.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
});

test('every entry is listed, in order, with its uncompressed size', () => {
    const entries = readEntries(fixture());
    assert.deepEqual(
        entries.map(({ path, size, isDirectory }) => ({ path, size, isDirectory })),
        EXPECTED,
    );
});

test('BOTH compression methods appear, or half of readFile is untested', () => {
    const methods = new Set(readEntries(fixture()).map((entry) => entry.method));
    assert.ok(methods.has(METHOD_STORED), 'no stored entry in the fixture');
    assert.ok(methods.has(METHOD_DEFLATE), 'no deflated entry in the fixture');
});

test('every file extracts byte-for-byte', () => {
    const buf = fixture();
    const byPath = Object.fromEntries(readEntries(buf).map((e) => [e.path, e]));

    assert.equal(readFile(buf, byPath['apps/demo-game/boot.dol']).toString(), 'DOLDOLDOL');
    assert.equal(
        readFile(buf, byPath['apps/demo-game/meta.xml']).toString(),
        '<app version="1"><name>Demo</name></app>\n',
    );
    /* The PNG signature, stored rather than deflated. */
    assert.deepEqual(
        [...readFile(buf, byPath['apps/demo-game/icon.png'])],
        [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    );
    /* 4000 identical bytes, which is the deflate path at a size where a
     * length bug would be obvious. */
    const pad = readFile(buf, byPath['apps/demo-game/pad.txt']);
    assert.equal(pad.length, 4000);
    assert.ok(pad.every((byte) => byte === 0x41), 'the padded file came back wrong');
});

/*
 * THE NUMBER A FREE-SPACE CHECK MUST USE.
 *
 * The PS1 package is 34,959 bytes compressed and 2,510,637 on disk — nearly
 * 72x — so sizing a card from the download would under-count by a factor of
 * seventy. totalSize counts the uncompressed bytes and skips directories.
 */
test('totalSize is the UNCOMPRESSED total, and excludes directories', () => {
    const entries = readEntries(fixture());
    assert.equal(totalSize(entries), 4058);
    assert.ok(totalSize(entries) > fixture().length,
        'the fixture should expand, or it proves nothing about the distinction');

    /*
     * THE DIRECTORY FILTER, ASSERTED DIRECTLY. Against the fixture it is
     * unobservable -- real directory entries have size 0, so removing the
     * filter changes the total by nothing, and a mutation that dropped it
     * survived this test's first version. A directory carrying a size is
     * malformed but perfectly possible to receive, and a free-space check
     * that trusted it would over-count.
     */
    assert.equal(totalSize([
        { path: 'apps/', size: 4096, isDirectory: true },
        { path: 'apps/x/boot.dol', size: 100, isDirectory: false },
    ]), 100);
    assert.equal(totalSize([]), 0);
});

/* ------------------------------------------------------------- the refusals */

test('something that is not a zip is refused, not misparsed', () => {
    assert.throws(() => readEntries(Buffer.from('this is not a zip archive at all')),
        (error) => {
            assert.ok(error instanceof ZipError);
            assert.match(error.message, /not a zip archive/);
            return true;
        });
});

test('an archive too small to hold a directory record is refused', () => {
    assert.throws(() => readEntries(Buffer.alloc(8)), /too small to be a zip/);
    assert.throws(() => readEntries(Buffer.alloc(0)), /too small to be a zip/);
});

test('a truncated archive is refused rather than yielding short files', () => {
    /*
     * The failure that matters: half a boot.dol on a card is a console that
     * does nothing, with no message anywhere explaining why. Cutting the
     * FRONT off keeps the directory intact so the entries still parse and the
     * offsets then point past the end — which is the realistic shape of a
     * partial download.
     */
    const buf = fixture();
    const headless = Buffer.concat([Buffer.alloc(0), buf.subarray(600)]);
    assert.throws(() => readEntries(headless), ZipError);

    /* And a tail truncation, which loses the directory itself. */
    assert.throws(() => readEntries(buf.subarray(0, 400)), ZipError);
});

test('an entry whose declared length is a lie is refused', () => {
    /*
     * Not reachable from `zip`, but entirely reachable from a corrupted
     * transfer — and this is the assertion that turns it into a sentence
     * instead of a short file. The entry is taken from the real archive and
     * only its `size` is changed, so everything else about it is genuine.
     */
    const buf = fixture();
    const real = readEntries(buf).find((e) => e.path.endsWith('boot.dol'));

    assert.throws(() => readFile(buf, { ...real, size: real.size + 1 }),
        /expanded to 9 bytes, not the 10/);

    const stored = readEntries(buf).find((e) => e.path.endsWith('icon.png'));
    assert.throws(() => readFile(buf, { ...stored, size: 99 }),
        /stored but its two lengths disagree/);
});

test('a compression method this does not read is named, not guessed at', () => {
    const buf = fixture();
    const real = readEntries(buf).find((e) => e.path.endsWith('boot.dol'));
    assert.throws(() => readFile(buf, { ...real, method: 12 }),
        /compression method 12/);
    assert.throws(() => readFile(buf, { ...real, method: 12 }),
        /stored and deflate only/);
});

test('an entry pointing outside the archive is refused', () => {
    const buf = fixture();
    const real = readEntries(buf).find((e) => e.path.endsWith('boot.dol'));
    assert.throws(() => readFile(buf, { ...real, offset: buf.length - 4 }),
        /is not where the archive says it is/);
    assert.throws(() => readFile(buf, { ...real, offset: 1 }),
        /is not where the archive says it is/);
});

test('data that is not deflate is reported as such', () => {
    /* A local header followed by garbage where the stream should be. */
    const buf = Buffer.from(fixture());
    const real = readEntries(buf).find((e) => e.path.endsWith('pad.txt'));
    const nameLength = buf.readUInt16LE(real.offset + 26);
    const extraLength = buf.readUInt16LE(real.offset + 28);
    const start = real.offset + 30 + nameLength + extraLength;
    buf.fill(0xff, start, start + 16);

    assert.throws(() => readFile(buf, real), /could not be decompressed/);
});

/*
 * ZIP64 IS REFUSED BY NAME, WHICH IS A DECISION AND NOT A GAP.
 *
 * A package here is at most a few megabytes and ZIP64 begins at 4 GB, so the
 * branch could never run — and an untested branch that parses offsets is
 * worse than a sentence saying no. The marker is forged into a real archive's
 * directory record so the refusal is reached the way it would be in life.
 */
test('a ZIP64 archive is refused by name rather than misread', () => {
    const buf = Buffer.from(fixture());
    const eocd = buf.length - 22;
    assert.equal(buf.readUInt32LE(eocd), 0x06054b50, 'the EOCD is not where expected');
    buf.writeUInt32LE(0xffffffff, eocd + 16);

    assert.throws(() => readEntries(buf), (error) => {
        assert.match(error.message, /ZIP64/);
        assert.match(error.message, /something else produced this file/);
        return true;
    });
});

/*
 * THE END-OF-DIRECTORY RECORD IS FOUND BY SCANNING BACKWARDS, and this is the
 * test that says why.
 *
 * `PK\005\006` is four ordinary bytes. They can occur inside stored file
 * data, inside a comment, or inside a deflate stream — and a reader that
 * scanned FORWARDS would stop at the first one and parse an offset table out
 * of somebody's game. Against the fixture a forward scan happens to work, so
 * a mutation that reversed the direction survived this file's first version.
 * Here the signature is planted in a stored entry's own contents.
 */
test('an EOCD signature inside the data does not fool the scan', () => {
    const eocdSig = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
    const body = Buffer.concat([eocdSig, Buffer.alloc(18, 0), eocdSig]);
    const name = Buffer.from('apps/x/trap.bin', 'utf8');

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(METHOD_STORED, 8);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(name.length, 26);

    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(METHOD_STORED, 10);
    dir.writeUInt32LE(body.length, 20);
    dir.writeUInt32LE(body.length, 24);
    dir.writeUInt16LE(name.length, 28);
    dir.writeUInt32LE(0, 42);

    const localBytes = Buffer.concat([local, name, body]);
    const centralBytes = Buffer.concat([dir, name]);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(1, 8);
    eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(centralBytes.length, 12);
    eocd.writeUInt32LE(localBytes.length, 16);

    const archive = Buffer.concat([localBytes, centralBytes, eocd]);

    /* The real record is the LAST one; a forward scan finds the planted
     * bytes at offset 30 + name.length and reads nonsense. */
    const entries = readEntries(archive);
    assert.deepEqual(entries.map((e) => e.path), ['apps/x/trap.bin']);
    assert.deepEqual([...readFile(archive, entries[0])], [...body]);
});

test('an encrypted entry is refused', () => {
    const buf = Buffer.from(fixture());
    /* Find the first central-directory record and set general-purpose bit 0. */
    const eocd = buf.length - 22;
    const centralStart = buf.readUInt32LE(eocd + 16);
    buf.writeUInt16LE(buf.readUInt16LE(centralStart + 8) | 0x01, centralStart + 8);

    assert.throws(() => readEntries(buf), /encrypted/);
});

/*
 * THE CENTRAL DIRECTORY IS AUTHORITATIVE, AND THIS IS THE SUBTLE ONE.
 *
 * When general-purpose bit 3 is set, `zip` writes the local header's sizes as
 * ZERO and puts the real values in a descriptor after the data. A reader that
 * trusted the local header would then see size 0 for every entry and
 * extract nothing — silently, and with a perfectly valid-looking archive.
 * Zeroing the local header's size fields must change nothing.
 */
test('the local header sizes are ignored -- the directory decides', () => {
    const buf = Buffer.from(fixture());
    const entries = readEntries(buf);

    for (const entry of entries.filter((e) => !e.isDirectory)) {
        buf.writeUInt32LE(0, entry.offset + 18); /* compressed size */
        buf.writeUInt32LE(0, entry.offset + 22); /* uncompressed size */
    }

    /* Re-read from the mutated buffer: the directory is untouched, so both
     * the listing and every extraction must be unchanged. */
    const after = readEntries(buf);
    assert.deepEqual(
        after.map(({ path, size }) => ({ path, size })),
        entries.map(({ path, size }) => ({ path, size })),
    );
    assert.equal(readFile(buf, after.find((e) => e.path.endsWith('boot.dol'))).toString(),
        'DOLDOLDOL');
});

/* --------------------------------------------------------- a built archive */

/*
 * One archive assembled here, so the reader is not only ever shown output
 * from a single version of one tool. Deliberately minimal — a stored entry
 * and a deflated one — and written with node:zlib, which is the same builtin
 * the reader uses in the other direction.
 */
test('an archive assembled by hand reads back the same way', () => {
    const files = [
        { path: 'apps/x/boot.dol', body: Buffer.from('BOOT'), deflate: false },
        { path: 'apps/x/big.txt', body: Buffer.alloc(2048, 0x5a), deflate: true },
    ];

    const locals = [];
    const central = [];
    let offset = 0;

    for (const file of files) {
        const name = Buffer.from(file.path, 'utf8');
        const data = file.deflate ? deflateRawSync(file.body) : file.body;
        const method = file.deflate ? METHOD_DEFLATE : METHOD_STORED;

        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(method, 8);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(file.body.length, 22);
        local.writeUInt16LE(name.length, 26);
        locals.push(local, name, data);

        const dir = Buffer.alloc(46);
        dir.writeUInt32LE(0x02014b50, 0);
        dir.writeUInt16LE(20, 6);
        dir.writeUInt16LE(method, 10);
        dir.writeUInt32LE(data.length, 20);
        dir.writeUInt32LE(file.body.length, 24);
        dir.writeUInt16LE(name.length, 28);
        dir.writeUInt32LE(offset, 42);
        central.push(dir, name);

        offset += local.length + name.length + data.length;
    }

    const localBytes = Buffer.concat(locals);
    const centralBytes = Buffer.concat(central);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(files.length, 8);
    eocd.writeUInt16LE(files.length, 10);
    eocd.writeUInt32LE(centralBytes.length, 12);
    eocd.writeUInt32LE(localBytes.length, 16);

    const archive = Buffer.concat([localBytes, centralBytes, eocd]);
    const entries = readEntries(archive);

    assert.deepEqual(entries.map((e) => e.path), ['apps/x/boot.dol', 'apps/x/big.txt']);
    assert.equal(totalSize(entries), 4 + 2048);
    assert.equal(readFile(archive, entries[0]).toString(), 'BOOT');
    assert.equal(readFile(archive, entries[1]).length, 2048);
});
