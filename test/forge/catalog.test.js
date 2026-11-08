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
    STUDIO_STARTERS,
    catalogColumnMarkdown,
    parseCatalog,
    templateByName,
} from '../../forge/catalog.js';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const CATALOG_PATH = `${REPO}templates/README.md`;

const catalog = parseCatalog(readFileSync(CATALOG_PATH, 'utf8'));

/* Every directory under templates/ that is not the shared engine. */
function allDirs() {
    return readdirSync(`${REPO}templates`, { withFileTypes: true })
        .filter((e) => e.isDirectory() && e.name !== 'common')
        .map((e) => e.name)
        .sort();
}

/*
 * The directories that should have a catalog column: everything except the
 * declared Studio starters.
 *
 * SUBTRACTED RATHER THAN THE ASSERTION LOOSENED, which is the difference
 * between encoding a RULE and encoding an exception. Three things stay red
 * after this change, and all three are failures worth having:
 *
 *   a forge template with no column -- the case this test was written for;
 *   a STARTER that has been given a column, which would put a months-long 3D
 *     project in front of a sixty-second prompt;
 *   an UNDECLARED directory with no column, which is a new template somebody
 *     forgot to list in either place.
 *
 * Loosening it to "the catalog is a subset of the directories" would have let
 * all three through.
 */
function catalogDirs() {
    return allDirs().filter((name) => !STUDIO_STARTERS.includes(name)).sort();
}

test('the real catalog parses to the forge templates that exist on disk', () => {
    /*
     * The load-bearing assertion in this file. A fourth template added without
     * a catalog column would be invisible to forge -- it could never be
     * matched, and nothing else in the repo would notice -- so the mismatch is
     * made red here rather than discovered later as "why does it always pick
     * top-down".
     */
    assert.deepEqual([...catalog.names].sort(), catalogDirs());
});

test('every declared starter is a real directory, and is NOT in the catalog', () => {
    /*
     * Both halves, because each covers a different way the declaration can go
     * wrong. A starter naming a directory that does not exist is a stale list
     * -- somebody deleted the project and left the exemption behind, which
     * would then silently excuse a future template of the same name. And a
     * starter that HAS a column is the thing the exemption exists to prevent.
     */
    const dirs = allDirs();
    for (const starter of STUDIO_STARTERS) {
        assert.ok(
            dirs.includes(starter),
            `STUDIO_STARTERS names ${starter}, which is not a directory under templates/`,
        );
        assert.ok(
            !catalog.names.includes(starter),
            `${starter} is a Studio starter and must not have a catalog column -- `
            + 'a column would let the matcher offer a months-long project to a '
            + 'one-run prompt',
        );
    }
});

test('the declared starters are not the whole of templates/', () => {
    /*
     * The anti-vacuity control. If STUDIO_STARTERS ever grew to cover every
     * directory, catalogDirs() would be empty and the load-bearing assertion
     * above would compare two empty lists -- passing while proving nothing.
     * parseCatalog already refuses an empty table, but this says why out loud.
     */
    assert.ok(
        catalogDirs().length >= 2,
        'at least two directories must still be forge templates, or the '
        + 'catalog assertion above is comparing empty lists',
    );
});

test('a starter is refused by name, with the command that does work', () => {
    /*
     * `--template stealth-3d` is a reasonable thing to type -- the directory
     * is right there -- so "no template called stealth-3d" would be true and
     * useless. The lesson of 8c6ebc7: a refusal that names no remedy sends
     * somebody looking in the wrong place.
     */
    for (const starter of STUDIO_STARTERS) {
        assert.throws(() => templateByName(catalog, starter), (error) => {
            assert.ok(error instanceof CatalogError);
            assert.match(error.message, /Studio starter, not a forge template/);
            assert.match(error.message, /forge studio/);
            return true;
        });
    }

    /* And an ordinary unknown name still gets the ordinary refusal, which
     * lists what there is. */
    assert.throws(() => templateByName(catalog, 'no-such-thing'), (error) => {
        assert.match(error.message, /no template called "no-such-thing"/);
        assert.match(error.message, /top-down/);
        return true;
    });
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
