/*
 * github-tokens.js -- the one place a GitHub access token is ever at rest.
 *
 * Prompt 32's constraint is "store tokens server-side encrypted, never in
 * game.json". The second half of that is already structurally true and needs
 * no code here: forge/game-json.js writes through a thirteen-key
 * `JSON.stringify` replacer array, so a fourteenth key is not rejected at
 * runtime -- it is silently unrepresentable. test/server/github.test.js
 * asserts that rather than trusting it.
 *
 * This file is the first half. It is small on purpose: every token that exists
 * goes through `save` and comes back through `load`, so there is exactly one
 * piece of code to get right and exactly one to audit.
 *
 * AES-256-GCM, AND THE AAD IS NOT DECORATION.
 *
 * The owner id is passed as additional authenticated data, which means a
 * record cannot be moved between users. Without it, anybody who can write to
 * state/connections/ could copy user A's file over user B's filename and user
 * B's next task would run with A's token against A's private repositories --
 * a privilege escalation that no amount of correct encryption would catch,
 * because the ciphertext is perfectly valid. It is just filed under the wrong
 * name. With the owner bound in, that record fails to decrypt.
 *
 * A SEPARATE KEY FROM SESSION_SECRET, deliberately.
 *
 * Deriving this from SESSION_SECRET would mean one fewer thing to configure,
 * and .env.example is why that is wrong: it documents rotating SESSION_SECRET
 * as "how you revoke every session". Rotating a cookie signing key is a
 * routine, recoverable act -- everybody signs in again. If that same rotation
 * also made every stored token undecryptable, a routine act would quietly
 * break every connected repository, and the error would surface much later as
 * "my task failed" rather than as "you rotated a key".
 *
 * NO PLAINTEXT FALLBACK. With no key configured there is no store, and
 * server/github.js answers the connect routes with a named refusal the way
 * server/auth.js does for sign-in. A store that wrote plaintext when
 * misconfigured would be the worst possible failure mode: it works, so nobody
 * notices.
 */

import {
    createCipheriv,
    createDecipheriv,
    createHash,
    randomBytes,
} from 'node:crypto';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

import { ensureSecretDir, writeSecretFile } from './secret-file.js';

export class TokenStoreError extends Error {}

/** The environment variable that turns connecting on. See parseTokenKey. */
export const KEY_ENV = 'RETROFORGE_TOKEN_KEY';

/* AES-256 wants 32 bytes; GCM's standard nonce is 12. Both are named rather
 * than inlined because the checks below compare against them. */
const KEY_BYTES = 32;
const IV_BYTES = 12;

/*
 * GCM's full tag, PINNED rather than taken from the record.
 *
 * Node accepts a 4-, 8-, or 12-to-16-byte authentication tag and verifies
 * whatever length it is handed, so a record carrying a deliberately
 * truncated tag passes a check exponentially weaker than the one it looks
 * like. Added in Prompt 37, flagged by semgrep's `gcm-no-tag-length` while
 * server/byok.js was being written against this file as the model -- the
 * fix belongs in both or the pattern propagates the gap.
 */
const TAG_BYTES = 16;

/* The record format. Bumped if the shape changes, so an old file is refused
 * with a sentence rather than misparsed into a wrong token. */
const RECORD_VERSION = 1;

/**
 * Turns the configured hex string into a key, or explains why it cannot.
 *
 * Returns null for "not configured", which is a normal state and not an
 * error -- a clean checkout has no key and connecting is simply unavailable.
 * Throws for "configured WRONGLY", which is an operator mistake that must not
 * be rounded down to "unavailable": a typo'd key would otherwise look exactly
 * like not having set one, and the operator would go looking in the wrong
 * place.
 */
export function parseTokenKey(raw) {
    if (raw === undefined || raw === null || String(raw).trim() === '') {
        return null;
    }
    const hex = String(raw).trim();
    if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length !== KEY_BYTES * 2) {
        throw new TokenStoreError(
            `${KEY_ENV} must be ${KEY_BYTES * 2} hex characters (${KEY_BYTES} bytes); `
            + `got ${hex.length} character(s). Generate one with:\n`
            + '    node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"',
        );
    }
    return Buffer.from(hex, 'hex');
}

/*
 * The atomic 0600 write MOVED to server/secret-file.js in Prompt 36, which
 * added a second kind of credential at rest and so a second caller.
 *
 * The objection this comment used to raise was to a mode ARGUMENT -- "passing
 * a mode would put the decision at every call site, where forgetting it is
 * silent" -- and it is still right. `writeSecretFile` takes no mode: it
 * always writes 0600, so there is nothing at a call site to forget, and
 * forge/game-json.js's world-readable writer is still a separate function
 * for exactly the reason given here. See that file's header.
 */

/**
 * The token store.
 *
 * @param {{dir: string, key: Buffer}} options
 */
export function createTokenStore({ dir, key, now = () => new Date() }) {
    if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) {
        throw new TokenStoreError(
            `a ${KEY_BYTES}-byte key is required -- pass the result of parseTokenKey`,
        );
    }
    if (typeof dir !== 'string' || dir === '') {
        throw new TokenStoreError('a directory to keep records in is required');
    }

    /*
     * The filename is a hash, for two reasons. An owner id contains a colon
     * ("github:1234") and arbitrary provider text, so using it directly makes
     * a path out of attacker-adjacent input; and a directory listing of
     * state/connections/ then reveals exactly which GitHub accounts use this
     * instance, which is not something an operator's backup tarball needs to
     * carry.
     */
    const fileFor = (owner) => {
        if (typeof owner !== 'string' || owner === '') {
            throw new TokenStoreError('an owner id is required');
        }
        const digest = createHash('sha256').update(owner).digest('hex');
        return join(dir, `${digest}.json`);
    };

    function save(owner, token, { login = null, scope = null, repo = null } = {}) {
        if (typeof token !== 'string' || token === '') {
            throw new TokenStoreError('refusing to store an empty token');
        }
        ensureSecretDir(dir);

        const iv = randomBytes(IV_BYTES);
        const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
        /* The owner, bound in. See the header -- this is what stops a record
         * being filed under somebody else's name. */
        cipher.setAAD(Buffer.from(owner, 'utf8'));
        const ciphertext = Buffer.concat([
            cipher.update(token, 'utf8'),
            cipher.final(),
        ]);

        writeSecretFile(fileFor(owner), `${JSON.stringify({
            v: RECORD_VERSION,
            owner,
            iv: iv.toString('base64'),
            tag: cipher.getAuthTag().toString('base64'),
            ciphertext: ciphertext.toString('base64'),
            /* Metadata, in the clear on purpose: none of it is secret, and a
             * page needs to say "connected as octocat" without decrypting
             * anything. */
            login,
            scope,
            repo,
            connectedAt: now().toISOString(),
        }, null, 2)}\n`);
    }

    /** The whole record including the decrypted token, or null if there is none. */
    function load(owner) {
        const file = fileFor(owner);
        if (!existsSync(file)) {
            return null;
        }

        let record;
        try {
            record = JSON.parse(readFileSync(file, 'utf8'));
        } catch (cause) {
            throw new TokenStoreError(`the stored connection for ${owner} is unreadable: ${cause.message}`);
        }
        if (record?.v !== RECORD_VERSION) {
            throw new TokenStoreError(
                `the stored connection for ${owner} is version ${record?.v}, not ${RECORD_VERSION}`,
            );
        }

        /*
         * EVERY failure here throws rather than returning null.
         *
         * "No connection" and "a connection that will not decrypt" are
         * different facts and must not collapse into one. Returning null for a
         * tampered record would send the user round the connect flow again and
         * leave the tampering unreported -- the single most useful signal this
         * file can produce, discarded to make an error message go away.
         */
        let token;
        try {
            const tag = Buffer.from(record.tag, 'base64');
            if (tag.length !== TAG_BYTES) {
                throw new Error(
                    `the authentication tag is ${tag.length} bytes, not ${TAG_BYTES}`,
                );
            }
            const decipher = createDecipheriv(
                'aes-256-gcm', key, Buffer.from(record.iv, 'base64'),
                { authTagLength: TAG_BYTES },
            );
            decipher.setAAD(Buffer.from(owner, 'utf8'));
            decipher.setAuthTag(tag);
            token = Buffer.concat([
                decipher.update(Buffer.from(record.ciphertext, 'base64')),
                decipher.final(),
            ]).toString('utf8');
        } catch (cause) {
            throw new TokenStoreError(
                `the stored connection for ${owner} failed to decrypt (${cause.message}). `
                + 'Either RETROFORGE_TOKEN_KEY changed, or the record was altered. '
                + 'Disconnect and connect again.',
            );
        }

        return {
            token,
            login: record.login ?? null,
            scope: record.scope ?? null,
            repo: record.repo ?? null,
            connectedAt: record.connectedAt ?? null,
        };
    }

    /**
     * What a page may know: everything except the token.
     *
     * A separate function rather than a flag on `load`, so a route that wants
     * display data cannot accidentally hold a token. The token is reachable
     * only by asking for it by name.
     */
    function connection(owner) {
        let record;
        try {
            record = load(owner);
        } catch (cause) {
            /* A broken record is still a connection the user should be told
             * about, and told how to clear -- so this reports rather than
             * throwing into a page render. */
            return { connected: false, broken: true, error: cause.message };
        }
        if (!record) {
            return { connected: false, broken: false };
        }
        return {
            connected: true,
            broken: false,
            login: record.login,
            scope: record.scope,
            repo: record.repo,
            connectedAt: record.connectedAt,
        };
    }

    /** Forgets the record. True if there was one. */
    function forget(owner) {
        const file = fileFor(owner);
        if (!existsSync(file)) {
            return false;
        }
        unlinkSync(file);
        return true;
    }

    return { save, load, connection, forget };
}
