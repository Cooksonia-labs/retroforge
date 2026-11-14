/*
 * cli/install.js -- `forge install`, which asks before it writes.
 *
 * The confirmation is the part that must not be wrong, so it gets the most
 * attention here: a non-TTY must REFUSE, a bare Return must not mean yes, and
 * the lines shown must name the volume. Everything else on this path can be
 * retried; a write to the wrong disk cannot.
 *
 * `installPlan` is pure -- entries plus an `exists` predicate in, a plan out --
 * which is what lets a conflict, a refused name and a full card all be tested
 * with no card attached. test/cli/install-fat32.test.js does the real thing
 * against a mounted FAT32 image.
 *
 * No network, no dependency: unskipped on bare Node.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
    askToProceed,
    cardPath,
    confirmationLines,
    humanBytes,
    installPlan,
    writePlan,
} from '../../cli/install.js';
import { INSERT_AND_TURN_ON } from '../../cli/last-word.js';
import { readEntries } from '../../cli/zip.js';

function archive() {
    const text = readFileSync(
        fileURLToPath(new URL('../fixtures/zip/package-wii.zip.base64', import.meta.url)),
        'utf8',
    );
    return Buffer.from(
        text.split('\n').filter((l) => l && !l.startsWith('#')).join(''), 'base64',
    );
}

/** A fake stdin that readline will accept, with isTTY settable. */
function fakeStdin(text, { isTTY = true } = {}) {
    const stream = Readable.from([text]);
    stream.isTTY = isTTY;
    return stream;
}

/** A sink that looks enough like stdout for readline. */
function fakeStdout() {
    const written = [];
    return {
        written,
        write(chunk) { written.push(String(chunk)); return true; },
        on() {}, once() {}, emit() {}, end() {}, removeListener() {},
    };
}

/* --------------------------------------------------------------- cardPath */

test('the real package\'s own entry names all pass', () => {
    /* The positive control, and it comes from a real archive rather than
     * invented strings -- a validator that refused everything would satisfy
     * every refusal below. */
    for (const entry of readEntries(archive())) {
        assert.equal(cardPath(entry.path), entry.path.replace(/\/$/, ''),
            `${entry.path} was refused`);
    }
    assert.equal(cardPath('PSP/GAME/demo/EBOOT.PBP'), 'PSP/GAME/demo/EBOOT.PBP');
    assert.equal(cardPath('demo-game/demo.gen'), 'demo-game/demo.gen');
});

test('a name that would escape the card is refused', () => {
    for (const bad of [
        '/etc/passwd',
        '/Volumes/Other/thing',
        '../escape',
        'apps/../../escape',
        'apps/./../../etc/passwd',
        '..',
        '.',
        'C:/Windows/system32',
        'c:\\Windows',
        'apps\\demo\\boot.dol',
        'apps/demo\\boot.dol',
        'apps/demo/boot\u0000.dol',
        'apps/demo/boot\u001f.dol',
        'apps/demo/boot\u007f.dol',
        '',
        'a'.repeat(256),
        'a/'.repeat(9) + 'deep.bin',
    ]) {
        assert.equal(cardPath(bad), null, `"${bad.slice(0, 40)}" was NOT refused`);
    }
    assert.equal(cardPath(null), null);
    assert.equal(cardPath(42), null);
});

test('a backslash is refused even where it is a legal filename character', () => {
    /*
     * On Linux `a\b` is ONE file called `a\b`; on Windows it is two
     * segments. A writer that split on the platform separator would create a
     * directory on one machine and a file on the other from the same archive,
     * which is the mismatch a traversal hides in -- so it is refused outright
     * rather than interpreted. cli/build.js refuses it in the other
     * direction for the same reason.
     */
    assert.equal(cardPath('apps\\demo'), null);
    assert.equal(cardPath('a\\b'), null);
    /* And the forward-slash equivalent is fine, so this is about the
     * character and not about depth. */
    assert.equal(cardPath('apps/demo'), 'apps/demo');
});

/* ------------------------------------------------------------- installPlan */

test('the plan is the archive\'s own layout, with no per-console branch', () => {
    const plan = installPlan(readEntries(archive()), { root: '/Volumes/FORGESD' });

    assert.deepEqual(plan.files.map((f) => f.cardPath), [
        'apps/demo-game/boot.dol',
        'apps/demo-game/icon.png',
        'apps/demo-game/pad.txt',
        'apps/demo-game/meta.xml',
    ]);
    /* Shallowest first, so a parent exists before its child. */
    assert.deepEqual(plan.directories, ['apps', 'apps/demo-game']);
    assert.deepEqual(plan.refused, []);
    assert.deepEqual(plan.conflicts, []);
    /* UNCOMPRESSED -- 4,058 bytes against a 1,087-byte archive. */
    assert.equal(plan.bytes, 4058);
});

test('missing directory entries are derived rather than assumed present', () => {
    /* `zip` writes directory entries; a hand-made archive may not, and a
     * missing parent is an ENOENT two thirds of the way through a write. */
    const entries = readEntries(archive()).filter((e) => !e.isDirectory);
    const plan = installPlan(entries, { root: '/card' });
    assert.deepEqual(plan.directories, ['apps', 'apps/demo-game']);
    assert.equal(plan.files.length, 4);
});

test('conflicts are detected before anything is written', () => {
    const plan = installPlan(readEntries(archive()), {
        root: '/Volumes/FORGESD',
        exists: (path) => path.endsWith('boot.dol') || path.endsWith('meta.xml'),
    });
    assert.deepEqual(plan.conflicts, [
        'apps/demo-game/boot.dol', 'apps/demo-game/meta.xml',
    ]);
    assert.equal(plan.files.filter((f) => f.conflict).length, 2);
});

test('an unsafe entry is refused and listed, not silently dropped', () => {
    const entries = [
        ...readEntries(archive()),
        { path: '../escape.bin', size: 10, isDirectory: false, method: 0 },
        { path: '/etc/passwd', size: 10, isDirectory: false, method: 0 },
    ];
    const plan = installPlan(entries, { root: '/card' });
    assert.deepEqual(plan.refused, ['../escape.bin', '/etc/passwd']);
    /* The good files are still planned -- a hostile entry does not cost the
     * user the install, it costs itself. */
    assert.equal(plan.files.length, 4);
    assert.ok(plan.files.every((f) => !f.cardPath.includes('..')));
});

test('free space is judged against the UNCOMPRESSED total plus slack', () => {
    const entries = readEntries(archive());
    /* Exactly the file bytes is NOT enough: FAT32 allocates by cluster and a
     * directory entry is not free. */
    assert.equal(installPlan(entries, { root: '/c', freeBytes: 4058 }).fits, false);
    assert.equal(installPlan(entries, { root: '/c', freeBytes: 1024 * 1024 }).fits, true);
    /* Unknown free space is `null`, not `false` -- a filesystem that will not
     * answer statfs must not read as a full card. */
    assert.equal(installPlan(entries, { root: '/c' }).fits, null);
    assert.equal(installPlan(entries, { root: '/c', freeBytes: null }).fits, null);
});

/* ------------------------------------------------------------- humanBytes */

test('sizes read like something you can compare to a card', () => {
    assert.equal(humanBytes(0), '0 B');
    assert.equal(humanBytes(999), '999 B');
    assert.equal(humanBytes(4058), '4.0 KB');
    assert.equal(humanBytes(66058752), '63 MB');
    assert.equal(humanBytes(2510637), '2.4 MB');
    assert.equal(humanBytes(8 * 1024 ** 3), '8.0 GB');
});

/* ----------------------------------------------------- the confirmation text */

test('the confirmation names the volume, and says what it will overwrite', () => {
    const plan = installPlan(readEntries(archive()), {
        root: '/Volumes/FORGESD',
        exists: (path) => path.endsWith('boot.dol'),
        freeBytes: 66058752,
    });
    const text = confirmationLines(plan, {
        path: '/Volumes/FORGESD',
        name: 'FORGESD',
        filesystem: 'MS-DOS FAT32',
        removable: true,
    }).join('\n');

    /* Named BOTH ways -- the path and the label are the two ways somebody
     * recognises the thing in their hand. */
    assert.match(text, /\/Volumes\/FORGESD/);
    assert.match(text, /FORGESD {2}\(MS-DOS FAT32\)/);
    assert.match(text, /63 MB/);
    /* Every file, and which one is destructive. */
    assert.match(text, /overwrite {2}apps\/demo-game\/boot\.dol/);
    assert.match(text, /write {4} {2}apps\/demo-game\/icon\.png/);
    assert.match(text, /1 existing file will be overwritten/);
    /* A removable volume gets no warning -- otherwise the warning is noise
     * and stops being read. */
    assert.doesNotMatch(text, /not detected as removable/);
});

test('a volume that is not removable is called out, not refused', () => {
    const plan = installPlan(readEntries(archive()), { root: '/tmp/hand-mounted' });
    const text = confirmationLines(plan, {
        path: '/tmp/hand-mounted',
        name: 'hand-mounted',
        filesystem: 'unknown',
        removable: false,
    }).join('\n');
    /* The exact line, not an alternation. A regex offering two spellings
     * passes whichever one is there and so cannot tell a reworded warning
     * from a correct one. */
    assert.ok(text.includes('NOTE: this volume is not detected as removable media.'), text);

    /* And the control: a removable volume does not get it. */
    const removable = confirmationLines(plan, {
        path: '/Volumes/FORGESD', name: 'FORGESD', filesystem: 'MS-DOS FAT32', removable: true,
    }).join('\n');
    assert.ok(!removable.includes('not detected as removable'));
});

test('refused entries are mentioned in the confirmation', () => {
    const plan = installPlan([
        ...readEntries(archive()),
        { path: '../escape.bin', size: 10, isDirectory: false, method: 0 },
    ], { root: '/card' });
    const text = confirmationLines(plan, {
        path: '/card', name: 'CARD', filesystem: 'vfat', removable: true,
    }).join('\n');
    assert.match(text, /1 entries in the package were refused/);
});

/* -------------------------------------------------------- asking, and not */

test('a non-interactive stdin REFUSES rather than defaulting either way', async () => {
    /*
     * A piped or redirected `forge install` must not write to a disk, because
     * nobody was there to read the question. Defaulting to no would be safe
     * and silently useless in a script; defaulting to yes writes to a disk
     * nobody confirmed. Refusing names the fix.
     */
    await assert.rejects(
        () => askToProceed({ input: fakeStdin('yes\n', { isTTY: false }), output: fakeStdout() }),
        (error) => {
            assert.equal(error.code, 'install_not_a_tty');
            assert.match(error.message, /--yes/);
            return true;
        },
    );
});

test('--yes proceeds without asking, and reads nothing', async () => {
    /* It must not consume stdin either -- a script's stdin may be the next
     * command's input. */
    const input = fakeStdin('no\n', { isTTY: false });
    assert.equal(await askToProceed({ yes: true, input, output: fakeStdout() }), true);
});

test('only a typed yes is a yes -- a bare Return is not', async () => {
    const accepted = ['yes', 'y', 'YES', ' Yes ', 'Y'];
    for (const answer of accepted) {
        assert.equal(
            await askToProceed({ input: fakeStdin(`${answer}\n`), output: fakeStdout() }),
            true, `"${answer}" should have been accepted`);
    }
    /*
     * A bare Return is NOT yes, which is the opposite of the usual
     * convention and deliberate: the usual convention is for questions whose
     * wrong answer is recoverable.
     */
    for (const answer of ['', ' ', 'no', 'n', 'nope', 'ye', 'yes please', 'sure', '1']) {
        assert.equal(
            await askToProceed({ input: fakeStdin(`${answer}\n`), output: fakeStdout() }),
            false, `"${answer}" should NOT have been accepted`);
    }
});

test('the question itself names what is being written to', async () => {
    const output = fakeStdout();
    await askToProceed({ input: fakeStdin('yes\n'), output });
    assert.match(output.written.join(''), /Type yes to write to this volume/);
});

/* ------------------------------------------------------------- writePlan */

test('the plan is written, parents first', () => {
    const made = [];
    const wrote = [];
    const plan = installPlan(readEntries(archive()), { root: '/card' });
    const result = writePlan(plan, archive(), {
        mkdirImpl: (path, options) => { made.push([path, options.recursive]); },
        writeImpl: (path, bytes) => { wrote.push([path, bytes.length]); },
    });

    assert.deepEqual(made, [
        ['/card/apps', true],
        ['/card/apps/demo-game', true],
    ]);
    assert.deepEqual(wrote, [
        ['/card/apps/demo-game/boot.dol', 9],
        ['/card/apps/demo-game/icon.png', 8],
        ['/card/apps/demo-game/pad.txt', 4000],
        ['/card/apps/demo-game/meta.xml', 41],
    ]);
    assert.deepEqual(result, { files: 4, bytes: 4058 });
});

test('a file that comes out short stops the install rather than writing it', () => {
    /*
     * cli/zip.js already checks this, and it is checked again here because
     * the cost of being wrong is a console that does nothing with no
     * explanation -- and the second check is one comparison.
     */
    const plan = installPlan(readEntries(archive()), { root: '/card' });
    const wrote = [];
    assert.throws(() => writePlan(plan, archive(), {
        mkdirImpl: () => {},
        writeImpl: (path) => { wrote.push(path); },
        readFileImpl: () => Buffer.alloc(3),
    }), (error) => {
        assert.equal(error.code, 'install_short_file');
        assert.match(error.message, /came out of the package as 3 bytes, not the 9/);
        assert.match(error.message, /Nothing further was written/);
        return true;
    });
    assert.deepEqual(wrote, [], 'it wrote a short file before refusing');
});

/* ----------------------------------------------------------- the last word */

test('the sentence is the one the prompt asks for', () => {
    assert.equal(INSERT_AND_TURN_ON, 'insert it and turn the console on.');
});
