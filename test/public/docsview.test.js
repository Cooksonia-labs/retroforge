/*
 * docsview.test.js -- the decisions /docs makes about the spec it is handed.
 *
 * Imports public/docsview.js, which touches no DOM at top level or anywhere
 * else, so this runs under `node --test` with no jsdom and no
 * devDependency -- the rule public/order.js, public/install.js and
 * public/qr-codec.js are written to.
 *
 * WHAT IS BEING GUARDED. The spec is the authority on which routes exist and
 * scripts/check-openapi.sh is what holds it equal to the server. What this
 * module could still get wrong is quieter: dropping an operation because its
 * tag was not declared, or hiding one behind a sort. A reference page missing
 * a route is a worse bug than one with an ugly layout, and it is invisible --
 * the spec would be complete, every gate would pass, and a reader would
 * conclude the route does not exist.
 *
 * The LAST test reads the real docs/openapi.yaml, so this file also fails if
 * the committed document stops rendering.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { curlFor, errorCodes, operations, sections, tagOrder } from '../../public/docsview.js';
import { parseYaml } from '../../server/yaml.js';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

const SPEC = {
    tags: [
        { name: 'forge', description: 'Making games.' },
        { name: 'games', description: 'Reading them.' },
    ],
    paths: {
        '/forge': {
            post: {
                tags: ['forge'],
                summary: 'Forge a game.',
                'x-forge-scope': 'forge',
                responses: { 503: { description: 'paused' }, 201: { description: 'queued' } },
            },
        },
        '/games': {
            get: { tags: ['games'], summary: 'List games.', responses: { 200: { description: 'ok' } } },
        },
        '/games/{slug}/visibility': {
            patch: {
                tags: ['games'],
                summary: 'Publish.',
                'x-forge-scope': 'publish',
                responses: { 200: { description: 'ok' } },
            },
        },
    },
    'x-forge-error-codes': {
        not_found: 'No such thing.',
        bad_request: 'Wrong shape.',
    },
};

/* ------------------------------------------------------------ operations */

test('every operation in the document is flattened, none dropped', () => {
    const rows = operations(SPEC);
    assert.equal(rows.length, 3);
    assert.deepEqual(rows.map((r) => `${r.method} ${r.path}`).sort(), [
        'GET /games',
        'PATCH /games/{slug}/visibility',
        'POST /forge',
    ]);
});

test('the scope comes off x-forge-scope, and is null when there is none', () => {
    const rows = operations(SPEC);
    const byKey = new Map(rows.map((r) => [`${r.method} ${r.path}`, r]));
    assert.equal(byKey.get('POST /forge').scope, 'forge');
    assert.equal(byKey.get('PATCH /games/{slug}/visibility').scope, 'publish');
    assert.equal(byKey.get('GET /games').scope, null);
});

test('responses are sorted by status, so 201 reads before 503', () => {
    /* The document writes them in whatever order was convenient; a reader
     * wants the success first. */
    const forge = operations(SPEC).find((r) => r.path === '/forge');
    assert.deepEqual(forge.responses.map((r) => r.status), ['201', '503']);
});

test('a missing summary or description is an empty string, not undefined', () => {
    /* public/docs.js tests these for truthiness to decide whether to render
     * a paragraph at all; `undefined` would print the word. */
    const [row] = operations({ paths: { '/x': { get: {} } } });
    assert.equal(row.summary, '');
    assert.equal(row.description, '');
    assert.deepEqual(row.responses, []);
});

test('a non-object operation is skipped rather than crashing the page', () => {
    /* `get:` with nothing under it parses to null, which is a legal thing to
     * write in YAML and must not take the whole reference down. */
    const rows = operations({ paths: { '/x': { get: null, post: { summary: 'ok' } } } });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].method, 'POST');
});

/* -------------------------------------------------------------- sections */

test('sections follow the document tag order, not the alphabet', () => {
    /*
     * The tags list is already in reading order -- make a game, then read it.
     * Alphabetical would put "account" first, which is the last thing
     * somebody arriving at the page cares about.
     */
    assert.deepEqual(tagOrder(SPEC), ['forge', 'games']);
    assert.deepEqual(sections(SPEC).map((s) => s.name), ['forge', 'games']);
});

test('an operation whose tag was never declared still appears', () => {
    /*
     * THE TEST THIS FILE EXISTS FOR. A route that fell off the page because
     * somebody forgot a tag is the quietest documentation bug available: the
     * spec is complete, check-openapi.sh passes, and the page is missing a
     * route. So an undeclared tag becomes a section of its own at the end
     * rather than a filter.
     */
    const spec = {
        ...SPEC,
        paths: {
            ...SPEC.paths,
            '/orphan': { get: { tags: ['nowhere'], summary: 'forgotten', responses: {} } },
        },
    };
    const names = sections(spec).map((s) => s.name);
    assert.deepEqual(names, ['forge', 'games', 'nowhere']);
    assert.equal(sections(spec).at(-1).operations[0].path, '/orphan');
});

test('an operation with NO tag at all still appears', () => {
    const spec = { paths: { '/untagged': { get: { summary: 'x', responses: {} } } } };
    const shown = sections(spec);
    assert.equal(shown.length, 1);
    assert.equal(shown[0].operations[0].path, '/untagged');
});

test('no operation is lost between operations() and sections()', () => {
    /* The invariant, stated as arithmetic rather than as a list -- it holds
     * whatever the document grows into. */
    const spec = {
        ...SPEC,
        paths: {
            ...SPEC.paths,
            '/orphan': { get: { tags: ['nowhere'], responses: {} } },
            '/untagged': { get: { responses: {} } },
        },
    };
    const flat = operations(spec).length;
    const grouped = sections(spec).reduce((total, s) => total + s.operations.length, 0);
    assert.equal(grouped, flat);
});

test('an empty section is not rendered', () => {
    /* A tag declared and never used is a heading with nothing under it. */
    const spec = { tags: [{ name: 'unused' }, { name: 'forge' }], paths: SPEC.paths };
    assert.equal(sections(spec).some((s) => s.name === 'unused'), false);
});

test('operations within a section are ordered by path, then by method', () => {
    const spec = {
        tags: [{ name: 'account' }],
        paths: {
            '/me/key': {
                delete: { tags: ['account'], responses: {} },
                get: { tags: ['account'], responses: {} },
                put: { tags: ['account'], responses: {} },
            },
            '/me': { get: { tags: ['account'], responses: {} } },
        },
    };
    assert.deepEqual(
        sections(spec)[0].operations.map((o) => `${o.method} ${o.path}`),
        ['GET /me', 'GET /me/key', 'PUT /me/key', 'DELETE /me/key'],
    );
});

/* ----------------------------------------------------------- error codes */

test('error codes come back sorted, with their sentences', () => {
    assert.deepEqual(errorCodes(SPEC), [
        { code: 'bad_request', meaning: 'Wrong shape.' },
        { code: 'not_found', meaning: 'No such thing.' },
    ]);
});

test('a document with no code table yields an empty list rather than throwing', () => {
    assert.deepEqual(errorCodes({}), []);
    assert.deepEqual(errorCodes(undefined), []);
});

/* ------------------------------------------------------------------ curl */

test('an UNAUTHENTICATED write carries NO token header', () => {
    /*
     * THE BUG THE RENDERED PAGE FOUND. curlFor used to ask "is it a GET?",
     * which put `Authorization: Bearer $FORGE_TOKEN` on POST
     * /api/v1/device/code -- the route you call precisely because you have no
     * token yet. An example nobody can follow is worse than none, and nothing
     * but somebody trying it would have caught it.
     */
    for (const path of ['/device/code', '/device/token']) {
        const line = curlFor({ method: 'POST', path, auth: 'none' });
        assert.match(line, /-X POST/, path);
        assert.equal(/Authorization/.test(line), false, `${path} asks for a token you lack`);
        assert.match(line, /Content-Type: application\/json/, path);
    }
});

test('a SESSION-only route gets no token header either', () => {
    /* Those routes refuse a token on purpose, so a curl line carrying one
     * would demonstrate the 403 rather than the route. */
    const line = curlFor({ method: 'PUT', path: '/me/key', auth: 'session' });
    assert.equal(/Authorization/.test(line), false);
    assert.match(line, /-X PUT/);
});

test('a curl line for a write carries the token and the content type', () => {
    const line = curlFor({ method: 'POST', path: '/forge', auth: 'token' });
    assert.match(line, /-X POST/);
    assert.match(line, /Authorization: Bearer \$FORGE_TOKEN/);
    assert.match(line, /Content-Type: application\/json/);
    assert.match(line, /"\$FORGE_SERVER\/api\/v1\/forge"/);
});

test('a scoped READ still carries the token', () => {
    /* GET /build/{id} needs the `build` scope. A curl line for it without a
     * header would be an example that cannot work. */
    const line = curlFor({ method: 'GET', path: '/build/{id}', auth: 'token' });
    assert.match(line, /Authorization: Bearer/);
    assert.equal(/Content-Type/.test(line), false, 'a GET sends no body');
});

test('an OPTIONAL-auth read shows the header, because it shows you more', () => {
    /* GET /games works with no credential and returns your private games with
     * one, so the example that includes it is the more useful of the two. */
    const line = curlFor({ method: 'GET', path: '/games', auth: 'optional' });
    assert.match(line, /Authorization: Bearer/);
});

test('an operation with no auth field defaults to needing a token', () => {
    /* The strict direction: a shown header a route does not need still works;
     * a missing header a route does need does not. */
    const line = curlFor({ method: 'GET', path: '/x' });
    assert.match(line, /Authorization: Bearer/);
});

test('{braces} are left for the reader to fill rather than faked', () => {
    /* A plausible-looking `scrap-runner` would read as a real game that
     * happened to be there. */
    assert.match(curlFor({ method: 'GET', path: '/games/{slug}', auth: 'optional' }), /\{slug\}/);
});

test('a PATH-LEVEL `parameters` block is not rendered as a route', () => {
    /*
     * OpenAPI lets a path carry fixed fields beside its verbs, and a path with
     * a `{provider}` segment describes that segment ONCE for all three rather
     * than three times. Flattened blindly -- which is what this did -- the
     * page grew a row reading "PARAMETERS /me/key/{provider}", with no
     * summary and a curl command for a method that does not exist.
     *
     * On a fixture rather than only through the committed spec, so the rule is
     * asserted rather than today's document. The integration test below caught
     * it, which is how it was found; this one says what the rule is.
     */
    const spec = {
        tags: [{ name: 'account' }],
        paths: {
            '/me/key/{provider}': {
                parameters: [{
                    name: 'provider', in: 'path', required: true,
                    schema: { type: 'string', enum: ['anthropic', 'openai'] },
                }],
                summary: 'a path-level summary, which is also not an operation',
                get: {
                    tags: ['account'],
                    summary: 'Whether a key is stored for one provider.',
                    responses: { 200: { description: 'byok' } },
                },
            },
        },
    };

    const rows = operations(spec);
    assert.deepEqual(rows.map((row) => row.method), ['GET']);
    /* And nothing downstream invented a request for it. */
    for (const row of rows) {
        assert.match(curlFor(row), /^curl /);
    }
});

/* ------------------------------------------- the document actually shipped */

test('the committed docs/openapi.yaml renders into sections and codes', () => {
    /*
     * The integration case. Everything above uses a fixture, which proves the
     * logic and nothing about the real file -- and the real file is what a
     * reader loads. If this fails, /docs is broken for everybody even though
     * check-openapi.sh still says the routes agree.
     */
    const spec = parseYaml(readFileSync(`${REPO_ROOT}docs/openapi.yaml`, 'utf8'));

    const shown = sections(spec);
    assert.ok(shown.length >= 4, `expected several sections, got ${shown.length}`);

    const total = shown.reduce((sum, s) => sum + s.operations.length, 0);
    assert.equal(total, operations(spec).length, 'an operation was lost in grouping');
    assert.ok(total >= 25, `expected the whole surface, got ${total} operations`);

    /* Every operation a reader meets has something to read and a status. */
    for (const section of shown) {
        for (const operation of section.operations) {
            assert.ok(operation.summary !== '', `${operation.method} ${operation.path} has no summary`);
            assert.ok(operation.responses.length > 0,
                `${operation.method} ${operation.path} documents no response`);
            assert.match(curlFor(operation), /^curl /);
        }
    }

    assert.ok(errorCodes(spec).length >= 25, 'the error-code table is missing');

    /*
     * And the device-flow examples are followable, over the REAL document --
     * which is where the bug actually was. A reader who cannot complete the
     * device flow cannot use the API at all.
     */
    const unauthenticated = operations(spec).filter((o) => o.auth === 'none');
    assert.ok(unauthenticated.length >= 2, 'expected the device-flow routes');
    for (const operation of unauthenticated) {
        assert.equal(
            /Authorization/.test(curlFor(operation)), false,
            `${operation.method} ${operation.path} needs no credential and its example asks for one`,
        );
    }
});
