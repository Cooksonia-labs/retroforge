/*
 * codes.js -- the one list of machine-readable refusal codes, and the reason
 * it re-exports rather than restates.
 *
 * Prompt 37 turns the internal routes into a public API, and a public API's
 * errors have to be branchable without reading English. Thirteen codes
 * already existed before this file did, in three frozen maps written by the
 * prompts that needed them:
 *
 *     pat.js     PAT_CODES       five ways a token is no good
 *     bearer.js  SCOPE_REQUIRED  a token that is fine, for a route it cannot reach
 *     device.js  DEVICE_CODES    seven, two of them RFC 8628's own spellings
 *
 * Those stay where they are. `cli/api.js` already imports six of them by
 * value to decide its exit code, and a second spelling of `token_revoked`
 * living here would be a second thing to keep in step -- the failure mode
 * being that one of them is updated and the other is not, which no test would
 * see because both files would still parse. So this module is an INDEX over
 * them plus the codes Prompt 37 adds, and `ALL_CODES` is the flat set a
 * document or a guard can enumerate.
 *
 * THE CODE IS PART OF THE CONTRACT; THE SENTENCE IS NOT. A sentence can be
 * rewritten for clarity in any prompt. A code is what somebody's script
 * branches on, so adding one is cheap and changing one is a breaking change
 * -- which is also why there is no `unknown` or `other`: a refusal that
 * cannot be named is a refusal nobody can handle, and it would absorb every
 * future case that deserved a name of its own.
 */

import { PAT_CODES } from './pat.js';
import { SCOPE_REQUIRED } from './bearer.js';
import { DEVICE_CODES } from './device.js';

/**
 * The codes Prompt 37 adds, for refusals that until now carried prose only.
 *
 * Grouped by what the caller should DO about them, because that is the
 * question a code exists to answer:
 *
 *   nothing will help      NOT_FOUND, NOT_YOURS, BAD_REQUEST, UNSUPPORTED_MEDIA,
 *                          BODY_TOO_LARGE, NOT_CONFIGURED
 *   fix the repository     BRANCH_REFUSED
 *   wait and retry         ALREADY_FORGING, SLUG_TAKEN, QUEUE_FULL, STREAM_BUSY,
 *                          RATE_LIMITED, FREE_TIER_EXHAUSTED, FREE_TIER_PAUSED
 *   change the account     STORED_GAMES_LIMIT, BYOK_*
 *   not your problem       SERVER_ERROR
 */
export const API_CODES = Object.freeze({
    /* Reads. NOT_FOUND is deliberately the answer for "private" and "not
     * yours" as well as "no such thing" on every route that has not already
     * established the caller may know it exists -- see server/games.js. The
     * code does not widen what the body says; it names what the body says. */
    NOT_FOUND: 'not_found',
    NOT_YOURS: 'not_yours',

    /* Shape. */
    BAD_REQUEST: 'bad_request',
    UNSUPPORTED_MEDIA: 'unsupported_media',
    BODY_TOO_LARGE: 'body_too_large',

    /* Collisions and back-pressure. */
    ALREADY_FORGING: 'already_forging',

    /*
     * Prompt 47. A Studio save could not be committed because of where HEAD
     * is -- detached, on the default branch, or on a branch that is not
     * `agent/*`. Its own code rather than BAD_REQUEST because the request was
     * fine and the REPOSITORY is in a state that forbids it, which is what a
     * client has to tell the user and may have to offer to fix. The rule is
     * forge/git.js's `commitAll` and is not restated here.
     */
    BRANCH_REFUSED: 'branch_refused',
    SLUG_TAKEN: 'slug_taken',
    QUEUE_FULL: 'queue_full',
    STREAM_BUSY: 'stream_busy',
    /* Prompt 55's per-caller windows (server/security.js). It answered
     * `rate-limited` -- hyphenated, and in no list a client could read --
     * until the December 2026 review. Retry-After says when. */
    RATE_LIMITED: 'rate_limited',

    /* Money. FREE_TIER_EXHAUSTED is the caller's own daily allowance and
     * resets at midnight UTC; FREE_TIER_PAUSED is the instance's monthly cap
     * and does not. Two codes because the remedies differ: wait a day, versus
     * bring your own key or wait a month. */
    FREE_TIER_EXHAUSTED: 'free_tier_exhausted',
    FREE_TIER_PAUSED: 'free_tier_paused',
    STORED_GAMES_LIMIT: 'stored_games_limit',

    /* Bring your own key. */
    BYOK_UNAVAILABLE: 'byok_unavailable',
    BYOK_KEY_REJECTED: 'byok_key_rejected',
    BYOK_ABSENT: 'byok_absent',

    /* The server was never configured for this. 501, not 500: nothing is
     * broken, a feature is simply switched off. */
    NOT_CONFIGURED: 'not_configured',

    /* A 401 that a token cannot fix, because there is no token -- open a
     * browser. Distinct from every PAT_CODES entry, which all mean "the
     * credential you sent is no good": those are answered by `forge login`
     * and this one is not. */
    SIGN_IN_REQUIRED: 'sign_in_required',

    SERVER_ERROR: 'server_error',
});

/**
 * Every code this server can emit, flat and frozen.
 *
 * Built from the four maps rather than typed out, so a code added to any of
 * them is documented and guarded without a second edit here. scripts/
 * check-openapi.sh walks this set against docs/openapi.yaml.
 */
export const ALL_CODES = Object.freeze([
    ...Object.values(PAT_CODES),
    SCOPE_REQUIRED,
    ...Object.values(DEVICE_CODES),
    ...Object.values(API_CODES),
].sort());

/** Is this a code this server actually issues? Used by the v1 guard. */
export function isApiCode(code) {
    return typeof code === 'string' && ALL_CODES.includes(code);
}

/** Thrown when a route tries to refuse without naming a code. See `fail`. */
export class CodeError extends Error {}

/**
 * One shape for every API failure, so a client never guesses at the body.
 *
 * THIS LIVES HERE RATHER THAN IN app.js, which is where it was until Prompt
 * 37, because it is about the error CONTRACT and that is what this module
 * owns. app.js still passes it into the five registrars that take a `fail`
 * parameter -- that plumbing is unchanged -- but server/stream.js and
 * server/auth.js, which take no such parameter and hand-rolled
 * `res.status(n).json({error})` instead, can now import the same function
 * rather than growing a second one. Three spellings of the error body was
 * exactly the drift `/api/v1` cannot have.
 *
 * THE CODE IS MANDATORY AND CHECKED, and it throws rather than defaulting.
 * The argument is the one `.env.example` makes about the token key: a path
 * that degraded to a plausible-looking body when misconfigured would appear
 * to work. The throw lands in app.js's error handler as a 500, and every one
 * of these sites is exercised by test/server/, so a missed code fails the
 * suite instead of reaching a client.
 *
 * It is `extra.code` rather than a fourth positional on purpose: adding a key
 * to an object literal at seventy-odd call sites is a diff a reviewer can
 * read, and inserting a positional before an existing one is a diff where a
 * single mistake silently sends `{slug}` as the code.
 */
export function fail(res, status, error, extra = {}) {
    if (!isApiCode(extra.code)) {
        throw new CodeError(
            `fail() needs a code from server/codes.js; got ${JSON.stringify(extra.code)} `
            + `for ${status} "${error}"`,
        );
    }
    res.status(status).json({ error, ...extra });
}

export { PAT_CODES, SCOPE_REQUIRED, DEVICE_CODES };
