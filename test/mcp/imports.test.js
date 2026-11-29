/*
 * mcp/ imports Node builtins, its own siblings, and -- in ONE file, LAZILY
 * -- its own declared dependencies. Nothing else, ever.
 *
 * THE GATE FOR THE WHOLE DIRECTORY'S CONTRACT, and a near-copy of
 * test/cli/imports.test.js because the contract is a near-copy. The
 * differences are the two things that make this package different from
 * cli/, and both are what the extra assertions below exist to hold:
 *
 *   1. cli/ may import NOTHING third-party. mcp/ must import the MCP SDK --
 *      an MCP server that hand-rolled the protocol would be a worse thing
 *      than a dependency, and the brief for this prompt says to use the SDK
 *      and its current documentation rather than code the wire format from
 *      memory. So a dependency is allowed, but only one that mcp/package.json
 *      actually DECLARES: an import of something undeclared ships a tarball
 *      that installs cleanly and dies on first run, which is cli/'s failure
 *      (1) wearing different clothes.
 *
 *   2. IT MUST BE LAZY, AND IN server.js. CI runs `make test` with no
 *      `npm install` at all. A top-level `import ... from '@modelcontextprotocol/sdk'`
 *      anywhere under mcp/ does not make one test skip -- it makes every
 *      test that transitively loads that module fail to LOAD, because a
 *      module graph cannot be partially resolved. Confining it to a lazy
 *      `await import()` inside server.js is what keeps the other seven test
 *      files running on a bare machine.
 *
 * It reads the files rather than importing them, so a module with a
 * top-level side effect cannot be executed by the act of checking it -- and
 * so a forbidden import is caught even in a file nothing else imports yet.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const MCP_DIR = fileURLToPath(new URL('../../mcp/', import.meta.url));

/** The one file allowed to touch a dependency. See the header. */
const WIRING = 'server.js';

/** The file with a shebang, because it is the only one that is a program. */
const BIN = 'forge-mcp.js';

const files = readdirSync(MCP_DIR).filter((name) => name.endsWith('.js')).sort();

const manifest = JSON.parse(readFileSync(join(MCP_DIR, 'package.json'), 'utf8'));
const declared = Object.keys(manifest.dependencies ?? {});

/*
 * COMMENTS ARE STRIPPED BEFORE THE SCAN. test/cli/imports.test.js paid for
 * this one: cli/errors.js explains the exit codes with the phrase
 * `... "your token was revoked" from "the build failed"`, and a bare
 * /\bfrom\s+'([^']+)'/ read that as an import of a module called "the build
 * failed". A scan over a repo whose house style is long explanatory
 * comments must not read those comments as code -- and this directory's
 * headers quote import statements directly, which would otherwise register
 * as the very offences they describe.
 */
export function stripComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        /* Line comments, but not the `//` in a URL: required to be at the
         * start of a line or preceded by whitespace, never by a colon. */
        .replace(/(^|\s)\/\/[^\n]*/gm, '$1');
}

/**
 * Every import, with whether it was static or dynamic.
 *
 * The kind matters here in a way it does not in cli/: a lazy
 * `await import('@modelcontextprotocol/sdk/...')` is the whole mechanism
 * that keeps this package testable with no node_modules, and the same
 * specifier written statically would break it. So this returns pairs
 * rather than a flat set.
 *
 * @returns {{specifier: string, kind: 'static'|'dynamic'}[]}
 */
export function importsIn(source) {
    const code = stripComments(source);
    const found = new Map();
    const patterns = [
        [/^\s*import\b[^;]*?\bfrom\s*['"]([^'"]+)['"]/gm, 'static'],
        [/^\s*import\s*['"]([^'"]+)['"]/gm, 'static'],
        [/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g, 'dynamic'],
        [/\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g, 'static'],
    ];
    for (const [pattern, kind] of patterns) {
        for (const match of code.matchAll(pattern)) {
            /* A specifier seen both ways is reported as static, which is
             * the stricter reading and the one that must fail. */
            if (kind === 'static' || !found.has(match[1])) {
                found.set(match[1], kind);
            }
        }
    }
    /*
     * The static patterns are anchored to the start of a line as a second
     * defence, so a stray `from '...'` inside a template literal cannot
     * register. The DYNAMIC one cannot be -- `await import(x)` is an
     * expression and legitimately appears mid-line -- so a string literal
     * containing `import('zod')` would be read as an import. That is a
     * false POSITIVE, which fails the gate rather than passing it, and a
     * gate that is occasionally too strict is the right way round.
     */
    return [...found].map(([specifier, kind]) => ({ specifier, kind }));
}

/** Is this specifier one of mcp/package.json's declared dependencies? */
export function isDeclared(specifier, names = declared) {
    return names.some((name) => specifier === name || specifier.startsWith(`${name}/`));
}

const isBuiltin = (specifier) => specifier.startsWith('node:');
const isSibling = (specifier) => /^\.\/[A-Za-z0-9._-]+\.js$/.test(specifier);

test('mcp/ has files in it, so this gate is not scanning air', () => {
    /* The zero guard every count-based check in this repo carries: an empty
     * list passes every assertion below while proving nothing. */
    assert.ok(files.length >= 5, `only found ${files.length} files in mcp/`);
    assert.ok(declared.length >= 1,
        'mcp/package.json declares no dependencies, so the allowance below '
        + 'permits nothing and this gate cannot distinguish its two rules');
});

test('every import is a builtin, a sibling, or a declared dependency', () => {
    const offences = [];
    let checked = 0;

    for (const name of files) {
        const source = readFileSync(join(MCP_DIR, name), 'utf8');
        for (const { specifier } of importsIn(source)) {
            checked += 1;
            if (!isBuiltin(specifier) && !isSibling(specifier) && !isDeclared(specifier)) {
                offences.push(`${name}: ${specifier}`);
            }
        }
    }

    assert.ok(checked > 0, 'no imports were found at all -- the scan is broken');
    assert.deepEqual(offences, [],
        'mcp/ may import Node builtins, its own siblings, and the packages '
        + 'mcp/package.json declares. An undeclared package ships a tarball '
        + 'that installs and then dies on its first import.');
});

test('no import escapes the directory, even relatively', () => {
    /*
     * A separate assertion from the one above, because `../cli/api.js` is
     * the mistake somebody would actually make here -- it works in the
     * checkout, it is relative, and `cli/api.js` is genuinely the module
     * this one was modelled on. Named on its own so the failure says which
     * rule was broken.
     */
    for (const name of files) {
        const source = readFileSync(join(MCP_DIR, name), 'utf8');
        for (const { specifier } of importsIn(source)) {
            assert.equal(specifier.includes('..'), false,
                `${name} imports "${specifier}", which reaches outside mcp/`);
        }
    }
});

test(`every dependency import is lazy and lives in ${WIRING}`, () => {
    /*
     * THE ASSERTION THIS FILE EXISTS FOR. A static import of the SDK does
     * not make one test skip, it makes every test that loads that module
     * fail outright on a machine with no node_modules -- which is the
     * machine CI uses. Both halves are checked: the wrong FILE and the
     * wrong KIND are different mistakes with the same consequence.
     */
    for (const name of files) {
        const source = readFileSync(join(MCP_DIR, name), 'utf8');
        for (const { specifier, kind } of importsIn(source)) {
            if (!isDeclared(specifier)) {
                continue;
            }
            assert.equal(name, WIRING,
                `${name} imports "${specifier}". Every third-party import `
                + `belongs in mcp/${WIRING}, which is the only file allowed `
                + 'to need node_modules.');
            assert.equal(kind, 'dynamic',
                `${name} imports "${specifier}" statically. It must be a lazy `
                + '`await import()`, or this package stops loading at all on '
                + 'a machine with no node_modules.');
        }
    }
});

test('the scan would catch a forbidden import, which is how we know it works', () => {
    /*
     * The negative control. Without it this file passes against an
     * importsIn() that returned nothing, an MCP_DIR that pointed at an
     * empty folder, or a regex that stopped matching -- all of which look
     * exactly like "no offences found".
     */
    const planted = [
        "import express from 'express';",
        "import { TARGETS } from '../forge/game-json.js';",
        "import { createClient } from '../cli/api.js';",
        "import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';",
        "const z = await import('zod');",
        "import 'side-effect-only';",
        "const legacy = require('node-fetch');",
    ].join('\n');

    const seen = importsIn(planted);
    assert.deepEqual(seen.map((entry) => entry.specifier).sort(), [
        '../cli/api.js',
        '../forge/game-json.js',
        '@modelcontextprotocol/sdk/server/mcp.js',
        'express',
        'node-fetch',
        'side-effect-only',
        'zod',
    ]);

    const byName = new Map(seen.map((entry) => [entry.specifier, entry.kind]));
    /* The kinds are the half that is new here, so they are asserted rather
     * than assumed: a static/dynamic classifier that returned one constant
     * would satisfy every other test in this file. */
    assert.equal(byName.get('zod'), 'dynamic');
    assert.equal(byName.get('@modelcontextprotocol/sdk/server/mcp.js'), 'static',
        'a static SDK import must be seen as static -- it is the exact thing '
        + 'the lazy rule forbids');

    /* And the planted declared-dependency imports must be recognised as
     * declared, or the rule above would never fire on them. */
    assert.equal(isDeclared('@modelcontextprotocol/sdk/server/mcp.js'), true);
    assert.equal(isDeclared('zod'), true);
    assert.equal(isDeclared('express'), false);
    /* A package whose name merely starts with a declared one is NOT it:
     * `zod-to-json-schema` is a different package from `zod`. */
    assert.equal(isDeclared('zod-to-json-schema'), false,
        'the prefix check must be on a path boundary, not a substring');
});

test('the scan ignores prose and keeps real code, which is the trap it fell into', () => {
    /*
     * This directory's headers quote import statements to explain them --
     * mcp/server.js's header names `await import()` and the SDK's module
     * paths in prose. Without stripping, those would register as the very
     * offences they are describing, and this gate would fail against a
     * correct tree.
     */
    const prose = [
        '/*',
        ' * prose to tell "your token was revoked" from "the build failed".',
        " * A static `import { McpServer } from '@modelcontextprotocol/sdk'` here",
        " * would break CI. Use `await import('zod')` instead.",
        ' */',
        "// import express from 'express';",
        "/* import { thing } from '../server/pat.js'; */",
        "import { join } from 'node:path';",
        "const url = 'http://127.0.0.1:3000'; // not a comment opener",
    ].join('\n');

    assert.deepEqual(importsIn(prose), [{ specifier: 'node:path', kind: 'static' }],
        'comments must not be read as code, and real code must survive');
});

test(`only mcp/${BIN} has a shebang, and it is the only one that is a program`, () => {
    for (const name of files) {
        const first = readFileSync(join(MCP_DIR, name), 'utf8').split('\n')[0];
        const hasShebang = first.startsWith('#!');
        assert.equal(hasShebang, name === BIN,
            `${name}: a shebang says "run me", and only the bin entry is run`);
        if (hasShebang) {
            assert.equal(first, '#!/usr/bin/env node', name);
        }
    }
});

test('package.json ships every module, so the tarball cannot be missing one', () => {
    /*
     * `files: ["*.js"]` is a glob on purpose -- an explicit list would mean
     * a new module needs package.json edited to be published, and the
     * failure mode of forgetting is a tarball that installs cleanly and
     * dies on its first import. This asserts the glob is still what is
     * there, because somebody "tidying" it into a list is exactly how that
     * protection would be lost.
     */
    assert.ok(manifest.files.includes('*.js'),
        'mcp/package.json must publish *.js as a glob, so adding a module '
        + 'cannot silently leave it out of the tarball');
    assert.equal(manifest.bin['retroforge-mcp'], `${BIN}`,
        'the bin entry must point at the file with the shebang');
});
