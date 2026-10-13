/*
 * The three names a prompt turns into. Two of the limits here are not style
 * choices and are asserted as measurements: the title cap comes from the pixel
 * width of the title screen, and the slug cap from the size of hiscore.c's path
 * buffer. See forge/slug.js for the arithmetic.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    SLUG_MAX,
    TITLE_MAX,
    SHORT_DESCRIPTION_MAX,
    SlugError,
    deriveLongDescription,
    deriveShortDescription,
    deriveTitle,
    slugify,
} from '../../forge/slug.js';

/* The done-when prompt for Prompt 16, used throughout. */
const DONE_WHEN = 'pong but the paddles are sharks';

test('slugify turns a sentence into a directory name', () => {
    assert.equal(slugify(DONE_WHEN), 'pong-but-the-paddles-are-sharks');
});

test('slugify yields only [a-z0-9-], so it cannot escape games/', () => {
    for (const prompt of [
        'Pong!! but the PADDLES are $harks?',
        '../../etc/passwd',
        'a/b/c',
        'game.with.dots',
        '  leading and trailing  ',
        'MiXeD CaSe',
    ]) {
        const slug = slugify(prompt);
        assert.match(slug, /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/, `slug for ${prompt}`);
        assert.ok(!slug.includes('..'), `${slug} must not contain ..`);
        assert.ok(!slug.includes('/'), `${slug} must not contain /`);
    }
});

test('slugify collapses runs of separators instead of leaving empty segments', () => {
    assert.equal(slugify('a   --  b'), 'a-b');
    assert.equal(slugify('!!!start and end!!!'), 'start-and-end');
});

test('slugify folds accents rather than dropping the letter', () => {
    assert.equal(slugify('piñata panic'), 'pinata-panic');
    assert.equal(slugify('café crawl'), 'cafe-crawl');
});

test('slugify caps length at a word boundary', () => {
    const long = 'a game about an extremely long and rambling description of nonsense';
    const slug = slugify(long);
    assert.ok(slug.length <= SLUG_MAX, `${slug.length} <= ${SLUG_MAX}`);
    /* Cut between words, not mid-word: the last segment must be a whole word
     * from the prompt. */
    const segments = slug.split('-');
    assert.ok(long.split(/\s+/).includes(segments[segments.length - 1]));
});

test('slugify truncates a single over-long word rather than returning nothing', () => {
    const slug = slugify('x'.repeat(SLUG_MAX + 20));
    assert.equal(slug.length, SLUG_MAX);
});

test('slugify refuses a prompt with no letters or digits', () => {
    /*
     * Each of these would otherwise produce an empty directory name -- which
     * resolves to games/ itself, and a copy into games/ would scatter a
     * template across the directory that holds every game.
     */
    for (const prompt of ['', '   ', '???', '!!!', '---', '✨✨']) {
        assert.throws(() => slugify(prompt), SlugError, `should refuse ${JSON.stringify(prompt)}`);
    }
});

test('deriveTitle fits the title screen', () => {
    /*
     * The binding constraint: hud_draw_title() draws GAME_TITLE at scale 3.0
     * through an 8x8 font, so 24px per character against a 640px framebuffer.
     * The done-when prompt is 31 characters of title and would spill off BOTH
     * edges, because the text is centred.
     */
    assert.ok(DONE_WHEN.length > TITLE_MAX, 'the premise: the prompt is too long');
    const title = deriveTitle(DONE_WHEN);
    assert.ok(title.length <= TITLE_MAX, `"${title}" is ${title.length}, cap ${TITLE_MAX}`);
    assert.ok(title.length * 24 <= 640, 'must fit a 640px framebuffer at scale 3.0');
});

test('deriveTitle drops stopwords so the budget goes on content words', () => {
    /* Truncating in order would give "PONG BUT THE PADDLES" -- exactly 20
     * characters of mostly nothing. */
    assert.equal(deriveTitle(DONE_WHEN), 'PONG PADDLES SHARKS');
});

test('deriveTitle is uppercase, because the 8x8 font has one case', () => {
    assert.equal(deriveTitle('a quiet little game'), deriveTitle('a quiet little game').toUpperCase());
});

test('deriveTitle keeps whole words', () => {
    const title = deriveTitle('sharks paddles bouncing endlessly forever and ever');
    assert.ok(title.length <= TITLE_MAX);
    for (const word of title.split(' ')) {
        assert.match(word, /^[A-Z0-9]+$/);
        assert.ok(!word.endsWith('-'), `${word} looks truncated`);
    }
});

test('deriveTitle falls back to stopwords rather than returning empty', () => {
    /* "to the of and" is all stopwords; an empty GAME_TITLE would compile and
     * ship a blank title screen. */
    const title = deriveTitle('to the of and');
    assert.ok(title.length > 0);
    assert.ok(title.length <= TITLE_MAX);
});

test('deriveTitle truncates one over-long word to the cap', () => {
    assert.equal(deriveTitle('supercalifragilisticexpialidocious').length, TITLE_MAX);
});

test('deriveTitle refuses a prompt with nothing in it', () => {
    assert.throws(() => deriveTitle('???'), SlugError);
});

test('deriveShortDescription keeps the prompt as typed when it fits', () => {
    assert.equal(deriveShortDescription(DONE_WHEN), DONE_WHEN);
    assert.ok(DONE_WHEN.length <= SHORT_DESCRIPTION_MAX);
});

test('deriveShortDescription trims a long prompt to the HBC field width', () => {
    const long = 'a very long sentence about sharks that goes on well past the limit';
    const short = deriveShortDescription(long);
    assert.ok(short.length <= SHORT_DESCRIPTION_MAX, `${short.length} <= ${SHORT_DESCRIPTION_MAX}`);
    assert.ok(short.endsWith('...'), `expected an ellipsis, got "${short}"`);
});

test('deriveShortDescription normalises whitespace', () => {
    assert.equal(deriveShortDescription('  pong\n\tand   sharks '), 'pong and sharks');
});

test('deriveLongDescription names the template it came from', () => {
    const long = deriveLongDescription(DONE_WHEN, 'top-down');
    assert.ok(long.includes(DONE_WHEN), 'the prompt survives');
    assert.ok(long.includes('top-down'), 'the template is named');
});
