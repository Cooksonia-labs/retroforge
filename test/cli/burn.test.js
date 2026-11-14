/*
 * cli/burn.js -- `forge burn`, and the one command that writes a disc.
 *
 * TWO THINGS CARRY THE WEIGHT.
 *
 * The verifier, because a coaster discovered in the console is the worst
 * outcome this repo can produce. Three different failures all leave a file of
 * plausible size -- a truncated download, a zip renamed to .iso, and an image
 * for another console -- and each is refused by a different name. The images
 * it is tested against are REAL, built by scripts/make-dreamcast-iso.py here
 * at test time rather than hand-assembled, so the verifier is not being
 * checked against its author's idea of an ISO.
 *
 * And the burner probe, because `hdiutil burn -list` EXITS 0 whether or not a
 * drive exists -- it prints "no CD/DVD drives present" and succeeds. Reading
 * its exit code would report a burner on every Mac ever made, and the first
 * thing that happens next is a confirmation prompt about a device that is not
 * there.
 *
 * No network and no drive: the download is injected and the burn is never
 * actually run. An optical burn is not automatable here -- `drutil status` is
 * empty, there is no drive -- and that is said plainly rather than faked.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
    mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    BURN_CODES,
    burnGame,
    burnInstructions,
    burnPlanFor,
    findBurner,
    verifyIsoImage,
} from '../../cli/burn.js';
import { INSERT_AND_TURN_ON } from '../../cli/last-word.js';

const BUILDER = fileURLToPath(
    new URL('../../scripts/make-dreamcast-iso.py', import.meta.url));

const has = (cmd) => spawnSync('which', [cmd], { encoding: 'utf8' }).status === 0;
const noPython = has('python3') ? null : 'python3 is not on PATH';

/** A REAL Dreamcast image, built by the real builder. */
function realImage(t, files = null) {
    const work = mkdtempSync(join(tmpdir(), 'forge-burn-'));
    t.after(() => rmSync(work, { recursive: true, force: true }));
    const game = join(work, 'demo-game');
    mkdirSync(game, { recursive: true });
    for (const [name, body] of Object.entries(files ?? {
        '1ST_READ.BIN': Buffer.alloc(9500, 0x5a),
        'demo.elf': Buffer.from('ELFELF'),
        'README.txt': Buffer.from('NOT INCLUDED: IP.BIN\n'),
    })) {
        writeFileSync(join(game, name), body);
    }
    const out = join(work, 'demo-game.iso');
    const result = spawnSync('python3', [BUILDER, game, '-o', out, '--volume-id', 'DEMOGAME'],
        { encoding: 'utf8' });
    assert.equal(result.status, 0, `the builder failed: ${result.stderr}`);
    return { path: out, bytes: readFileSync(out), work };
}

/** A spawnSync stand-in returning one canned result. */
const fakeSpawn = (result) => {
    const calls = [];
    const impl = (cmd, args, options) => {
        calls.push([cmd, ...args]);
        return { status: 0, stdout: '', stderr: '', ...result };
    };
    impl.calls = calls;
    return impl;
};

/* ------------------------------------------------------------ the verifier */

test('a real image verifies, and reports what is on it', { skip: noPython ?? false }, (t) => {
    const image = realImage(t);
    const verified = verifyIsoImage(image.bytes);

    assert.equal(verified.volumeId, 'DEMOGAME');
    assert.equal(verified.sectors, image.bytes.length / 2048);
    assert.equal(verified.bytes, image.bytes.length);
    /*
     * The names come out of the directory extent the volume descriptor points
     * at, so this follows the image's own pointers. Scanning for the string
     * `1ST_READ.BIN` anywhere in a few megabytes of game data would prove
     * nothing about whether a console can find it.
     */
    assert.deepEqual(verified.files.map((f) => f.name).sort(),
        ['1ST_READ.BIN', 'DEMO.ELF', 'README.TXT']);
    assert.equal(verified.files.find((f) => f.name === '1ST_READ.BIN').size, 9500);
});

test('a file that is not an ISO is refused, not burned', () => {
    /* A zip renamed, which is the realistic mistake: dist/ holds both. */
    const zipish = Buffer.concat([
        Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(2048 * 20, 0),
    ]);
    assert.throws(() => verifyIsoImage(zipish), (error) => {
        assert.equal(error.code, BURN_CODES.NOT_AN_ISO);
        assert.match(error.message, /no CD001 signature/);
        return true;
    });

    /* Too small to hold a volume descriptor at all. */
    assert.throws(() => verifyIsoImage(Buffer.alloc(100)), (error) => {
        assert.equal(error.code, BURN_CODES.NOT_AN_ISO);
        assert.match(error.message, /too small to be an ISO9660 disc/);
        return true;
    });
});

test('a truncated image is refused by its OWN declared size', { skip: noPython ?? false }, (t) => {
    /*
     * The failure that a size check catches and a signature check does not: a
     * half-finished download still has a perfect CD001 at sector 16, because
     * that is near the front.
     */
    const image = realImage(t);
    const cut = image.bytes.subarray(0, image.bytes.length - 2048 * 3);
    assert.equal(cut.subarray(0x8001, 0x8006).toString('ascii'), 'CD001',
        'the truncated image should still look valid at the front');

    assert.throws(() => verifyIsoImage(cut), (error) => {
        assert.equal(error.code, BURN_CODES.TRUNCATED);
        assert.match(error.message, /It is truncated -- download it again/);
        return true;
    });
});

test('an image with no 1ST_READ.BIN is refused and says what it DOES hold',
    { skip: noPython ?? false }, (t) => {
        /*
         * An image built for another console, or a disc kit assembled wrong.
         * The message lists the files it found, because "no boot file" with no
         * further detail sends somebody to rebuild a perfectly good game.
         *
         * THE BUILDER CANNOT PRODUCE THIS, which is the right behaviour and
         * makes the fixture awkward: make-dreamcast-iso.py refuses a game
         * directory with no 1ST_READ.BIN, so the first version of this test
         * failed on its own setup. So a REAL image is built and then the one
         * name in its directory is rewritten in place, to another name of
         * exactly the same length -- `1ST_READ.BIN;1` and `AGAME000.BIN;1`
         * are both 14 bytes, so no record length, extent or offset moves and
         * the volume stays entirely valid. The refusal then has to come from
         * the directory CONTENTS, which is what is being tested.
         */
        /*
         * AND THE README MENTIONS `1ST_READ.BIN`, WHICH IS THE POINT.
         *
         * That is realistic -- a disc kit's README explains what the boot
         * file is -- and it is what discriminates a directory walk from a
         * string scan. Replacing the walk with `buf.includes('1ST_READ.BIN')`
         * survived the first version of this test, because the name happened
         * to appear nowhere else in the fixture. With it in the README, the
         * scan finds it in the FILE DATA and reports a bootable disc that a
         * console cannot find a boot file on.
         */
        const image = realImage(t, {
            '1ST_READ.BIN': Buffer.alloc(4096, 0x11),
            'README.txt': Buffer.from(
                'The game is 1ST_READ.BIN. NOT INCLUDED: IP.BIN\n'),
        });
        assert.ok(image.bytes.includes(Buffer.from('1ST_READ.BIN')),
            'the fixture must contain the name somewhere other than the directory');

        const patched = Buffer.from(image.bytes);
        const from = Buffer.from('1ST_READ.BIN;1', 'ascii');
        const to = Buffer.from('AGAME000.BIN;1', 'ascii');
        assert.equal(from.length, to.length, 'the replacement must not move anything');
        const at = patched.indexOf(from);
        assert.ok(at > 0, 'the boot file name was not found in the directory');
        to.copy(patched, at);
        /* It is still a valid ISO -- only the directory name changed. */
        assert.equal(patched.length, image.bytes.length);
        assert.equal(patched.subarray(0x8001, 0x8006).toString('ascii'), 'CD001');
        /* And the name is STILL in the image, in the README's text. A
         * verifier that scanned for it would say this disc is fine. */
        assert.ok(patched.includes(Buffer.from('1ST_READ.BIN')),
            'the patch removed the name from the file data as well');

        assert.throws(() => verifyIsoImage(patched), (error) => {
            assert.equal(error.code, BURN_CODES.NO_BOOT_FILE);
            assert.match(error.message, /no 1ST_READ\.BIN/);
            assert.match(error.message, /It holds: /);
            assert.match(error.message, /AGAME000\.BIN/);
            return true;
        });
    });

/* -------------------------------------------------------------- the burners */

test('each platform gets a real command, as an argv array', () => {
    const mac = burnPlanFor('darwin', { image: '/d/My Game.iso' });
    assert.deepEqual(mac.argv, ['hdiutil', 'burn', '/d/My Game.iso']);
    /* An array, so a path with a space is one argument. */
    assert.equal(mac.argv.length, 3);
    /* And NO dry run on macOS: -sizequery and -testburn both need a drive
     * present, measured on this machine. Claiming one would be a rehearsal
     * nobody can run. */
    assert.equal(mac.dryRun, null);

    const linux = burnPlanFor('linux', { image: '/d/g.iso' });
    /*
     * xorriso, not wodim. cdrecord was replaced by wodim over licensing and
     * wodim is now legacy and unmaintained; xorriso is the maintained one.
     */
    assert.equal(linux.argv[0], 'xorriso');
    assert.deepEqual(linux.argv, [
        'xorriso', '-as', 'cdrecord', '-v', 'dev=/dev/sr0', '-dao', '/d/g.iso',
    ]);
    /* Linux DOES have a laser-off rehearsal, so it is offered. */
    assert.deepEqual(linux.dryRun, [
        'xorriso', '-as', 'cdrecord', '-v', 'dev=/dev/sr0', '-dummy', '-dao', '/d/g.iso',
    ]);
    assert.match(linux.note, /xorriso/);

    assert.equal(burnPlanFor('win32', { image: 'g.iso' }).argv[0], 'isoburn.exe');
    assert.equal(burnPlanFor('sunos', { image: 'g.iso' }), null);
});

test('a named device replaces the default, rather than being ignored', () => {
    const linux = burnPlanFor('linux', { image: 'g.iso', device: '/dev/sr1' });
    assert.ok(linux.argv.includes('dev=/dev/sr1'));
    assert.ok(!linux.argv.includes('dev=/dev/sr0'));
    assert.ok(linux.dryRun.includes('dev=/dev/sr1'));
});

/*
 * THE PROBE READS THE OUTPUT, NOT THE EXIT CODE, and this is the assertion
 * that matters most in this file.
 *
 * `hdiutil burn -list` exits 0 whether or not a drive exists. Measured on this
 * machine, which has none:
 *
 *     $ hdiutil burn -list; echo $?
 *     hdiutil: burn: no CD/DVD drives present
 *     0
 *
 * So reading the status would report a burner on every Mac ever made, and the
 * next thing the user sees is a confirmation prompt naming a device that is
 * not there.
 */
test('no drive is detected as no drive, even though the probe exits 0', () => {
    const probe = fakeSpawn({ status: 0, stdout: 'hdiutil: burn: no CD/DVD drives present\n' });
    const found = findBurner('darwin', { spawnImpl: probe });
    assert.equal(found.present, false);
    assert.match(found.detail, /no optical drive is attached/);
    assert.deepEqual(probe.calls[0], ['hdiutil', 'burn', '-list']);
});

test('a drive that IS there is detected', () => {
    const found = findBurner('darwin', {
        spawnImpl: fakeSpawn({ status: 0, stdout: 'IOCompactDiscServices: HL-DT-ST GCC-4247N\n' }),
    });
    assert.equal(found.present, true);
    assert.match(found.detail, /HL-DT-ST/);
});

test('a missing burner TOOL is not a missing drive', () => {
    /* Two different answers, and the fix differs: install xorriso, versus
     * plug in a drive. */
    const found = findBurner('linux', {
        spawnImpl: () => ({ error: new Error('ENOENT'), status: null }),
    });
    assert.equal(found.present, false);
    assert.match(found.detail, /xorriso is not installed/);
});

test('a platform with no probe says so rather than guessing', () => {
    const found = findBurner('sunos', { spawnImpl: fakeSpawn({}) });
    assert.equal(found.present, false);
    assert.match(found.detail, /cannot be probed/);
});

/* ----------------------------------------------------------- the instructions */

test('the instructions name the exact command and both halves of the caveat',
    { skip: noPython ?? false }, (t) => {
        const image = realImage(t);
        const verified = verifyIsoImage(image.bytes);
        const text = burnInstructions('linux', {
            image: '/dist/demo-game.iso', device: '/dev/sr0', verified,
        }).join('\n');

        /* The exact argv, not "use your favourite burning tool". */
        assert.match(text,
            /xorriso -as cdrecord -v dev=\/dev\/sr0 -dao \/dist\/demo-game\.iso/);
        /* The rehearsal, where the platform has one. */
        assert.match(text, /-dummy/);
        /* What was verified, so the numbers can be compared with the disc. */
        assert.match(text, /volume DEMOGAME/);
        assert.match(text, /1ST_READ\.BIN/);

        /* THE GOOD NEWS FIRST -- it is the only console here with no "but". */
        assert.match(text, /no modchip, no softmod/);
        /* AND THE LIMIT, in the same breath. A cheerful edit would keep the
         * first and drop this, which is why smoke.sh greps for it too. */
        assert.match(text, /IP\.BIN/);
        assert.match(text, /does not SELF-BOOT/);
        /* And the one sentence every path ends on. */
        assert.ok(text.trimEnd().endsWith(INSERT_AND_TURN_ON));
    });

test('an unknown platform still gets usable instructions', { skip: noPython ?? false }, (t) => {
    const verified = verifyIsoImage(realImage(t).bytes);
    const text = burnInstructions('sunos', { image: '/d/g.iso', verified }).join('\n');
    assert.match(text, /no burn command this knows for sunos/);
    /* It must still say the image is fine and what it is. */
    assert.match(text, /plain ISO9660 image/);
    assert.ok(text.trimEnd().endsWith(INSERT_AND_TURN_ON));
});

/* ------------------------------------------------------------- the command */

function fakeClient(game) {
    return {
        async get() { return game; },
        base: 'http://127.0.0.1:3000',
    };
}

test('with no burner, nothing is written and the command is printed',
    { skip: noPython ?? false }, async (t) => {
        const image = realImage(t);
        const lines = [];
        const result = await burnGame({
            client: fakeClient({ slug: 'demo-game', target: 'dreamcast', discDownload: '/d.iso' }),
            slug: 'demo-game',
            out: (line) => lines.push(line),
            platform: 'darwin',
            deps: {
                imagePath: image.path,
                spawn: { spawnImpl: fakeSpawn({ status: 0, stdout: 'no CD/DVD drives present' }) },
            },
        });
        assert.equal(result.burned, false);
        const text = lines.join('\n');
        assert.match(text, /hdiutil burn/);
        assert.match(text, /No burner here/);
        assert.match(text, /nothing was written/);
    });

test('with a burner, it still ASKS before it burns', { skip: noPython ?? false }, async (t) => {
    const image = realImage(t);
    const burns = [];
    const lines = [];
    let asked = null;

    const result = await burnGame({
        client: fakeClient({ slug: 'demo-game', target: 'dreamcast', discDownload: '/d.iso' }),
        slug: 'demo-game',
        out: (line) => lines.push(line),
        platform: 'darwin',
        deps: {
            imagePath: image.path,
            spawn: {
                spawnImpl: (cmd, args) => {
                    if (args[0] === 'burn' && args[1] === '-list') {
                        return { status: 0, stdout: 'IOCompactDiscServices: A DRIVE\n' };
                    }
                    burns.push([cmd, ...args]);
                    return { status: 0 };
                },
            },
            /* Declines. Nothing may be burned. */
            ask: async (question) => { asked = question; return false; },
        },
    });

    assert.ok(asked, 'it never asked');
    assert.match(asked.device, /A DRIVE/, 'the question did not name the device');
    assert.deepEqual(burns, [], 'it burned after being declined');
    assert.equal(result.burned, false);
    assert.match(lines.join('\n'), /Nothing was burned/);
});

test('--yes burns without asking, and reports the last sentence',
    { skip: noPython ?? false }, async (t) => {
        const image = realImage(t);
        const burns = [];
        const lines = [];

        const result = await burnGame({
            client: fakeClient({ slug: 'demo-game', target: 'dreamcast', discDownload: '/d.iso' }),
            slug: 'demo-game',
            yes: true,
            out: (line) => lines.push(line),
            platform: 'darwin',
            deps: {
                imagePath: image.path,
                spawn: {
                    spawnImpl: (cmd, args) => {
                        if (args[0] === 'burn' && args[1] === '-list') {
                            return { status: 0, stdout: 'IOCompactDiscServices: A DRIVE\n' };
                        }
                        burns.push([cmd, ...args]);
                        return { status: 0 };
                    },
                },
            },
        });

        assert.equal(result.burned, true);
        assert.deepEqual(burns, [['hdiutil', 'burn', image.path]]);
        /* A plain substring, not a regex -- the sentence ends in a full stop
         * and escaping it by hand was how the first version of this
         * assertion went wrong. */
        assert.ok(lines.join('\n').includes(`Burned. ${INSERT_AND_TURN_ON}`),
            lines.join('\n'));
    });

test('a failed burn says the IMAGE is fine', { skip: noPython ?? false }, async (t) => {
    /* The distinction that saves a rebuild: a burn can fail for a dozen
     * reasons that have nothing to do with the bytes. */
    const image = realImage(t);
    await assert.rejects(() => burnGame({
        client: fakeClient({ slug: 'demo-game', target: 'dreamcast', discDownload: '/d.iso' }),
        slug: 'demo-game',
        yes: true,
        out: () => {},
        platform: 'darwin',
        deps: {
            imagePath: image.path,
            spawn: {
                spawnImpl: (cmd, args) => (args[1] === '-list'
                    ? { status: 0, stdout: 'IOCompactDiscServices: A DRIVE\n' }
                    : { status: 3 }),
            },
        },
    }), (error) => {
        assert.equal(error.code, BURN_CODES.FAILED);
        assert.match(error.message, /is fine -- the burn is what failed/);
        return true;
    });
});

test('a game with no disc image is refused with the reason for its console', async () => {
    for (const [target, expected] of [
        ['dreamcast', /disc kit has not been built/],
        ['wii', /discs are only for the Dreamcast and the PlayStation/],
    ]) {
        await assert.rejects(() => burnGame({
            client: fakeClient({ slug: 'g', target, discDownload: null }),
            slug: 'g',
            out: () => {},
            platform: 'darwin',
        }), (error) => {
            assert.equal(error.code, BURN_CODES.NO_IMAGE);
            assert.match(error.message, expected);
            return true;
        }, target);
    }
});

test('no slug is a question, not a stack trace', async () => {
    await assert.rejects(() => burnGame({ client: fakeClient({}), out: () => {} }),
        /which game\? `forge burn <slug>`/);
});

test('--json reports the command and that it does not self-boot',
    { skip: noPython ?? false }, async (t) => {
        const image = realImage(t);
        const lines = [];
        await burnGame({
            client: fakeClient({ slug: 'demo-game', target: 'dreamcast', discDownload: '/d.iso' }),
            slug: 'demo-game',
            json: true,
            out: (line) => lines.push(line),
            platform: 'linux',
            deps: {
                imagePath: image.path,
                spawn: { spawnImpl: fakeSpawn({ status: 0, stdout: '' }) },
            },
        });
        const payload = JSON.parse(lines.join('\n'));
        assert.equal(payload.volume, 'DEMOGAME');
        assert.deepEqual(payload.command.slice(0, 4), ['xorriso', '-as', 'cdrecord', '-v']);
        /* Machine-readable, and honest: a script must be able to tell that
         * this disc will not start without an IP.BIN. */
        assert.equal(payload.selfBoots, false);
        assert.equal(payload.message, INSERT_AND_TURN_ON);
        assert.ok(payload.files.some((f) => f.name === '1ST_READ.BIN'));
    });

test('the burn tests are not silently skipped where python3 exists', () => {
    if (has('python3')) {
        assert.equal(noPython, null);
        assert.notEqual(noPython ?? false, null, '{skip: null} skips in Node 24');
    } else {
        assert.equal(typeof noPython, 'string');
    }
});
