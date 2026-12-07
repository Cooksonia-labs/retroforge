/*
 * story-shape.test.js -- GET /api/story/shape and its /api/v1 twin: the
 * arithmetic half of story mode, free and account-free, and a bad length or
 * template is a 400 that says why rather than a 500.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
    const repoRoot = mkdtempSync(join(tmpdir(), 'quovel-story-api-'));
    test.after(() => rmSync(repoRoot, { recursive: true, force: true }));
    for (const sub of ['games', 'dist', 'public']) mkdirSync(join(repoRoot, sub), { recursive: true });
    const app = await createApp({
        repoRoot,
        queue: { job: () => null, activeJobs: () => [], position: () => null, enqueue() {} },
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    return `http://127.0.0.1:${server.address().port}`;
}

test('GET /api/story/shape answers with missions, acts and the schedule', { skip: !expressAvailable }, async () => {
    const base = await serve();
    const res = await fetch(`${base}/api/story/shape?hours=5`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.missions, 15);
    assert.equal(body.acts.length, 3);
    assert.equal(body.schedule.length, 15);
    assert.deepEqual(body.presets, [0.5, 1, 2, 5, 10]);
    assert.ok(body.templates.includes('stealth') && body.templates.includes('cinematic'));
    assert.equal(body.template, 'cinematic', 'the default is the cinematic template');
    assert.match(body.labels.cinematic, /Cinematic/);
    const plain = await (await fetch(`${base}/api/story/shape?hours=5&template=stealth`)).json();
    assert.equal(plain.cutsceneMinutes, 0);

    const v1 = await fetch(`${base}/api/v1/story/shape?hours=1`);
    assert.equal(v1.status, 200);
    assert.equal((await v1.json()).missions, 3);
});

test('a bad length or template is a 400 that says why', { skip: !expressAvailable }, async () => {
    const base = await serve();
    const long = await fetch(`${base}/api/story/shape?hours=99`);
    assert.equal(long.status, 400);
    assert.match(JSON.stringify(await long.json()), /0\.5 to 20 hours/);
    const none = await fetch(`${base}/api/story/shape`);
    assert.equal(none.status, 400);
    const other = await fetch(`${base}/api/story/shape?hours=2&template=top-down`);
    assert.equal(other.status, 400);
    assert.match(JSON.stringify(await other.json()), /not available for/);
});
