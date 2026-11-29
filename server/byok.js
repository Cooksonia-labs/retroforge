/*
 * byok.js -- a user's own Anthropic key, encrypted at rest.
 *
 * Prompt 37's second half is pricing. A forge run costs real Claude tokens
 * on the house key, so the free tier is small and capped; somebody who wants
 * more brings their own key and their runs bill to them instead. This file
 * is where that key lives.
 *
 * IT IS THE THIRD CREDENTIAL AT REST IN THIS REPO AND IT COPIES THE SECOND.
 * server/github-tokens.js encrypts GitHub access tokens with AES-256-GCM
 * under RETROFORGE_TOKEN_KEY, binds the owner in as AAD, and writes through
 * server/secret-file.js's 0600 atomic writer. Every one of those decisions
 * applies here unchanged and none of them is re-argued below -- read that
 * file's header for the reasoning, particularly the AAD one, which is the
 * difference between a record that is merely encrypted and a record that
 * cannot be filed under somebody else's name.
 *
 * (secret-file.js was extracted in Prompt 36 *because* a second kind of
 * credential arrived. This is the case it was generalised for.)
 *
 * WHAT IS DIFFERENT, AND WHY:
 *
 * - **The key is VERIFIED BY BEING USED, once, before it is stored.** A
 *   shape check -- "starts with sk-ant-, long enough" -- would accept a
 *   revoked key, a key for a different vendor, or a key with no credit, and
 *   the user would find out twenty minutes into a forge that failed. Worse,
 *   the server would have recorded that run as `byok` while the agent
 *   actually fell back to nothing and the run simply died. One request now
 *   is cheaper than that for everybody.
 *
 * - **There is NO plaintext fallback, and an unset key is a refusal rather
 *   than a degradation.** The same posture .env.example argues for GitHub
 *   tokens: "a token store that degraded to cleartext when misconfigured
 *   would be the worst failure mode available, because it would appear to
 *   work."
 *
 * - **The key is never returned, logged, or put in argv.** `load()` is the
 *   only way to reach the value and the only caller is the spawn in
 *   server/queue.js, which puts it in the child's ENVIRONMENT. Argv would
 *   put it in `ps` and in the command line forge/exec.js logs, where
 *   redactInstructions covers only the instructions. `describe()` exists as
 *   a separate function so a display route cannot accidentally hold one --
 *   github-tokens.js:223 splits `connection()` from `load()` for exactly
 *   this reason.
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { ensureSecretDir, writeSecretFile } from './secret-file.js';

export class ByokError extends Error {
    constructor(message, { status = 400 } = {}) {
        super(message);
        this.status = status;
    }
}

/** The same key that encrypts GitHub tokens. See .env.example. */
export const KEY_ENV = 'RETROFORGE_TOKEN_KEY';

const KEY_BYTES = 32;
const IV_BYTES = 12;

/*
 * GCM's full tag, and it is PINNED rather than inferred from the record.
 *
 * Node accepts a 4-, 8-, or 12-to-16-byte authentication tag and verifies
 * whatever length it is handed. A record carrying a deliberately truncated
 * tag therefore passes a check that is exponentially weaker than the one it
 * looks like -- four bytes is a one-in-four-billion forgery, which is a
 * number an attacker with a loop can reach. Pinning the length means a
 * short tag is refused outright instead of being verified leniently.
 *
 * Flagged by semgrep's `gcm-no-tag-length` while this file was being
 * written. server/github-tokens.js had the same gap and is fixed in the
 * same commit: copying the pattern without the fix would have left two.
 */
const TAG_BYTES = 16;
const RECORD_VERSION = 1;

/** Where the records live, relative to the repo root. */
export const BYOK_DIR = join('state', 'keys');

/*
 * The model the one verification call uses.
 *
 * NOT a new model id: forge/exec.js:119 already pins `claude-haiku-4-5` as
 * DEFAULT_GATE_MODEL for the content gate, which is the cheapest call this
 * repo makes. Re-using it means there is one place to change when the
 * cheapest model changes, and the verification costs the user a fraction of
 * a cent on their own key -- which is the right person to charge for
 * checking their own credential.
 */
export const VERIFY_MODEL = 'claude-haiku-4-5';

/** Anthropic's own version header. Required; the API refuses without it. */
const ANTHROPIC_VERSION = '2023-06-01';

/**
 * How much of a key may be shown back.
 *
 * Four characters. Enough to tell two keys apart in a list -- which is the
 * only thing a hint is for -- and not enough to be worth having. The PREFIX
 * is deliberately not shown: `sk-ant-api03-` is the same for everybody, so
 * it would add length without adding information, and a longer-looking hint
 * invites treating it as sensitive.
 */
const HINT_CHARS = 4;

/**
 * Turns the configured hex string into a key, or null if there is none.
 *
 * Identical rules to github-tokens.js:parseTokenKey and deliberately a
 * separate function rather than an import, so that this module can be read
 * and tested without the GitHub half. Both throw on a key that is configured
 * WRONGLY, because a typo must not be rounded down to "not configured" --
 * the operator would go looking in the wrong place.
 */
export function parseTokenKey(raw) {
    if (raw === undefined || raw === null || String(raw).trim() === '') {
        return null;
    }
    const hex = String(raw).trim();
    if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length !== KEY_BYTES * 2) {
        throw new ByokError(
            `${KEY_ENV} must be ${KEY_BYTES * 2} hex characters (${KEY_BYTES} bytes); `
            + `got ${hex.length} character(s). Generate one with:\n`
            + '    node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"',
            { status: 500 },
        );
    }
    return Buffer.from(hex, 'hex');
}

/**
 * The last four characters of a key, for telling two of them apart.
 *
 * Exported so the test can assert the hint is a SUFFIX rather than a prefix.
 */
export function hintFor(apiKey) {
    return typeof apiKey === 'string' && apiKey.length >= HINT_CHARS
        ? apiKey.slice(-HINT_CHARS)
        : null;
}

/**
 * Spends one token on the user's key to find out whether it works.
 *
 * Returns `{ok: true}` or `{ok: false, status, message}`. It does NOT throw
 * on a refusal: "your key was rejected" is an answer, not a server fault,
 * and the caller turns it into a 400 the user can act on.
 *
 * A 401 or 403 is the key being no good. Anything else -- a 429, a 500, a
 * socket error -- is Anthropic being unavailable, and that is reported as
 * such rather than as "your key is bad", because telling somebody to replace
 * a working credential is a worse failure than making them try again.
 */
export async function verifyAnthropicKey(apiKey, { fetchImpl = fetch } = {}) {
    let response;
    try {
        response = await fetchImpl('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                'anthropic-version': ANTHROPIC_VERSION,
                'x-api-key': apiKey,
            },
            body: JSON.stringify({
                model: VERIFY_MODEL,
                max_tokens: 1,
                messages: [{ role: 'user', content: 'hi' }],
            }),
        });
    } catch (cause) {
        return {
            ok: false,
            status: 0,
            message: `Anthropic could not be reached to check that key: ${cause.message}. `
                + 'Nothing was stored; try again.',
        };
    }

    if (response.ok) {
        return { ok: true };
    }
    if (response.status === 401 || response.status === 403) {
        return {
            ok: false,
            status: response.status,
            message: 'Anthropic rejected that key. Check it at '
                + 'https://console.anthropic.com/settings/keys -- it may have been '
                + 'revoked, or copied with a character missing.',
        };
    }
    /*
     * A 400 is OUR request being wrong, not their key -- and the first
     * version of this said the opposite.
     *
     * It read "the usual cause is a key from a different provider", which was
     * a guess, and the guess was wrong. Measured against the real API on
     * 2026-11-13, every bad key shape answers 401:
     *
     *     sk-proj-...            (an OpenAI-shaped key)  -> 401
     *     not-a-key-at-all                               -> 401
     *     sk-ant-api03-wrong...  (right prefix, invalid)  -> 401
     *
     * So a 400 means the BODY was refused -- a model id that no longer
     * exists, most likely, since VERIFY_MODEL is pinned here and Anthropic
     * retires models. Telling a user their key is from the wrong provider
     * when the real problem is this file's model constant would send them to
     * rotate a perfectly good credential.
     */
    if (response.status === 400) {
        return {
            ok: false,
            status: 400,
            message: 'Anthropic refused the request this server used to check that key, '
                + `which is a problem here rather than with the key: the \`${VERIFY_MODEL}\` `
                + 'model may have been retired. Nothing was stored.',
        };
    }
    return {
        ok: false,
        status: response.status,
        message: `Anthropic answered ${response.status} when checking that key, which is `
            + 'a problem at their end rather than with the key. Nothing was stored; '
            + 'try again shortly.',
    };
}

/**
 * The store.
 *
 * `verify` is injectable for the reason every other dependency in this repo
 * is: a test must be able to exercise both answers without a network or a
 * real credential. There is deliberately no environment variable that can
 * select a stub -- server/index.js builds the real one or none at all, the
 * same arrangement server/app.js describes for the auth provider.
 *
 * @param {{dir: string, key: Buffer, now?: Function, verify?: Function}} options
 */
export function createByokStore({
    dir, key, now = () => new Date(), verify = verifyAnthropicKey,
}) {
    if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) {
        throw new ByokError(
            `a ${KEY_BYTES}-byte key is required -- pass the result of parseTokenKey`,
            { status: 500 },
        );
    }
    if (typeof dir !== 'string' || dir === '') {
        throw new ByokError('a directory to keep records in is required', { status: 500 });
    }

    /* A hash, for the two reasons github-tokens.js:119 gives: an owner id
     * contains a colon and arbitrary provider text, and a directory listing
     * would otherwise name every account on the instance. */
    const fileFor = (owner) => {
        if (typeof owner !== 'string' || owner === '') {
            throw new ByokError('an owner id is required', { status: 500 });
        }
        return join(dir, `${createHash('sha256').update(owner).digest('hex')}.json`);
    };

    function readRecord(owner) {
        const file = fileFor(owner);
        if (!existsSync(file)) {
            return null;
        }
        let record;
        try {
            record = JSON.parse(readFileSync(file, 'utf8'));
        } catch (cause) {
            throw new ByokError(
                `the stored API key for ${owner} is unreadable: ${cause.message}`,
                { status: 500 },
            );
        }
        if (record?.v !== RECORD_VERSION) {
            throw new ByokError(
                `the stored API key for ${owner} is version ${record?.v}, not ${RECORD_VERSION}`,
                { status: 500 },
            );
        }
        return record;
    }

    /**
     * Checks a key and stores it, or says why not.
     *
     * The order is the whole point: VERIFY FIRST, and write nothing if the
     * check fails. A store-then-check would leave a rejected key on disk for
     * the next forge to pick up.
     */
    async function save(owner, apiKey) {
        if (typeof apiKey !== 'string' || apiKey.trim() === '') {
            throw new ByokError('an API key is required');
        }
        const trimmed = apiKey.trim();

        const verdict = await verify(trimmed);
        if (!verdict.ok) {
            throw new ByokError(verdict.message, { status: 400 });
        }

        ensureSecretDir(dir);
        const iv = randomBytes(IV_BYTES);
        const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
        cipher.setAAD(Buffer.from(owner, 'utf8'));
        const ciphertext = Buffer.concat([
            cipher.update(trimmed, 'utf8'),
            cipher.final(),
        ]);

        const addedAt = now().toISOString();
        writeSecretFile(fileFor(owner), `${JSON.stringify({
            v: RECORD_VERSION,
            owner,
            iv: iv.toString('base64'),
            tag: cipher.getAuthTag().toString('base64'),
            ciphertext: ciphertext.toString('base64'),
            /* In the clear on purpose: neither is secret, and `describe` has
             * to answer without decrypting anything. */
            hint: hintFor(trimmed),
            addedAt,
        }, null, 2)}\n`);

        return { byok: true, keyHint: hintFor(trimmed), addedAt };
    }

    /**
     * The key itself. The ONLY way to reach it, and one caller: the spawn.
     *
     * Every failure throws rather than returning null, for github-tokens.js's
     * reason: "no key" and "a key that will not decrypt" are different facts
     * and must not collapse into one. Returning null for a tampered record
     * would silently put the run back on the house key -- which is to say, it
     * would bill the operator for a run the user was supposed to pay for, and
     * report nothing.
     */
    function load(owner) {
        const record = readRecord(owner);
        if (record === null) {
            return null;
        }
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
            return Buffer.concat([
                decipher.update(Buffer.from(record.ciphertext, 'base64')),
                decipher.final(),
            ]).toString('utf8');
        } catch (cause) {
            throw new ByokError(
                `the stored API key for ${owner} failed to decrypt (${cause.message}). `
                + `Either ${KEY_ENV} changed, or the record was altered. `
                + 'Remove the key and add it again.',
                { status: 500 },
            );
        }
    }

    /**
     * What a page may know: that there is a key, and which one. Never the key.
     *
     * A separate function rather than a flag on `load`, so a display route
     * cannot accidentally hold a credential.
     */
    function describe(owner) {
        let record;
        try {
            /*
             * IT DECRYPTS, AND THEN THROWS THE KEY AWAY -- the same shape as
             * github-tokens.js:connection, and the first draft of this
             * function got it wrong in a way a test caught.
             *
             * Reading only the JSON is not enough to answer the question
             * being asked. A record whose ciphertext has been altered parses
             * perfectly and would have described as a healthy `byok: true`,
             * so the page would say "your key is in use" about a key the next
             * forge cannot decrypt -- and the user would find out from a
             * failed run twenty minutes later.
             *
             * Decrypting here is not a leak: what matters is that the RETURN
             * VALUE never carries the key, so no route can pass it on by
             * accident. `load` remains the only way to actually obtain one.
             */
            record = readRecord(owner);
            if (record !== null) {
                load(owner);
            }
        } catch (cause) {
            /* Broken rather than absent: "you have no key" would send
             * somebody to add one they already have, and the real problem
             * would go unmentioned. */
            return { byok: false, broken: true, error: cause.message };
        }
        if (record === null) {
            return { byok: false, broken: false };
        }
        return {
            byok: true,
            broken: false,
            keyHint: record.hint ?? null,
            addedAt: record.addedAt ?? null,
        };
    }

    /** Deletes it. Returns whether there was one. */
    function forget(owner) {
        const file = fileFor(owner);
        if (!existsSync(file)) {
            return false;
        }
        rmSync(file, { force: true });
        return true;
    }

    return { save, load, describe, forget };
}
