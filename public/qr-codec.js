/*
 * qr-codec.js -- the arithmetic half of the QR encoder: bytes to codewords.
 *
 * Split from qr.js on a real seam rather than to hit a line count. Everything
 * here is finite-field arithmetic and table lookup -- GF(256), Reed-Solomon,
 * the version table, the bit stream, the BCH fields -- and it has no idea a
 * QR code is a square. qr.js is the geometry: where a module goes, which mask
 * wins, what the SVG says. The two halves fail in completely different ways
 * and are read for completely different reasons.
 *
 * See qr.js for why this exists at all rather than being a dependency.
 */

/* ---- GF(256), the field Reed-Solomon lives in ---- */

/*
 * Primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 = 0x11D, which is the one QR
 * specifies. Tables rather than repeated multiplication: the encoder
 * multiplies a few thousand times per code and this is 512 bytes.
 */
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i += 1) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) {
        x ^= 0x11d;
    }
}
for (let i = 255; i < 512; i += 1) {
    EXP[i] = EXP[i - 255];
}

function gfMul(a, b) {
    if (a === 0 || b === 0) {
        return 0;
    }
    return EXP[LOG[a] + LOG[b]];
}

/*
 * The generator polynomial for `count` error-correction codewords:
 * (x - a^0)(x - a^1)...(x - a^(count-1)), coefficients high-order first.
 */
function generatorPoly(count) {
    let poly = [1];
    for (let i = 0; i < count; i += 1) {
        const next = new Array(poly.length + 1).fill(0);
        for (let j = 0; j < poly.length; j += 1) {
            next[j] ^= poly[j];
            next[j + 1] ^= gfMul(poly[j], EXP[i]);
        }
        poly = next;
    }
    return poly;
}

/** The `count` EC codewords for one block of data codewords. */
function ecCodewords(data, count) {
    const gen = generatorPoly(count);
    const remainder = new Array(count).fill(0);

    for (const byte of data) {
        const factor = byte ^ remainder[0];
        remainder.shift();
        remainder.push(0);
        for (let i = 0; i < count; i += 1) {
            remainder[i] ^= gfMul(gen[i + 1], factor);
        }
    }
    return remainder;
}

/* ---- the version tables, level M only ---- */

/*
 * Per version: total codewords, EC codewords per block, and the two block
 * groups (count and data codewords each). Transcribed from ISO/IEC 18004
 * table 9 rather than recalled -- and every row is checked against the total
 * by a test, because a wrong row produces a code that encodes cleanly and
 * cannot be read.
 */
const VERSIONS = [
    /* ver, total, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data */
    [1, 26, 10, 1, 16, 0, 0],
    [2, 44, 16, 1, 28, 0, 0],
    [3, 70, 26, 1, 44, 0, 0],
    [4, 100, 18, 2, 32, 0, 0],
    [5, 134, 24, 2, 43, 0, 0],
    [6, 172, 16, 4, 27, 0, 0],
    [7, 196, 18, 4, 31, 0, 0],
    [8, 242, 22, 2, 38, 2, 39],
    [9, 292, 22, 3, 36, 2, 37],
    [10, 346, 26, 4, 43, 1, 44],
];

export const MAX_VERSION = 10;

export class QrError extends Error {}

export function versionInfo(version) {
    const row = VERSIONS[version - 1];
    return {
        version,
        total: row[1],
        ecPerBlock: row[2],
        groups: [{ blocks: row[3], data: row[4] }, { blocks: row[5], data: row[6] }]
            .filter((group) => group.blocks > 0),
    };
}

export const dataCodewords = (info) =>
    info.groups.reduce((sum, group) => sum + group.blocks * group.data, 0);

/*
 * The character count field is 8 bits up to version 9 and 16 bits from 10.
 * Getting this wrong is the classic byte-mode bug: it encodes, and it decodes
 * as garbage from the first character.
 */
export const countBits = (version) => (version < 10 ? 8 : 16);

/** The smallest version that fits `length` bytes at level M. */
export function smallestVersion(length) {
    for (let version = 1; version <= MAX_VERSION; version += 1) {
        const info = versionInfo(version);
        const capacity = dataCodewords(info) - 1 - Math.ceil(countBits(version) / 8);
        if (length <= capacity) {
            return info;
        }
    }
    throw new QrError(
        `${length} bytes is more than a version ${MAX_VERSION} code holds at level M`,
    );
}

/* ---- bits in, codewords out ---- */

export function toBytes(text) {
    /* UTF-8, which is what byte mode means in practice and what every reader
     * assumes when the ECI header is absent. */
    return Array.from(new TextEncoder().encode(String(text)));
}

export function encodeData(bytes, info) {
    const bits = [];
    const push = (value, width) => {
        for (let i = width - 1; i >= 0; i -= 1) {
            bits.push((value >> i) & 1);
        }
    };

    push(0b0100, 4); /* byte mode */
    push(bytes.length, countBits(info.version));
    for (const byte of bytes) {
        push(byte, 8);
    }

    const capacity = dataCodewords(info) * 8;
    /* Terminator: four zero bits, or as many as are left. */
    push(0, Math.min(4, capacity - bits.length));
    while (bits.length % 8 !== 0) {
        bits.push(0);
    }

    const codewords = [];
    for (let i = 0; i < bits.length; i += 8) {
        codewords.push(bits.slice(i, i + 8).reduce((acc, bit) => (acc << 1) | bit, 0));
    }
    /* Pad bytes, alternating, as specified. Not zeros: a reader is entitled to
     * treat these two values as padding and some use them to sanity-check. */
    const PAD = [0xec, 0x11];
    while (codewords.length < dataCodewords(info)) {
        codewords.push(PAD[(codewords.length - dataCodewords(info)) % 2 === 0 ? 0 : 1]);
    }
    return codewords;
}

/*
 * Split into blocks, compute EC per block, then INTERLEAVE: one codeword from
 * each data block in turn, then one from each EC block in turn. The
 * interleave is the whole point of blocks -- it spreads a physical smudge
 * across several blocks so each stays inside its own correction budget.
 */
export function interleave(codewords, info) {
    const blocks = [];
    let at = 0;
    for (const group of info.groups) {
        for (let i = 0; i < group.blocks; i += 1) {
            const data = codewords.slice(at, at + group.data);
            at += group.data;
            blocks.push({ data, ec: ecCodewords(data, info.ecPerBlock) });
        }
    }

    const out = [];
    const longest = Math.max(...blocks.map((block) => block.data.length));
    for (let i = 0; i < longest; i += 1) {
        for (const block of blocks) {
            if (i < block.data.length) {
                out.push(block.data[i]);
            }
        }
    }
    for (let i = 0; i < info.ecPerBlock; i += 1) {
        for (const block of blocks) {
            out.push(block.ec[i]);
        }
    }
    return out;
}

/* ---- BCH, for the format and version fields ---- */

/*
 * Polynomial division over GF(2): reduce `value` modulo `generator`.
 *
 * `totalBits` is the width of the shifted value and `degree` the generator's
 * degree, so the loop clears exactly the bits above the remainder. Expressing
 * it as "clear bit i by XORing the generator aligned to i" rather than as a
 * bit count is what keeps the two call sites below from needing different
 * logic -- and getting this loop's bounds wrong is not a visible failure: it
 * produces a format string that is simply not one of the 32 a reader accepts,
 * which looks exactly like a QR code and scans as nothing.
 */
function bch(value, generator, totalBits, degree) {
    let remainder = value;
    for (let i = totalBits - 1; i >= degree; i -= 1) {
        if ((remainder >> i) & 1) {
            remainder ^= generator << (i - degree);
        }
    }
    return remainder;
}

/*
 * 15 bits: 5 of data (2 bits EC level, 3 bits mask) and 10 of BCH(15,5),
 * XORed with 0x5412 so an all-zero format is not all-zero on the symbol.
 * Level M is 0b00, so M with mask 0 is exactly the XOR constant.
 */
export function formatBits(mask) {
    const data = (0b00 << 3) | mask;
    const shifted = data << 10;
    return ((shifted | bch(shifted, 0b10100110111, 15, 10)) ^ 0b101010000010010);
}

/* 18 bits: 6 of version and 12 of BCH(18,6). No XOR. v7 and up only. */
export function versionBits(version) {
    const shifted = version << 12;
    return shifted | bch(shifted, 0b1111100100101, 18, 12);
}
