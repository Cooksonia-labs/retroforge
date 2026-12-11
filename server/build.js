/*
 * build.js -- the HTTP surface for building somebody's own code.
 *
 * Prompt 36's second half: "run from inside a local game/repo folder: uploads
 * the source (or pushes the connected repo's branch), builds on the server's
 * toolbox, streams the log, pulls artifacts back. Local code never needs the
 * Docker setup."
 *
 * Four routes and nothing else. Everything about where a build's files live,
 * what it is called and how it is started is in server/build-jobs.js, which
 * touches no request and no response and therefore needs no express to test
 * -- read its header first; it has the reasoning about the two legs.
 *
 * THE UPLOAD IS `application/gzip`, AND THE MOUNT ORDER IS A DECISION.
 * app.js registers these BEFORE express.json, because a client that sent the
 * right bytes under the wrong content type otherwise met the body parser
 * first and got its sentence -- "the request body must be JSON of the form
 * {"prompt": "..."}" -- which is a confusing thing to be told about an 8 MB
 * upload of somebody's game, and which made this route's own 415 unreachable
 * for the likeliest mistake. Found by a test that asked for 415 and got 400.
 *
 * A BUILD IS NOT A GAME, and the four surfaces here are the whole of what a
 * caller can reach: its state, its log, its artefacts, and one file out of
 * them. All four are owner-scoped with the SAME 404 a nonexistent id gets,
 * because a build log carries somebody's own source code -- auth.js's
 * reasoning for answering /admin with a 404 rather than a 403.
 */

import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { createTail } from './tail.js';
import {
    MANIFEST_CONTENT_TYPE,
    ManifestError,
    inflateManifest,
    parseManifest,
    safePath,
    writeManifest,
} from './manifest.js';
import {
    buildVerdict,
    KEPT_BUILDS,
    createReclaimer,
    defaultSpawnAsk,
    defaultSpawnBuild,
    stageProjectAs,
    defaultSpawnRepoBuild,
    isBuildId,
    isFullName,
    listArtifacts,
    logFor,
    newBuildId,
    outputDir,
    readCappedBody,
    sourceDir,
} from './build-jobs.js';
import { TARGETS } from '../forge/game-json.js';
import { API_CODES } from './codes.js';
import { apiBase, linkFor } from './v1.js';

/* The same SSE knobs the forge stream uses, named here rather than imported
 * because stream.js does not export them individually. */
const POLL_MS = 250;
const HEARTBEAT_MS = 15_000;
const MAX_CLIENTS = 50;

/** How many finished builds' output is kept before the oldest goes. */
export { KEPT_BUILDS };

/**
 * @param {{
 *   app: object, repoRoot: string, auth: object, queue: object, fail: Function,
 *   spawnBuild?: Function, spawnRepoBuild?: Function, github?: object,
 *   now?: () => Date,
 * }} input
 */
import { registerInPlaceRoutes } from './build-project.js';

export function registerBuildRoutes({
    app,
    repoRoot,
    auth,
    queue,
    fail,
    /* Injected for the same reason queue.js injects spawnForge: a test should
     * not need Docker and a toolchain image to exercise a route. */
    spawnBuild = defaultSpawnBuild,
    /* The repo leg's spawn, injected separately so a test can exercise the
     * route without a GitHub connection -- which is the one part of this that
     * cannot be verified on the machine it was written on. */
    spawnRepoBuild = defaultSpawnRepoBuild,
    /* Prompt 47's ask. Injected like the other two, so a route test needs no
     * Anthropic key and no worker process. */
    spawnAsk = defaultSpawnAsk,
    /* {tokens} from server/index.js's readGitHub. Absent means connecting was
     * never configured, which is a normal state and gets a named refusal
     * rather than a 404 -- server/github.js's shape for the same situation. */
    github = {},
    /*
     * express.json(), as ROUTE-LEVEL middleware for the one route here that
     * takes JSON.
     *
     * These routes mount BEFORE the global body parser -- see the header, the
     * 415 depends on it -- which means `req.body` is undefined for all of
     * them unless a route asks. POST /api/build does not want it (its body is
     * gzip, read with its own ceiling) and POST /api/build/repo does (two
     * short fields). Found by a test whose repo name came back as "which
     * repository?" because nothing had parsed it.
     */
    jsonBody = null,
    now = () => new Date(),
}) {
    let clients = 0;
    /* Reclamation lives in build-jobs.js with the path functions it deletes
     * through. Every path it touches is derived from a BUILD ID, which is
     * what makes POST /api/build/project safe to hand it: a user's game or
     * clone is never reachable from one. */
    const remember = createReclaimer({ repoRoot });

    /*
     * POST /api/build -- upload a source tree and compile it.
     *
     * No express.json in front of it: the body is gzip, read here with its
     * own ceiling. See the header.
     */
    app.post('/api/build', async (req, res) => {
        const who = auth.requireUser(req, res, { scope: 'build' });
        if (!who) {
            return;
        }

        const type = String(req.get('content-type') ?? '').split(';')[0].trim();
        if (type !== MANIFEST_CONTENT_TYPE) {
            fail(res, 415,
                `a source tree is uploaded as ${MANIFEST_CONTENT_TYPE}: gzipped `
                + 'JSON of the form {"files": [{"path": "...", "base64": "..."}]}. '
                + `This request said ${type || 'nothing'}.`,
                { code: API_CODES.UNSUPPORTED_MEDIA });
            return;
        }

        let manifest;
        try {
            manifest = parseManifest(
                inflateManifest(await readCappedBody(req)),
                { targets: TARGETS },
            );
        } catch (cause) {
            if (cause instanceof ManifestError) {
                fail(res, cause.status, cause.message, { code: cause.code });
                return;
            }
            throw cause;
        }

        const id = newBuildId();
        const dir = sourceDir(repoRoot, who, id);
        const log = logFor(repoRoot, who, id);
        const out = outputDir(repoRoot, id);

        let written;
        let project = null;
        try {
            written = writeManifest({ files: manifest.files, dir });
            if (manifest.project) {
                /* See stageProjectAs: the compiled directory's basename has to
                 * be the build id, or the artefacts land somewhere this
                 * server's own routes do not look. */
                project = stageProjectAs({ dir, project: manifest.project, id });
            }
        } catch (cause) {
            fail(res, 500, `the source tree could not be written: ${cause.message}`,
                { code: API_CODES.SERVER_ERROR });
            return;
        }

        try {
            const { position } = queue.enqueueBuild({
                id,
                owner: who,
                target: manifest.target,
                artifactsAt: out,
                spawn: () => spawnBuild({
                    repoRoot, dir, target: manifest.target, log, project,
                }),
                decide: buildVerdict,
            });

            remember({ owner: who, id });

            res.status(201).json({
                id,
                position,
                files: written,
                target: manifest.target,
                stream: linkFor(apiBase(req), `/api/build/${id}/stream`),
                build: linkFor(apiBase(req), `/api/build/${id}`),
            });
        } catch (cause) {
            /* The queue refused -- full, most likely. The source tree it will
             * never compile goes with it rather than sitting in workspace/. */
            rmSync(dir, { recursive: true, force: true });
            fail(res, cause.status ?? 500, cause.message,
                { code: cause.code ?? API_CODES.SERVER_ERROR });
        }
    });

    /*
     * POST /api/build/repo {repo, target?} -- build a CONNECTED repository.
     *
     * The prompt offers this as the alternative to uploading ("uploads the
     * source (or pushes the connected repo's branch)"), and it rides the
     * SAME queue job kind: the only differences are the argv and where the
     * artefacts land.
     *
     * WHERE THE ARTEFACTS LAND IS THE ONE REAL DIFFERENCE. build.sh derives a
     * game's name from its directory's basename, so an uploaded tree writes
     * into dist/<build id>/ and a clone writes into dist/<repo name>/. Passed
     * in rather than guessed at read time, because `artifactsAt` is what the
     * done event and the artefact route both resolve against.
     *
     * NOT VERIFIED AGAINST A LIVE GITHUB. This machine has no OAuth app and no
     * RETROFORGE_TOKEN_KEY, so the clone leg has never run against a real
     * repository here; what IS tested is the route, the argv and the queue
     * wiring, with the spawn injected. Said out loud rather than implied by a
     * green suite.
     */
    app.post('/api/build/repo', ...(jsonBody ? [jsonBody] : []), async (req, res) => {
        const who = auth.requireUser(req, res, { scope: 'build' });
        if (!who) {
            return;
        }
        if (!github.tokens) {
            fail(res, 501,
                'This server has no GitHub connection configured, so there is no '
                + 'repository to build. Upload the folder instead -- `forge build` '
                + 'with no --from-repo -- or ask its operator to set '
                + 'RETROFORGE_TOKEN_KEY and a GitHub app.',
                { code: API_CODES.NOT_CONFIGURED });
            return;
        }

        const { repo, target = null } = req.body ?? {};
        if (!isFullName(repo)) {
            fail(res, 400, 'which repository? Send {repo: "owner/name"}.',
                { code: API_CODES.BAD_REQUEST });
            return;
        }
        if (target !== null && target !== undefined && !TARGETS.includes(target)) {
            fail(res, 400, `target must be one of ${TARGETS.join(', ')}`,
                { code: API_CODES.BAD_REQUEST });
            return;
        }
        /*
         * The connection is checked HERE as well as in the child, so "you
         * have not connected GitHub" is a 400 somebody can act on rather
         * than a build that runs for a second and dies with it in a log.
         */
        let connection;
        try {
            connection = github.tokens.connection(who);
        } catch (cause) {
            fail(res, 500, `the stored connection could not be read: ${cause.message}`,
                { code: API_CODES.SERVER_ERROR });
            return;
        }
        if (!connection?.connected) {
            fail(res, 400,
                'this account has no GitHub connection. Connect one at '
                + '/github/connect, then try again.',
                { code: API_CODES.BAD_REQUEST });
            return;
        }

        const id = newBuildId();
        const log = logFor(repoRoot, who, id);
        /* dist/<build id>, NOT dist/<repo name>: repository names are not
         * unique across users -- see outEnv in server/build-jobs.js. */
        const out = outputDir(repoRoot, id);

        try {
            const { position } = queue.enqueueBuild({
                id,
                owner: who,
                target: target ?? null,
                artifactsAt: out,
                spawn: () => spawnRepoBuild({
                    repoRoot, repo, owner: who, target: target ?? null, log, outName: id,
                }),
                decide: buildVerdict,
            });
            remember({ owner: who, id });
            res.status(201).json({
                id,
                position,
                repo,
                target: target ?? null,
                stream: linkFor(apiBase(req), `/api/build/${id}/stream`),
                build: linkFor(apiBase(req), `/api/build/${id}`),
            });
        } catch (cause) {
            fail(res, cause.status ?? 500, cause.message,
                { code: cause.code ?? API_CODES.SERVER_ERROR });
        }
    });

    /*
     * The two routes that compile or edit something ALREADY on this machine:
     * POST /api/build/project and POST /api/studio/ask. Registered from
     * inside this function rather than from createApp because `remember` is
     * a closure over the reclamation list above, and neither route may start
     * a second one. Both ride this queue, this log and this stream.
     */
    registerInPlaceRoutes({
        app, repoRoot, auth, queue, fail, jsonBody,
        spawnBuild, spawnAsk, remember, newBuildId, logFor, buildVerdict,
        linkFor, apiBase,
    });

    /* GET /api/build/:id -- state, and what it produced. */
    app.get('/api/build/:id', (req, res) => {
        const build = reach(req, res);
        if (!build) {
            return;
        }
        res.json({
            id: build.slug,
            state: build.state,
            position: build.position,
            target: build.target,
            error: build.error,
            enqueuedAt: build.enqueuedAt,
            startedAt: build.startedAt,
            endedAt: build.endedAt,
            artifacts: build.state === 'done' || build.state === 'failed'
                ? listArtifacts(build.artifactsAt ?? '')
                : [],
        });
    });

    /*
     * GET /api/build/:id/artifact/:path -- one produced file.
     *
     * The name is validated and REBUILT by safePath before it reaches
     * sendFile, and sendFile is additionally confined by `root`. The same
     * discipline /downloads uses, and it matters more here: these paths come
     * from a URL rather than from a listing.
     */
    app.get('/api/build/:id/artifact/*splat', (req, res) => {
        const build = reach(req, res);
        if (!build) {
            return;
        }
        const asked = Array.isArray(req.params.splat)
            ? req.params.splat.join('/')
            : String(req.params.splat ?? '');
        const relative = safePath(asked);
        const root = build.artifactsAt ?? '';
        if (relative === null || root === '' || !existsSync(join(root, relative))) {
            fail(res, 404, 'no such artefact', { code: API_CODES.NOT_FOUND });
            return;
        }
        res.sendFile(relative, { root, dotfiles: 'deny' }, (cause) => {
            if (cause && !res.headersSent) {
                fail(res, 404, 'no such artefact', { code: API_CODES.NOT_FOUND });
            }
        });
    });

    /*
     * GET /api/build/:id/stream -- the log, live.
     *
     * Its own handler rather than createStreamHandler's, and the reason is
     * authorisation rather than laziness. That one answers "may this person
     * see this GAME" through server/visibility.js -- public, unlisted,
     * private, a legacy record with no owner at all. A build has NONE of
     * that: it is somebody's own source tree and the only rule is that it is
     * theirs. Threading a visibility concept through something that has none,
     * on the most generous endpoint in the repo (it replays the log from byte
     * zero), is a worse trade than ninety lines here.
     *
     * What IS reused is the hard part: createTail, which owns the cursor,
     * truncation detection and multi-byte safety.
     */
    app.get('/api/build/:id/stream', (req, res) => {
        const build = reach(req, res);
        if (!build) {
            return;
        }
        if (clients >= MAX_CLIENTS) {
            fail(res, 503, 'too many open log streams; try again shortly',
                { code: API_CODES.STREAM_BUSY });
            return;
        }
        clients += 1;

        res.status(200).set({
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
            'X-Content-Type-Options': 'nosniff',
            'X-Accel-Buffering': 'no',
        });
        res.flushHeaders?.();
        res.setTimeout?.(0);

        const owner = auth.principal(req).owner;
        const tail = createTail({ path: logFor(repoRoot, owner, build.slug) });
        let finished = false;
        let lastState = null;

        const send = (event, data) => res.write(
            `event: ${event}\ndata: ${String(data).replace(/\r/g, '')}\n\n`,
        );
        const sendJson = (event, payload) => send(event, JSON.stringify(payload));

        const close = () => {
            if (finished) {
                return;
            }
            finished = true;
            clearInterval(poller);
            clearInterval(heartbeat);
            clients -= 1;
        };

        const finish = () => {
            if (finished) {
                return;
            }
            const live = queue.buildJob(build.slug);
            for (const line of tail.read().lines) {
                send('log', line);
            }
            for (const line of tail.drain()) {
                send('log', line);
            }
            sendJson('done', {
                id: build.slug,
                state: live?.state ?? 'failed',
                error: live?.error ?? null,
                artifacts: listArtifacts(live?.artifactsAt ?? build.artifactsAt ?? ''),
            });
            close();
            res.end();
        };

        const poller = setInterval(() => {
            if (finished) {
                return;
            }
            const live = queue.buildJob(build.slug);
            const state = `${live?.state ?? 'none'}:${live?.position ?? ''}`;
            if (state !== lastState) {
                lastState = state;
                sendJson('status', {
                    id: build.slug,
                    state: live?.state ?? null,
                    position: live?.position ?? null,
                });
            }
            let batch;
            try {
                batch = tail.read();
            } catch (cause) {
                send('error', `the log could not be read: ${cause.message}`);
                finish();
                return;
            }
            for (const line of batch.lines) {
                send('log', line);
            }
            if (live && (live.state === 'done' || live.state === 'failed')) {
                finish();
            }
        }, POLL_MS);

        const heartbeat = setInterval(() => {
            if (!finished) {
                res.write(': ping\n\n');
            }
        }, HEARTBEAT_MS);

        req.on('close', close);
    });

    /**
     * The build this request is about, or a 404 already sent.
     *
     * 404 FOR SOMEBODY ELSE'S BUILD, and the same 404 for one that never
     * existed. A build log carries the person's own source code, and a
     * distinguishable refusal would answer "is this id real" for every id
     * somebody cares to try -- auth.js's reasoning for answering /admin with
     * a 404.
     */
    function reach(req, res) {
        const who = auth.requireUser(req, res, { scope: 'build' });
        if (!who) {
            return null;
        }
        const { id } = req.params;
        if (!isBuildId(id)) {
            fail(res, 404, 'no such build', { code: API_CODES.NOT_FOUND });
            return null;
        }
        const build = queue.buildJob(id);
        if (!build || build.owner !== who) {
            fail(res, 404, 'no such build', { code: API_CODES.NOT_FOUND });
            return null;
        }
        return build;
    }

}
