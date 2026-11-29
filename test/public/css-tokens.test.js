/*
 * css-tokens.test.js -- every colour in app.css resolves, in every theme.
 *
 * WHY THIS EXISTS: app.css states the rule in its own header -- "Every color
 * below resolves through a token defined in all three theme blocks" and
 * "Dropping the middle one looks fine on a dark laptop and ships a light-mode
 * site that is unreadable" -- and nothing enforced it. A rule in a comment
 * holds until somebody is in a hurry, which is the same thing that had just
 * happened to the Makefile's shared-layer guard.
 *
 * It is not hypothetical. app.css line 479 records the bug it already caused:
 * a first draft invented `--green`, `--amber` and `--red` with
 * `var(--green, var(--blue))` fallbacks, so all four verb badges fell through
 * to the same colour and rendered identically. Nothing failed.
 *
 * TWO RULES, AND BOTH ARE NARROW ON PURPOSE:
 *
 *   1. A `var(--x)` with no fallback must be declared in `:root`. With a
 *      fallback it is exempt -- `var(--d, 0)` is a per-element depth that JS
 *      sets inline, and demanding a global default for it would be wrong.
 *   2. The two light blocks must declare the IDENTICAL set. There are two
 *      ways to be in light mode -- the machine's preference and the explicit
 *      toggle -- and a token in one but not the other produces a site that is
 *      correct until somebody presses the button.
 *
 * What it deliberately does NOT claim: that the colours are legible or
 * distinct. A token can resolve and still be wrong, which is what the
 * `--green` bug actually was once the fallbacks were there. That needs eyes on
 * a rendered page.
 *
 * COMMENTS ARE STRIPPED FIRST, and the first version of this did not: it
 * reported `--green` as an undeclared token, because the paragraph explaining
 * that `--green` must not exist mentions it twice. A scanner that cannot tell
 * prose from code reports the file documenting the rule as the file breaking
 * it -- which is the lesson test/public/no-html-sinks.test.js already learned
 * and wrote down.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (name) => readFileSync(
    fileURLToPath(new URL(`../../public/${name}`, import.meta.url)), 'utf8',
);

const CSS = read('app.css');

/*
 * Every OTHER stylesheet in public/, discovered rather than listed.
 *
 * These are page-specific sheets that declare no tokens and SPEND many, which
 * is exactly where an undeclared one hides: app.css audits perfectly clean
 * and the colour resolves to nothing on the page that uses it. Enumerated
 * from the directory so a sheet added next week is covered without anybody
 * remembering this file -- a hard-coded list is the thing that goes stale.
 */
const OTHER_SHEETS = readdirSync(fileURLToPath(new URL('../../public/', import.meta.url)))
    .filter((name) => name.endsWith('.css') && name !== 'app.css')
    .sort();

/** CSS has only block comments. */
function stripComments(source) {
    return source.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

/** The declarations inside one brace-delimited block, by regex over the text. */
function declarationsIn(source, open) {
    const at = source.indexOf(open);
    if (at === -1) {
        return null;
    }
    const body = source.slice(at + open.length);
    const close = body.indexOf('\n}');
    return new Set([...body.slice(0, close).matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
}

/**
 * The checker, as a function so a deliberately broken stylesheet can be fed
 * to it below. A gate that has never been shown to fail is not a gate.
 *
 * @returns {{undeclared: string[], onlyPrefers: string[], onlyExplicit: string[]}}
 */
export function auditTokens(source) {
    const code = stripComments(source);

    const root = declarationsIn(code, ':root{') ?? new Set();
    const prefers = declarationsIn(code, '@media (prefers-color-scheme: light){') ?? new Set();
    const explicit = declarationsIn(code, ':root[data-theme="light"]{') ?? new Set();

    /* Every custom property declared anywhere, for the scoped-with-fallback
     * case -- a token set on one selector is declared, just not globally. */
    const used = new Set();
    for (const match of code.matchAll(/var\((--[\w-]+)\s*(,?)/g)) {
        if (match[2] !== ',') {
            used.add(match[1]);
        }
    }

    return {
        undeclared: [...used].filter((name) => !root.has(name)).sort(),
        onlyPrefers: [...prefers].filter((name) => !explicit.has(name)).sort(),
        onlyExplicit: [...explicit].filter((name) => !prefers.has(name)).sort(),
        counts: { root: root.size, prefers: prefers.size, explicit: explicit.size },
    };
}

test('every token used without a fallback is declared in :root', () => {
    const { undeclared, counts } = auditTokens(CSS);
    assert.ok(counts.root > 20, `:root declared only ${counts.root} tokens -- parse failed`);
    assert.deepEqual(undeclared, [],
        `used but never declared: ${undeclared.join(', ')}`);
});

test('every page stylesheet spends only tokens app.css declares', () => {
    /*
     * The split put the declarations in one file and most of their uses in
     * others, which is the arrangement that makes a typo invisible: a
     * `var(--code-keword)` in source.css resolves to nothing, renders as the
     * inherited colour, and app.css still audits perfectly clean.
     */
    assert.ok(OTHER_SHEETS.length > 0,
        'no page stylesheets found -- the directory scan failed');

    for (const name of OTHER_SHEETS) {
        const { undeclared, counts } = auditTokens(CSS + read(name));
        assert.ok(counts.root > 20, `parse failed: ${counts.root} tokens in :root`);
        assert.deepEqual(undeclared, [],
            `${name} uses tokens nothing declares: ${undeclared.join(', ')}`);
    }

    /* The control: these sheets really do spend the --code-* set, so an audit
     * that silently read empty files would fail here rather than pass. */
    const all = OTHER_SHEETS.map(read).join('\n');
    for (const token of ['--code-comment', '--code-keyword', '--code-string']) {
        assert.ok(all.includes(`var(${token})`),
            `no page stylesheet uses ${token} -- is the scan reading anything?`);
    }
});

test('the two ways of being in light mode declare the same tokens', () => {
    /*
     * The assertion the stylesheet's header asks for. One token in the
     * media-query block and not in the explicit one gives a site that is
     * correct on a light laptop and broken the moment somebody uses the
     * toggle -- a state nobody tests by hand because the page looked fine.
     */
    const { onlyPrefers, onlyExplicit, counts } = auditTokens(CSS);
    assert.ok(counts.prefers > 20, `parse failed: ${counts.prefers} in the media block`);
    assert.deepEqual(onlyPrefers, [], `missing from the explicit toggle: ${onlyPrefers}`);
    assert.deepEqual(onlyExplicit, [], `missing from prefers-color-scheme: ${onlyExplicit}`);
});

test("Prompt 47's code colours are in all three blocks, not just the dark one", () => {
    /*
     * Named rather than left to the rules above, because this is the set the
     * commit added and the failure mode is specific: syntax highlighting that
     * resolves to nothing renders as the body colour, which on the dark code
     * panel means every token is the same off-white and the file looks
     * unhighlighted rather than broken.
     */
    const code = stripComments(CSS);
    const tokens = ['--code-comment', '--code-keyword', '--code-string',
        '--code-number', '--code-type'];
    for (const block of [':root{', '@media (prefers-color-scheme: light){',
        ':root[data-theme="light"]{']) {
        const declared = declarationsIn(code, block);
        assert.ok(declared, `no ${block} block`);
        for (const token of tokens) {
            assert.ok(declared.has(token), `${block} is missing ${token}`);
        }
    }
});

/* ------------------------------------------------- the gate has to BITE */

test('the audit FAILS on a stylesheet with a missing token', () => {
    /*
     * THE CONTROL. Without this, all three tests above pass against a checker
     * whose regexes silently matched nothing -- which is exactly how this
     * class of gate dies. Three separate breakages, because each rule has its
     * own regex and a dead one only shows up here.
     */
    const broken = `
:root{ --ink:#fff; --bg:#000; --line:#333; --field:#111; --raised:#222;
  --blue:#f0a420; --mint:#3fae7e; --coral:#e5484d; --cloud:#1d1a21;
  --ink-soft:#aaa; --disp:sans-serif; --body:sans-serif; --px:monospace;
  --con-bg:#000; --con-ink:#fff; --con-dim:#666; --con-ok:#0f0; --con-err:#f00;
  --bezel:#000; --bezel-line:#333; --raised-hov:#333; --btn-ink:#000;
}
@media (prefers-color-scheme: light){
  :root:not([data-theme="dark"]){ --ink:#000; --bg:#fff; --onlyhere:#123456; }
}
:root[data-theme="light"]{ --ink:#000; --bg:#fff; }
.x{ color:var(--nowhere); background:var(--bg) }
.y{ padding:var(--spacing, 4px) }
`;
    const result = auditTokens(broken);
    assert.deepEqual(result.undeclared, ['--nowhere'],
        'an undeclared token was not caught');
    assert.deepEqual(result.onlyPrefers, ['--onlyhere'],
        'a token missing from the explicit toggle was not caught');
    assert.deepEqual(result.onlyExplicit, []);
});

test('the audit ignores a token named only in prose', () => {
    /* The false positive that cost the first version of this file: app.css's
     * own header names --green three times while explaining that it must not
     * exist. */
    const commented = `
/* The first draft invented --green and used var(--green, var(--blue)). */
:root{ --ink:#fff; }
.x{ color:var(--ink) }
`;
    assert.deepEqual(auditTokens(commented).undeclared, []);
});

test('a var() WITH a fallback is exempt, and one without is not', () => {
    /* `.tree li` really does use `var(--d, 0)` for a depth JS sets inline. The
     * distinction has to be the comma, not the name. */
    const mixed = `
:root{ --ink:#fff; }
.a{ padding-left:calc(var(--d, 0) * 1em) }
.b{ color:var(--undeclared) }
`;
    assert.deepEqual(auditTokens(mixed).undeclared, ['--undeclared']);
});
