/*
 * desktop-downloads.test.js -- the Windows, Mac and Linux downloads of a
 * Godot game (dist/<slug>-<platform>.zip, from package-godot.sh).
 *
 *  - The detail lists only the zips that exist, Windows first, with a size.
 *  - GET /desktop/<slug>/<platform> sends the zip as an attachment, refuses an
 *    unknown platform, and a private game's build is not reachable by a
 *    stranger -- the same rule /play and /downloads follow.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DESKTOP_PLATFORMS, desktopDownloads, readGameDetail } from '../../server/games.js';

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'quovel-desktop-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const sub of ['games', 'dist', 'public']) mkdirSync(join(dir, sub), { recursive: true });
    return dir;
}

function game(repoRoot, slug, { visibility = 'public', owner = null, platforms = ['windows', 'linux'] } = {}) {
    const dir = join(repoRoot, 'games', slug);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'game.json'), JSON.stringify({
        title: 'Saltworks', prompt: 'a stealth game', template: 'stealth', target: 'wii',
        createdAt: '2026-12-06T00:00:00Z', status: 'ok', parent: null, visibility, owner,
    }));
    for (const p of platforms) {
        writeFileSync(join(repoRoot, 'dist', `${slug}-${p}.zip`), Buffer.alloc(2_500_000, 7));
    }
}

test('the platforms are Windows, Mac and Linux, in that order', () => {
    assert.deepEqual(DESKTOP_PLATFORMS.map((p) => p.platform), ['windows', 'macos', 'linux']);
});

test('the detail lists only the desktop zips that exist, with their size', () => {
    const repoRoot = scratch();
    game(repoRoot, 'saltworks');
    const detail = readGameDetail({ repoRoot, slug: 'saltworks' });
    assert.deepEqual(detail.desktopDownloads.map((d) => d.platform), ['windows', 'linux']);
    assert.equal(detail.desktopDownloads[0].label, 'Windows');
    assert.match(detail.desktopDownloads[0].url, /\/desktop\/saltworks\/windows$/);
    assert.equal(detail.desktopDownloads[0].bytes, 2_500_000);

    game(repoRoot, 'web-only', { platforms: [] });
    assert.deepEqual(readGameDetail({ repoRoot, slug: 'web-only' }).desktopDownloads, []);
    assert.deepEqual(desktopDownloads(repoRoot, '../etc'), [], 'a bad slug lists nothing');
});

/*
 * A Godot game -- a folder with project.godot -- runs on a computer, not a
 * console: no console rows, no SD or disc link even if a stray zip of that
 * name exists, and `platform` says so for the page and the gallery card.
 */
test('a Godot game is a desktop game: no console rows, no SD link', () => {
    const repoRoot = scratch();
    game(repoRoot, 'slack-water', { platforms: ['windows', 'macos', 'linux'] });
    writeFileSync(join(repoRoot, 'games', 'slack-water', 'project.godot'), 'config_version=5\n');
    writeFileSync(join(repoRoot, 'dist', 'slack-water-sd.zip'), 'stray');
    const detail = readGameDetail({ repoRoot, slug: 'slack-water' });
    assert.equal(detail.platform, 'desktop');
    assert.deepEqual(detail.builds, []);
    assert.equal(detail.download, null, 'no SD card download for a desktop game');
    assert.equal(detail.discDownload, null);
    assert.deepEqual(detail.desktopDownloads.map((d) => d.platform), ['windows', 'macos', 'linux']);

    game(repoRoot, 'saltworks');
    assert.equal(readGameDetail({ repoRoot, slug: 'saltworks' }).platform, 'console', 'no project.godot: a console game');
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

test('GET /desktop sends the zip, refuses unknown platforms, and hides private games', { skip: !expressAvailable }, async () => {
    const repoRoot = scratch();
    game(repoRoot, 'saltworks');
    game(repoRoot, 'secret-works', { visibility: 'private', owner: 'github:1' });
    const app = await createApp({
        repoRoot,
        queue: { job: () => null, activeJobs: () => [], position: () => null, enqueue() {} },
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;

    const zip = await fetch(`${base}/desktop/saltworks/windows`);
    assert.equal(zip.status, 200);
    assert.match(zip.headers.get('content-disposition') ?? '', /attachment; filename="?saltworks-windows\.zip"?/);
    assert.equal((await zip.arrayBuffer()).byteLength, 2_500_000);

    assert.equal((await fetch(`${base}/desktop/saltworks/macos`)).status, 404, 'a platform with no build is a 404');
    assert.equal((await fetch(`${base}/desktop/saltworks/amiga`)).status, 404, 'an unknown platform is a 404');
    assert.equal((await fetch(`${base}/desktop/..%2Fdist/windows`)).status, 404);
    assert.equal((await fetch(`${base}/desktop/secret-works/windows`)).status, 404,
        'a private game\'s build must not be reachable by a stranger');
});
