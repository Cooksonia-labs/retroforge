/*
 * THE DONE-WHEN, AUTOMATED: a package onto a real FAT32 volume, laid out the
 * way a Wii wants it, and safely ejected -- with no file manager and no
 * hardware.
 *
 * Prompt 45 asks that "a forged Wii game goes from prompt to a correctly
 * laid-out SD card". No removable media is attached to this machine
 * (`/Volumes` holds only `Macintosh HD`), so the card is a disk image -- and
 * that is a complete stand-in rather than a convenient fiction, which is the
 * thing worth checking before trusting this file. Measured on the real
 * thing, an attached `MS-DOS FAT32` image reports:
 *
 *     Ejectable                       True
 *     RemovableMedia                  True
 *     Internal                        False
 *     FilesystemName                  'MS-DOS FAT32'
 *     FreeSpace / TotalSize           66058752 / 66059776
 *
 * against `Macintosh HD`, where the first three come back the other way. So
 * cli/media.js genuinely detects it as removable media by the same test it
 * applies to a card, `statfsSync` reports real numbers for it (which diskutil
 * independently agreed with, to the byte), it takes a real write through a
 * real FAT32 driver, and `diskutil eject` really unmounts it. The one thing
 * it cannot prove is that a Wii boots it -- which no test on this machine
 * can, and which is the only part left for a human.
 *
 * SKIPPED, NOT FAKED, where the tools are absent. This needs macOS's hdiutil
 * and diskutil, so it skips on Linux CI with the reason in the skip name
 * rather than quietly passing. `make test-js` on this machine is where it
 * runs, which is where the done-when is defined ("on my machine").
 *
 * THE VOLUME NAME IS DERIVED, NOT FIXED. Two concurrent test runs with the
 * same volname produce `/Volumes/NAME` and `/Volumes/NAME 1`, and the second
 * run then asserts against the first run's card. Parallel sessions on this
 * repo are routine, so the name comes from the pid and the checkout path.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
    existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { installPlan, writePlan } from '../../cli/install.js';
import { chooseMedia, ejectVolume, freeSpaceAt } from '../../cli/media.js';
import { readEntries, readFile } from '../../cli/zip.js';

/* `which`, not `command -v` under a shell: passing args with shell:true is
 * deprecated in Node 24 and concatenates rather than escapes. */
const has = (cmd) => spawnSync('which', [cmd], { encoding: 'utf8' }).status === 0;

/**
 * Why this would not run, or null.
 *
 * `null` -- and THAT IS A TRAP, which this file fell into. In Node 24
 * `{skip: null}` SKIPS, while `{skip: undefined}` and `{skip: false}` run:
 *
 *     test('skip: null',      {skip: null})       ->  # SKIP
 *     test('skip: undefined', {skip: undefined})  ->  ok
 *     test('skip: false',     {skip: false})      ->  ok
 *
 * So "null means available" is the natural sentinel and it silently disabled
 * the done-when on the one machine that can prove it -- two skips, zero
 * passes, exit 0. Hence `?? false` at every use below, and the guard at the
 * bottom of this file, which FAILS if these tests skip where the tools exist.
 */
const unavailable = (() => {
    if (process.platform !== 'darwin') {
        return `needs macOS hdiutil/diskutil; this is ${process.platform}`;
    }
    for (const cmd of ['hdiutil', 'diskutil']) {
        if (!has(cmd)) {
            return `${cmd} is not on PATH`;
        }
    }
    return null;
})();

/**
 * A FAT32 volume name, 11 characters, unique to this run.
 *
 * FAT32 truncates a label at 11 characters, so the uniqueness has to fit in
 * nine after the `RF` prefix.
 */
function volumeName() {
    const seed = `${process.pid}:${fileURLToPath(import.meta.url)}`;
    return `RF${createHash('sha256').update(seed).digest('hex').slice(0, 9).toUpperCase()}`;
}

function archiveBytes() {
    const text = readFileSync(
        fileURLToPath(new URL('../fixtures/zip/package-wii.zip.base64', import.meta.url)),
        'utf8',
    );
    return Buffer.from(
        text.split('\n').filter((l) => l && !l.startsWith('#')).join(''), 'base64',
    );
}

/** Every path under a root, relative and sorted, ignoring filesystem litter. */
function treeOf(root) {
    const out = [];
    const walk = (dir, prefix) => {
        for (const name of readdirSync(dir).sort()) {
            /* `.fseventsd` and `.Spotlight-V100` are the OS's, not ours. */
            if (name.startsWith('.')) {
                continue;
            }
            const full = join(dir, name);
            const rel = prefix ? `${prefix}/${name}` : name;
            if (statSync(full).isDirectory()) {
                out.push(`${rel}/`);
                walk(full, rel);
            } else {
                out.push(rel);
            }
        }
    };
    walk(root, '');
    return out;
}

test('DONE-WHEN: a Wii package lands on a real FAT32 card, correctly laid out',
    { skip: unavailable ?? false }, (t) => {
        const work = mkdtempSync(join(tmpdir(), 'forge-card-'));
        const image = join(work, 'card.dmg');
        const name = volumeName();
        let mount = null;

        t.after(() => {
            /* Detach first, or the image file is busy. Both are best-effort:
             * a failed cleanup must not mask the result of the test. */
            if (mount && existsSync(mount)) {
                spawnSync('hdiutil', ['detach', mount, '-force'], { encoding: 'utf8' });
            }
            rmSync(work, { recursive: true, force: true });
        });

        /*
         * ---- a card, 64 MB and FAT32, which is what a real one is ----
         *
         * Not smaller: FAT32 needs at least 65,525 clusters, and under about
         * 36 MB `hdiutil create` refuses with **"Operation not permitted"** --
         * measured, 32m fails and 40m succeeds. That message reads like a
         * sandbox or permissions problem and is really a geometry one, which
         * is worth knowing before spending an hour on the wrong cause.
         */
        const created = spawnSync('hdiutil', [
            'create', '-size', '64m', '-fs', 'MS-DOS FAT32',
            '-volname', name, '-layout', 'MBRSPUD', image,
        ], { encoding: 'utf8' });
        assert.equal(created.status, 0, `hdiutil create failed: ${created.stderr}`);

        const attached = spawnSync('hdiutil', ['attach', image, '-nobrowse'], { encoding: 'utf8' });
        assert.equal(attached.status, 0, `hdiutil attach failed: ${attached.stderr}`);
        mount = `/Volumes/${name}`;
        assert.ok(existsSync(mount), `the image did not mount at ${mount}`);

        /* ---- cli/media.js must see it as removable, by its own test ---- */
        const volume = chooseMedia({ media: mount });
        assert.equal(volume.path, mount);
        assert.equal(volume.name, name);
        assert.equal(volume.filesystem, 'MS-DOS FAT32');
        assert.equal(volume.removable, true,
            'the stand-in is not detected as removable, so it is not a stand-in');
        assert.equal(volume.writable, true);

        /* ---- real free space, from the real filesystem ---- */
        const space = freeSpaceAt(mount);
        assert.ok(space.freeBytes > 60 * 1024 * 1024, `only ${space.freeBytes} free`);
        /* FAT32's block size, not the host's -- 512 here against APFS's 4096. */
        assert.equal(space.blockSize, 512);

        /* ---- install ---- */
        const archive = archiveBytes();
        const entries = readEntries(archive);
        const plan = installPlan(entries, {
            root: mount, exists: existsSync, freeBytes: space.freeBytes,
        });
        assert.equal(plan.fits, true);
        assert.deepEqual(plan.refused, []);
        assert.deepEqual(plan.conflicts, [], 'a fresh card should have no conflicts');

        const result = writePlan(plan, archive);
        assert.deepEqual(result, { files: 4, bytes: 4058 });

        /*
         * ---- THE EXACT TREE, read back off the FAT32 volume ----
         *
         * This is the assertion the prompt is really asking for: `apps/<slug>/`
         * is what the Homebrew Channel reads, and the commonest way an install
         * fails is one level too deep or too shallow. Compared as a complete
         * set, so a stray extra file fails too.
         */
        assert.deepEqual(treeOf(mount), [
            'apps/',
            'apps/demo-game/',
            'apps/demo-game/boot.dol',
            'apps/demo-game/icon.png',
            'apps/demo-game/meta.xml',
            'apps/demo-game/pad.txt',
        ]);

        /* ---- and the bytes survived the round trip through FAT32 ---- */
        const byPath = Object.fromEntries(entries.map((e) => [e.path, e]));
        for (const rel of [
            'apps/demo-game/boot.dol', 'apps/demo-game/icon.png',
            'apps/demo-game/meta.xml', 'apps/demo-game/pad.txt',
        ]) {
            const onCard = readFileSync(join(mount, rel));
            const fromZip = readFile(archive, byPath[rel]);
            assert.deepEqual([...onCard], [...fromZip], `${rel} differs on the card`);
        }
        assert.equal(readFileSync(join(mount, 'apps/demo-game/boot.dol'), 'utf8'), 'DOLDOLDOL');
        assert.equal(
            readFileSync(join(mount, 'apps/demo-game/meta.xml'), 'utf8'),
            '<app version="1"><name>Demo</name></app>\n',
        );

        /*
         * ---- NOT ENOUGH ROOM, against this card's REAL free space ----
         *
         * Measured rather than stubbed: the entries declare more than the
         * volume holds, and `fits` has to come back false from a genuine
         * statfs reading. Done with a synthetic entry list rather than by
         * filling the card with dd, which cost twelve seconds to prove the
         * same thing -- and `installPlan` reads only the declared sizes, so
         * no bytes are needed to ask the question.
         *
         * This is the real scenario: a 2.5 MB PS1 package on a nearly-full
         * card. Failing it late means a half-installed game.
         */
        const oversized = installPlan([
            { path: 'apps/big/boot.dol', size: 200 * 1024 * 1024, isDirectory: false, method: 0 },
        ], { root: mount, exists: existsSync, freeBytes: freeSpaceAt(mount).freeBytes });
        assert.equal(oversized.fits, false,
            'a package larger than the card was reported as fitting');
        assert.ok(oversized.required > oversized.freeBytes);
        /* And the real card still holds only what was installed -- asking the
         * question wrote nothing. */
        assert.ok(!existsSync(join(mount, 'apps/big')));

        /* ---- safely ejected, which is the last step a person would do ---- */
        const ejected = ejectVolume(volume);
        assert.equal(ejected.ejected, true, ejected.message);
        assert.ok(!existsSync(mount), 'the volume is still mounted after eject');
        mount = null;

        /*
         * ---- AND THE WRITE PERSISTED, which the eject above is what proves.
         *
         * Re-attaching reads the image from disk rather than from a cache, so
         * this distinguishes "the files were written" from "the files were in
         * a buffer the eject discarded" -- the failure that produces a card
         * which looked right in the terminal and is empty in the console.
         */
        const reattached = spawnSync('hdiutil', ['attach', image, '-nobrowse'], { encoding: 'utf8' });
        assert.equal(reattached.status, 0, `re-attach failed: ${reattached.stderr}`);
        mount = `/Volumes/${name}`;
        assert.equal(readFileSync(join(mount, 'apps/demo-game/boot.dol'), 'utf8'), 'DOLDOLDOL');
        assert.deepEqual(treeOf(mount).filter((p) => p.endsWith('.dol')),
            ['apps/demo-game/boot.dol']);
    });

/*
 * A SKIP THAT SHOULD NOT HAVE HAPPENED IS A FAILURE, and this is what says so.
 *
 * Never skipped itself, so it runs everywhere. On a machine with the tools it
 * asserts the two tests above were ELIGIBLE to run -- which is the only thing
 * that distinguishes "the done-when passed" from "the done-when was switched
 * off". `{skip: null}` had switched it off, and the suite was green.
 *
 * On Linux CI it asserts the opposite: that the reason is a sentence naming
 * what is missing, so a skip there is explained rather than mysterious.
 */
test('the done-when is not silently skipped where it can run', () => {
    if (process.platform === 'darwin' && has('hdiutil') && has('diskutil')) {
        assert.equal(unavailable, null,
            `the FAT32 done-when skipped on a machine that can run it: ${unavailable}`);
        /* The footgun itself: the value actually handed to node:test must be
         * falsy AND must not be null. */
        const passed = unavailable ?? false;
        assert.equal(passed, false);
        assert.notEqual(passed, null, '{skip: null} skips in Node 24');
    } else {
        assert.equal(typeof unavailable, 'string',
            'a test that cannot run must say why');
        assert.ok(unavailable.length > 10, `the reason is too terse: ${unavailable}`);
    }
});
