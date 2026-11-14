/*
 * disc-verify.js -- reading a disc image before anybody burns it.
 *
 * Split out of cli/burn.js, which passed the ~500-line convention: burning and
 * verifying are separate concerns, and this half has no business knowing what
 * a burner is.
 *
 * WHY VERIFY AT ALL. A coaster is cheap and annoying; a coaster you only
 * discover in the console is worse, because it reads as a broken game. Three
 * failures all leave a file of plausible size -- a truncated download, a zip
 * renamed to .iso, and an image built for another console -- and each gets its
 * own refusal here.
 *
 * TWO FORMATS, DISPATCHED ON TARGET AND NOT SNIFFED. A Dreamcast disc is
 * ISO9660; a Wii disc is an encrypted partition structure with a header at
 * offset 0 and no `CD001` anywhere near sector 16. Running the ISO verifier
 * over a Wii image called a perfectly good disc a corrupt download, which
 * sends somebody to re-fetch a file that was already right -- so the console
 * chooses the verifier, and an unknown one is refused rather than guessed at.
 */

import { CliError } from './errors.js';

const SECTOR = 2048;

/** Named codes, so a script can branch without reading prose. */
export const DISC_CODES = Object.freeze({
    NOT_AN_ISO: 'burn_not_an_iso',
    NO_BOOT_FILE: 'burn_no_boot_file',
    TRUNCATED: 'burn_truncated',
    NOT_A_WII_DISC: 'burn_not_a_wii_disc',
    NOT_BURNABLE: 'burn_not_burnable',
});

const discError = (code, message) => new CliError(message, { code });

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
        throw discError(DISC_CODES.NOT_AN_ISO,
            `that image is ${buf.length} bytes, too small to be an ISO9660 disc`);
    }
    const pvd = SECTOR * 16;
    if (buf.subarray(pvd + 1, pvd + 6).toString('ascii') !== 'CD001') {
        throw discError(DISC_CODES.NOT_AN_ISO,
            'that file is not an ISO9660 image -- there is no CD001 signature where '
            + 'one has to be. Was the download interrupted?');
    }
    if (buf[pvd] !== 1) {
        throw discError(DISC_CODES.NOT_AN_ISO,
            `the volume descriptor at sector 16 is type ${buf[pvd]}, not a primary one`);
    }

    const declaredSectors = buf.readUInt32LE(pvd + 80);
    const actualSectors = Math.floor(buf.length / SECTOR);
    if (declaredSectors > actualSectors) {
        throw discError(DISC_CODES.TRUNCATED,
            `that image says it is ${declaredSectors} sectors and only ${actualSectors} `
            + 'are here. It is truncated -- download it again.');
    }

    const volumeId = buf.subarray(pvd + 40, pvd + 72).toString('ascii').trim();
    const rootExtent = buf.readUInt32LE(pvd + 156 + 2);
    const rootLength = buf.readUInt32LE(pvd + 156 + 10);
    if (rootExtent === 0 || (rootExtent + 1) * SECTOR > buf.length) {
        throw discError(DISC_CODES.NOT_AN_ISO,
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
        throw discError(DISC_CODES.NO_BOOT_FILE,
            'that image has no 1ST_READ.BIN in its root directory, so a Dreamcast '
            + `would find nothing to run. It holds: ${
                files.map((f) => f.name).join(', ') || '(nothing)'}`);
    }

    return { volumeId, sectors: declaredSectors, bytes: buf.length, files };
}

/**
 * A Wii or GameCube disc image, from its own header.
 *
 * NOT ISO9660, which is the whole reason this function exists. A Wii disc is
 * an encrypted, hash-tree'd partition structure with a disc header at offset
 * 0 -- there is no `CD001` anywhere near sector 16. Running the ISO verifier
 * over one produced
 *
 *     that file is not an ISO9660 image -- there is no CD001 signature
 *     where one has to be. Was the download interrupted?
 *
 * about a perfectly good image, which sends somebody to re-download a file
 * that was already correct. The fields are the ones docs/DISC-FINDINGS.md
 * measured on the real template: the magic word at 0x18, and no GameCube
 * magic at 0x1C.
 */
export function verifyWiiDisc(bytes) {
    const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    if (buf.length < 0x100) {
        throw discError(DISC_CODES.NOT_A_WII_DISC,
            `that image is ${buf.length} bytes, too small to hold a disc header`);
    }
    const magic = buf.readUInt32BE(0x18);
    if (magic !== 0x5d1c9ea3) {
        throw discError(DISC_CODES.NOT_A_WII_DISC,
            `that image has 0x${magic.toString(16).padStart(8, '0')} at offset 0x18, `
            + 'not the 0x5d1c9ea3 a Wii disc carries. It is not a Wii disc image.');
    }
    /* The game id and title, which are what a loader shows. Read so the
     * confirmation can name the disc rather than just its size. */
    const gameId = buf.subarray(0, 6).toString('ascii').replace(/\0+$/, '');
    const title = buf.subarray(0x20, 0x60).toString('ascii').replace(/\0.*$/, '').trim();
    return {
        volumeId: title || gameId,
        gameId,
        sectors: Math.floor(buf.length / SECTOR),
        bytes: buf.length,
        files: [{ name: gameId, size: buf.length }],
    };
}

/**
 * The right verifier for this console's disc.
 *
 * Dispatched on TARGET rather than sniffed from the bytes, because the
 * failure messages differ and a wrong one is worse than a generic one: told
 * "not an ISO9660 image", somebody re-downloads a file that was fine.
 */
export function verifyDiscImage(bytes, target) {
    if (target === 'dreamcast') {
        return verifyIsoImage(bytes);
    }
    if (target === 'wii' || target === 'gc') {
        return verifyWiiDisc(bytes);
    }
    throw discError(DISC_CODES.NOT_BURNABLE,
        `this does not know how to verify a disc for "${target}"`);
}
