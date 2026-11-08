/*
 * pat.js -- personal access tokens, the credential a terminal holds.
 *
 * Prompt 36's CLI needs an identity that is not a browser cookie:
 * `forge login` stores one of these in ~/.forge/config.json and sends it as
 * `Authorization: Bearer`. server/auth.js is what reads it; this file is the
 * only place one is created, checked or destroyed.
 *
 * STORED AS A HASH, NOT ENCRYPTED, AND THAT IS A DELIBERATE DIVERGENCE FROM
 * server/github-tokens.js.
 *
 * That file encrypts because it must RECOVER GitHub's token to call GitHub.
 * We never need to recover one of ours -- only to verify a token somebody
 * presents -- so the record holds `sha256(token)` as its filename and the
 * token appears nowhere. Three consequences, all of them wanted:
 *
 *   1. A stolen state/ directory is worth nothing, with or without a key.
 *   2. There is no key to configure. Making this depend on
 *      RETROFORGE_TOKEN_KEY would mean `forge login` did not work on a clean
 *      checkout -- which is exactly the machine Prompt 36's done-when
 *      describes ("a machine with ONLY Node installed").
 *   3. A lost token cannot be recovered, only replaced. That is the correct
 *      behaviour for a credential and it is what `forge login` does.
 *
 * NO CONSTANT-TIME COMPARE, because there is no comparison. A presented token
 * is hashed and the hash names a file; the lookup is the check. There is no
 * stored secret being compared byte by byte, so there is no comparison whose
 * duration could leak one -- and a timing signal on `existsSync` would only
 * reveal whether a token the caller already holds is known.
 *
 * REVOCATION LEAVES A TOMBSTONE, which is the difference between a useful
 * error and a shrug. Deleting the record would make a revoked token
 * indistinguishable from a mistyped one, and "unknown token" sends somebody
 * looking for a typo when the truth is that they ran `forge logout`. So
 * `revoke` stamps `revokedAt` and keeps the record -- which still contains no
 * token, just the hash that was already its name. Tombstones are pruned when
 * they pass TOMBSTONE_TTL_S, after which "revoked" and "unknown" are the same
 * useful answer anyway.
 *
 * THERE IS NO lastUsedAt, on purpose. It would be the only field that had to
 * be written during a GET, which puts a disk write on the authentication path
 * of every request and makes a read-only state/ directory into an outage. A
 * label and a creation date are enough to tell two tokens apart.
 */

import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

import { ensureSecretDir, writeSecretFile } from './secret-file.js';

export class PatError extends Error {}

/** Where records live, relative to the repo root. Gitignored with `state`. */
export const PAT_DIR = join('state', 'tokens');

/*
 * The three scopes Prompt 36 names, and nothing else.
 *
 * Frozen and closed. An UNKNOWN scope is refused rather than ignored, which
 * is server/limits.js's rule and holds here for its reason: the realistic
 * unknown scope is a misspelling of a real one ("publsh"), and ignoring it
 * mints a token that looks granted and silently is not.
 */
export const PAT_SCOPES = Object.freeze(['forge', 'build', 'publish']);

/*
 * A recognisable prefix, so a token that leaks into a log, a paste or a
 * repository can be FOUND. 32 bytes base64url is the secret; the prefix
 * carries no entropy and is not expected to.
 */
export const PAT_PREFIX = 'rf_pat_';
const PAT_SECRET_BYTES = 32;

/* base64url of 32 bytes is 43 characters with no padding. Matched exactly, so
 * a truncated paste is "malformed" rather than "unknown" -- a different thing
 * to be told. */
const PAT_PATTERN = new RegExp(`^${PAT_PREFIX}[A-Za-z0-9_-]{43}$`);

/** How much of the hash names a token to a human. Not a secret; see the header. */
export const PAT_ID_CHARS = 12;

/* The record shape. Checked for exact equality like github-tokens.js's, so a
 * document from a future shape is refused with a sentence rather than
 * misparsed into a wrong set of scopes. */
const RECORD_VERSION = 1;

/* Thirty days. After that a revoked token and an unknown one deserve the same
 * answer, and keeping the tombstone only grows a directory. */
const TOMBSTONE_TTL_S = 30 * 24 * 60 * 60;

/** Every refusal this module can produce, as a stable code. See auth.js. */
export const PAT_CODES = Object.freeze({
    MALFORMED: 'token_malformed',
    UNKNOWN: 'token_unknown',
    REVOKED: 'token_revoked',
    EXPIRED: 'token_expired',
    UNREADABLE: 'token_unreadable',
});

const sha256 = (value) => createHash('sha256').update(value).digest('hex');

/**
 * The scopes asked for, validated, or an error naming what was wrong.
 *
 * Pure, so a test can exercise every refusal without a filesystem. An empty
 * request is refused too: a token with no scopes can do nothing, and minting
 * one is far more likely to be a caller that forgot to pass them than an
 * intention.
 *
 * @param {unknown} raw
 * @returns {string[]} the requested scopes, deduplicated, in PAT_SCOPES order
 */
export function parseScopes(raw) {
    if (!Array.isArray(raw)) {
        throw new PatError(
            `scopes must be an array of ${PAT_SCOPES.join(', ')}; `
            + `got ${JSON.stringify(raw)}`,
        );
    }
    const unknown = raw.filter((scope) => !PAT_SCOPES.includes(scope));
    if (unknown.length > 0) {
        throw new PatError(
            `unknown ${unknown.length === 1 ? 'scope' : 'scopes'} `
            + `${unknown.map((scope) => JSON.stringify(scope)).join(', ')}. `
            + 'A misspelled scope is a permission that never applies. '
            + `Expected: ${PAT_SCOPES.join(', ')}.`,
        );
    }
    /* Returned in PAT_SCOPES order rather than the caller's, so two tokens
     * granted the same permissions compare equal however they were asked
     * for. */
    const asked = PAT_SCOPES.filter((scope) => raw.includes(scope));
    if (asked.length === 0) {
        throw new PatError(
            `a token needs at least one scope: ${PAT_SCOPES.join(', ')}`,
        );
    }
    return asked;
}

/** Does this set of granted scopes include the one being asked for? */
export function hasScope(scopes, wanted) {
    return Array.isArray(scopes) && scopes.includes(wanted);
}

/**
 * Is this even shaped like one of ours?
 *
 * Checked before anything touches the filesystem, so a header full of
 * somebody else's bearer token never becomes a path.
 */
export function looksLikePat(token) {
    return typeof token === 'string' && PAT_PATTERN.test(token);
}

/**
 * The token store.
 *
 * `now` is injectable for the same reason it is everywhere else here: expiry
 * and tombstone pruning are both about time, and a test should not have to
 * wait thirty days to exercise one.
 *
 * @param {{dir: string, now?: () => Date}} options
 */
export function createPatStore({ dir, now = () => new Date() }) {
    if (typeof dir !== 'string' || dir === '') {
        throw new PatError('a directory to keep token records in is required');
    }

    const fileFor = (hash) => join(dir, `${hash}.json`);
    const iso = () => now().toISOString();
    const seconds = () => Math.floor(now().getTime() / 1000);

    function readRecord(file) {
        let record;
        try {
            record = JSON.parse(readFileSync(file, 'utf8'));
        } catch (cause) {
            throw new PatError(`a token record is unreadable: ${cause.message}`);
        }
        if (record?.v !== RECORD_VERSION) {
            throw new PatError(
                `a token record is version ${record?.v}, not ${RECORD_VERSION}`,
            );
        }
        return record;
    }

    /** Everything a page or a CLI may know about a record: not the token. */
    const describe = (record) => ({
        id: record.id,
        owner: record.owner,
        scopes: record.scopes,
        label: record.label,
        createdAt: record.createdAt,
        expiresAt: record.expiresAt ?? null,
        revokedAt: record.revokedAt ?? null,
    });

    function write(record) {
        ensureSecretDir(dir);
        writeSecretFile(fileFor(record.hash), `${JSON.stringify(record, null, 2)}\n`);
    }

    /*
     * Drops tombstones that have aged out. Called from mint rather than on a
     * timer: it is the only operation that is already writing, already rare,
     * and already touching this directory, so the pruning costs nothing that
     * a reader would notice.
     *
     * A record this cannot parse is LEFT ALONE. Deleting a file because it
     * failed to parse would turn a reporting bug into data loss, and `verify`
     * already refuses such a record by name.
     */
    function prune() {
        if (!existsSync(dir)) {
            return 0;
        }
        const cutoff = seconds() - TOMBSTONE_TTL_S;
        let dropped = 0;
        for (const name of readdirSync(dir)) {
            if (!name.endsWith('.json')) {
                continue;
            }
            let record;
            try {
                record = readRecord(join(dir, name));
            } catch {
                continue;
            }
            if (!record.revokedAt) {
                continue;
            }
            if (Math.floor(Date.parse(record.revokedAt) / 1000) < cutoff) {
                unlinkSync(join(dir, name));
                dropped += 1;
            }
        }
        return dropped;
    }

    /**
     * Mints a token. The returned string is the ONLY time it exists.
     *
     * @param {string} owner
     * @param {{scopes: string[], label?: string, ttlS?: number|null}} options
     * @returns {{token: string, record: object}}
     */
    function mint(owner, { scopes, label = null, ttlS = null } = {}) {
        if (typeof owner !== 'string' || owner === '') {
            throw new PatError('an owner id is required to mint a token');
        }
        const granted = parseScopes(scopes);
        if (ttlS !== null && (!Number.isInteger(ttlS) || ttlS < 1)) {
            throw new PatError(
                `a token lifetime must be a positive whole number of seconds; got ${JSON.stringify(ttlS)}`,
            );
        }

        prune();

        const token = `${PAT_PREFIX}${randomBytes(PAT_SECRET_BYTES).toString('base64url')}`;
        const hash = sha256(token);
        const record = {
            v: RECORD_VERSION,
            /* The hash is the filename AND a field. The field is what makes a
             * record self-describing after somebody has copied it out of the
             * directory it was named by. */
            hash,
            id: hash.slice(0, PAT_ID_CHARS),
            owner,
            scopes: granted,
            label: typeof label === 'string' && label !== '' ? label : null,
            createdAt: iso(),
            expiresAt: ttlS === null
                ? null
                : new Date((seconds() + ttlS) * 1000).toISOString(),
            revokedAt: null,
        };
        write(record);
        return { token, record: describe(record) };
    }

    /**
     * Who is this token, or why it is nobody.
     *
     * Never throws for an untrusted input -- the header is attacker-controlled
     * and a 500 on a malformed one would be a denial of service with extra
     * steps. Returns `{ok: false, code}` with a code from PAT_CODES, so the
     * caller can say which of five different things went wrong.
     *
     * @param {unknown} token
     */
    function verify(token) {
        if (!looksLikePat(token)) {
            return { ok: false, code: PAT_CODES.MALFORMED };
        }
        const file = fileFor(sha256(token));
        if (!existsSync(file)) {
            return { ok: false, code: PAT_CODES.UNKNOWN };
        }

        let record;
        try {
            record = readRecord(file);
        } catch {
            /*
             * A record that will not parse is reported as its own thing
             * rather than as "unknown". The two are different facts: one
             * means "no such token", the other means somebody edited or
             * truncated a file in state/tokens/, which is the single most
             * useful signal this module can produce and must not be
             * discarded to make an error message go away.
             */
            return { ok: false, code: PAT_CODES.UNREADABLE };
        }

        if (record.revokedAt) {
            return { ok: false, code: PAT_CODES.REVOKED };
        }
        if (record.expiresAt && Date.parse(record.expiresAt) <= now().getTime()) {
            return { ok: false, code: PAT_CODES.EXPIRED };
        }
        return {
            ok: true,
            owner: record.owner,
            scopes: record.scopes,
            id: record.id,
        };
    }

    /** This owner's tokens, newest first, without the ones that aged out. */
    function list(owner) {
        if (!existsSync(dir)) {
            return [];
        }
        const rows = [];
        for (const name of readdirSync(dir)) {
            if (!name.endsWith('.json')) {
                continue;
            }
            let record;
            try {
                record = readRecord(join(dir, name));
            } catch {
                /* Reported by `verify` when it is presented; a listing is not
                 * the place to raise somebody else's broken file. */
                continue;
            }
            if (record.owner === owner) {
                rows.push(describe(record));
            }
        }
        return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }

    /**
     * Revokes the token itself -- what `forge logout` calls.
     *
     * Returns the record it tombstoned, or null if there was nothing to
     * revoke. Revoking an already-revoked token is not an error: `forge
     * logout` run twice should say the same thing both times.
     */
    function revoke(token) {
        if (!looksLikePat(token)) {
            return null;
        }
        const file = fileFor(sha256(token));
        if (!existsSync(file)) {
            return null;
        }
        let record;
        try {
            record = readRecord(file);
        } catch {
            return null;
        }
        if (record.revokedAt) {
            return describe(record);
        }
        const tombstone = { ...record, revokedAt: iso() };
        write(tombstone);
        return describe(tombstone);
    }

    /**
     * Revokes one of this owner's tokens by its id.
     *
     * OWNER-SCOPED, and the id alone is deliberately not enough. An id is a
     * prefix of a hash and appears in a listing, so a route that revoked by
     * id alone would let anybody who had seen one cancel somebody else's
     * terminal.
     */
    function revokeById(owner, id) {
        const record = findByOwnerAndId(owner, id);
        if (!record) {
            return null;
        }
        if (record.revokedAt) {
            return describe(record);
        }
        const tombstone = { ...record, revokedAt: iso() };
        write(tombstone);
        return describe(tombstone);
    }

    /*
     * The whole record behind an id, for this owner only.
     *
     * A scan rather than an index: verify() is the hot path and gets an O(1)
     * filename out of the token itself, so the only callers here are listing
     * and revoke-by-id, which happen when a person is at a keyboard. The
     * filename starts with the id, so the scan reads at most one file.
     */
    function findByOwnerAndId(owner, id) {
        if (typeof owner !== 'string' || owner === ''
            || typeof id !== 'string' || id === '' || !existsSync(dir)) {
            return null;
        }
        for (const name of readdirSync(dir)) {
            if (!name.endsWith('.json') || !name.startsWith(id)) {
                continue;
            }
            let record;
            try {
                record = readRecord(join(dir, name));
            } catch {
                continue;
            }
            if (record.owner === owner && record.id === id) {
                return record;
            }
        }
        return null;
    }

    return { mint, verify, list, revoke, revokeById, prune };
}
