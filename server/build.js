/*
 * build.js -- building somebody's own code on the server's toolbox.
 *
 * Prompt 36's second half: "run from inside a local game/repo folder: uploads
 * the source, builds on the server's toolbox, streams the log, pulls
 * artifacts back. Local code never needs the Docker setup."
 *
 * IT IS `forge import`, FED BY AN UPLOAD INSTEAD OF A CLONE.
 *
 * Prompt 33 already built everything hard about this and said so:
 * forge/import.js detects the toolchain from the repository's own
 * Makefile or CMakeLists (`forge/toolchain-detect.js`), hands the one
 * argument build.sh cannot guess to the ONE build entry point, and then
 * checks the artefact with that console's byte oracle. `toolchain/build.sh`
 * "already maps targets to images, already mounts a directory from outside
 * this repo, and already finds the produced artefact without being told its
 * name."
 *
 * So the server's whole contribution is: write the upload somewhere, spawn
 * `node forge/cli.js import <dir>`, and serve what comes out. A second
 * compile path would have been a second place for the sandbox flags, the
 * image selection and the oracle to drift.
 *
 * WHY A CHILD PROCESS AND NOT A CALL. buildImported is synchronous --
 * runScript is spawnSync -- and a real build is minutes. In-process it would
 * freeze the event loop for the whole of it, which is the reason
 * server/queue.js already spawns `node forge/cli.js` for a forge.
 *
 * THE UPLOAD IS `application/gzip`, AND THAT IS WHAT MAKES THE 32 KB BODY
 * CAP A NON-ISSUE. app.js mounts `express.json({limit: 32 * 1024})` globally
 * and its matcher only parses `application/json`, so a gzip body passes
 * through unread and this route consumes the raw stream with its own ceiling.
 * Raising that global limit instead would also have made app.js's generic
 * handler answer a build upload with "the request body must be JSON of the
 * form {"prompt": "..."}", which is the wrong sentence for an 8 MB tar of
 * somebody's game.
 *
 * ARTIFACTS ARE ENUMERATED, NOT PACKAGED. `forge import` builds; it does not
 * run scripts/package-sd.sh, and it should not: that script knows the layout
 * OUR templates produce (apps/<game>/ for the Homebrew Channel, a meta.xml,
 * an icon) and an arbitrary repository has none of it. Inventing packaging
 * rules for somebody else's project would be guessing. So the build's output
 * directory is listed and each file is served on request, which is honest
 * about what a build actually produced.
 */

import {
    appendFileSync,
    existsSync,
    mkdirSync,
    readdirSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';

import { createTail } from './tail.js';
import {
    MANIFEST_CONTENT_TYPE,
    MAX_BODY_BYTES,
    ManifestError,
    inflateManifest,
    parseManifest,
    safePath,
    writeManifest,
} from './manifest.js';
import { TARGETS } from '../forge/game-json.js';

/** Where an upload is written. Under workspace/, which is gitignored. */
export const BUILDS_DIR = join('workspace', 'builds');

/** The log a build writes, beside its source tree rather than inside it. */
export const BUILD_LOG = 'build-log.md';

/** How many finished builds' output is kept before the oldest goes. */
export const KEPT_BUILDS = 20;

/* The same SSE knobs the forge stream uses, named here rather than imported
 * because stream.js does not export them individually. */
const POLL_MS = 250;
const HEARTBEAT_MS = 15_000;
const MAX_CLIENTS = 50;

/*
 * A build id, and the underscore is load-bearing.
 *
 * `build_<16 hex>` is safe in a URL and in a path, and -- the point -- it can
 * NEVER be a game slug. slugify() joins words with hyphens and
 * server/games.js's isValidSlug() refuses underscores, so no prompt can
 * produce one of these. With a hyphen, the prompt "build 0123456789abcdef"
 * would slugify into exactly this shape and collide with a real build id in a
 * queue keyed by slug, where one would silently overwrite the other. The
 * separation is structural rather than improbable.
 */
const BUILD_ID = /^build_[0-9a-f]{16}$/;

export const isBuildId = (value) => typeof value === 'string' && BUILD_ID.test(value);

const newBuildId = () => `build_${randomBytes(8).toString('hex')}`;

/*
 * One owner's builds live under a hash of their id.
 *
 * github-tokens.js's reasoning, for its two reasons: an owner id holds a
 * colon and arbitrary provider text, so using it directly makes a path out of
 * attacker-adjacent input; and a directory listing would otherwise name every
 * account that has ever built here.
 */
const ownerDir = (owner) => createHash('sha256').update(owner).digest('hex').slice(0, 16);

/** Where one build's uploaded source goes. */
export const sourceDir = (repoRoot, owner, id) => join(
    repoRoot, BUILDS_DIR, ownerDir(owner), id,
);

/** Where build.sh leaves what it produced: dist/<basename of the source dir>. */
export const outputDir = (repoRoot, id) => join(repoRoot, 'dist', id);

/** Where the log goes. A SIBLING of the source tree, never inside it. */
export const logFor = (repoRoot, owner, id) => join(
    repoRoot, BUILDS_DIR, ownerDir(owner), `${id}.${BUILD_LOG}`,
);

/**
 * Everything a finished build produced, newest-first by nothing in particular.
 *
 * Relative paths, so a caller asks for them back by the same name. Returns an
 * empty list for a build that produced nothing, which is a real outcome and
 * not an error -- `forge import` exits 2 for an unknown toolchain without
 * compiling anything.
 */
export function listArtifacts(dir) {
    if (!existsSync(dir)) {
        return [];
    }
    const found = [];
    const walk = (at, prefix) => {
        for (const entry of readdirSync(at, { withFileTypes: true })) {
            const full = join(at, entry.name);
            const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
            if (entry.isDirectory()) {
                walk(full, relative);
            } else if (entry.isFile()) {
                found.push({ path: relative, bytes: statSync(full).size });
            }
            /* Anything else -- a symlink, a socket -- is not an artefact and
             * is left alone rather than followed. */
        }
    };
    walk(dir, '');
    return found.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Reads a request body with a hard ceiling, as it arrives.
 *
 * Counted while streaming rather than after: the point of a limit on an
 * upload is to stop reading, and a check on `Buffer.concat(chunks).length`
 * has already read the whole thing.
 */
export function readCappedBody(req, { limit = MAX_BODY_BYTES } = {}) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let total = 0;
        let done = false;

        const stop = (error) => {
            if (done) {
                return;
            }
            done = true;
            req.destroy();
            reject(error);
        };

        req.on('data', (chunk) => {
            total += chunk.length;
            if (total > limit) {
                stop(new ManifestError(
                    `the upload is over the ${limit}-byte limit for a source tree`,
                    { status: 413 },
                ));
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            if (!done) {
                done = true;
                resolve(Buffer.concat(chunks));
            }
        });
        req.on('error', (cause) => stop(cause));
    });
}

/**
 * The argv for a build. Separated from the spawn so it can be asserted
 * without starting a process -- queue.js exports forgeArgv for the same
 * reason, and the argv is the part that is easy to get silently wrong.
 */
export function buildArgv({ dir, target = null }) {
    const args = ['forge/cli.js', 'import', dir];
    /*
     * --target only when the caller chose one. Omitted otherwise so
     * forge/toolchain-detect.js does its job, which is the whole reason
     * `forge build` usually needs no flags: the project's own Makefile says
     * which console it is for.
     */
    if (target) {
        args.push('--target', target);
    }
    return args;
}

/**
 * @param {{
 *   app: object, repoRoot: string, auth: object, queue: object, fail: Function,
 *   spawnBuild?: Function, now?: () => Date,
 * }} input
 */
export function registerBuildRoutes({
    app,
    repoRoot,
    auth,
    queue,
    fail,
    /* Injected for the same reason queue.js injects spawnForge: a test should
     * not need Docker and a toolchain image to exercise a route. */
    spawnBuild = defaultSpawnBuild,
    now = () => new Date(),
}) {
    let clients = 0;
    /** Finished builds, oldest first, so output can be reclaimed. */
    const kept = [];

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
                + `This request said ${type || 'nothing'}.`);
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
                fail(res, cause.status, cause.message);
                return;
            }
            throw cause;
        }

        const id = newBuildId();
        const dir = sourceDir(repoRoot, who, id);
        const log = logFor(repoRoot, who, id);
        const out = outputDir(repoRoot, id);

        let written;
        try {
            written = writeManifest({ files: manifest.files, dir });
        } catch (cause) {
            fail(res, 500, `the source tree could not be written: ${cause.message}`);
            return;
        }

        try {
            const { position } = queue.enqueueBuild({
                id,
                owner: who,
                target: manifest.target,
                artifactsAt: out,
                spawn: () => spawnBuild({ repoRoot, dir, target: manifest.target, log }),
                /*
                 * A BUILD'S VERDICT IS ITS EXIT CODE, which is the one place
                 * it genuinely differs from a forge.
                 *
                 * A forge is judged by game.json because "the exit code is
                 * not the answer" there -- the agent may have produced a
                 * perfectly good game on a run whose last command failed. An
                 * import has no such gap: forge/cli.js exits 0 when the
                 * artefact passed its console's oracle, 2 when the toolchain
                 * could not be identified, and 1 when the compile failed.
                 * Those three are exactly the three things a caller wants to
                 * be told apart.
                 */
                decide: ({ exitCode, signal, spawnError, timedOut }) => {
                    if (spawnError) {
                        return { ok: false, error: spawnError };
                    }
                    if (timedOut) {
                        return {
                            ok: false,
                            error: 'the build hit this server\'s ceiling for a '
                                + 'single build and was stopped',
                        };
                    }
                    if (exitCode === 0) {
                        return { ok: true };
                    }
                    if (exitCode === 2) {
                        return {
                            ok: false,
                            error: 'the toolchain could not be identified. Pass '
                                + '--target, or add a Makefile or CMakeLists.txt '
                                + 'the detector recognises.',
                        };
                    }
                    if (signal) {
                        return { ok: false, error: `the build was stopped (${signal})` };
                    }
                    return {
                        ok: false,
                        error: 'the build failed; the log above has the compiler output',
                    };
                },
            });

            remember({ repoRoot, owner: who, id, kept });

            res.status(201).json({
                id,
                position,
                files: written,
                target: manifest.target,
                stream: `/api/build/${id}/stream`,
                build: `/api/build/${id}`,
            });
        } catch (cause) {
            /* The queue refused -- full, most likely. The source tree it will
             * never compile goes with it rather than sitting in workspace/. */
            rmSync(dir, { recursive: true, force: true });
            fail(res, cause.status ?? 500, cause.message);
        }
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
            fail(res, 404, 'no such artefact');
            return;
        }
        res.sendFile(relative, { root, dotfiles: 'deny' }, (cause) => {
            if (cause && !res.headersSent) {
                fail(res, 404, 'no such artefact');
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
            fail(res, 503, 'too many open log streams; try again shortly');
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
            fail(res, 404, 'no such build');
            return null;
        }
        const build = queue.buildJob(id);
        if (!build || build.owner !== who) {
            fail(res, 404, 'no such build');
            return null;
        }
        return build;
    }

    /*
     * Keeps the last KEPT_BUILDS trees and drops the rest.
     *
     * Bounded because this server is meant to stay up, which is the reason
     * queue.js bounds its `finished` map. Both the SOURCE and the OUTPUT go:
     * a source tree is somebody's code and there is no reason to keep it once
     * they have their artefacts.
     */
    function remember({ owner, id }) {
        kept.push({ owner, id });
        while (kept.length > KEPT_BUILDS) {
            const old = kept.shift();
            rmSync(sourceDir(repoRoot, old.owner, old.id), { recursive: true, force: true });
            rmSync(logFor(repoRoot, old.owner, old.id), { force: true });
            rmSync(outputDir(repoRoot, old.id), { recursive: true, force: true });
        }
    }
}

/**
 * Spawns `node forge/cli.js import <dir>` with its output going to the log.
 *
 * The child writes the log itself through a shell redirect? No -- the server
 * collects stdout and stderr and appends them, because forge/cli.js's
 * `import` path writes no log file of its own (only a forge does, into
 * games/<slug>/forge-log.md). So this is the one place in the repo where the
 * server owns a log rather than tailing one somebody else wrote.
 */
export function defaultSpawnBuild({ repoRoot, dir, target, log }) {
    mkdirSync(dirname(log), { recursive: true, mode: 0o700 });
    /*
     * Truncated at the start rather than appended to. A build id is random so
     * a collision is not reachable, and createTail detects truncation anyway
     * -- but a log that could only ever grow would make "the log for this
     * build" depend on what was there before, which is not a thing worth
     * leaving to chance.
     */
    writeFileSync(
        log,
        `# Build log\n\n- **Started:** ${new Date().toISOString()}\n`
        + `- **Target:** ${target ?? 'detected from the project'}\n\n`,
        { mode: 0o600 },
    );

    const child = spawn(process.execPath, buildArgv({ dir, target }), {
        cwd: repoRoot,
        env: process.env,
        /*
         * Not detached, for queue.js's reason: the child dies with the
         * server, and an orphan would keep writing into a directory the
         * server no longer tracks.
         */
        stdio: ['ignore', 'pipe', 'pipe'],
    });

    const pipe = (stream) => {
        if (!stream) {
            return;
        }
        stream.setEncoding('utf8');
        /*
         * appendFileSync, unbuffered, exactly as forge/log.js writes a forge
         * log -- which is what lets createTail see a line the moment it is
         * written rather than whenever a buffer happens to flush. A pipe
         * nobody reads can also fill and block the child, which is the other
         * half of why this is read at all.
         */
        stream.on('data', (chunk) => {
            try {
                appendFileSync(log, chunk);
            } catch {
                /* A log that cannot be written must not kill the build it is
                 * describing; the exit code is still the verdict. */
            }
        });
        stream.on('error', () => {});
    };
    pipe(child.stdout);
    pipe(child.stderr);

    child.once('exit', (code) => {
        try {
            appendFileSync(log, `\n## Result: ${code === 0 ? 'BUILT' : 'FAILED'}\n`);
        } catch {
            /* As above. */
        }
    });

    return child;
}
