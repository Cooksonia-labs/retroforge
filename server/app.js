/*
 * app.js -- the HTTP surface, and nothing else.
 *
 * createApp() returns an app it has NOT called listen() on, so tests drive
 * it on an ephemeral port and server/index.js owns the one real socket. The
 * queue is injected for the same reason: every route here is a thin mapping
 * from a request onto server/games.js or server/queue.js, and both of those
 * are tested without an HTTP server in the way.
 *
 * EXPRESS IS IMPORTED LAZILY, and that is not a style choice. CI runs
 * `make test` with no install step -- there is no `npm ci` in
 * .github/workflows/ci.yml -- so a static `import express from 'express'`
 * would fail at module load and take the entire JavaScript suite red on a
 * machine that has never needed the package. forge/agent-sdk.js does the
 * same thing with the Agent SDK and says so in as many words: "Lazy because
 * CI runs `make test` with no install step". The tests for the modules that
 * hold the logic import none of this, and the route tests skip when express
 * is absent.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
    DISC_SUFFIX,
    DOWNLOAD_SUFFIX,
    distDir,
    downloadTarget,
    gameDir,
    isValidSlug,
    listGameSummaries,
    logPath,
    previewDir,
    previewFileName,
    readGameDetail,
} from './games.js';
import { listGames, readGameJson } from '../forge/game-json.js';
import { loadMutations } from '../forge/mutations.js';
import { noSurpriseReason, pickSurprise } from '../forge/surprise.js';
import { QueueError } from './queue.js';
import { createStreamHandler } from './stream.js';
import { createTail } from './tail.js';
import { injectUnfurl } from './unfurl.js';

export class ServerError extends Error {}

/* A prompt is a sentence. Anything near this is not one, and refusing early
 * keeps a megabyte of JSON from being parsed before it is thrown away. */
const MAX_BODY_BYTES = 32 * 1024;

/**
 * Imports express, or explains how to proceed without it.
 *
 * `specifier` is injectable so a test can point at a fake, exactly as
 * loadSdk({specifier}) does in forge/agent-sdk.js.
 */
export async function loadExpress({ specifier = 'express' } = {}) {
    try {
        const module = await import(specifier);
        return module.default ?? module;
    } catch (cause) {
        throw new ServerError(
            `express could not be loaded: ${cause.message}\n`
            + 'Install it with `npm install`. The forge CLI does not need it; '
            + 'only the server does.',
        );
    }
}

/* One shape for every API failure, so a client never guesses at the body. */
function fail(res, status, error, extra = {}) {
    res.status(status).json({ error, ...extra });
}

/* How many trailing log lines a client may ask for. */
const DEFAULT_TAIL_LINES = 40;
const MAX_TAIL_LINES = 500;

/* `?tail=` is a string, an array when repeated, or absent. Clamped rather
 * than rejected: a bad window is not worth a 400 when a default exists, and
 * a caller asking for a million lines gets the ceiling, not the heap. */
function tailSize(raw) {
    const value = Number(Array.isArray(raw) ? raw[0] : raw);
    if (!Number.isFinite(value) || value < 1) {
        return DEFAULT_TAIL_LINES;
    }
    return Math.min(Math.floor(value), MAX_TAIL_LINES);
}

/**
 * @param {{
 *   repoRoot: string, queue: object, expressSpecifier?: string,
 *   streamOptions?: object,
 * }} input
 * @returns {Promise<object>} an Express app, not listening
 */
export async function createApp({
    repoRoot,
    queue,
    expressSpecifier = 'express',
    /* Poll and heartbeat intervals, so a test does not have to wait out the
     * real ones. See server/stream.js for the defaults. */
    streamOptions = {},
}) {
    const express = await loadExpress({ specifier: expressSpecifier });
    const app = express();

    app.disable('x-powered-by');
    app.use(express.json({ limit: MAX_BODY_BYTES }));

    /*
     * POST /api/forge {prompt} -> {slug}
     *
     * Enqueues and returns immediately. A forge takes 5-25 minutes, so there
     * is no version of this that waits for the answer -- the slug is the
     * handle, and /api/forge/:slug/stream is where the answer arrives.
     */
    app.post('/api/forge', (req, res) => {
        const { prompt, template = null } = req.body ?? {};
        try {
            const { slug, position } = queue.enqueue({ prompt, template });
            res.status(201).json({
                slug,
                position,
                stream: `/api/forge/${slug}/stream`,
                game: `/api/games/${slug}`,
            });
        } catch (cause) {
            if (cause instanceof QueueError) {
                /* The queue knows whether this is the caller's fault, a
                 * collision or back-pressure; app.js does not re-derive it. */
                fail(res, cause.status, cause.message, cause.slug ? { slug: cause.slug } : {});
                return;
            }
            throw cause;
        }
    });

    /* GET /api/forge/:slug/stream -- forge-log.md, live. */
    app.get('/api/forge/:slug/stream', createStreamHandler({ repoRoot, queue, ...streamOptions }));

    /*
     * POST /api/games/:slug/remix {prompt}
     *
     * The parent is checked HERE rather than left to forge. prepareFromParent
     * refuses four ways, but it refuses inside the child twenty minutes
     * later, where the refusal becomes a run that left no record -- reported
     * as `interrupted`, which is a bad answer to "that game cannot be
     * remixed". The checks below are the same four, run before anything is
     * spawned, and they carry forge's own sentences so the two cannot drift
     * into saying different things.
     *
     * Note what is NOT required: success. A failed parent is remixable, and
     * one really was -- give-the-smoke-test-two-extra-lanes descends from the
     * deliberate-failure game. All that is needed is a readable record naming
     * a template.
     */
    app.post('/api/games/:slug/remix', (req, res) => {
        const parent = req.params.slug;
        const { prompt } = req.body ?? {};

        if (!isValidSlug(parent)) {
            fail(res, 404, 'no such game');
            return;
        }
        const dir = gameDir(repoRoot, parent);
        if (!existsSync(dir)) {
            fail(res, 404, 'no such game');
            return;
        }

        const { record, error } = readGameJson(dir);
        if (error) {
            fail(res, 409, `"${parent}" has a game.json that is ${error}`, { slug: parent });
            return;
        }
        if (!record) {
            fail(res, 409,
                `"${parent}" was forged before games kept a record, so forge cannot tell `
                + 'which template it came from. Forge it again from its own description '
                + 'and remix the new one.',
                { slug: parent });
            return;
        }
        if (!record.template) {
            fail(res, 409, `"${parent}" does not say which template it came from`,
                { slug: parent });
            return;
        }

        try {
            const { slug, position } = queue.enqueue({ prompt, parent });
            res.status(201).json({
                slug,
                parent,
                position,
                stream: `/api/forge/${slug}/stream`,
                game: `/api/games/${slug}`,
            });
        } catch (cause) {
            if (cause instanceof QueueError) {
                fail(res, cause.status, cause.message, cause.slug ? { slug: cause.slug } : {});
                return;
            }
            throw cause;
        }
    });

    /*
     * GET /api/mutations -- the twist list, so a page can name what it rolled.
     *
     * Served rather than duplicated into public/: the list is read by the
     * picker too, and two copies of twenty sentences is one copy that goes
     * stale. A malformed file is a 500 on purpose -- it is a broken checkout,
     * not a bad request, and MutationsError says which entry.
     */
    app.get('/api/mutations', (req, res) => {
        res.json({ mutations: loadMutations({ repoRoot }) });
    });

    /*
     * POST /api/surprise -- a random game, a random twist, straight to a build.
     *
     * Everything here is a REUSE: the picker decides, and the enqueue is the
     * same queue.enqueue({prompt, parent}) the remix route calls. There is no
     * second build path, which is the only reason this is a small handler
     * rather than a copy of the one above.
     *
     * The two no-pick cases are 409s with different sentences, because "there
     * is nothing here that can be remixed" and "every twist has been tried"
     * look identical from the outside -- a button that does nothing -- and
     * need completely different things done about them.
     */
    app.post('/api/surprise', (req, res) => {
        const games = listGames(repoRoot);
        /* Taken = every directory, plus every live job: a pairing whose build
         * is already queued has no directory yet and would 409 at the queue. */
        const existingSlugs = [
            ...games.map((game) => game.slug),
            ...queue.activeJobs().map((job) => job.slug),
        ];

        const picked = pickSurprise({
            games,
            mutations: loadMutations({ repoRoot }),
            existingSlugs,
        });
        if (!picked) {
            fail(res, 409, noSurpriseReason(games));
            return;
        }

        try {
            const { slug, position } = queue.enqueue({
                prompt: picked.prompt,
                parent: picked.game.slug,
            });
            res.status(201).json({
                slug,
                parent: picked.game.slug,
                /* The pairing in words, so the page can say what it rolled
                 * before the log starts scrolling. */
                parentTitle: picked.game.record?.title ?? null,
                mutation: picked.mutation,
                prompt: picked.prompt,
                position,
                stream: `/api/forge/${slug}/stream`,
                game: `/api/games/${slug}`,
            });
        } catch (cause) {
            if (cause instanceof QueueError) {
                fail(res, cause.status, cause.message, cause.slug ? { slug: cause.slug } : {});
                return;
            }
            throw cause;
        }
    });

    /*
     * GET /api/games/:slug/preview/:file -- a captured screenshot.
     *
     * 404s for every game today, and that is the truth rather than a bug:
     * Dolphin never starts the emulated machine on this machine, so
     * scripts/preview.sh captures nothing and the preview/ directories are
     * empty. It is here so a frame appears the day one can be taken.
     *
     * Same discipline as /downloads: validate, REBUILD the name, and confine
     * sendFile with a root. No byte the client sent reaches a path join.
     */
    app.get('/api/games/:slug/preview/:file', (req, res) => {
        const { slug } = req.params;
        const name = previewFileName(req.params.file);
        if (!isValidSlug(slug) || !name) {
            fail(res, 404, 'no such screenshot');
            return;
        }
        res.sendFile(name, { root: previewDir(repoRoot, slug), dotfiles: 'deny' }, (cause) => {
            if (cause && !res.headersSent) {
                fail(res, 404, 'no such screenshot', { slug });
            }
        });
    });

    /* GET /api/games -- straight off the game.json files, newest first. */
    app.get('/api/games', (req, res) => {
        res.json({ games: listGameSummaries({ repoRoot, jobs: queue.activeJobs() }) });
    });

    /*
     * GET /api/games/:slug/log?tail=N -- the end of forge-log.md, as JSON.
     *
     * The SSE stream is for a build that is HAPPENING; this is for one that
     * already failed, which should not need an EventSource, a replay from
     * byte zero and an idle timeout. It also keeps index.html's standing
     * promise of a "Read the full log" button.
     *
     * `tail` is a WINDOW, not a read limit: createTail is a forward cursor,
     * so one read returns the file and the last N are sliced off the end.
     * `truncated` and `total` go in the body because a panel silently showing
     * the last 40 of 706 lines is lying by omission.
     */
    app.get('/api/games/:slug/log', (req, res) => {
        const { slug } = req.params;
        if (!isValidSlug(slug)) {
            fail(res, 404, 'no such game');
            return;
        }

        const dir = gameDir(repoRoot, slug);
        if (!existsSync(dir)) {
            fail(res, 404, 'no such game');
            return;
        }

        const wanted = tailSize(req.query.tail);
        const { exists, lines } = createTail({ path: logPath(repoRoot, slug) }).read();

        if (!exists) {
            /*
             * 200 with an empty list, not a 404. The game is real and the
             * answer "this one has no log" is a fact about it, not a missing
             * resource -- and `hasLog` on the detail endpoint already told the
             * client to expect that.
             */
            res.json({ slug, lines: [], total: 0, truncated: false, hasLog: false });
            return;
        }

        const total = lines.length;
        res.json({
            slug,
            lines: lines.slice(-wanted),
            total,
            truncated: total > wanted,
            hasLog: true,
        });
    });

    app.get('/api/games/:slug', (req, res) => {
        const { slug } = req.params;
        /*
         * An unparseable slug is a 404 rather than a 400: there is no such
         * game, which is the same answer as for a well-formed name that was
         * never forged, and saying "bad slug" would confirm the shape of
         * names that do exist.
         */
        if (!isValidSlug(slug)) {
            fail(res, 404, 'no such game');
            return;
        }

        const detail = readGameDetail({
            repoRoot,
            slug,
            job: queue.job(slug),
            /* Every live job, not just this game's: what bumps THIS game's
             * remix count is a queued remix OF it, which is a different job
             * entirely. Passing only queue.job(slug) is how the listing and
             * the detail endpoint came to disagree in the first place. */
            jobs: queue.activeJobs(),
        });
        if (!detail) {
            fail(res, 404, 'no such game');
            return;
        }
        res.json(detail);
    });

    /*
     * GET /downloads/<slug>-sd.zip   (the SD package, the normal way to play)
     * GET /downloads/<slug>-disc.iso (the collector disc, modded consoles only)
     *
     * The route is :file rather than the prompt's literal ":slug-sd.zip",
     * which is not a parameter Express 5 would read the way it looks --
     * path-to-regexp@8 would take the name as `slug` and leave "-sd.zip" as
     * a literal, which happens to work and is far too subtle to rely on.
     *
     * None of the client's bytes reach the filesystem. The name is matched
     * against exactly what slugify can produce, the slug is extracted, and
     * the filename is REBUILT from it -- so "../" cannot survive the round
     * trip even in principle, and sendFile is additionally confined by root.
     * Both artifacts go through the one resolver so that discipline exists
     * once rather than in two copies that can drift apart.
     */
    app.get('/downloads/:file', (req, res) => {
        const target = downloadTarget(req.params.file);
        if (!target) {
            fail(res, 404,
                `not a package name: expected <game>${DOWNLOAD_SUFFIX} or <game>${DISC_SUFFIX}`);
            return;
        }

        const { slug, name, kind } = target;
        res.sendFile(name, { root: distDir(repoRoot), dotfiles: 'deny' }, (cause) => {
            if (!cause || res.headersSent) {
                return;
            }
            /*
             * A game can exist and have no package: a failed run still
             * leaves a .dol behind, and finish.js fails at the description
             * check which is after the build. So this says which it is.
             *
             * A missing disc is the ordinary case rather than a fault -- most
             * games never get pressed -- so the message names the script that
             * would make one instead of implying something broke.
             */
            const detail = readGameDetail({ repoRoot, slug, job: queue.job(slug) });
            if (!detail) {
                fail(res, 404, 'no such game', { slug });
                return;
            }
            fail(res, 404, kind === 'disc image'
                ? `"${slug}" has no disc image -- run: ./scripts/make-disc.sh games/${slug}`
                : `"${slug}" has no ${kind} -- its status is "${detail.status}"`, { slug });
        });
    });

    /*
     * GET /game.html?slug=... -- the same file, with per-game unfurl tags.
     *
     * BEFORE express.static, deliberately: it is the only way a shared game
     * link can preview as that game, since a scraper never runs the fetch
     * that sets the title. See server/unfurl.js for the whole argument.
     *
     * Every refusal path calls next(): a bad slug is the client's problem to
     * report, not a 500. */
    const gamePage = join(repoRoot, 'public', 'game.html');
    app.get('/game.html', (req, res, next) => {
        const slug = typeof req.query.slug === 'string' ? req.query.slug : '';
        if (!slug || !isValidSlug(slug) || !existsSync(gamePage)) {
            /* No slug, a bad one, or no such file: let express.static serve
             * the page unchanged and let the client say "no such game". */
            next();
            return;
        }

        let detail = null;
        try {
            detail = readGameDetail({ repoRoot, slug, job: queue.job(slug) });
        } catch {
            next();
            return;
        }
        if (!detail) {
            next();
            return;
        }

        let html;
        try {
            html = readFileSync(gamePage, 'utf8');
        } catch {
            next();
            return;
        }

        const canonical =
            `${req.protocol}://${req.get('host')}/game.html`
            + `?slug=${encodeURIComponent(slug)}`;

        res.type('html').send(injectUnfurl({ html, detail, canonical }));
    });

    /* The front end. Four pages as of Prompt 24; /about resolves through
     * `extensions` without a route of its own. */
    app.use(express.static(join(repoRoot, 'public'), { extensions: ['html'] }));

    app.use((req, res) => {
        if (req.path.startsWith('/api/') || req.path.startsWith('/downloads/')) {
            fail(res, 404, `no such endpoint: ${req.method} ${req.path}`);
            return;
        }
        res.status(404).type('text/plain').send('not found\n');
    });

    /* Four arguments, or Express treats it as ordinary middleware. */
    app.use((error, req, res, next) => {
        if (res.headersSent) {
            next(error);
            return;
        }
        /* A body that is not JSON, or is over the cap. */
        if (error?.type === 'entity.parse.failed' || error?.type === 'entity.too.large') {
            fail(res, 400, 'the request body must be JSON of the form {"prompt": "..."}');
            return;
        }
        process.stderr.write(`server: unhandled ${error?.stack ?? error}\n`);
        fail(res, 500, 'something went wrong on the server');
    });

    return app;
}
