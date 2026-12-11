/*
 * What a scraper sees when somebody shares a game link.
 *
 * THE FAILURE MODE THIS FILE EXISTS FOR: injectUnfurl is a string replace, so
 * a regex that matches nothing leaves the generic card in place and returns
 * perfectly valid HTML. From the outside that is indistinguishable from
 * success -- the page still works, the tags are still there, they are just
 * still about "Quovel" instead of about the game. So every test below
 * asserts the substitution HAPPENED, not merely that the output parses.
 *
 * No HTTP and no filesystem: injectUnfurl is pure, which is the point of
 * having split it out of the route.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { escapeAttr, escapeHtml, injectUnfurl, unfurlDescription } from '../../server/unfurl.js';

/* The REAL page, not a fixture. If the tags are ever renamed or removed in
 * public/game.html, these tests fail -- which is the correct outcome, because
 * the injection would silently stop working. */
const GAME_HTML = readFileSync(
    fileURLToPath(new URL('../../public/game.html', import.meta.url)),
    'utf8',
);

const detail = (over = {}) => ({
    slug: 'a-lone-diver',
    title: 'LONE DIVER',
    prompt: 'a lone diver dodges drifting jellyfish',
    description: 'You are the only diver in a trench so deep that the lamp on your helmet\nis the whole of what you can see.',
    status: 'ok',
    ...over,
});

const CANON = 'https://example.test/game.html?slug=a-lone-diver';
const inject = (over) => injectUnfurl({ html: GAME_HTML, detail: detail(over), canonical: CANON });

/* ---- the page really does carry the tags to replace ---- */

test('public/game.html has every tag the injection targets', () => {
    /*
     * The guard that stops this whole suite from passing over nothing. If a
     * tag is missing from the page, the matching replace is a no-op and the
     * assertions below would be checking a string that was never transformed.
     */
    for (const needle of [
        '<title>',
        'property="og:title"',
        'name="twitter:title"',
        'name="description"',
        'property="og:description"',
        'name="twitter:description"',
        'property="og:type"',
        'property="og:site_name"',
    ]) {
        assert.ok(GAME_HTML.includes(needle), `public/game.html is missing ${needle}`);
    }
});

/* ---- the substitutions ---- */

test('the title replaces the generic one everywhere it appears', () => {
    const out = inject();
    assert.match(out, /<title>LONE DIVER — Quovel<\/title>/);
    assert.match(out, /<meta property="og:title" content="LONE DIVER — Quovel">/);
    assert.match(out, /<meta name="twitter:title" content="LONE DIVER — Quovel">/);
    /* And the generic one is GONE, not merely accompanied. */
    assert.ok(!out.includes('<title>Quovel</title>'));
});

test('the description comes from description.md, flattened', () => {
    const out = inject();
    /* The newline in the source must not survive into an attribute. */
    assert.match(out, /content="You are the only diver in a trench so deep that the lamp on your helmet is the whole/);
    assert.ok(!/content="[^"]*\n/.test(out), 'no attribute may contain a newline');
});

test('og:url is added and og:type becomes an article', () => {
    const out = inject();
    assert.match(out, /<meta property="og:url" content="https:\/\/example\.test\/game\.html\?slug=a-lone-diver">/);
    assert.match(out, /<meta property="og:type" content="article">/);
    assert.ok(!out.includes('content="website"'), 'a game is not the site');
});

test('a game with no title falls back to its slug', () => {
    const out = injectUnfurl({
        html: GAME_HTML,
        detail: detail({ title: null }),
        canonical: CANON,
    });
    assert.match(out, /<title>a-lone-diver — Quovel<\/title>/);
});

test('nothing else about the page is disturbed', () => {
    const out = inject();
    /* The scripts, the stylesheet and the body must come through untouched --
     * this is the page the browser then runs. */
    assert.ok(out.includes('<script type="module" src="game.js"></script>'));
    assert.ok(out.includes('<link rel="stylesheet" href="app.css">'));
    assert.ok(out.includes('id="g-failed"'));
    assert.equal(out.split('<title>').length, 2, 'exactly one title');
});

/* ---- escaping, because this is a prompt a stranger typed ---- */

test('a quote in a title cannot break out of the attribute', () => {
    const out = injectUnfurl({
        html: GAME_HTML,
        detail: detail({ title: 'PONG" onload="alert(1)' }),
        canonical: CANON,
    });
    assert.ok(!out.includes('onload="alert(1)"'), 'must not produce a live attribute');
    assert.match(out, /content="PONG&quot; onload=&quot;alert\(1\)/);
});

test('angle brackets in a description cannot open a tag', () => {
    const out = injectUnfurl({
        html: GAME_HTML,
        detail: detail({ description: '<script>alert(1)</script>' }),
        canonical: CANON,
    });
    assert.ok(!out.includes('<script>alert(1)</script>'));
    assert.match(out, /content="&lt;script&gt;alert\(1\)&lt;\/script&gt;"/);
});

test('the escapers cover the five that matter', () => {
    assert.equal(escapeAttr(`&<>"'`), '&amp;&lt;&gt;&quot;&#39;');
    /* The title is text content, where a quote is harmless and an ampersand
     * is not -- so it escapes three, not five. */
    assert.equal(escapeHtml('&<>'), '&amp;&lt;&gt;');
});

/* ---- the description itself ---- */

test('a long description is cut with an ellipsis, not mid-attribute', () => {
    const long = 'x'.repeat(500);
    const text = unfurlDescription(detail({ description: long }));
    assert.ok(text.length <= 200, text.length);
    assert.ok(text.endsWith('…'));
});

test('it prefers what a person wrote over what the machine recorded', () => {
    assert.match(unfurlDescription(detail()), /^You are the only diver/);
    assert.match(
        unfurlDescription({ ...detail(), description: null, longDescription: 'The meta.xml blurb.' }),
        /^The meta\.xml blurb\./,
    );
    assert.match(
        unfurlDescription({
            ...detail(), description: null, longDescription: null, shortDescription: null,
        }),
        /^Made from: a lone diver dodges/,
    );
});

test('a failed game does not claim to be playable', () => {
    /*
     * A failed run never got a description.md, so this is the branch that
     * actually renders for one -- and "download it and play it" would be a
     * lie on a card for a game that does not exist.
     */
    const text = unfurlDescription({
        slug: 'broke', title: 'BROKE', prompt: null, status: 'failed',
    });
    assert.match(text, /did not finish building/);
    assert.ok(!/download it and play/.test(text));
});

test('an ok game with nothing written about it still says something true', () => {
    const text = unfurlDescription({ slug: 'bare', title: 'BARE', prompt: null, status: 'ok' });
    assert.match(text, /play it on real hardware/);
    /*
     * "real hardware" and not "a real Wii" since Prompt 29. An unfurl is one
     * sentence shown next to a link, with no room to branch on a console --
     * and naming the wrong one would be worse than naming neither. The
     * per-console instructions live on the game's page, where there is room
     * to be specific; public/install.js holds them.
     */
    assert.doesNotMatch(text, /\bWii\b/,
        'an unfurl cannot know which console, so it must not claim one');
});

test('a title holding $\' $` or $& is written as text, not as a replacement pattern', () => {
    /* December 2026 review: the <title> replacement was a STRING, so "$'"
     * pasted the rest of the page into it. The title is a stranger's. */
    const html = readFileSync(fileURLToPath(new URL('../../public/game.html', import.meta.url)), 'utf8');
    for (const title of ["Grab $' it", 'Grab $` it', 'Grab $& it', 'Grab $1 it']) {
        const out = injectUnfurl({
            html, detail: { slug: 'a-game', title, status: 'ok' }, canonical: 'https://quovel.example/game.html?slug=a-game',
        });
        const inTitle = out.match(/<title>([^<]*)<\/title>/)[1];
        assert.equal(inTitle, `${escapeHtml(title)} — Quovel`, title);
        assert.equal(out.split('<title>').length, 2, `${title}: one <title> only`);
    }
});
