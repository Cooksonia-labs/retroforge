/*
 * manifest.js -- turning an uploaded source tree into files on disk, safely.
 *
 * `forge build` sends the current directory as a gzipped JSON document:
 * `{target?, files: [{path, mode?, base64}]}`. This file validates one and
 * writes it out. Nothing here touches HTTP; server/build.js is the route.
 *
 * A MANIFEST RATHER THAN A TAR, AND THAT IS THE SECURITY DECISION.
 *
 * tar is the obvious choice and it is an extractor -- which means a parser
 * for a format with absolute paths, `..`, symlinks, hard links, device nodes
 * and a dozen historical header variants, every one of which has produced a
 * path-traversal CVE in somebody's implementation. Node ships no tar, so the
 * options were a dependency (which cli/ may not have) or writing one.
 *
 * A manifest has no format to get wrong. Every path is MATCHED AND THEN
 * REBUILT from its own segments before a byte is written -- the discipline
 * server/files.js states for /downloads ("None of the client's bytes reach
 * the filesystem. The name is matched against exactly what slugify can
 * produce, the slug is extracted, and the filename is REBUILT from it -- so
 * '../' cannot survive the round trip even in principle") -- and there is no
 * such thing as a symlink entry because the shape cannot express one.
 *
 * FOUR CEILINGS, each with a different thing behind it:
 *
 *   the COMPRESSED body   a stranger cannot make the server read forever
 *   the INFLATED document a gzip bomb cannot turn 4 MB into a heap
 *   the FILE COUNT        2000 inodes, not 2 million
 *   the DECODED BYTES     8 MB of actual source, which is a large repository
 *
 * The inflated cap is the one that is easy to leave out and the only one that
 * matters against a deliberately hostile upload: 4 MB of zeros gzips to about
 * 4 KB.
 */

import { gunzipSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';

import { API_CODES } from './codes.js';

export class ManifestError extends Error {
    constructor(message, { status = 400, code = null } = {}) {
        super(message);
        this.status = status;
        /*
         * Prompt 37's code, DERIVED from the status rather than named at each
         * of the twenty-four throw sites -- and that is safe here precisely
         * because it would not be safe anywhere else in this repo.
         *
         * This class carries exactly two statuses and they mean exactly two
         * things: 400 is "the upload is not the shape we accept" and 413 is
         * "it is too big". Compare QueueError, where a 409 is a name
         * collision OR an unreadable record OR a run already in flight --
         * three different remedies behind one number, which is why that one
         * names its code per throw. A derivation is honest when the status
         * really does determine the kind, and a lie the moment it does not.
         */
        this.code = code
            ?? (status === 413 ? API_CODES.BODY_TOO_LARGE : API_CODES.BAD_REQUEST);
    }
}

/** What `forge build` sends. Not application/json, so express.json ignores it. */
export const MANIFEST_CONTENT_TYPE = 'application/gzip';

/** The compressed body. */
export const MAX_BODY_BYTES = 4 * 1024 * 1024;

/** The JSON after gunzip. Base64 is 4/3 of its bytes, hence the headroom. */
export const MAX_INFLATED_BYTES = 24 * 1024 * 1024;

/** How many files a project may have. */
export const MAX_FILES = 2000;

/** How much actual source, once decoded. */
export const MAX_DECODED_BYTES = 8 * 1024 * 1024;

/** One file. A 2 MB single source file is already improbable. */
export const MAX_FILE_BYTES = 2 * 1024 * 1024;

/** How deep a tree may go, and how long one name may be. */
export const MAX_DEPTH = 12;
export const MAX_SEGMENT = 100;

/*
 * Directories that are never uploaded, refused here as well as skipped by the
 * client.
 *
 * BOTH SIDES ON PURPOSE. The client skipping them is what makes `forge build`
 * fast and keeps a credential out of the request; refusing them here is what
 * makes that true of every client, including the next one and a hand-rolled
 * curl. `.git` is the one that matters: it carries every version of every
 * file, and on a repository cloned with a token in its config it carries that
 * too.
 */
export const REFUSED_DIRS = Object.freeze(['.git', 'node_modules', 'dist', 'build']);

/*
 * One path segment.
 *
 * ASCII letters, digits and `. _ + -`, and never `.` or `..` alone. Deliberately
 * narrower than what a filesystem accepts: a source tree needs upper case
 * (`Makefile`, `CMakeLists.txt`, `EBOOT.PBP`) and leading dots
 * (`.clang-format`), and needs nothing else. Everything excluded -- spaces,
 * quotes, backslashes, colons, non-ASCII -- is either a shell hazard
 * downstream or a filesystem difference between the uploader's machine and
 * the server's, and both are better refused with a sentence than translated.
 */
const SEGMENT = /^(?!\.\.?$)[A-Za-z0-9._+-]+$/;

/**
 * A relative path rebuilt from its own segments, or null if it is not one.
 *
 * Returns a path using the HOST separator, ready to join onto a root. The
 * input is never used as a path: it is split, each segment is checked, and the
 * result is reassembled.
 *
 * @param {unknown} raw
 * @returns {string|null}
 */
export function safePath(raw) {
    if (typeof raw !== 'string' || raw === '' || raw.length > 255) {
        return null;
    }
    /* A backslash is a separator on the uploader's machine and a legal
     * filename character on the server's, which is exactly the mismatch a
     * traversal hides in. Refused rather than normalised. */
    if (raw.includes('\\') || raw.includes('\0')) {
        return null;
    }
    /* Absolute, or a Windows drive letter. */
    if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) {
        return null;
    }

    const segments = raw.split('/').filter((part) => part !== '');
    if (segments.length === 0 || segments.length > MAX_DEPTH) {
        return null;
    }
    for (const segment of segments) {
        if (segment.length > MAX_SEGMENT || !SEGMENT.test(segment)) {
            return null;
        }
    }
    if (REFUSED_DIRS.includes(segments[0])
        || segments.some((segment) => REFUSED_DIRS.includes(segment))) {
        return null;
    }
    /* REBUILT, not passed through. */
    return segments.join(sep);
}

/**
 * Gunzips an upload into text, refusing a bomb.
 *
 * `maxOutputLength` is what makes this safe; without it gunzipSync happily
 * turns a few kilobytes into whatever the archive claims.
 *
 * @param {Buffer} body
 */
export function inflateManifest(body) {
    if (!Buffer.isBuffer(body) || body.length === 0) {
        throw new ManifestError('the upload was empty');
    }
    if (body.length > MAX_BODY_BYTES) {
        throw new ManifestError(
            `the upload is ${body.length} bytes, over the `
            + `${MAX_BODY_BYTES}-byte limit for a source tree`,
            { status: 413 },
        );
    }
    let text;
    try {
        text = gunzipSync(body, { maxOutputLength: MAX_INFLATED_BYTES }).toString('utf8');
    } catch (cause) {
        /*
         * Node reports the cap as ERR_BUFFER_TOO_LARGE, which is a different
         * fact from "this is not gzip" and gets a different sentence --
         * otherwise a deliberate bomb reads as a client bug.
         */
        if (cause?.code === 'ERR_BUFFER_TOO_LARGE') {
            throw new ManifestError(
                'the upload expands to more than this server will read. '
                + 'Build a smaller tree.',
                { status: 413 },
            );
        }
        throw new ManifestError(
            `the upload could not be decompressed: ${cause.message}. `
            + `It must be gzipped JSON sent as ${MANIFEST_CONTENT_TYPE}.`,
        );
    }
    return text;
}

/**
 * Validated files out of a manifest document.
 *
 * EVERY refusal is named and specific, because the person reading it is
 * looking at their own directory and needs to know which file to deal with.
 *
 * @param {string} text the inflated JSON
 * @returns {{target: string|null, files: Array<{path: string, mode: number, bytes: Buffer}>}}
 */
export function parseManifest(text, { targets = null } = {}) {
    let document;
    try {
        document = JSON.parse(text);
    } catch (cause) {
        throw new ManifestError(`the upload is not valid JSON: ${cause.message}`);
    }
    if (document === null || typeof document !== 'object' || Array.isArray(document)) {
        throw new ManifestError('the upload must be a JSON object');
    }

    const target = document.target ?? null;
    if (target !== null) {
        if (typeof target !== 'string'
            || (targets !== null && !targets.includes(target))) {
            throw new ManifestError(
                `target must be one of ${(targets ?? []).join(', ')}, `
                + `got ${JSON.stringify(target)}`,
            );
        }
    }

    /*
     * WHICH SUBDIRECTORY HOLDS THE PROJECT, and this exists because of one
     * line in every template's Makefile:
     *
     *     COMMON := $(firstword $(wildcard ../common ../../templates/common))
     *
     * The shared engine is a SIBLING of the game, never inside it, and that is
     * not an accident -- it is shared by every game in the repo and the
     * Makefile's own guard fails the build when it cannot be found. So a tree
     * that compiles has two directories in it, and the project is the inner
     * one.
     *
     * `safePath` refuses `..` for the obvious reason, so there is no way to
     * express "the engine is one level up" in a flat manifest. Naming the
     * project instead expresses the same shape from the other end, and is the
     * only form in which a self-contained forged game can be uploaded at all:
     *
     *     {"project": "sunken-city",
     *      "files": [{"path": "common/sprite.h"}, {"path": "sunken-city/Makefile"}]}
     *
     * ABSENT MEANS THE ROOT, which is every upload that existed before this
     * and the one `forge build` makes from a repository. Validated with the
     * same `safePath` as a file path, because it becomes part of one.
     */
    let project = null;
    if (document.project !== undefined && document.project !== null) {
        project = safePath(document.project);
        if (project === null) {
            throw new ManifestError(
                `"${String(document.project).slice(0, 120)}" is not a project `
                + 'directory this server will build. It is a relative path inside '
                + 'the upload, with the same rules as a file path.',
            );
        }
    }

    if (!Array.isArray(document.files)) {
        throw new ManifestError('the upload must carry a `files` array');
    }
    if (document.files.length === 0) {
        throw new ManifestError(
            'there was nothing to build. `forge build` uploads the source files '
            + 'in the current directory -- is it the right one?',
        );
    }
    if (document.files.length > MAX_FILES) {
        throw new ManifestError(
            `${document.files.length} files, over the ${MAX_FILES}-file limit. `
            + 'A source tree that large is probably the wrong directory.',
            { status: 413 },
        );
    }

    const files = [];
    const seen = new Set();
    let total = 0;

    for (const [index, entry] of document.files.entries()) {
        if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
            throw new ManifestError(`files[${index}] is not an object`);
        }
        const path = safePath(entry.path);
        if (path === null) {
            throw new ManifestError(
                `"${String(entry.path).slice(0, 120)}" is not a path this server `
                + 'will write. Paths are relative, use / as a separator, and may '
                + `hold letters, digits, dots, underscores, plus and hyphen. `
                + `${REFUSED_DIRS.join(', ')} are never uploaded.`,
            );
        }
        /*
         * A duplicate is refused rather than letting the last one win. Two
         * entries for one path mean the client is confused, and silently
         * picking one would build something the person did not send.
         */
        if (seen.has(path)) {
            throw new ManifestError(`"${entry.path}" appears twice in the upload`);
        }
        seen.add(path);

        if (typeof entry.base64 !== 'string') {
            throw new ManifestError(`"${entry.path}" has no contents`);
        }
        let bytes;
        try {
            bytes = Buffer.from(entry.base64, 'base64');
        } catch {
            throw new ManifestError(`"${entry.path}" could not be decoded`);
        }
        /*
         * Buffer.from is FORGIVING about base64 -- it stops at the first
         * character it cannot read and returns what it had, so garbage
         * decodes to a short buffer rather than an error. Re-encoding and
         * comparing lengths is what turns that into a refusal.
         */
        if (bytes.toString('base64').replace(/=+$/, '')
            !== entry.base64.replace(/[\s=]+/g, '')) {
            throw new ManifestError(`"${entry.path}" is not valid base64`);
        }
        if (bytes.length > MAX_FILE_BYTES) {
            throw new ManifestError(
                `"${entry.path}" is ${bytes.length} bytes, over the `
                + `${MAX_FILE_BYTES}-byte limit for one file`,
                { status: 413 },
            );
        }
        total += bytes.length;
        if (total > MAX_DECODED_BYTES) {
            throw new ManifestError(
                `the upload holds more than ${MAX_DECODED_BYTES} bytes of source`,
                { status: 413 },
            );
        }

        files.push({ path, mode: modeOf(entry.mode), bytes });
    }

    /*
     * A NAMED PROJECT MUST HAVE FILES IN IT. "project": "sunken-city" with
     * nothing under `sunken-city/` would build an empty directory -- the
     * toolchain would report no Makefile, and the uploader would go looking
     * for a problem in their source rather than in the one field that was
     * misspelled. Checked here rather than per-file because it is a fact
     * about the whole manifest.
     */
    if (project !== null) {
        const prefix = `${project}${sep}`;
        if (!files.some((file) => file.path.startsWith(prefix))) {
            throw new ManifestError(
                `"${document.project}" is named as the project directory, and no `
                + 'uploaded file is inside it.',
            );
        }
    }

    return { target, project, files };
}

/**
 * The mode to write a file with.
 *
 * ONLY the executable bit is carried over, and only for the owner. A manifest
 * is not allowed to decide that a file is world-writable or setuid -- an
 * uploaded `mode` is attacker-controlled and the only thing a build genuinely
 * needs from it is whether `./configure` can be run.
 */
export function modeOf(raw) {
    const executable = Number.isInteger(raw) && (raw & 0o100) !== 0;
    return executable ? 0o700 : 0o600;
}

/**
 * Writes validated files under `dir`.
 *
 * `dir` is created 0700 and every file lands inside it. The paths have
 * already been rebuilt by safePath, so this does no checking of its own --
 * and that is stated rather than assumed, because a second validator here
 * would be a second thing to keep in step.
 *
 * @param {{files: Array<{path: string, mode: number, bytes: Buffer}>, dir: string}} input
 * @returns {number} how many files were written
 */
export function writeManifest({ files, dir }) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const file of files) {
        const target = join(dir, file.path);
        mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
        writeFileSync(target, file.bytes, { mode: file.mode });
    }
    return files.length;
}
