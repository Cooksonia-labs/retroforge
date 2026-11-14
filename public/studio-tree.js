/*
 * studio-tree.js -- a flat list of repository-relative paths, as a tree the
 * panel can render in one pass. No DOM.
 *
 * THE SERVER DECIDES WHAT IS LISTED; THIS DECIDES HOW IT READS. The skipping
 * (`build`, `node_modules`, `.git`), the jail that keeps a path inside the
 * clone, and the caps all belong on the server, where they are enforcement.
 * Duplicating any of them here would be a second rule that drifts -- and a
 * front-end copy of a security check is not a security check, since the
 * answer has already been sent.
 *
 * FLAT IN, FLAT OUT, WITH A DEPTH. A nested structure would need recursion to
 * render and recursion to test; a flat list of rows carrying `depth` renders
 * with one loop and asserts with one deepEqual. The directories a path
 * implies are synthesised, because a listing that names `source/main.c` and
 * not `source/` would otherwise render a file at depth 1 with nothing above
 * it.
 */

/* Directories before files at each level, then by name. Case-insensitive, so
 * `README.md` does not sort above `source/` on one machine and below it on
 * another -- localeCompare's default is locale-dependent, and a file tree
 * that reorders itself between browsers reads as a bug. */
function compareEntries(a, b) {
    if (a.dir !== b.dir) {
        return a.dir ? -1 : 1;
    }
    const left = a.name.toLowerCase();
    const right = b.name.toLowerCase();
    if (left === right) {
        return 0;
    }
    return left < right ? -1 : 1;
}

/**
 * @param {Array<{path: string, dir?: boolean, bytes?: number}>} entries
 *        repository-relative paths, in any order, with POSIX separators.
 * @param {{truncated?: boolean}} meta whether the server capped the listing.
 * @returns {{rows: object[], total: number, truncated: boolean, empty: boolean}}
 */
export function treeView(entries, { truncated = false } = {}) {
    const list = Array.isArray(entries) ? entries : [];

    /* Keyed by full path so a directory named explicitly by the server and one
     * implied by a file beneath it collapse into a single node. */
    const nodes = new Map();

    const ensure = (path, dir) => {
        const existing = nodes.get(path);
        if (existing) {
            /* An explicit directory entry wins over an implied one; a file
             * never downgrades a directory. */
            existing.dir = existing.dir || dir;
            return existing;
        }
        const parts = path.split('/');
        const node = {
            path,
            name: parts[parts.length - 1],
            depth: parts.length - 1,
            dir,
            bytes: null,
            children: [],
        };
        nodes.set(path, node);
        return node;
    };

    for (const entry of list) {
        const raw = String(entry?.path ?? '');
        const clean = raw.replace(/^\/+|\/+$/g, '');
        if (clean === '') {
            continue;
        }
        /*
         * A TRAILING SLASH IS A DIRECTORY, even without `dir: true`. It is the
         * conventional marker and the only signal `dir/` carries, so stripping
         * it before deciding -- which is what this did first -- silently
         * demotes a directory to a file and sorts it in among them.
         */
        const isDir = entry?.dir === true || /\/+$/.test(raw);
        const parts = clean.split('/');

        /* Every ancestor exists, whether or not the server mentioned it. */
        for (let i = 1; i < parts.length; i += 1) {
            ensure(parts.slice(0, i).join('/'), true);
        }

        const node = ensure(clean, isDir);
        if (typeof entry?.bytes === 'number') {
            node.bytes = entry.bytes;
        }
    }

    /* Link each node to its parent, so one sort per level gives the whole
     * ordering rather than sorting the flat list and hoping. */
    const roots = [];
    for (const node of nodes.values()) {
        const cut = node.path.lastIndexOf('/');
        const parent = cut === -1 ? null : nodes.get(node.path.slice(0, cut));
        if (parent) {
            parent.children.push(node);
        } else {
            roots.push(node);
        }
    }

    const rows = [];
    const walk = (siblings) => {
        for (const node of siblings.sort(compareEntries)) {
            rows.push({
                path: node.path,
                name: node.name,
                depth: node.depth,
                dir: node.dir,
                bytes: node.bytes,
            });
            walk(node.children);
        }
    };
    walk(roots);

    return {
        rows,
        total: rows.length,
        /*
         * Passed through from the server and shown, never swallowed. A capped
         * tree that does not say it was capped reads as a complete repository
         * with files missing -- which is worse than no tree, because it
         * invites a conclusion about what the project does not contain.
         */
        truncated,
        empty: rows.length === 0,
    };
}
