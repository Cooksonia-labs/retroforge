/*
 * public/ never assigns markup. The rule, not one instance of it.
 *
 * public/app.js states it at the top: "nothing is ever assigned to innerHTML",
 * and every server-derived string goes through textContent or createElement.
 * That rule is the whole XSS argument for this front end -- game titles,
 * prompts, descriptions and slugs all come off disk and some of them came from
 * an LLM -- and until now nothing enforced it. A reviewer noticing is not
 * enforcement; it holds until the reviewer is in a hurry.
 *
 * WRITTEN AS THE RULE RATHER THAN AS THE DEFECT. A guard that only banned
 * `.innerHTML =` would be satisfied by outerHTML, by insertAdjacentHTML, by
 * document.write, and by Range.createContextualFragment -- all of which parse
 * a string as markup and all of which somebody reaches for next time. The list
 * below is every sink that does that, not the one that happened to come up.
 *
 * COMMENTS ARE STRIPPED FIRST, and that is not a nicety: the first version of
 * this scanned the raw source for the word "innerHTML" and failed on
 * public/qr.js, whose doc comment explains why it does not use innerHTML. A
 * guard that cannot tell code from prose reports the file that documents the
 * rule as the file that breaks it.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC_DIR = fileURLToPath(new URL('../../public/', import.meta.url));

/*
 * Block comments, line comments and string literals removed. Strings go too
 * because a sentence in a toast can legitimately mention innerHTML, and
 * because `"innerHTML"` as a computed property name is not a thing this
 * codebase does.
 */
function stripNonCode(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')
        .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
        .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
        .replace(/`(?:[^`\\]|\\.)*`/g, '``');
}

/* Every DOM API that turns a string into markup. */
const SINKS = [
    { name: 'innerHTML assignment', pattern: /\.innerHTML\s*=/ },
    { name: 'outerHTML assignment', pattern: /\.outerHTML\s*=/ },
    { name: 'insertAdjacentHTML', pattern: /\.insertAdjacentHTML\s*\(/ },
    { name: 'document.write', pattern: /document\s*\.\s*write(?:ln)?\s*\(/ },
    { name: 'createContextualFragment', pattern: /\.createContextualFragment\s*\(/ },
    { name: 'DOMParser', pattern: /new\s+DOMParser\s*\(/ },
    /* Not a markup sink, but the other way a string becomes code, and the
     * front end has no business doing it either. */
    { name: 'eval', pattern: /\beval\s*\(/ },
    { name: 'new Function', pattern: /new\s+Function\s*\(/ },
];

const SCRIPTS = readdirSync(PUBLIC_DIR).filter((name) => name.endsWith('.js'));

test('there are front-end scripts to scan', () => {
    /*
     * The silent-zero guard. A scanner that found no files would pass this
     * whole suite while covering nothing, which is how a check keeps
     * reporting green long after it stopped checking anything.
     */
    assert.ok(SCRIPTS.length >= 5, `expected public/*.js, found ${SCRIPTS.join(', ') || 'none'}`);
});

for (const name of SCRIPTS) {
    test(`public/${name} assigns no markup`, () => {
        const code = stripNonCode(readFileSync(join(PUBLIC_DIR, name), 'utf8'));
        for (const sink of SINKS) {
            assert.ok(
                !sink.pattern.test(code),
                `public/${name} uses ${sink.name}; build nodes instead (see app.js)`,
            );
        }
    });
}

test('the scanner can actually see a sink', () => {
    /*
     * The negative control. Everything above passes for a scanner whose
     * regexes match nothing at all -- which is the failure mode of every
     * source-scanning guard ever written.
     */
    for (const sink of SINKS) {
        const offending = {
            'innerHTML assignment': 'el.innerHTML = x;',
            'outerHTML assignment': 'el.outerHTML = x;',
            insertAdjacentHTML: 'el.insertAdjacentHTML("beforeend", x);',
            'document.write': 'document.write(x);',
            createContextualFragment: 'range.createContextualFragment(x);',
            DOMParser: 'const p = new DOMParser();',
            eval: 'eval(x);',
            'new Function': 'const f = new Function(x);',
        }[sink.name];

        assert.ok(offending, `no sample written for ${sink.name}`);
        assert.ok(sink.pattern.test(offending), `${sink.name} does not match its own example`);
    }
});

test('stripping comments does not blind the scanner to real code', () => {
    /*
     * The other half of the control: prose mentioning a sink must pass, and
     * code using one must still fail, in the same file.
     */
    const prose = '/* Never assign innerHTML. */\nel.textContent = x;\n';
    const both = '/* Never assign innerHTML. */\nel.innerHTML = x;\n';

    assert.ok(!/\.innerHTML\s*=/.test(stripNonCode(prose)), 'a comment must not trip it');
    assert.ok(/\.innerHTML\s*=/.test(stripNonCode(both)), 'real code must still trip it');
});
