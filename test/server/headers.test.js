/*
 * headers.test.js -- every response carries the security headers, pages and
 * API alike, and a refusal does too.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SECURITY_HEADERS } from '../../server/headers.js';

let createApp;
let expressAvailable = true;
try {
    const app = await import('../../server/app.js');
    createApp = app.createApp;
    await app.loadExpress();
} catch {
    expressAvailable = false;
}

async function serve() {
    const repoRoot = mkdtempSync(join(tmpdir(), 'quovel-headers-'));
    test.after(() => rmSync(repoRoot, { recursive: true, force: true }));
    for (const sub of ['games', 'dist', 'public']) mkdirSync(join(repoRoot, sub), { recursive: true });
    writeFileSync(join(repoRoot, 'public', 'index.html'), '<!doctype html><title>x</title>');
    const app = await createApp({
        repoRoot,
        queue: { job: () => null, activeJobs: () => [], position: () => null, enqueue() {} },
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    return `http://127.0.0.1:${server.address().port}`;
}

test('a page, an API answer and a 404 all carry the security headers', { skip: !expressAvailable }, async () => {
    const base = await serve();
    for (const path of ['/', '/api/story/shape?hours=1', '/api/v1/story/shape?hours=1', '/no-such-page']) {
        const res = await fetch(`${base}${path}`);
        for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
            assert.equal(res.headers.get(name), value, `${path} carries ${name}`);
        }
    }
});

test('framing is limited to the site itself, never denied outright -- game.html frames /play/', () => {
    assert.match(SECURITY_HEADERS['Content-Security-Policy'], /frame-ancestors 'self'/);
    assert.equal(SECURITY_HEADERS['X-Frame-Options'], 'SAMEORIGIN');
});
