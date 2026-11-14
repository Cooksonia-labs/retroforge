/*
 * cli/media.js -- finding the card, and refusing to guess.
 *
 * This is the only destructive thing the CLI does, so the REFUSALS carry most
 * of the weight here and each one is checked with a positive control beside
 * it. A module that refused everything would satisfy "refuses to write to /"
 * perfectly and be useless, so every refusal test is paired with a case that
 * must be ACCEPTED.
 *
 * The platform branches are both exercised on whatever machine runs this, via
 * the injected `platform` and `spawnImpl` that cli/games.js established. The
 * tool output they are fed is real, recorded in test/fixtures/media/ -- see
 * that directory's README for which file is a genuine capture and which one is
 * derived, and why the derived one could not be captured.
 *
 * No network, no dependency: unskipped on bare Node.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    MEDIA_CODES,
    chooseMedia,
    detectMedia,
    describeVolume,
    ejectArgvFor,
    ejectVolume,
    freeSpaceAt,
    mountRootsFor,
    unsafeReason,
    volumeFromDiskutil,
    volumesFromLsblk,
} from '../../cli/media.js';

const fixture = (name) => JSON.parse(readFileSync(
    fileURLToPath(new URL(`../fixtures/media/${name}.json`, import.meta.url)), 'utf8',
));

/**
 * A spawnSync stand-in driven by a table of argv-prefix -> result.
 *
 * Records every call, so a test can assert what was NOT run as well as what
 * was -- which is how "it never shelled out" is provable.
 */
function fakeSpawn(table) {
    const calls = [];
    const impl = (cmd, args) => {
        calls.push([cmd, ...args]);
        for (const [prefix, result] of table) {
            if (prefix.every((part, i) => [cmd, ...args][i] === part)) {
                return { status: 0, stdout: '', stderr: '', ...result };
            }
        }
        return { status: 1, stdout: '', stderr: 'no such command' };
    };
    impl.calls = calls;
    return impl;
}

/* A macOS spawn that answers for one FAT32 volume and the internal disk. */
function darwinSpawn() {
    const fat32 = JSON.stringify(fixture('diskutil-fat32'));
    const internal = JSON.stringify(fixture('diskutil-internal'));
    let pending = null;
    const calls = [];
    const impl = (cmd, args) => {
        calls.push([cmd, ...args]);
        if (cmd === 'diskutil' && args[0] === 'info') {
            const path = args[args.length - 1];
            if (path.includes('FORGESD')) {
                pending = fat32;
            } else if (path === '/' || path.includes('Macintosh')) {
                pending = internal;
            } else {
                return { status: 1, stdout: '', stderr: 'could not find disk' };
            }
            return { status: 0, stdout: '<plist/>', stderr: '' };
        }
        if (cmd === 'plutil') {
            return { status: 0, stdout: pending ?? '', stderr: '' };
        }
        if (cmd === 'diskutil' && args[0] === 'eject') {
            return { status: 0, stdout: 'Volume FORGESD ejected\n', stderr: '' };
        }
        return { status: 1, stdout: '', stderr: 'unexpected' };
    };
    impl.calls = calls;
    return impl;
}

/* ------------------------------------------------------------ where to look */

test('the mount roots differ per platform, and are empty where we cannot tell', () => {
    const env = { USER: 'lindenclarke', HOME: '/Users/lindenclarke' };
    assert.deepEqual(mountRootsFor('darwin', env), ['/Volumes']);
    assert.deepEqual(mountRootsFor('linux', env), [
        '/run/media/lindenclarke', '/media/lindenclarke', '/media', '/mnt',
    ]);
    /* Empty is the point on anything else -- it is what makes --media
     * REQUIRED there instead of guessed at. */
    assert.deepEqual(mountRootsFor('win32', env), []);
    assert.deepEqual(mountRootsFor('sunos', env), []);
    /* No USER set must not produce a path with an empty segment. */
    assert.deepEqual(mountRootsFor('linux', {}), ['/media', '/mnt']);
});

/* ------------------------------------------------------------ the refusals */

test('system locations are refused, and a card is not', () => {
    const env = { HOME: '/Users/lindenclarke' };

    /* Refused. */
    assert.match(unsafeReason('/', { env }), /root of a filesystem/);
    assert.match(unsafeReason('/Users/lindenclarke', { env }), /home directory/);
    assert.match(unsafeReason('/Users', { env }), /contains your home directory/);
    assert.match(unsafeReason('', { env }), /no path was given/);
    assert.match(unsafeReason('   ', { env }), /no path was given/);
    assert.match(unsafeReason(null, { env }), /no path was given/);
    /* Resolved before judging, so traversal is refused for what it IS. */
    assert.match(unsafeReason('/Volumes/SD/../..', { env }), /root of a filesystem/);
    assert.match(unsafeReason('/Users/lindenclarke/Documents/..', { env }), /home directory/);

    /* THE POSITIVE CONTROLS. Without these, a function returning a string
     * unconditionally would pass every assertion above. */
    assert.equal(unsafeReason('/Volumes/FORGESD', { env }), null);
    assert.equal(unsafeReason('/media/lindenclarke/FORGESD', { env }), null);
    assert.equal(unsafeReason('/Users/lindenclarke/Downloads', { env }), null);
    /* A sibling of home whose name merely starts the same way is NOT home. */
    assert.equal(unsafeReason('/Users2', { env }), null);
    assert.equal(unsafeReason('/Users/lindenclarke2', { env }), null);

    /*
     * THE CASE THAT DISCRIMINATES THE SEPARATOR, and the two above do not.
     *
     * The ancestor check compares `home + sep` against `path + sep`. Dropping
     * both separators -- `home.startsWith(path)` -- survived every assertion
     * above, because neither `/Users2` nor `/Users/lindenclarke2` is a string
     * prefix of `/Users/lindenclarke`. A path that IS a string prefix without
     * being a path ancestor is the only thing that tells the two apart, and
     * the sloppy version refuses it: a directory whose name happens to begin
     * the way the home directory's does.
     */
    assert.equal(unsafeReason('/Users/lind', { env }), null);
    assert.equal(unsafeReason('/Users/lindenclar', { env }), null);
    /* And the real ancestor is still refused, so this did not just loosen it. */
    assert.match(unsafeReason('/Users', { env }), /contains your home directory/);
});

test('no HOME set does not make everything unsafe', () => {
    /* A missing HOME must not turn the home checks into matches against
     * `undefined` and refuse ordinary paths. */
    assert.equal(unsafeReason('/Volumes/FORGESD', { env: {} }), null);
    assert.match(unsafeReason('/', { env: {} }), /root of a filesystem/);
});

/* ------------------------------------------------------- the pure  parsers */

test('a real FAT32 volume reads as removable; the real internal disk does not', () => {
    const card = volumeFromDiskutil(fixture('diskutil-fat32'));
    assert.deepEqual(card, {
        path: '/Volumes/FORGESD',
        name: 'FORGESD',
        filesystem: 'MS-DOS FAT32',
        device: '/dev/disk6s1',
        removable: true,
        writable: true,
        totalBytes: 66059776,
        freeBytes: 66058752,
    });

    /* The negative control, from the same two commands against `/`. */
    const internal = volumeFromDiskutil(fixture('diskutil-internal'));
    assert.equal(internal.removable, false);
    assert.equal(internal.name, 'Macintosh HD');
});

test('removability needs BOTH flags, not either', () => {
    const base = fixture('diskutil-fat32');
    assert.equal(volumeFromDiskutil({ ...base, Ejectable: false }).removable, false);
    assert.equal(volumeFromDiskutil({ ...base, RemovableMedia: false }).removable, false);
    assert.equal(volumeFromDiskutil({ ...base }).removable, true);
});

test('a volume with no mount point is not a volume', () => {
    assert.equal(volumeFromDiskutil({ VolumeName: 'X' }), null);
    assert.equal(volumeFromDiskutil({ ...fixture('diskutil-fat32'), MountPoint: '' }), null);
    assert.equal(volumeFromDiskutil(null), null);
    assert.equal(volumeFromDiskutil('nonsense'), null);
});

/*
 * THE INHERITANCE CASE, which is the subtle one.
 *
 * On a USB stick `rm` is on the DISK and the mount point is on its PARTITION.
 * A reader that looked only at entries having a mountpoint would read the
 * partition's own flag -- false in the fixture, as it can be in life -- and
 * tell somebody holding a card that it is not removable media.
 */
test('lsblk: removability is inherited from the disk to its partition', () => {
    const volumes = volumesFromLsblk(fixture('lsblk-usb-stick'));
    const card = volumes.find((v) => v.path === '/media/lindenclarke/FORGESD');
    assert.ok(card, 'the mounted partition was not found at all');
    assert.equal(card.removable, true, 'the partition did not inherit rm from its disk');
    assert.equal(card.name, 'FORGESD');
    assert.equal(card.filesystem, 'vfat');
    assert.equal(card.device, '/dev/sdb1');
});

test('lsblk: a real capture with no removable device yields none', () => {
    const volumes = volumesFromLsblk(fixture('lsblk-nothing-removable'));
    assert.equal(volumes.filter((v) => v.removable).length, 0);
    /* But it must still have PARSED -- eighteen devices, most with a null
     * mountpoint, and one real mounted partition. A parser that crashed or
     * returned [] would also report zero removable volumes. */
    assert.ok(volumes.length >= 1, 'nothing was parsed, so "none removable" proves nothing');
    assert.ok(volumes.every((v) => typeof v.path === 'string' && v.path !== ''));
});

test('lsblk: rm as a STRING is still a flag', () => {
    /* Older util-linux emitted "0"/"1", and both are truthy in JavaScript --
     * a parser that trusted the raw value would call a root disk removable.
     * No lsblk measured here produces this, so the value is hand-built and
     * said to be. */
    const asStrings = {
        blockdevices: [
            { name: 'sda', rm: '0', mountpoint: '/', fstype: 'ext4' },
            { name: 'sdb', rm: '1', mountpoint: '/media/u/CARD', fstype: 'vfat' },
        ],
    };
    const volumes = volumesFromLsblk(asStrings);
    assert.equal(volumes.find((v) => v.path === '/').removable, false);
    assert.equal(volumes.find((v) => v.path === '/media/u/CARD').removable, true);
});

test('lsblk: nonsense in, nothing out -- never a throw', () => {
    assert.deepEqual(volumesFromLsblk(null), []);
    assert.deepEqual(volumesFromLsblk({}), []);
    assert.deepEqual(volumesFromLsblk({ blockdevices: null }), []);
    /* util-linux 2.37+ can emit `mountpoints` as an array instead. */
    assert.deepEqual(
        volumesFromLsblk({ blockdevices: [{ name: 'sdb', rm: true, mountpoints: ['/media/u/C'] }] })
            .map((v) => v.path),
        ['/media/u/C'],
    );
});

/* ---------------------------------------------------------- describeVolume */

test('macOS describeVolume pipes diskutil through plutil', () => {
    const spawn = darwinSpawn();
    const volume = describeVolume('/Volumes/FORGESD', { platform: 'darwin', spawnImpl: spawn });
    assert.equal(volume.name, 'FORGESD');
    assert.equal(volume.removable, true);

    /* An argv ARRAY both times, and the plist goes in on stdin rather than
     * through a shell -- a volume name contains spaces as a matter of course. */
    assert.deepEqual(spawn.calls[0], ['diskutil', 'info', '-plist', '/Volumes/FORGESD']);
    assert.deepEqual(spawn.calls[1], ['plutil', '-convert', 'json', '-o', '-', '-']);
});

test('a volume that cannot be described is null, not an exception', () => {
    const spawn = fakeSpawn([]);
    assert.equal(describeVolume('/Volumes/Gone', { platform: 'darwin', spawnImpl: spawn }), null);
    /* A /Volumes entry can vanish between being listed and being asked
     * about, and that is one volume to skip, not a reason to abandon a scan. */
    assert.equal(describeVolume('/x', { platform: 'linux', spawnImpl: spawn }), null);
    assert.equal(describeVolume('/x', { platform: 'win32', spawnImpl: spawn }), null);
});

test('malformed tool output is null, not a crash', () => {
    const spawn = fakeSpawn([
        [['diskutil', 'info'], { stdout: '<plist/>' }],
        [['plutil'], { stdout: 'this is not json' }],
    ]);
    assert.equal(describeVolume('/Volumes/X', { platform: 'darwin', spawnImpl: spawn }), null);
});

/* -------------------------------------------------------------- detectMedia */

test('macOS detection skips the internal disk and finds the card', () => {
    const spawn = darwinSpawn();
    const found = detectMedia({
        platform: 'darwin',
        spawnImpl: spawn,
        readdirImpl: () => ['FORGESD', 'Macintosh HD'],
        env: { HOME: '/Users/lindenclarke' },
    });
    assert.deepEqual(found.map((v) => v.path), ['/Volumes/FORGESD']);
});

test('linux detection finds the stick through one lsblk call', () => {
    const spawn = fakeSpawn([
        [['lsblk'], { stdout: JSON.stringify(fixture('lsblk-usb-stick')) }],
    ]);
    const found = detectMedia({
        platform: 'linux',
        spawnImpl: spawn,
        env: { USER: 'lindenclarke', HOME: '/home/lindenclarke' },
    });
    assert.deepEqual(found.map((v) => v.path), ['/media/lindenclarke/FORGESD']);
    assert.equal(spawn.calls.length, 1, 'one lsblk describes every volume');
});

test('a root filesystem reported as removable is still refused', () => {
    /* Defence in depth: if a tool ever says `/` is removable, detection must
     * not offer it. The unsafe check runs inside the scan, not only at the
     * point of writing. */
    const spawn = fakeSpawn([
        [['lsblk'], {
            stdout: JSON.stringify({
                blockdevices: [{ name: 'sda', rm: true, mountpoint: '/', fstype: 'ext4' }],
            }),
        }],
    ]);
    const found = detectMedia({
        platform: 'linux', spawnImpl: spawn, env: { HOME: '/home/u' },
    });
    assert.deepEqual(found, []);
});

test('detection on an unsupported platform runs nothing at all', () => {
    const spawn = fakeSpawn([]);
    assert.deepEqual(detectMedia({ platform: 'win32', spawnImpl: spawn, env: {} }), []);
    assert.deepEqual(spawn.calls, [], 'it should not have shelled out');
});

/* -------------------------------------------------------------- chooseMedia */

test('nothing mounted is a named refusal, not a guess', () => {
    const spawn = darwinSpawn();
    assert.throws(() => chooseMedia({
        platform: 'darwin',
        spawnImpl: spawn,
        readdirImpl: () => ['Macintosh HD'],
        env: { HOME: '/Users/lindenclarke' },
    }), (error) => {
        assert.equal(error.code, MEDIA_CODES.NONE_FOUND);
        assert.match(error.message, /no removable media is mounted/);
        assert.match(error.message, /--media/);
        return true;
    });
});

test('two cards is a refusal that lists them', () => {
    const spawn = fakeSpawn([
        [['lsblk'], {
            stdout: JSON.stringify({
                blockdevices: [
                    { name: 'sdb', rm: true, mountpoint: '/media/u/ONE', label: 'ONE' },
                    { name: 'sdc', rm: true, mountpoint: '/media/u/TWO', label: 'TWO' },
                ],
            }),
        }],
    ]);
    assert.throws(() => chooseMedia({
        platform: 'linux', spawnImpl: spawn, env: { HOME: '/home/u' },
    }), (error) => {
        assert.equal(error.code, MEDIA_CODES.AMBIGUOUS);
        assert.match(error.message, /\/media\/u\/ONE/);
        assert.match(error.message, /\/media\/u\/TWO/);
        return true;
    });
});

test('exactly one card is chosen, and marked as not user-named', () => {
    const spawn = darwinSpawn();
    const chosen = chooseMedia({
        platform: 'darwin',
        spawnImpl: spawn,
        readdirImpl: () => ['FORGESD', 'Macintosh HD'],
        env: { HOME: '/Users/lindenclarke' },
    });
    assert.equal(chosen.path, '/Volumes/FORGESD');
    assert.equal(chosen.removable, true);
    assert.equal(chosen.named, false);
});

test('an unsupported platform says to pass --media rather than finding nothing', () => {
    assert.throws(() => chooseMedia({
        platform: 'win32', spawnImpl: fakeSpawn([]), env: {},
    }), (error) => {
        assert.equal(error.code, MEDIA_CODES.UNSUPPORTED);
        assert.match(error.message, /--media/);
        return true;
    });
});

test('--media is honoured over detection but never over safety', () => {
    const spawn = darwinSpawn();
    const env = { HOME: '/Users/lindenclarke' };

    for (const target of ['/', '/Users/lindenclarke', '/Users']) {
        assert.throws(() => chooseMedia({
            media: target, platform: 'darwin', spawnImpl: spawn, env,
        }), (error) => {
            assert.equal(error.code, MEDIA_CODES.UNSAFE);
            assert.match(error.message, /refusing to install to/);
            return true;
        }, `--media ${target} was not refused`);
    }
});

/*
 * A SYMLINK IS THE WAY ROUND EVERY STRING CHECK, so this one uses a real
 * symlink rather than a stubbed path.
 *
 * `/Volumes/Macintosh HD` is itself a link to `/` on this machine, so this is
 * not hypothetical: a `--media` argument that merely LOOKS like a card can
 * resolve to a system location. chooseMedia therefore judges the resolved
 * path, and the refusal names both halves so the user can see what happened.
 */
test('a symlink to a system location is refused on its RESOLVED path', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'forge-media-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));

    const home = mkdtempSync(join(tmpdir(), 'forge-home-'));
    t.after(() => rmSync(home, { recursive: true, force: true }));

    const link = join(dir, 'LOOKS-LIKE-A-CARD');
    symlinkSync(home, link);

    assert.throws(() => chooseMedia({
        media: link, platform: 'darwin', spawnImpl: darwinSpawn(), env: { HOME: home },
    }), (error) => {
        assert.equal(error.code, MEDIA_CODES.UNSAFE);
        assert.match(error.message, /resolves to/);
        assert.match(error.message, /home directory/);
        return true;
    });

    /* THE POSITIVE CONTROL: a symlink to an ordinary directory is fine, so
     * the rule is "resolve then judge" and not "refuse symlinks". */
    const real = join(dir, 'real-card');
    mkdirSync(real);
    const good = join(dir, 'CARD');
    symlinkSync(real, good);
    const chosen = chooseMedia({
        media: good, platform: 'darwin', spawnImpl: darwinSpawn(), env: { HOME: home },
    });
    assert.equal(chosen.path, realpathSync(real));
    assert.equal(chosen.named, true);
    /* Named by the user and NOT detected-removable -- recorded rather than
     * refused, so the confirmation can say so out loud. */
    assert.equal(chosen.removable, false);
});

test('--media on a path that does not exist is a clear refusal', () => {
    assert.throws(() => chooseMedia({
        media: '/Volumes/NotThere', platform: 'darwin', spawnImpl: darwinSpawn(), env: {},
    }), (error) => {
        assert.equal(error.code, MEDIA_CODES.UNREADABLE);
        assert.match(error.message, /no directory at/);
        return true;
    });
});

/* ------------------------------------------------------------------- eject */

test('the eject argv is an array, per platform', () => {
    assert.deepEqual(ejectArgvFor('darwin', { path: '/Volumes/NO NAME' }),
        ['diskutil', 'eject', '/Volumes/NO NAME']);
    /* udisksctl takes the DEVICE, which is why the descriptor carries one. */
    assert.deepEqual(ejectArgvFor('linux', { path: '/media/u/C', device: '/dev/sdb1' }),
        ['udisksctl', 'unmount', '-b', '/dev/sdb1']);
    /* Nothing to say beats ejecting a guess. */
    assert.equal(ejectArgvFor('linux', { path: '/media/u/C' }), null);
    assert.equal(ejectArgvFor('win32', { path: 'E:\\' }), null);
});

test('a failed eject does not read as a failed install', () => {
    /* By the time this runs the files are written and correct. The result is
     * returned, never thrown, and the message says what is still true. */
    const failing = fakeSpawn([]);
    const result = ejectVolume({ path: '/Volumes/FORGESD' }, {
        platform: 'darwin', spawnImpl: failing,
    });
    assert.equal(result.ejected, false);
    assert.match(result.message, /the files are written/);
    assert.match(result.message, /Eject it yourself/);

    const ok = ejectVolume({ path: '/Volumes/FORGESD' }, {
        platform: 'darwin', spawnImpl: darwinSpawn(),
    });
    assert.equal(ok.ejected, true);
    assert.match(ok.message, /ejected/);
});

/* -------------------------------------------------------------- free space */

test('free space uses the filesystem\'s OWN block size', () => {
    /* 512 on the FAT32 volume measured here and 4096 on this machine's APFS
     * root, so a hard-coded block size is wrong by eight on exactly the
     * filesystem a card uses. These are the real numbers statfs returned for
     * the attached image, which diskutil independently agreed with. */
    const fat32 = freeSpaceAt('/anywhere', {
        statfsImpl: () => ({ bsize: 512, blocks: 129023, bfree: 129021, bavail: 129021 }),
    });
    assert.deepEqual(fat32, { freeBytes: 66058752, totalBytes: 66059776, blockSize: 512 });

    const apfs = freeSpaceAt('/anywhere', {
        statfsImpl: () => ({ bsize: 4096, blocks: 100, bfree: 50, bavail: 50 }),
    });
    assert.equal(apfs.freeBytes, 204800);
});

test('free space is what is AVAILABLE, not what is merely unallocated', () => {
    /*
     * bfree counts blocks reserved for root as well; bavail is what an
     * ordinary process can actually use. They are equal on the FAT32 volume
     * here -- which is why the test above cannot tell the two apart -- so this
     * one makes them differ. Reserving against bfree would promise space the
     * install cannot have, and fail partway through a write.
     */
    const space = freeSpaceAt('/anywhere', {
        statfsImpl: () => ({ bsize: 1024, blocks: 1000, bfree: 500, bavail: 300 }),
    });
    assert.equal(space.freeBytes, 300 * 1024);
    assert.notEqual(space.freeBytes, 500 * 1024);
});

test('an unreadable filesystem is a named error', () => {
    assert.throws(() => freeSpaceAt('/gone', {
        statfsImpl: () => { throw new Error('ENOENT'); },
    }), (error) => {
        assert.equal(error.code, MEDIA_CODES.UNREADABLE);
        return true;
    });
});
