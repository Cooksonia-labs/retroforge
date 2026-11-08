/*
 * scripts/gen-obj.py and scripts/obj2gx.py -- the .obj-to-GX pipeline, driven
 * through their real CLIs.
 *
 * Run for real rather than faked, as gen-art.test.js runs the sprite
 * generator: the thing under test IS the contract between a command line and
 * some bytes on disk, and a fake of it would be a fake of the thing that
 * matters.
 *
 * THE BLOB IS DECODED HERE, with node's own DataView, not header-checked. A
 * baker that wrote a perfect header over the wrong arrays would pass every
 * shape of test except this one -- and on a console nobody here can watch, a
 * model that draws as nothing is the worst failure available.
 *
 * BIG-ENDIAN IS ASSERTED, not assumed. powerpc-eabi is big-endian and this
 * host is not, so a baker that used struct's native order would produce a file
 * that reads back perfectly in a host test written the same careless way and
 * draws garbage on the console. Every read below passes `false` for
 * littleEndian, and one test checks a known float byte for byte.
 *
 * AND THE ORACLE IS PROVED TO BITE. --check exists to refuse what the
 * console's loader would refuse, so each of its refusals is driven with a
 * mutated blob: a header check that passes a truncated container is the lesson
 * Prompt 25 recorded, and an index that points past the vertex array draws
 * from memory that is not the model's.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
/*
 * TWO DIRECTORIES, AND THE SPLIT IS devkitPro's FAULT RATHER THAN A CHOICE.
 *
 * The .obj is the editable source and the .bin is its baked form -- and the
 * obvious arrangement, .obj committed with the .bin produced by a Makefile
 * rule, does not work: base_rules collects everything in $(DATA) on its FIRST
 * pass, before any rule in the project Makefile has run, so a .bin generated
 * during the build is invisible to the build that generated it. An .obj left
 * in data/ is collected too, as `courier.obj.o`, with no rule to make it.
 *
 * So assets/ holds the sources and data/ holds committed build inputs, and
 * scripts/check-model-build.sh re-bakes and compares bytes so the two cannot
 * drift. See .gitignore's note.
 */
const ASSET_DIR = join(REPO_ROOT, 'templates', 'stealth-3d', 'assets');
const DATA_DIR = join(REPO_ROOT, 'templates', 'stealth-3d', 'data');

const HEADER_SIZE = 40;
const FLAG_NORMALS = 1;
const FLAG_TEXCOORDS = 2;

function py(script, ...args) {
    const result = spawnSync('python3', [join('scripts', script), ...args], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
    });
    return {
        code: result.status,
        out: `${result.stdout ?? ''}${result.stderr ?? ''}`,
    };
}

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-obj-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

/** The blob, read the way the console reads it: big-endian. */
function decode(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const magic = String.fromCharCode(...bytes.subarray(0, 4));
    const version = view.getUint16(4, false);
    const flags = view.getUint16(6, false);
    const vertices = view.getUint16(8, false);
    const indexCount = view.getUint16(10, false);
    const bounds = [];
    for (let i = 0; i < 6; i += 1) {
        bounds.push(view.getFloat32(12 + i * 4, false));
    }

    let offset = HEADER_SIZE;
    const positions = [];
    for (let i = 0; i < vertices; i += 1) {
        positions.push([
            view.getFloat32(offset, false),
            view.getFloat32(offset + 4, false),
            view.getFloat32(offset + 8, false),
        ]);
        offset += 12;
    }
    const normals = [];
    if (flags & FLAG_NORMALS) {
        for (let i = 0; i < vertices; i += 1) {
            normals.push([
                view.getFloat32(offset, false),
                view.getFloat32(offset + 4, false),
                view.getFloat32(offset + 8, false),
            ]);
            offset += 12;
        }
    }
    if (flags & FLAG_TEXCOORDS) {
        offset += vertices * 8;
    }
    const indices = [];
    for (let i = 0; i < indexCount; i += 1) {
        indices.push(view.getUint16(offset, false));
        offset += 2;
    }

    return { magic, version, flags, vertices, indexCount, bounds, positions, normals, indices, end: offset };
}

/*
 * A WHOLE cube, all six sides. The first draft of this fixture had only the
 * two z-facing sides -- and with four faces no position is ever shared between
 * two normals, so the welding test below passed while proving nothing about
 * welding. A reduced corpus blind to the property it is meant to show is worse
 * than no corpus: it reads as coverage.
 *
 * Six flat sides over eight corners is 8 x 3 = 24 welded vertices, which is
 * the number that distinguishes welding by TRIPLE from welding by POSITION.
 */
const CUBE = `# a unit cube, flat-shaded on all six sides
v -1 -1 -1
v  1 -1 -1
v  1  1 -1
v -1  1 -1
v -1 -1  1
v  1 -1  1
v  1  1  1
v -1  1  1
vn  0  0 -1
vn  0  0  1
vn -1  0  0
vn  1  0  0
vn  0 -1  0
vn  0  1  0
f 1//1 3//1 2//1
f 1//1 4//1 3//1
f 5//2 6//2 7//2
f 5//2 7//2 8//2
f 1//3 5//3 8//3
f 1//3 8//3 4//3
f 2//4 3//4 7//4
f 2//4 7//4 6//4
f 1//5 2//5 6//5
f 1//5 6//5 5//5
f 4//6 8//6 7//6
f 4//6 7//6 3//6
`;

function bake(objText, { name = 'm' } = {}) {
    const dir = scratch();
    const obj = join(dir, `${name}.obj`);
    const bin = join(dir, `${name}.bin`);
    writeFileSync(obj, objText);
    const run = py('obj2gx.py', obj, '-o', bin);
    return { dir, obj, bin, run };
}

/* ------------------------------------------------------------- the bake */

test('a cube bakes to welded vertices, triangles and a bounding box', () => {
    const { bin, run } = bake(CUBE);
    assert.equal(run.code, 0, run.out);

    const model = decode(readFileSync(bin));
    assert.equal(model.magic, 'RFM1');
    assert.equal(model.version, 1);
    assert.equal(model.flags, FLAG_NORMALS, 'the cube has normals and no texcoords');

    /*
     * 24, NOT 8. Eight positions, each appearing with three different face
     * normals -- which is the assertion that proves welding is by TRIPLE and
     * not by position. Welding by position alone would give 8 vertices with
     * averaged normals and round the cube's corners off, and no header check
     * would notice.
     */
    assert.equal(model.vertices, 24, 'eight corners, three face normals each');
    assert.equal(model.indexCount, 36, 'twelve triangles');
    assert.deepEqual(model.bounds, [-1, -1, -1, 1, 1, 1]);
    assert.equal(model.end, readFileSync(bin).length, 'the arrays should fill the file exactly');
});

test('one position with three normals becomes three vertices, each distinct', () => {
    /*
     * The same property stated so it cannot pass by coincidence. The corner
     * (-1,-1,-1) is in three of the cube's sides, so three baked vertices must
     * share its position and all three normals must differ.
     */
    const { bin } = bake(CUBE);
    const model = decode(readFileSync(bin));

    const atCorner = model.positions
        .map((p, i) => [p, model.normals[i]])
        .filter(([p]) => p[0] === -1 && p[1] === -1 && p[2] === -1);

    assert.equal(atCorner.length, 3, 'the shared corner should appear once per face');
    const seen = new Set(atCorner.map(([, n]) => n.join(',')));
    assert.equal(seen.size, 3, `the three normals should all differ, got ${[...seen].join(' | ')}`);
});

test('every index is inside the vertex array', () => {
    const { bin } = bake(CUBE);
    const model = decode(readFileSync(bin));
    for (const index of model.indices) {
        assert.ok(index < model.vertices, `index ${index} against ${model.vertices} vertices`);
    }
});

test('the numbers are BIG-endian, checked byte for byte', () => {
    /*
     * Not a round trip -- a round trip through one wrong endianness is
     * self-consistent. 1.0 as IEEE-754 big-endian is 3f 80 00 00; little
     * would be 00 00 80 3f, and the console would read 1.0 as 4.6e-41.
     */
    const { bin } = bake('v 1 0 0\nv 0 1 0\nv 0 0 1\nvn 0 1 0\nf 1//1 2//1 3//1\n');
    const bytes = readFileSync(bin);

    /* The first position's x is 1.0, at the start of the arrays. */
    assert.deepEqual(
        [...bytes.subarray(HEADER_SIZE, HEADER_SIZE + 4)],
        [0x3f, 0x80, 0x00, 0x00],
        'a float was written in the host\'s byte order, not the target\'s',
    );
    /* And the vertex count, a u16, reads 3 big-endian and 768 little. */
    assert.deepEqual([...bytes.subarray(8, 10)], [0x00, 0x03]);
});

/* -------------------------------------------- what the baker refuses */

test('a .obj with no faces is refused -- vertices alone draw nothing', () => {
    const { run } = bake('v 0 0 0\nv 1 0 0\nv 0 1 0\n');
    assert.notEqual(run.code, 0);
    assert.match(run.out, /no faces/);
});

test('a face index out of range is refused with the line number', () => {
    const { run } = bake('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 9\n');
    assert.notEqual(run.code, 0);
    assert.match(run.out, /line 4/);
    assert.match(run.out, /index 9 is outside the 3 declared/);
});

test('a one-based index of 0 is refused, not read as the first vertex', () => {
    /* `f 0 1 2` is the mistake somebody makes writing an .obj by hand after a
     * career of zero-based arrays. Reading it as vertex 1 would shift the
     * whole face by one and draw a wrong triangle silently. */
    const { run } = bake('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 0 1 2\n');
    assert.notEqual(run.code, 0);
    assert.match(run.out, /indices start at 1/);
});

test('normals on some faces and not others is refused, because GX needs one array', () => {
    /*
     * The silent failure this prevents: writing a zero normal for the faces
     * that have none lights them black, which reads as a shading bug a long
     * way from the .obj that caused it.
     */
    const { run } = bake(
        'v 0 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 0\nvn 0 0 1\n'
        + 'f 1//1 2//1 3//1\nf 2 4 3\n',
    );
    assert.notEqual(run.code, 0);
    assert.match(run.out, /one array for all/);
});

test('a face with two corners is refused', () => {
    const { run } = bake('v 0 0 0\nv 1 0 0\nf 1 2\n');
    assert.notEqual(run.code, 0);
    assert.match(run.out, /at least 3 corners/);
});

test('grouping and material lines are skipped, not refused', () => {
    /* A .obj straight out of Blender has all of them. */
    const { run, bin } = bake(
        'mtllib depot.mtl\no thing\ng part\ns off\nusemtl stone\n'
        + 'v 0 0 0\nv 1 0 0\nv 0 1 0\nvn 0 0 1\nf 1//1 2//1 3//1\n',
    );
    assert.equal(run.code, 0, run.out);
    assert.equal(decode(readFileSync(bin)).vertices, 3);
});

/* ------------------------------------- the oracle, proved to bite */

test('--check accepts what the baker wrote', () => {
    const { bin } = bake(CUBE);
    const run = py('obj2gx.py', '--check', bin);
    assert.equal(run.code, 0, run.out);
    assert.match(run.out, /24 vertices, 12 triangles/);
});

test('--check refuses a wrong magic', () => {
    const { bin, dir } = bake(CUBE);
    const bytes = readFileSync(bin);
    bytes[0] ^= 0xff;
    const mutant = join(dir, 'bad-magic.bin');
    writeFileSync(mutant, bytes);

    const run = py('obj2gx.py', '--check', mutant);
    assert.notEqual(run.code, 0);
    assert.match(run.out, /does not start with RFM1/);
});

test('--check refuses a TRUNCATED blob, which a header check would pass', () => {
    /*
     * The Prompt 25 lesson, in this format. Every byte of the header is still
     * correct here; what is missing is the end of the index array, and the
     * only thing that notices is computing the size the counts imply.
     */
    const { bin, dir } = bake(CUBE);
    const bytes = readFileSync(bin);
    const mutant = join(dir, 'truncated.bin');
    writeFileSync(mutant, bytes.subarray(0, bytes.length - 6));

    const run = py('obj2gx.py', '--check', mutant);
    assert.notEqual(run.code, 0);
    assert.match(run.out, /its own header says it should be/);
    assert.match(run.out, /not a file that is all there/);
});

test('--check refuses an index that points past the vertex array', () => {
    /*
     * On a console this draws from memory that is not the model's. There is no
     * fault, no error and no warning -- just triangles made of whatever was
     * next in RAM.
     */
    const { bin, dir } = bake(CUBE);
    const bytes = readFileSync(bin);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    view.setUint16(bytes.length - 2, 999, false);
    const mutant = join(dir, 'wild-index.bin');
    writeFileSync(mutant, bytes);

    const run = py('obj2gx.py', '--check', mutant);
    assert.notEqual(run.code, 0);
    assert.match(run.out, /index of 999 against 24 vertices/);
    assert.match(run.out, /memory that is not its own/);
});

test('--check refuses an index count that is not whole triangles', () => {
    const { bin, dir } = bake(CUBE);
    const bytes = readFileSync(bin);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    view.setUint16(10, 35, false);
    const mutant = join(dir, 'odd-indices.bin');
    writeFileSync(mutant, bytes);

    const run = py('obj2gx.py', '--check', mutant);
    assert.notEqual(run.code, 0);
    assert.match(run.out, /not whole triangles/);
});

/* --------------------------------------------- the committed meshes */

test('the committed .obj files are what gen-obj.py produces', () => {
    /*
     * The regeneration check, and the reason a generator exists for files that
     * are committed. A checker that only parsed them would pass a file
     * somebody hand-edited and never regenerated; what is worth knowing is
     * whether the committed bytes are still the arithmetic's.
     */
    const run = py('gen-obj.py', '--check', ASSET_DIR);
    assert.equal(run.code, 0, run.out);
    assert.match(run.out, /3 meshes/);
});

test('the regeneration check BITES on a hand-edited mesh', () => {
    /*
     * Without this the test above passes for a checker that compares nothing.
     * A vertex is moved in a copy of the directory and the check must fail,
     * naming the file.
     */
    const dir = scratch();
    const run = py('gen-obj.py', '--out', dir);
    assert.equal(run.code, 0, run.out);

    const path = join(dir, 'crate.obj');
    const edited = readFileSync(path, 'utf8').replace('v -0.5000 0.0000 -0.5000', 'v -0.6000 0.0000 -0.5000');
    assert.notEqual(edited, readFileSync(path, 'utf8'), 'the edit did not apply');
    writeFileSync(path, edited);

    const after = py('gen-obj.py', '--check', dir);
    assert.notEqual(after.code, 0);
    assert.match(after.out, /crate\.obj is not what gen-obj\.py produces/);
    assert.match(after.out, /the \.obj is the editable source/);
});

test('each committed mesh bakes, and the cast is small enough to reason about', () => {
    /*
     * The frame budget, stated where somebody will see it. The acceptance bar
     * for this starter is 60fps on real hardware, so the whole cast being 192
     * triangles is a fact worth pinning: a mesh that quietly became a few
     * thousand would make the budget unanalysable before anything had been
     * measured, and that is a decision somebody should have to make on purpose.
     */
    const dir = scratch();
    let triangles = 0;
    for (const name of ['courier', 'watchman', 'crate']) {
        const bin = join(dir, `${name}.bin`);
        const run = py('obj2gx.py', join(ASSET_DIR, `${name}.obj`), '-o', bin);
        assert.equal(run.code, 0, run.out);

        const model = decode(readFileSync(bin));
        assert.equal(model.flags, FLAG_NORMALS, `${name} should carry normals and no texcoords`);
        assert.ok(model.vertices > 0 && model.indexCount > 0, `${name} is empty`);
        triangles += model.indexCount / 3;
    }
    assert.equal(triangles, 192, 'the three meshes together');
});

test('the meshes stand on the floor, which is what the camera and the level assume', () => {
    /*
     * A figure whose feet are at y = -0.9 instead of 0 sinks through the floor
     * on the console and nowhere else -- the host tests do not render, and the
     * .obj looks fine in any viewer that centres what it is given.
     */
    const dir = scratch();
    py('gen-obj.py', '--out', dir);
    for (const name of ['courier', 'watchman', 'crate']) {
        const bin = join(dir, `${name}.bin`);
        py('obj2gx.py', join(dir, `${name}.obj`), '-o', bin);
        const { bounds } = decode(readFileSync(bin));
        assert.equal(bounds[1], 0, `${name}'s lowest point should be y = 0, got ${bounds[1]}`);
    }
});

test('the committed .bin files are what their .obj sources bake to', () => {
    /*
     * THE HOST HALF OF scripts/check-model-build.sh, which needs Docker and so
     * only runs in smoke.sh. This needs neither, so it runs on every `make
     * test` -- and the thing it catches is the one the arrangement invites:
     * the .bin is a committed build INPUT, so somebody who edits an .obj and
     * forgets to re-bake gets a perfectly green build of the OLD mesh. That
     * looks like the edit not having worked.
     */
    const dir = scratch();
    for (const name of ['courier', 'watchman', 'crate']) {
        const fresh = join(dir, `${name}.bin`);
        const run = py('obj2gx.py', join(ASSET_DIR, `${name}.obj`), '-o', fresh);
        assert.equal(run.code, 0, run.out);

        assert.deepEqual(
            readFileSync(fresh),
            readFileSync(join(DATA_DIR, `${name}.bin`)),
            `templates/stealth-3d/data/${name}.bin is not what ${name}.obj bakes to -- `
            + `re-run: python3 scripts/obj2gx.py templates/stealth-3d/assets/${name}.obj `
            + `-o templates/stealth-3d/data/${name}.bin`,
        );
    }
});

test('the committed .bin files pass the oracle', () => {
    /* They are what the console actually reads, so they are what has to be
     * well-formed -- the bake above being correct is a separate claim from the
     * committed bytes being valid. */
    for (const name of ['courier', 'watchman', 'crate']) {
        const run = py('obj2gx.py', '--check', join(DATA_DIR, `${name}.bin`));
        assert.equal(run.code, 0, run.out);
    }
});
