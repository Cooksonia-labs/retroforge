/*
 * railway.test.js -- what a host with no Docker needs from the server.
 *
 * Railway gives a service no Docker socket, so it cannot build games. The
 * deployment there is "site only": QUOVEL_BUILDS=off, a volume for the data,
 * and a health check that Railway's own checker can pass. These tests pin
 * the three server-side halves of that:
 *
 *   1. readBuilds() -- which spellings turn builds off, and that a typo
 *      leaves them ON (the loud direction: they fail at `docker run`).
 *   2. Every build route answers 501 not_configured, on both /api and
 *      /api/v1, and nothing that is not a build is caught by it.
 *   3. GET /healthz answers Railway's checker (Host: healthcheck.railway.app)
 *      while the host guard still refuses that Host everywhere else, and it
 *      fails when games/ cannot be read -- a volume that did not mount.
 *
 * The start script that links the data onto the volume
 * (deploy/railway-start.sh) is shell, and is checked by running it against a
 * scratch root; see the done-when in docs/DEPLOY.md, "Railway".
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { readBuilds } from '../../server/index.js';
import { BUILD_ROUTES } from '../../server/app.js';

let createApp;
let expressAvailable = true;
try {
    const app = await import('../../server/app.js');
    createApp = app.createApp;
    await app.loadExpress();
} catch {
    expressAvailable = false;
}

const PUBLIC = 'quovel.example';

function scratch({ games = true } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'quovel-railway-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const sub of ['dist', 'public', 'state']) mkdirSync(join(dir, sub), { recursive: true });
    if (games) mkdirSync(join(dir, 'games'), { recursive: true });
    writeFileSync(join(dir, 'public', 'index.html'), '<!doctype html><title>x</title>');
    return dir;
}

const QUEUE = {
    job: () => null, activeJobs: () => [], position: () => null, enqueue() {}, buildJob: () => null,
};

async function serve({ buildsAvailable, games = true } = {}) {
    const repoRoot = scratch({ games });
    const app = await createApp({
        repoRoot,
        queue: QUEUE,
        buildsAvailable,
        publicOrigin: `https://${PUBLIC}`,
        hostCheck: true,
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    return server.address().port;
}

/* fetch() will not send a Host header of the caller's choosing; this will. */
function call(port, method, path, { host = PUBLIC, body = null } = {}) {
    return new Promise((resolve, reject) => {
        const headers = { host };
        if (body !== null) headers['content-type'] = 'application/json';
        const req = request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
            let text = '';
            res.on('data', (chunk) => { text += chunk; });
            res.on('end', () => resolve({ status: res.statusCode, body: text }));
        });
        req.on('error', reject);
        if (body !== null) req.write(JSON.stringify(body));
        req.end();
    });
}

/* ------------------------------------------------------------ readBuilds */

test('QUOVEL_BUILDS turns builds off only when it plainly says so', () => {
    assert.equal(readBuilds({}), true, 'unset means on: an existing deployment changes nothing');
    for (const off of ['off', 'OFF', ' off ', '0', 'false', 'no']) {
        assert.equal(readBuilds({ QUOVEL_BUILDS: off }), false, off);
    }
    for (const on of ['on', '1', 'true', 'yes', 'of', '']) {
        assert.equal(readBuilds({ QUOVEL_BUILDS: on }), true, JSON.stringify(on));
    }
});

/* ------------------------------------------------------ the build routes */

const BUILDS = [
    '/api/forge',
    '/api/forge/local',
    '/api/surprise',
    '/api/games/slack-water/remix',
    '/api/build',
    '/api/build/repo',
    '/api/build/project',
    '/api/studio/ask',
];

test('the guard list names exactly the build routes', () => {
    for (const path of BUILDS) {
        assert.ok(BUILD_ROUTES.some((route) => route.test(path)), path);
    }
    /* Not builds: a GitHub task has no build step, and reads are never POSTs
     * a guard on POST could catch -- but the paths must not match either. */
    for (const path of ['/api/github/task', '/api/forge/abc/stream', '/api/games', '/api/me',
        '/api/games/slack-water', '/api/studio/session', '/api/build/123']) {
        assert.equal(BUILD_ROUTES.some((route) => route.test(path)), false, path);
    }
});

test('with builds off, every build route answers 501 not_configured on /api and /api/v1',
    { skip: !expressAvailable }, async () => {
        const port = await serve({ buildsAvailable: false });
        for (const path of BUILDS) {
            for (const url of [path, path.replace('/api/', '/api/v1/')]) {
                const res = await call(port, 'POST', url, { body: { prompt: 'a game' } });
                assert.equal(res.status, 501, url);
                const body = JSON.parse(res.body);
                assert.equal(body.code, 'not_configured', url);
                assert.match(body.error, /cannot build games/, url);
            }
        }
    });

test('with builds off, the rest of the site still answers', { skip: !expressAvailable }, async () => {
    const port = await serve({ buildsAvailable: false });
    assert.equal((await call(port, 'GET', '/api/games')).status, 200);
    assert.equal((await call(port, 'GET', '/')).status, 200);
    const me = JSON.parse((await call(port, 'GET', '/api/me')).body);
    assert.equal(me.buildsAvailable, false);
});

test('with builds on, nothing is caught and /api/me says so', { skip: !expressAvailable }, async () => {
    const port = await serve({});
    const res = await call(port, 'POST', '/api/forge', { body: { prompt: 'a game' } });
    assert.notEqual(res.status, 501, 'the guard is only installed when builds are off');
    const me = JSON.parse((await call(port, 'GET', '/api/me')).body);
    assert.equal(me.buildsAvailable, true);
});

/* ---------------------------------------------------------------- /healthz */

test("/healthz answers Railway's checker, and the host guard still refuses it elsewhere",
    { skip: !expressAvailable }, async () => {
        const port = await serve({ buildsAvailable: false });
        const health = await call(port, 'GET', '/healthz', { host: 'healthcheck.railway.app' });
        assert.equal(health.status, 200);
        assert.equal(health.body, 'ok\n');

        /* The exemption is one word long and one route wide. */
        assert.equal((await call(port, 'GET', '/api/games', { host: 'healthcheck.railway.app' })).status, 421);
        assert.equal((await call(port, 'GET', '/api/me', { host: 'healthcheck.railway.app' })).status, 421);
    });

test('/healthz fails when games/ cannot be read -- a volume that did not mount',
    { skip: !expressAvailable }, async () => {
        const port = await serve({ games: false });
        const res = await call(port, 'GET', '/healthz', { host: 'healthcheck.railway.app' });
        assert.equal(res.status, 503);
        assert.equal(res.body, 'unavailable\n');
    });
