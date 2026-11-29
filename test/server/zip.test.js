/*
 * zip.test.js -- the archive, judged by readers this repo did not write.
 *
 * THE ORACLE IS SOMEBODY ELSE'S PROGRAM. A zip writer verified by a zip
 * reader from the same head is two halves of one misunderstanding: get the
 * CRC convention or the central-directory offset consistently wrong and both
 * halves agree perfectly while every other tool refuses the file. So every
 * test below that matters shells out -- `unzip -t` for the archive's own
 * integrity, extraction plus a byte comparison for the contents.
 *
 * TWO READERS, NOT ONE, and the second was forced rather than chosen.
 * Info-ZIP 6.00 (2009, the macOS build) predates general-purpose flag bit 11,
 * so it cannot judge a UTF-8 filename and fails on one that is perfectly
 * encoded. `python3 -m zipfile` does implement it. One test uses Python for
 * that property alone; the rest use `unzip`. The full story is in that test.
 *
 * That makes these tests SKIP where the reader is absent, which is loud
 * rather than silent: the runner reports it and `make test-js` prints the
 * skipped count. The pure-arithmetic tests (refusals, determinism, the
 * trailer's counts) run everywhere.
 *
 * No express, so this runs on CI's no-install push.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { zipSync } from '../../server/zip.js';

const haveUnzip = spawnSync('unzip', ['-v'], { encoding: 'utf8' }).status === 0;
/* A second external reader, for the one property `unzip` 6.00 is too old to
 * check. smoke.sh stage 3 already requires python3, so this is not a new
 * dependency on the machine. */
const havePython = spawnSync('python3', ['--version'], { encoding: 'utf8' }).status === 0;

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-zip-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

/** Writes the archive, extracts it with the real unzip, returns the dir. */
function extract(archive) {
    const dir = scratch();
    const path = join(dir, 'a.zip');
    writeFileSync(path, archive);
    execFileSync('unzip', ['-qq', path, '-d', join(dir, 'out')], { encoding: 'utf8' });
    return { dir, path, out: join(dir, 'out') };
}

/* --------------------------------------------------- judged by unzip */

test('unzip -t accepts the archive', { skip: !haveUnzip }, () => {
    const dir = scratch();
    const path = join(dir, 'a.zip');
    writeFileSync(path, zipSync([
        { path: 'Makefile', bytes: 'all:\n\techo hi\n' },
        { path: 'source/main.c', bytes: 'int main(void){return 0;}\n' },
    ]));
    const out = execFileSync('unzip', ['-t', path], { encoding: 'utf8' });
    assert.match(out, /No errors detected/);
});

test('every byte survives the round trip, through a program we did not write',
    { skip: !haveUnzip }, () => {
        /*
         * The assertion the CRC and the deflate stream are actually for. A
         * wrong checksum is the failure `unzip -t` catches; a wrong length or
         * offset is the one this catches, because the file extracts to
         * something subtly short.
         */
        const files = [
            { path: 'Makefile', bytes: 'TARGET := game\ninclude rules\n' },
            { path: 'source/main.c', bytes: '#include "config.h"\nint main(void){return 0;}\n' },
            { path: 'source/config.h', bytes: `#define LIVES 3\n${'/* pad */\n'.repeat(400)}` },
            { path: 'meta.xml', bytes: '<app><name>A Game</name></app>\n' },
        ];
        const { out } = extract(zipSync(files));
        for (const file of files) {
            assert.equal(readFileSync(join(out, file.path), 'utf8'), file.bytes, file.path);
        }
    });

test('an empty file extracts as an empty file, not as a missing one',
    { skip: !haveUnzip }, () => {
        /* Zero bytes is the case a length-vs-offset bug hides in, and an
         * empty header file is an ordinary thing in a C tree. */
        const { out } = extract(zipSync([
            { path: 'source/empty.h', bytes: '' },
            { path: 'source/after.c', bytes: 'int x;\n' },
        ]));
        assert.equal(readFileSync(join(out, 'source/empty.h'), 'utf8'), '');
        assert.equal(readFileSync(join(out, 'source/after.c'), 'utf8'), 'int x;\n');
    });

test('a non-ASCII name survives, read by a tool that implements the UTF-8 flag',
    { skip: !havePython }, () => {
        /*
         * JUDGED BY PYTHON, NOT BY `unzip`, AND THE REASON IS A MEASUREMENT
         * RATHER THAN A PREFERENCE.
         *
         * This test first used `unzip` like its neighbours and failed:
         *
         *     error: cannot create .../source/caf+?.h
         *             Illegal byte sequence
         *
         * Info-ZIP 6.00 is dated 20 April 2009 and general-purpose flag bit
         * 11 -- "the name is UTF-8" -- postdates it, so that extractor reads
         * the name as CP437 and hands macOS a byte sequence it refuses. The
         * archive is correct; the 2009 reader is the limitation. Verified by
         * arithmetic as well as by Python: the flag really is 0x800 in the
         * header, asserted below.
         *
         * So the oracle for this one property is `python3 -m zipfile`, which
         * does implement it. Still a program this repo did not write, which
         * is the whole point of using an external judge -- it is just a
         * NEWER one, used only where the older one cannot answer.
         */
        const archive = zipSync([{ path: 'source/café.h', bytes: 'ok\n' }]);
        assert.equal(archive.readUInt16LE(6), 0x0800, 'the UTF-8 flag is set');

        const dir = scratch();
        const path = join(dir, 'a.zip');
        writeFileSync(path, archive);
        const out = execFileSync('python3', ['-c', `
import sys, zipfile
z = zipfile.ZipFile(sys.argv[1])
assert z.testzip() is None, 'python found a bad entry'
print(z.namelist()[0])
sys.stdout.write(z.read('source/caf\u00e9.h').decode())
`, path], { encoding: 'utf8' });
        assert.equal(out, 'source/café.h\nok\n');
    });

test('binary bytes are not mangled', { skip: !haveUnzip }, () => {
    /* An .obj asset in a stealth-3d tree is binary, and a writer that went
     * through a string anywhere would corrupt it. */
    const bytes = Buffer.from([0, 1, 2, 255, 254, 13, 10, 26, 0, 127]);
    const { out } = extract(zipSync([{ path: 'assets/x.obj', bytes }]));
    assert.deepEqual(readFileSync(join(out, 'assets/x.obj')), bytes);
});

test('a large, highly compressible file is deflated rather than stored',
    { skip: !haveUnzip }, () => {
        /* The method choice is per entry; this proves the deflate branch is
         * reached at all, and that unzip agrees with what it produced. */
        const bytes = 'a'.repeat(200_000);
        const archive = zipSync([{ path: 'big.c', bytes }]);
        assert.ok(archive.length < 20_000,
            `expected deflate, got ${archive.length} bytes for 200k`);
        const { out } = extract(archive);
        assert.equal(readFileSync(join(out, 'big.c'), 'utf8'), bytes);
    });

test('an incompressible file is STORED, so the archive never grows the data',
    { skip: !haveUnzip }, () => {
        /*
         * Deflate on random bytes is larger than the input. Storing instead
         * is what stops a "compressed" archive being bigger than the tree,
         * and it is a per-entry decision in the format for exactly this.
         */
        const bytes = Buffer.alloc(4096);
        for (let i = 0; i < bytes.length; i += 1) {
            /* Deterministic and incompressible enough: a counter through a
             * multiplier, not Math.random, so the test cannot flake. */
            bytes[i] = (i * 2654435761) & 0xff;
        }
        const archive = zipSync([{ path: 'noise.bin', bytes }]);
        const { out } = extract(archive);
        assert.deepEqual(readFileSync(join(out, 'noise.bin')), bytes);
        /* Stored: the entry's data is the input length, so the whole archive
         * is the data plus a little under 200 bytes of headers. */
        assert.ok(archive.length < bytes.length + 300,
            `expected store, got ${archive.length} for ${bytes.length}`);
    });

/* ------------------------------------------------ arithmetic, everywhere */

test('two archives of the same input are byte-identical', () => {
    /*
     * The timestamp is fixed at 1980-01-01 rather than read from the clock,
     * so a caller can checksum a download and a test can assert a literal
     * length. A real mtime would make this test unreproducible and would
     * leak when the server happened to read the directory.
     */
    const files = [{ path: 'a.c', bytes: 'int a;\n' }, { path: 'b.h', bytes: 'int b;\n' }];
    assert.deepEqual(zipSync(files), zipSync(files));
});

test('the entry count in the trailer matches what went in', () => {
    /* The end-of-central-directory record carries the count twice, and a
     * reader believes it over the file. Off by one and some extractors show
     * a short listing with no error at all. */
    const archive = zipSync([
        { path: 'a.c', bytes: 'x' }, { path: 'b.c', bytes: 'y' }, { path: 'c.c', bytes: 'z' },
    ]);
    const eocd = archive.length - 22;
    assert.equal(archive.readUInt32LE(eocd), 0x06054b50, 'the EOCD signature is last');
    assert.equal(archive.readUInt16LE(eocd + 8), 3);
    assert.equal(archive.readUInt16LE(eocd + 10), 3);
});

test('an empty archive is still a valid, readable archive', () => {
    const archive = zipSync([]);
    assert.equal(archive.length, 22, 'just the end record');
    assert.equal(archive.readUInt32LE(0), 0x06054b50);
    assert.equal(archive.readUInt16LE(8), 0);
});

test('a path that could escape the archive is refused', () => {
    /* A backstop rather than the guard -- the callers build their own paths
     * -- but one that throws beats a comment saying it cannot happen. */
    for (const bad of ['/etc/passwd', '../x.c', 'source/../../x.c', 'a\\b.c']) {
        assert.throws(() => zipSync([{ path: bad, bytes: 'x' }]), TypeError, bad);
    }
});

test('a duplicate name is refused rather than written twice', () => {
    /* Legal zip, useless archive: which file you get depends on the
     * extractor. The source pull relies on this to catch a collision between
     * a game's source/ and the shared engine. */
    assert.throws(
        () => zipSync([{ path: 'source/x.h', bytes: 'a' }, { path: 'source/x.h', bytes: 'b' }]),
        /appears twice/,
    );
});

test('a missing or empty path is refused', () => {
    for (const bad of [{}, { path: '' }, { path: null }, { path: 42 }]) {
        assert.throws(() => zipSync([bad]), TypeError, JSON.stringify(bad));
    }
    assert.throws(() => zipSync('not an array'), TypeError);
});

test('bytes may be a string or a Buffer, and absent means empty', () => {
    /* Callers read files as Buffers and build small text files as strings;
     * accepting both is what keeps the call sites from stringifying. */
    const fromString = zipSync([{ path: 'a.c', bytes: 'hi' }]);
    const fromBuffer = zipSync([{ path: 'a.c', bytes: Buffer.from('hi', 'utf8') }]);
    assert.deepEqual(fromString, fromBuffer);
    assert.deepEqual(zipSync([{ path: 'a.c' }]), zipSync([{ path: 'a.c', bytes: '' }]));
});
