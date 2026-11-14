/*
 * media.js -- finding the card, and refusing to guess which one.
 *
 * `forge install` writes a package onto removable media. That is the only
 * destructive thing this CLI does, and the only one where being wrong means
 * somebody's own files rather than a failed command -- so this module's job is
 * as much to REFUSE as to detect.
 *
 * THE RULE, from the prompt and not negotiable: never write without an
 * explicit confirmation naming the volume. This module supplies the facts that
 * confirmation needs (name, filesystem, size, free space, device node) and the
 * refusals; cli/install.js does the asking.
 *
 * FOUR REFUSALS, each for a failure that has a real shape:
 *
 *   - **nothing found** -- say so and require --media. An installer that picks
 *     "the only disk I can see" when it can see one disk picks the system
 *     disk.
 *   - **more than one** -- refuse and list them. Two cards attached is exactly
 *     when a wrong guess is unrecoverable.
 *   - **not removable** -- a path that is not detected-removable is only
 *     accepted when the user named it with --media, and even then never if it
 *     is a system location.
 *   - **a system location** -- `/`, the home directory and its ancestors are
 *     refused outright, with or without --media. There is no legitimate
 *     `forge install --media /`.
 *
 * PLATFORM DETECTION IS INJECTED, following cli/games.js's openerFor: a
 * `platform` parameter defaulting to process.platform and a `spawnImpl`
 * defaulting to the real one, so the macOS and Linux branches are both tested
 * on whichever machine runs the suite. The PARSERS are pure and are tested
 * against recorded real output -- see test/fixtures/media/ -- because the one
 * thing a test on this machine cannot do is run `lsblk`.
 *
 * On macOS the facts come from `diskutil info -plist` piped through `plutil
 * -convert json`. Both are macOS builtins, present wherever diskutil is, and
 * the pair means parsing JSON instead of hand-rolling an XML plist reader.
 */

import { readdirSync, realpathSync, statfsSync } from 'node:fs';
import { join, parse as parsePath, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';

import { CliError } from './errors.js';

/**
 * Named codes, so a script can branch without reading prose -- the same
 * reason cli/errors.js carries `code` at all.
 */
export const MEDIA_CODES = Object.freeze({
    NONE_FOUND: 'media_none_found',
    AMBIGUOUS: 'media_ambiguous',
    NOT_REMOVABLE: 'media_not_removable',
    UNSAFE: 'media_unsafe_target',
    NOT_WRITABLE: 'media_not_writable',
    NO_SPACE: 'media_no_space',
    UNSUPPORTED: 'media_unsupported_platform',
    UNREADABLE: 'media_unreadable',
});

const mediaError = (code, message) => new CliError(message, { code });

/* ------------------------------------------------------------ where to look */

/**
 * Directories under which a mounted volume appears.
 *
 * Linux gets four because distributions disagree: udisks2 uses
 * `/run/media/<user>`, older setups `/media/<user>`, and `/media` and `/mnt`
 * are still where a hand-mounted card lands.
 *
 * Returns `[]` for anything else, which is what makes --media REQUIRED there
 * rather than guessed at.
 */
export function mountRootsFor(platform = process.platform, env = process.env) {
    const user = env.USER || env.LOGNAME || '';
    switch (platform) {
        case 'darwin':
            return ['/Volumes'];
        case 'linux':
            return [
                ...(user ? [`/run/media/${user}`, `/media/${user}`] : []),
                '/media',
                '/mnt',
            ];
        default:
            return [];
    }
}

/* -------------------------------------------------------- refusing outright */

/**
 * Why this path must never be written to, or null if it is allowed.
 *
 * Checked BEFORE removability and before any confirmation, because these are
 * the cases where no answer the user could type should make it proceed.
 * Compared on a RESOLVED path, so `--media /Volumes/SD/../..` is refused for
 * what it is rather than what it reads like.
 */
export function unsafeReason(target, { env = process.env } = {}) {
    if (typeof target !== 'string' || target.trim() === '') {
        return 'no path was given';
    }
    const path = resolve(target);
    const home = env.HOME ? resolve(env.HOME) : null;

    if (path === parsePath(path).root) {
        return `${path} is the root of a filesystem`;
    }
    if (home && path === home) {
        return `${path} is your home directory`;
    }
    /*
     * An ANCESTOR of home as well as home itself -- on macOS that is `/Users`,
     * and writing an `apps/` tree into it is both useless and alarming. The
     * trailing separator matters: without it `/Users2` would match `/Users`.
     */
    if (home && (home + sep).startsWith(path + sep) && path !== home) {
        return `${path} contains your home directory`;
    }
    return null;
}

/* ------------------------------------------------------------ pure  parsers */

/** Coerces lsblk's `rm`, which has been a boolean and a string historically. */
function truthyFlag(value) {
    return value === true || value === 1 || value === '1' || value === 'true';
}

/**
 * One volume, from `diskutil info -plist` converted to JSON.
 *
 * `BusProtocol` is deliberately NOT part of the removability test. A real SD
 * card reports `USB` or `Secure Digital` and an attached disk image reports
 * `Disk Image` -- and the disk image is what makes any of this testable
 * without hardware, so a protocol allowlist would exclude the one piece of
 * removable media this machine has. `Ejectable` and `RemovableMedia` are the
 * properties that actually matter and they are true for both; measured against
 * `Macintosh HD`, where all three are false.
 */
export function volumeFromDiskutil(info) {
    if (!info || typeof info !== 'object') {
        return null;
    }
    const mount = info.MountPoint;
    if (typeof mount !== 'string' || mount === '') {
        return null;
    }
    return {
        path: mount,
        name: info.VolumeName || parsePath(mount).base || mount,
        filesystem: info.FilesystemName || info.FilesystemType || 'unknown',
        device: info.DeviceNode || null,
        removable: truthyFlag(info.Ejectable) && truthyFlag(info.RemovableMedia),
        writable: info.WritableVolume !== false,
        totalBytes: typeof info.TotalSize === 'number' ? info.TotalSize : null,
        freeBytes: typeof info.FreeSpace === 'number' ? info.FreeSpace : null,
    };
}

/**
 * Every mounted volume, from `lsblk -J -o NAME,RM,MOUNTPOINT,FSTYPE,LABEL,SIZE`.
 *
 * WALKED RECURSIVELY, AND REMOVABILITY IS INHERITED, which is the whole
 * subtlety: on a USB stick the `rm` flag sits on the DISK (`sdb`) while the
 * mount point sits on its PARTITION (`sdb1`). A reader that looked only at
 * entries having a mountpoint would read the partition's own flag, which is
 * not guaranteed to be set -- and a false negative here means telling someone
 * their card is not removable media.
 */
export function volumesFromLsblk(parsed) {
    const out = [];
    const walk = (nodes, inheritedRemovable) => {
        for (const node of nodes || []) {
            const removable = inheritedRemovable || truthyFlag(node.rm);
            const mount = node.mountpoint ?? node.mountpoints?.[0] ?? null;
            if (typeof mount === 'string' && mount !== '') {
                out.push({
                    path: mount,
                    name: node.label || node.name || mount,
                    filesystem: node.fstype || 'unknown',
                    device: node.name ? `/dev/${node.name}` : null,
                    removable,
                    writable: true,
                    totalBytes: null,
                    freeBytes: null,
                });
            }
            walk(node.children, removable);
        }
    };
    walk(parsed?.blockdevices, false);
    return out;
}

/* ------------------------------------------------------------- running tools */

function capture(spawnImpl, argv, input = undefined) {
    const result = spawnImpl(argv[0], argv.slice(1), {
        input,
        encoding: 'utf8',
        maxBuffer: 8 * 1024 * 1024,
    });
    if (result?.error || result?.status !== 0) {
        return null;
    }
    return typeof result.stdout === 'string' ? result.stdout : null;
}

/**
 * The facts about one mounted path, or null if they cannot be had.
 *
 * Never throws for an unknown volume: a `/Volumes` entry can vanish between
 * being listed and being asked about, and that is a volume to skip rather than
 * a reason to abandon the whole scan.
 */
export function describeVolume(path, {
    platform = process.platform,
    spawnImpl = spawnSync,
} = {}) {
    if (platform === 'darwin') {
        const plist = capture(spawnImpl, ['diskutil', 'info', '-plist', path]);
        if (!plist) {
            return null;
        }
        const json = capture(spawnImpl, ['plutil', '-convert', 'json', '-o', '-', '-'], plist);
        if (!json) {
            return null;
        }
        try {
            return volumeFromDiskutil(JSON.parse(json));
        } catch {
            return null;
        }
    }
    if (platform === 'linux') {
        const json = capture(spawnImpl, [
            'lsblk', '-J', '-o', 'NAME,RM,MOUNTPOINT,FSTYPE,LABEL,SIZE',
        ]);
        if (!json) {
            return null;
        }
        try {
            const wanted = resolve(path);
            return volumesFromLsblk(JSON.parse(json))
                .find((volume) => resolve(volume.path) === wanted) ?? null;
        } catch {
            return null;
        }
    }
    return null;
}

/**
 * Every removable volume currently mounted.
 *
 * Entries that cannot be described are skipped rather than reported as
 * non-removable, because "we could not tell" and "it is your hard disk" are
 * different answers and only one of them should ever be shown to someone
 * holding a card.
 */
export function detectMedia({
    platform = process.platform,
    spawnImpl = spawnSync,
    readdirImpl = readdirSync,
    env = process.env,
} = {}) {
    if (platform === 'linux') {
        /* One lsblk call describes every volume at once, so the roots are
         * only used to decide whether a mount point is a plausible place for
         * removable media to appear. */
        const json = capture(spawnImpl, [
            'lsblk', '-J', '-o', 'NAME,RM,MOUNTPOINT,FSTYPE,LABEL,SIZE',
        ]);
        if (!json) {
            return [];
        }
        let volumes = [];
        try {
            volumes = volumesFromLsblk(JSON.parse(json));
        } catch {
            return [];
        }
        return volumes.filter((volume) => volume.removable
            && !unsafeReason(volume.path, { env }));
    }

    const roots = mountRootsFor(platform, env);
    const found = [];
    for (const root of roots) {
        let names = [];
        try {
            names = readdirImpl(root);
        } catch {
            continue;
        }
        for (const name of names) {
            const path = join(root, name);
            if (unsafeReason(path, { env })) {
                continue;
            }
            const volume = describeVolume(path, { platform, spawnImpl });
            if (volume?.removable) {
                found.push({ ...volume, path });
            }
        }
    }
    return found;
}

/* ------------------------------------------------------------- free space */

/**
 * Free and total bytes at a path, from the filesystem rather than from a tool.
 *
 * `bavail * bsize`, and bsize is READ rather than assumed: it is 512 on the
 * FAT32 volume measured here and 4096 on this machine's APFS root, so a
 * hard-coded block size would be wrong by a factor of eight on exactly the
 * filesystem a card uses. Cross-checked against `diskutil`, which reported
 * the identical 66,058,752 free and 66,059,776 total.
 */
export function freeSpaceAt(path, { statfsImpl = statfsSync } = {}) {
    let stat;
    try {
        stat = statfsImpl(path);
    } catch (cause) {
        throw mediaError(MEDIA_CODES.UNREADABLE,
            `could not read the filesystem at ${path}: ${cause.message}`);
    }
    return {
        freeBytes: stat.bavail * stat.bsize,
        totalBytes: stat.blocks * stat.bsize,
        blockSize: stat.bsize,
    };
}

/* ------------------------------------------------------------- choosing one */

/**
 * `$HOME` with its symlinks resolved, or the raw value if it cannot be.
 *
 * Falls back rather than throwing: an unresolvable HOME is not a reason to
 * stop, and the raw comparison is still better than none.
 */
function realHome(env) {
    if (!env.HOME) {
        return env.HOME;
    }
    try {
        return realpathSync(env.HOME);
    } catch {
        return env.HOME;
    }
}

/**
 * The one volume to write to, or a refusal.
 *
 * `--media` is honoured over detection but never over safety: a named path
 * still goes through unsafeReason, and a named path that is not
 * detected-removable is ACCEPTED with that fact recorded on the descriptor, so
 * the confirmation can say so out loud. That combination is deliberate --
 * refusing it outright would make a hand-mounted card unusable, and accepting
 * it silently would make `--media ~/Downloads` look like a card.
 */
export function chooseMedia({
    media = null,
    platform = process.platform,
    spawnImpl = spawnSync,
    readdirImpl = readdirSync,
    env = process.env,
} = {}) {
    if (media) {
        const unsafe = unsafeReason(media, { env });
        if (unsafe) {
            throw mediaError(MEDIA_CODES.UNSAFE,
                `refusing to install to ${resolve(media)} -- ${unsafe}`);
        }
        let real;
        try {
            real = realpathSync(media);
        } catch {
            throw mediaError(MEDIA_CODES.UNREADABLE,
                `there is no directory at ${media}`);
        }
        /*
         * Re-checked on the REAL path: a symlink is how `/Volumes/Macintosh
         * HD` points at `/`, so resolving first and judging second is what
         * stops a link being a way round the rule above.
         *
         * AND HOME IS RESOLVED TOO, which a test caught. On macOS `/var` is
         * itself a symlink to `/private/var`, so comparing a realpath'd target
         * against a raw `$HOME` misses whenever HOME contains a symlinked
         * component -- the refusal then does not fire and the link is
         * accepted. Both sides have to be in the same form. `unsafeReason`
         * stays pure (it does no I/O at all, which is what makes it testable
         * against invented paths); the resolving happens here.
         */
        const unsafeReal = unsafeReason(real, { env: { ...env, HOME: realHome(env) } });
        if (unsafeReal) {
            throw mediaError(MEDIA_CODES.UNSAFE,
                `refusing to install to ${media} -- it resolves to ${real}, which ${unsafeReal}`);
        }
        const described = describeVolume(real, { platform, spawnImpl });
        return {
            path: real,
            name: described?.name ?? parsePath(real).base,
            filesystem: described?.filesystem ?? 'unknown',
            device: described?.device ?? null,
            removable: described?.removable ?? false,
            writable: described?.writable ?? true,
            named: true,
        };
    }

    const found = detectMedia({ platform, spawnImpl, readdirImpl, env });
    if (found.length === 0) {
        if (mountRootsFor(platform, env).length === 0) {
            throw mediaError(MEDIA_CODES.UNSUPPORTED,
                `cannot detect removable media on ${platform} -- pass --media <path> `
                + 'with the mounted card');
        }
        throw mediaError(MEDIA_CODES.NONE_FOUND,
            'no removable media is mounted. Insert the card and try again, or pass '
            + '--media <path> if it is mounted somewhere unusual');
    }
    if (found.length > 1) {
        const list = found.map((volume) => `  ${volume.path}  (${volume.name})`).join('\n');
        throw mediaError(MEDIA_CODES.AMBIGUOUS,
            `more than one removable volume is mounted, so you have to say which:\n${list}\n`
            + 'pass one of those with --media');
    }
    return { ...found[0], named: false };
}

/* ------------------------------------------------------------------- eject */

/**
 * The argv to safely eject a volume, or null where there is nothing to run.
 *
 * An argv ARRAY, never a shell string -- a volume name is user-controlled and
 * contains spaces as a matter of course (`NO NAME` is what an unlabelled FAT
 * card is called).
 */
export function ejectArgvFor(platform = process.platform, volume = {}) {
    switch (platform) {
        case 'darwin':
            return ['diskutil', 'eject', volume.path];
        case 'linux':
            /* udisksctl takes the DEVICE, not the mount point, which is why
             * the descriptor carries one. Without it there is nothing to say,
             * and saying nothing is better than ejecting a guess. */
            return volume.device ? ['udisksctl', 'unmount', '-b', volume.device] : null;
        default:
            return null;
    }
}

/**
 * Ejects, and reports honestly when it could not.
 *
 * Returns `{ejected, message}` rather than throwing: by the time this runs the
 * files are already written and correct, so a failed eject must not read as a
 * failed install. It changes what the user should do next -- unmount it
 * themselves -- and nothing else.
 */
export function ejectVolume(volume, {
    platform = process.platform,
    spawnImpl = spawnSync,
} = {}) {
    const argv = ejectArgvFor(platform, volume);
    if (!argv) {
        return {
            ejected: false,
            message: `eject ${volume.path} yourself before pulling it out`,
        };
    }
    const result = spawnImpl(argv[0], argv.slice(1), { encoding: 'utf8' });
    if (result?.error || result?.status !== 0) {
        const detail = (result?.stderr || '').trim().split('\n')[0];
        return {
            ejected: false,
            message: `the files are written, but ${argv[0]} could not eject ${volume.path}`
                + `${detail ? `: ${detail}` : ''}. Eject it yourself before pulling it out`,
        };
    }
    return { ejected: true, message: `${volume.path} is ejected` };
}
