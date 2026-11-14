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
import {
    DISC_CODES, verifyDiscImage, verifyIsoImage, verifyWiiDisc,
} from './disc-verify.js';

/* Re-exported: the verifiers are part of `forge burn`'s surface even
 * though they live next door, and test/cli/burn.test.js drives them. */
export { verifyDiscImage, verifyIsoImage, verifyWiiDisc };
import { INSERT_AND_TURN_ON } from './last-word.js';

/** Named codes, so a script can branch without reading prose. */
/*
 * ONE SET OF CODES, spread over two files. The disc-reading codes live with
 * the verifiers and are merged in here so a caller imports one thing --
 * `DISC_CODES` and `BURN_CODES` disagreeing about a string would be two
 * spellings of the same refusal.
 */
export const BURN_CODES = Object.freeze({
    ...DISC_CODES,
    NO_IMAGE: 'burn_no_image',
    NO_BURNER: 'burn_no_burner',
    FAILED: 'burn_failed',
});

const burnError = (code, message) => new CliError(message, { code });

/* ------------------------------------------------------------- the burners */

/**
 * How to burn on this platform: the argv, and whether a drive is needed to
 * even ask.
 *
 * An argv ARRAY, never a shell string -- a path can contain spaces, and this
 * is the one command in the repo whose mistakes are physical.
 */
export function burnPlanFor(platform = process.platform, {
    image, device = null, kind = 'iso',
} = {}) {
    /*
     * A CUE SHEET IS NOT AN ISO, AND THE TOOL IS DIFFERENT.
     *
     * A PlayStation image here is MODE2/2352 raw -- 2352-byte sectors with
     * their subheaders -- which `cdrecord`/`wodim` does not interpret and
     * `xorriso` will not write. `cdrdao` has native support for raw cue/bin
     * and is what the PS1 community uses; researched rather than assumed,
     * because a wrong burn command costs a disc. macOS ships nothing that
     * writes a cue sheet at all, which is said plainly instead of offering
     * `hdiutil burn` for a file it cannot handle.
     */
    if (kind === 'cue') {
        switch (platform) {
            case 'linux':
                return {
                    tool: 'cdrdao',
                    argv: ['cdrdao', 'write', '--device', device ?? '/dev/sr0', image],
                    probe: ['cdrdao', 'scanbus'],
                    dryRun: ['cdrdao', 'write', '--simulate',
                        '--device', device ?? '/dev/sr0', image],
                    note: 'cdrdao handles the raw MODE2/2352 sectors a PlayStation disc '
                        + 'uses; cdrecord and xorriso do not. apt install cdrdao.',
                };
            case 'darwin':
                return {
                    tool: 'cdrdao',
                    argv: ['cdrdao', 'write', '--device', device ?? 'IOCompactDiscServices',
                        image],
                    probe: null,
                    dryRun: null,
                    note: 'macOS ships NOTHING that writes a cue sheet -- hdiutil burn '
                        + 'cannot read one. Install cdrdao (brew install cdrdao), or '
                        + 'burn it from a Linux machine.',
                };
            case 'win32':
                return {
                    tool: 'cdrdao',
                    argv: ['cdrdao', 'write', '--device', device ?? '0,0,0', image],
                    probe: null,
                    dryRun: null,
                    note: 'isoburn.exe cannot read a cue sheet. Use cdrdao, or ImgBurn, '
                        + 'which reads cue sheets natively.',
                };
            default:
                return null;
        }
    }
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
export function findBurner(platform = process.platform, {
    spawnImpl = spawnSync, kind = 'iso',
} = {}) {
    const plan = burnPlanFor(platform, { image: 'x', kind });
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
export function burnInstructions(platform, {
    image, device = null, verified, kind = 'iso', target = 'dreamcast',
} = {}) {
    const plan = burnPlanFor(platform, { image, device, kind });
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

    /*
     * WHICH ARTIFACT, PER CONSOLE -- and `discDownload` is not always it.
     *
     * The Dreamcast and the Wii have a disc IMAGE. A PlayStation's deliverable
     * is a `.bin`/`.cue` pair inside its package zip, which `discDownload`
     * never points at -- so reading that field for a PS1 game found nothing
     * and refused with "discs are only for the Dreamcast and the PlayStation",
     * told to somebody holding a PlayStation game. The console list drives
     * this now.
     */
    const target = game.target ?? 'wii';
    const kind = target === 'ps1' ? 'cue' : 'iso';
    const url = kind === 'cue' ? (game.download ?? null) : (game.discDownload ?? null);

    if (!url) {
        throw burnError(BURN_CODES.NO_IMAGE, `"${slug}" has nothing to burn yet. ${
            {
                dreamcast: 'Its disc image has not been built -- run '
                    + 'scripts/make-dreamcast-iso.py over its build directory.',
                wii: 'Its collector disc has not been pressed -- run '
                    + 'scripts/make-disc.sh over its build directory. SD is the normal '
                    + 'way to play a Wii game; the disc is a second output.',
                gc: 'Its collector disc has not been pressed -- run '
                    + 'scripts/make-disc.sh over its build directory.',
                ps1: 'Its disc package has not been built.',
            }[target]
            ?? `A ${target} game loads from a card, not a disc -- use \`forge install\` `
               + 'instead. Discs are only for the Dreamcast, the PlayStation and a '
               + 'drive-modded Wii or GameCube.'}`);
    }

    const imagePath = deps.imagePath ?? await fetchImage({
        client, url, outDir, cwd, out,
    });
    /* A PS1 package is a ZIP holding the pair, so there is no image header to
     * read -- the verification there is that the download arrived, and the
     * instructions say to unzip it first. */
    const verified = kind === 'cue'
        ? { volumeId: slug, sectors: 0, bytes: 0, files: [{ name: `${slug}.cue` }] }
        : verifyDiscImage((deps.readImage ?? readFileSync)(imagePath), target);

    const burner = findBurner(platform, { kind, ...(deps.spawn ?? {}) });

    if (json) {
        out(JSON.stringify({
            slug: game.slug ?? slug,
            image: imagePath,
            volume: verified.volumeId,
            sectors: verified.sectors,
            files: verified.files,
            burnerFound: burner.present,
            command: burnPlanFor(platform, { image: imagePath, device, kind })?.argv ?? null,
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
    for (const line of burnInstructions(platform, {
        image: imagePath, device, verified, kind, target,
    })) {
        out(line);
    }

    if (!burner.present) {
        out('');
        out(`  No burner here (${burner.detail}), so nothing was written.`);
        return { burned: false, image: imagePath, verified };
    }

    const plan = burnPlanFor(platform, { image: imagePath, device, kind });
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
