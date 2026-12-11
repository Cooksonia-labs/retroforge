/*
 * build-jobs.js -- where a build's files live, what it is called, and how it
 * is started.
 *
 * Split out of server/build.js when that file passed the repo's ~500-line
 * limit. The division is deliberate rather than arbitrary: everything here
 * is about PATHS, PROCESSES and NAMES and touches no `req` or `res`, so it
 * can be exercised without express -- which matters on a machine with no
 * node_modules, where server/build.js's own tests skip. build.js keeps the
 * four routes.
 *
 * THE TWO LEGS, both of which are `forge import`:
 *
 *   an UPLOAD    cli/build.js sends a gzipped manifest, server/manifest.js
 *                validates and writes it, and this spawns
 *                `forge/cli.js import <dir>` over the result.
 *   a CLONE      `forge import <owner/repo>` already clones, so the repo leg
 *                is the same subcommand with a different argument and the
 *                network I/O happens inside the child where it belongs.
 *
 * Prompt 33 built everything hard about both and said so: forge/import.js
 * detects the toolchain from the project's own Makefile or CMakeLists,
 * toolchain/build.sh "already maps targets to images, already mounts a
 * directory from outside this repo, and already finds the produced artefact
 * without being told its name", and the console's byte oracle checks it. A
 * second compile path would have been a second place for the sandbox flags,
 * the image selection and the oracle to drift.
 *
 * WHY A CHILD PROCESS AND NOT A CALL. buildImported is synchronous --
 * runScript is spawnSync -- and a real build is minutes. In-process it would
 * freeze the event loop for the whole of it, which is why server/queue.js
 * already spawns `node forge/cli.js` for a forge.
 *
 * ARTIFACTS ARE ENUMERATED, NOT PACKAGED. `forge import` builds; it does not
 * run scripts/package-sd.sh, and it should not: that script knows the layout
 * OUR templates produce (apps/<game>/ for the Homebrew Channel, a meta.xml,
 * an icon) and an arbitrary repository has none of it. Inventing packaging
 * rules for somebody else's project would be guessing. So the output
 * directory is listed and each file is served on request, which is honest
 * about what a build actually produced.
 */

import { childEnv } from './security.js';
import {
    appendFileSync,
    existsSync,
    mkdirSync,
    readdirSync,
    renameSync,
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
import { askArgv } from './studio-ask.js';

/** Where an upload is written. Under workspace/, which is gitignored. */
export const BUILDS_DIR = join('workspace', 'builds');

/** The log a build writes, beside its source tree rather than inside it. */
export const BUILD_LOG = 'build-log.md';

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

export const newBuildId = () => `build_${randomBytes(8).toString('hex')}`;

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

/*
 * A REPOSITORY build writes to dist/<build id>, never dist/<repository name>.
 *
 * toolchain/build.sh names its output directory after the directory it
 * compiles, and for a clone that is the repository's name -- shared by every
 * user whose repo is called `my-game`. So one user's finished build page
 * listed, and served, whatever the last same-named build left there: another
 * user's binary, as their own (December 2026 security review). build.sh now
 * takes RETROFORGE_OUT_NAME for the directory alone, and every repository
 * build passes its id -- the same dist/<id> an uploaded build already uses,
 * which the reclaimer below already cleans up.
 */
export const outEnv = (env, outName) => (outName ? { ...env, RETROFORGE_OUT_NAME: outName } : env);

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
 * Renames the staged project directory to the build id, and says why.
 *
 * THE INVARIANT: the directory `build.sh` compiles has a basename equal to the
 * BUILD ID. Everything downstream rests on it -- build.sh writes artefacts to
 * `dist/<basename of the game dir>` and `outputDir` looks in `dist/<id>` --
 * and until a manifest could name a project, it held by construction, because
 * the directory being compiled WAS `<builds>/<hash>/<id>`.
 *
 * A named project broke it silently and in the worst way. The game moved to
 * `<builds>/<hash>/<id>/<slug>`, so artefacts landed in `dist/<slug>` while
 * the route enumerated `dist/<id>` -- and the build reported BUILT with zero
 * artefacts. Found by a real `forge new --local` run, because every test stubs
 * the spawn and no stub writes to dist/ at all.
 *
 * RENAMED RATHER THAN LOOKED FOR. `outputDir(repoRoot, id, project)` would
 * have been a smaller diff and a cross-user leak: two accounts building the
 * same slug would share `dist/<slug>`, so the second build's artefacts would
 * be served to the first one's owner through a route that checks the id and
 * not the path.
 *
 * @returns {string} the project's new directory name
 */
export function stageProjectAs({ dir, project, id }) {
    const from = join(dir, project);
    if (!existsSync(from)) {
        throw new ManifestError(
            `"${project}" is named as the project directory and was not written.`,
        );
    }
    if (project === id) {
        return id;
    }
    const to = join(dir, id);
    if (existsSync(to)) {
        /* Only reachable by an upload that names a path shaped like a build
         * id, which is attacker-adjacent rather than impossible -- and
         * clobbering it would compile a directory the uploader chose the
         * contents of under a name the server chose. */
        throw new ManifestError(
            `the upload contains a path called "${id}", which this server needs.`,
        );
    }
    renameSync(from, to);
    return id;
}

/**
 * The argv for a build. Separated from the spawn so it can be asserted
 * without starting a process -- queue.js exports forgeArgv for the same
 * reason, and the argv is the part that is easy to get silently wrong.
 */
export function buildArgv({ dir, target = null, project = null }) {
    /*
     * The project is a subdirectory of the upload when the manifest named one
     * -- see server/manifest.js, which explains why that exists: a forged game
     * only compiles beside the shared engine, and the engine is its sibling.
     * Joined here rather than at the call site so there is one place that
     * decides what "the directory to build" means.
     */
    const args = ['forge/cli.js', 'import', project ? join(dir, project) : dir];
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

/** A repository name, as GitHub spells one. Matched before it reaches argv. */
const FULL_NAME = /^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/;

export const isFullName = (value) => typeof value === 'string'
    && FULL_NAME.test(value)
    && !value.split('/').some((part) => part === '.' || part === '..');

/**
 * The argv for building a CONNECTED repository.
 *
 * `forge import` already takes "a GitHub repository OR a local path" and
 * clones the first -- forge/import.js's `classifySource` -- so the repo leg is
 * the same subcommand with a different argument, and the clone happens in the
 * child where a minute of network I/O belongs rather than on the event loop.
 *
 * `--no-plan` is the one difference that matters. `forge import` PROPOSES a
 * PLAN.md as a pull request by default, which is right for somebody adopting
 * a project and wrong for somebody who typed `forge build`: they asked for a
 * compile, and opening a pull request on their repository because of it would
 * be a side effect nobody asked for.
 *
 * `--owner` is how the child finds the right stored connection:
 * forge/cli.js's connectionFor() defaults to LOCAL_OWNER, so a server with
 * GitHub sign-in must say who is asking.
 */
export function repoBuildArgv({ repo, owner, target = null }) {
    const args = ['forge/cli.js', 'import', repo, '--owner', owner, '--no-plan'];
    if (target) {
        args.push('--target', target);
    }
    return args;
}

/**
 * A BUILD'S VERDICT IS ITS EXIT CODE, which is the one place it genuinely
 * differs from a forge.
 *
 * A forge is judged by game.json because "the exit code is not the answer"
 * there -- the agent may have produced a perfectly good game on a run whose
 * last command failed. An import has no such gap: forge/cli.js exits 0 when
 * the artefact passed its console's oracle, 2 when the toolchain could not be
 * identified, and 1 when the compile failed. Those three are exactly the three
 * things a caller wants told apart, which is why this is a map from an exit
 * code to a sentence rather than a boolean.
 *
 * Shared by both legs -- an upload and a connected repository -- because they
 * run the same subcommand and a second copy would be a second place for one
 * of the three to be forgotten.
 */
export function buildVerdict({ exitCode, signal, spawnError, timedOut }) {
    if (spawnError) {
        return { ok: false, error: spawnError };
    }
    if (timedOut) {
        return {
            ok: false,
            error: "the build hit this server's ceiling for a single build "
                + 'and was stopped',
        };
    }
    if (exitCode === 0) {
        return { ok: true };
    }
    if (exitCode === 2) {
        return {
            ok: false,
            error: 'the toolchain could not be identified. Pass --target, or '
                + 'add a Makefile or CMakeLists.txt the detector recognises.',
        };
    }
    if (signal) {
        return { ok: false, error: `the build was stopped (${signal})` };
    }
    return {
        ok: false,
        error: 'the build failed; the log above has the compiler output',
    };
}

/**
 * Spawns a build and pipes its output into the log.
 *
 * The child does NOT write the log itself: forge/cli.js's `import` path
 * writes no log file of its own -- only a forge does, into
 * games/<slug>/forge-log.md -- so this is the one place in the repo where the
 * server owns a log rather than tailing one somebody else wrote.
 *
 * Shared by both legs through `argv`, so the log shape, the unbuffered
 * append and the Result marker exist once.
 */
function spawnWithLog({ repoRoot, argv, log, header, env = childEnv(process.env, { modelKeys: false }) }) {
    mkdirSync(dirname(log), { recursive: true, mode: 0o700 });
    writeFileSync(log, header, { mode: 0o600 });

    const child = spawn(process.execPath, argv, {
        cwd: repoRoot,
        /* Prompt 55: never the server's own secrets. See security.js. */
        env,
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

/**
 * Builds a CONNECTED repository: `forge import <owner/repo> --owner --no-plan`.
 *
 * The clone happens inside the child, where a minute of network I/O belongs.
 * NOT VERIFIED AGAINST A LIVE GITHUB -- this machine has no OAuth app and no
 * RETROFORGE_TOKEN_KEY, so what is proven here is the argv and the wiring,
 * with the spawn injected in the tests. Said plainly rather than implied by a
 * green suite.
 */
export function defaultSpawnRepoBuild({ repoRoot, repo, owner, target, log, outName = null }) {
    return spawnWithLog({
        repoRoot,
        argv: repoBuildArgv({ repo, owner, target }),
        log,
        /* Clones a connected repository, so it decrypts the connection. */
        env: outEnv(childEnv(process.env, { modelKeys: false, tokenKey: true }), outName),
        header: `# Build log\n\n- **Started:** ${new Date().toISOString()}\n`
            + `- **Repository:** ${repo}\n`
            + `- **Target:** ${target ?? 'detected from the project'}\n\n`,
    });
}

/**
 * Spawns `node forge/cli.js import <dir>` with its output going to the log.
 */
export function defaultSpawnBuild({ repoRoot, dir, target, log, project = null, outName = null }) {
    return spawnWithLog({
        repoRoot,
        argv: buildArgv({ dir, target, project }),
        log,
        env: outEnv(childEnv(process.env, { modelKeys: false }), outName),
        /*
         * The log is TRUNCATED at the start rather than appended to. A build
         * id is random so a collision is not reachable, and createTail
         * detects truncation anyway -- but a log that could only ever grow
         * would make "the log for this build" depend on what was there
         * before, which is not a thing worth leaving to chance.
         */
        header: `# Build log\n\n- **Started:** ${new Date().toISOString()}\n`
            + `- **Target:** ${target ?? 'detected from the project'}\n\n`,
    });
}

/** How many finished build trees are kept before the oldest is reclaimed. */
export const KEPT_BUILDS = 20;

/**
 * A `remember({owner, id})` that keeps the last KEPT_BUILDS builds and drops
 * the rest.
 *
 * HERE RATHER THAN IN build.js BECAUSE THE PATHS ARE HERE. Every directory it
 * deletes is one this module computes -- sourceDir, logFor, outputDir -- and
 * reclamation that lives apart from the path functions is how a fourth kind
 * of build output gets forgotten.
 *
 * EVERY PATH IS DERIVED FROM A BUILD ID, which is the property that makes
 * POST /api/build/project safe. That route compiles a directory the USER
 * owns -- a game, or a clone -- and nothing reachable from an id is ever the
 * user's own tree, so no amount of churn can reclaim somebody's source. A
 * reclaimer that took a directory as an argument would not have that
 * property, which is why this one does not.
 *
 * Bounded because the server is meant to stay up, the reason queue.js bounds
 * its `finished` map. Both the SOURCE and the OUTPUT go: an uploaded tree is
 * somebody's code and there is no reason to keep it once they have their
 * artefacts.
 */
export function createReclaimer({ repoRoot, keep = KEPT_BUILDS }) {
    const kept = [];
    return function remember({ owner, id }) {
        kept.push({ owner, id });
        while (kept.length > keep) {
            const old = kept.shift();
            rmSync(sourceDir(repoRoot, old.owner, old.id), { recursive: true, force: true });
            rmSync(logFor(repoRoot, old.owner, old.id), { force: true });
            rmSync(outputDir(repoRoot, old.id), { recursive: true, force: true });
        }
    };
}

/**
 * Spawns `node forge/ask.js <request.json>` with its output going to the log.
 *
 * The same shape as defaultSpawnBuild, because the queue cannot tell the two
 * apart and should not have to: both are a child process whose stdout is the
 * job's log and whose exit code is its verdict.
 */
export function defaultSpawnAsk({ repoRoot, request, log }) {
    return spawnWithLog({
        repoRoot,
        argv: askArgv({ request }),
        log,
        /* An agent run against a connected clone: a model key, and the
         * connection key for the push. */
        env: childEnv(process.env, { modelKeys: true, tokenKey: true }),
        header: `# Ask log\n\n- **Started:** ${new Date().toISOString()}\n\n`,
    });
}
