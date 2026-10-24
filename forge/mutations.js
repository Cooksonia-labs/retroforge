/*
 * mutations.js -- the twist list the "Surprise me" button draws from.
 *
 * NOT scripts/mutate.py's input. That tool also reads a file people call
 * mutations.json, holding {label, file, find, replace} code breakages for
 * mutation testing. This one holds game twists. The two are unrelated and the
 * shapes do not overlap, which is the only reason feeding one to the other
 * fails loudly rather than quietly.
 *
 * WHY THIS FILE EXISTS AT ALL, rather than an array literal in surprise.js:
 * every entry is a sentence a person wrote and will want to change, and the
 * prompt names `forge/mutations.json` as the place to change it. A data file
 * read at runtime is also the only version that can be WRONG at runtime -- a
 * typo, a missing field, a duplicated id -- so it gets a validating loader
 * instead of a JSON.parse at the call site. Same reason forge/catalog.js
 * throws rather than degrades: "Parsing a document that people edit by hand is
 * a standing liability."
 *
 * An invalid entry here would otherwise become `undefined` in a remix prompt,
 * which forges a game named after nothing and costs real money to discover.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export class MutationsError extends Error {}

export const MUTATIONS_JSON = join('forge', 'mutations.json');

/* Same shape as a slug: lowercase words joined by single hyphens. The id is
 * what a test, a log line and the API name a twist by, so it has to survive a
 * URL and a filename without escaping. */
const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const FIELDS = ['id', 'label', 'instruction'];

function requireString(entry, field, where) {
    const value = entry[field];
    if (typeof value !== 'string' || value.trim() === '') {
        throw new MutationsError(
            `${where}: ${field} must be a non-empty string, got ${JSON.stringify(value)}`,
        );
    }
    return value;
}

/*
 * Text in, validated list out. Pure, so the tests can hand it a broken
 * document without writing one to disk.
 */
export function parseMutations(text, source = MUTATIONS_JSON) {
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch (cause) {
        throw new MutationsError(`${source} is not valid JSON: ${cause.message}`);
    }

    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new MutationsError(`${source} must be a JSON object`);
    }
    if (parsed.version !== 1) {
        throw new MutationsError(
            `${source}: version must be 1, got ${JSON.stringify(parsed.version)}`,
        );
    }
    if (!Array.isArray(parsed.mutations) || parsed.mutations.length === 0) {
        throw new MutationsError(`${source}: mutations must be a non-empty array`);
    }

    const seen = new Set();
    const mutations = parsed.mutations.map((entry, index) => {
        const where = `${source}: mutations[${index}]`;
        if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
            throw new MutationsError(`${where} must be an object`);
        }

        const record = {};
        for (const field of FIELDS) {
            record[field] = requireString(entry, field, where);
        }

        if (!ID_PATTERN.test(record.id)) {
            throw new MutationsError(
                `${where}: id must be lowercase words joined by hyphens, got "${record.id}"`,
            );
        }
        /* A duplicate id is the one error that cannot be seen by reading a
         * single entry, and the one that makes a test addressing a twist by id
         * silently test the wrong one. */
        if (seen.has(record.id)) {
            throw new MutationsError(`${where}: duplicate id "${record.id}"`);
        }
        seen.add(record.id);

        return record;
    });

    return mutations;
}

/*
 * The list as it stands in a checkout. `readFile` is injectable for the same
 * reason everything else in forge/ is: a test should not have to own a
 * filesystem to exercise a refusal.
 */
export function loadMutations({ repoRoot, readFile } = {}) {
    const path = join(repoRoot, MUTATIONS_JSON);
    const read = readFile ?? ((target) => {
        if (!existsSync(target)) {
            throw new MutationsError(`no such file: ${target}`);
        }
        return readFileSync(target, 'utf8');
    });
    return parseMutations(read(path), MUTATIONS_JSON);
}
