/*
 * yaml.test.js -- the reader, against the awkward cases rather than the easy ones.
 *
 * Pure, so it runs on CI's no-install push -- which matters because this
 * parser is what `scripts/check-openapi.sh` uses to prove /docs matches the
 * routes, and a parser that is only tested where express happens to be
 * installed is a parser nobody checked on the push that mattered.
 *
 * The cases below are chosen for what a HAND-EDITED spec actually contains:
 * colons inside values, `#` inside strings, sequences of mappings, block
 * descriptions. And for every construct the reader refuses, there is a test
 * that it refuses LOUDLY -- a silent mis-read is the whole thing being
 * engineered against, so "it throws" is the feature.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { YamlError, parseYaml, stripComment } from '../../server/yaml.js';

/* --------------------------------------------------------------- mappings */

test('a nested block mapping', () => {
    assert.deepEqual(parseYaml([
        'openapi: 3.1.0',
        'info:',
        '  title: Retro Forge',
        '  version: 1',
    ].join('\n')), {
        openapi: '3.1.0',
        info: { title: 'Retro Forge', version: 1 },
    });
});

test('3.1.0 is a STRING, and 1 is a number', () => {
    /* A version with two dots is not a number and must not become one; a
     * single-dotted one would, which is exactly why OpenAPI documents quote
     * them and why this distinction is worth a test. */
    const doc = parseYaml('a: 3.1.0\nb: 1\nc: 1.5\nd: "1"\ne: "true"\nf: true');
    assert.equal(doc.a, '3.1.0');
    assert.equal(doc.b, 1);
    assert.equal(doc.c, 1.5);
    assert.equal(doc.d, '1');
    assert.equal(doc.e, 'true', 'a quoted boolean is a string');
    assert.equal(doc.f, true);
});

test('null, ~ and an empty value are all null', () => {
    const doc = parseYaml('a: null\nb: ~\nc:');
    assert.deepEqual(doc, { a: null, b: null, c: null });
});

test('a key with nothing under it is null, not an empty object', () => {
    /* What a 204 response body looks like in an OpenAPI document. */
    assert.deepEqual(parseYaml('"204":\n  description: gone\n"304":'), {
        204: { description: 'gone' },
        304: null,
    });
});

/* -------------------------------------------------------------- the colon */

test('a colon inside a QUOTED value does not split the key', () => {
    /* The case this parser would most plausibly get wrong, and the one a
     * spec hits immediately: every path and every URL has one. */
    const doc = parseYaml([
        'summary: "forge a game: the whole loop"',
        "url: 'https://example.invalid:8443/api/v1'",
    ].join('\n'));
    assert.equal(doc.summary, 'forge a game: the whole loop');
    assert.equal(doc.url, 'https://example.invalid:8443/api/v1');
});

test('a colon with no space after it is part of the value', () => {
    /* YAML's own rule, and it is what keeps `https://` intact. */
    assert.deepEqual(parseYaml('url: https://example.invalid/x'),
        { url: 'https://example.invalid/x' });
});

test('a quoted KEY holding a colon stays one key', () => {
    assert.deepEqual(parseYaml('"a:b": 1'), { 'a:b': 1 });
});

/* ------------------------------------------------------------- sequences */

test('a sequence of scalars', () => {
    assert.deepEqual(parseYaml('scopes:\n  - forge\n  - build\n  - publish'),
        { scopes: ['forge', 'build', 'publish'] });
});

test('a sequence of MAPPINGS, with the first key on the dash line', () => {
    /* The shape every OpenAPI parameter list has. */
    assert.deepEqual(parseYaml([
        'parameters:',
        '  - name: slug',
        '    in: path',
        '    required: true',
        '  - name: tail',
        '    in: query',
        '    required: false',
    ].join('\n')), {
        parameters: [
            { name: 'slug', in: 'path', required: true },
            { name: 'tail', in: 'query', required: false },
        ],
    });
});

test('a sequence of mappings that themselves nest', () => {
    assert.deepEqual(parseYaml([
        'items:',
        '  - name: one',
        '    schema:',
        '      type: string',
        '  - name: two',
        '    schema:',
        '      type: integer',
    ].join('\n')), {
        items: [
            { name: 'one', schema: { type: 'string' } },
            { name: 'two', schema: { type: 'integer' } },
        ],
    });
});

test('a top-level sequence', () => {
    assert.deepEqual(parseYaml('- one\n- two'), ['one', 'two']);
});

test('a dash on its own line opens a nested block', () => {
    assert.deepEqual(parseYaml('items:\n  -\n    a: 1\n  -\n    a: 2'),
        { items: [{ a: 1 }, { a: 2 }] });
});

/* -------------------------------------------------------------- comments */

test('a comment is stripped, and a # inside a string is not', () => {
    const doc = parseYaml([
        '# the whole document',
        'a: 1  # trailing',
        'b: "a # inside"',
        "c: 'another # inside'",
        'd: red#notacomment',
    ].join('\n'));
    assert.deepEqual(doc, {
        a: 1, b: 'a # inside', c: 'another # inside', d: 'red#notacomment',
    });
});

test('stripComment is exported and behaves on its own', () => {
    assert.equal(stripComment('a: 1 # x'), 'a: 1');
    assert.equal(stripComment('a: "# x"'), 'a: "# x"');
    assert.equal(stripComment('# all of it'), '');
    assert.equal(stripComment('a: b#c'), 'a: b#c');
});

/* --------------------------------------------------------- block scalars */

test('a | block keeps its newlines', () => {
    const doc = parseYaml([
        'description: |',
        '  first line',
        '  second line',
        'next: 1',
    ].join('\n'));
    assert.equal(doc.description, 'first line\nsecond line\n');
    assert.equal(doc.next, 1, 'and the document carries on afterwards');
});

test('a > block folds onto one line', () => {
    const doc = parseYaml([
        'description: >',
        '  a long sentence',
        '  wrapped for the file',
        'next: 1',
    ].join('\n'));
    assert.equal(doc.description, 'a long sentence wrapped for the file\n');
    assert.equal(doc.next, 1);
});

test('a # inside a block scalar is TEXT, not a comment', () => {
    /* Inside a block the content is content -- and a description of an error
     * code is exactly where a `#` turns up. */
    const doc = parseYaml('description: |\n  curl -H "x: 1"  # like this\nnext: 1');
    assert.match(doc.description, /# like this/);
    assert.equal(doc.next, 1);
});

test('a block scalar keeps its own indentation and drops the common prefix', () => {
    const doc = parseYaml([
        'description: |',
        '  outer',
        '    inner',
        'next: 1',
    ].join('\n'));
    assert.equal(doc.description, 'outer\n  inner\n');
});

/* ------------------------------------------------------- what it REFUSES */

test('a FLAT flow sequence is read, because that is how a spec writes a list', () => {
    /* `tags: ["forge"]` and `required: ["error", "code"]` are the two idioms
     * docs/openapi.yaml actually uses, and refusing them would mean telling
     * the next editor off for writing ordinary YAML. */
    assert.deepEqual(parseYaml('tags: ["forge", "build"]'), { tags: ['forge', 'build'] });
    assert.deepEqual(parseYaml('a: []'), { a: [] });
    assert.deepEqual(parseYaml('a: [1, 2, true]'), { a: [1, 2, true] });
    assert.deepEqual(parseYaml('a: ["has, a comma"]'), { a: ['has, a comma'] });
});

test('a flow MAPPING is refused by name', () => {
    /* Not parsed badly -- refused, with the thing to do instead. */
    assert.throws(() => parseYaml('a: {b: 1}'), /flow mapping/);
});

test('a NESTED flow collection is refused rather than half-read', () => {
    /*
     * Where the line is drawn. One level of flow is a comma split and is
     * obviously correct; anything with structure inside would need a second
     * parser, with its own bugs, to read something that belongs in block
     * style anyway.
     */
    assert.throws(() => parseYaml('a: [[1], [2]]'), /nested flow/);
    assert.throws(() => parseYaml('a: [{b: 1}]'), /nested flow/);
});

test('an unterminated flow sequence is refused', () => {
    assert.throws(() => parseYaml('a: [1, 2'), /unterminated flow sequence/);
    assert.throws(() => parseYaml('a: ["x, 2]'), /unterminated string/);
});

test('a tab is refused, because two editors disagree about how wide it is', () => {
    assert.throws(() => parseYaml('a:\n\tb: 1'), /tabs/);
});

test('an odd indent is refused rather than guessed at', () => {
    assert.throws(() => parseYaml('a:\n   b: 1'), /not a multiple of 2/);
});

test('a DUPLICATE key is refused, not last-wins', () => {
    /*
     * The one that matters most for a spec. Two people describing the same
     * route differently, and a parser that silently kept one of them is how
     * /docs comes to disagree with the server while every gate passes.
     */
    assert.throws(() => parseYaml('a: 1\na: 2'), /duplicate key "a"/);
});

test('multiple documents are refused', () => {
    assert.throws(() => parseYaml('a: 1\n---\nb: 2'), /multiple documents/);
});

test('anchors and aliases are refused', () => {
    assert.throws(() => parseYaml('a: &anchor 1'), /anchors/);
});

test('an unterminated quote is refused', () => {
    assert.throws(() => parseYaml('a: "no end'), /unterminated/);
    assert.throws(() => parseYaml("a: 'no end"), /unterminated/);
});

test('a line that is not a mapping entry is refused with its number', () => {
    const cause = (() => {
        try {
            parseYaml('a: 1\njust some words\n');
            return null;
        } catch (error) {
            return error;
        }
    })();
    assert.ok(cause instanceof YamlError);
    assert.equal(cause.line, 2, 'the error names the line somebody has to go and fix');
    assert.match(cause.message, /line 2/);
});

test('every refusal is a YamlError, so a caller can tell it from a crash', () => {
    for (const bad of ['a: {b: 1}', 'a: [[1]]', 'a:\n\tb: 1', 'a: 1\na: 2', 'a: "x']) {
        assert.throws(() => parseYaml(bad), YamlError, bad);
    }
    assert.throws(() => parseYaml(42), YamlError);
});

/* -------------------------------------------------------------- the shape */

test('an empty document is null, not an empty object', () => {
    assert.equal(parseYaml(''), null);
    assert.equal(parseYaml('# only a comment\n'), null);
});

test('a realistic fragment of the real document', () => {
    /*
     * The integration case: every awkward feature at once, in the shape
     * docs/openapi.yaml actually uses. If this one passes, the reader can
     * read the spec.
     */
    const doc = parseYaml([
        'paths:',
        '  /api/v1/games/{slug}:',
        '    get:',
        '      summary: one game',
        '      description: |',
        '        Private games answer 404, not 403 -- the same',
        '        answer a game that does not exist gets.',
        '      parameters:',
        '        - name: slug',
        '          in: path',
        '          required: true',
        '          schema:',
        '            type: string',
        '      responses:',
        '        "200":',
        '          description: the game',
        '        "404":',
        '          description: no such game  # or not yours',
    ].join('\n'));

    const get = doc.paths['/api/v1/games/{slug}'].get;
    assert.equal(get.summary, 'one game');
    assert.match(get.description, /404, not 403/);
    assert.equal(get.description.endsWith('\n'), true);
    assert.deepEqual(get.parameters, [
        { name: 'slug', in: 'path', required: true, schema: { type: 'string' } },
    ]);
    assert.deepEqual(Object.keys(get.responses), ['200', '404']);
    assert.equal(get.responses['404'].description, 'no such game');
});
