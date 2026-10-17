/*
 * catalog.js -- reading templates/README.md as data.
 *
 * templates/README.md was written for a human, but Prompt 16 makes it the thing
 * that chooses a template, so it has to parse. Its main table is laid out with
 * templates as COLUMNS:
 *
 *     | | **pointer-shooter** | **platformer** | **top-down** |
 *     |---|---|---|---|
 *     | **Pitch** | Point at the screen...| Run and jump...| Collect scrap...|
 *
 * so "the template's row" -- which is how the prompt describes what to hand the
 * forge agent -- means transposing that table and taking a column.
 *
 * Parsing a document that people edit by hand is a standing liability, so every
 * assumption below throws rather than degrades. A catalog that parses to zero
 * templates, or whose labels have been renamed out from under the scorer, is a
 * silently useless matcher otherwise -- it would keep picking the default
 * forever and nothing would look broken.
 */

/*
 * The rows a prompt is scored against: what the game IS, not which files you
 * edit. Including the "Reskin:" and "Host tests" rows would feed the scorer
 * words like "source", "config" and "hud", which no player's prompt contains
 * and which are identical across all three templates anyway.
 */
export const PROSE_LABELS = [
    'Working title',
    'Pitch',
    'Controls',
    'Climax',
    'Run length',
];

/* How many of the above must actually be found. Below this the catalog has been
 * restructured and the scorer is reading something other than it thinks. */
const MIN_PROSE_LABELS = 3;

const TEMPLATE_NAME_CELL = /^\*\*([a-z0-9][a-z0-9-]*)\*\*$/;

export class CatalogError extends Error {}

/* Markdown emphasis and code ticks carry no meaning once this is data. */
function stripMarkup(cell) {
    return cell.replace(/\*\*/g, '').replace(/`/g, '').trim();
}

function isTableLine(line) {
    return line.trim().startsWith('|');
}

/*
 * `| a | b |` -> ['a', 'b']. The leading and trailing pipes produce empty
 * elements at both ends which are dropped; interior empties are KEPT, because
 * the header row of the catalog table opens with a deliberately empty cell and
 * that cell is what identifies the table.
 */
function splitRow(line) {
    const parts = line.trim().split('|');
    return parts.slice(1, parts.length - 1).map((c) => c.trim());
}

function isSeparatorRow(cells) {
    return cells.length > 0 && cells.every((c) => /^:?-{1,}:?$/.test(c));
}

/* Consecutive pipe-prefixed lines, grouped. */
function findTables(lines) {
    const tables = [];
    let current = null;
    for (const line of lines) {
        if (isTableLine(line)) {
            current = current ?? [];
            current.push(splitRow(line));
        } else if (current) {
            tables.push(current);
            current = null;
        }
    }
    if (current) {
        tables.push(current);
    }
    return tables;
}

/*
 * The catalog table is the one whose header starts with an empty cell and whose
 * remaining cells are all bold lower-case names. Identifying it by shape rather
 * than by position means an added paragraph or an extra table above it does not
 * move the answer.
 */
function findTemplateTable(tables) {
    for (const rows of tables) {
        const header = rows[0];
        if (!header || header.length < 2 || header[0] !== '') {
            continue;
        }
        const names = header.slice(1);
        if (names.every((cell) => TEMPLATE_NAME_CELL.test(cell))) {
            return {
                names: names.map((cell) => cell.match(TEMPLATE_NAME_CELL)[1]),
                body: rows.slice(1).filter((cells) => !isSeparatorRow(cells)),
            };
        }
    }
    return null;
}

/*
 * The "## <name> -- the five that matter" block: the tested ranges for that
 * template's five load-bearing constants. Handed to the agent so it retunes
 * within ranges somebody measured instead of inventing values.
 *
 * Optional on purpose. A template with no such section still matches and still
 * forges; it just goes out with less advice. Throwing here would mean a new
 * template could not be used until somebody had run config-sweep.py on it.
 */
function findConstantsSection(markdown, name) {
    /* TEMPLATE_NAME_CELL has already restricted a name to [a-z0-9-], so there
     * is nothing in it that means anything to a regex. Asserted rather than
     * escaped, so that loosening that character class later fails here loudly
     * instead of building a pattern that matches the wrong heading. */
    if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) {
        throw new CatalogError(`template name is not a plain slug: ${name}`);
    }
    const start = markdown.search(new RegExp(`^##\\s+${name}\\b[^\\n]*$`, 'm'));
    if (start === -1) {
        return null;
    }
    const rest = markdown.slice(start);
    /* Searched from after the heading's own LINE. Skipping only one character
     * happens to work while the pattern needs two hashes and the slice leaves
     * one, but it is an accident waiting to be broken by a looser pattern. */
    const afterHeading = rest.indexOf('\n') + 1;
    const end = afterHeading === 0
        ? -1
        : rest.slice(afterHeading).search(/^(?:## |---\s*$)/m);
    const section = end === -1 ? rest : rest.slice(0, afterHeading + end);
    return section.trimEnd();
}

/**
 * Parses templates/README.md into one entry per template.
 *
 * @param {string} markdown contents of templates/README.md
 * @returns {{names: string[], templates: Array<{
 *   name: string,
 *   rows: Array<{label: string, value: string}>,
 *   prose: string,
 *   constants: string | null,
 * }>}}
 */
export function parseCatalog(markdown) {
    if (typeof markdown !== 'string' || markdown.trim() === '') {
        throw new CatalogError('the catalog is empty -- expected templates/README.md');
    }

    const table = findTemplateTable(findTables(markdown.split('\n')));
    if (!table) {
        throw new CatalogError(
            'found no template table in the catalog. Expected a row like ' +
            '"| | **pointer-shooter** | **platformer** |" -- an empty first cell ' +
            'and one bold template name per column.',
        );
    }

    const { names, body } = table;

    /* Unreachable through findTemplateTable, which requires >= 2 columns, but
     * asserted anyway: zero templates is the one outcome that would make every
     * downstream check vacuous instead of red. */
    if (names.length === 0) {
        throw new CatalogError('the catalog table named no templates');
    }

    const rowsByTemplate = new Map(names.map((n) => [n, []]));
    const labels = [];

    for (const cells of body) {
        const label = stripMarkup(cells[0] ?? '');
        if (label === '') {
            continue;
        }
        /*
         * A short row would silently drop the last template's value and leave
         * that template looking like it has no pitch -- which reads as "this
         * template is a poor match" rather than as a broken document.
         */
        if (cells.length !== names.length + 1) {
            throw new CatalogError(
                `catalog row "${label}" has ${cells.length - 1} values for ` +
                `${names.length} templates`,
            );
        }
        labels.push(label);
        names.forEach((name, i) => {
            rowsByTemplate.get(name).push({ label, value: stripMarkup(cells[i + 1]) });
        });
    }

    const prosePresent = PROSE_LABELS.filter((l) => labels.includes(l));
    if (prosePresent.length < MIN_PROSE_LABELS) {
        throw new CatalogError(
            `the catalog has only ${prosePresent.length} of the rows the matcher ` +
            `scores against (${PROSE_LABELS.join(', ')}). Found: ` +
            `${labels.join(', ') || 'none'}. Renaming those rows makes the keyword ` +
            'match read nothing and silently fall back to the default template.',
        );
    }

    const templates = names.map((name) => {
        const rows = rowsByTemplate.get(name);
        return {
            name,
            rows,
            prose: rows
                .filter((r) => PROSE_LABELS.includes(r.label))
                .map((r) => r.value)
                .join(' '),
            constants: findConstantsSection(markdown, name),
        };
    });

    return { names, templates };
}

export function templateByName(catalog, name) {
    const found = catalog.templates.find((t) => t.name === name);
    if (!found) {
        throw new CatalogError(
            `no template called "${name}" in the catalog. Known: ` +
            `${catalog.names.join(', ')}`,
        );
    }
    return found;
}

/*
 * The template's catalog column, rendered back into markdown -- this is "the
 * template's README row" the forge agent is given. Rendered rather than quoted
 * verbatim because the source is a column and reading one column out of a
 * four-column table is exactly the thing an agent gets subtly wrong.
 */
export function catalogColumnMarkdown(template) {
    const lines = [
        `### ${template.name}`,
        '',
        ...template.rows.map((r) => `- **${r.label}:** ${r.value}`),
    ];
    if (template.constants) {
        lines.push('', template.constants);
    }
    return lines.join('\n');
}
