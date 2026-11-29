/*
 * build.js -- `forge build`: compile the folder you are standing in, on the
 * server's toolbox.
 *
 * "Local code never needs the Docker setup." Nothing here compiles anything:
 * it reads the current directory, sends it as a gzipped manifest, watches the
 * log, and writes the artefacts back. server/manifest.js validates what
 * arrives and server/build.js runs `forge import` over it.
 *
 * WHAT IS SKIPPED, AND WHY IT IS SAID OUT LOUD.
 *
 * `.git`, `node_modules`, `dist` and `build` never go. `.git` is the one that
 * matters: it carries every version of every file, and on a repository cloned
 * with a token in its config it carries that too.
 *
 * Everything ELSE that cannot be uploaded is REPORTED BY NAME rather than
 * dropped quietly. A file with a space in it, or an accent, or a path twelve
 * deep is refused by the server's path rule -- and silently leaving it out
 * would mean compiling a tree that is not the one on disk, then reporting a
 * compile error about a missing file that is right there. A list of what did
 * not go is the difference between a confusing failure and an obvious one.
 *
 * THE PATH RULE IS A COPY OF server/manifest.js's, like cli/args.js's three
 * lists and for the same reason: cli/ may import nothing outside itself. The
 * server still validates, so this copy only decides how early a file is
 * reported and never what is allowed; test/cli/build.test.js imports both
 * sides and asserts they agree.
 */

import { gzipSync } from 'node:zlib';
import {
    createWriteStream,
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    statSync,
} from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

import { CliError, buildFailed } from './errors.js';
import { DEFAULT_OUT } from './new.js';
import { events } from './sse.js';
import { API } from './args.js';

/** Never uploaded. Mirrors server/manifest.js's REFUSED_DIRS. */
export const SKIP_DIRS = Object.freeze(['.git', 'node_modules', 'dist', 'build']);

/** One path segment, mirroring server/manifest.js's. */
const SEGMENT = /^(?!\.\.?$)[A-Za-z0-9._+-]+$/;
const MAX_DEPTH = 12;
const MAX_SEGMENT = 100;

/** Mirrors the server's ceilings, so a refusal arrives before the upload does. */
export const MAX_FILES = 2000;
export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_DECODED_BYTES = 8 * 1024 * 1024;

/** What the server accepts. */
export const CONTENT_TYPE = 'application/gzip';

/**
 * Would the server take this path? Null when it would not.
 *
 * TAKES A `/`-SEPARATED PATH, like the manifest field it becomes, and the
 * argument is deliberately not a host path.
 *
 * The first version took a host path and split on `sep`, which made this
 * function AGREE with server/manifest.js's safePath only on POSIX: on
 * Windows it would split `a\b` into segments and accept it, while the server
 * refuses a backslash outright. A security review called that what it is --
 * two sibling validators whose rules coincide by platform rather than by
 * construction -- and it is the second asymmetry the pair has produced (the
 * first was an absolute path, found by the corpus test). So the platform
 * branch is gone: callers normalise to `/` before asking, and the logic here
 * is line-for-line the server's.
 *
 * @param {string} manifestPath a relative path with `/` separators
 * @returns {string|null}
 */
export function uploadablePath(manifestPath) {
    if (typeof manifestPath !== 'string' || manifestPath === ''
        || manifestPath.length > 255) {
        return null;
    }
    /* A backslash is a separator on one machine and a legal filename
     * character on another, which is exactly the mismatch a traversal hides
     * in. Refused unconditionally, as the server does. */
    if (manifestPath.includes('\\') || manifestPath.includes('\0')) {
        return null;
    }
    /* Absolute, or a Windows drive letter. */
    if (manifestPath.startsWith('/') || /^[A-Za-z]:/.test(manifestPath)) {
        return null;
    }

    const segments = manifestPath.split('/').filter((part) => part !== '');
    if (segments.length === 0 || segments.length > MAX_DEPTH) {
        return null;
    }
    for (const segment of segments) {
        if (segment.length > MAX_SEGMENT || !SEGMENT.test(segment)) {
            return null;
        }
    }
    if (segments.some((segment) => SKIP_DIRS.includes(segment))) {
        return null;
    }
    /* Rebuilt, and with `/`: it is a manifest field, not a path, until the
     * server reassembles it with its own separator. */
    return segments.join('/');
}

/** A host-relative path as the manifest spells it. */
export const toManifestPath = (hostPath) => String(hostPath).split(sep).join('/');

/**
 * Everything in `root` worth sending, and everything that could not go.
 *
 * Symlinks are NOT followed and not sent. A symlink is either a loop, a
 * duplicate of something already in the tree, or a pointer at a file outside
 * it -- and the third is somebody's ~/.ssh. `readdirSync(withFileTypes)` is
 * what makes that distinction without a second stat.
 *
 * @param {string} root
 * @returns {{files: Array<{path: string, mode: number, bytes: Buffer}>,
 *            skipped: Array<{path: string, why: string}>}}
 */
export function collect(root) {
    const files = [];
    const skipped = [];
    let total = 0;

    const walk = (at) => {
        let entries;
        try {
            entries = readdirSync(at, { withFileTypes: true });
        } catch (cause) {
            skipped.push({ path: relative(root, at) || '.', why: cause.code ?? 'unreadable' });
            return;
        }
        for (const entry of entries) {
            const full = join(at, entry.name);
            const rel = relative(root, full);

            if (entry.isDirectory()) {
                if (SKIP_DIRS.includes(entry.name)) {
                    /* Not reported: these are skipped ON PURPOSE and saying
                     * so for every build would be noise over a decision
                     * nobody is surprised by. The header explains it once. */
                    continue;
                }
                walk(full);
                continue;
            }
            if (entry.isSymbolicLink()) {
                skipped.push({ path: rel, why: 'a symbolic link' });
                continue;
            }
            if (!entry.isFile()) {
                skipped.push({ path: rel, why: 'not a regular file' });
                continue;
            }

            const path = uploadablePath(toManifestPath(rel));
            if (path === null) {
                skipped.push({ path: rel, why: 'the name or depth is not uploadable' });
                continue;
            }

            let bytes;
            try {
                bytes = readFileSync(full);
            } catch (cause) {
                skipped.push({ path: rel, why: cause.code ?? 'unreadable' });
                continue;
            }
            if (bytes.length > MAX_FILE_BYTES) {
                skipped.push({
                    path: rel,
                    why: `${bytes.length} bytes, over the ${MAX_FILE_BYTES}-byte limit`,
                });
                continue;
            }
            total += bytes.length;
            files.push({ path, mode: statSync(full).mode, bytes });
        }
    };

    walk(root);
    files.sort((a, b) => a.path.localeCompare(b.path));
    return { files, skipped, bytes: total };
}

/**
 * The manifest body, gzipped.
 *
 * Refuses here rather than letting the server do it, for the ceilings a
 * person can act on: knowing an upload is too big BEFORE waiting for it to
 * transfer is the difference between a sentence and a timeout.
 */
export function packManifest({ files, target = null, bytes = null, project = null }) {
    if (files.length === 0) {
        throw new CliError(
            'there is nothing to build here. `forge build` uploads the source '
            + 'files in the current directory -- is it the right one?',
        );
    }
    if (files.length > MAX_FILES) {
        throw new CliError(
            `${files.length} files, over the ${MAX_FILES}-file limit. `
            + 'A source tree that large is probably the wrong directory.',
        );
    }
    const decoded = bytes ?? files.reduce((sum, file) => sum + file.bytes.length, 0);
    if (decoded > MAX_DECODED_BYTES) {
        throw new CliError(
            `${decoded} bytes of source, over the ${MAX_DECODED_BYTES}-byte limit.`,
        );
    }

    return gzipSync(Buffer.from(JSON.stringify({
        ...(target ? { target } : {}),
        /*
         * WHICH SUBDIRECTORY HOLDS THE PROJECT, for a tree that ships its own
         * shared engine beside the game -- which is what `forge new --local`
         * produces, because every template's Makefile finds that engine as a
         * SIBLING. Omitted otherwise, which is every `forge build` of a
         * repository. server/manifest.js explains the shape.
         */
        ...(project ? { project } : {}),
        files: files.map((file) => ({
            path: file.path,
            /* Only the executable bit is worth sending, and it is all the
             * server keeps -- see server/manifest.js's modeOf. */
            mode: (file.mode & 0o100) !== 0 ? 0o755 : 0o644,
            base64: file.bytes.toString('base64'),
        })),
    })));
}

/**
 * `forge build --from-repo <owner/repo>`.
 *
 * The prompt's alternative to uploading: "uploads the source (or pushes the
 * connected repo's branch)". Nothing is uploaded -- the server clones the
 * repository you connected in a browser, which means a large project costs
 * one small request instead of eight megabytes, and a private repository
 * never has its source pass through this machine twice.
 *
 * It shares everything after the first request: the same stream reader, the
 * same artefact download, the same exit codes.
 */
export async function buildRepo({
    client,
    repo,
    target = null,
    out = (line) => process.stdout.write(`${line}\n`),
    outDir = DEFAULT_OUT,
    download = true,
    json = false,
    cwd = process.cwd(),
}) {
    if (typeof repo !== 'string' || !repo.includes('/')) {
        throw new CliError(
            'which repository? `forge build --from-repo owner/name`. It has to be '
            + 'one you connected on the website.',
        );
    }

    const started = await client.post(`${API}/build/repo`, {
        repo,
        ...(target ? { target } : {}),
    }, { what: `starting a build of ${repo}` });

    if (!json) {
        out(`building ${repo} on the server`
            + `${started.target ? ` for ${started.target}` : ' (console detected from the project)'}`);
        if (started.position) {
            out(`  queued at position ${started.position}`);
        }
        out('');
    }

    return finishBuild({
        client, started, out, outDir, download, json, cwd, skipped: [],
    });
}

/** `forge build [<dir>]`. */
export async function buildHere({
    client,
    dir = '.',
    target = null,
    /*
     * The subdirectory of `dir` that is the project, or null for `dir` itself.
     * Only `forge new --local` passes it: that flow writes the shared engine
     * beside the game and the game is what gets built.
     */
    project = null,
    out = (line) => process.stdout.write(`${line}\n`),
    outDir = DEFAULT_OUT,
    download = true,
    json = false,
    cwd = process.cwd(),
}) {
    const root = resolve(cwd, dir);
    if (!existsSync(root) || !statSync(root).isDirectory()) {
        throw new CliError(`${root} is not a directory.`);
    }

    const { files, skipped, bytes } = collect(root);
    const body = packManifest({ files, target, bytes, project });

    if (!json) {
        out(`uploading ${files.length} file${files.length === 1 ? '' : 's'} `
            + `(${Math.ceil(bytes / 1024)} KB of source, ${Math.ceil(body.length / 1024)} KB compressed)`);
        /*
         * Named, not counted. "3 files were skipped" tells somebody there is
         * a problem and nothing about which one, and the commonest cause --
         * a space in a filename -- is a one-word fix once you know the file.
         */
        if (skipped.length > 0) {
            out('');
            out(`  ${skipped.length} file${skipped.length === 1 ? '' : 's'} `
                + 'could NOT be uploaded:');
            for (const item of skipped) {
                out(`    ${item.path} -- ${item.why}`);
            }
            out('  The build will not see them.');
            out('');
        }
    }

    const started = await client.postBytes(`${API}/build`, body, {
        contentType: CONTENT_TYPE,
        what: 'uploading the source tree',
    });

    if (!json) {
        out(`building ${started.id}`
            + `${started.target ? ` for ${started.target}` : ' (console detected from your project)'}`);
        if (started.position) {
            out(`  queued at position ${started.position}`);
        }
        out('');
    }

    return finishBuild({
        client, started, out, outDir, download, json, cwd, skipped,
    });
}

/**
 * The half both legs share: watch, download, report, exit.
 *
 * Extracted when `--from-repo` arrived rather than copied, because the two
 * differ only in how the build STARTS -- an upload or a clone -- and a second
 * copy of "which artefacts came back and was it green" is a second place for
 * the exit code to go wrong.
 */
async function finishBuild({
    client, started, out, outDir, download, json, cwd, skipped,
}) {
    const done = await follow({
        client,
        streamPath: started.stream ?? `${API}/build/${encodeURIComponent(started.id)}/stream`,
        out,
        quiet: json,
    });

    const written = [];
    if (done.state === 'done' && download) {
        for (const artifact of done.artifacts ?? []) {
            /* Sequential on purpose: these come off one server that is also
             * compiling, and ten parallel downloads of a disc image is not a
             * kindness. */
            written.push(await fetchArtifact({
                client, id: started.id, artifact, outDir, cwd,
            }));
        }
    }

    if (json) {
        out(JSON.stringify({
            id: started.id,
            state: done.state,
            error: done.error ?? null,
            skipped,
            artifacts: done.artifacts ?? [],
            files: written,
        }, null, 2));
    } else {
        out('');
        if (written.length > 0) {
            for (const file of written) {
                out(`  ${file}`);
            }
        } else if (done.state === 'done') {
            out('  built, and nothing was downloaded '
                + `(${(done.artifacts ?? []).length} artefact(s) on the server)`);
        }
    }

    if (done.state !== 'done') {
        /* Exit 3: the request and the credential were fine, the code did not
         * compile. The server's own sentence says which of the three things
         * went wrong -- an unknown toolchain, a failed compile, or a ceiling. */
        throw buildFailed(done.error ?? 'the build failed');
    }
    return { id: started.id, state: done.state, files: written };
}

/**
 * Follows a build's log to its end.
 *
 * A near-twin of cli/new.js's `follow`, and deliberately not shared with it:
 * the two streams carry different terminal payloads -- a forge's `done` has
 * `{slug, status, download}` and a build's has `{id, state, artifacts}` --
 * and a shared reader would need a mode flag whose two branches are this
 * function twice anyway. What IS shared is cli/sse.js, which is the part with
 * the chunk-boundary problems in it.
 */
async function follow({ client, streamPath, out, quiet }) {
    const response = await client.raw(streamPath, {
        accept: 'text/event-stream',
        what: 'opening the build log',
    });

    let seenDone = null;
    let last = null;

    for await (const { event, data } of events(response.body)) {
        if (event === 'log') {
            if (!quiet) {
                out(data);
            }
        } else if (event === 'status') {
            const payload = safeJson(data);
            if (payload && payload.state !== last) {
                last = payload.state;
                if (!quiet) {
                    out(payload.position
                        ? `--- ${payload.state} (position ${payload.position}) ---`
                        : `--- ${payload.state ?? 'unknown'} ---`);
                }
            }
        } else if (event === 'error') {
            if (!quiet) {
                out(`! ${data}`);
            }
        } else if (event === 'done') {
            seenDone = safeJson(data);
        }
        /* Anything else is from a newer server and is ignored rather than
         * treated as a failure. */
    }

    if (seenDone === null) {
        throw new CliError(
            'the log stream ended before the build did. It may still be '
            + 'running on the server.',
        );
    }
    return seenDone;
}

/** Pulls one artefact back, into the output directory. */
export async function fetchArtifact({ client, id, artifact, outDir, cwd = process.cwd() }) {
    /* Already `/`-separated: it came out of a `done` event, which is a
     * manifest-shaped path and not a host one. */
    const relativePath = uploadablePath(String(artifact?.path ?? ''));
    if (relativePath === null) {
        throw new CliError(
            `the server offered an artefact at "${artifact?.path}", which is not `
            + 'a name this can safely write. Nothing was downloaded.',
        );
    }

    /*
     * Under <out>/<build id>/, not loose in <out>. A build of an arbitrary
     * project produces files called `boot.dol` and `game.elf`, and dropping
     * those straight into ./dist would collide with whatever `forge new` put
     * there -- and with the next build.
     */
    const target = join(resolve(cwd, outDir), id, ...relativePath.split('/'));
    mkdirSync(join(target, '..'), { recursive: true });

    const response = await client.raw(
        `${API}/build/${encodeURIComponent(id)}/artifact/${artifact.path}`,
        { accept: 'application/octet-stream', what: `downloading ${artifact.path}` },
    );

    const file = createWriteStream(target);
    await response.body.pipeTo(new WritableStream({
        write(chunk) {
            return new Promise((done, failed) => {
                file.write(chunk, (error) => (error ? failed(error) : done()));
            });
        },
        close() {
            return new Promise((done) => file.end(done));
        },
        abort(reason) {
            file.destroy(reason);
        },
    }));

    return target;
}

function safeJson(text) {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}
