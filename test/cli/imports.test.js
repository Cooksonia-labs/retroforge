/*
 * cli/ imports Node builtins and its own siblings. Nothing else, ever.
 *
 * THE GATE FOR THE WHOLE DIRECTORY'S CONTRACT, and it is a source scan
 * because that is the only thing that can see the rule. Three failures it
 * prevents, each of which would otherwise look fine locally:
 *
 *   1. `import { TARGETS } from '../forge/game-json.js'` -- works in the
 *      checkout, and ships an npm package that silently depends on files it
 *      was not published with. `files: ["cli/"]` means the tarball does not
 *      contain forge/ at all, so an installed `forge` would die on its first
 *      run with a module-not-found.
 *   2. `import express from 'express'` -- or anything from node_modules. CI
 *      runs `make test` with NO install step, so the CLI's own tests would
 *      become the ones that skip, on precisely the bare-Node machine Prompt
 *      36's done-when describes.
 *   3. A circular reach back into server/, which would make the client and
 *      the server one program that happens to be in two folders.
 *
 * It reads the files rather than importing them, so a module with a top-level
 * side effect cannot be executed by the act of checking it -- and so a
 * forbidden import is caught even in a file nothing else imports yet.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const CLI_DIR = fileURLToPath(new URL('../../cli/', import.meta.url));

const files = readdirSync(CLI_DIR).filter((name) => name.endsWith('.js')).sort();

/*
 * COMMENTS ARE STRIPPED BEFORE THE SCAN, which cost this test a false
 * positive on its first run: cli/errors.js explains the exit codes with the
 * phrase `... "your token was revoked" from "the build failed"`, and a bare
 * /\bfrom\s+'([^']+)'/ read that as an import of a module called "the build
 * failed". forge/toolchain-detect.js strips comments before its marker scan
 * for the mirror-image reason -- a CMakeLists that MENTIONS a toolchain in
 * prose was being routed to it. A scan over a repo whose house style is long
 * explanatory comments must not read those comments as code.
 */
export function stripComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        /* Line comments, but not the `//` in a URL: required to be at the
         * start of a line or preceded by whitespace, never by a colon. */
        .replace(/(^|\s)\/\/[^\n]*/gm, '$1');
}

/*
 * Every `import ... from '<specifier>'` and `import('<specifier>')`, static
 * or dynamic. The dynamic form matters as much as the static one: a lazy
 * `await import('express')` is exactly how the server half gets away with a
 * dependency, and it must not get away with it here.
 *
 * The static form is anchored to the start of a line as a second defence, so
 * a stray `from '...'` inside a template literal cannot register either.
 */
export function specifiersIn(source) {
    const code = stripComments(source);
    const found = [];
    const patterns = [
        /^\s*import\b[^;]*?\bfrom\s*['"]([^'"]+)['"]/gm,
        /^\s*import\s*['"]([^'"]+)['"]/gm,
        /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
        /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    ];
    for (const pattern of patterns) {
        for (const match of code.matchAll(pattern)) {
            found.push(match[1]);
        }
    }
    return [...new Set(found)];
}

test('cli/ has files in it, so this gate is not scanning air', () => {
    /* The zero guard every count-based check in this repo carries: an empty
     * list passes every assertion below while proving nothing. */
    assert.ok(files.length >= 5, `only found ${files.length} files in cli/`);
});

test('every import in cli/ is a Node builtin or a cli/ sibling', () => {
    const offences = [];
    let checked = 0;

    for (const name of files) {
        const source = readFileSync(join(CLI_DIR, name), 'utf8');
        for (const specifier of specifiersIn(source)) {
            checked += 1;
            const builtin = specifier.startsWith('node:');
            const sibling = /^\.\/[A-Za-z0-9._-]+\.js$/.test(specifier);
            if (!builtin && !sibling) {
                offences.push(`${name}: ${specifier}`);
            }
        }
    }

    assert.ok(checked > 0, 'no imports were found at all -- the scan is broken');
    assert.deepEqual(offences, [],
        'cli/ must import Node builtins and its own siblings only. See '
        + 'cli/forge.js\'s header for the three reasons.');
});

test('no import escapes the directory, even relatively', () => {
    /*
     * A separate assertion from the one above, because `../server/pat.js` is
     * the mistake somebody would actually make -- it works, it is relative,
     * and it reads as perfectly ordinary. Named on its own so the failure
     * says which rule was broken.
     */
    for (const name of files) {
        const source = readFileSync(join(CLI_DIR, name), 'utf8');
        for (const specifier of specifiersIn(source)) {
            assert.equal(specifier.includes('..'), false,
                `${name} imports "${specifier}", which reaches outside cli/`);
        }
    }
});

test('the scan would catch a forbidden import, which is how we know it works', () => {
    /*
     * The negative control. Without it this file passes against a
     * specifiersIn() that returned nothing, a CLI_DIR that pointed at an
     * empty folder, or a regex that stopped matching -- all of which look
     * exactly like "no offences found".
     */
    const planted = [
        "import express from 'express';",
        "import { TARGETS } from '../forge/game-json.js';",
        "const sdk = await import('@anthropic-ai/claude-agent-sdk');",
        'import { createTokenStore } from "../server/github-tokens.js";',
        "import 'side-effect-only';",
        "const legacy = require('node-fetch');",
    ].join('\n');

    const seen = specifiersIn(planted);
    assert.deepEqual(seen.sort(), [
        '../forge/game-json.js',
        '../server/github-tokens.js',
        '@anthropic-ai/claude-agent-sdk',
        'express',
        'node-fetch',
        'side-effect-only',
    ]);
    for (const specifier of seen) {
        assert.equal(specifier.startsWith('node:'), false, specifier);
        assert.equal(/^\.\/[A-Za-z0-9._-]+\.js$/.test(specifier), false, specifier);
    }
});

test('the scan ignores prose and keeps real code, which is the trap it fell into', () => {
    /*
     * The two halves of the comment-stripping fix, pinned. The first line is
     * cli/errors.js's actual sentence, which read as an import of a module
     * called "the build failed" on this test's first run.
     */
    const prose = [
        ' * prose to tell "your token was revoked" from "the build failed".',
        "// import express from 'express';",
        '/* import { thing } from \'../server/pat.js\'; */',
        "import { join } from 'node:path';",
        "const url = 'http://127.0.0.1:3000'; // not a comment opener",
    ].join('\n');

    assert.deepEqual(specifiersIn(prose), ['node:path'],
        'comments must not be read as code, and real code must survive');
});

test('only cli/forge.js has a shebang, and it is the only one that is a program', () => {
    for (const name of files) {
        const first = readFileSync(join(CLI_DIR, name), 'utf8').split('\n')[0];
        const hasShebang = first.startsWith('#!');
        assert.equal(hasShebang, name === 'forge.js',
            `${name}: a shebang says "run me", and only the bin entry is run`);
        if (hasShebang) {
            assert.equal(first, '#!/usr/bin/env node', name);
        }
    }
});
