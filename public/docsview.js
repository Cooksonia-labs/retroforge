/*
 * docsview.js -- turning the OpenAPI document into rows a page can show.
 *
 * PURE, AND THAT IS WHY IT IS A SEPARATE FILE FROM docs.js. No DOM at top
 * level and no DOM anywhere in it -- it takes the parsed spec and returns
 * plain data, so `node --test` can import it with no jsdom and no
 * devDependency, which this repo does not have and is not allowed to add.
 * public/order.js, public/qr-codec.js and public/install.js are written to
 * the same rule for the same reason.
 *
 * The split matters more here than for a sort comparator. What a reader of
 * /docs needs to be right is the ORDER, the GROUPING and the SCOPE BADGES --
 * all of which are decisions about data, all of which are testable here, and
 * none of which would be testable if they were tangled up with
 * createElement calls.
 *
 * NOTE WHAT THIS DOES NOT DO: it does not know which routes exist. The spec
 * it is handed is the authority, and scripts/check-openapi.sh is what makes
 * the spec match the server. A renderer that second-guessed the document
 * would be a third opinion about the API.
 */

/** The order operations appear in, which is the order a reader meets them. */
const METHOD_ORDER = ['get', 'post', 'put', 'patch', 'delete'];

/**
 * The tag an operation belongs under, and the order the tags appear in.
 *
 * Taken from the document's own top-level `tags` list rather than sorted
 * alphabetically, because that list is already in reading order -- make a
 * game, read it, build code, manage the account, get a token -- and
 * alphabetical would put "account" first, which is the last thing somebody
 * arriving at the page cares about.
 */
export function tagOrder(spec) {
    const named = (spec?.tags ?? [])
        .map((tag) => tag?.name)
        .filter((name) => typeof name === 'string');
    return named;
}

/**
 * Every operation in the document, flattened.
 *
 * A PATH ITEM IS NOT ALL OPERATIONS, which this used to assume. OpenAPI lets a
 * path carry fixed fields beside its verbs, and `parameters` is the one that
 * turns up in practice: a path with a `{provider}` segment describes that
 * segment ONCE for all three verbs rather than three times. Flattened blindly,
 * that renders a row reading "PARAMETERS /me/key/{provider}" with no summary
 * and a curl command for a method that does not exist -- on the page strangers
 * read to learn the API.
 *
 * An allowlist of METHODS rather than a denylist of field names: the question
 * is "which of these is an operation", and that set is closed. A denylist
 * would need an edit every time OpenAPI gains a field, and the failure would
 * be a documentation key rendered as a route.
 *
 * @param {object} spec the parsed openapi.yaml
 * @returns {Array<{method: string, path: string, tag: string, summary: string,
 *                  description: string, scope: string|null,
 *                  responses: Array<{status: string, description: string}>}>}
 */
const HTTP_METHODS = new Set([
    'get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace',
]);

export function operations(spec) {
    const rows = [];
    for (const [path, byMethod] of Object.entries(spec?.paths ?? {})) {
        for (const [method, operation] of Object.entries(byMethod ?? {})) {
            if (!operation || typeof operation !== 'object') {
                continue;
            }
            if (!HTTP_METHODS.has(method.toLowerCase())) {
                continue;
            }
            rows.push({
                method: method.toUpperCase(),
                path,
                tag: operation.tags?.[0] ?? '',
                summary: operation.summary ?? '',
                description: operation.description ?? '',
                /*
                 * A CUSTOM EXTENSION, NOT `security`. OpenAPI's security
                 * requirement object only carries scope names for oauth2 and
                 * openIdConnect; for an http bearer scheme the array must be
                 * empty, so there is nowhere standard to write "this route
                 * needs the publish scope". x- is the sanctioned place for
                 * exactly that, and check-openapi.sh asserts it against the
                 * route's real requirement.
                 */
                scope: operation['x-forge-scope'] ?? null,
                /*
                 * WHICH CREDENTIAL, which is a different question from which
                 * scope -- and curlFor needs this one. Defaults to 'token',
                 * the strict direction: an example that shows a header a
                 * route does not need still works, and one that omits a
                 * header a route does need does not.
                 */
                auth: operation['x-forge-auth'] ?? 'token',
                responses: Object.entries(operation.responses ?? {})
                    .map(([status, body]) => ({
                        status: String(status),
                        description: body?.description ?? '',
                    }))
                    .sort((a, b) => a.status.localeCompare(b.status)),
            });
        }
    }
    return rows;
}

/**
 * The operations grouped for the page, in reading order.
 *
 * Tags the document declares come first and in its order; anything whose tag
 * is missing from that list is collected at the end under its own name rather
 * than dropped. A route that fell out of the page because somebody forgot a
 * tag would be the quietest possible documentation bug -- the spec would be
 * complete, every gate would pass, and the page would be missing a route.
 */
export function sections(spec) {
    const rows = operations(spec);
    const order = tagOrder(spec);
    const descriptions = new Map(
        (spec?.tags ?? []).map((tag) => [tag?.name, tag?.description ?? '']),
    );

    const seen = [...order];
    for (const row of rows) {
        if (!seen.includes(row.tag)) {
            seen.push(row.tag);
        }
    }

    return seen
        .map((name) => ({
            name,
            description: descriptions.get(name) ?? '',
            operations: rows
                .filter((row) => row.tag === name)
                .sort((a, b) => {
                    const byPath = a.path.localeCompare(b.path);
                    if (byPath !== 0) {
                        return byPath;
                    }
                    return METHOD_ORDER.indexOf(a.method.toLowerCase())
                        - METHOD_ORDER.indexOf(b.method.toLowerCase());
                }),
        }))
        .filter((section) => section.operations.length > 0);
}

/**
 * The error-code table, sorted.
 *
 * Read from the document's `x-forge-error-codes` map, which
 * scripts/check-openapi.sh holds equal to server/codes.js's ALL_CODES -- so
 * what this renders is every code the server can emit, neither more nor less.
 */
export function errorCodes(spec) {
    return Object.entries(spec?.['x-forge-error-codes'] ?? {})
        .map(([code, meaning]) => ({ code, meaning: String(meaning ?? '') }))
        .sort((a, b) => a.code.localeCompare(b.code));
}

/**
 * A curl line a reader can paste, for one operation.
 *
 * Built rather than written into the spec, because thirty hand-written curl
 * lines is thirty chances for one to still say `/api/forge` after the paths
 * moved -- the same argument install.js makes about its install sentences,
 * and the same failure mode: nothing catches a wrong example but somebody
 * following it.
 *
 * `{braces}` are left in place rather than filled with a fake slug. A reader
 * substituting their own is doing it deliberately; a plausible-looking
 * `scrap-runner` would read as a real game that happened to be there.
 */
export function curlFor({ method, path, auth = 'token' }, { base = '/api/v1' } = {}) {
    const parts = ['curl'];
    if (method !== 'GET') {
        parts.push('-X', method);
    }
    /*
     * THE HEADER FOLLOWS `auth`, NOT THE METHOD. The first version of this
     * asked "is it a GET?", which put a Bearer header on POST
     * /api/v1/device/code -- the route you call precisely because you have no
     * token yet. The rendered page is what showed it.
     *
     * `session` gets no header either, and that is not an omission: those
     * routes refuse a token on purpose, so a curl line with one in it would
     * demonstrate the 403 rather than the route. Their descriptions say a
     * browser is needed.
     */
    if (auth === 'token' || auth === 'optional') {
        parts.push('-H', '"Authorization: Bearer $FORGE_TOKEN"');
    }
    if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
        parts.push('-H', '"Content-Type: application/json"');
    }
    parts.push(`"$FORGE_SERVER${base}${path}"`);
    return parts.join(' ');
}
