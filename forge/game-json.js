/*
 * game-json.js -- games/<slug>/game.json, the machine-readable record of a run.
 *
 * Written at the end of EVERY run, including the ones that fail. That is the
 * point of it: a failed run keeps its folder and its log, and this is what says
 * so, rather than leaving a directory nobody can tell apart from a working
 * game.
 *
 * SEVEN KEYS, AND NO MORE. The shape is specified, so this file matches the
 * specification exactly rather than helpfully adding things:
 *
 *     {slug, title, prompt, template, parent, createdAt, status}
 *
 * The temptation is to record the failure reason here too. It stays out:
 * forge-log.md holds the reason, in detail, next to the compiler output and
 * every instruction that was sent. game.json records only THAT a run failed,
 * which is what "marked" asks for. Cost and token counts are Prompt 28's, and
 * adding them early would mean two prompts' worth of schema in one file with
 * nothing to say which fields anyone may rely on.
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const GAME_JSON = 'game.json';

/* In this order, and this is the whole schema. */
export const GAME_JSON_KEYS = [
    'slug', 'title', 'prompt', 'template', 'parent', 'createdAt', 'status',
];

export const STATUS_OK = 'ok';
export const STATUS_FAILED = 'failed';

export class GameJsonError extends Error {}

/**
 * Writes games/<slug>/game.json.
 *
 * @param {{
 *   dir: string, slug: string, title: string, prompt: string,
 *   template: string, parent: string|null, createdAt: Date|string,
 *   status: 'ok'|'failed',
 * }} game
 * @returns {object} the record as written
 */
export function writeGameJson({
    dir, slug, title, prompt, template, parent = null, createdAt, status,
}) {
    if (status !== STATUS_OK && status !== STATUS_FAILED) {
        throw new GameJsonError(
            `status must be "${STATUS_OK}" or "${STATUS_FAILED}", got ${JSON.stringify(status)}`,
        );
    }
    if (!existsSync(dir)) {
        /*
         * Refused rather than created. This is only ever called once a run has
         * a game directory; being asked to write into one that does not exist
         * means a failure happened BEFORE there was a game, and inventing a
         * folder to mark it failed would put a game in `forge list` that
         * nobody asked for and that contains nothing.
         */
        throw new GameJsonError(`no such game directory: ${dir}`);
    }

    const record = {
        slug,
        title,
        prompt,
        template,
        parent: parent ?? null,
        createdAt: createdAt instanceof Date ? createdAt.toISOString() : String(createdAt),
        status,
    };

    /* Trailing newline: this is a file people will `cat`. */
    writeFileSync(join(dir, GAME_JSON), `${JSON.stringify(record, GAME_JSON_KEYS, 2)}\n`);
    return record;
}

/**
 * Reads one game's record.
 *
 * Returns null for a game that has none -- which is not an error. Games forged
 * before Prompt 18 do not have one, and no attempt is made to reconstruct it
 * from forge-log.md: that would be a second source of truth for the same data,
 * and it would start lying the moment the log's wording changed. A game with no
 * record simply has no record, and saying so beats inferring it.
 *
 * @returns {{record: object|null, error: string|null}}
 */
export function readGameJson(dir) {
    const path = join(dir, GAME_JSON);
    if (!existsSync(path)) {
        return { record: null, error: null };
    }
    try {
        const parsed = JSON.parse(readFileSync(path, 'utf8'));
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return { record: null, error: 'not a JSON object' };
        }
        return { record: parsed, error: null };
    } catch (cause) {
        /*
         * Reported, not thrown. One corrupt file must not take down `forge
         * list` for every other game -- the listing is how you find out
         * something is wrong, so it has to survive something being wrong.
         */
        return { record: null, error: `unreadable: ${cause.message}` };
    }
}

/**
 * Every directory under games/, with its record if it has one.
 *
 * Sorted newest first by createdAt, with recordless games last -- they have no
 * date to sort by, and they are the least interesting rows.
 *
 * @returns {Array<{slug: string, dir: string, record: object|null, error: string|null}>}
 */
export function listGames(repoRoot) {
    const gamesDir = join(repoRoot, 'games');
    if (!existsSync(gamesDir)) {
        /* Not an error: a checkout that has never forged anything. */
        return [];
    }

    const games = readdirSync(gamesDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
        .map((entry) => {
            const dir = join(gamesDir, entry.name);
            return { slug: entry.name, dir, ...readGameJson(dir) };
        });

    return games.sort((a, b) => {
        const at = a.record?.createdAt ?? '';
        const bt = b.record?.createdAt ?? '';
        if (at === bt) {
            return a.slug.localeCompare(b.slug);
        }
        /* Missing dates sort last whichever side they are on. */
        if (at === '') return 1;
        if (bt === '') return -1;
        return bt.localeCompare(at);
    });
}
