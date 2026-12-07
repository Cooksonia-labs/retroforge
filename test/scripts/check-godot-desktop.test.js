/*
 * check-godot-desktop.test.js -- scripts/check-godot-desktop.py must PASS
 * well-formed desktop builds and FAIL each way a real one goes wrong while
 * the exporter still exits 0: no game embedded, a footer that points at
 * nothing, the wrong architecture, a Mac bundle with no pack. The binaries
 * are synthesised to the exact layouts the real exports were measured with
 * (an ELF/PE engine, then the pack, then an 8-byte size and GDPC).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../../scripts/check-godot-desktop.py', import.meta.url));
const python = spawnSync('python3', ['--version']).status === 0;
const zipper = spawnSync('python3', ['-c', 'import zipfile']).status === 0;

const ENGINE = 1_200_000;

function pack(body = 'game data') {
    return Buffer.concat([Buffer.from('GDPC'), Buffer.from(body)]);
}

function withFooter(engine, packBytes) {
    const size = Buffer.alloc(8);
    size.writeBigUInt64LE(BigInt(packBytes.length));
    return Buffer.concat([engine, packBytes, size, Buffer.from('GDPC')]);
}

function elf({ machine = 0x3e, cls = 2 } = {}) {
    const b = Buffer.alloc(ENGINE);
    b.set([0x7f, 0x45, 0x4c, 0x46], 0);
    b[4] = cls;
    b.writeUInt16LE(machine, 18);
    return b;
}

function pe({ machine = 0x8664 } = {}) {
    const b = Buffer.alloc(ENGINE);
    b.write('MZ', 0, 'latin1');
    b.writeUInt32LE(0x80, 0x3c);
    b.write('PE\0\0', 0x80, 'latin1');
    b.writeUInt16LE(machine, 0x84);
    return b;
}

function macZip(dir, files) {
    const script = [
        'import sys, zipfile',
        'z = zipfile.ZipFile(sys.argv[1], "w")',
        'for name, body in zip(sys.argv[2::2], sys.argv[3::2]):',
        '    z.writestr(name, body.encode("latin1"))',
        'z.close()',
    ].join('\n');
    const args = [join(dir, 'game.zip')];
    for (const [name, body] of Object.entries(files)) args.push(name, body);
    const r = spawnSync('python3', ['-c', script, ...args]);
    assert.equal(r.status, 0, String(r.stderr));
}

function desktop(layout) {
    const root = mkdtempSync(join(tmpdir(), 'quovel-desktop-'));
    test.after(() => rmSync(root, { recursive: true, force: true }));
    for (const [platform, make] of Object.entries(layout)) {
        const dir = join(root, platform);
        mkdirSync(dir);
        make(dir);
    }
    return root;
}

const goodLinux = (dir) => writeFileSync(join(dir, 'game.x86_64'), withFooter(elf(), pack()));
const goodWindows = (dir) => writeFileSync(join(dir, 'game.exe'), withFooter(pe(), pack()));
const goodMac = (dir) => macZip(dir, {
    'Game.app/Contents/Info.plist': '<plist/>',
    'Game.app/Contents/MacOS/Game': 'binary',
    'Game.app/Contents/Resources/Game.pck': 'GDPC....',
});

function run(dir) {
    return spawnSync('python3', [SCRIPT, dir], { encoding: 'utf8' });
}

test('passes a well-formed Linux, Windows and macOS build', { skip: !python || !zipper }, () => {
    const r = run(desktop({ linux: goodLinux, windows: goodWindows, macos: goodMac }));
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /OK/);
});

test('a template that exports only some platforms still passes', { skip: !python }, () => {
    assert.equal(run(desktop({ linux: goodLinux })).status, 0);
});

const failures = [
    ['an engine with no game embedded', { linux: (d) => writeFileSync(join(d, 'g.x86_64'), elf()) }, /no embedded game/],
    ['a footer that points at something that is not a pack', {
        linux: (d) => writeFileSync(join(d, 'g.x86_64'), withFooter(elf(), Buffer.from('XXXXgame'))),
    }, /does not point at a Godot pack/],
    ['a footer whose size does not fit the file', {
        linux: (d) => {
            const b = withFooter(elf(), pack());
            b.writeBigUInt64LE(BigInt(b.length * 2), b.length - 12);
            writeFileSync(join(d, 'g.x86_64'), b);
        },
    }, /does not fit the file/],
    ['an ARM Linux build where x86-64 was expected', {
        linux: (d) => writeFileSync(join(d, 'g.x86_64'), withFooter(elf({ machine: 0xb7 }), pack())),
    }, /not a 64-bit x86-64 ELF/],
    ['a Linux file that is not an executable', { linux: (d) => writeFileSync(join(d, 'g.x86_64'), 'hello') }, /not an ELF/],
    ['a Windows file with no PE header', {
        windows: (d) => {
            const b = withFooter(pe(), pack());
            b.write('XX\0\0', 0x80, 'latin1');
            writeFileSync(join(d, 'g.exe'), b);
        },
    }, /does not lead to a PE header/],
    ['a 32-bit Windows build', {
        windows: (d) => writeFileSync(join(d, 'g.exe'), withFooter(pe({ machine: 0x14c }), pack())),
    }, /not an x86-64/],
    ['a truncated engine', {
        windows: (d) => writeFileSync(join(d, 'g.exe'), withFooter(pe().subarray(0, 4096), pack())),
    }, /too small to be the engine/],
    ['a platform folder with no build in it', { linux: () => {} }, /no \*\.x86_64 build/],
];

for (const [what, layout, message] of failures) {
    test(`fails ${what}`, { skip: !python }, () => {
        const r = run(desktop(layout));
        assert.equal(r.status, 1, r.stdout);
        assert.match(r.stdout, message);
    });
}

test('fails a Mac bundle with no game pack', { skip: !python || !zipper }, () => {
    const r = run(desktop({
        macos: (d) => macZip(d, { 'Game.app/Contents/Info.plist': '<plist/>', 'Game.app/Contents/MacOS/Game': 'x' }),
    }));
    assert.equal(r.status, 1);
    assert.match(r.stdout, /no game pack/);
});

test('fails a Mac bundle whose pack is not a Godot pack', { skip: !python || !zipper }, () => {
    const r = run(desktop({
        macos: (d) => macZip(d, {
            'Game.app/Contents/Info.plist': '<plist/>',
            'Game.app/Contents/MacOS/Game': 'x',
            'Game.app/Contents/Resources/Game.pck': 'nope',
        }),
    }));
    assert.equal(r.status, 1);
    assert.match(r.stdout, /is not a Godot pack/);
});

test('fails a directory with no desktop builds at all', { skip: !python }, () => {
    const r = run(desktop({}));
    assert.equal(r.status, 1);
    assert.match(r.stdout, /no linux\/, windows\/ or macos\/ build/);
});
