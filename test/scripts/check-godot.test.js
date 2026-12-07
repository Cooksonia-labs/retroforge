/*
 * check-godot.test.js -- scripts/check-godot.py, the byte oracle for a Godot
 * web export, must PASS a well-formed export and FAIL each way a real export
 * goes wrong without the exporter noticing. Shown to bite, case by case.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../../scripts/check-godot.py', import.meta.url));

function exportDir({ html, js, wasm, pck } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'quovel-godot-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    if (html !== null) writeFileSync(join(dir, 'index.html'), html ?? '<script src="index.js"></script>');
    if (js !== null) writeFileSync(join(dir, 'index.js'), js ?? 'x'.repeat(20000));
    if (wasm !== null) writeFileSync(join(dir, 'index.wasm'), wasm ?? Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 9]));
    if (pck !== null) writeFileSync(join(dir, 'index.pck'), pck ?? Buffer.from('GDPC....'));
    return dir;
}

function run(dir) {
    return spawnSync('python3', [SCRIPT, dir], { encoding: 'utf8' });
}

const python = spawnSync('python3', ['--version']).status === 0;

test('a well-formed export passes', { skip: !python }, () => {
    const result = run(exportDir());
    assert.equal(result.status, 0, result.stdout + result.stderr);
});

for (const [name, broken, pattern] of [
    ['no page', { html: null }, /missing/],
    ['a page that never loads the engine', { html: '<p>hi</p>' }, /index\.js/],
    ['an unfilled shell', { html: '<script src="index.js"></script>$GODOT_URL' }, /placeholder/],
    ['a truncated loader', { js: 'tiny' }, /loader/],
    ['an engine that is not WebAssembly', { wasm: Buffer.from('notwasm!') }, /WebAssembly/],
    ['no game data', { pck: null }, /game data/],
    ['game data that is not a Godot pack', { pck: Buffer.from('ZIP!....') }, /GDPC/],
    ['a threaded export', { html: '<script src="index.js"></script><script>const GODOT_THREADS_ENABLED = true;</script>' }, /threaded/],
]) {
    test(`it fails on ${name}`, { skip: !python }, () => {
        const result = run(exportDir(broken));
        assert.equal(result.status, 1, `expected a failure for ${name}`);
        assert.match(result.stdout, pattern);
    });
}
