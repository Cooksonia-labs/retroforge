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
/*
 * TWO VERSIONS, AND BOTH ARE READ.
 *
 * v1 (Prompt 37) is FLAT -- one key per account, Anthropic's, with the fields
 * at the top level. v2 (Prompt 44) has a `keys` map, because a user may now
 * bring an Anthropic key, an OpenAI key, or both.
 *
 * A v1 record on disk still loads, as the Anthropic key. That is not
 * politeness: anybody who added a key between Prompt 37 and now has one, and a
 * migration that silently reported "you have no key" would send them to
 * re-paste a credential that is sitting right there -- and `describe` would
 * have said `byok: false` while a run on the house key quietly billed the
 * operator.
 */
const RECORD_V1 = 1;
const RECORD_VERSION = 2;

/*
 * Which providers a key can be stored for.
 *
 * Deliberately a copy of forge/providers/index.js's PROVIDER_NAMES rather than
 * an import: server/ and forge/ are separate halves, and the three other lists
 * this repo duplicates across that line (TARGETS, VISIBILITY, SCOPES) all
 * carry the same bargain -- the copy only decides how early a mistake is
 * caught, never what is allowed. A test imports both and fails if they drift.
 */
export const KEY_PROVIDERS = Object.freeze(['anthropic', 'openai']);
export const DEFAULT_KEY_PROVIDER = 'anthropic';

/** A provider name, or a refusal naming the set. */
export function requireKeyProvider(provider) {
    const name = provider ?? DEFAULT_KEY_PROVIDER;
    if (!KEY_PROVIDERS.includes(name)) {
        throw new ByokError(
            `"${name}" is not a provider keys can be stored for. `
            + `Valid: ${KEY_PROVIDERS.join(', ')}.`,
        );
    }
    return name;
}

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

    /*
     * THE AAD BINDS THE PROVIDER AS WELL AS THE OWNER, which v1 could not do
     * because it had only one slot.
     *
     * Without it, an Anthropic blob moved into the `openai` slot of the same
     * user's record would decrypt perfectly and then be sent to OpenAI as a
     * Bearer token. That is the "a wrong-vendor credential is worse than none"
     * failure: the key is real, so the refusal comes back as a confusing 401
     * from the wrong vendor rather than as "you have no key".
     *
     * v1 records were sealed with the owner alone, so they are opened that
     * way. THE VERSION IS A PROPERTY OF THE SLOT, NOT OF THE RECORD -- see
     * `slotFor`. An AAD is baked into the GCM tag at seal time, so a blob
     * written by v1 cannot be reinterpreted by moving it into a v2 record; it
     * either gets re-sealed or it keeps saying how to open it.
     */
    const aadFor = (owner, provider, aadVersion) => Buffer.from(
        aadVersion === RECORD_V1 ? owner : `${owner}:${provider}`, 'utf8',
    );

    /** Fresh sealed fields, always under the current AAD. */
    function seal(owner, provider, plaintext) {
        const iv = randomBytes(IV_BYTES);
        const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
        cipher.setAAD(aadFor(owner, provider, RECORD_VERSION));
        const ciphertext = Buffer.concat([
            cipher.update(plaintext, 'utf8'),
            cipher.final(),
        ]);
        return {
            iv: iv.toString('base64'),
            tag: cipher.getAuthTag().toString('base64'),
            ciphertext: ciphertext.toString('base64'),
        };
    }

    /** The key in one slot, or a refusal naming the provider. */
    function openSlot(owner, provider, slot) {
        try {
            const tag = Buffer.from(slot.tag, 'base64');
            if (tag.length !== TAG_BYTES) {
                throw new Error(
                    `the authentication tag is ${tag.length} bytes, not ${TAG_BYTES}`,
                );
            }
            const decipher = createDecipheriv(
                'aes-256-gcm', key, Buffer.from(slot.iv, 'base64'),
                { authTagLength: TAG_BYTES },
            );
            decipher.setAAD(aadFor(owner, provider, slot.aadV));
            decipher.setAuthTag(tag);
            return Buffer.concat([
                decipher.update(Buffer.from(slot.ciphertext, 'base64')),
                decipher.final(),
            ]).toString('utf8');
        } catch (cause) {
            throw new ByokError(
                `the stored ${provider} API key for ${owner} failed to decrypt `
                + `(${cause.message}). `
                + `Either ${KEY_ENV} changed, or the record was altered. `
                + 'Remove the key and add it again.',
                { status: 500 },
            );
        }
    }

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
        if (record?.v !== RECORD_VERSION && record?.v !== RECORD_V1) {
            throw new ByokError(
                `the stored API key for ${owner} is version ${record?.v}, `
                + `not ${RECORD_V1} or ${RECORD_VERSION}`,
                { status: 500 },
            );
        }
        return record;
    }

    /**
     * The sealed fields for one provider, or null.
     *
     * The ONE place that knows the two record shapes. Everything below reads
     * through it, so "does a v1 record still work" is one branch rather than
     * four -- and it NORMALISES, so nothing downstream handles two shapes.
     *
     * `aadV` is the field that makes the migration safe. A slot carries how it
     * was sealed, because that is a fact about the ciphertext rather than
     * about the record it currently sits in: v1's blob is bound to the owner
     * alone, and moving it into a v2 record does not change that. Absent means
     * the current version, since every slot `seal` writes is current.
     */
    function slotFor(record, provider) {
        if (record === null) {
            return null;
        }
        const legacy = record.v === RECORD_V1;
        /* v1 held exactly one key, and it was Anthropic's -- that was the only
         * provider Prompt 37 supported. */
        const raw = legacy
            ? (provider === 'anthropic' ? record : null)
            : (record.keys?.[provider] ?? null);
        if (!raw) {
            return null;
        }
        return {
            iv: raw.iv,
            tag: raw.tag,
            ciphertext: raw.ciphertext,
            /* In the clear on purpose, and tolerated as absent: a v1 record
             * written before `hintFor` existed must still load. */
            hint: raw.hint ?? null,
            addedAt: raw.addedAt ?? null,
            aadV: legacy ? RECORD_V1 : (raw.aadV ?? RECORD_VERSION),
        };
    }

    /**
     * One provider's slot, ready to be written into a v2 record.
     *
     * A LEGACY BLOB IS RE-SEALED HERE, and that is the only way to get the
     * provider binding: the AAD is inside the GCM tag, so carrying a v1 blob
     * across verbatim would leave it openable the v1 way -- owner only --
     * forever, for exactly the accounts that predate this commit. Re-sealing
     * needs the plaintext, which is why this decrypts a key `save` otherwise
     * has no business reading.
     *
     * A blob that will NOT open is carried verbatim WITH ITS MARKER INTACT
     * rather than dropped. `describe` then still reports "broken, remove it
     * and add it again"; dropping it would say "you have no key" about a key
     * the user can see on the page, and would make a bad `RETROFORGE_TOKEN_KEY`
     * -- which is recoverable by putting the right one back -- into a deletion
     * that is not.
     */
    function carry(owner, provider, slot) {
        const label = { hint: slot.hint, addedAt: slot.addedAt };
        if (slot.aadV !== RECORD_VERSION) {
            try {
                return { ...seal(owner, provider, openSlot(owner, provider, slot)), ...label };
            } catch {
                return {
                    iv: slot.iv,
                    tag: slot.tag,
                    ciphertext: slot.ciphertext,
                    aadV: slot.aadV,
                    ...label,
                };
            }
        }
        return {
            iv: slot.iv, tag: slot.tag, ciphertext: slot.ciphertext, ...label,
        };
    }

    /**
     * Checks a key and stores it, or says why not.
     *
     * The order is the whole point: VERIFY FIRST, and write nothing if the
     * check fails. A store-then-check would leave a rejected key on disk for
     * the next forge to pick up.
     */
    async function save(owner, apiKey, { provider = DEFAULT_KEY_PROVIDER } = {}) {
        const name = requireKeyProvider(provider);
        if (typeof apiKey !== 'string' || apiKey.trim() === '') {
            throw new ByokError('an API key is required');
        }
        const trimmed = apiKey.trim();

        const verdict = await verify(trimmed, { provider: name });
        if (!verdict.ok) {
            throw new ByokError(verdict.message, { status: 400 });
        }

        /*
         * READ-MODIFY-WRITE, because the other provider's key lives in the
         * same file. Writing a fresh record would silently delete an OpenAI
         * key when somebody rotated their Anthropic one -- and the next run
         * would fall back to the house key, which is the operator's bill.
         *
         * Read BEFORE the write and after the verify, so a rejected key never
         * disturbs what is already there.
         */
        const existing = (() => {
            try {
                return readRecord(owner);
            } catch {
                /* An unreadable record is replaced rather than preserved:
                 * there is nothing in it this can keep, and refusing would
                 * leave the user unable to store a key at all. */
                return null;
            }
        })();

        const keys = {};
        for (const other of KEY_PROVIDERS) {
            if (other === name) {
                continue;
            }
            const slot = slotFor(existing, other);
            if (slot) {
                keys[other] = carry(owner, other, slot);
            }
        }

        ensureSecretDir(dir);
        const addedAt = now().toISOString();
        keys[name] = {
            ...seal(owner, name, trimmed),
            /* In the clear on purpose: neither is secret, and a page has to
             * say "ending AB12, added on the 3rd" without decrypting. */
            hint: hintFor(trimmed),
            addedAt,
        };

        writeSecretFile(fileFor(owner), `${JSON.stringify({
            v: RECORD_VERSION,
            owner,
            keys,
        }, null, 2)}\n`);

        return { byok: true, provider: name, keyHint: hintFor(trimmed), addedAt };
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
    function load(owner, { provider = DEFAULT_KEY_PROVIDER } = {}) {
        const name = requireKeyProvider(provider);
        const record = readRecord(owner);
        const slot = slotFor(record, name);
        if (slot === null) {
            return null;
        }
        return openSlot(owner, name, slot);
    }

    /**
     * What a page may know: that there is a key, and which one. Never the key.
     *
     * A separate function rather than a flag on `load`, so a display route
     * cannot accidentally hold a credential.
     */
    function describe(owner, { provider = DEFAULT_KEY_PROVIDER } = {}) {
        const name = requireKeyProvider(provider);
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
            if (slotFor(record, name) !== null) {
                load(owner, { provider: name });
            }
        } catch (cause) {
            /* Broken rather than absent: "you have no key" would send
             * somebody to add one they already have, and the real problem
             * would go unmentioned. */
            return { byok: false, broken: true, error: cause.message };
        }
        const slot = slotFor(record, name);
        if (slot === null) {
            return { byok: false, broken: false };
        }
        return {
            byok: true,
            broken: false,
            keyHint: slot.hint ?? null,
            addedAt: slot.addedAt ?? null,
        };
    }

    /**
     * Every provider's state at once, for the account page's key forms.
     *
     * Keyed off KEY_PROVIDERS rather than off what happens to be in the
     * record, so a provider with no key is PRESENT and false rather than
     * missing -- a page iterating this cannot silently omit a form.
     */
    function describeAll(owner) {
        return Object.fromEntries(
            KEY_PROVIDERS.map((name) => [name, describe(owner, { provider: name })]),
        );
    }

    /**
     * Deletes ONE provider's key. Returns whether there was one.
     *
     * The file goes only when no key is left in it. Deleting the whole record
     * to remove one key is the mirror of the bug `save` guards against: a user
     * removing their OpenAI key would silently lose their Anthropic one and
     * the next run would go on the house key.
     */
    function forget(owner, { provider = DEFAULT_KEY_PROVIDER } = {}) {
        const name = requireKeyProvider(provider);
        const file = fileFor(owner);
        if (!existsSync(file)) {
            return false;
        }

        let record;
        try {
            record = readRecord(owner);
        } catch {
            /* Unreadable: there is nothing to preserve, so removing the file
             * is both the only option and what the user asked for. */
            rmSync(file, { force: true });
            return true;
        }

        if (slotFor(record, name) === null) {
            return false;
        }

        const keys = {};
        for (const other of KEY_PROVIDERS) {
            if (other === name) {
                continue;
            }
            const slot = slotFor(record, other);
            if (slot) {
                keys[other] = carry(owner, other, slot);
            }
        }

        if (Object.keys(keys).length === 0) {
            rmSync(file, { force: true });
            return true;
        }
        writeSecretFile(file, `${JSON.stringify({
            v: RECORD_VERSION, owner, keys,
        }, null, 2)}\n`);
        return true;
    }

    return { save, load, describe, describeAll, forget };
}
