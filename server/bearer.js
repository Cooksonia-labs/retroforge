/*
 * bearer.js -- reading `Authorization: Bearer rf_pat_...`, and the one rule
 * that makes a second way in safe.
 *
 * Split out of server/auth.js rather than added to it: that file was at the
 * repo's 500-line limit, and this is a cohesive piece -- an HTTP header
 * parser and a code-to-sentence map, both pure, both testable with no
 * `createAuth` and no server. auth.js calls `tokenPrincipal` and keeps the
 * session half.
 *
 * **A PRESENT `Authorization` HEADER IS AUTHORITATIVE.**
 *
 * A bearer value that is malformed, unknown, revoked or expired is a
 * REFUSAL. It never falls through to the session cookie, and -- this is the
 * part that matters -- it never falls through to LOCAL_OWNER.
 *
 * Mode 2 in auth.js is exactly why. With no identity provider configured
 * that file's `viewer` returned LOCAL_OWNER for every request
 * unconditionally, because the server then has one user: the operator at the
 * keyboard, on loopback only. A fall-through would therefore have accepted a
 * REVOKED token as the operator, and Prompt 36's done-when -- "a revoked
 * token cleanly fails with a named error" -- would have reported green for
 * the wrong reason, on precisely the single-operator machine that done-when
 * describes ("a machine with ONLY Node installed").
 *
 * So the test for it runs in UNCONFIGURED mode, because that is the case
 * that was blind. A test in configured mode passes either way and proves
 * nothing about the thing that could go wrong.
 *
 * ONE SCHEME, AND AN UNRECOGNISED ONE IS AN ATTEMPT RATHER THAN A SHRUG.
 * `Bearer` is the only scheme this server has issued a credential for, so
 * `Authorization: Basic dXNlcjpwYXNz` is somebody who believes they
 * authenticated. Ignoring it and falling back to the cookie would let that
 * belief be wrong in silence -- the same failure as the revoked token, one
 * step earlier.
 */

import { PAT_CODES } from './pat.js';

/**
 * The code for "you are who you say you are, but not allowed to do this".
 *
 * Not in pat.js because it is a fact about a ROUTE's requirement rather than
 * about the token: the same token is perfectly good everywhere else.
 */
export const SCOPE_REQUIRED = 'scope_required';

/**
 * The bearer value out of an Authorization header, or null for "no attempt".
 *
 * An unrecognised scheme comes back as the empty string -- an attempt, which
 * pat.js answers `token_malformed` for -- rather than as null. See the
 * header for why that is not a shrug.
 *
 * An EMPTY or whitespace-only header is treated as absent, because that is
 * what a proxy adding a blank header produces and it is not a claim about
 * identity.
 *
 * @param {unknown} header the raw `authorization` header value
 * @returns {string|null}
 */
export function bearerValue(header) {
    const raw = Array.isArray(header) ? header[0] : header;
    if (typeof raw !== 'string' || raw.trim() === '') {
        return null;
    }
    const match = /^Bearer[ \t]+(.*)$/i.exec(raw.trim());
    return match ? match[1].trim() : '';
}

/**
 * What to tell somebody holding a token that did not work.
 *
 * A sentence per code, each naming the thing to DO about it. The default is
 * deliberately not a cheerful catch-all: an unrecognised code means this
 * function has gone stale against pat.js's PAT_CODES, and saying the code
 * out loud is more useful than inventing advice for it.
 */
export function refusalText(code) {
    switch (code) {
        case PAT_CODES.MALFORMED:
            return 'that is not a Retro Forge access token. A token starts with '
                + '"rf_pat_". Run `forge login` to get one.';
        case PAT_CODES.UNKNOWN:
            return 'that access token is not one this server issued. Run '
                + '`forge login` to get one.';
        case PAT_CODES.REVOKED:
            return 'that access token was revoked. Run `forge login` again.';
        case PAT_CODES.EXPIRED:
            return 'that access token has expired. Run `forge login` again.';
        case PAT_CODES.UNREADABLE:
            return 'the record for that access token could not be read, so it '
                + 'cannot be trusted. Run `forge login` again; if it keeps '
                + 'happening, the server operator should look in state/tokens/.';
        default:
            return `that access token was refused (${code}).`;
    }
}

/**
 * The principal a bearer header attests to, or null if there was no header.
 *
 * Null means "nobody tried" and the caller should go on to read the cookie.
 * Anything else is this request's answer, refusal included -- see the
 * header.
 *
 * @param {{header: unknown, tokens: object|null}} input
 * @returns {{owner: string|null, via: 'token', scopes: string[],
 *            tokenId: string|null,
 *            refusal: {code: string, message: string}|null} | null}
 */
export function tokenPrincipal({ header, tokens }) {
    const bearer = bearerValue(header);
    if (bearer === null) {
        return null;
    }

    const refuse = (code, message) => ({
        owner: null, via: 'token', scopes: [], tokenId: null,
        refusal: { code, message },
    });

    /*
     * A server with no token store cannot check one, and says so rather than
     * pretending the token was wrong -- the shape server/github.js uses for
     * an unconfigured connection. Still a refusal, because the alternative
     * is the fall-through this file exists to prevent.
     */
    if (!tokens) {
        return refuse(
            PAT_CODES.UNKNOWN,
            'This server issues no access tokens, so a bearer token cannot be '
            + 'checked here. Sign in with a browser instead.',
        );
    }

    const checked = tokens.verify(bearer);
    if (!checked.ok) {
        return refuse(checked.code, refusalText(checked.code));
    }
    return {
        owner: checked.owner,
        via: 'token',
        scopes: checked.scopes,
        tokenId: checked.id,
        refusal: null,
    };
}
