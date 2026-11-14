/*
 * The two zip readers must agree.
 *
 * public/zip.js and cli/zip.js are the same parser written twice, because
 * public/ is served to a browser and cli/ is published as a standalone npm
 * package -- neither may import the other. Two copies of a parser is the kind
 * of duplication that rots silently: one side gains a refusal, the other does
 * not, and the install that works on the web writes a short file from the
 * terminal.
 *
 * So this runs BOTH over one real archive and compares them directly, rather
 * than checking each against a table. The table is already in
 * test/cli/zip.test.js; what cannot be tested there is divergence.
 *
 * `DecompressionStream('deflate-raw')` exists in Node here, which is the only
 * reason the browser module can be exercised at all without a browser. That
 * is checked explicitly below -- if a future Node drops it this test would
 * otherwise quietly stop proving anything.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

import * as node from '../../cli/zip.js';
import * as web from '../../public/zip.js';

function fixture() {
    const text = readFileSync(
        fileURLToPath(new URL('../fixtures/zip/package-wii.zip.base64', import.meta.url)),
        'utf8',
    );
    const b64 = text.split('\n').filter((line) => line && !line.startsWith('#')).join('');
    return Buffer.from(b64, 'base64');
}

test('the browser module can actually run here, or this file proves nothing', () => {
    assert.equal(typeof DecompressionStream, 'function');
    assert.doesNotThrow(() => new DecompressionStream('deflate-raw'),
        'deflate-raw is the mode a zip entry needs -- plain deflate has a zlib wrapper');
});

test('both readers export the same surface', () => {
    assert.deepEqual(Object.keys(node).sort(), Object.keys(web).sort());
    assert.equal(node.METHOD_STORED, web.METHOD_STORED);
    assert.equal(node.METHOD_DEFLATE, web.METHOD_DEFLATE);
});

test('both list the same entries, field for field', () => {
    const buf = fixture();
    assert.deepEqual(web.readEntries(buf), node.readEntries(buf));

    /* And over a plain Uint8Array, which is what a fetch actually yields --
     * the Node side takes one too, so neither may be Buffer-only. */
    const plain = new Uint8Array(buf);
    assert.deepEqual(web.readEntries(plain), node.readEntries(plain));
});

test('both extract every file to the same bytes', async () => {
    const buf = fixture();
    const entries = node.readEntries(buf);
    const files = entries.filter((entry) => !entry.isDirectory);
    assert.ok(files.length >= 4, 'the fixture should carry several files');

    for (const entry of files) {
        const fromWeb = await web.readFile(buf, entry);
        const fromNode = node.readFile(buf, entry);
        assert.deepEqual([...fromWeb], [...fromNode], `${entry.path} differs between readers`);
        assert.equal(fromWeb.length, entry.size);
        /* A Uint8Array either way, so a caller can treat them alike. */
        assert.ok(fromWeb instanceof Uint8Array);
        assert.ok(fromNode instanceof Uint8Array);
    }
});

test('both agree on the uncompressed total', () => {
    const buf = fixture();
    assert.equal(web.totalSize(web.readEntries(buf)), node.totalSize(node.readEntries(buf)));
    assert.equal(web.totalSize(web.readEntries(buf)), 4058);

    /*
     * AND THE DIRECTORY FILTER IS ASSERTED DIRECTLY, in both, because
     * comparing two readers cannot see a change made to both. Removing the
     * filter from public/zip.js alone left every assertion in this file green
     * on the first draft: real directory entries carry size 0, so the two
     * totals stayed equal and stayed right. A malformed directory size is
     * receivable, and a space check that counted it would over-reserve.
     */
    const mixed = [
        { path: 'apps/', size: 4096, isDirectory: true },
        { path: 'apps/x/boot.dol', size: 100, isDirectory: false },
    ];
    assert.equal(web.totalSize(mixed), 100);
    assert.equal(node.totalSize(mixed), 100);
    assert.equal(web.totalSize([]), 0);
});

/*
 * THE REFUSALS ARE WHAT DIVERGE IN PRACTICE, so they are compared by MESSAGE
 * and not merely by "both threw". A reader that refuses for a different
 * reason, or with a message naming a different file, is a reader that will
 * send somebody to the wrong fix.
 */
test('both refuse the same malformed archives, with the same words', () => {
    const buf = fixture();

    const cases = {
        'not a zip': Buffer.from('this is not a zip archive at all'),
        'too small': Buffer.alloc(8),
        'empty': Buffer.alloc(0),
        'front truncated': buf.subarray(600),
        'tail truncated': buf.subarray(0, 400),
        'zip64': (() => {
            const b = Buffer.from(buf);
            b.writeUInt32LE(0xffffffff, b.length - 22 + 16);
            return b;
        })(),
        'encrypted': (() => {
            const b = Buffer.from(buf);
            const centralStart = b.readUInt32LE(b.length - 22 + 16);
            b.writeUInt16LE(b.readUInt16LE(centralStart + 8) | 0x01, centralStart + 8);
            return b;
        })(),
    };

    for (const [label, bytes] of Object.entries(cases)) {
        let nodeMessage = null;
        let webMessage = null;
        try {
            node.readEntries(bytes);
        } catch (error) {
            nodeMessage = `${error.constructor.name}: ${error.message}`;
        }
        try {
            web.readEntries(bytes);
        } catch (error) {
            webMessage = `${error.constructor.name}: ${error.message}`;
        }
        assert.ok(nodeMessage, `${label}: the Node reader accepted it`);
        assert.equal(webMessage, nodeMessage, `${label}: the two readers disagree`);
        assert.match(nodeMessage, /^ZipError: /, `${label}: not a ZipError`);
    }
});

test('both refuse the same bad entries, with the same words', async () => {
    const buf = fixture();
    const real = node.readEntries(buf).find((e) => e.path.endsWith('boot.dol'));
    const stored = node.readEntries(buf).find((e) => e.path.endsWith('icon.png'));

    const cases = {
        'declared size is a lie': { ...real, size: real.size + 1 },
        'stored size is a lie': { ...stored, size: 99 },
        'unknown method': { ...real, method: 12 },
        'offset past the end': { ...real, offset: buf.length - 4 },
        'offset at nonsense': { ...real, offset: 1 },
    };

    for (const [label, entry] of Object.entries(cases)) {
        let nodeMessage = null;
        let webMessage = null;
        try {
            node.readFile(buf, entry);
        } catch (error) {
            nodeMessage = `${error.constructor.name}: ${error.message}`;
        }
        try {
            await web.readFile(buf, entry);
        } catch (error) {
            webMessage = `${error.constructor.name}: ${error.message}`;
        }
        assert.ok(nodeMessage, `${label}: the Node reader accepted it`);
        assert.equal(webMessage, nodeMessage, `${label}: the two readers disagree`);
    }
});

/*
 * The ONE message that cannot match, stated rather than hidden. zlib and
 * DecompressionStream word a corrupt stream differently, so the prefix is
 * pinned and the platform's own text is allowed to follow. Pinning the prefix
 * still catches the thing that matters: which file, and that it is a ZipError
 * rather than a raw TypeError escaping to a caller.
 */
test('a corrupt deflate stream: same prefix, platform text after it', async () => {
    const buf = Buffer.from(fixture());
    const entry = node.readEntries(buf).find((e) => e.path.endsWith('pad.txt'));
    const nameLength = buf.readUInt16LE(entry.offset + 26);
    const extraLength = buf.readUInt16LE(entry.offset + 28);
    const start = entry.offset + 30 + nameLength + extraLength;
    buf.fill(0xff, start, start + 16);

    const prefix = '"apps/demo-game/pad.txt" could not be decompressed: ';

    /*
     * AND NOTHING MAY ESCAPE AS AN UNHANDLED REJECTION, which is not a
     * hypothetical: the first version of public/zip.js left one here. The read
     * side throws on a corrupt stream, so the un-awaited write promise
     * rejected with no handler attached -- in a browser that is a console
     * error the caller cannot catch, on every damaged archive. The test runner
     * noticed it only because it happened to fire before the file ended, which
     * is a race; asserting it directly is not.
     */
    const escaped = [];
    const onUnhandled = (reason) => escaped.push(reason);
    process.on('unhandledRejection', onUnhandled);

    let nodeError = null;
    try {
        node.readFile(buf, entry);
    } catch (error) {
        nodeError = error;
    }
    let webError = null;
    try {
        await web.readFile(buf, entry);
    } catch (error) {
        webError = error;
    }

    /* Two macrotask turns: an unhandledRejection is reported after the
     * microtask queue drains, so checking synchronously would always pass. */
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    process.off('unhandledRejection', onUnhandled);

    assert.ok(nodeError instanceof node.ZipError);
    assert.ok(webError instanceof web.ZipError);
    assert.ok(nodeError.message.startsWith(prefix), nodeError.message);
    assert.ok(webError.message.startsWith(prefix), webError.message);
    assert.deepEqual(escaped.map((e) => `${e}`), [],
        'a rejection escaped unhandled -- see the note above');
});

/*
 * TRICKY ARCHIVES BOTH READERS MUST GET RIGHT -- not merely agree on.
 *
 * Agreement alone is a weak oracle: two readers with the same bug agree
 * perfectly. The fixture is a well-behaved archive, so the subtleties that
 * test/cli/zip.test.js covers on the Node side -- a signature planted in the
 * data, zeroed local-header sizes -- are invisible here unless they are
 * constructed. Without this test a forward EOCD scan in public/zip.js, or a
 * browser reader trusting the local header, would pass every other assertion
 * in the file.
 *
 * So each case carries an EXPECTED answer, and both readers are held to it.
 */

/** A minimal archive. `files` is `[{path, body, method}]`. */
function buildZip(files, { comment = Buffer.alloc(0) } = {}) {
    const locals = [];
    const central = [];
    let offset = 0;

    for (const file of files) {
        const name = Buffer.from(file.path, 'utf8');
        const data = file.method === 8 ? deflateRawSync(file.body) : file.body;

        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(file.method, 8);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(file.body.length, 22);
        local.writeUInt16LE(name.length, 26);
        locals.push(local, name, data);

        const dir = Buffer.alloc(46);
        dir.writeUInt32LE(0x02014b50, 0);
        dir.writeUInt16LE(20, 6);
        dir.writeUInt16LE(file.method, 10);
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
    eocd.writeUInt16LE(comment.length, 20);

    return Buffer.concat([localBytes, centralBytes, eocd, comment]);
}

test('an EOCD signature in the DATA fools neither reader', async () => {
    /* `PK\005\006` stored verbatim inside a file, twice, with the 18 bytes
     * after the first one that a forward scan would read as a directory. */
    const sig = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
    const body = Buffer.concat([sig, Buffer.alloc(18, 0), sig]);
    const archive = buildZip([{ path: 'apps/x/trap.bin', body, method: 0 }]);

    for (const [label, reader] of [['node', node], ['web', web]]) {
        const entries = reader.readEntries(archive);
        assert.deepEqual(entries.map((e) => e.path), ['apps/x/trap.bin'],
            `${label} scanned forwards and found a planted signature`);
        assert.deepEqual([...await reader.readFile(archive, entries[0])], [...body], label);
    }
    assert.deepEqual(web.readEntries(archive), node.readEntries(archive));
});

test('an EOCD signature in the COMMENT fools neither reader', async () => {
    /* The archive comment is scanned over on the way back, so a signature in
     * it sits AFTER the real record -- the one case a backwards scan has to
     * get right by taking the last PLAUSIBLE record rather than the last
     * match. Kept short so the real record is still within MAX_COMMENT. */
    const sig = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
    const archive = buildZip(
        [{ path: 'apps/x/boot.dol', body: Buffer.from('BOOTBOOT'), method: 8 }],
        { comment: Buffer.concat([sig, Buffer.alloc(40, 0x20)]) },
    );

    /*
     * BOTH READERS USED TO GET THIS WRONG, IDENTICALLY, and that is why the
     * assertion is the correct answer and not merely agreement. A bare
     * backwards scan locks onto the planted signature and then reports
     *
     *     that archive is truncated -- its directory runs past the end
     *
     * about an archive that is not truncated, which sends the reader looking
     * for a bad download. Taking only a SELF-CONSISTENT record fixes it. Real
     * `zip` writes a comment length of 0 -- measured -- so no package here is
     * affected; the point is that agreement between two copies of a parser
     * proves nothing about either being right.
     */
    for (const [label, reader] of [['node', node], ['web', web]]) {
        assert.deepEqual(reader.readEntries(archive).map((e) => e.path),
            ['apps/x/boot.dol'],
            `${label} was fooled by a signature in the archive comment`);
    }
    assert.deepEqual(web.readEntries(archive), node.readEntries(archive));
    assert.deepEqual([...await web.readFile(archive, web.readEntries(archive)[0])],
        [...Buffer.from('BOOTBOOT')]);
});

test('zeroed local-header sizes change nothing, in either reader', async () => {
    const body = Buffer.alloc(5000, 0x43);
    const archive = buildZip([{ path: 'apps/x/big.bin', body, method: 8 }]);

    const before = node.readEntries(archive);
    /* What a bit-3 data descriptor leaves behind. */
    archive.writeUInt32LE(0, before[0].offset + 18);
    archive.writeUInt32LE(0, before[0].offset + 22);

    for (const [label, reader] of [['node', node], ['web', web]]) {
        const entries = reader.readEntries(archive);
        assert.equal(entries[0].size, 5000, `${label} trusted the local header`);
        const out = await reader.readFile(archive, entries[0]);
        assert.equal(out.length, 5000, `${label} extracted a short file`);
    }
    assert.deepEqual(web.readEntries(archive), node.readEntries(archive));
});

/*
 * THE DEADLOCK, AS A TEST RATHER THAN A COMMENT.
 *
 * DecompressionStream applies backpressure, so awaiting the write before
 * draining the readable never resolves above about 16 KB. The fixture's
 * largest entry is 4,000 bytes -- under the threshold -- so every other test
 * in this file would pass against the broken pumping order. This one uses an
 * entry big enough to hit it, and it is the reason public/zip.js reads first
 * and awaits the write afterwards.
 */
test('a file past the backpressure threshold still inflates', async () => {
    const { deflateRawSync } = await import('node:zlib');
    const body = Buffer.alloc(600_000, 0x42);
    const data = deflateRawSync(body);
    const name = Buffer.from('apps/x/boot.dol', 'utf8');

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(name.length, 26);

    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(8, 10);
    dir.writeUInt32LE(data.length, 20);
    dir.writeUInt32LE(body.length, 24);
    dir.writeUInt16LE(name.length, 28);
    dir.writeUInt32LE(0, 42);

    const locals = Buffer.concat([local, name, data]);
    const central = Buffer.concat([dir, name]);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(1, 8);
    eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(central.length, 12);
    eocd.writeUInt32LE(locals.length, 16);

    const archive = Buffer.concat([locals, central, eocd]);
    const [entry] = web.readEntries(archive);
    assert.equal(entry.size, 600_000);

    const out = await web.readFile(archive, entry);
    assert.equal(out.length, 600_000);
    assert.ok(out.every((byte) => byte === 0x42));
    assert.deepEqual([...out.subarray(0, 8)], [...node.readFile(archive, entry).subarray(0, 8)]);
});
