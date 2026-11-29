/*
 * zip.js -- a ZIP writer, because "Download source" needs one and nothing
 * here may be a dependency.
 *
 * WHY THIS EXISTS AT ALL. The only zip in this repo is
 * `scripts/package-sd.sh:478`, which shells out to the system `zip(1)` and
 * `die`s if it is absent. That is right for a packaging script and wrong for
 * an HTTP route: no route in server/ spawns a process, and the two that come
 * closest -- the build legs -- are queued jobs with a log file, not a
 * request/response. A download should not need Docker, a queue slot, or a
 * binary that may not be in the image.
 *
 * So it is written here, which is the choice `public/qr.js` made for QR codes
 * and `server/yaml.js` made for YAML, both for the same stated reason: "npm
 * is network-blocked on the machine this is built on, `make test` runs with
 * nothing installed, and a dozen endpoints do not justify a dependency tree."
 *
 * IT IS ONLY AS MUCH ZIP AS IS NEEDED, and that is deliberate. One method
 * (deflate), no encryption, no zip64, no directory entries, no extra fields,
 * no multi-disk. The two things that make a zip writer hard -- the data
 * descriptor dance for streamed sizes, and zip64 for >4 GiB -- are both
 * avoided by buffering each file first, which is fine for a source tree
 * measured in hundreds of kilobytes and would not be for a video.
 *
 * `zlib.crc32` and `deflateRawSync` are Node builtins, so the two things
 * actually worth getting wrong -- the checksum and the compression -- are not
 * written here either.
 *
 * THE ORACLE IS `unzip`, NOT THIS FILE'S OWN READER. test/server/zip.test.js
 * writes an archive and then extracts it with the system `unzip`, because a
 * writer checked by a reader from the same head is two halves of one
 * misunderstanding. `unzip -t` and a byte comparison of the extracted files
 * is a judge this code cannot talk round.
 */

import { crc32, deflateRawSync } from 'node:zlib';

/* PKZIP's four signatures, as little-endian u32s. Named because a wrong one
 * produces a file that some tools open and others do not, which is the worst
 * way to find out. */
const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;

/** Deflate. The only method here; 0 (stored) is written when it is smaller. */
const METHOD_DEFLATE = 8;
const METHOD_STORE = 0;

/*
 * 2.0, which is what "deflate was used" means in this field, and the lowest
 * version that may be claimed for it. Claiming less makes a reader refuse;
 * claiming more makes it demand features that are not here.
 */
const VERSION_NEEDED = 20;

/*
 * Bit 11 of the general-purpose flags: the name and comment are UTF-8.
 *
 * Set unconditionally rather than only for non-ASCII names. The alternative
 * is a per-entry decision about whether a name "needs" it, and a flag that is
 * right for twenty files and wrong for the twenty-first is worse than one
 * that is simply always true -- ASCII is valid UTF-8, so the claim is never
 * false.
 */
const FLAG_UTF8 = 0x0800;

/*
 * The DOS timestamp every entry carries: 1980-01-01 00:00:00, the earliest
 * the format can express.
 *
 * FIXED, NOT THE CLOCK, AND THAT IS THE POINT. Two downloads of an unchanged
 * game produce byte-identical archives, so a caller can checksum one, and the
 * test can assert a literal length rather than "about this many bytes". A
 * real mtime would make this file's own test unreproducible and would leak
 * when the server happened to read the directory -- neither of which a reader
 * of somebody's game source has any use for.
 */
const DOS_TIME = 0;
const DOS_DATE = 0x0021;

/**
 * One entry's bytes, compressed if that helps.
 *
 * Deflate on an already-compressed or very short file can be LARGER than the
 * input; storing it instead is both smaller and faster to read, and the
 * format exists to allow exactly that per entry.
 */
function compress(bytes) {
    if (bytes.length === 0) {
        /* deflateRaw of nothing is two bytes of nothing. Store it. */
        return { method: METHOD_STORE, body: bytes };
    }
    const deflated = deflateRawSync(bytes, { level: 9 });
    return deflated.length < bytes.length
        ? { method: METHOD_DEFLATE, body: deflated }
        : { method: METHOD_STORE, body: bytes };
}

/**
 * A ZIP archive of the given entries, as one Buffer.
 *
 * @param {Array<{path: string, bytes: Buffer|string}>} entries
 *   `path` is the name INSIDE the archive, always `/`-separated regardless of
 *   the host, because that is what the format says and what every extractor
 *   expects. A caller that passes a Windows separator gets it rejected rather
 *   than silently producing an archive with a backslash in a filename.
 * @returns {Buffer}
 */
export function zipSync(entries) {
    if (!Array.isArray(entries)) {
        throw new TypeError('zipSync takes an array of {path, bytes}');
    }

    const seen = new Set();
    const locals = [];
    const centrals = [];
    let offset = 0;

    for (const entry of entries) {
        const name = entry?.path;
        if (typeof name !== 'string' || name === '') {
            throw new TypeError('every zip entry needs a path');
        }
        if (name.includes('\\')) {
            /* Refused rather than translated: a backslash is a separator on
             * one machine and a legal filename character on another, which is
             * the mismatch server/manifest.js refuses for the same reason. */
            throw new TypeError(`zip paths use "/", not "\\": ${name}`);
        }
        if (name.startsWith('/') || name.includes('..')) {
            /* A zip that extracts outside its own directory is the oldest
             * trick there is. The callers here build their own paths, so this
             * is a backstop rather than the guard -- but a backstop that
             * throws is worth more than a comment saying it cannot happen. */
            throw new TypeError(`zip paths must be relative and plain: ${name}`);
        }
        if (seen.has(name)) {
            /* Two entries with one name is a legal archive and a useless one:
             * which file you get on extraction depends on the extractor. */
            throw new TypeError(`${name} appears twice in the archive`);
        }
        seen.add(name);

        const bytes = Buffer.isBuffer(entry.bytes)
            ? entry.bytes
            : Buffer.from(String(entry.bytes ?? ''), 'utf8');
        const nameBytes = Buffer.from(name, 'utf8');
        const { method, body } = compress(bytes);
        const sum = crc32(bytes);

        const local = Buffer.alloc(30);
        local.writeUInt32LE(SIG_LOCAL, 0);
        local.writeUInt16LE(VERSION_NEEDED, 4);
        local.writeUInt16LE(FLAG_UTF8, 6);
        local.writeUInt16LE(method, 8);
        local.writeUInt16LE(DOS_TIME, 10);
        local.writeUInt16LE(DOS_DATE, 12);
        local.writeUInt32LE(sum, 14);
        local.writeUInt32LE(body.length, 18);
        local.writeUInt32LE(bytes.length, 22);
        local.writeUInt16LE(nameBytes.length, 26);
        local.writeUInt16LE(0, 28);
        locals.push(local, nameBytes, body);

        const central = Buffer.alloc(46);
        central.writeUInt32LE(SIG_CENTRAL, 0);
        /* Version made by: 2.0, and 0 for the "MS-DOS / FAT" host, which is
         * what every writer claims for a portable archive. A unix host byte
         * would invite readers to look for unix permissions that are not
         * there. */
        central.writeUInt16LE(VERSION_NEEDED, 4);
        central.writeUInt16LE(VERSION_NEEDED, 6);
        central.writeUInt16LE(FLAG_UTF8, 8);
        central.writeUInt16LE(method, 10);
        central.writeUInt16LE(DOS_TIME, 12);
        central.writeUInt16LE(DOS_DATE, 14);
        central.writeUInt32LE(sum, 16);
        central.writeUInt32LE(body.length, 20);
        central.writeUInt32LE(bytes.length, 24);
        central.writeUInt16LE(nameBytes.length, 28);
        central.writeUInt16LE(0, 30);
        central.writeUInt16LE(0, 32);
        central.writeUInt16LE(0, 34);
        central.writeUInt16LE(0, 36);
        central.writeUInt32LE(0, 38);
        central.writeUInt32LE(offset, 42);
        centrals.push(central, nameBytes);

        offset += local.length + nameBytes.length + body.length;
    }

    const directory = Buffer.concat(centrals);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(SIG_EOCD, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(seen.size, 8);
    end.writeUInt16LE(seen.size, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(offset, 16);
    end.writeUInt16LE(0, 20);

    return Buffer.concat([...locals, directory, end]);
}
