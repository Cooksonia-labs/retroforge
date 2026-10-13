/*
 * templates/README.md read as data.
 *
 * These tests parse the REAL catalog, not a fixture. That is deliberate: the
 * whole risk being covered here is the document drifting away from the parser,
 * and a fixture cannot drift. The two fixture-based cases below exist only to
 * show the error paths, which the real document (correctly) never takes.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
    CatalogError,
    PROSE_LABELS,
    catalogColumnMarkdown,
    parseCatalog,
    templateByName,
} from '../../forge/catalog.js';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const CATALOG_PATH = `${REPO}templates/README.md`;

const catalog = parseCatalog(readFileSync(CATALOG_PATH, 'utf8'));

/* The directories that actually exist, which is the ground truth the catalog is
 * supposed to describe. `common` is the shared engine, not a template. */
function templateDirs() {
    return readdirSync(`${REPO}templates`, { withFileTypes: true })
        .filter((e) => e.isDirectory() && e.name !== 'common')
        .map((e) => e.name)
        .sort();
}

test('the real catalog parses to the templates that exist on disk', () => {
    /*
     * The load-bearing assertion in this file. A fourth template added without
     * a catalog column would be invisible to forge -- it could never be
     * matched, and nothing else in the repo would notice -- so the mismatch is
     * made red here rather than discovered later as "why does it always pick
     * top-down".
     */
    assert.deepEqual([...catalog.names].sort(), templateDirs());
});

test('every template got a column with the rows the matcher scores on', () => {
    assert.ok(catalog.templates.length >= 2, 'a one-template catalog cannot be matched against');
    for (const template of catalog.templates) {
        assert.ok(template.rows.length > 0, `${template.name} has no rows`);
        assert.ok(template.prose.length > 40,
            `${template.name} has only ${template.prose.length} characters of prose to score`);
        const labels = template.rows.map((r) => r.label);
        const prose = PROSE_LABELS.filter((l) => labels.includes(l));
        assert.ok(prose.length >= 3, `${template.name} has only ${prose.length} prose rows`);
    }
});

test('the columns are transposed, not shifted by one', () => {
    /*
     * The failure this catches is the subtle one: a parser off by a column
     * still returns three templates with plausible-looking prose, just
     * attached to the wrong names. Each template's own working title is the
     * cheapest independent check.
     */
    const titleOf = (name) =>
        templateByName(catalog, name).rows.find((r) => r.label === 'Working title').value;
    assert.equal(titleOf('pointer-shooter'), 'Star Sweeper');
    assert.equal(titleOf('platformer'), 'Cavern Run');
    assert.equal(titleOf('top-down'), 'Scrap Runner');
});

test('each column names its own source files, not another column\'s', () => {
    for (const template of catalog.templates) {
        const content = template.rows.find((r) => r.label.startsWith('Reskin: the content'));
        assert.ok(content, `${template.name} has no content row`);
        /* pointer-shooter -> wave.c, platformer -> levels.h, top-down -> stages.c.
         * Whatever the file is, the test directory row must name this template. */
        const tests = template.rows.find((r) => r.label === 'Host tests');
        assert.ok(tests.value.includes(template.name),
            `${template.name}'s test row says "${tests.value}"`);
    }
});

test('the measured-ranges section is attached to the right template', () => {
    for (const template of catalog.templates) {
        assert.ok(template.constants, `${template.name} has no constants section`);
        assert.ok(template.constants.startsWith(`## ${template.name}`),
            `${template.name}'s section starts "${template.constants.slice(0, 40)}"`);
        /* And it stops before the next one: a section that ran on would hand
         * the agent another template's constants as if they were its own. */
        const headings = template.constants.split('\n').slice(1).filter((l) => l.startsWith('## '));
        assert.deepEqual(headings, [], `${template.name}'s section bleeds into ${headings}`);
    }
});

test('catalogColumnMarkdown renders one template and no other', () => {
    const rendered = catalogColumnMarkdown(templateByName(catalog, 'platformer'));
    assert.ok(rendered.includes('Cavern Run'), 'has its own working title');
    assert.ok(rendered.includes('GRAVITY'), 'has its own measured constants');
    for (const other of ['Star Sweeper', 'Scrap Runner']) {
        assert.ok(!rendered.includes(other), `leaked ${other}`);
    }
});

test('templateByName refuses an unknown name instead of returning undefined', () => {
    assert.throws(() => templateByName(catalog, 'pong'), CatalogError);
});

test('a document with no template table throws rather than parsing to zero', () => {
    /*
     * The silent-zero case. Returning `{templates: []}` here would make every
     * other check in this file vacuous and make the matcher fall back to the
     * default forever, with nothing on screen to say why.
     */
    assert.throws(() => parseCatalog('# A catalog\n\nNo tables here.\n'), CatalogError);
    assert.throws(() => parseCatalog(''), CatalogError);
    assert.throws(() => parseCatalog('   \n\n'), CatalogError);
});

test('renaming the scored rows throws instead of silently scoring nothing', () => {
    /* The parser can still find the table, so the only thing wrong is that the
     * rows the matcher reads are gone -- which would leave every score at zero
     * and look exactly like "no prompt ever matches". */
    const renamed = [
        '| | **alpha** | **beta** |',
        '|---|---|---|',
        '| **Blurb** | one | two |',
        '| **Notes** | three | four |',
        '',
    ].join('\n');
    assert.throws(() => parseCatalog(renamed), CatalogError);
});

test('a short row throws rather than dropping the last template\'s value', () => {
    /*
     * A missing cell would leave the final template with no pitch, which reads
     * downstream as "a poor match for everything" rather than as a broken
     * document.
     */
    const short = [
        '| | **alpha** | **beta** | **gamma** |',
        '|---|---|---|---|',
        '| **Pitch** | one | two | three |',
        '| **Controls** | one | two |',
        '| **Climax** | one | two | three |',
        '',
    ].join('\n');
    assert.throws(() => parseCatalog(short), CatalogError);
});

test('a well-formed minimal catalog parses, so the throws above are not vacuous', () => {
    /*
     * The control. Without it every assert.throws() above would also pass
     * against a parseCatalog() that threw unconditionally.
     */
    const minimal = [
        '# Two templates',
        '',
        '| | **alpha** | **beta** |',
        '|---|---|---|',
        '| **Working title** | Alpha Game | Beta Game |',
        '| **Pitch** | Shoot things. | Jump over things. |',
        '| **Controls** | A shoots. | 2 jumps. |',
        '',
        '## alpha - the five that matter',
        '',
        '| `SPEED` | `1.0f` | `1.0f`-`2.0f` | breaks |',
        '',
    ].join('\n');
    const parsed = parseCatalog(minimal);
    assert.deepEqual(parsed.names, ['alpha', 'beta']);
    assert.ok(parsed.templates[0].prose.includes('Shoot things.'));
    assert.ok(parsed.templates[0].constants.includes('SPEED'));
    assert.equal(parsed.templates[1].constants, null, 'beta has no section and that is allowed');
});
