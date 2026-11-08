/*
 * secret-file.js -- writing a credential to disk so that 0600 actually holds.
 *
 * ONE COPY, AND THE MODE IS NOT A PARAMETER.
 *
 * This was private to server/github-tokens.js, whose comment refused to share
 * it and gave a good reason: "the 0600 is the entire reason this one exists,
 * and game.json is meant to be world-readable. Exporting a shared helper and
 * passing a mode would put the decision at every call site, where forgetting
 * it is silent."
 *
 * That reasoning is about a mode ARGUMENT, and it still stands -- there is no
 * mode argument here. Prompt 36 adds a second kind of credential at rest
 * (personal access tokens, state/tokens/), and the choice was between a second
 * hand-copied 0600 write or one helper that cannot be called wrongly. A
 * function named writeSecretFile that always writes 0600 has no decision to
 * forget; two copies of an atomic write have two places to get fsync, the
 * rename and the cleanup right. So it moved here and github-tokens.js imports
 * it, which also means there is exactly one piece of code to audit.
 *
 * `wx`, NOT `w`, AND THAT IS THE ONE BEHAVIOUR CHANGE.
 *
 * openSync(path, 'w', mode) applies the mode only when it CREATES the file.
 * Against a temp file that already exists -- a crashed process that held the
 * same pid, or anything else that got there first -- it opens the existing
 * inode and the mode argument is silently ignored, which is precisely the
 * failure this module exists to prevent: a credential written through a
 * 0600 call into a 0644 file. `wx` refuses to open anything that already
 * exists, and the name carries 12 random bytes as well as the pid so that
 * refusal is not a thing a caller ever has to handle.
 *
 * Deliberately NOT shared with forge/game-json.js's writeAtomically: that one
 * writes a record meant to be read by anybody, and the two differing by a mode
 * is the whole point of them being two functions.
 */

import {
    closeSync,
    fsyncSync,
    mkdirSync,
    openSync,
    renameSync,
    unlinkSync,
    writeFileSync,
} from 'node:fs';
import { randomBytes } from 'node:crypto';

/** Owner-only, for a file holding a credential. Not configurable. */
export const SECRET_FILE_MODE = 0o600;

/** Owner-only, for the directory such files live in. Not configurable. */
export const SECRET_DIR_MODE = 0o700;

/**
 * Makes a directory for secrets, owner-only.
 *
 * Separate from the write because a store creates its directory once and
 * writes into it many times, and because `recursive: true` applies the mode
 * to every level it creates -- which is what keeps state/ itself from being
 * world-readable on a fresh checkout.
 *
 * @param {string} dir
 */
export function ensureSecretDir(dir) {
    mkdirSync(dir, { recursive: true, mode: SECRET_DIR_MODE });
}

/**
 * Writes `body` to `target` atomically, owner-readable only.
 *
 * fsync before the rename, because a rename can land before the data does:
 * the failure mode without it is a file that exists, is named correctly, and
 * is empty or half a JSON document -- which every reader here reports as a
 * tampered or unreadable record rather than as a lost write.
 *
 * @param {string} target
 * @param {string|Buffer} body
 */
export function writeSecretFile(target, body) {
    const tmp = `${target}.${process.pid}.${randomBytes(12).toString('hex')}.tmp`;
    try {
        const fd = openSync(tmp, 'wx', SECRET_FILE_MODE);
        try {
            writeFileSync(fd, body);
            fsyncSync(fd);
        } finally {
            closeSync(fd);
        }
        renameSync(tmp, target);
    } catch (cause) {
        try {
            unlinkSync(tmp);
        } catch {
            /* The open may never have succeeded; `cause` is the useful error. */
        }
        throw cause;
    }
}
