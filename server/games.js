/*
 * games.js -- games/ as the database, read side.
 *
 * Prompt 21 says "the games/ folder IS the database -- no DB", so there is no
 * index, no cache and no second copy of anything: every request reads the
 * directory. That is the whole design, and it is what makes a game forged
 * from the terminal appear on the website without anyone telling the website.
 *
 * Two jobs live here rather than in app.js, because both are logic worth
 * testing without an HTTP server in the way:
 *
 *   1. WHAT STATUS IS THIS FOLDER IN. forge records `ok` or `failed`, and
 *      forge/list.js adds `unreadable` and `no record` for the two ways a
 *      record can be missing. A server has to say more than that, because it
 *      is the thing that was killed: a folder can be mid-build right now, or
 *      can be the wreckage of a run that was killed before it recorded
 *      anything. Those are different facts and the UI needs both.
 *
 *   2. IS THIS SLUG SAFE. The slug arrives in a URL. Everything that turns it
 *      into a path goes through isValidSlug() first, and the download handler
 *      rebuilds the filename from the validated slug rather than using any of
 *      the bytes the client sent.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { STATUS_FAILED, STATUS_OK, listGames, readGameJson } from '../forge/game-json.js';
import { ancestry, childCounts, parentMap, parentPairs } from '../forge/lineage.js';
import { parseCatalog, templateByName } from '../forge/catalog.js';
import { SLUG_MAX } from '../forge/slug.js';

export const FORGE_LOG = 'forge-log.md';
export const DESCRIPTION = 'description.md';
export const META_XML = 'meta.xml';
export const DOWNLOAD_SUFFIX = '-sd.zip';

/* The two forge records, re-exported so a caller never needs both modules. */
export { STATUS_OK, STATUS_FAILED };

/** A run this server is about to start, or is running now. */
export const STATUS_QUEUED = 'queued';
export const STATUS_BUILDING = 'building';
/*
 * A folder with no record and a log that never reached its end marker. In
 * practice: forge was killed. Kept distinct from `no-record` because one is a
 * run that died and the other is a game that predates the record format --
 * and telling somebody their game is broken when it is merely old is exactly
 * the kind of guess this repo keeps refusing to make.
 */
export const STATUS_INTERRUPTED = 'interrupted';
/** Finished before Prompt 18 invented game.json. `pong-but-the-paddles-are-sharks`. */
export const STATUS_NO_RECORD = 'no-record';
export const STATUS_UNREADABLE = 'unreadable';

/*
 * Exactly what forge/slug.js can emit, and nothing else.
 *
 * slugify() lowercases, splits on [^a-z0-9]+, drops the empty pieces and
 * joins with "-", so a real slug can never have a leading, trailing or
 * doubled hyphen. Matching that shape rather than the looser [a-z0-9-]{1,40}
 * costs nothing and means the pattern rejects strings forge would never have
 * produced. It cannot express "." or ".." or "/" at all, which is what makes
 * it usable as a path guard.
 */
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** @returns {boolean} whether this string is safe to turn into a path. */
export function isValidSlug(slug) {
    return typeof slug === 'string'
        && slug.length > 0
        && slug.length <= SLUG_MAX
        && SLUG_PATTERN.test(slug);
}

/**
 * The slug inside a download filename, or null if it is not one of ours.
 *
 * Returns the slug rather than a boolean so the caller is pushed into
 * rebuilding the filename from it -- `${slug}${DOWNLOAD_SUFFIX}` -- instead of
 * passing the client's own bytes to the filesystem.
 */
export function slugFromDownloadName(name) {
    if (typeof name !== 'string' || !name.endsWith(DOWNLOAD_SUFFIX)) {
        return null;
    }
    const slug = name.slice(0, -DOWNLOAD_SUFFIX.length);
    return isValidSlug(slug) ? slug : null;
}

export function gameDir(repoRoot, slug) {
    return join(repoRoot, 'games', slug);
}

/** `dist/<slug>-sd.zip`, which scripts/package-sd.sh writes and nothing else. */
export function zipName(slug) {
    return `${slug}${DOWNLOAD_SUFFIX}`;
}

export function distDir(repoRoot) {
    return join(repoRoot, 'dist');
}

export const PREVIEW_DIR = 'preview';

/*
 * A screenshot filename, rebuilt rather than passed through.
 *
 * scripts/preview.sh writes frame-1.png, frame-2.png, frame-3.png. The
 * pattern is a little wider than that so a hand-placed hero shot works too,
 * but it is still a whitelist: the name goes nowhere near the filesystem
 * until it has been matched and reassembled, which is the same discipline
 * /downloads uses and for the same reason.
 */
const PREVIEW_PATTERN = /^([a-z0-9][a-z0-9-]{0,39})\.png$/;

export function previewFileName(name) {
    const match = typeof name === 'string' ? PREVIEW_PATTERN.exec(name) : null;
    return match ? `${match[1]}.png` : null;
}

export function previewDir(repoRoot, slug) {
    return join(gameDir(repoRoot, slug), PREVIEW_DIR);
}

/**
 * The screenshots a game actually has, as URLs.
 *
 * Empty for every game today: scripts/preview.sh cannot capture anything
 * because Dolphin never starts the emulated machine here, so the three
 * preview/ directories on disk are all empty. The front end falls back to a
 * drawn placeholder. This exists so that the day a frame IS captured, it
 * appears with no further work.
 */
export function listScreenshots(repoRoot, slug) {
    const dir = previewDir(repoRoot, slug);
    if (!existsSync(dir)) {
        return [];
    }
    try {
        return readdirSync(dir)
            .filter((name) => previewFileName(name) !== null)
            .sort()
            .map((name) => `/api/games/${slug}/${PREVIEW_DIR}/${name}`);
    } catch {
        return [];
    }
}

export function logPath(repoRoot, slug) {
    return join(gameDir(repoRoot, slug), FORGE_LOG);
}

/*
 * forge/log.js writes "## Result: FORGED" or "## Result: FAILED" as the last
 * thing a run does (log.js:237-252). Its PRESENCE is all this needs -- the
 * question is only "did the run reach its end", not "what did it say", so
 * there is no need to care that `forge review` appends another section after
 * it. Anything reading the verdict itself would have to take the LAST match.
 */
const RESULT_MARKER = /^## Result: (?:FORGED|FAILED)$/m;

function logReachedTheEnd(dir) {
    const path = join(dir, FORGE_LOG);
    if (!existsSync(path)) {
        return false;
    }
    try {
        return RESULT_MARKER.test(readFileSync(path, 'utf8'));
    } catch {
        /* An unreadable log says nothing about whether the run finished. */
        return false;
    }
}

/**
 * What state this folder is in, given its record and any live job for it.
 *
 * @param {{dir: string, record: object|null, error: string|null, job: object|null}} input
 */
export function deriveStatus({ dir, record, error, job }) {
    /*
     * A live job wins over the folder, because while a run is in flight the
     * folder is mid-write by definition. Only the two LIVE states override;
     * once the child has exited, the record it left is the authority and a
     * finished job has nothing to add.
     */
    if (job?.state === 'running') {
        return STATUS_BUILDING;
    }
    if (job?.state === 'queued') {
        return STATUS_QUEUED;
    }

    if (error) {
        return STATUS_UNREADABLE;
    }
    if (record) {
        /*
         * Only the two forge can write. A hand-edited `status: "shipped"`
         * parses perfectly well, and passing an unknown token through to a
         * client that switches on it would be worse than admitting the record
         * cannot be interpreted.
         */
        return record.status === STATUS_OK || record.status === STATUS_FAILED
            ? record.status
            : STATUS_UNREADABLE;
    }

    return logReachedTheEnd(dir) ? STATUS_NO_RECORD : STATUS_INTERRUPTED;
}

/*
 * The seven record fields plus two the server derives. Nothing more: the
 * description, the prose from meta.xml and the controls belong on the detail
 * endpoint, which is what a game page calls, and putting them in the listing
 * would mean reading three extra files per game to render a row that does not
 * show them.
 *
 * `slug` comes from the DIRECTORY NAME, not from the record. The directory is
 * what every path is built from, so if the two ever disagreed the directory
 * is the one that is true.
 */
export function gameSummary({ repoRoot, slug, dir, record, error, job = null }) {
    const hasZip = existsSync(join(distDir(repoRoot), zipName(slug)));
    return {
        slug,
        title: record?.title ?? null,
        prompt: record?.prompt ?? null,
        template: record?.template ?? null,
        parent: record?.parent ?? null,
        createdAt: record?.createdAt ?? null,
        status: deriveStatus({ dir, record, error, job }),
        /*
         * Only when the archive is really there. A FAILED game still has a
         * .dol and a dist/<slug>/boot.dol -- forge/finish.js fails at the
         * description check, which is after the build -- so "has a binary" is
         * not a test of anything. The zip is the last step and the only
         * honest signal.
         */
        download: hasZip ? `/downloads/${zipName(slug)}` : null,
    };
}

/* A job that has been accepted but has not scaffolded a directory yet. There
 * is no folder to read, so every record field is genuinely unknown. */
function pendingSummary(job) {
    return {
        slug: job.slug,
        title: null,
        prompt: job.prompt,
        template: job.template ?? null,
        /* A queued REMIX knows its parent before it has a directory. Reading
         * it from the job rather than hard-coding null is what stops an
         * in-flight remix being listed as a fresh forge. */
        parent: job.parent ?? null,
        createdAt: job.enqueuedAt ?? null,
        status: job.state === 'running' ? STATUS_BUILDING : STATUS_QUEUED,
        download: null,
    };
}

/**
 * Every game, newest first -- the listing behind GET /api/games.
 *
 * `jobs` are this server's live (queued or running) jobs. Those whose
 * directory does not exist yet are prepended: a run accepted ten seconds ago
 * is the newest thing there is, and a gallery that did not show it would look
 * broken to the person who just pressed the button.
 *
 * @param {{repoRoot: string, jobs?: Array<object>}} input
 */
export function listGameSummaries({ repoRoot, jobs = [] }) {
    const jobBySlug = new Map(jobs.map((job) => [job.slug, job]));

    /* listGames already sorts newest-first and puts recordless games last,
     * and it survives a corrupt record rather than throwing -- which matters
     * here, because the listing is how somebody finds out one is corrupt. */
    const onDisk = listGames(repoRoot).map((game) => gameSummary({
        repoRoot,
        slug: game.slug,
        dir: game.dir,
        record: game.record,
        error: game.error,
        job: jobBySlug.get(game.slug) ?? null,
    }));

    const scaffolded = new Set(onDisk.map((game) => game.slug));
    const pending = jobs
        .filter((job) => !scaffolded.has(job.slug))
        .map(pendingSummary);

    return withRemixCounts([...pending, ...onDisk]);
}

/*
 * How many games name each game as their parent.
 *
 * ONE RULE, SERVED FROM ONE PASS. There used to be two: this one, which
 * counted in-flight jobs, and a remixCountFor() that re-read every record and
 * did not -- so GET /api/games and GET /api/games/:slug reported different
 * numbers for the same game for as long as a remix was building. Whichever a
 * person happened to be looking at was the one that looked broken.
 *
 * DERIVED, even though Prompt 23 also stores it. The stored copy on the record
 * is what makes game.json self-describing to anyone who cats it, and every run
 * plus `forge recount` keeps it true -- but a cache that disagrees with the
 * thing it caches must not be the one on screen. Deriving costs nothing here:
 * these rows have already been read, and the detail endpoint needs the same
 * listing for its lineage walk anyway. test/server/games.test.js pins that the
 * two agree after a remix, so a stored number rotting is a red suite rather
 * than a wrong gallery.
 *
 * Two things it genuinely cannot see, both acceptable: a child whose own
 * record is unreadable reports `parent: null` and goes uncounted, and a
 * `parent` may name a directory that no longer exists, which simply counts
 * toward nothing.
 */
function withRemixCounts(games) {
    const counts = childCounts(games);
    return games.map((game) => ({ ...game, remixCount: counts.get(game.slug) ?? 0 }));
}

/*
 * The chain above one game, nearest first, as rows a page can render.
 *
 * `known` is the whole reason this is not just a list of slugs. `parent` has
 * no referential integrity -- the directory it names can be deleted -- and a
 * client that linked to a missing one would offer a click that 404s. So the
 * walk reports what the records say and this marks which of it still exists;
 * the page links the known hops and shows the rest as plain text.
 *
 * `title` is null for a recordless or deleted game. The client falls back to
 * the slug, the same way it does everywhere else.
 */
function lineageOf(slug, onDisk, extraPointers = []) {
    const pointers = parentMap(onDisk);
    for (const { slug: from, parent } of extraPointers) {
        if (!pointers.has(from)) {
            pointers.set(from, parent);
        }
    }
    const titles = new Map(onDisk.map((game) => [game.slug, game.record?.title ?? null]));

    return ancestry(slug, pointers).map((ancestor) => ({
        slug: ancestor,
        title: titles.get(ancestor) ?? null,
        known: titles.has(ancestor),
    }));
}

/** The five predefined XML entities, which is all meta.xml can contain. */
function decodeXml(text) {
    return text
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        /* Ampersand last, or "&amp;lt;" would decode twice into "<". */
        .replace(/&amp;/g, '&');
}

/*
 * The "Controls" row for a template, out of templates/README.md.
 *
 * Guarded at every step rather than called optimistically: `template` is null
 * for a game with no record, parseCatalog THROWS on a malformed table and
 * templateByName THROWS on a name it does not know -- and a game page is not
 * worth a 500. Unknown controls are null, which the page prints as a sentence
 * rather than an empty row.
 *
 * stripMarkup has already removed the bold, so the value is plain text.
 */
function controlsFor(repoRoot, template) {
    if (!template) {
        return null;
    }
    try {
        const catalog = parseCatalog(readFileSync(join(repoRoot, 'templates', 'README.md'), 'utf8'));
        const row = templateByName(catalog, template).rows
            .find((entry) => entry.label === 'Controls');
        return row?.value ?? null;
    } catch {
        return null;
    }
}

function readIfPresent(path) {
    if (!existsSync(path)) {
        return null;
    }
    try {
        return readFileSync(path, 'utf8');
    } catch {
        return null;
    }
}

/*
 * meta.xml carries the only prose a FAILED game has, and the only prose any
 * game had before description.md existed. Matched with a regex rather than
 * parsed, because this reads one known file that forge itself generated from
 * a fixed template -- bringing in an XML parser to read two elements out of
 * it would be the heavier, not the safer, choice.
 */
function metaDescriptions(dir) {
    const xml = readIfPresent(join(dir, META_XML));
    if (xml === null) {
        return { shortDescription: null, longDescription: null };
    }
    const pick = (tag) => {
        const match = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
        return match ? decodeXml(match[1]).trim() : null;
    };
    return {
        shortDescription: pick('short_description'),
        longDescription: pick('long_description'),
    };
}

/**
 * One game in full -- GET /api/games/:slug.
 *
 * Returns null when there is no such directory, so the caller can 404 without
 * having to know how a game is stored.
 *
 * @param {{repoRoot: string, slug: string, job?: object|null,
 *          jobs?: Array<object>}} input
 */
export function readGameDetail({ repoRoot, slug, job = null, jobs = [] }) {
    const dir = gameDir(repoRoot, slug);
    const stream = `/api/forge/${slug}/stream`;

    if (!existsSync(dir)) {
        /* A queued job has no directory yet, but it is still a real thing
         * somebody can ask about and stream. Anything read off disk is
         * genuinely unknown rather than empty. */
        if (!job) {
            return null;
        }
        return {
            ...pendingSummary(job),
            remixCount: 0,
            /* A queued remix knows its parent before it has a directory, so
             * its page can show where it came from while it is still
             * building -- which is exactly when somebody is looking at it. */
            lineage: lineageOf(job.slug, listGames(repoRoot), [
                { slug: job.slug, parent: job.parent ?? null },
            ]),
            /* A queued remix inherits its parent's template, but nothing has
             * read the parent yet, so the controls are genuinely unknown. */
            controls: null,
            screenshots: [],
            shortDescription: null,
            longDescription: null,
            description: null,
            hasLog: false,
            stream,
        };
    }

    const { record, error } = readGameJson(dir);
    const description = readIfPresent(join(dir, DESCRIPTION));

    /*
     * ONE listing, two answers. The count and the lineage both need every
     * game's `parent`, so they share a single pass -- this replaces a
     * remixCountFor() that scanned the whole tree for one number and then
     * disagreed with the listing endpoint about it.
     *
     * `jobs` is every live job, not just this game's: what bumps THIS game's
     * count is a queued remix OF it, which is a different job entirely. A
     * record cannot know about one, and that is the only thing the derivation
     * has over the stored copy.
     */
    const onDisk = listGames(repoRoot);
    const scaffolded = new Set(onDisk.map((game) => game.slug));
    const counts = childCounts([
        ...parentPairs(onDisk),
        ...jobs
            .filter((live) => !scaffolded.has(live.slug) && live.parent)
            .map((live) => ({ slug: live.slug, parent: live.parent })),
    ]);

    return {
        ...gameSummary({ repoRoot, slug, dir, record, error, job }),
        ...metaDescriptions(dir),
        remixCount: counts.get(slug) ?? 0,
        lineage: lineageOf(slug, onDisk),
        controls: controlsFor(repoRoot, record?.template ?? null),
        screenshots: listScreenshots(repoRoot, slug),
        description: description === null ? null : description.trim(),
        /* So a client knows whether the stream will have anything in it. */
        hasLog: existsSync(join(dir, FORGE_LOG)),
        stream,
    };
}
