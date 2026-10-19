/*
 * scripts/gen-art.py -- the sprite generator, driven through its real CLI.
 *
 * Run for real rather than faked, for the same reason exec.test.js runs the
 * real runClaude against a stub binary: the thing under test IS the contract
 * between a command line and some bytes on disk, and a fake of it would be a
 * fake of the thing that matters.
 *
 * The two properties worth more than the pictures:
 *
 *   DETERMINISM. "Same name, same bytes, every run" is what lets a game be
 *   rebuilt from its prompt alone and what keeps a regenerated asset from
 *   showing up as a spurious diff. gen-sfx.py promises the same thing for
 *   audio.
 *
 *   POWER-OF-TWO. system-prompt.md:328 -- "A non-power-of-two texture may
 *   draw as nothing at all rather than erroring." On a console nobody here
 *   can watch, a silent blank is the worst failure available, so the
 *   generator refuses a bad size on the way in and re-checks the file it
 *   wrote on the way out.
 *
 * The PNG is decoded here, in the test, with node's own zlib -- not just
 * header-checked. A generator that wrote a correct IHDR over a fully
 * transparent image would pass every shape of test except this one.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { inflateSync } from 'node:zlib';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const GEN_ART = join(REPO_ROOT, 'scripts', 'gen-art.py');

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-genart-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

function run(args) {
    const proc = spawnSync('python3', [GEN_ART, ...args], { encoding: 'utf8' });
    return {
        status: proc.status,
        stdout: proc.stdout ?? '',
        stderr: proc.stderr ?? '',
        output: `${proc.stdout ?? ''}${proc.stderr ?? ''}`,
    };
}

/* IHDR, by hand -- the same 26 bytes gen-art.py's own checker reads. */
function header(png) {
    assert.deepEqual(
        png.subarray(0, 8),
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        'not a PNG',
    );
    return {
        width: png.readUInt32BE(16),
        height: png.readUInt32BE(20),
        depth: png[24],
        colour: png[25],
    };
}

/*
 * Walk the chunks, inflate every IDAT, undo the per-scanline filter byte.
 * gen-art.py writes filter 0 on every row, so anything else here means the
 * encoder changed and this decoder should be told about it rather than
 * quietly producing garbage.
 */
function decodePixels(png) {
    const { width, height } = header(png);
    const parts = [];
    let offset = 8;
    while (offset < png.length) {
        const length = png.readUInt32BE(offset);
        const tag = png.subarray(offset + 4, offset + 8).toString('ascii');
        if (tag === 'IDAT') {
            parts.push(png.subarray(offset + 8, offset + 8 + length));
        }
        offset += 12 + length;
    }
    const raw = inflateSync(Buffer.concat(parts));

    const stride = width * 4;
    const rows = [];
    for (let y = 0; y < height; y += 1) {
        const start = y * (stride + 1);
        assert.equal(raw[start], 0, `row ${y} uses an unexpected PNG filter`);
        rows.push(raw.subarray(start + 1, start + 1 + stride));
    }
    return { width, height, rows };
}

function opaqueCount({ width, height, rows }) {
    let count = 0;
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            if (rows[y][x * 4 + 3] !== 0) count += 1;
        }
    }
    return count;
}

const KINDS = ['creature', 'ship', 'hazard', 'prop', 'tile'];

test('every kind produces a valid 32x32 RGBA texture', () => {
    const dir = scratch();
    for (const kind of KINDS) {
        const path = join(dir, `${kind}.png`);
        const result = run([path, '--name', kind, '--kind', kind, '--description', `a ${kind}`]);
        assert.equal(result.status, 0, `${kind} failed: ${result.output}`);

        const { width, height, depth, colour } = header(readFileSync(path));
        assert.deepEqual([width, height], [32, 32], `${kind} is the wrong size`);
        assert.equal(depth, 8, `${kind} is not 8-bit`);
        assert.equal(colour, 6, `${kind} is not RGBA`);
    }
});

test('the same name and description give byte-identical output', () => {
    /* The contract gen-sfx.py states for audio: "same script, same bytes,
     * every run". Without it, rebuilding a game rewrites its art and every
     * rebuild is a diff. */
    const dir = scratch();
    const args = ['--name', 'a-lone-diver', '--kind', 'creature',
        '--description', 'dodging drifting jellyfish'];

    run([join(dir, 'one.png'), ...args]);
    run([join(dir, 'two.png'), ...args]);

    assert.deepEqual(readFileSync(join(dir, 'one.png')), readFileSync(join(dir, 'two.png')));
});

test('a different name gives a different sprite', () => {
    /*
     * The negative control for the test above. Without it, a generator that
     * ignored its arguments entirely and emitted one fixed image would pass
     * the determinism check perfectly.
     */
    const dir = scratch();
    const made = ['diver', 'jellyfish', 'lantern', 'keeper'].map((name) => {
        const path = join(dir, `${name}.png`);
        run([path, '--name', name, '--kind', 'creature', '--description', `a ${name}`]);
        return readFileSync(path).toString('base64');
    });
    assert.equal(new Set(made).size, made.length, 'two different names produced the same image');
});

test('the sprite is actually drawn, not an empty canvas with a good header', () => {
    /*
     * THE ONE THAT CATCHES A CORRECT-LOOKING NOTHING. Every other assertion
     * here would pass over a 32x32 of fully transparent pixels. A real
     * sprite covers a decent part of its canvas and leaves some of it clear.
     */
    const dir = scratch();
    for (const name of ['diver', 'crab', 'shark', 'tide', 'keeper', 'lantern']) {
        const path = join(dir, `${name}.png`);
        run([path, '--name', name, '--kind', 'creature', '--description', `a ${name}`]);

        const image = decodePixels(readFileSync(path));
        const opaque = opaqueCount(image);
        const total = image.width * image.height;

        assert.ok(opaque > total * 0.10,
            `${name}: only ${opaque}/${total} pixels drawn -- that is a smudge, not a sprite`);
        assert.ok(opaque < total * 0.95,
            `${name}: ${opaque}/${total} pixels drawn -- a sprite needs a silhouette`);
    }
});

test('a sprite is bilaterally symmetric', () => {
    /*
     * Symmetry is most of what makes a small blob read as a creature, and it
     * is a property the cell grid is supposed to guarantee by construction
     * (mirrored about the centre line) rather than by chance.
     */
    const dir = scratch();
    const path = join(dir, 'sym.png');
    run([path, '--name', 'symmetry', '--kind', 'creature', '--description', 'a test']);

    const { width, height, rows } = decodePixels(readFileSync(path));
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width / 2; x += 1) {
            const mirror = width - 1 - x;
            assert.equal(rows[y][x * 4 + 3], rows[y][mirror * 4 + 3],
                `row ${y} is not symmetric at column ${x}`);
        }
    }
});

test('a tile covers its whole square, so terrain has no holes', () => {
    /* Sprites are cut out; terrain is not. A transparent pixel in a tile is
     * a hole in the floor. */
    const dir = scratch();
    const path = join(dir, 'tile.png');
    run([path, '--name', 'rock', '--kind', 'tile', '--description', 'trench wall']);

    const image = decodePixels(readFileSync(path));
    assert.equal(opaqueCount(image), image.width * image.height);
});

test('a size that is not a power of two is refused, by name', () => {
    const dir = scratch();
    for (const [w, h] of [[30, 32], [32, 30], [31, 31], [0, 32]]) {
        const result = run([join(dir, 'bad.png'), '--width', String(w), '--height', String(h)]);
        assert.equal(result.status, 2, `${w}x${h} should have been refused`);
        assert.match(result.stderr, /not a power of two/);
    }
});

test('a size over the cap is refused, because every byte lands in the .dol', () => {
    const dir = scratch();
    const result = run([join(dir, 'big.png'), '--width', '128', '--height', '128']);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /exceeds the 64px cap/);
});

test('--check passes a real texture and fails anything else', () => {
    const dir = scratch();
    const good = join(dir, 'good.png');
    run([good, '--name', 'ok', '--kind', 'prop', '--description', 'a crate']);
    assert.equal(run(['--check', good]).status, 0);

    /* Not a PNG at all. */
    const garbage = join(dir, 'garbage.png');
    writeFileSync(garbage, 'this is not a png');
    const bad = run(['--check', garbage]);
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /not a PNG/);

    /* A real PNG header with a non-power-of-two size: the exact file the
     * rule exists to keep out. Built by patching a good one's IHDR, so the
     * only thing wrong with it is the dimension. */
    const patched = join(dir, 'patched.png');
    const bytes = readFileSync(good);
    bytes.writeUInt32BE(30, 16);
    writeFileSync(patched, bytes);
    const refused = run(['--check', patched]);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /not power-of-two/);
});
