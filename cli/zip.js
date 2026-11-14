/*
 * zip.js -- reading a package archive, with no dependency.
 *
 * `forge install` has to expand a zip onto a card, and `cli/` may import Node
 * builtins and its own siblings ONLY (see cli/forge.js's header). `node:zlib`
 * gives the hard half for free -- `inflateRawSync` is exactly the raw DEFLATE
 * stream a zip stores -- so what is left is the container, which is small
 * enough to read honestly.
 *
 * ONLY WHAT AN INSTALLER NEEDS, and the omissions are deliberate rather than
 * a corner cut:
 *
 *   - **ZIP64 is REFUSED BY NAME, not implemented.** A package here is at
 *     most a few megabytes (the largest in dist/ is 827 KB) and ZIP64 starts
 *     at 4 GB, so the branch could never be exercised -- and an untested
 *     branch that parses offsets is worse than a sentence saying no.
 *   - **Encryption is refused.** Nothing here writes an encrypted zip.
 *   - Only methods 0 (stored) and 8 (deflate) are read, which is what `zip`
 *     produces for these files.
 *
 * THE SIZES COME FROM THE CENTRAL DIRECTORY, NEVER THE LOCAL HEADER, and that
 * is the one subtlety worth stating. When general-purpose bit 3 is set the
 * local header's sizes are written as zero and the real values follow the
 * data in a descriptor -- so a reader that trusts the local header gets zero
 * for every entry and silently extracts nothing. The central directory is
 * always authoritative. The local header is read for ONE thing: its own name
 * and extra-field lengths, which is the only way to know where the data
 * actually starts.
 *
 * public/zip.js is the browser twin of this file -- it cannot be shared,
 * because public/ and cli/ may not import each other -- and both are read
 * against the SAME archive, committed as base64 in test/fixtures/zip/ rather
 * than taken from dist/, which is gitignored: a test leaning on dist/ passes
 * here and finds nothing on a clean clone.
 */

import { inflateRawSync } from 'node:zlib';

export class ZipError extends Error {}

/* Signatures, little-endian. */
const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;

/* The End of Central Directory record is 22 bytes plus a comment of up to
 * 65535, so that is how far back a scan can need to go. */
const EOCD_MIN = 22;
const MAX_COMMENT = 0xffff;

/** Values that mean "the real one is in a ZIP64 field we do not read". */
const ZIP64_MARK_32 = 0xffffffff;
const ZIP64_MARK_16 = 0xffff;

export const METHOD_STORED = 0;
export const METHOD_DEFLATE = 8;

/**
 * Finds the End of Central Directory record.
 *
 * Scanned BACKWARDS, because the record sits at the very end of the file and
 * its signature can also occur by chance inside compressed data -- so the
 * last match is the only safe one to take.
 */
function findEndOfCentralDirectory(buf) {
    if (buf.length < EOCD_MIN) {
        throw new ZipError('that is too small to be a zip archive');
    }
    const earliest = Math.max(0, buf.length - EOCD_MIN - MAX_COMMENT);
    /*
     * A SIGNATURE ALONE IS NOT ENOUGH, so a candidate is checked for
     * self-consistency: in a real record the central directory ends exactly
     * where the record begins. Scanning backwards already handles a signature
     * buried in compressed data, but not one inside the archive COMMENT --
     * that sits AFTER the true record, so the backwards scan reaches it first
     * and then reports "truncated", which is both wrong and misdirecting.
     *
     * The first match is kept as a fallback rather than discarded, so an
     * archive that is genuinely odd still reaches the refusal that names its
     * oddity -- a ZIP64 record holds 0xffffffff here and would never be
     * self-consistent, and "that archive is ZIP64" is far more use than "that
     * is not a zip archive".
     */
    let fallback = -1;
    for (let at = buf.length - EOCD_MIN; at >= earliest; at -= 1) {
        if (buf.readUInt32LE(at) !== SIG_EOCD) {
            continue;
        }
        if (fallback < 0) {
            fallback = at;
        }
        if (buf.readUInt32LE(at + 16) + buf.readUInt32LE(at + 12) === at) {
            return at;
        }
    }
    if (fallback >= 0) {
        return fallback;
    }
    throw new ZipError(
        'that is not a zip archive -- no end-of-central-directory record',
    );
}

/**
 * Every entry in an archive, from the central directory.
 *
 * Returns `{path, method, compressedSize, size, offset, isDirectory}` per
 * entry, in the order the archive lists them. `size` is the UNCOMPRESSED
 * length, which is what a free-space check has to use: the PS1 package is
 * 34,959 bytes compressed and 2,510,637 on disk, a ratio of nearly 72.
 *
 * @param {Buffer|Uint8Array} bytes the whole archive
 */
export function readEntries(bytes) {
    const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    const eocd = findEndOfCentralDirectory(buf);

    const count = buf.readUInt16LE(eocd + 10);
    const centralSize = buf.readUInt32LE(eocd + 12);
    const centralStart = buf.readUInt32LE(eocd + 16);

    if (count === ZIP64_MARK_16
        || centralSize === ZIP64_MARK_32
        || centralStart === ZIP64_MARK_32) {
        throw new ZipError(
            'that archive is ZIP64, which this does not read. A Retro Forge '
            + 'package is a few megabytes; something else produced this file.',
        );
    }
    if (centralStart + centralSize > buf.length) {
        throw new ZipError('that archive is truncated -- its directory runs past the end');
    }

    const entries = [];
    let at = centralStart;

    for (let n = 0; n < count; n += 1) {
        if (at + 46 > buf.length || buf.readUInt32LE(at) !== SIG_CENTRAL) {
            throw new ZipError(`that archive is damaged at entry ${n + 1} of ${count}`);
        }
        const flags = buf.readUInt16LE(at + 8);
        const method = buf.readUInt16LE(at + 10);
        const compressedSize = buf.readUInt32LE(at + 20);
        const size = buf.readUInt32LE(at + 24);
        const nameLength = buf.readUInt16LE(at + 28);
        const extraLength = buf.readUInt16LE(at + 30);
        const commentLength = buf.readUInt16LE(at + 32);
        const offset = buf.readUInt32LE(at + 42);

        /* Bit 0 is "encrypted". Refused rather than producing garbage. */
        if ((flags & 0x01) !== 0) {
            throw new ZipError('that archive is encrypted, which this does not read');
        }
        if (size === ZIP64_MARK_32 || compressedSize === ZIP64_MARK_32
            || offset === ZIP64_MARK_32) {
            throw new ZipError('that archive uses ZIP64 fields, which this does not read');
        }

        /*
         * UTF-8 regardless of bit 11. `zip` sets the flag when it needs to and
         * every name these packages carry is ASCII, so decoding as UTF-8 is
         * right in both cases and wrong in neither.
         */
        const path = buf.toString('utf8', at + 46, at + 46 + nameLength);

        entries.push({
            path,
            method,
            compressedSize,
            size,
            offset,
            /* A directory entry is recorded by its trailing slash. Archives
             * from package-sd.sh carry them; an installer makes the
             * directories anyway, so they are flagged rather than dropped. */
            isDirectory: path.endsWith('/'),
        });

        at += 46 + nameLength + extraLength + commentLength;
    }

    return entries;
}

/**
 * The bytes of one entry.
 *
 * The local header is read only for its own name and extra lengths -- those
 * differ from the central directory's and are the only way to find where the
 * data begins. Everything else comes from the entry the caller already has.
 */
export function readFile(bytes, entry) {
    const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);

    if (entry.offset + 30 > buf.length || buf.readUInt32LE(entry.offset) !== SIG_LOCAL) {
        throw new ZipError(`"${entry.path}" is not where the archive says it is`);
    }
    const nameLength = buf.readUInt16LE(entry.offset + 26);
    const extraLength = buf.readUInt16LE(entry.offset + 28);
    const start = entry.offset + 30 + nameLength + extraLength;
    const end = start + entry.compressedSize;

    if (end > buf.length) {
        throw new ZipError(`"${entry.path}" runs past the end of the archive`);
    }
    const raw = buf.subarray(start, end);

    if (entry.method === METHOD_STORED) {
        if (raw.length !== entry.size) {
            throw new ZipError(
                `"${entry.path}" is stored but its two lengths disagree `
                + `(${raw.length} and ${entry.size})`,
            );
        }
        return Buffer.from(raw);
    }
    if (entry.method !== METHOD_DEFLATE) {
        throw new ZipError(
            `"${entry.path}" uses compression method ${entry.method}, `
            + 'which this does not read (stored and deflate only)',
        );
    }

    let out;
    try {
        out = inflateRawSync(raw);
    } catch (cause) {
        throw new ZipError(`"${entry.path}" could not be decompressed: ${cause.message}`);
    }
    /*
     * The length is CHECKED, not assumed. A truncated archive can still
     * inflate to something plausible, and writing a short boot.dol onto a
     * card produces a console that does nothing with no explanation.
     */
    if (out.length !== entry.size) {
        throw new ZipError(
            `"${entry.path}" expanded to ${out.length} bytes, not the `
            + `${entry.size} the archive declares`,
        );
    }
    return out;
}

/** Total uncompressed bytes -- what a free-space check must compare against. */
export const totalSize = (entries) => entries
    .filter((entry) => !entry.isDirectory)
    .reduce((sum, entry) => sum + entry.size, 0);
