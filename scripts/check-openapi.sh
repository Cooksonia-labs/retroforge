#!/usr/bin/env bash
#
# check-openapi.sh -- does docs/openapi.yaml describe the API this server has?
#
# THE REASON THIS IS A SCRIPT AND NOT A TEST. The obvious place for this
# check is test/server/, and that is where the other half of it lives --
# test/server/v1.test.js walks the mounted Express router stack and compares
# it to V1_ROUTES. But every route test in this repo carries
# `{skip: !expressAvailable}`, because CI runs smoke.sh with no `npm install`
# and express is simply not there. A gate that proves the docs match the
# routes, and skips on every push, is a gate nobody is running.
#
# So the check is split. This half reads V1_ROUTES and docs/openapi.yaml --
# both plain data, neither needing a dependency -- and runs in smoke.sh's
# stage 4, beside check-config-constants.sh and check-doc-references.sh,
# where "stages 1-4 never skip". That half proves the DECLARATION matches
# the server. This one proves the DOCUMENT matches the declaration. Neither
# is worth much alone.
#
# It prints its counts and dies on a zero, which is this repo's rule for
# anything that enumerates: "a zero means the patterns stopped matching, so
# this run proves nothing" (check-doc-references.sh).
#
#     ./scripts/check-openapi.sh

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

node --input-type=module <<'NODE'
import { readFileSync } from 'node:fs';

import { V1_ROUTES, V1_BASE } from './server/v1.js';
import { ALL_CODES } from './server/codes.js';
import { parseYaml } from './server/yaml.js';

const SPEC = 'docs/openapi.yaml';
const problems = [];
const fail = (line) => problems.push(line);

/*
 * The router spells a parameter `:slug` and `*splat`; OpenAPI spells it
 * `{slug}`. Neither has a say over the other, so the mapping lives here --
 * once, in the one place that reads both.
 */
function toSpecPath(routerPath) {
    return routerPath
        .slice(V1_BASE.length)
        .replace(/\*splat/g, '{path}')
        .replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}

let doc;
try {
    doc = parseYaml(readFileSync(SPEC, 'utf8'));
} catch (cause) {
    console.error(`check-openapi.sh: ${SPEC} does not parse -- ${cause.message}`);
    process.exit(1);
}

/* --------------------------------------------------- paths, both directions */

const declared = new Set();
for (const route of V1_ROUTES) {
    declared.add(`${route.method} ${toSpecPath(route.path)}`);
}

const documented = new Set();
const scopeInSpec = new Map();
const authInSpec = new Map();
/*
 * A path item holds OPERATIONS and a few fixed fields beside them, and only
 * the operations are routes. `parameters` is the one that turns up in
 * practice: a path with a `{provider}` segment describes it ONCE for all three
 * verbs rather than three times, which is what OpenAPI's path-level
 * `parameters` is for.
 *
 * An allowlist of METHODS rather than a denylist of field names, because the
 * question being asked is "which of these is a route" and that set is closed
 * and known. A denylist would have to grow every time OpenAPI gains a field,
 * and the failure would be this gate reporting a documentation key as a route
 * reachable nowhere -- which is what it did when `parameters` first appeared.
 */
const HTTP_METHODS = new Set([
    'get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace',
]);
for (const [path, operations] of Object.entries(doc.paths ?? {})) {
    for (const [method, operation] of Object.entries(operations ?? {})) {
        if (!HTTP_METHODS.has(method.toLowerCase())) {
            continue;
        }
        const key = `${method.toUpperCase()} ${path}`;
        documented.add(key);
        if (operation && operation['x-forge-scope']) {
            scopeInSpec.set(key, operation['x-forge-scope']);
        }
        if (operation && operation['x-forge-auth']) {
            authInSpec.set(key, operation['x-forge-auth']);
        }
    }
}

for (const key of [...declared].sort()) {
    if (!documented.has(key)) {
        fail(`  reachable at ${V1_BASE} and NOT in ${SPEC}: ${key}`);
    }
}
for (const key of [...documented].sort()) {
    if (!declared.has(key)) {
        fail(`  in ${SPEC} and reachable NOWHERE: ${key}`);
    }
}

/* ------------------------------------------------------- scopes, then auth */

const AUTH_KINDS = ['none', 'optional', 'token', 'session'];

for (const route of V1_ROUTES) {
    const key = `${route.method} ${toSpecPath(route.path)}`;

    const written = scopeInSpec.get(key) ?? null;
    if (written !== route.scope) {
        fail(`  ${key} needs scope ${JSON.stringify(route.scope)}, `
            + `${SPEC} says ${JSON.stringify(written)}`);
    }

    /*
     * The auth kind is checked because /docs BUILDS ITS CURL EXAMPLES FROM
     * IT. Before it existed the page guessed from the method, and told a
     * reader to send a Bearer token to POST /device/code -- the one route
     * whose purpose is getting a token when you have none. An example
     * nobody can follow is worse than no example, and only a person trying
     * it would ever have noticed.
     */
    if (!AUTH_KINDS.includes(route.auth)) {
        fail(`  ${key} has auth ${JSON.stringify(route.auth)}, `
            + `which is not one of ${AUTH_KINDS.join(', ')}`);
    }
    const writtenAuth = authInSpec.get(key) ?? null;
    if (writtenAuth !== route.auth) {
        fail(`  ${key} is auth ${JSON.stringify(route.auth)}, `
            + `${SPEC} says ${JSON.stringify(writtenAuth)}`);
    }
}

/* ------------------------------------------------------------------- codes */

const codesInSpec = Object.keys(doc['x-forge-error-codes'] ?? {});
for (const code of ALL_CODES) {
    if (!codesInSpec.includes(code)) {
        fail(`  the server can emit ${code} and ${SPEC} does not document it`);
    }
}
for (const code of codesInSpec) {
    if (!ALL_CODES.includes(code)) {
        fail(`  ${SPEC} documents ${code}, which the server never emits`);
    }
}

/* ------------------------------------------------- the counts, and the zero */

const counts = `${declared.size} routes, ${documented.size} documented, `
    + `${codesInSpec.length} codes`;

if (declared.size === 0 || documented.size === 0 || codesInSpec.length === 0) {
    console.error(`check-openapi.sh: ${counts} -- a zero means this run proves nothing`);
    process.exit(1);
}

if (problems.length > 0) {
    console.error(`check-openapi.sh: ${counts}, and ${problems.length} disagreement(s):`);
    for (const line of problems) {
        console.error(line);
    }
    console.error('');
    console.error('  The document and the server have to say the same thing. Fix whichever');
    console.error('  one is wrong -- server/v1.js:V1_ROUTES or docs/openapi.yaml.');
    process.exit(1);
}

console.log(`check-openapi.sh: ${counts} -- all agree`);
NODE
