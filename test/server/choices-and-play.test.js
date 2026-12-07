/*
 * choices-and-play.test.js -- the two things Prompt 48 added to a game's page.
 *
 *  - choices.md (the gaps the agent filled) is read as plain bullets, capped,
 *    and anything that is not a bullet is ignored.
 *  - GET /play/<slug>/<file> serves a Godot web build, refuses anything that
 *    is not a plain file name, and a private game's build is not reachable by
 *    a stranger -- the same rule /downloads follows.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CHOICES, MAX_CHOICES, readChoices, readGameDetail } from '../../server/games.js';

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'quovel-play-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(join(dir, 'games'), { recursive: true });
    mkdirSync(join(dir, 'dist'), { recursive: true });
    mkdirSync(join(dir, 'public'), { recursive: true });
    return dir;
}

test('readChoices keeps bullets only, at most ten, each trimmed', () => {
    const dir = scratch();
    assert.deepEqual(readChoices(dir), [], 'no file means no choices, not an error');
    const lines = ['# What I decided', '', 'prose that is not a bullet',
        '- The keeper has three lives.', '* Monsters come in five waves.',
        `- ${'x'.repeat(300)}`];
    for (let i = 0; i < 20; i += 1) lines.push(`- extra ${i}`);
    writeFileSync(join(dir, CHOICES), lines.join('\n'));
    const choices = readChoices(dir);
    assert.equal(choices.length, MAX_CHOICES);
    assert.equal(choices[0], 'The keeper has three lives.');
    assert.equal(choices[1], 'Monsters come in five waves.');
    assert.ok(choices[2].length <= 200);
});

function game(repoRoot, slug, { visibility = 'public', owner = null } = {}) {
    const dir = join(repoRoot, 'games', slug);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'game.json'), JSON.stringify({
        title: 'Lamp', prompt: 'a lamp', template: 'top-down', target: 'wii',
        createdAt: '2026-12-06T00:00:00Z', status: 'ok', parent: null,
        visibility, owner,
    }));
    writeFileSync(join(dir, CHOICES), '- The lamp is amber.\n');
    const play = join(repoRoot, 'dist', slug, 'godot');
    mkdirSync(play, { recursive: true });
    writeFileSync(join(play, 'index.html'), '<script src="index.js"></script>');
    writeFileSync(join(play, 'index.wasm'), Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]));
}

test('the detail carries choices and a browserPlay link when a web build exists', () => {
    const repoRoot = scratch();
    game(repoRoot, 'lamp');
    const detail = readGameDetail({ repoRoot, slug: 'lamp' });
    assert.deepEqual(detail.choices, ['The lamp is amber.']);
    assert.match(detail.browserPlay, /\/play\/lamp\/index\.html$/);

    mkdirSync(join(repoRoot, 'games', 'no-web'), { recursive: true });
    writeFileSync(join(repoRoot, 'games', 'no-web', 'game.json'), JSON.stringify({
        title: 'X', prompt: 'x', template: 'top-down', target: 'wii',
        createdAt: '2026-12-06T00:00:00Z', status: 'ok', parent: null, visibility: 'public',
    }));
    assert.equal(readGameDetail({ repoRoot, slug: 'no-web' }).browserPlay, null);
});

let createApp;
let expressAvailable = true;
try {
    const app = await import('../../server/app.js');
    createApp = app.createApp;
    await app.loadExpress();
} catch {
    expressAvailable = false;
}

test('GET /play serves the build, refuses bad names, and hides private games', { skip: !expressAvailable }, async () => {
    const repoRoot = scratch();
    game(repoRoot, 'lamp');
    game(repoRoot, 'secret-lamp', { visibility: 'private', owner: 'github:1' });
    const app = await createApp({
        repoRoot,
        queue: { job: () => null, activeJobs: () => [], position: () => null, enqueue() {} },
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;

    const page = await fetch(`${base}/play/lamp/index.html`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /index\.js/);

    const wasm = await fetch(`${base}/play/lamp/index.wasm`);
    assert.equal(wasm.status, 200);
    assert.match(wasm.headers.get('content-type') ?? '', /wasm/);

    assert.equal((await fetch(`${base}/play/lamp/.hidden`)).status, 404);
    assert.equal((await fetch(`${base}/play/lamp/missing.pck`)).status, 404);
    assert.equal((await fetch(`${base}/play/..%2Fgames/index.html`)).status, 404);
    assert.equal((await fetch(`${base}/play/secret-lamp/index.html`)).status, 404,
        'a private game\'s build must not be reachable by a stranger');
});
