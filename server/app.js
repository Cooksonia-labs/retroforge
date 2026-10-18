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

import { join } from 'node:path';

import {
    DOWNLOAD_SUFFIX,
    distDir,
    isValidSlug,
    listGameSummaries,
    readGameDetail,
    slugFromDownloadName,
    zipName,
} from './games.js';
import { QueueError } from './queue.js';
import { createStreamHandler } from './stream.js';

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

/* One shape for every API failure, so a client never has to guess whether
 * the body is JSON. */
function fail(res, status, error, extra = {}) {
    res.status(status).json({ error, ...extra });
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

    /* GET /api/games -- straight off the game.json files, newest first. */
    app.get('/api/games', (req, res) => {
        res.json({ games: listGameSummaries({ repoRoot, jobs: queue.activeJobs() }) });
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

        const detail = readGameDetail({ repoRoot, slug, job: queue.job(slug) });
        if (!detail) {
            fail(res, 404, 'no such game');
            return;
        }
        res.json(detail);
    });

    /*
     * GET /downloads/<slug>-sd.zip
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
     */
    app.get('/downloads/:file', (req, res) => {
        const slug = slugFromDownloadName(req.params.file);
        if (!slug) {
            fail(res, 404, `not a package name: expected <game>${DOWNLOAD_SUFFIX}`);
            return;
        }

        const name = zipName(slug);
        res.sendFile(name, { root: distDir(repoRoot), dotfiles: 'deny' }, (cause) => {
            if (!cause || res.headersSent) {
                return;
            }
            /*
             * A game can exist and have no package: a failed run still
             * leaves a .dol behind, and finish.js fails at the description
             * check which is after the build. So this says which it is.
             */
            const detail = readGameDetail({ repoRoot, slug, job: queue.job(slug) });
            fail(res, 404, detail
                ? `"${slug}" has no SD package -- its status is "${detail.status}"`
                : 'no such game', { slug });
        });
    });

    /* The front end. Prompt 22 replaces what is in there. */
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
