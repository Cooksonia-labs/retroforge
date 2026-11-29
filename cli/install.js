/*
 * install.js -- `forge install <slug>`: from a built game to a card, with
 * nothing arranged by hand.
 *
 * THE LAST STEP WAS ALWAYS THE ONE THAT LOST PEOPLE. Everything before this
 * ends with a zip in the Downloads folder, and `about.html` already admits
 * where that goes wrong: "nine times in ten the card is not FAT32, or the zip
 * was unzipped into a subfolder instead of the root."
 *
 * AND THE LAYOUT NEEDS NO PER-CONSOLE CODE AT ALL, which is the finding this
 * whole command rests on. scripts/package-sd.sh zips from INSIDE its staging
 * directory, so the archive's first path component is already the directory
 * the console wants -- `apps/` for the Homebrew Channel, `PSP/GAME/` for a
 * PSP, `<slug>/` for the cartridge targets. Checked against all nine. So
 * installing is "extract this archive at the root of the card", and there is
 * no branch here that could be wrong for one console. The per-console
 * knowledge stays where it already lives: public/install.js for screen copy
 * and the README.txt inside each zip.
 *
 * THE FIRST INTERACTIVE READ IN THIS REPOSITORY, and designed rather than
 * improvised because of what it guards. Nothing here has ever called
 * `readline`, touched `process.stdin` or used `read -p`; the nearest
 * precedent for a destructive act is a flag. The rules:
 *
 *   - **It names the volume.** The prompt prints the volume, its filesystem,
 *     its free space and the exact tree about to be written. "Are you sure?"
 *     with no subject is how somebody says yes to the wrong disk.
 *   - **A non-TTY stdin REFUSES.** A piped or redirected `forge install` must
 *     not write to a disk because nobody was there to read the question.
 *     `--yes` is the way to mean it in a script, and is never implied.
 *   - **`--yes` still cannot reach a system location.** cli/media.js refuses
 *     those before any question is asked, so there is no answer that gets
 *     there.
 *
 * Entry names from the archive go through `cardPath`, which is
 * cli/build.js's uploadablePath turned around: validate, then REBUILD from
 * segments. A package is produced by this project, but it arrives over the
 * network and is written to a mounted filesystem, and "it is our own file" is
 * not a property a writer can check.
 */

import {
    createWriteStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync,
} from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { join, resolve } from 'node:path';

import { CliError } from './errors.js';
import { chooseMedia, ejectVolume, freeSpaceAt, MEDIA_CODES } from './media.js';
import { readEntries, readFile, totalSize } from './zip.js';

/** The sentence every install path ends on. See cli/last-word.js. */
import { INSERT_AND_TURN_ON } from './last-word.js';

/* A card needs a little room beyond the files themselves -- FAT32 allocates
 * by cluster, and a directory entry is not free. Ten per cent with a floor,
 * which is slack rather than a calculation and is described as such in the
 * message so nobody reads it as precision. */
const HEADROOM_FRACTION = 0.1;
const HEADROOM_FLOOR = 64 * 1024;

/**
 * One entry name from an archive, validated and rebuilt, or null.
 *
 * The mirror of cli/build.js's uploadablePath and for the mirrored reason:
 * that one stops this machine sending a path that escapes the server's
 * workspace, this one stops the server sending a path that escapes the card.
 * Rebuilt from its segments rather than cleaned in place, because a cleaned
 * string is a string somebody has to keep being right about.
 */
export function cardPath(name) {
    if (typeof name !== 'string' || name === '' || name.length > 255) {
        return null;
    }
    /* A backslash is a separator on one machine and a legal filename
     * character on another, which is the mismatch a traversal hides in. */
    if (name.includes('\\') || name.includes('\0')) {
        return null;
    }
    if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) {
        return null;
    }
    const segments = name.split('/').filter((part) => part !== '');
    if (segments.length === 0 || segments.length > 8) {
        return null;
    }
    for (const segment of segments) {
        if (segment === '.' || segment === '..' || segment.length > 128) {
            return null;
        }
        /*
         * Control characters are legal in a POSIX filename, are NOT legal on
         * FAT, and either way have no business in a path this writes. Written
         * as explicit code points: a literal control byte in source is
         * invisible in a diff, makes `grep` call the file binary, and so
         * cannot be reviewed. The first draft of this line had real ones in
         * it.
         */
        /* eslint-disable-next-line no-control-regex */
        if (/[\u0000-\u001f\u007f]/.test(segment)) {
            return null;
        }
    }
    return segments.join('/');
}

/**
 * What writing this archive onto this card would do.
 *
 * Pure: it takes entries and a listing predicate, and returns the plan. That
 * is what lets every interesting case -- a conflict, a refused name, not
 * enough room -- be tested without a card, and it is the same split
 * public/install-card.js uses for the browser.
 *
 * @param {object[]} entries from readEntries
 * @param {{root: string, exists?: (path: string) => boolean, freeBytes?: number}} options
 */
export function installPlan(entries, { root, exists = () => false, freeBytes = null } = {}) {
    const directories = [];
    const files = [];
    const refused = [];

    for (const entry of entries) {
        const safe = cardPath(entry.path);
        if (safe === null) {
            refused.push(entry.path);
            continue;
        }
        if (entry.isDirectory) {
            directories.push(safe);
        } else {
            files.push({ ...entry, cardPath: safe, conflict: exists(join(root, safe)) });
        }
    }

    /* Directories for every file, whether or not the archive listed them --
     * `zip` includes them and a hand-made archive may not, and a missing
     * parent is an ENOENT two thirds of the way through a write. */
    for (const file of files) {
        const parts = file.cardPath.split('/');
        for (let i = 1; i < parts.length; i += 1) {
            const dir = parts.slice(0, i).join('/');
            if (!directories.includes(dir)) {
                directories.push(dir);
            }
        }
    }
    directories.sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));

    const bytes = totalSize(files.map((file) => ({ ...file, isDirectory: false })));
    const headroom = Math.max(HEADROOM_FLOOR, Math.ceil(bytes * HEADROOM_FRACTION));

    return {
        root,
        directories,
        files,
        refused,
        conflicts: files.filter((file) => file.conflict).map((file) => file.cardPath),
        bytes,
        required: bytes + headroom,
        freeBytes,
        /* UNCOMPRESSED, which is the whole point of reading the central
         * directory rather than the download size: the PS1 package is 34,959
         * bytes on the wire and 2,510,637 on the card, a ratio of nearly 72.
         * Sizing a card from the download would under-count by seventy. */
        fits: freeBytes === null ? null : freeBytes >= bytes + headroom,
    };
}

/** Bytes as something a person can compare to a card. */
export function humanBytes(bytes) {
    if (bytes < 1024) {
        return `${bytes} B`;
    }
    const units = ['KB', 'MB', 'GB'];
    let value = bytes / 1024;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
    }
    return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/**
 * The confirmation, as the lines it prints.
 *
 * Separated from the asking so the wording is testable. It names the volume
 * twice -- once as a path and once as a label -- because those are the two
 * ways somebody recognises the thing in their hand.
 */
export function confirmationLines(plan, volume) {
    const lines = [
        '',
        `  Install to:  ${volume.path}`,
        `  Volume:      ${volume.name}  (${volume.filesystem})`,
    ];
    if (plan.freeBytes !== null) {
        lines.push(`  Free space:  ${humanBytes(plan.freeBytes)}`);
    }
    lines.push(`  Writing:     ${plan.files.length} `
        + `${plan.files.length === 1 ? 'file' : 'files'}, ${humanBytes(plan.bytes)}`);
    lines.push('');

    for (const file of plan.files) {
        lines.push(`    ${file.conflict ? 'overwrite' : 'write    '}  ${file.cardPath}`);
    }
    lines.push('');

    if (!volume.removable) {
        /*
         * Said out loud rather than refused. A hand-mounted card is a real
         * thing and refusing it would make this command unusable for it; a
         * silent accept would make `--media ~/Downloads` look like a card.
         */
        lines.push('  NOTE: this volume is not detected as removable media.');
    }
    if (plan.conflicts.length > 0) {
        lines.push(`  NOTE: ${plan.conflicts.length} existing `
            + `${plan.conflicts.length === 1 ? 'file' : 'files'} will be overwritten.`);
    }
    if (plan.refused.length > 0) {
        lines.push(`  NOTE: ${plan.refused.length} entries in the package were refused `
            + 'as unsafe names and will not be written.');
    }
    return lines;
}

/**
 * Asks, and accepts only a typed yes.
 *
 * `yes` and `y` and nothing else. A bare Return does NOT mean yes, which is
 * the opposite of the usual convention and deliberate: the usual convention
 * is for questions whose wrong answer is recoverable.
 */
export async function askToProceed({
    input = process.stdin,
    output = process.stdout,
    yes = false,
    isTty = undefined,
} = {}) {
    if (yes) {
        return true;
    }
    const tty = isTty ?? Boolean(input.isTTY);
    if (!tty) {
        throw new CliError(
            'this is not an interactive terminal, so there is nobody to confirm the '
            + 'volume with. Pass --yes if you really mean to write to it unattended.',
            { code: 'install_not_a_tty' },
        );
    }
    const rl = createInterface({ input, output });
    try {
        const answer = await rl.question('  Type yes to write to this volume: ');
        return ['yes', 'y'].includes(answer.trim().toLowerCase());
    } finally {
        rl.close();
    }
}

/**
 * Writes the plan.
 *
 * Directories first, shallowest first, then files. Each file's length is
 * checked against what the archive declared before it is written -- cli/zip.js
 * does that too, and it is cheap enough to do twice for the thing that turns
 * into a console that does nothing.
 */
export function writePlan(plan, archive, {
    mkdirImpl = mkdirSync,
    writeImpl = writeFileSync,
    readFileImpl = readFile,
} = {}) {
    for (const dir of plan.directories) {
        mkdirImpl(join(plan.root, dir), { recursive: true });
    }
    let written = 0;
    for (const file of plan.files) {
        const bytes = readFileImpl(archive, file);
        if (bytes.length !== file.size) {
            throw new CliError(
                `"${file.cardPath}" came out of the package as ${bytes.length} bytes, `
                + `not the ${file.size} it declares. Nothing further was written.`,
                { code: 'install_short_file' },
            );
        }
        writeImpl(join(plan.root, file.cardPath), bytes);
        written += bytes.length;
    }
    return { files: plan.files.length, bytes: written };
}

/* ------------------------------------------------------------- the command */

/**
 * `forge install <slug> [--media <path>] [--yes]`.
 *
 * Resolves the game, downloads its package if it is not already in `--out`,
 * picks the card, asks, writes, and ejects.
 */
export async function installGame({
    client,
    slug,
    media = null,
    yes = false,
    out,
    json = false,
    outDir = 'dist',
    cwd = process.cwd(),
    platform = process.platform,
    env = process.env,
    deps = {},
}) {
    if (!slug) {
        throw new CliError('which game? `forge install <slug>`');
    }

    const game = await client.get(`/api/games/${encodeURIComponent(slug)}`,
        { what: 'looking up the game' });

    if (!game.download) {
        throw new CliError(
            `"${slug}" has no package to install yet. ${game.status === 'ok'
                ? 'Its files are there but no card package was built.'
                : `It is ${game.status ?? 'not finished'}.`}`,
            { code: 'install_no_package' },
        );
    }

    /* Reuse an already-downloaded package rather than fetching it again --
     * `forge new` leaves one in ./dist, and this is the command somebody runs
     * straight afterwards. */
    const archivePath = await obtainPackage({
        client, url: game.download, slug: game.slug ?? slug, outDir, cwd, deps, out,
    });
    const archive = (deps.readArchive ?? readFileSync)(archivePath);

    const entries = readEntries(archive);
    const volume = chooseMedia({ media, platform, env, ...deps.mediaDeps });
    const space = safeFreeSpace(volume.path, deps);

    const plan = installPlan(entries, {
        root: volume.path,
        exists: deps.exists ?? existsSync,
        freeBytes: space,
    });

    if (plan.files.length === 0) {
        throw new CliError(
            `the package for "${slug}" holds no files this can write. Nothing was done.`,
            { code: 'install_empty_package' },
        );
    }
    if (plan.fits === false) {
        throw new CliError(
            `${volume.name} has ${humanBytes(plan.freeBytes)} free and this needs about `
            + `${humanBytes(plan.required)} (${humanBytes(plan.bytes)} of files plus slack). `
            + 'Nothing was written.',
            { code: MEDIA_CODES.NO_SPACE },
        );
    }

    for (const line of confirmationLines(plan, volume)) {
        out(line);
    }
    const proceed = await askToProceed({ yes, ...deps.ask });
    if (!proceed) {
        out('  Nothing was written.');
        return { installed: false, path: volume.path };
    }

    const result = writePlan(plan, archive, deps.write);
    const ejected = ejectVolume(volume, { platform, ...deps.mediaDeps });

    if (json) {
        out(JSON.stringify({
            slug: game.slug ?? slug,
            target: game.target ?? null,
            volume: volume.path,
            name: volume.name,
            files: result.files,
            bytes: result.bytes,
            ejected: ejected.ejected,
            message: INSERT_AND_TURN_ON,
        }, null, 2));
        return { installed: true, path: volume.path, ...result };
    }

    out('');
    out(`  ${result.files} ${result.files === 1 ? 'file' : 'files'} written to ${volume.name}.`);
    out(`  ${ejected.message}.`);
    out('');
    out(`  ${INSERT_AND_TURN_ON}`);
    return { installed: true, path: volume.path, ...result };
}

/** Free space, or null when the filesystem will not say. */
function safeFreeSpace(path, deps) {
    try {
        return freeSpaceAt(path, deps.space ?? {}).freeBytes;
    } catch {
        /* A volume that will not answer statfs is not a reason to stop: the
         * write itself will fail honestly if there is no room, and a refusal
         * here would block an unusual-but-fine filesystem. */
        return null;
    }
}

/**
 * The package on disk, downloading it only if it is not already there.
 *
 * Split out so the test can hand over a path and never touch the network.
 */
async function obtainPackage({ client, url, slug, outDir, cwd, deps, out }) {
    if (deps.archivePath) {
        return deps.archivePath;
    }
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
        what: 'downloading the package',
    });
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
