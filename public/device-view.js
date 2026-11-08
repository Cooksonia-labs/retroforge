/*
 * device-view.js -- the words and the typing rules of the approval page.
 *
 * Separate from device.js, which resolves elements at import time and so
 * cannot be imported by a test. That split is the one Prompt 33's audit
 * arrived at for public/studio.js: jsdom is not allowed here, so anything
 * worth asserting has to live in a module that touches no DOM at all. These
 * functions return strings and arrays.
 *
 * THE SCOPE SENTENCES ARE THE ONLY PLACE A SCOPE IS EXPLAINED TO A PERSON,
 * which is why they are here rather than written into the markup. A page that
 * said "grant: forge, build, publish" would be asking for a blind yes --
 * nobody outside this repo knows what "build" means as a permission, and the
 * one thing an approval page has to do is say what is being handed over.
 *
 * An UNKNOWN scope is shown as itself rather than dropped. A server that
 * grows a fourth scope must not have it silently vanish from the page that
 * exists to list it -- a missing line reads as a permission not granted.
 */

/** The three scopes server/pat.js issues, said in a person's words. */
const SCOPE_WORDS = {
    forge: 'make new games on this account — which spends money on the AI agent',
    build: 'build code from your machine on the server, and send the result back',
    publish: 'publish your games to the public gallery',
};

/**
 * What one scope lets a terminal do.
 *
 * @param {string} scope
 * @returns {string}
 */
export function scopeWords(scope) {
    return SCOPE_WORDS[scope]
        /* Named, not hidden. See the header. */
        ?? `use a permission this page does not recognise ("${scope}")`;
}

/**
 * The lines to show under "this terminal is asking to".
 *
 * Empty in, empty out -- the caller decides whether that is worth saying,
 * because "no permissions" is a sentence about the request and not about a
 * scope.
 *
 * @param {string[]} scopes
 * @returns {string[]}
 */
export function grantLines(scopes) {
    if (!Array.isArray(scopes)) {
        return [];
    }
    return scopes.map(scopeWords);
}

/**
 * A code as the person is typing it: uppercase, hyphenated, eight characters.
 *
 * Deliberately permissive about what it KEEPS -- every alphanumeric, not just
 * the 31 in the alphabet. Silently eating a character somebody typed makes a
 * mistyped code look like a correct one, and the server is the thing that
 * knows which characters are real. The hyphen is reinserted rather than
 * preserved so that pasting `k7mt9qfx`, `K7MT-9QFX` and `k7mt 9qfx` all land
 * in the same place.
 *
 * @param {string} raw
 * @returns {string}
 */
export function tidyCode(raw) {
    if (typeof raw !== 'string') {
        return '';
    }
    const body = raw.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 8);
    return body.length > 4 ? `${body.slice(0, 4)}-${body.slice(4)}` : body;
}

/** Is this long enough to be worth sending? The server decides the rest. */
export function codeLooksComplete(raw) {
    return tidyCode(raw).replace('-', '').length === 8;
}

/**
 * How long a code has left, in words.
 *
 * Rounded DOWN to the minute and floored at the honest answer: telling
 * somebody they have "1 minute" when they have nine seconds is worse than
 * telling them it is about to expire.
 *
 * @param {number} seconds
 */
export function expiryWords(seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0) {
        return 'it has expired';
    }
    if (seconds < 60) {
        return 'it expires in less than a minute';
    }
    const minutes = Math.floor(seconds / 60);
    return `it expires in ${minutes} minute${minutes === 1 ? '' : 's'}`;
}
