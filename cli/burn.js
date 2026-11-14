/*
 * burn.js -- `forge burn <slug>`: a verified disc image, and the one command
 * that writes it.
 *
 * The third installer. A Dreamcast boots from the CD itself, so there is no
 * card step at all -- and it is the only console here whose hardware story is
 * simply good news: a stock, unmodified console boots a burned CD-R. No
 * modchip, no softmod, nothing installed.
 *
 * WITH ONE CAVEAT THAT IS NOT NEGOTIABLE, and it is stated here the same way
 * it is stated everywhere else. A self-booting disc needs an `IP.BIN`
 * bootstrap carrying Sega's licence text, and this project does not generate
 * Sega material. So the image is a data CD until the user supplies their own
 * IP.BIN. That limit is in the image builder's output, in this command's
 * output, in the packaged README and on the page, and smoke.sh greps for it --
 * because a cheerful copy edit would keep the good news and drop the limit.
 *
 * WHAT IT DOES ABOUT BURNING, and the honest division:
 *
 *   - **It verifies the image**, by reading it rather than trusting it: the
 *     ISO9660 signature, the declared size against the real length, and
 *     1ST_READ.BIN present in the directory. A coaster is cheap and annoying;
 *     a coaster you only discover in the console is worse.
 *   - **Where there is a burner it offers to drive it**, after a confirmation
 *     naming the device -- the same rule as `forge install`.
 *   - **Where there is not, it prints the exact one command.** Not "use your
 *     favourite burning tool": the argv, with the device filled in, for this
 *     platform. A vague instruction is how somebody burns the wrong thing.
 *
 * THE TOOLING WAS RESEARCHED RATHER THAN REMEMBERED, because a wrong burn
 * command costs a blank disc:
 *
 *   - macOS: `hdiutil burn`, built in. `-sizequery` and `-testburn` both need
 *     a drive present -- measured, both exit 1 with "no CD/DVD drives
 *     present" on this machine -- so there is no laser-off dry run available
 *     without hardware. `hdiutil burn -list` is the drive probe and exits 0
 *     either way, printing what it found.
 *   - Linux: `xorriso -as cdrecord`. `cdrecord` was replaced by `wodim` over
 *     licensing and **wodim is now legacy and unmaintained**; xorriso is the
 *     actively maintained one and handles optical media natively.
 *     `xorrecord` is a shortcut for the same thing.
 *   - Windows: `isoburn.exe`, shipped with Windows since 7.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { CliError } from './errors.js';
import { INSERT_AND_TURN_ON } from './last-word.js';

const SECTOR = 2048;

/** Named codes, so a script can branch without reading prose. */
export const BURN_CODES = Object.freeze({
    NOT_AN_ISO: 'burn_not_an_iso',
    NO_BOOT_FILE: 'burn_no_boot_file',
    TRUNCATED: 'burn_truncated',
    NO_IMAGE: 'burn_no_image',
    NO_BURNER: 'burn_no_burner',
    FAILED: 'burn_failed',
});

const burnError = (code, message) => new CliError(message, { code });

/**
 * Reads an ISO9660 image and says what is on it, or refuses.
 *
 * STRUCTURAL, not a checksum. Three failures all leave a file of plausible
 * size -- a truncated download, a zip renamed to .iso, and an image built for
 * the wrong console -- and all three are refused here by different names.
 *
 * The names come out of the directory extent the volume descriptor points at,
 * so this follows the image's own pointers rather than scanning for a string:
 * `1ST_READ.BIN` appearing anywhere in a few megabytes of game data proves
 * nothing about whether a console can find it.
 */
export function verifyIsoImage(bytes) {
    const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);

    if (buf.length < SECTOR * 18) {
        throw burnError(BURN_CODES.NOT_AN_ISO,
            `that image is ${buf.length} bytes, too small to be an ISO9660 disc`);
    }
    const pvd = SECTOR * 16;
    if (buf.subarray(pvd + 1, pvd + 6).toString('ascii') !== 'CD001') {
        throw burnError(BURN_CODES.NOT_AN_ISO,
            'that file is not an ISO9660 image -- there is no CD001 signature where '
            + 'one has to be. Was the download interrupted?');
    }
    if (buf[pvd] !== 1) {
        throw burnError(BURN_CODES.NOT_AN_ISO,
            `the volume descriptor at sector 16 is type ${buf[pvd]}, not a primary one`);
    }

    const declaredSectors = buf.readUInt32LE(pvd + 80);
    const actualSectors = Math.floor(buf.length / SECTOR);
    if (declaredSectors > actualSectors) {
        throw burnError(BURN_CODES.TRUNCATED,
            `that image says it is ${declaredSectors} sectors and only ${actualSectors} `
            + 'are here. It is truncated -- download it again.');
    }

    const volumeId = buf.subarray(pvd + 40, pvd + 72).toString('ascii').trim();
    const rootExtent = buf.readUInt32LE(pvd + 156 + 2);
    const rootLength = buf.readUInt32LE(pvd + 156 + 10);
    if (rootExtent === 0 || (rootExtent + 1) * SECTOR > buf.length) {
        throw burnError(BURN_CODES.NOT_AN_ISO,
            `that image's root directory is at sector ${rootExtent}, which is not in the file`);
    }

    const files = [];
    const root = buf.subarray(rootExtent * SECTOR,
        Math.min(buf.length, rootExtent * SECTOR + Math.max(SECTOR, rootLength)));
    let at = 0;
    while (at < root.length) {
        const length = root[at];
        if (length === 0) {
            break;
        }
        if (at + length > root.length) {
            break;
        }
        const nameLength = root[at + 32];
        const name = root.subarray(at + 33, at + 33 + nameLength).toString('ascii');
        const isDir = (root[at + 25] & 0x02) !== 0;
        if (!isDir && nameLength > 1) {
            /* `;1` is the ISO9660 version suffix, not part of the name. */
            files.push({
                name: name.replace(/;\d+$/, ''),
                size: root.readUInt32LE(at + 10),
            });
        }
        at += length;
    }

    if (!files.some((file) => file.name === '1ST_READ.BIN')) {
        throw burnError(BURN_CODES.NO_BOOT_FILE,
            'that image has no 1ST_READ.BIN in its root directory, so a Dreamcast '
            + `would find nothing to run. It holds: ${
                files.map((f) => f.name).join(', ') || '(nothing)'}`);
    }

    return { volumeId, sectors: declaredSectors, bytes: buf.length, files };
}

/* ------------------------------------------------------------- the burners */

/**
 * How to burn on this platform: the argv, and whether a drive is needed to
 * even ask.
 *
 * An argv ARRAY, never a shell string -- a path can contain spaces, and this
 * is the one command in the repo whose mistakes are physical.
 */
export function burnPlanFor(platform = process.platform, { image, device = null } = {}) {
    switch (platform) {
        case 'darwin':
            return {
                tool: 'hdiutil',
                argv: ['hdiutil', 'burn', image],
                probe: ['hdiutil', 'burn', '-list'],
                /* No dry run: `-sizequery` and `-testburn` both need a drive
                 * present and exit 1 without one. Measured, not assumed. */
                dryRun: null,
                note: 'hdiutil is built into macOS.',
            };
        case 'linux':
            return {
                tool: 'xorriso',
                argv: [
                    'xorriso', '-as', 'cdrecord', '-v',
                    `dev=${device ?? '/dev/sr0'}`, '-dao', image,
                ],
                probe: ['xorriso', '-devices'],
                dryRun: [
                    'xorriso', '-as', 'cdrecord', '-v',
                    `dev=${device ?? '/dev/sr0'}`, '-dummy', '-dao', image,
                ],
                /* cdrecord was replaced by wodim over licensing and wodim is
                 * now legacy and unmaintained; xorriso is the maintained one.
                 * `xorrecord` is a shortcut for `xorriso -as cdrecord`. */
                note: 'xorriso is the maintained burner; install it with your package '
                    + 'manager (apt install xorriso). `wodim` also works and is '
                    + 'unmaintained.',
            };
        case 'win32':
            return {
                tool: 'isoburn',
                argv: ['isoburn.exe', '/Q', device ?? 'D:', image],
                probe: null,
                dryRun: null,
                note: 'isoburn.exe ships with Windows.',
            };
        default:
            return null;
    }
}

/**
 * Whether a burner is present, and what the probe said.
 *
 * `hdiutil burn -list` exits 0 whether or not it finds a drive, printing
 * either the devices or "no CD/DVD drives present" -- so the OUTPUT is what
 * decides, not the exit code. Reading the exit code here would report a
 * burner on every Mac ever made.
 */
export function findBurner(platform = process.platform, { spawnImpl = spawnSync } = {}) {
    const plan = burnPlanFor(platform, { image: 'x' });
    if (!plan?.probe) {
        return { present: false, detail: 'this platform cannot be probed for a burner' };
    }
    const result = spawnImpl(plan.probe[0], plan.probe.slice(1), { encoding: 'utf8' });
    if (result?.error) {
        return { present: false, detail: `${plan.probe[0]} is not installed` };
    }
    const output = `${result?.stdout ?? ''}${result?.stderr ?? ''}`;
    if (/no cd\/dvd drives present|no optical drive|no drives/i.test(output)) {
        return { present: false, detail: 'no optical drive is attached' };
    }
    if (result?.status !== 0) {
        return { present: false, detail: (output.trim().split('\n')[0] || 'the probe failed') };
    }
    return { present: output.trim().length > 0, detail: output.trim().split('\n')[0] };
}

/** The instructions, as the lines to print. */
export function burnInstructions(platform, { image, device = null, verified }) {
    const plan = burnPlanFor(platform, { image, device });
    const lines = [
        '',
        `  The image is ready and verified: ${image}`,
        `  ${verified.sectors} sectors, ${verified.bytes} bytes, volume ${verified.volumeId}`,
        `  Files: ${verified.files.map((f) => f.name).join(', ')}`,
        '',
    ];
    if (!plan) {
        lines.push(`  There is no burn command this knows for ${platform}. Burn `
            + `${image} to a CD-R with any burning tool -- it is a plain ISO9660 image.`);
    } else {
        lines.push('  Burn it with exactly this:', '', `    ${plan.argv.join(' ')}`, '');
        if (plan.dryRun) {
            lines.push('  Or rehearse it first, with the laser off:', '',
                `    ${plan.dryRun.join(' ')}`, '');
        }
        lines.push(`  ${plan.note}`);
    }
    lines.push(
        '',
        '  A stock, unmodified Dreamcast boots a burned CD-R: no modchip, no softmod,',
        '  nothing installed. It is the only console here with no "but".',
        '',
        '  EXCEPT one: this image does not SELF-BOOT until you add your own IP.BIN',
        '  bootstrap. That file carries Sega\'s licence text, which this project does',
        '  not generate. Without it the disc is readable and will not start.',
        '',
        `  With one: ${INSERT_AND_TURN_ON}`,
    );
    return lines;
}

/* ------------------------------------------------------------- the command */

/**
 * `forge burn <slug> [--media <device>] [--yes]`.
 *
 * Obtains the image, verifies it, and then either drives the burner after a
 * confirmation naming the device, or prints the one command.
 */
export async function burnGame({
    client,
    slug,
    device = null,
    yes = false,
    out,
    json = false,
    outDir = 'dist',
    cwd = process.cwd(),
    platform = process.platform,
    deps = {},
}) {
    if (!slug) {
        throw new CliError('which game? `forge burn <slug>`');
    }

    const game = await client.get(`/api/games/${encodeURIComponent(slug)}`,
        { what: 'looking up the game' });

    const url = game.discDownload ?? null;
    if (!url) {
        throw burnError(BURN_CODES.NO_IMAGE,
            `"${slug}" has no disc image. ${game.target === 'dreamcast'
                ? 'Its disc kit has not been built -- run scripts/make-dreamcast-iso.py '
                  + 'over its build directory.'
                : `It is a ${game.target ?? 'card'} game; discs are only for the `
                  + 'Dreamcast and the PlayStation.'}`);
    }

    const imagePath = deps.imagePath ?? await fetchImage({
        client, url, outDir, cwd, out,
    });
    const verified = verifyIsoImage((deps.readImage ?? readFileSync)(imagePath));

    const burner = findBurner(platform, deps.spawn ?? {});

    if (json) {
        out(JSON.stringify({
            slug: game.slug ?? slug,
            image: imagePath,
            volume: verified.volumeId,
            sectors: verified.sectors,
            files: verified.files,
            burnerFound: burner.present,
            command: burnPlanFor(platform, { image: imagePath, device })?.argv ?? null,
            selfBoots: false,
            message: INSERT_AND_TURN_ON,
        }, null, 2));
        return { burned: false, image: imagePath, verified };
    }

    /*
     * THE INSTRUCTIONS ARE PRINTED EITHER WAY. With no burner they are the
     * answer; with one they are still what somebody needs when the burn fails,
     * or when they want to do it on another machine.
     */
    for (const line of burnInstructions(platform, { image: imagePath, device, verified })) {
        out(line);
    }

    if (!burner.present) {
        out('');
        out(`  No burner here (${burner.detail}), so nothing was written.`);
        return { burned: false, image: imagePath, verified };
    }

    const plan = burnPlanFor(platform, { image: imagePath, device });
    out('');
    out(`  A burner is present: ${burner.detail}`);
    const proceed = yes || await (deps.ask ?? (() => Promise.resolve(false)))({
        device: burner.detail, plan,
    });
    if (!proceed) {
        out('  Nothing was burned. The command above does it when you are ready.');
        return { burned: false, image: imagePath, verified };
    }

    const spawnImpl = deps.spawn?.spawnImpl ?? spawnSync;
    const result = spawnImpl(plan.argv[0], plan.argv.slice(1), { stdio: 'inherit' });
    if (result?.error || result?.status !== 0) {
        throw burnError(BURN_CODES.FAILED,
            `${plan.tool} exited ${result?.status ?? 'abnormally'}. The image at `
            + `${imagePath} is fine -- the burn is what failed.`);
    }
    out('');
    out(`  Burned. ${INSERT_AND_TURN_ON}`);
    return { burned: true, image: imagePath, verified };
}

/** Downloads the disc image if it is not already in `outDir`. */
async function fetchImage({ client, url, outDir, cwd, out }) {
    const name = url.split('/').pop();
    const dir = resolve(cwd, outDir);
    const target = join(dir, name);

    if (existsSync(target) && statSync(target).size > 0) {
        out(`  using ${target}`);
        return target;
    }
    if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
    }
    out(`  downloading ${name}`);
    const response = await client.raw(url, {
        accept: 'application/octet-stream',
        what: 'downloading the disc image',
    });
    const { createWriteStream } = await import('node:fs');
    const file = createWriteStream(target);
    await response.body.pipeTo(new WritableStream({
        write(chunk) {
            return new Promise((done, failed) => {
                file.write(chunk, (error) => (error ? failed(error) : done()));
            });
        },
        close() {
            return new Promise((done) => file.end(done));
        },
        abort() {
            file.destroy();
        },
    }));
    return target;
}
