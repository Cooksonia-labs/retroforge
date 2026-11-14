/*
 * scripts/make-dreamcast-iso.py -- a Dreamcast CD image, checked by somebody
 * else's reader.
 *
 * THE ORACLE IS THE OPERATING SYSTEM, which is the whole point of this file.
 * The script writes an ISO9660 filesystem by hand; a reader written by the
 * same author would prove only that the two agree with each other. So the
 * image is handed to macOS's own `cd9660` driver with `hdiutil attach`, and
 * every file is compared byte for byte against what went in. That driver has
 * never heard of this script.
 *
 * On a machine with no hdiutil the mount half skips, with the reason in the
 * skip name -- and `{skip: null}` SKIPS in Node 24, so the value handed to
 * node:test is `?? false` and a guard at the bottom fails if these skip where
 * the tools exist. test/cli/install-fat32.test.js records that trap in full;
 * it cost a silently-disabled done-when once already.
 *
 * The structural assertions do NOT skip anywhere: the volume descriptor, the
 * refusals and the reproducibility are pure byte checks that need no mount, so
 * Linux CI still tests most of this.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
    existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../../scripts/make-dreamcast-iso.py', import.meta.url));
const SECTOR = 2048;

const has = (cmd) => spawnSync('which', [cmd], { encoding: 'utf8' }).status === 0;

/** Why the MOUNT half cannot run, or null. */
const noMount = (() => {
    if (process.platform !== 'darwin') {
        return `needs macOS hdiutil to mount an ISO; this is ${process.platform}`;
    }
    return has('hdiutil') ? null : 'hdiutil is not on PATH';
})();

/** Why the script itself cannot run, or null. */
const noPython = has('python3') ? null : 'python3 is not on PATH';

function build(files, { volumeId = null, expectFailure = false } = {}) {
    const work = mkdtempSync(join(tmpdir(), 'forge-dciso-'));
    const game = join(work, 'demo-game');
    mkdirSync(game, { recursive: true });
    for (const [name, body] of Object.entries(files)) {
        writeFileSync(join(game, name), body);
    }
    const out = join(work, 'out.iso');
    const argv = [SCRIPT, game, '-o', out];
    if (volumeId) {
        argv.push('--volume-id', volumeId);
    }
    const result = spawnSync('python3', argv, { encoding: 'utf8' });
    if (!expectFailure) {
        assert.equal(result.status, 0,
            `the builder failed: ${result.stderr}${result.stdout}`);
    }
    return { work, game, out, result };
}

/* --------------------------------------------------- the structure, no mount */

test('the image is a real ISO9660 volume', { skip: noPython ?? false }, (t) => {
    const built = build({
        '1ST_READ.BIN': Buffer.alloc(9500, 0x5a),
        'demo.elf': Buffer.from('ELFELF'),
        'README.txt': Buffer.from('NOT INCLUDED: IP.BIN\n'),
    }, { volumeId: 'DEMOGAME' });
    t.after(() => rmSync(built.work, { recursive: true, force: true }));

    const image = readFileSync(built.out);
    assert.equal(image.length % SECTOR, 0, 'the image is not a whole number of sectors');

    /*
     * `CD001` at 0x8001 -- sector 16, one byte in. That is the signature every
     * ISO9660 reader looks for, and the 16 sectors before it are the system
     * area, which must be left alone.
     */
    assert.equal(image.subarray(0x8001, 0x8006).toString('ascii'), 'CD001');
    assert.equal(image[0x8000], 1, 'sector 16 is not a primary volume descriptor');
    assert.equal(image[0x8000 + 6], 1, 'volume descriptor version');
    assert.ok(image.subarray(0, SECTOR * 16).every((b) => b === 0),
        'the system area is not zeroed');

    /* The terminator, which tells a reader there are no more descriptors. */
    assert.equal(image[0x8800], 0xff);
    assert.equal(image.subarray(0x8801, 0x8806).toString('ascii'), 'CD001');

    /* The volume name, where a desktop reads it from. */
    assert.equal(image.subarray(0x8000 + 40, 0x8000 + 48).toString('ascii'), 'DEMOGAME');

    /* Logical block size, both-endian, and the declared size must match the
     * file -- a volume claiming more sectors than it has is how a reader runs
     * off the end. */
    assert.equal(image.readUInt16LE(0x8000 + 128), SECTOR);
    assert.equal(image.readUInt16BE(0x8000 + 130), SECTOR);
    assert.equal(image.readUInt32LE(0x8000 + 80), image.length / SECTOR);
    assert.equal(image.readUInt32BE(0x8000 + 84), image.length / SECTOR);

    /*
     * THE PATH TABLE MUST AGREE WITH THE ROOT DIRECTORY RECORD, and this
     * assertion exists because the mount test cannot see it: macOS's cd9660
     * driver reads the PVD's root record and ignores the path table entirely
     * for a root-only volume, so pointing the table at the wrong extent
     * mounted and read back perfectly. A Dreamcast's firmware is not this
     * driver, and wrong data on a disc is wrong whoever happens not to read
     * it. Checked for self-consistency rather than against a constant, so it
     * survives the layout moving.
     */
    const rootRecordExtent = image.readUInt32LE(0x8000 + 156 + 2);
    const lPathExtent = image.readUInt32LE(0x8000 + 140);
    const mPathExtent = image.readUInt32BE(0x8000 + 148);
    const pathTableSize = image.readUInt32LE(0x8000 + 132);

    assert.equal(image.readUInt32BE(0x8000 + 136), pathTableSize,
        'the path table size disagrees between its two byte orders');
    assert.ok(lPathExtent > 0 && mPathExtent === lPathExtent + 1,
        `the path tables are at ${lPathExtent} and ${mPathExtent}`);

    /* The L table's one record: a root whose extent is the root directory's,
     * whose parent is itself, and whose identifier is a single zero byte. */
    const lTable = image.subarray(lPathExtent * SECTOR, lPathExtent * SECTOR + pathTableSize);
    assert.equal(lTable[0], 1, 'the root path-table record has the wrong name length');
    assert.equal(lTable.readUInt32LE(2), rootRecordExtent,
        'the L path table points somewhere other than the root directory');
    assert.equal(lTable.readUInt16LE(6), 1, 'the root is not its own parent');

    /* And the M table, which is the same thing big-endian -- a reader that
     * uses it instead must land in the same place. */
    const mTable = image.subarray(mPathExtent * SECTOR, mPathExtent * SECTOR + pathTableSize);
    assert.equal(mTable.readUInt32BE(2), rootRecordExtent,
        'the M path table disagrees with the L path table');

    /* The root directory really is where both of them say it is: its first
     * record is `.`, a directory, naming its own extent. */
    const rootSector = image.subarray(rootRecordExtent * SECTOR,
        (rootRecordExtent + 1) * SECTOR);
    assert.equal(rootSector[32], 1, 'the root\'s first record is not a 1-byte name');
    assert.equal(rootSector[33], 0, 'the root\'s first record is not `.`');
    assert.equal(rootSector[25] & 0x02, 0x02, 'the root is not flagged as a directory');
    assert.equal(rootSector.readUInt32LE(2), rootRecordExtent,
        'the root `.` record points away from the root');

    /* Every name is present in its ISO9660 form, uppercase with a version. */
    const text = image.toString('latin1');
    for (const name of ['1ST_READ.BIN;1', 'DEMO.ELF;1', 'README.TXT;1']) {
        assert.ok(text.includes(name), `${name} is not in the directory`);
    }
});

test('the same inputs produce the same bytes', { skip: noPython ?? false }, (t) => {
    /*
     * A fixed timestamp, so a rebuild can be compared with a previous one and
     * this script can never be the reason two otherwise identical builds
     * differ. Without it every byte-level comparison downstream is useless.
     */
    const files = {
        '1ST_READ.BIN': Buffer.alloc(4096, 0x11),
        'README.txt': Buffer.from('same\n'),
    };
    const first = build(files);
    const second = build(files);
    const cleanup = () => {
        rmSync(first.work, { recursive: true, force: true });
        rmSync(second.work, { recursive: true, force: true });
    };
    t.after(cleanup);

    const digest = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
    assert.equal(digest(first.out), digest(second.out),
        'two builds of the same game produced different images');
});

test('a game with no 1ST_READ.BIN is refused, by name', { skip: noPython ?? false }, (t) => {
    const built = build({ 'README.txt': Buffer.from('nothing to boot\n') },
        { expectFailure: true });
    t.after(() => rmSync(built.work, { recursive: true, force: true }));

    assert.equal(built.result.status, 1);
    assert.match(built.result.stderr, /1ST_READ\.BIN is missing/);
    /* And it says what to do about it. */
    assert.match(built.result.stderr, /--target dreamcast/);
    assert.ok(!existsSync(built.out), 'it wrote an image anyway');
});

test('an empty 1ST_READ.BIN is refused rather than burned', { skip: noPython ?? false }, (t) => {
    const built = build({ '1ST_READ.BIN': Buffer.alloc(0) }, { expectFailure: true });
    t.after(() => rmSync(built.work, { recursive: true, force: true }));
    assert.equal(built.result.status, 1);
    assert.match(built.result.stderr, /empty, so there is nothing to boot/);
});

test('a name ISO9660 cannot hold is REFUSED, not truncated', { skip: noPython ?? false }, (t) => {
    /*
     * The failure this prevents: a silently shortened `1ST_READ.BIN` is a
     * disc the console cannot find a boot file on, which looks exactly like a
     * game that does not work. Level 1 allows 8.3 and a Dreamcast reads
     * nothing richer, so a name that does not fit has to stop the build.
     */
    const cases = [
        ['AVERYLONGNAME.BIN', /1 to 8/],
        ['name.toolong', /1 to 3/],
        ['two.dots.here', /more than one dot/],
        ['hy-phen.txt', /outside ISO9660/],
    ];
    for (const [name, expected] of cases) {
        const built = build({
            '1ST_READ.BIN': Buffer.alloc(512, 1),
            [name]: Buffer.from('x'),
        }, { expectFailure: true });
        assert.equal(built.result.status, 1, `${name} was accepted`);
        assert.match(built.result.stderr, expected, name);
        rmSync(built.work, { recursive: true, force: true });
    }

    /* THE POSITIVE CONTROL: the names a real Dreamcast package actually
     * carries all pass, so this is a filter and not a wall. */
    const ok = build({
        '1ST_READ.BIN': Buffer.alloc(512, 1),
        'README.txt': Buffer.from('x'),
        'demo.elf': Buffer.from('x'),
    });
    assert.equal(ok.result.status, 0, ok.result.stderr);
    rmSync(ok.work, { recursive: true, force: true });
});

test('the IP.BIN limit is stated on the way out', { skip: noPython ?? false }, (t) => {
    /*
     * The policy, held where somebody would otherwise be surprised by it: a
     * stock Dreamcast boots a burned CD-R with no modchip and no softmod,
     * which is genuinely good news and is said first -- and this image does
     * NOT self-boot until the user supplies their own IP.BIN, which is said in
     * the same breath. scripts/smoke.sh already greps the packaged README for
     * both halves, because a cheerful copy edit would keep the first and drop
     * the second.
     */
    const built = build({ '1ST_READ.BIN': Buffer.alloc(512, 1) });
    t.after(() => rmSync(built.work, { recursive: true, force: true }));

    assert.match(built.result.stdout, /IP\.BIN/);
    assert.match(built.result.stdout, /will not boot it until you supply your/);
    /* And the good news, which the policy must not turn into a wall of
     * caveats: no modchip, no softmod. */
    assert.match(built.result.stdout, /no modchip, no softmod/);
});

/* ------------------------------------- the oracle: the OS's own ISO driver */

test('DONE-WHEN: the OS mounts the image and every file matches',
    { skip: (noPython ?? noMount) ?? false }, (t) => {
        const bodies = {
            '1ST_READ.BIN': Buffer.alloc(9500, 0x5a),
            'demo.elf': Buffer.from('ELFELFELF'),
            'README.txt': Buffer.from('Retro Forge\n\nNOT INCLUDED: IP.BIN\n'),
        };
        /* A volume name unique to this run: two concurrent runs sharing one
         * would mount as `NAME` and `NAME 1`, and the second would assert
         * against the first run's disc. */
        const volumeId = `DC${createHash('sha256')
            .update(`${process.pid}:${SCRIPT}`).digest('hex').slice(0, 6).toUpperCase()}`;

        const built = build(bodies, { volumeId });
        const mount = `/Volumes/${volumeId}`;
        t.after(() => {
            if (existsSync(mount)) {
                spawnSync('hdiutil', ['detach', mount, '-force'], { encoding: 'utf8' });
            }
            rmSync(built.work, { recursive: true, force: true });
        });

        const attached = spawnSync('hdiutil',
            ['attach', built.out, '-nobrowse', '-readonly'], { encoding: 'utf8' });
        assert.equal(attached.status, 0,
            `the OS would not mount the image: ${attached.stderr}${attached.stdout}`);
        assert.ok(existsSync(mount), `it did not appear at ${mount}`);

        /* The OS agrees it is ISO9660 and not something it guessed at. */
        const info = spawnSync('diskutil', ['info', mount], { encoding: 'utf8' }).stdout;
        assert.match(info, /cd9660/, 'the OS did not read it as ISO9660');

        /*
         * THE EXACT SET OF FILES, as the driver enumerates them -- compared
         * whole, so a stray entry fails too.
         */
        assert.deepEqual(readdirSync(mount).filter((n) => !n.startsWith('.')).sort(),
            ['1ST_READ.BIN', 'DEMO.ELF', 'README.TXT']);

        /* And every byte, through the driver rather than through our reader. */
        for (const [original, upper] of [
            ['1ST_READ.BIN', '1ST_READ.BIN'],
            ['demo.elf', 'DEMO.ELF'],
            ['README.txt', 'README.TXT'],
        ]) {
            const onDisc = readFileSync(join(mount, upper));
            assert.deepEqual([...onDisc], [...bodies[original]],
                `${upper} differs on the disc`);
        }
    });

/*
 * A SKIP THAT SHOULD NOT HAVE HAPPENED IS A FAILURE.
 *
 * Never skipped itself. On a machine with the tools it asserts the mount test
 * was ELIGIBLE, which is the only thing separating "it passed" from "it was
 * switched off" -- and `{skip: null}` switching a done-when off is not
 * hypothetical here, it happened once already.
 */
test('the mount check is not silently skipped where it can run', () => {
    if (process.platform === 'darwin' && has('hdiutil') && has('python3')) {
        assert.equal(noMount, null, `the mount test skipped needlessly: ${noMount}`);
        assert.equal(noPython, null);
        const passed = (noPython ?? noMount) ?? false;
        assert.equal(passed, false);
        assert.notEqual(passed, null, '{skip: null} skips in Node 24');
    } else {
        const reason = (noPython ?? noMount) ?? false;
        assert.equal(typeof reason, 'string', 'a test that cannot run must say why');
        assert.ok(reason.length > 10, `the reason is too terse: ${reason}`);
    }
});

/*
 * THE NAME THE SERVER LOOKS FOR, cross-checked rather than assumed.
 *
 * The script writes a filename and server/games.js looks for a filename, and
 * those are two separate sources with nothing between them. Get it wrong and
 * `forge burn` refuses with "its disc kit has not been built" for a game whose
 * image is sitting right there -- a failure that reads as a missing build.
 */
test('the default output name is the one the server looks for',
    { skip: (noPython ?? false) }, async (t) => {
        const { DREAMCAST_ISO_SUFFIX, dreamcastIsoName } =
            await import('../../server/games.js');

        const work = mkdtempSync(join(tmpdir(), 'forge-dcname-'));
        t.after(() => rmSync(work, { recursive: true, force: true }));
        const game = join(work, 'demo-game');
        mkdirSync(game, { recursive: true });
        writeFileSync(join(game, '1ST_READ.BIN'), Buffer.alloc(2048, 7));

        /* No -o, so the script picks the name. */
        const result = spawnSync('python3', [SCRIPT, game], { encoding: 'utf8' });
        assert.equal(result.status, 0, result.stderr);

        const expected = dreamcastIsoName('demo-game');
        assert.equal(expected, `demo-game${DREAMCAST_ISO_SUFFIX}`);
        assert.ok(existsSync(join(work, expected)),
            `the script wrote ${readdirSync(work).join(', ')}, not ${expected}`);
        /* And it is a real image, not an empty file with the right name. */
        assert.equal(readFileSync(join(work, expected))
            .subarray(0x8001, 0x8006).toString('ascii'), 'CD001');

        /* It must NOT be the Wii's collector-disc name: that one is a
         * second-best output for a drive-modded Wii, and for a Dreamcast the
         * disc is the only way to play. One name for both would make the two
         * mean each other. */
        const { discName } = await import('../../server/games.js');
        assert.notEqual(expected, discName('demo-game'));
        assert.ok(!existsSync(join(work, discName('demo-game'))));
    });
