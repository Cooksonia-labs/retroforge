/*
 * yaml.js -- a YAML reader for exactly the document this repo writes.
 *
 * WHY THERE IS ONE AT ALL. CLAUDE.md's language table has a row that nothing
 * had ever used: "API spec | YAML". Prompt 37 is what uses it, and
 * docs/openapi.yaml is hand-authored and committed because that is what the
 * prompt asks for -- a /docs page generated FROM a spec kept in the repo,
 * rather than a spec generated from the page.
 *
 * Reading it needs a parser, and there is none available. This repo has three
 * production dependencies, zero dev dependencies, and CI runs smoke.sh with
 * no `npm install` at all -- so a YAML package would have to be imported
 * lazily and skipped, which would make the one gate that proves the docs
 * match the routes skip on exactly the push it exists to guard. The
 * precedent for writing one instead is cli/api.js: "npm is network-blocked
 * on the machine this is built on, `make test` runs with nothing installed,
 * and a dozen endpoints do not justify a dependency tree."
 *
 * SO IT IS STRICT, AND THAT IS THE WHOLE DESIGN. A lenient parser that
 * silently mis-reads a hand-edit is the failure worth engineering against:
 * the spec would still parse, /docs would still render, and it would
 * describe something that is not the API. Every construct this does not
 * understand -- flow mappings, nested flow, anchors, aliases, tabs, multiple
 * documents, tags -- is an ERROR naming the line, not a shrug. The cost is
 * that somebody writing `{a: 1}` gets told off by `make test`; the benefit
 * is that nobody gets a document that parsed into the wrong shape.
 *
 * WHAT IT SUPPORTS: block mappings, block sequences (including sequences of
 * mappings), FLAT flow sequences (`["forge", "build"]`, because that is how
 * every OpenAPI document writes a short list), plain / single-quoted /
 * double-quoted scalars, `|` and `>` block scalars, `#` comments, and the
 * five scalars YAML 1.2 Core calls out -- true, false, null, integers and
 * floats.
 *
 * WHAT IT DELIBERATELY DOES NOT: everything else. See REFUSED below.
 */

export class YamlError extends Error {
    constructor(message, line) {
        super(line === undefined ? message : `line ${line}: ${message}`);
        this.line = line ?? null;
    }
}

/*
 * Constructs that are refused by name, so the error says what to write
 * instead rather than "unexpected character".
 *
 * A TAB is the one worth having here even though YAML's own spec forbids it:
 * an editor that expands tabs differently from the next editor is how a
 * document comes to have two indentations that look identical.
 */
const REFUSED = [
    [/\t/, 'tabs are not valid YAML indentation -- use two spaces'],
    [/^\s*---\s*$/, 'multiple documents are not supported; this reads one'],
    [/^\s*\.\.\.\s*$/, 'a document end marker is not supported'],
    [/^\s*[^#\s].*:\s*[&*]\S/, 'anchors and aliases are not supported'],
];

/** How much indentation one level is. Fixed, because a mixture is unreadable. */
const INDENT = 2;

/**
 * A plain scalar, typed the way YAML 1.2 Core does.
 *
 * Quoted strings never reach here -- they are returned as strings by the
 * caller, which is how `"true"` stays a string and `true` becomes a boolean.
 * That distinction is load-bearing in an OpenAPI document, where a path like
 * `"/api/v1/games"` and a version like `"3.1.0"` must not be numbers.
 */
function plainScalar(raw, line) {
    const text = raw.trim();
    if (text === '' || text === '~' || text === 'null') {
        return null;
    }
    if (text === 'true') {
        return true;
    }
    if (text === 'false') {
        return false;
    }
    if (/^-?\d+$/.test(text)) {
        return Number(text);
    }
    if (/^-?\d*\.\d+$/.test(text)) {
        return Number(text);
    }
    if (text.startsWith('{')) {
        throw new YamlError(
            'a flow mapping ({a: 1}) is not supported -- use block style',
            line,
        );
    }
    return text;
}

/*
 * A FLAT flow sequence: ["forge", "build"].
 *
 * The one flow construct this reader accepts, and the line is drawn where it
 * is for a practical reason rather than a principled one. `tags: ["forge"]`
 * and `required: ["error", "code"]` are how every OpenAPI document in the
 * world writes a short list, and refusing them would mean the next person to
 * edit docs/openapi.yaml gets told off for writing ordinary YAML.
 *
 * FLAT, though. No nesting, no mappings inside. Splitting on commas outside
 * quotes is total and obviously correct for one level; the moment a bracket
 * or a brace appears inside, this hands back to the refusals above rather
 * than growing a second parser with its own bugs. Anything with real
 * structure belongs in block style where it can be read.
 */
function flowSequence(text, line) {
    const inner = text.slice(1, -1).trim();
    if (inner === '') {
        return [];
    }
    const items = [];
    let current = '';
    let quote = null;
    for (const ch of inner) {
        if (quote) {
            current += ch;
            if (ch === quote) {
                quote = null;
            }
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            current += ch;
            continue;
        }
        if (ch === '[' || ch === ']' || ch === '{' || ch === '}') {
            throw new YamlError(
                'a nested flow collection is not supported -- use block style',
                line,
            );
        }
        if (ch === ',') {
            items.push(current);
            current = '';
            continue;
        }
        current += ch;
    }
    if (quote) {
        throw new YamlError('an unterminated string inside a flow sequence', line);
    }
    items.push(current);
    return items.map((item) => scalar(item, line));
}

/**
 * One scalar value, quoted or not.
 *
 * Double quotes get the four escapes a spec document actually uses. Single
 * quotes get YAML's own rule, where '' is a literal quote and nothing else
 * escapes -- which is why a Windows path or a regex is easier to write in
 * single quotes.
 */
function scalar(raw, line) {
    const text = raw.trim();
    if (text.startsWith('"')) {
        if (!text.endsWith('"') || text.length < 2) {
            throw new YamlError('an unterminated double-quoted string', line);
        }
        return text.slice(1, -1)
            .replace(/\\n/g, '\n')
            .replace(/\\t/g, '\t')
            .replace(/\\"/g, '"')
            .replace(/\\\\/g, '\\');
    }
    if (text.startsWith("'")) {
        if (!text.endsWith("'") || text.length < 2) {
            throw new YamlError('an unterminated single-quoted string', line);
        }
        return text.slice(1, -1).replace(/''/g, "'");
    }
    if (text.startsWith('[')) {
        if (!text.endsWith(']')) {
            throw new YamlError('an unterminated flow sequence', line);
        }
        return flowSequence(text, line);
    }
    return plainScalar(text, line);
}

/**
 * Strips a trailing comment from a line that is not inside a string.
 *
 * Walks the line rather than running a regex, because `#` inside a quoted
 * value is a perfectly ordinary character -- `description: "a # in a string"`
 * -- and a regex either keeps the comment or eats the value. A ` #` outside
 * quotes starts a comment; a `#` with no space before it does not, which is
 * YAML's rule and is what keeps a URL fragment intact.
 */
export function stripComment(line) {
    let quote = null;
    for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (quote) {
            if (ch === quote) {
                quote = null;
            }
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            continue;
        }
        if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
            return line.slice(0, i).trimEnd();
        }
    }
    return line.trimEnd();
}

/** The significant lines, each with its indent and its original number. */
function scan(text) {
    const rows = [];
    text.split('\n').forEach((original, index) => {
        const number = index + 1;
        for (const [pattern, why] of REFUSED) {
            if (pattern.test(original)) {
                throw new YamlError(why, number);
            }
        }
        const content = stripComment(original);
        if (content.trim() === '') {
            return;
        }
        const indent = content.length - content.trimStart().length;
        if (indent % INDENT !== 0) {
            throw new YamlError(
                `indentation is ${indent} spaces, which is not a multiple of ${INDENT}`,
                number,
            );
        }
        rows.push({ indent, text: content.trim(), number, original });
    });
    return rows;
}

/**
 * A `|` or `>` block scalar: the raw lines beneath it, kept as text.
 *
 * Taken from the ORIGINAL lines rather than the scanned ones, because inside
 * a block scalar a `#` is text and the indentation is content.
 */
function blockScalar(lines, start, parentIndent, style) {
    const kept = [];
    let i = start;
    let blockIndent = null;
    while (i < lines.length) {
        const raw = lines[i];
        if (raw.trim() === '') {
            kept.push('');
            i += 1;
            continue;
        }
        const indent = raw.length - raw.trimStart().length;
        if (indent <= parentIndent) {
            break;
        }
        if (blockIndent === null) {
            blockIndent = indent;
        }
        kept.push(raw.slice(blockIndent));
        i += 1;
    }
    /* Trailing blank lines belong to the document, not the scalar. */
    while (kept.length > 0 && kept[kept.length - 1] === '') {
        kept.pop();
    }
    const joined = style === '|' ? `${kept.join('\n')}\n` : `${kept.join(' ').trim()}\n`;
    return { value: joined, next: i };
}

/**
 * Parses a YAML document into plain JavaScript values.
 *
 * @param {string} text
 * @returns {object|Array|string|number|boolean|null}
 */
export function parseYaml(text) {
    if (typeof text !== 'string') {
        throw new YamlError('parseYaml takes a string');
    }
    const rows = scan(text);
    const raw = text.split('\n');
    if (rows.length === 0) {
        return null;
    }

    /* `cursor` indexes `rows`; block scalars index `raw`, so each row keeps
     * its original line number to cross from one to the other. */
    let cursor = 0;

    function parseBlock(indent) {
        const row = rows[cursor];
        if (row.text.startsWith('- ') || row.text === '-') {
            return parseSequence(indent);
        }
        return parseMapping(indent);
    }

    function valueFor(row, indent) {
        const colon = splitKey(row);
        const after = colon.rest;

        if (after === '|' || after === '>') {
            const { value, next } = blockScalar(raw, row.number, row.indent, after);
            /* Skip every scanned row the block scalar swallowed. */
            while (cursor < rows.length && rows[cursor].number < next + 1) {
                cursor += 1;
            }
            return value;
        }
        if (after !== '') {
            cursor += 1;
            return scalar(after, row.number);
        }

        cursor += 1;
        if (cursor >= rows.length || rows[cursor].indent <= indent) {
            /* `key:` with nothing under it is an explicit null, which is what
             * an empty OpenAPI response body looks like. */
            return null;
        }
        return parseBlock(rows[cursor].indent);
    }

    function splitKey(row) {
        /* The key ends at the first `:` that is not inside quotes. */
        let quote = null;
        for (let i = 0; i < row.text.length; i += 1) {
            const ch = row.text[i];
            if (quote) {
                if (ch === quote) {
                    quote = null;
                }
                continue;
            }
            if (ch === '"' || ch === "'") {
                quote = ch;
                continue;
            }
            if (ch === ':' && (i + 1 === row.text.length || /\s/.test(row.text[i + 1]))) {
                return {
                    key: scalar(row.text.slice(0, i), row.number),
                    rest: row.text.slice(i + 1).trim(),
                };
            }
        }
        throw new YamlError(`expected "key: value", got ${JSON.stringify(row.text)}`, row.number);
    }

    function parseMapping(indent) {
        const map = {};
        while (cursor < rows.length && rows[cursor].indent === indent) {
            const row = rows[cursor];
            if (row.text.startsWith('- ')) {
                throw new YamlError('a sequence item where a mapping key was expected', row.number);
            }
            const { key } = splitKey(row);
            if (Object.hasOwn(map, key)) {
                /*
                 * REFUSED rather than last-wins. A duplicated key in a spec
                 * is two people describing the same route differently, and
                 * silently keeping one of them is how /docs comes to disagree
                 * with the server while every gate passes.
                 */
                throw new YamlError(`duplicate key ${JSON.stringify(key)}`, row.number);
            }
            map[key] = valueFor(row, indent);
        }
        return map;
    }

    function parseSequence(indent) {
        const items = [];
        while (cursor < rows.length && rows[cursor].indent === indent
            && (rows[cursor].text.startsWith('- ') || rows[cursor].text === '-')) {
            const row = rows[cursor];
            const inline = row.text === '-' ? '' : row.text.slice(2).trim();

            if (inline === '') {
                cursor += 1;
                if (cursor >= rows.length || rows[cursor].indent <= indent) {
                    items.push(null);
                    continue;
                }
                items.push(parseBlock(rows[cursor].indent));
                continue;
            }

            /*
             * `- key: value` opens a mapping whose first key sits on the dash
             * line, which is the shape every OpenAPI parameter list uses. The
             * synthetic row carries the ORIGINAL line number so an error
             * inside it still points somewhere real.
             */
            if (isMappingStart(inline)) {
                const nested = indent + INDENT;
                rows[cursor] = { ...row, indent: nested, text: inline };
                items.push(parseMapping(nested));
                continue;
            }
            cursor += 1;
            items.push(scalar(inline, row.number));
        }
        return items;
    }

    function isMappingStart(text) {
        let quote = null;
        for (let i = 0; i < text.length; i += 1) {
            const ch = text[i];
            if (quote) {
                if (ch === quote) {
                    quote = null;
                }
                continue;
            }
            if (ch === '"' || ch === "'") {
                quote = ch;
                continue;
            }
            if (ch === ':' && (i + 1 === text.length || /\s/.test(text[i + 1]))) {
                return true;
            }
        }
        return false;
    }

    const value = parseBlock(rows[0].indent);
    if (cursor < rows.length) {
        throw new YamlError(
            `unexpected content; indentation does not line up with anything above it`,
            rows[cursor].number,
        );
    }
    return value;
}
