/*
 * device.js -- the login a terminal can do, which is the one with no browser.
 *
 * `forge login` prints a short code and a URL; the user opens the URL in a
 * browser where they are already signed in, types the code, and the terminal
 * -- which has been polling -- receives a personal access token. RFC 8628's
 * shape, in about two hundred lines, with the field names kept snake_case so
 * Prompt 37 can document it as the standard flow rather than as ours.
 *
 * PENDING REQUESTS LIVE IN MEMORY AND THAT IS THE RIGHT PLACE FOR THEM.
 *
 * server/queue.js is already non-persistent and says why; this is the same
 * bargain with a better reason. A pending request is an UNAPPROVED credential
 * request with a ten-minute life, and writing one to disk would mean keeping
 * exactly the thing nobody needs kept. A restart mid-login is a nameable,
 * recoverable error -- "that sign-in request expired, run `forge login`
 * again" -- which is what the CLI already has to handle for a real expiry.
 *
 * THE USER CODE'S ALPHABET IS THE WHOLE READABILITY DESIGN. No 0, O, 1, I or
 * L, because the code is read off one screen and typed into another, and a
 * person who cannot tell which character they are looking at has no way to
 * recover. There is deliberately NO lookalike folding on input: since none of
 * those five characters can appear in a code, accepting `0` by mapping it to
 * something would accept a code that was never issued.
 *
 * ---------------------------------------------------------------------------
 * THE ONE ATTACK THIS FLOW HAS, AND WHAT IS DONE ABOUT IT.
 *
 * Approval binds the APPROVER's identity to the waiting terminal. So somebody
 * who guesses a stranger's live user code and approves it hands that
 * stranger's terminal a token for their OWN account -- the terminal then acts
 * as the attacker, which is the inverse of the usual direction and easy to
 * overlook. RFC 8628 section 5.1 is about exactly this. Three things answer
 * it here, and they are all cheap:
 *
 *   1. Entropy. Eight characters over a 31-character alphabet is ~40 bits,
 *      against at most MAX_PENDING live codes inside a ten-minute window.
 *   2. A per-approver attempt limit. Guessing needs volume, and approving
 *      requires a signed-in session -- so the limit is keyed on the APPROVER
 *      and cannot lock out the person whose code it really is, whose first or
 *      second attempt succeeds.
 *   3. The CLI prints who it ended up as. A token that came back for the
 *      wrong account is visible in the terminal that asked for it rather than
 *      discovered later.
 */

import { randomBytes } from 'node:crypto';

import { PAT_SCOPES, parseScopes } from './pat.js';

export class DeviceError extends Error {}

/*
 * Codes a polling client branches on, as the spec names them. `slow_down` and
 * `authorization_pending` are RFC 8628's own spellings and are kept exactly:
 * a CLI written against the standard should work against this.
 */
export const DEVICE_CODES = Object.freeze({
    PENDING: 'authorization_pending',
    SLOW_DOWN: 'slow_down',
    EXPIRED: 'expired_token',
    UNKNOWN_DEVICE: 'unknown_device_code',
    UNKNOWN_USER_CODE: 'unknown_user_code',
    TOO_MANY_PENDING: 'too_many_pending',
    TOO_MANY_ATTEMPTS: 'too_many_attempts',
});

/** 31 characters: the digits and letters nobody misreads. See the header. */
export const USER_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/** Two groups of four, hyphenated -- `K7MT-9QFX`. */
const USER_CODE_GROUP = 4;
const USER_CODE_GROUPS = 2;
export const USER_CODE_LENGTH = USER_CODE_GROUP * USER_CODE_GROUPS;

/** The device code is the polling secret, and is never shown to a person. */
const DEVICE_CODE_BYTES = 32;

/** Ten minutes. The round trip is a person walking to a browser. */
export const DEVICE_EXPIRY_S = 10 * 60;

/** What a client is told to wait between polls, and what is enforced. */
export const DEVICE_INTERVAL_S = 5;

/* A ceiling, so a stranger cannot fill the process with pending requests.
 * Generous for any real use: this is per server, not per user. */
export const MAX_PENDING = 32;

/* Failed user-code lookups one approver may make before being refused. See
 * the header's point 2 -- a legitimate approver needs one or two. */
export const MAX_APPROVAL_ATTEMPTS = 10;

/** Formats eight characters as `XXXX-XXXX`. */
export function formatUserCode(code) {
    const groups = [];
    for (let at = 0; at < code.length; at += USER_CODE_GROUP) {
        groups.push(code.slice(at, at + USER_CODE_GROUP));
    }
    return groups.join('-');
}

/**
 * What a person typed, as a code, or null if it cannot be one.
 *
 * Forgiving about presentation -- case, hyphens, spaces -- and strict about
 * content, because every character outside the alphabet is a misread rather
 * than a style. Total: a value this cannot understand is null, never an
 * exception, since it arrives from a form.
 */
export function normaliseUserCode(input) {
    if (typeof input !== 'string') {
        return null;
    }
    const stripped = input.toUpperCase().replace(/[\s-]/g, '');
    if (stripped.length !== USER_CODE_LENGTH) {
        return null;
    }
    for (const character of stripped) {
        if (!USER_CODE_ALPHABET.includes(character)) {
            return null;
        }
    }
    return stripped;
}

/**
 * A random user code.
 *
 * Rejection-free: 31 does not divide 256, so taking a byte modulo 31 would
 * favour the first nine characters slightly. Each character is drawn from a
 * fresh byte and retried when it lands in the uneven tail, which is the
 * shortest correct version of this.
 */
function newUserCode() {
    const limit = Math.floor(256 / USER_CODE_ALPHABET.length) * USER_CODE_ALPHABET.length;
    let code = '';
    while (code.length < USER_CODE_LENGTH) {
        for (const byte of randomBytes(USER_CODE_LENGTH)) {
            if (byte >= limit) {
                continue;
            }
            code += USER_CODE_ALPHABET[byte % USER_CODE_ALPHABET.length];
            if (code.length === USER_CODE_LENGTH) {
                break;
            }
        }
    }
    return code;
}

/**
 * The pending-request table.
 *
 * `now` is injectable, like everything else here, so expiry and the poll
 * interval can be exercised without sleeping.
 *
 * @param {{now?: () => Date, maxPending?: number}} options
 */
export function createDeviceFlow({ now = () => new Date(), maxPending = MAX_PENDING } = {}) {
    /** @type {Map<string, object>} keyed by device code. */
    const pending = new Map();
    /** @type {Map<string, {count: number, until: number}>} keyed by approver. */
    const attempts = new Map();

    const ms = () => now().getTime();

    /** Drops anything past its expiry. Returns how many went. */
    function sweep() {
        const at = ms();
        let dropped = 0;
        for (const [deviceCode, record] of pending) {
            if (record.expiresAt <= at) {
                pending.delete(deviceCode);
                dropped += 1;
            }
        }
        for (const [owner, record] of attempts) {
            if (record.until <= at) {
                attempts.delete(owner);
            }
        }
        return dropped;
    }

    function findByUserCode(userCode) {
        for (const record of pending.values()) {
            if (record.userCode === userCode) {
                return record;
            }
        }
        return null;
    }

    /**
     * Starts a login. The device code is the caller's secret from here on.
     *
     * @param {{scopes?: string[]}} options
     */
    function request({ scopes = [...PAT_SCOPES] } = {}) {
        /* Validated here rather than at approval time, so a CLI that asked
         * for a misspelled scope is told at the start and not after somebody
         * has walked to a browser. */
        const asked = parseScopes(scopes);

        sweep();
        if (pending.size >= maxPending) {
            throw new DeviceError(
                `too many sign-ins are already in progress on this server `
                + `(${maxPending}); try again in a few minutes.`,
            );
        }

        /* A collision is not reachable in practice and is handled anyway,
         * because the consequence would be one person approving another's
         * terminal -- which is the attack in the header, arrived at by
         * accident. */
        let userCode = newUserCode();
        while (findByUserCode(userCode)) {
            userCode = newUserCode();
        }

        const deviceCode = randomBytes(DEVICE_CODE_BYTES).toString('base64url');
        const record = {
            deviceCode,
            userCode,
            scopes: asked,
            owner: null,
            createdAt: ms(),
            expiresAt: ms() + DEVICE_EXPIRY_S * 1000,
            lastPolledAt: 0,
        };
        pending.set(deviceCode, record);

        return {
            device_code: deviceCode,
            user_code: formatUserCode(userCode),
            expires_in: DEVICE_EXPIRY_S,
            interval: DEVICE_INTERVAL_S,
            scopes: asked,
        };
    }

    /**
     * What a browser may show about a code somebody typed.
     *
     * The scopes, so the page can say what is being granted rather than
     * asking for a blind yes. Counts against the approver's attempt budget
     * for the same reason approval does -- otherwise this route would be the
     * unlimited oracle that one is protected from being.
     */
    function describe({ userCode, approver }) {
        const code = normaliseUserCode(userCode);
        const blocked = overAttemptLimit(approver);
        if (blocked) {
            return { ok: false, code: DEVICE_CODES.TOO_MANY_ATTEMPTS };
        }
        sweep();
        const record = code === null ? null : findByUserCode(code);
        if (!record) {
            countFailure(approver);
            return { ok: false, code: DEVICE_CODES.UNKNOWN_USER_CODE };
        }
        return {
            ok: true,
            user_code: formatUserCode(record.userCode),
            scopes: record.scopes,
            expires_in: Math.max(0, Math.round((record.expiresAt - ms()) / 1000)),
            approved: record.owner !== null,
        };
    }

    function overAttemptLimit(approver) {
        const record = attempts.get(approver);
        if (!record) {
            return false;
        }
        if (record.until <= ms()) {
            attempts.delete(approver);
            return false;
        }
        return record.count >= MAX_APPROVAL_ATTEMPTS;
    }

    function countFailure(approver) {
        if (typeof approver !== 'string' || approver === '') {
            return;
        }
        const record = attempts.get(approver)
            ?? { count: 0, until: ms() + DEVICE_EXPIRY_S * 1000 };
        record.count += 1;
        attempts.set(approver, record);
    }

    /**
     * Approves a code, in the name of whoever is signed in.
     *
     * The caller is responsible for having established `approver` from a
     * SESSION. This function cannot check that and does not pretend to; it is
     * why the route is the one place `authn.requireUser` is called.
     */
    function approve({ userCode, approver }) {
        if (typeof approver !== 'string' || approver === '') {
            throw new DeviceError('an approver is required');
        }
        if (overAttemptLimit(approver)) {
            return { ok: false, code: DEVICE_CODES.TOO_MANY_ATTEMPTS };
        }
        sweep();
        const code = normaliseUserCode(userCode);
        const record = code === null ? null : findByUserCode(code);
        if (!record) {
            countFailure(approver);
            return { ok: false, code: DEVICE_CODES.UNKNOWN_USER_CODE };
        }
        /* Re-approving is not an error and does not move the owner: the first
         * approval is the one that counts, so a double-submitted form cannot
         * reassign a terminal to somebody else. */
        if (record.owner === null) {
            record.owner = approver;
            record.approvedAt = ms();
        }
        return {
            ok: true,
            owner: record.owner,
            scopes: record.scopes,
            user_code: formatUserCode(record.userCode),
        };
    }

    /**
     * What a polling terminal gets.
     *
     * On success the record is DESTROYED, so a device code is good for
     * exactly one token -- which is what stops a leaked poll secret from
     * being replayed into a second credential.
     */
    function claim({ deviceCode }) {
        sweep();
        const record = typeof deviceCode === 'string' ? pending.get(deviceCode) : undefined;
        if (!record) {
            /* Expired and never-existed are the same answer here on purpose:
             * sweep() has already removed an expired record, and a client
             * that polls past its own expires_in knows which it was. */
            return { ok: false, code: DEVICE_CODES.UNKNOWN_DEVICE };
        }

        /*
         * The advertised interval, enforced. A too-fast poll does NOT move
         * the window -- only an allowed one does -- so a client that ignores
         * `slow_down` is slowed rather than locked out.
         */
        if (record.lastPolledAt !== 0
            && ms() - record.lastPolledAt < DEVICE_INTERVAL_S * 1000) {
            return { ok: false, code: DEVICE_CODES.SLOW_DOWN, interval: DEVICE_INTERVAL_S };
        }
        record.lastPolledAt = ms();

        if (record.owner === null) {
            return {
                ok: false,
                code: DEVICE_CODES.PENDING,
                interval: DEVICE_INTERVAL_S,
                expires_in: Math.max(0, Math.round((record.expiresAt - ms()) / 1000)),
            };
        }

        pending.delete(record.deviceCode);
        return { ok: true, owner: record.owner, scopes: record.scopes };
    }

    return {
        request,
        describe,
        approve,
        claim,
        sweep,
        get size() { return pending.size; },
    };
}
