/*
 * qr.js -- a QR encoder, because nothing here is allowed to be a dependency.
 *
 * CLAUDE.md: the front end is "plain HTML/CSS/JS" with no build step, and
 * "never introduce another language, framework or build step without asking".
 * There is also no QR tooling on this machine at all -- qrencode, zbarimg,
 * python-qrcode, segno and PIL are all absent -- so there was nothing to
 * generate these offline either. Hence: written from ISO/IEC 18004.
 *
 * DELIBERATELY NARROW. Byte mode, error correction level M, versions 1 to 10.
 * That is 213 bytes of payload at v10-M, against a longest plausible game URL
 * of about 70, and it keeps the version tables to ten rows instead of forty.
 * A wider encoder would be more code to be wrong in for capacity nothing here
 * will ever use.
 *
 * PURE AND STRING-ONLY. qrMatrix returns booleans and qrSvg returns a string;
 * neither touches the DOM. That is what lets test/public/qr.test.js import
 * this under `node --test`, which matters more than usual here: these are the
 * first lines in public/ with any automated coverage at all, and a QR code
 * that is subtly wrong looks exactly like one that is right. The test decodes
 * the symbol back with an independently written reader, and that is not
 * theatre -- it caught a BCH loop reducing the wrong bits, which produced a
 * format string no reader accepts and which every structural assertion in
 * the file was perfectly happy with.
 *
 * This file is the geometry. qr-codec.js is the arithmetic.
 */

import {
    MAX_VERSION,
    QrError,
    countBits,
    dataCodewords,
    encodeData,
    formatBits,
    interleave,
    smallestVersion,
    toBytes,
    versionBits,
    versionInfo,
} from './qr-codec.js';

/* Re-exported so a caller needs one import, not two: the split below is an
 * implementation detail of this module, not of its users. */
export { MAX_VERSION, QrError };

/* Which versions have alignment patterns, and where their centres sit. v1 has
 * none. Geometry, so it lives here rather than with the capacity tables. */
const ALIGNMENT = [
    [], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
    [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
];

/* ---- the symbol ---- */

function blankSymbol(size) {
    return {
        size,
        modules: Array.from({ length: size }, () => new Array(size).fill(false)),
        reserved: Array.from({ length: size }, () => new Array(size).fill(false)),
    };
}

function set(symbol, row, col, dark, reserve = true) {
    symbol.modules[row][col] = dark;
    if (reserve) {
        symbol.reserved[row][col] = true;
    }
}

/* A finder pattern plus the light separator along its inner edges. */
function placeFinder(symbol, row, col) {
    for (let r = -1; r <= 7; r += 1) {
        for (let c = -1; c <= 7; c += 1) {
            const y = row + r;
            const x = col + c;
            if (y < 0 || y >= symbol.size || x < 0 || x >= symbol.size) {
                continue;
            }
            const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
            /* Rings 0 and 1 dark, 2 light, 3 dark, outside light: the 7x7
             * pattern plus its separator in one expression. */
            set(symbol, y, x, ring !== 2 && ring <= 3);
        }
    }
}

function placePatterns(symbol, version) {
    const last = symbol.size - 7;
    placeFinder(symbol, 0, 0);
    placeFinder(symbol, 0, last);
    placeFinder(symbol, last, 0);

    /* Timing patterns: alternating, starting dark at index 6. */
    for (let i = 8; i < symbol.size - 8; i += 1) {
        const dark = i % 2 === 0;
        set(symbol, 6, i, dark);
        set(symbol, i, 6, dark);
    }

    /* Alignment patterns at every pair of centres, except the three that
     * would land on a finder. */
    const centres = ALIGNMENT[version];
    for (const row of centres) {
        for (const col of centres) {
            const onFinder = (row <= 8 && col <= 8)
                || (row <= 8 && col >= symbol.size - 9)
                || (row >= symbol.size - 9 && col <= 8);
            if (onFinder) {
                continue;
            }
            for (let r = -2; r <= 2; r += 1) {
                for (let c = -2; c <= 2; c += 1) {
                    const ring = Math.max(Math.abs(r), Math.abs(c));
                    set(symbol, row + r, col + c, ring !== 1);
                }
            }
        }
    }

    /* The dark module, and the reserved format strips around it. */
    set(symbol, 4 * version + 9, 8, true);
    for (let i = 0; i <= 8; i += 1) {
        if (!symbol.reserved[8][i]) set(symbol, 8, i, false);
        if (!symbol.reserved[i][8]) set(symbol, i, 8, false);
    }
    for (let i = 0; i < 8; i += 1) {
        if (!symbol.reserved[8][symbol.size - 1 - i]) set(symbol, 8, symbol.size - 1 - i, false);
        if (!symbol.reserved[symbol.size - 1 - i][8]) set(symbol, symbol.size - 1 - i, 8, false);
    }

    if (version >= 7) {
        for (let i = 0; i < 18; i += 1) {
            const r = Math.floor(i / 3);
            const c = i % 3;
            set(symbol, symbol.size - 11 + c, r, false);
            set(symbol, r, symbol.size - 11 + c, false);
        }
    }
}

/*
 * Data placement: two-module-wide columns from the right, alternating upward
 * and downward, skipping column 6 (the vertical timing pattern) entirely and
 * stepping over every reserved module.
 */
function placeData(symbol, codewords) {
    const bits = [];
    for (const byte of codewords) {
        for (let i = 7; i >= 0; i -= 1) {
            bits.push((byte >> i) & 1);
        }
    }

    let at = 0;
    let upward = true;
    let right = symbol.size - 1;
    while (right >= 1) {
        /*
         * Column 6 is the vertical timing pattern. The pair SHIFTS left onto
         * (5,4) and the walk continues from there -- it does not merely skip
         * one of the two columns. Decrementing without this reassignment
         * produces the pairs (5,4),(4,3),(2,1): column 4 written twice and
         * column 0 never written at all, which is a code that encodes
         * cleanly and cannot be read.
         */
        if (right === 6) {
            right = 5;
        }
        for (let step = 0; step < symbol.size; step += 1) {
            const row = upward ? symbol.size - 1 - step : step;
            for (const col of [right, right - 1]) {
                if (symbol.reserved[row][col]) {
                    continue;
                }
                symbol.modules[row][col] = at < bits.length ? bits[at] === 1 : false;
                at += 1;
            }
        }
        upward = !upward;
        right -= 2;
    }
    return at;
}

const MASKS = [
    (i, j) => (i + j) % 2 === 0,
    (i) => i % 2 === 0,
    (i, j) => j % 3 === 0,
    (i, j) => (i + j) % 3 === 0,
    (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0,
    (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0,
    (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0,
    (i, j) => (((i + j) % 2) + ((i * j) % 3)) % 2 === 0,
];

function applyMask(symbol, mask) {
    for (let row = 0; row < symbol.size; row += 1) {
        for (let col = 0; col < symbol.size; col += 1) {
            if (!symbol.reserved[row][col] && MASKS[mask](row, col)) {
                symbol.modules[row][col] = !symbol.modules[row][col];
            }
        }
    }
}

function placeFormat(symbol, mask) {
    const bits = formatBits(mask);
    const bitAt = (i) => ((bits >> i) & 1) === 1;

    /* The two copies, in the orders the spec gives. */
    for (let i = 0; i <= 5; i += 1) {
        set(symbol, 8, i, bitAt(i));
        set(symbol, i, 8, bitAt(14 - i));
    }
    set(symbol, 8, 7, bitAt(6));
    set(symbol, 8, 8, bitAt(7));
    set(symbol, 7, 8, bitAt(8));
    for (let i = 9; i <= 14; i += 1) {
        set(symbol, 14 - i, 8, bitAt(i));
    }
    for (let i = 0; i <= 7; i += 1) {
        set(symbol, 8, symbol.size - 1 - i, bitAt(i));
    }
    for (let i = 8; i <= 14; i += 1) {
        set(symbol, symbol.size - 15 + i, 8, bitAt(i));
    }
}

function placeVersion(symbol, version) {
    if (version < 7) {
        return;
    }
    const bits = versionBits(version);
    for (let i = 0; i < 18; i += 1) {
        const dark = ((bits >> i) & 1) === 1;
        const r = Math.floor(i / 3);
        const c = i % 3;
        set(symbol, symbol.size - 11 + c, r, dark);
        set(symbol, r, symbol.size - 11 + c, dark);
    }
}

/*
 * The four penalty rules. Lowest total wins, which is how the standard turns
 * "pick a mask" into something deterministic -- two encoders that both follow
 * it produce the same symbol, which is what makes a golden fixture possible.
 */
function penalty(symbol) {
    const { size, modules } = symbol;
    let score = 0;

    /* Rule 1: runs of five or more. */
    const run = (get) => {
        for (let a = 0; a < size; a += 1) {
            let length = 1;
            for (let b = 1; b < size; b += 1) {
                if (get(a, b) === get(a, b - 1)) {
                    length += 1;
                } else {
                    if (length >= 5) score += 3 + (length - 5);
                    length = 1;
                }
            }
            if (length >= 5) score += 3 + (length - 5);
        }
    };
    run((a, b) => modules[a][b]);
    run((a, b) => modules[b][a]);

    /* Rule 2: every 2x2 block of one colour. */
    for (let row = 0; row < size - 1; row += 1) {
        for (let col = 0; col < size - 1; col += 1) {
            const first = modules[row][col];
            if (first === modules[row][col + 1]
                && first === modules[row + 1][col]
                && first === modules[row + 1][col + 1]) {
                score += 3;
            }
        }
    }

    /* Rule 3: the finder-like 1:1:3:1:1 run with four light modules beside
     * it, which is what a reader mistakes for a finder pattern. */
    const FINDER = [true, false, true, true, true, false, true];
    const LIGHT = [false, false, false, false];
    const matches = (get, a, b, pattern) =>
        pattern.every((want, i) => get(a, b + i) === want);
    for (let a = 0; a < size; a += 1) {
        for (let b = 0; b + 7 <= size; b += 1) {
            for (const get of [(y, x) => modules[y][x], (y, x) => modules[x][y]]) {
                if (!matches(get, a, b, FINDER)) {
                    continue;
                }
                const beforeOk = b >= 4 && matches(get, a, b - 4, LIGHT);
                const afterOk = b + 11 <= size && matches(get, a, b + 7, LIGHT);
                if (beforeOk || afterOk) {
                    score += 40;
                }
            }
        }
    }

    /* Rule 4: how far the dark proportion is from half. */
    let dark = 0;
    for (const row of modules) {
        for (const module of row) {
            if (module) dark += 1;
        }
    }
    const percent = (dark * 100) / (size * size);
    score += 10 * Math.floor(Math.abs(percent - 50) / 5);

    return score;
}

/**
 * The module grid for `text`.
 *
 * @param {string} text
 * @param {{version?: number, mask?: number}} [options] both for tests; the
 *   defaults are the smallest version that fits and the lowest-penalty mask,
 *   which is what the standard asks for.
 * @returns {{size: number, version: number, mask: number,
 *            modules: boolean[][]}} modules[row][col], true meaning dark.
 */
export function qrMatrix(text, { version, mask } = {}) {
    const bytes = toBytes(text);
    if (bytes.length === 0) {
        throw new QrError('nothing to encode');
    }

    const info = version === undefined ? smallestVersion(bytes.length) : versionInfo(version);
    if (version !== undefined) {
        const capacity = dataCodewords(info) - 1 - Math.ceil(countBits(info.version) / 8);
        if (bytes.length > capacity) {
            throw new QrError(
                `${bytes.length} bytes does not fit a version ${info.version} code at level M`,
            );
        }
    }

    const codewords = interleave(encodeData(bytes, info), info);

    const base = blankSymbol(4 * info.version + 17);
    placePatterns(base, info.version);
    placeData(base, codewords);

    const candidates = mask === undefined ? [0, 1, 2, 3, 4, 5, 6, 7] : [mask];
    let best = null;
    for (const candidate of candidates) {
        const symbol = {
            size: base.size,
            modules: base.modules.map((row) => [...row]),
            reserved: base.reserved.map((row) => [...row]),
        };
        applyMask(symbol, candidate);
        placeFormat(symbol, candidate);
        placeVersion(symbol, info.version);

        const score = penalty(symbol);
        if (best === null || score < best.score) {
            best = { score, mask: candidate, symbol };
        }
    }

    return {
        size: best.symbol.size,
        version: info.version,
        mask: best.mask,
        modules: best.symbol.modules,
    };
}

/*
 * Four modules of quiet zone, which is what the standard requires and what a
 * phone camera actually needs. The .qr figure's 12px of CSS padding is about
 * one and a half modules at the size this renders at -- nowhere near enough,
 * so the margin is inside the viewBox rather than left to the stylesheet.
 */
const QUIET = 4;

/**
 * The code as ONE SVG path, plus the viewBox span it is drawn in.
 *
 * One path of many subpaths, not one rect per module: a version 10 code is
 * 3249 modules, and that is 3249 elements to build and lay out for a picture
 * that two nodes can draw. It also means a caller can render this with
 * createElementNS instead of markup -- see qrElement below.
 *
 * @returns {{d: string, span: number, size: number, version: number,
 *            mask: number}}
 */
export function qrPath(text, options) {
    const code = qrMatrix(text, options);
    const { size, modules } = code;

    const parts = [];
    for (let row = 0; row < size; row += 1) {
        let col = 0;
        while (col < size) {
            if (!modules[row][col]) {
                col += 1;
                continue;
            }
            /* Runs rather than single modules: fewer subpaths, same picture. */
            let width = 1;
            while (col + width < size && modules[row][col + width]) {
                width += 1;
            }
            parts.push(`M${col + QUIET} ${row + QUIET}h${width}v1h-${width}z`);
            col += width;
        }
    }

    return {
        d: parts.join(''),
        span: size + QUIET * 2,
        size,
        version: code.version,
        mask: code.mask,
    };
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * The code as real DOM nodes -- an <svg> holding one <path>.
 *
 * THIS IS THE ONE THE PAGE USES, and the reason it exists rather than the
 * string version is public/app.js's standing rule: nothing in public/ is ever
 * assigned to innerHTML. Two createElementNS calls honour that at no cost,
 * and no string this module builds is ever parsed as markup -- not even the
 * label, which goes through setAttribute.
 *
 * `fill="currentColor"` rather than a hard-coded black is what makes it
 * theme-correct for free: app.css gives .qr `background: var(--paper)` and
 * `color: var(--con-bg)`, and --paper is #ffffff in all three token blocks, so
 * the code stays dark-on-white in light and dark themes -- which is also the
 * only combination a camera reads reliably.
 *
 * Needs a document, so it is the only export here that does. qrMatrix,
 * qrPath and qrSvg stay pure.
 */
export function qrElement(text, { label, options, doc = document } = {}) {
    const { d, span } = qrPath(text, options);

    const svg = doc.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${span} ${span}`);
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    svg.setAttribute('shape-rendering', 'crispEdges');
    if (label !== undefined) {
        svg.setAttribute('role', 'img');
        svg.setAttribute('aria-label', label);
    }

    const path = doc.createElementNS(SVG_NS, 'path');
    path.setAttribute('fill', 'currentColor');
    path.setAttribute('d', d);
    svg.append(path);

    return svg;
}

/**
 * The same code as an SVG string, for anything that is not a live document --
 * a file, a test, a future og:image. The page uses qrElement.
 */
export function qrSvg(text, { label, options } = {}) {
    const { d, span } = qrPath(text, options);
    const described = label === undefined ? '' : ` role="img" aria-label="${escapeAttr(label)}"`;
    return `<svg xmlns="${SVG_NS}" viewBox="0 0 ${span} ${span}"`
        + ` width="100%" height="100%" shape-rendering="crispEdges"${described}>`
        + `<path fill="currentColor" d="${d}"/></svg>`;
}

/* The five that matter in an attribute value. This module never interpolates
 * anything else into markup, so a general escaper would be dead code. */
function escapeAttr(text) {
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
