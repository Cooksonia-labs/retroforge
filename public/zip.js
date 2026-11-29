/*
 * zip.js -- reading a package archive in the browser, with no dependency.
 *
 * The twin of cli/zip.js. They cannot share code: public/ is served to a
 * browser and cli/ is published as an npm package that may import Node
 * builtins and its own siblings only, so neither can import the other. They
 * are therefore kept deliberately identical in behaviour -- SAME entry fields,
 * SAME refusals, SAME message strings -- and test/public/zip-agree.test.js
 * runs both over one real archive and fails if they diverge.
 *
 * The container parsing is the same as the Node side's and the reasoning for
 * every omission is written out there rather than repeated here: ZIP64 refused
 * by name, encryption refused, stored and deflate only, and sizes taken from
 * the central directory because a bit-3 local header holds zeros.
 *
 * TWO THINGS GENUINELY DIFFER, and both are forced by the platform:
 *
 *   1. **readFile is ASYNC here.** `DecompressionStream` is a stream, so there
 *      is no browser equivalent of `inflateRawSync`. Callers await it.
 *   2. **The decompression-failure message carries the platform's own text**,
 *      because zlib and DecompressionStream word a bad stream differently.
 *      Everything up to the colon is identical, and the agreement test pins
 *      that prefix rather than pretending the whole string can match.
 *
 * `deflate-raw` is the right mode and not `deflate`: a zip entry stores a bare
 * DEFLATE stream with no zlib wrapper, which is also why the Node side uses
 * inflateRaw rather than inflate.
 */

export class ZipError extends Error {}

/* Signatures, little-endian. */
const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;

const EOCD_MIN = 22;
const MAX_COMMENT = 0xffff;

const ZIP64_MARK_32 = 0xffffffff;
const ZIP64_MARK_16 = 0xffff;

export const METHOD_STORED = 0;
export const METHOD_DEFLATE = 8;

/** A Uint8Array view over whatever the caller passed. */
function asBytes(bytes) {
    if (bytes instanceof Uint8Array) {
        return bytes;
    }
    if (bytes instanceof ArrayBuffer) {
        return new Uint8Array(bytes);
    }
    throw new ZipError('that is not a byte array');
}

/* No Buffer in a browser, so little-endian reads go through a DataView. One
 * view over the whole buffer, reused -- constructing one per field would be
 * thousands of objects for a large central directory. */
function viewOf(bytes) {
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/**
 * Finds the End of Central Directory record.
 *
 * Scanned BACKWARDS. The record is at the end of the file and its four-byte
 * signature can also occur inside compressed data, so the last match is the
 * only safe one to take -- a forward scan parses an offset table out of
 * somebody's game.
 */
function findEndOfCentralDirectory(bytes, view) {
    if (bytes.length < EOCD_MIN) {
        throw new ZipError('that is too small to be a zip archive');
    }
    const earliest = Math.max(0, bytes.length - EOCD_MIN - MAX_COMMENT);
    /*
     * A SIGNATURE ALONE IS NOT ENOUGH -- a candidate must be self-consistent
     * (the central directory ends exactly where the record begins), because a
     * signature inside the archive COMMENT sits after the true record and a
     * backwards scan reaches it first. The first match is kept as a fallback
     * so a genuinely odd archive still reaches the refusal that names it.
     * cli/zip.js carries the full reasoning and must stay identical.
     */
    let fallback = -1;
    for (let at = bytes.length - EOCD_MIN; at >= earliest; at -= 1) {
        if (view.getUint32(at, true) !== SIG_EOCD) {
            continue;
        }
        if (fallback < 0) {
            fallback = at;
        }
        if (view.getUint32(at + 16, true) + view.getUint32(at + 12, true) === at) {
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
 * `size` is the UNCOMPRESSED length, which is what a space check has to use:
 * the PS1 package is 34,959 bytes compressed and 2,510,637 on disk.
 *
 * Synchronous, because nothing here is compressed -- only readFile needs to
 * await anything.
 *
 * @param {Uint8Array|ArrayBuffer} bytes the whole archive
 */
export function readEntries(bytes) {
    const buf = asBytes(bytes);
    const view = viewOf(buf);
    const eocd = findEndOfCentralDirectory(buf, view);

    const count = view.getUint16(eocd + 10, true);
    const centralSize = view.getUint32(eocd + 12, true);
    const centralStart = view.getUint32(eocd + 16, true);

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

    const names = new TextDecoder('utf-8');
    const entries = [];
    let at = centralStart;

    for (let n = 0; n < count; n += 1) {
        if (at + 46 > buf.length || view.getUint32(at, true) !== SIG_CENTRAL) {
            throw new ZipError(`that archive is damaged at entry ${n + 1} of ${count}`);
        }
        const flags = view.getUint16(at + 8, true);
        const method = view.getUint16(at + 10, true);
        const compressedSize = view.getUint32(at + 20, true);
        const size = view.getUint32(at + 24, true);
        const nameLength = view.getUint16(at + 28, true);
        const extraLength = view.getUint16(at + 30, true);
        const commentLength = view.getUint16(at + 32, true);
        const offset = view.getUint32(at + 42, true);

        if ((flags & 0x01) !== 0) {
            throw new ZipError('that archive is encrypted, which this does not read');
        }
        if (size === ZIP64_MARK_32 || compressedSize === ZIP64_MARK_32
            || offset === ZIP64_MARK_32) {
            throw new ZipError('that archive uses ZIP64 fields, which this does not read');
        }

        /* UTF-8 regardless of bit 11, for the reason the Node side records. */
        const path = names.decode(buf.subarray(at + 46, at + 46 + nameLength));

        entries.push({
            path,
            method,
            compressedSize,
            size,
            offset,
            isDirectory: path.endsWith('/'),
        });

        at += 46 + nameLength + extraLength + commentLength;
    }

    return entries;
}

/**
 * Inflates a raw DEFLATE stream.
 *
 * THE WRITE IS NOT AWAITED BEFORE READING, AND THAT IS NOT AN OVERSIGHT.
 * `DecompressionStream`'s writable side applies backpressure, so the obvious
 * form --
 *
 *     await writer.write(raw); await writer.close();   // then read
 *
 * -- never resolves once the input passes the internal queue. Measured on this
 * machine: fine at 16 KB, DEADLOCKED at 64 KB and at every size above it,
 * including the 2,510,637 bytes a PS1 package expands to and the megabyte-plus
 * of a Wii boot.dol. So it would have hung on essentially every real file, and
 * hung silently -- a progress bar that never finishes, with no error to show.
 * The fix is to start draining the readable side first and await the write
 * afterwards.
 */
async function inflateRaw(raw) {
    const stream = new DecompressionStream('deflate-raw');
    const writer = stream.writable.getWriter();
    /* Started, deliberately not awaited -- see above. */
    const writing = writer.write(raw).then(() => writer.close());
    /*
     * AND ITS REJECTION IS OBSERVED IMMEDIATELY, which is the other half of
     * not awaiting it. On a corrupt stream the READER is what throws, so the
     * `await writing` below is never reached -- leaving a rejected promise
     * with no handler, which the browser reports as an unhandledRejection the
     * caller cannot catch. The read's error is the one worth showing (it names
     * the file), so this handler only marks the write as watched; `await
     * writing` still surfaces a write-side failure when the read was clean.
     */
    writing.catch(() => {});

    const reader = stream.readable.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
        /* eslint-disable-next-line no-await-in-loop -- a stream is sequential */
        const { done, value } = await reader.read();
        if (done) {
            break;
        }
        chunks.push(value);
        total += value.length;
    }
    await writing;

    const out = new Uint8Array(total);
    let at = 0;
    for (const chunk of chunks) {
        out.set(chunk, at);
        at += chunk.length;
    }
    return out;
}

/**
 * The bytes of one entry, as a Uint8Array.
 *
 * ASYNC, unlike the Node side -- DecompressionStream has no sync form.
 *
 * The local header is read only for its own name and extra lengths, which
 * differ from the central directory's and are the only way to find where the
 * data begins. Every length comes from the entry the caller already has.
 */
export async function readFile(bytes, entry) {
    const buf = asBytes(bytes);
    const view = viewOf(buf);

    if (entry.offset + 30 > buf.length || view.getUint32(entry.offset, true) !== SIG_LOCAL) {
        throw new ZipError(`"${entry.path}" is not where the archive says it is`);
    }
    const nameLength = view.getUint16(entry.offset + 26, true);
    const extraLength = view.getUint16(entry.offset + 28, true);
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
        return raw.slice();
    }
    if (entry.method !== METHOD_DEFLATE) {
        throw new ZipError(
            `"${entry.path}" uses compression method ${entry.method}, `
            + 'which this does not read (stored and deflate only)',
        );
    }

    let out;
    try {
        out = await inflateRaw(raw);
    } catch (cause) {
        throw new ZipError(`"${entry.path}" could not be decompressed: ${cause.message}`);
    }
    /*
     * The length is CHECKED, not assumed. A truncated archive can still
     * inflate to something plausible, and writing a short boot.dol onto a card
     * produces a console that does nothing with no explanation.
     */
    if (out.length !== entry.size) {
        throw new ZipError(
            `"${entry.path}" expanded to ${out.length} bytes, not the `
            + `${entry.size} the archive declares`,
        );
    }
    return out;
}

/** Total uncompressed bytes -- what a space check must compare against. */
export const totalSize = (entries) => entries
    .filter((entry) => !entry.isDirectory)
    .reduce((sum, entry) => sum + entry.size, 0);
