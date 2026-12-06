/*
 * scripts/check-screenshot.py -- the frame oracle Prompt 41 rests on.
 *
 * WHY THE FIXTURES ARE SYNTHESISED WITH KNOWN STATISTICS RATHER THAN
 * CAPTURED. A decoder can be wrong in a way that still produces plausible
 * numbers -- a swapped stride, an off-by-one scanline, a padding byte read as
 * a channel -- and a captured frame has no independent answer to compare
 * against, so a test over one could only assert that the script did not
 * crash. Every image below is built here with a colour count and a coverage
 * this file computed before encoding, so the assertion is equality with a
 * known value and a decoder bug has nowhere to hide.
 *
 * THE FORMAT QUIRKS, HOWEVER, ARE MEASURED FROM REAL OUTPUT, and they are the
 * reason several of these tests exist at all. Taken on this machine from the
 * emulator images the repo already builds:
 *
 *   - SameBoy's `tester` writes a 56-byte BITMAPV3INFOHEADER with
 *     BI_BITFIELDS, a NEGATIVE height (top-down rows), an alpha mask of zero
 *     -- and a file-size field of 92,232 and an image-size field of 92,162 on
 *     a file that is 92,230 bytes holding 92,160 of pixels. BOTH SIZE FIELDS
 *     ARE TWO BYTES OVER. A decoder that believed either reads past the end
 *     of a good file.
 *   - `pnmtopng`, which sits beside xwdtopnm in the box that already captures
 *     frames, turned a grey xclock capture into PNG colour type 0 and used
 *     filter types 0, 1, 2 AND 4 across its 768 rows. The first version of
 *     the script handled only colour types 2 and 6 and refused its own
 *     fixture.
 *
 * Both are encoded below so the findings survive as assertions rather than as
 * prose. Running the real emulators is smoke.sh stage 5's job; these tests
 * need no Docker and no network, which is what CI actually runs.
 *
 * python3 is NOT guarded here. It is a declared language of this repository
 * and CLAUDE.md's environment table pins 3.13.13, so a machine without it
 * should turn this suite RED rather than quietly skipping the only coverage
 * the frame oracle has -- test/forge/gen-art.test.js makes the same choice
 * for the same reason.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { deflateSync } from 'node:zlib';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const CHECKER = join(REPO_ROOT, 'scripts', 'check-screenshot.py');

/* The exit-code grammar the script documents and verify.sh depends on. */
const OK = 0;
const BLANK = 1;
const CANNOT_ANSWER = 2;

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-shot-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

function run(...args) {
    const proc = spawnSync('python3', [CHECKER, ...args], { encoding: 'utf8' });
    return {
        status: proc.status,
        stdout: proc.stdout ?? '',
        stderr: proc.stderr ?? '',
        output: `${proc.stdout ?? ''}${proc.stderr ?? ''}`,
    };
}

/*
 * A field of `bg` with `litPixels` of `fg` painted into it from the top left.
 * Colours and coverage are therefore exactly known: two colours, and a
 * coverage of litPixels/(w*h) as long as fg is the minority.
 */
function field(w, h, bg, fg, litPixels) {
    const px = [];
    for (let i = 0; i < w * h; i += 1) px.push(i < litPixels ? fg : bg);
    return px;
}

function writePpm(path, w, h, px) {
    const header = Buffer.from(`P6\n${w} ${h}\n255\n`, 'ascii');
    const body = Buffer.from(px.flatMap((p) => [p[0], p[1], p[2]]));
    writeFileSync(path, Buffer.concat([header, body]));
}

/*
 * The SAME picture at maxval 65535, two bytes a sample, most significant
 * first. netpbm widens an 8-bit value v to v * 257, so a correct decoder
 * scales back to exactly v and the measurements must be identical to the
 * 8-bit file's. `xwd | xwdtopnm` produces this over mGBA's window and the
 * 8-bit form over the DS gate's root window, so both are live paths.
 */
function writePpm16(path, w, h, px) {
    const header = Buffer.from(`P6\n${w} ${h}\n65535\n`, 'ascii');
    const body = Buffer.alloc(w * h * 6);
    px.forEach((p, i) => {
        for (let c = 0; c < 3; c += 1) body.writeUInt16BE(p[c] * 257, i * 6 + c * 2);
    });
    writeFileSync(path, Buffer.concat([header, body]));
}

/*
 * SameBoy's exact shape: 32-bit BI_BITFIELDS, a 56-byte header, top-down rows
 * and channel masks that put blue in byte 1 rather than byte 0 -- plus, when
 * `sizesOverBy` is set, its two over-long size fields.
 */
function writeSameBoyBmp(path, w, h, px, { sizesOverBy = 0, padding = null } = {}) {
    const HEADER = 56;
    const offset = 14 + HEADER;
    const body = Buffer.alloc(w * h * 4);
    px.forEach((p, i) => {
        /*
         * masks below: R = 0xff000000, G = 0x00ff0000, B = 0x0000ff00.
         *
         * `padding` is a FUNCTION of the pixel index, not a constant, and
         * that is load-bearing: a constant pad byte leaves every pixel
         * identical whether the decoder masks it or not, so a test using one
         * passes with the masking removed. It did -- the mutation survived
         * until this took a varying value.
         */
        const pad = padding ? padding(i) & 0xff : 0;
        body.writeUInt32LE(
            ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | pad) >>> 0,
            i * 4,
        );
    });
    const head = Buffer.alloc(offset);
    head.write('BM', 0, 'ascii');
    head.writeUInt32LE(offset + body.length + sizesOverBy, 2);
    head.writeUInt32LE(offset, 10);
    head.writeUInt32LE(HEADER, 14);
    head.writeInt32LE(w, 18);
    head.writeInt32LE(-h, 22); /* negative: top-down, as SameBoy writes it */
    head.writeUInt16LE(1, 26);
    head.writeUInt16LE(32, 28);
    head.writeUInt32LE(3, 30); /* BI_BITFIELDS */
    head.writeUInt32LE(body.length + sizesOverBy, 34);
    head.writeUInt32LE(0xff000000, 54);
    head.writeUInt32LE(0x00ff0000, 58);
    head.writeUInt32LE(0x0000ff00, 62);
    head.writeUInt32LE(0x00000000, 66); /* alpha mask zero -- byte 0 is padding */
    writeFileSync(path, Buffer.concat([head, body]));
}

/*
 * A plain 24-bit BI_RGB BMP with a 40-byte header and bottom-up rows -- the
 * other BMP in the world, and the only one where the 4-byte row padding is
 * not a no-op. Every 32-bit fixture above has a row length already divisible
 * by four, so a mutation deleting the round-up survived the whole suite until
 * this existed. Call it with a width that is NOT a multiple of four.
 */
function writeBmp24(path, w, h, px) {
    const HEADER = 40;
    const offset = 14 + HEADER;
    const rowBytes = (w * 3 + 3) & ~3;
    const body = Buffer.alloc(rowBytes * h); /* the pad bytes stay zero */
    for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
            const p = px[y * w + x];
            const i = y * rowBytes + x * 3;
            body[i] = p[2];
            body[i + 1] = p[1];
            body[i + 2] = p[0];
        }
    }
    const head = Buffer.alloc(offset);
    head.write('BM', 0, 'ascii');
    head.writeUInt32LE(offset + body.length, 2);
    head.writeUInt32LE(offset, 10);
    head.writeUInt32LE(HEADER, 14);
    head.writeInt32LE(w, 18);
    head.writeInt32LE(h, 22); /* positive: bottom-up */
    head.writeUInt16LE(1, 26);
    head.writeUInt16LE(24, 28);
    head.writeUInt32LE(0, 30); /* BI_RGB */
    head.writeUInt32LE(body.length, 34);
    writeFileSync(path, Buffer.concat([head, body]));
}

function chunk(tag, payload) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(payload.length);
    const body = Buffer.concat([Buffer.from(tag, 'ascii'), payload]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
}

function crc32(buf) {
    let c = 0xffffffff;
    for (const b of buf) {
        c ^= b;
        for (let k = 0; k < 8; k += 1) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    }
    return (c ^ 0xffffffff) >>> 0;
}

function paeth(a, b, c) {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    return pb <= pc ? b : c;
}

/*
 * `filter` is applied to every row but the first, which must be 0 because
 * there is no row above it. The encoder works from the ORIGINAL bytes of the
 * current line, which is what the decoder reconstructs -- getting that wrong
 * is how a hand-rolled PNG ends up decoding to noise.
 */
function writePng(path, w, h, px, { colourType = 2, filter = 0 } = {}) {
    const stride = { 0: 1, 2: 3, 4: 2, 6: 4 }[colourType];
    const toBytes = (p) => {
        if (colourType === 0) return [p[0]];
        if (colourType === 4) return [p[0], 255];
        if (colourType === 6) return [p[0], p[1], p[2], 255];
        return [p[0], p[1], p[2]];
    };
    const lineBytes = w * stride;
    const raw = [];
    let prev = new Uint8Array(lineBytes);
    for (let y = 0; y < h; y += 1) {
        const line = new Uint8Array(
            px.slice(y * w, (y + 1) * w).flatMap(toBytes),
        );
        const ftype = y === 0 ? 0 : filter;
        const out = new Uint8Array(lineBytes);
        for (let i = 0; i < lineBytes; i += 1) {
            const a = i >= stride ? line[i - stride] : 0;
            const b = prev[i];
            const c = i >= stride ? prev[i - stride] : 0;
            let sub = 0;
            if (ftype === 1) sub = a;
            else if (ftype === 2) sub = b;
            else if (ftype === 3) sub = (a + b) >> 1;
            else if (ftype === 4) sub = paeth(a, b, c);
            out[i] = (line[i] - sub) & 0xff;
        }
        raw.push(ftype, ...out);
        prev = line;
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr.writeUInt8(8, 8);
    ihdr.writeUInt8(colourType, 9);
    writeFileSync(
        path,
        Buffer.concat([
            Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            chunk('IHDR', ihdr),
            chunk('IDAT', deflateSync(Buffer.from(raw))),
            chunk('IEND', Buffer.alloc(0)),
        ]),
    );
}

/* "512x768, 199 colours, 7.59% coverage, peak channel variance 4461.0" */
function reported(output) {
    const m = /(\d+)x(\d+), (\d+) colours, ([\d.]+)% coverage/.exec(output);
    assert.ok(m, `the script printed no shape line to read:\n${output}`);
    return {
        width: Number(m[1]),
        height: Number(m[2]),
        colours: Number(m[3]),
        coverage: Number(m[4]),
    };
}

const BLACK = [0, 0, 0];
const WHITE = [255, 255, 255];
const BLUE = [0x12, 0x34, 0xf0];

test('a frame with content passes, and the measurements are the real ones', () => {
    const dir = scratch();
    const shot = join(dir, 'content.ppm');
    /* 2000 of 10000 pixels lit: two colours, exactly 20% coverage. */
    writePpm(shot, 100, 100, field(100, 100, BLACK, WHITE, 2000));

    const result = run(shot);
    assert.equal(result.status, OK, `a 20%-covered frame was rejected:\n${result.output}`);

    const got = reported(result.stdout);
    assert.deepEqual(
        [got.width, got.height, got.colours],
        [100, 100, 2],
        'the decoder disagrees with the image this test encoded, so one of the '
        + 'two is wrong about stride or scanline order',
    );
    assert.equal(
        got.coverage, 20,
        'coverage must be the share of pixels away from the modal colour; '
        + `this image has exactly 2000/10000 lit and the script said ${got.coverage}%`,
    );
});

test('a flat fill is REFUSED -- the checker is proved to bite', () => {
    const dir = scratch();
    const shot = join(dir, 'flat.ppm');
    writePpm(shot, 64, 64, field(64, 64, BLACK, BLACK, 0));

    const result = run(shot);
    assert.equal(
        result.status, BLANK,
        'a single-colour frame was ACCEPTED. Every pass this script has ever '
        + `given therefore proves nothing -- fix it before trusting one:\n${result.output}`,
    );
    assert.match(result.stdout, /flat fill/);
});

test('a frame of a few stray pixels is blank, which a colour count alone misses', () => {
    const dir = scratch();
    /*
     * THE CASE THAT MOTIVATED COVERAGE. SameBoy's own probe ROM is a `jr $`
     * spin loop and its DMG frame has TWO distinct colours -- thirty pixels of
     * 23,040 left over from the boot ROM. A floor on the colour count passes
     * it; this is what that frame looks like.
     */
    const shot = join(dir, 'stray.ppm');
    writePpm(shot, 160, 144, field(160, 144, WHITE, BLACK, 30));

    const result = run(shot);
    assert.equal(
        result.status, BLANK,
        `thirty lit pixels of 23,040 was called a picture:\n${result.output}`,
    );
    assert.equal(reported(result.output).colours, 2,
        'the fixture is meant to have two colours -- that is the whole point of it');
    assert.match(result.stdout, /stray pixels, not a picture/);
});

test("SameBoy's BMP shape decodes, over-long size fields and all", () => {
    const dir = scratch();
    const px = field(160, 144, WHITE, BLUE, 1600);

    const honest = join(dir, 'honest.bmp');
    writeSameBoyBmp(honest, 160, 144, px);
    const a = run(honest);
    assert.equal(a.status, OK, `a well-formed 32-bit BI_BITFIELDS BMP failed:\n${a.output}`);

    /*
     * The measured quirk: both size fields two bytes over. A decoder that
     * trusted either would read past EOF and report a broken capture for a
     * frame that is perfectly good.
     */
    const overlong = join(dir, 'overlong.bmp');
    writeSameBoyBmp(overlong, 160, 144, px, { sizesOverBy: 2 });
    const b = run(overlong);
    assert.equal(
        b.status, OK,
        'a BMP whose size fields overstate the file by two bytes was refused. '
        + 'SameBoy writes exactly that, so this rejects every real Game Boy '
        + `frame:\n${b.output}`,
    );
    assert.deepEqual(
        [reported(b.output).colours, reported(b.output).coverage],
        [reported(a.output).colours, reported(a.output).coverage],
        'the over-long size fields changed the measurements, so something is '
        + 'being read out of them after all',
    );
});

test('a padding byte no channel mask covers cannot fake content', () => {
    const dir = scratch();
    /*
     * THE ONE THAT MATTERS IN THE DANGEROUS DIRECTION. A 32-bit BMP whose
     * alpha mask is zero has one byte belonging to no channel. If an emulator
     * leaves it uninitialised and the decoder counts it, a flat blank frame
     * acquires a distinct "colour" per pixel and PASSES. SameBoy's happens to
     * be 0x00 throughout, which is luck this must not depend on.
     */
    const flat = field(32, 32, BLACK, BLACK, 0);
    const shot = join(dir, 'padded.bmp');
    /* A DIFFERENT pad byte per pixel -- the shape uninitialised memory has. */
    writeSameBoyBmp(shot, 32, 32, flat, { padding: (i) => i * 7 + 1 });

    const result = run(shot);
    assert.equal(
        result.status, BLANK,
        'a flat frame passed because its unused 32-bit byte was counted as a '
        + `channel. Mask the bytes no channel claims:\n${result.output}`,
    );
    assert.equal(reported(result.output).colours, 1,
        'the padding byte is still being counted -- it must be masked to zero');
});

test('a 16-bit netpbm measures exactly the same as the 8-bit one', () => {
    const dir = scratch();
    /*
     * THE PATH THAT WAS REFUSED AT FIRST. `xwdtopnm` emits maxval 65535 over
     * mGBA's own window -- measured, with the warning on stderr -- and 255
     * over the DS gate's root window. Rejecting 16-bit failed every GBA
     * capture while the file was perfectly good.
     *
     * Identical NUMBERS is the assertion, not merely "it parsed": the
     * thresholds were measured on 8-bit frames, so a 16-bit frame that
     * decoded to different statistics would silently be judged against the
     * wrong floor.
     */
    const px = field(60, 40, BLACK, BLUE, 600);
    const eight = join(dir, 'eight.ppm');
    const sixteen = join(dir, 'sixteen.ppm');
    writePpm(eight, 60, 40, px);
    writePpm16(sixteen, 60, 40, px);

    const a = run(eight);
    const b = run(sixteen);
    assert.equal(a.status, OK, `the 8-bit control failed:\n${a.output}`);
    assert.equal(b.status, OK, `a 16-bit netpbm was refused:\n${b.output}`);

    const pick = ({ width, height, colours, coverage }) => [width, height, colours, coverage];
    assert.deepEqual(
        pick(reported(b.output)), pick(reported(a.output)),
        'the same picture measured differently at 16 bits a sample, so the '
        + 'scaling is lossy and every threshold is being applied to the wrong '
        + 'numbers',
    );
    assert.deepEqual(pick(reported(a.output)), [60, 40, 2, 25],
        'both agree on a picture that is not the one encoded');

    /* And it must not be mistaken for a blank frame either way round. */
    const flat16 = join(dir, 'flat16.ppm');
    writePpm16(flat16, 60, 40, field(60, 40, BLACK, BLACK, 0));
    assert.equal(run(flat16).status, BLANK,
        'a flat 16-bit frame was accepted, so the scaling invented variation');
});

test('16-bit samples are read most-significant byte first', () => {
    const dir = scratch();
    /*
     * THE FIXTURE ABOVE CANNOT SEE BYTE ORDER and that is worth stating:
     * netpbm widens v to v * 257, whose two bytes are v and v -- palindromic,
     * so a little-endian read of it returns the same number. A mutation
     * reversing the bytes survived the whole suite until this existed.
     *
     * These values are deliberately NOT multiples of 257. Read big-endian,
     * 0x0100 and 0x8000 scale to 0 and 127: two colours. Read the wrong way
     * round they become 0x0001 and 0x0080, which scale to 0 and 0 -- one
     * colour, and the frame reads as blank. The failure is therefore loud
     * rather than a small numerical drift.
     */
    const w = 40;
    const h = 20;
    const header = Buffer.from(`P6\n${w} ${h}\n65535\n`, 'ascii');
    const body = Buffer.alloc(w * h * 6);
    for (let i = 0; i < w * h; i += 1) {
        const v = i < (w * h) / 4 ? 0x8000 : 0x0100;
        for (let c = 0; c < 3; c += 1) body.writeUInt16BE(v, i * 6 + c * 2);
    }
    const shot = join(dir, 'endian.ppm');
    writeFileSync(shot, Buffer.concat([header, body]));

    const result = run(shot);
    assert.equal(
        result.status, OK,
        'a 16-bit frame with a quarter of its pixels lit was refused -- if the '
        + 'samples are being read least-significant byte first, both values '
        + `collapse to zero and the frame looks blank:\n${result.output}`,
    );
    const got = reported(result.output);
    assert.deepEqual(
        [got.colours, got.coverage], [2, 25],
        `expected two colours at 25% coverage, got ${got.colours} at `
        + `${got.coverage}% -- the sample byte order is wrong`,
    );
});

test('an unsupported netpbm depth cannot answer rather than guessing', () => {
    const dir = scratch();
    const odd = join(dir, 'odd.ppm');
    writeFileSync(odd, Buffer.concat([
        Buffer.from('P6\n4 4\n1023\n', 'ascii'), Buffer.alloc(4 * 4 * 6),
    ]));
    const result = run(odd);
    assert.equal(result.status, CANNOT_ANSWER,
        `maxval 1023 was given a verdict:\n${result.output}`);
    assert.match(result.stderr, /only 255 and 65535/);
});

test('a 24-bit BMP whose rows need padding decodes to the right picture', () => {
    const dir = scratch();
    /*
     * 50 pixels wide is 150 bytes a row, padded to 152. A decoder that
     * forgot the round-up reads two bytes of the next row into every row and
     * walks steadily out of alignment -- and because a colour count and a
     * modal share do not care about position, the ONLY way that shows up is
     * if the numbers themselves come out wrong. They do: the two pad bytes
     * are black, so a mis-strided read invents extra colours.
     */
    const px = field(50, 40, WHITE, BLUE, 500);
    const shot = join(dir, 'padded-rows.bmp');
    writeBmp24(shot, 50, 40, px);

    const result = run(shot);
    assert.equal(result.status, OK, `a 24-bit BI_RGB BMP failed:\n${result.output}`);
    assert.deepEqual(
        (({ width, height, colours, coverage }) => [width, height, colours, coverage])(
            reported(result.output),
        ),
        [50, 40, 2, 25],
        'the 24-bit path decoded something other than the picture encoded -- '
        + 'suspect the row padding, which is only observable at a width that '
        + 'is not a multiple of four',
    );
});

test('a palette PNG is refused by name rather than decoded by guesswork', () => {
    const dir = scratch();
    /*
     * Colour type 3 is the one shape this script declines on purpose: nothing
     * in the capture pipeline emits an indexed screenshot, so the PLTE path
     * would be code no fixture ever exercised. The refusal has to be asserted
     * or "deliberately unimplemented" is indistinguishable from "silently
     * mis-decoded".
     */
    const w = 8;
    const h = 8;
    const raw = [];
    for (let y = 0; y < h; y += 1) {
        raw.push(0);
        for (let x = 0; x < w; x += 1) raw.push((x + y) % 2);
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr.writeUInt8(8, 8);
    ihdr.writeUInt8(3, 9); /* palette */
    const shot = join(dir, 'palette.png');
    writeFileSync(shot, Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr),
        chunk('PLTE', Buffer.from([0, 0, 0, 255, 255, 255])),
        chunk('IDAT', deflateSync(Buffer.from(raw))),
        chunk('IEND', Buffer.alloc(0)),
    ]));

    const result = run(shot);
    assert.equal(
        result.status, CANNOT_ANSWER,
        'a palette PNG was given a verdict. Its pixels are indices, so every '
        + `statistic over them is meaningless:\n${result.output}`,
    );
    assert.match(result.stderr, /palette-indexed/);
});

test('every PNG colour type a real writer picks, and every filter type', () => {
    const dir = scratch();
    /* Three colours and a known coverage, so each variant has one answer. */
    const px = field(80, 60, BLACK, WHITE, 1200);

    for (const colourType of [0, 2, 4, 6]) {
        for (const filter of [0, 1, 2, 3, 4]) {
            const shot = join(dir, `t${colourType}-f${filter}.png`);
            writePng(shot, 80, 60, px, { colourType, filter });
            const result = run(shot);
            assert.equal(
                result.status, OK,
                `colour type ${colourType} with filter ${filter} failed. `
                + `pnmtopng emits type 0 and uses filters 0, 1, 2 and 4 on one `
                + `capture, so this is not a hypothetical shape:\n${result.output}`,
            );
            const got = reported(result.output);
            assert.deepEqual(
                [got.width, got.height, got.coverage],
                [80, 60, 25],
                `colour type ${colourType} filter ${filter} decoded to the `
                + 'wrong picture -- the unfiltering is reconstructing something '
                + 'other than what was encoded',
            );
        }
    }
});

test('the same picture in three containers measures the same, or a decoder is wrong', () => {
    const dir = scratch();
    /*
     * TWO IMPLEMENTATIONS THAT AGREE IS EVIDENCE; ONE AGREEING WITH ITSELF IS
     * NOT -- test/forge/support-matrix.test.js's sentence, applied to the
     * three decoders in this script. They share no code: netpbm is a header
     * and raw bytes, BMP reverses rows and masks channels, PNG inflates and
     * unfilters. Identical numbers out of all three is the strongest claim
     * available that none of them is quietly mangling a frame.
     */
    const px = field(50, 40, BLACK, BLUE, 500);
    const shots = {
        ppm: join(dir, 'same.ppm'),
        bmp: join(dir, 'same.bmp'),
        png: join(dir, 'same.png'),
    };
    writePpm(shots.ppm, 50, 40, px);
    writeSameBoyBmp(shots.bmp, 50, 40, px);
    writePng(shots.png, 50, 40, px, { colourType: 6, filter: 4 });

    const seen = {};
    for (const [kind, path] of Object.entries(shots)) {
        const result = run(path);
        assert.equal(result.status, OK, `${kind} failed:\n${result.output}`);
        const got = reported(result.output);
        seen[kind] = [got.width, got.height, got.colours, got.coverage];
    }
    assert.deepEqual(seen.bmp, seen.ppm,
        `the BMP and netpbm decoders disagree about one picture: ${JSON.stringify(seen)}`);
    assert.deepEqual(seen.png, seen.ppm,
        `the PNG and netpbm decoders disagree about one picture: ${JSON.stringify(seen)}`);
    assert.deepEqual(seen.ppm, [50, 40, 2, 25],
        'all three agree on a picture that is not the one this test encoded, '
        + 'which is worse than them disagreeing');
});

test('--differs needs a visible change, and a frame against itself is not one', () => {
    const dir = scratch();
    const before = join(dir, 'a.ppm');
    const after = join(dir, 'b.ppm');
    writePpm(before, 64, 64, field(64, 64, BLACK, WHITE, 400));
    writePpm(after, 64, 64, field(64, 64, BLACK, WHITE, 800));

    const changed = run('--differs', before, after);
    assert.equal(changed.status, OK,
        `400 pixels of 4096 changing was called no change:\n${changed.output}`);
    assert.match(changed.stdout, /400\/4096 pixels changed/);

    /*
     * THE CONTROL WITHOUT WHICH THE ABOVE PROVES NOTHING. If a frame compared
     * against itself also passed, "the input changed the picture" would be
     * true of every run including the ones where nothing was injected.
     */
    const same = run('--differs', before, before);
    assert.equal(
        same.status, BLANK,
        'a frame differs from ITSELF, so --differs cannot distinguish an '
        + `injected input from nothing at all:\n${same.output}`,
    );
});

test('a single changed pixel is not a visible change', () => {
    const dir = scratch();
    const before = join(dir, 'a.ppm');
    const after = join(dir, 'b.ppm');
    writePpm(before, 100, 100, field(100, 100, BLACK, WHITE, 2000));
    writePpm(after, 100, 100, field(100, 100, BLACK, WHITE, 2001));

    const result = run('--differs', before, after);
    assert.equal(
        result.status, BLANK,
        'one pixel of 10,000 counted as the input visibly changing the frame. '
        + `An emulator's own jitter would satisfy that:\n${result.output}`,
    );
});

test('two captures of different sizes cannot answer, rather than passing', () => {
    const dir = scratch();
    const small = join(dir, 'small.ppm');
    const big = join(dir, 'big.ppm');
    writePpm(small, 32, 32, field(32, 32, BLACK, WHITE, 300));
    writePpm(big, 64, 64, field(64, 64, BLACK, WHITE, 1200));

    const result = run('--differs', small, big);
    assert.equal(
        result.status, CANNOT_ANSWER,
        'two captures of different sizes were compared anyway. Every pixel '
        + 'differs, so that is a guaranteed pass that says nothing about an '
        + `input:\n${result.output}`,
    );
});

test('an undecodable frame says so, and does not read as a blank one', () => {
    const dir = scratch();
    const cases = {
        'garbage.bin': Buffer.from('this is not a frame at all'),
        'empty.ppm': Buffer.alloc(0),
        /* An xwd capture that was never piped through xwdtopnm. */
        'raw.xwd': Buffer.from([0, 0, 0, 0x6b, 0, 0, 0, 7, 0, 0, 0, 2]),
        /*
         * A PNG signature with something other than IHDR first. Without this
         * the header check is dead code: every other fixture has a valid
         * IHDR, so deleting the check changed no verdict and the mutation
         * survived. The dimensions would be read out of whatever happened to
         * sit at offset 16.
         */
        'headerless.png': Buffer.concat([
            Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            chunk('tEXt', Buffer.from('not a header', 'ascii')),
        ]),
    };
    for (const [name, bytes] of Object.entries(cases)) {
        const path = join(dir, name);
        writeFileSync(path, bytes);
        const result = run(path);
        assert.equal(
            result.status, CANNOT_ANSWER,
            `${name} came back as ${result.status}. A capture that failed must `
            + 'not be reported as a game that drew nothing -- those need '
            + `different people:\n${result.output}`,
        );
    }

    /* A truncated but otherwise valid header is the subtle one. */
    const truncated = join(dir, 'truncated.ppm');
    writeFileSync(truncated, Buffer.concat([
        Buffer.from('P6\n512 768\n255\n', 'ascii'), Buffer.alloc(64),
    ]));
    const result = run(truncated);
    assert.equal(result.status, CANNOT_ANSWER,
        `a truncated capture was not reported as unanswerable:\n${result.output}`);
    assert.match(result.stderr, /needs \d+ bytes; the file is/);
});

test('"I cannot answer" outranks "it is blank" across a sweep', () => {
    const dir = scratch();
    const flat = join(dir, 'flat.ppm');
    const broken = join(dir, 'broken.bin');
    writePpm(flat, 32, 32, field(32, 32, BLACK, BLACK, 0));
    writeFileSync(broken, Buffer.from('nope'));

    /* Both orders: an accumulator that let the last file win would pass one. */
    for (const args of [[flat, broken], [broken, flat]]) {
        const result = run(...args);
        assert.equal(
            result.status, CANNOT_ANSWER,
            'a sweep holding one undecodable frame and one blank frame '
            + 'reported the blank one. The run\'s evidence is suspect and the '
            + `exit code has to say so:\n${result.output}`,
        );
    }
});

test('every frame is examined before the status is decided', () => {
    const dir = scratch();
    const flat = join(dir, 'flat.ppm');
    const good = join(dir, 'good.ppm');
    writePpm(flat, 32, 32, field(32, 32, BLACK, BLACK, 0));
    writePpm(good, 32, 32, field(32, 32, BLACK, WHITE, 300));

    const result = run(flat, good);
    assert.equal(result.status, BLANK);
    assert.match(result.stdout, /Screenshot check FAILED for .*flat\.ppm/);
    assert.match(
        result.stdout, /Screenshot check OK: .*good\.ppm/,
        'the second frame was never examined, so one blank capture hides the '
        + 'state of every frame after it',
    );
});

test('bad arguments cannot answer, and an unknown option is not a filename', () => {
    assert.equal(run().status, CANNOT_ANSWER, 'no arguments should be a usage error');
    assert.equal(run('--differs', 'only-one.ppm').status, CANNOT_ANSWER);

    const unknown = run('--blank', 'frame.ppm');
    assert.equal(
        unknown.status, CANNOT_ANSWER,
        'an unknown option was treated as a path, so a typo in a flag would '
        + 'be reported as a missing file',
    );
    assert.match(unknown.stderr, /the only one is --differs/);
});
